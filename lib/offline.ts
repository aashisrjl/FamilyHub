import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppState, Platform } from 'react-native';
import { supabase } from './supabase';
import type { Expense, Task, Budget, Family, Profile } from './types';

/**
 * Offline-first data for tasks and expenses.
 *
 * - Every change is applied on screen at once and queued in an "outbox"
 *   saved on the phone. The outbox uploads in order whenever there is
 *   internet, and keeps retrying until it gets through.
 * - New rows get their id on the phone, so a retried upload can never
 *   create a duplicate.
 * - The last lists seen are cached on the phone, so screens work offline.
 */

export type SyncTable = 'tasks' | 'expenses' | 'money_owed';
type OpKind = 'insert' | 'update' | 'delete';

export interface OutboxOp {
  id: string;
  table: SyncTable;
  kind: OpKind;
  rowId: string;
  payload: Record<string, unknown>;
  at: number;
  tries: number;
}

export function uuid(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c?.randomUUID) return c.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (ch) => {
    const r = (Math.random() * 16) | 0;
    return (ch === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

/** True for "no internet / server unreachable" failures (worth retrying). */
export function isNetworkError(err: unknown): boolean {
  if (!err) return false;
  const e = err as { message?: string; code?: string; status?: number; name?: string };
  const msg = `${e.name ?? ''} ${e.message ?? ''}`.toLowerCase();
  return (
    /network|failed to fetch|fetch failed|load failed|timed? ?out|offline|socket|connection|abort/.test(msg) ||
    (e.status === 0 && !e.code)
  );
}

/** Auth problems (expired token, no session yet): retry later, never drop. */
function isAuthError(err: unknown) {
  const e = err as { message?: string; code?: string; status?: number };
  return e?.code === 'PGRST301' || e?.code === 'PGRST303' || e?.status === 401 || /jwt/i.test(e?.message ?? '');
}

interface CacheShape {
  tasks: Record<string, Task[]>;
  expenses: Record<string, Expense[]>;
  budgets: Record<string, Budget[]>;
  profile: Record<string, Profile>;
  family: Record<string, { family: Family | null; members: Profile[] }>;
}

interface SyncState extends CacheShape {
  outbox: OutboxOp[];
  online: boolean;
  syncing: boolean;
  lastError: string | null;
  lastSyncedAt: number | null;
  enqueue: (op: Omit<OutboxOp, 'id' | 'at' | 'tries'>) => void;
  flush: () => Promise<void>;
  setOnline: (v: boolean) => void;
  cacheSet: <K extends keyof CacheShape>(kind: K, key: string, value: CacheShape[K][string]) => void;
}

const listeners = new Set<(tables: SyncTable[]) => void>();
/** Called after queued changes reach the server (screens reload then). */
export function onSynced(fn: (tables: SyncTable[]) => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

let flushing: Promise<void> | null = null;

export const useSyncStore = create<SyncState>()(
  persist(
    (set, get) => ({
      outbox: [],
      tasks: {},
      expenses: {},
      budgets: {},
      profile: {},
      family: {},
      online: true,
      syncing: false,
      lastError: null,
      lastSyncedAt: null,

      setOnline: (v) => {
        if (get().online !== v) set({ online: v });
        if (v && get().outbox.length) get().flush();
      },

      cacheSet: (kind, key, value) => set((s) => ({ [kind]: { ...s[kind], [key]: value } }) as Partial<SyncState>),

      enqueue: (input) => {
        const op: OutboxOp = { ...input, id: uuid(), at: Date.now(), tries: 0 };
        set((s) => {
          const out = [...s.outbox];
          const same = out.filter((o) => o.table === op.table && o.rowId === op.rowId);
          const pendingInsert = same.find((o) => o.kind === 'insert');
          if (op.kind === 'delete' && pendingInsert) {
            // created and deleted while offline: nothing to upload
            return { outbox: out.filter((o) => !(o.table === op.table && o.rowId === op.rowId)) };
          }
          if (op.kind === 'update') {
            const target = pendingInsert ?? same.find((o) => o.kind === 'update');
            if (target) {
              target.payload = { ...target.payload, ...op.payload };
              return { outbox: out };
            }
          }
          if (op.kind === 'delete') {
            return { outbox: [...out.filter((o) => !(o.table === op.table && o.rowId === op.rowId)), op] };
          }
          return { outbox: [...out, op] };
        });
        get().flush();
      },

      flush: async () => {
        if (flushing) return flushing;
        flushing = (async () => {
          if (!get().outbox.length) return;
          // Upload only with a real signed-in session (offline start-up has none yet).
          const { data } = await supabase.auth.getSession().catch(() => ({ data: { session: null } }));
          if (!data.session) return;
          set({ syncing: true });
          const done = new Set<SyncTable>();
          try {
            while (get().outbox.length) {
              const op = get().outbox[0];
              let error: unknown = null;
              try {
                if (op.kind === 'insert') {
                  ({ error } = await supabase
                    .from(op.table)
                    .upsert({ ...op.payload, id: op.rowId }, { onConflict: 'id', ignoreDuplicates: true }));
                } else if (op.kind === 'update') {
                  ({ error } = await supabase.from(op.table).update(op.payload).eq('id', op.rowId));
                } else {
                  ({ error } = await supabase.from(op.table).delete().eq('id', op.rowId));
                }
              } catch (e) {
                error = e;
              }
              if (error && (isNetworkError(error) || isAuthError(error))) {
                if (isNetworkError(error)) set({ online: false });
                return; // keep it; try again later
              }
              if (error && op.tries < 2) {
                // unexpected server error: retry a couple of times before giving up on it
                set((s) => ({ outbox: s.outbox.map((o) => (o.id === op.id ? { ...o, tries: o.tries + 1 } : o)) }));
                return;
              }
              set((s) => ({
                outbox: s.outbox.filter((o) => o.id !== op.id),
                lastError: error ? `A change could not be saved: ${(error as { message?: string }).message ?? 'server error'}` : s.lastError,
                online: true,
              }));
              done.add(op.table);
            }
            set({ lastSyncedAt: Date.now() });
          } finally {
            set({ syncing: false });
            if (done.size) listeners.forEach((fn) => fn([...done]));
          }
        })().finally(() => {
          flushing = null;
        });
        return flushing;
      },
    }),
    {
      name: 'familyhub-offline',
      storage: createJSONStorage(() => AsyncStorage),
      partialize: (s) => ({
        outbox: s.outbox,
        tasks: s.tasks,
        expenses: s.expenses,
        budgets: s.budgets,
        profile: s.profile,
        family: s.family,
        lastSyncedAt: s.lastSyncedAt,
      }),
    }
  )
);

/** Queue a change (applied to the server now if online, else later). */
export function queueChange(table: SyncTable, kind: OpKind, rowId: string, payload: Record<string, unknown> = {}) {
  useSyncStore.getState().enqueue({ table, kind, rowId, payload });
}

/** Server rows + changes still waiting in the outbox (so they never "disappear"). */
export function withPending<T extends { id: string }>(table: SyncTable, rows: T[], belongs: (row: T) => boolean): T[] {
  const ops = useSyncStore.getState().outbox.filter((o) => o.table === table);
  if (!ops.length) return rows;
  let out = [...rows];
  for (const op of ops) {
    if (op.kind === 'delete') out = out.filter((r) => r.id !== op.rowId);
    else if (op.kind === 'update') out = out.map((r) => (r.id === op.rowId ? ({ ...r, ...op.payload } as T) : r));
    else if (!out.some((r) => r.id === op.rowId)) {
      const row = { ...op.payload, id: op.rowId } as unknown as T;
      if (belongs(row)) out.push(row);
    }
  }
  return out;
}

export function pendingIds(table: SyncTable): Set<string> {
  return new Set(useSyncStore.getState().outbox.filter((o) => o.table === table).map((o) => o.rowId));
}

/** Record a successful / failed network call for the online indicator. */
export function markNetwork(error: unknown) {
  const s = useSyncStore.getState();
  if (!error) s.setOnline(true);
  else if (isNetworkError(error)) s.setOnline(false);
}

let started = false;
/** Starts background syncing (call once at app start). */
export function startOfflineSync() {
  if (started) return;
  started = true;
  const kick = () => useSyncStore.getState().flush();
  setInterval(() => {
    const s = useSyncStore.getState();
    if (s.outbox.length) kick();
    else if (!s.online) probe();
  }, 15000);
  AppState.addEventListener('change', (st) => st === 'active' && kick());
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    window.addEventListener('online', () => {
      useSyncStore.getState().setOnline(true);
      kick();
    });
    window.addEventListener('offline', () => useSyncStore.getState().setOnline(false));
    if (typeof navigator !== 'undefined' && navigator.onLine === false) useSyncStore.getState().setOnline(false);
  }
  const hydrated = () => kick();
  if (useSyncStore.persist.hasHydrated()) hydrated();
  else useSyncStore.persist.onFinishHydration(hydrated);
}

/** Cheap reachability check while offline. */
async function probe() {
  try {
    const { error } = await supabase.from('families').select('id', { head: true, count: 'exact' }).limit(1);
    markNetwork(error);
  } catch (e) {
    markNetwork(e);
  }
}
