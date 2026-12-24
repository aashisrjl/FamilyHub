import { create } from 'zustand';
import { supabase } from './supabase';
import { markNetwork, onSynced, queueChange, useSyncStore, uuid, withPending } from './offline';
import { colors } from './theme';
import type { Budget, Expense, ExpenseCategory } from './types';
import {
  Utensils,
  ShoppingCart,
  Bus,
  Receipt,
  ShoppingBag,
  HeartPulse,
  GraduationCap,
  Film,
  House,
  Ellipsis,
} from 'lucide-react-native';

export const CURRENCY = 'Rs.';

export type ExpenseScope = 'family' | 'personal';

/**
 * Which expenses a view shows.
 * - family: everything recorded in the family.
 * - personal: everything *you* paid — your private expenses plus your share
 *   you recorded in the family (it's still your money).
 */
export function inScope(
  e: { family_id: string | null; user_id: string },
  scope: ExpenseScope,
  userId: string | null | undefined,
  familyId: string | null
): boolean {
  if (scope === 'family') return !!familyId && e.family_id === familyId;
  return !!userId && e.user_id === userId && (e.family_id === null || e.family_id === familyId);
}

export const categoryMeta: Record<
  ExpenseCategory,
  { label: string; color: string; bg: string; Icon: typeof Utensils }
> = {
  food: { label: 'Food', color: colors.primary[600], bg: colors.primary[50], Icon: Utensils },
  groceries: { label: 'Groceries', color: colors.accent[600], bg: colors.accent[50], Icon: ShoppingCart },
  transport: { label: 'Transport', color: colors.secondary[600], bg: colors.secondary[50], Icon: Bus },
  bills: { label: 'Bills', color: colors.warning[700], bg: colors.warning[50], Icon: Receipt },
  rent: { label: 'Rent', color: '#6D4AFF', bg: '#F2EEFF', Icon: House },
  shopping: { label: 'Shopping', color: '#C2378A', bg: '#FDEEF6', Icon: ShoppingBag },
  health: { label: 'Health', color: colors.error[600], bg: colors.error[50], Icon: HeartPulse },
  education: { label: 'Education', color: '#0E7C86', bg: '#E8F7F8', Icon: GraduationCap },
  entertainment: { label: 'Fun', color: '#8A5A00', bg: '#FFF6E0', Icon: Film },
  other: { label: 'Other', color: colors.neutral[600], bg: colors.neutral[100], Icon: Ellipsis },
};

export const categoryOrder: ExpenseCategory[] = [
  'food',
  'groceries',
  'transport',
  'bills',
  'rent',
  'shopping',
  'health',
  'education',
  'entertainment',
  'other',
];

export function formatMoney(amount: number, opts: { compact?: boolean } = {}): string {
  const value = Number(amount) || 0;
  if (opts.compact && Math.abs(value) >= 100000) {
    return `${CURRENCY} ${(value / 100000).toFixed(1).replace(/\.0$/, '')}L`;
  }
  const hasDecimals = Math.round(value * 100) % 100 !== 0;
  return `${CURRENCY} ${value.toLocaleString('en-IN', {
    minimumFractionDigits: hasDecimals ? 2 : 0,
    maximumFractionDigits: 2,
  })}`;
}

/** Local YYYY-MM-DD for a date (avoids UTC shifting). */
export function toDateKey(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function fromDateKey(key: string): Date {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, (m ?? 1) - 1, d ?? 1);
}

export function monthRange(d: Date): { start: string; end: string; days: number } {
  const first = new Date(d.getFullYear(), d.getMonth(), 1);
  const last = new Date(d.getFullYear(), d.getMonth() + 1, 0);
  return { start: toDateKey(first), end: toDateKey(last), days: last.getDate() };
}

export function formatDayLabel(key: string): string {
  const date = fromDateKey(key);
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  if (key === toDateKey(today)) return 'Today';
  if (key === toDateKey(yesterday)) return 'Yesterday';
  return date.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
}

export function formatMonthLabel(d: Date): string {
  return d.toLocaleDateString([], { month: 'long', year: 'numeric' });
}

export function sumAmounts(list: Expense[]): number {
  return list.reduce((s, e) => s + Number(e.amount || 0), 0);
}

// ---------------------------------------------------------------------------
// Store: loads the current and previous month for both scopes so Home and the
// Expenses tab share one source of truth.
// ---------------------------------------------------------------------------

interface ExpenseState {
  expenses: Expense[];
  loadedRange: { start: string; end: string } | null;
  month: Date;
  loading: boolean;
  error: string | null;
  load: (userId: string, familyId: string | null, monthDate: Date) => Promise<void>;
  add: (input: {
    userId: string;
    familyId: string | null;
    amount: number;
    category: ExpenseCategory;
    note?: string;
    spentOn: string;
  }) => Promise<{ error: string | null }>;
  update: (
    id: string,
    patch: { amount: number; category: ExpenseCategory; note?: string; spentOn: string; familyId: string | null }
  ) => Promise<{ error: string | null }>;
  remove: (id: string) => Promise<void>;
  subscribe: (userId: string, familyId: string | null) => () => void;

  budgets: Budget[];
  loadBudgets: (userId: string, familyId: string | null) => Promise<void>;
  /** Set (amount > 0) or clear (amount null/0) budgets for one scope. */
  saveBudgets: (input: {
    userId: string;
    familyId: string | null; // null = personal
    entries: { category: ExpenseCategory | null; amount: number | null }[];
  }) => Promise<{ error: string | null }>;
}

const byNewest = (a: Expense, b: Expense) =>
  a.spent_on === b.spent_on ? (b.created_at ?? '').localeCompare(a.created_at ?? '') : b.spent_on.localeCompare(a.spent_on);
const expenseKey = (userId: string, familyId: string | null) => `${userId}:${familyId ?? 'solo'}`;
let lastLoad: { userId: string; familyId: string | null; month: Date } | null = null;

const expenseChannels = new Map<string, { channel: ReturnType<typeof supabase.channel>; count: number }>();

export const useExpenseStore = create<ExpenseState>((set, get) => ({
  expenses: [],
  loadedRange: null,
  month: new Date(),
  loading: false,
  error: null,

  load: async (userId, familyId, monthDate) => {
    // Load selected month plus the previous one (for comparison).
    const prev = new Date(monthDate.getFullYear(), monthDate.getMonth() - 1, 1);
    const start = monthRange(prev).start;
    const end = monthRange(monthDate).end;
    lastLoad = { userId, familyId, month: monthDate };
    const key = expenseKey(userId, familyId);
    const belongs = (e: Expense) => (e.family_id ? e.family_id === familyId : e.user_id === userId);
    const saved = useSyncStore.getState().expenses[key];
    // Show the copy saved on the phone at once (all there is when offline).
    if (!get().expenses.length && saved) {
      set({ expenses: withPending('expenses', saved, belongs).sort(byNewest), loadedRange: { start, end } });
    }
    set({ month: monthDate, ...(get().expenses.length ? {} : { loading: true }) });

    const filter = familyId
      ? `user_id.eq.${userId},family_id.eq.${familyId}`
      : `user_id.eq.${userId}`;

    let data: unknown = null;
    let error: { message: string } | null = null;
    try {
      ({ data, error } = await supabase
        .from('expenses')
        .select('*')
        .or(filter)
        .gte('spent_on', start)
        .lte('spent_on', end)
        .order('spent_on', { ascending: false })
        .order('created_at', { ascending: false }));
    } catch (e) {
      error = e as { message: string };
    }
    markNetwork(error);

    if (error) {
      // Offline: keep showing the saved copy (with changes waiting to upload).
      if (saved) {
        set({ expenses: withPending('expenses', saved, belongs).sort(byNewest), loading: false, error: null });
      } else {
        set({ loading: false, error: error.message });
      }
      return;
    }
    const rows = ((data as Expense[]) ?? []).map((e) => ({ ...e, amount: Number(e.amount) }));
    // Personal expenses are only the user's own; family expenses only for current family.
    const visible = rows.filter(belongs);
    useSyncStore.getState().cacheSet('expenses', key, visible);
    set({
      expenses: withPending('expenses', visible, belongs).sort(byNewest),
      loadedRange: { start, end },
      loading: false,
      error: null,
    });
  },

  add: async ({ userId, familyId, amount, category, note, spentOn }) => {
    // Saved on the phone at once; uploaded now, or when back online.
    const row: Expense = {
      id: uuid(),
      user_id: userId,
      family_id: familyId,
      amount,
      category,
      note: note?.trim() || null,
      spent_on: spentOn,
      created_at: new Date().toISOString(),
    };
    set((s) => ({ expenses: [row, ...s.expenses].sort(byNewest) }));
    queueChange('expenses', 'insert', row.id, { ...row });
    return { error: null };
  },

  update: async (id, { amount, category, note, spentOn, familyId }) => {
    const patch = { amount, category, note: note?.trim() || null, spent_on: spentOn, family_id: familyId };
    set((s) => ({ expenses: s.expenses.map((e) => (e.id === id ? { ...e, ...patch } : e)).sort(byNewest) }));
    queueChange('expenses', 'update', id, patch);
    return { error: null };
  },

  budgets: [],

  loadBudgets: async (userId, familyId) => {
    const filter = familyId
      ? `family_id.eq.${familyId},and(user_id.eq.${userId},family_id.is.null)`
      : `and(user_id.eq.${userId},family_id.is.null)`;
    const key = expenseKey(userId, familyId);
    let data: unknown = null;
    let error: { message: string } | null = null;
    try {
      ({ data, error } = await supabase.from('budgets').select('*').or(filter));
    } catch (e) {
      error = e as { message: string };
    }
    markNetwork(error);
    if (error) {
      const saved = useSyncStore.getState().budgets[key];
      if (saved) set({ budgets: saved });
      else set({ error: error.message });
      return;
    }
    const budgets = ((data as Budget[]) ?? []).map((b) => ({ ...b, amount: Number(b.amount) }));
    useSyncStore.getState().cacheSet('budgets', key, budgets);
    set({ budgets });
  },

  saveBudgets: async ({ userId, familyId, entries }) => {
    if (!useSyncStore.getState().online) return { error: 'Budgets need internet to change. Your expenses still save offline.' };
    const existing = get().budgets.filter((b) => (familyId ? b.family_id === familyId : b.family_id === null));
    for (const entry of entries) {
      const match = existing.find((b) => (b.category ?? null) === (entry.category ?? null));
      const amount = entry.amount && entry.amount > 0 ? Math.round(entry.amount * 100) / 100 : null;
      let error: { message: string } | null = null;
      if (match && amount) {
        ({ error } = await supabase
          .from('budgets')
          .update({ amount, updated_at: new Date().toISOString() })
          .eq('id', match.id));
      } else if (match && !amount) {
        ({ error } = await supabase.from('budgets').delete().eq('id', match.id));
      } else if (!match && amount) {
        ({ error } = await supabase
          .from('budgets')
          .insert({ user_id: userId, family_id: familyId, category: entry.category, amount }));
      }
      if (error) return { error: error.message };
    }
    await get().loadBudgets(userId, familyId);
    return { error: null };
  },

  remove: async (id) => {
    set((s) => ({ expenses: s.expenses.filter((e) => e.id !== id) }));
    queueChange('expenses', 'delete', id);
  },

  subscribe: (userId, familyId) => {
    // Home and Expenses both subscribe; share one channel per key, since
    // supabase.channel(name) returns the existing (already subscribed) channel.
    const key = `expenses-${userId}-${familyId ?? 'solo'}`;
    let entry = expenseChannels.get(key);
    if (!entry) {
      const channel = supabase
        .channel(key)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'expenses' }, () => {
          get().load(userId, familyId, get().month);
        })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'budgets' }, () => {
          get().loadBudgets(userId, familyId);
        })
        .subscribe();
      entry = { channel, count: 0 };
      expenseChannels.set(key, entry);
    }
    entry.count += 1;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const current = expenseChannels.get(key);
      if (!current) return;
      current.count -= 1;
      if (current.count <= 0) {
        expenseChannels.delete(key);
        supabase.removeChannel(current.channel);
      }
    };
  },
}));

// Reload once changes made offline have reached the server.
onSynced((tables) => {
  if (tables.includes('expenses') && lastLoad) {
    useExpenseStore.getState().load(lastLoad.userId, lastLoad.familyId, lastLoad.month);
  }
});

// ---------------------------------------------------------------------------
// Budget helpers
// ---------------------------------------------------------------------------

export type BudgetLevel = 'ok' | 'warn' | 'over';

export function budgetLevel(spent: number, limit: number): BudgetLevel {
  if (limit <= 0) return 'ok';
  const pct = spent / limit;
  if (pct > 1) return 'over';
  if (pct >= 0.8) return 'warn';
  return 'ok';
}

export const budgetColors: Record<BudgetLevel, { fill: string; text: string; bg: string }> = {
  ok: { fill: colors.success[500], text: colors.success[700], bg: colors.success[50] },
  warn: { fill: colors.warning[500], text: colors.warning[700], bg: colors.warning[50] },
  over: { fill: colors.error[500], text: colors.error[700], bg: colors.error[50] },
};

/** Budgets for one scope: overall limit + per-category limits. */
export function budgetsFor(budgets: Budget[], scope: ExpenseScope, familyId: string | null) {
  const list = budgets.filter((b) => (scope === 'family' ? !!familyId && b.family_id === familyId : b.family_id === null));
  const overall = list.find((b) => !b.category) ?? null;
  const byCategory = new Map<ExpenseCategory, number>();
  list.forEach((b) => b.category && byCategory.set(b.category, b.amount));
  return { overall, byCategory };
}
