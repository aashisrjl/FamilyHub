import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from './supabase';
import { markNetwork, onSynced, queueChange, uuid, withPending } from './offline';
import { toDateKey } from './expenses';

/** Money to get back (lent / paid for someone) and money I owe. Private to you. */
export type MoneyDirection = 'to_get' | 'to_give';
export type MoneyKind = 'lent' | 'paid_for' | 'borrowed' | 'paid_for_me';

export interface MoneyPayment {
  id: string;
  amount: number;
  on: string; // YYYY-MM-DD
  note?: string;
}

export interface MoneyEntry {
  id: string;
  user_id: string;
  direction: MoneyDirection;
  kind: MoneyKind;
  person_name: string;
  person_id: string | null;
  amount: number;
  payments: MoneyPayment[];
  note: string;
  given_on: string;
  due_on: string | null;
  settled: boolean;
  created_at: string;
  updated_at: string;
}

export const kindMeta: Record<MoneyKind, { label: string; short: string; direction: MoneyDirection }> = {
  lent: { label: 'I gave money', short: 'Lent', direction: 'to_get' },
  paid_for: { label: 'I paid for something', short: 'Paid for them', direction: 'to_get' },
  borrowed: { label: 'They gave me money', short: 'Borrowed', direction: 'to_give' },
  paid_for_me: { label: 'They paid for me', short: 'Paid for me', direction: 'to_give' },
};

const round2 = (n: number) => Math.round(n * 100) / 100;
export const paidOf = (e: MoneyEntry) => round2((e.payments ?? []).reduce((s, p) => s + Number(p.amount || 0), 0));
export const remainingOf = (e: MoneyEntry) => (e.settled ? 0 : Math.max(0, round2(Number(e.amount) - paidOf(e))));
export const isOverdue = (e: MoneyEntry, today = toDateKey(new Date())) => !!e.due_on && remainingOf(e) > 0 && e.due_on < today;
export const personKey = (e: Pick<MoneyEntry, 'person_id' | 'person_name'>) =>
  e.person_id ?? `name:${e.person_name.trim().toLowerCase()}`;

export interface PersonBalance {
  key: string;
  name: string;
  personId: string | null;
  toGet: number; // they owe me
  toGive: number; // I owe them
  net: number; // + they owe me, - I owe them
  open: MoneyEntry[];
  overdue: number;
}

/** Totals and per-person balances from a list of entries. */
export function summarize(list: MoneyEntry[]) {
  const today = toDateKey(new Date());
  let toGet = 0;
  let toGive = 0;
  let overdue = 0;
  const people = new Map<string, PersonBalance>();
  for (const e of list) {
    const left = remainingOf(e);
    if (left <= 0) continue;
    const k = personKey(e);
    const p =
      people.get(k) ??
      ({ key: k, name: e.person_name, personId: e.person_id, toGet: 0, toGive: 0, net: 0, open: [], overdue: 0 } as PersonBalance);
    if (e.direction === 'to_get') {
      toGet += left;
      p.toGet += left;
    } else {
      toGive += left;
      p.toGive += left;
    }
    if (isOverdue(e, today)) {
      p.overdue += 1;
      if (e.direction === 'to_get') overdue += left;
    }
    p.open.push(e);
    people.set(k, p);
  }
  const list2 = [...people.values()].map((p) => ({ ...p, toGet: round2(p.toGet), toGive: round2(p.toGive), net: round2(p.toGet - p.toGive) }));
  list2.sort((a, b) => Math.abs(b.net) - Math.abs(a.net));
  return { toGet: round2(toGet), toGive: round2(toGive), overdue: round2(overdue), people: list2 };
}

const sortEntries = (a: MoneyEntry, b: MoneyEntry) =>
  a.given_on === b.given_on ? (b.created_at ?? '').localeCompare(a.created_at ?? '') : b.given_on.localeCompare(a.given_on);

const normalize = (e: MoneyEntry): MoneyEntry => ({ ...e, amount: Number(e.amount), payments: Array.isArray(e.payments) ? e.payments : [] });

interface MoneyState {
  byUser: Record<string, MoneyEntry[]>;
  loading: boolean;
  load: (userId: string) => Promise<void>;
  add: (input: {
    userId: string;
    kind: MoneyKind;
    personName: string;
    personId: string | null;
    amount: number;
    note?: string;
    givenOn: string;
    dueOn: string | null;
  }) => string | null;
  edit: (userId: string, id: string, patch: Partial<Pick<MoneyEntry, 'kind' | 'person_name' | 'person_id' | 'amount' | 'note' | 'given_on' | 'due_on'>>) => void;
  addPayment: (userId: string, id: string, amount: number, on: string, note?: string) => string | null;
  removePayment: (userId: string, id: string, paymentId: string) => void;
  settle: (userId: string, id: string, settled: boolean) => void;
  remove: (userId: string, id: string) => void;
}

let lastUser: string | null = null;

export const useMoneyStore = create<MoneyState>()(
  persist(
    (set, get) => {
      const patchLocal = (userId: string, id: string, fn: (e: MoneyEntry) => MoneyEntry | null) =>
        set((s) => {
          const list = s.byUser[userId] ?? [];
          const next = list.map((e) => (e.id === id ? fn(e) : e)).filter(Boolean) as MoneyEntry[];
          return { byUser: { ...s.byUser, [userId]: next.sort(sortEntries) } };
        });
      const find = (userId: string, id: string) => (get().byUser[userId] ?? []).find((e) => e.id === id);

      return {
        byUser: {},
        loading: false,

        load: async (userId) => {
          lastUser = userId;
          if (!get().byUser[userId]) set({ loading: true });
          let data: unknown = null;
          let error: unknown = null;
          try {
            ({ data, error } = await supabase.from('money_owed').select('*').eq('user_id', userId));
          } catch (e) {
            error = e;
          }
          markNetwork(error);
          if (error || !data) {
            set({ loading: false }); // offline: keep the copy on the phone
            return;
          }
          const rows = (data as MoneyEntry[]).map(normalize);
          const merged = withPending('money_owed', rows, (e) => e.user_id === userId).map(normalize).sort(sortEntries);
          set((s) => ({ byUser: { ...s.byUser, [userId]: merged }, loading: false }));
        },

        add: ({ userId, kind, personName, personId, amount, note, givenOn, dueOn }) => {
          const name = personName.trim();
          if (!name) return 'Who is it? Enter a name or pick a family member.';
          if (!(amount > 0)) return 'Enter an amount above 0.';
          if (amount >= 1e9) return 'That amount is too large.';
          const now = new Date().toISOString();
          const row: MoneyEntry = {
            id: uuid(),
            user_id: userId,
            direction: kindMeta[kind].direction,
            kind,
            person_name: name.slice(0, 60),
            person_id: personId,
            amount: round2(amount),
            payments: [],
            note: (note ?? '').trim().slice(0, 200),
            given_on: givenOn,
            due_on: dueOn,
            settled: false,
            created_at: now,
            updated_at: now,
          };
          set((s) => ({ byUser: { ...s.byUser, [userId]: [row, ...(s.byUser[userId] ?? [])].sort(sortEntries) } }));
          queueChange('money_owed', 'insert', row.id, { ...row });
          return null;
        },

        edit: (userId, id, patch) => {
          const cur = find(userId, id);
          if (!cur) return;
          const full = { ...patch } as Partial<MoneyEntry>;
          if (patch.kind) full.direction = kindMeta[patch.kind].direction;
          if (patch.amount != null) full.amount = round2(patch.amount);
          if (patch.person_name != null) full.person_name = patch.person_name.trim().slice(0, 60);
          if (patch.note != null) full.note = patch.note.trim().slice(0, 200);
          const merged = { ...cur, ...full };
          full.settled = paidOf(merged) >= merged.amount;
          full.updated_at = new Date().toISOString();
          patchLocal(userId, id, (e) => ({ ...e, ...full }));
          queueChange('money_owed', 'update', id, full);
        },

        addPayment: (userId, id, amount, on, note) => {
          const cur = find(userId, id);
          if (!cur) return 'Entry not found.';
          const left = remainingOf(cur);
          if (!(amount > 0)) return 'Enter an amount above 0.';
          if (round2(amount) > left) return `Only ${left} is left on this.`;
          const payments = [...cur.payments, { id: uuid(), amount: round2(amount), on, ...(note?.trim() ? { note: note.trim().slice(0, 80) } : {}) }];
          const settled = paidOf({ ...cur, payments }) >= cur.amount;
          const patch = { payments, settled, updated_at: new Date().toISOString() };
          patchLocal(userId, id, (e) => ({ ...e, ...patch }));
          queueChange('money_owed', 'update', id, patch);
          return null;
        },

        removePayment: (userId, id, paymentId) => {
          const cur = find(userId, id);
          if (!cur) return;
          const payments = cur.payments.filter((p) => p.id !== paymentId);
          const patch = { payments, settled: paidOf({ ...cur, payments }) >= cur.amount, updated_at: new Date().toISOString() };
          patchLocal(userId, id, (e) => ({ ...e, ...patch }));
          queueChange('money_owed', 'update', id, patch);
        },

        settle: (userId, id, settled) => {
          const cur = find(userId, id);
          if (!cur) return;
          let payments = cur.payments;
          // "Fully returned" records the rest as one final return, so totals stay right.
          if (settled) {
            const left = remainingOf(cur);
            if (left > 0) payments = [...payments, { id: uuid(), amount: left, on: toDateKey(new Date()), note: 'Rest returned' }];
          }
          const patch = { payments, settled, updated_at: new Date().toISOString() };
          patchLocal(userId, id, (e) => ({ ...e, ...patch }));
          queueChange('money_owed', 'update', id, patch);
        },

        remove: (userId, id) => {
          patchLocal(userId, id, () => null);
          queueChange('money_owed', 'delete', id);
        },
      };
    },
    {
      name: 'familyhub-money',
      storage: createJSONStorage(() => AsyncStorage),
      partialize: (s) => ({ byUser: s.byUser }),
    }
  )
);

// Reload after changes made offline reach the server.
onSynced((tables) => {
  if (tables.includes('money_owed') && lastUser) useMoneyStore.getState().load(lastUser);
});


// ---------------------------------------------------------------------------
// Reminders on the return-by date (scheduled on the phone, work offline)
// ---------------------------------------------------------------------------

const MONEY_PREFIX = 'money:';

async function rescheduleMoneyReminders(userId: string | null) {
  const { Platform } = await import('react-native');
  if (Platform.OS === 'web') return;
  const Notifications = await import('expo-notifications');
  try {
    const existing = await Notifications.getAllScheduledNotificationsAsync();
    await Promise.all(
      existing
        .filter((n) => n.identifier.startsWith(MONEY_PREFIX))
        .map((n) => Notifications.cancelScheduledNotificationAsync(n.identifier).catch(() => {}))
    );
    if (!userId || !(await Notifications.getPermissionsAsync()).granted) return;
    const now = Date.now();
    const list = (useMoneyStore.getState().byUser[userId] ?? []).filter((e) => e.due_on && remainingOf(e) > 0);
    for (const e of list.slice(0, 30)) {
      const at = fromKeyAt(e.due_on!, 10); // 10:00 AM on the due date
      if (at.getTime() <= now) continue;
      const left = remainingOf(e);
      await Notifications.scheduleNotificationAsync({
        identifier: `${MONEY_PREFIX}${e.id}`,
        content: {
          title: e.direction === 'to_get' ? `💰 ${e.person_name} should return money today` : `💸 Return money to ${e.person_name} today`,
          body: `${left.toLocaleString('en-IN')} ${e.direction === 'to_get' ? 'to get back' : 'to give back'}${e.note ? ` · ${e.note}` : ''}`,
          data: { kind: 'money-reminder', id: e.id },
        },
        trigger: {
          type: Notifications.SchedulableTriggerInputTypes.DATE,
          date: at,
          ...(Platform.OS === 'android' ? { channelId: 'familyhub-task-reminders' } : {}),
        },
      });
    }
  } catch {
    // best-effort
  }
}

function fromKeyAt(key: string, hour: number) {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, (m ?? 1) - 1, d ?? 1, hour, 0, 0);
}

let moneyTimer: ReturnType<typeof setTimeout> | null = null;
/** Call once at app start with the signed-in user. Keeps due reminders in step. */
export function watchMoneyReminders(userId: string | null): () => void {
  const soon = () => {
    if (moneyTimer) clearTimeout(moneyTimer);
    moneyTimer = setTimeout(() => rescheduleMoneyReminders(userId), 1500);
  };
  soon();
  const unsub = useMoneyStore.subscribe((s, prev) => {
    if (!userId || s.byUser[userId] !== prev.byUser[userId]) soon();
  });
  return () => {
    unsub();
    if (moneyTimer) clearTimeout(moneyTimer);
  };
}
