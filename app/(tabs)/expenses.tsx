import { summarize, useMoneyStore } from '@/lib/money';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  StyleSheet,
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  TextInput,
  Platform,
  KeyboardAvoidingView,
  Alert,
} from 'react-native';
import { Stack, useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import * as Haptics from 'expo-haptics';
import { Plus, ChevronLeft, ChevronRight, Trash2, Wallet, Users, User as UserIcon, TrendingUp, TrendingDown, Target, Pencil, X, HandCoins
} from 'lucide-react-native';
import { useAuthStore } from '@/lib/auth-store';
import { useFamilyStore } from '@/lib/family-store';
import { colors, typography, radius, spacing } from '@/lib/theme';
import { inScope,
  useExpenseStore,
  categoryMeta,
  categoryOrder,
  formatMoney,
  toDateKey,
  fromDateKey,
  monthRange,
  formatDayLabel,
  formatMonthLabel,
  sumAmounts,
  CURRENCY,
  budgetsFor,
  budgetLevel,
  budgetColors,
  type ExpenseScope,
} from '@/lib/expenses';
import type { Expense, ExpenseCategory } from '@/lib/types';
import { Avatar } from '@/components/Avatar';
import { Button } from '@/components/Button';
import { ModalBase } from '@/components/ModalBase';
import { EmptyState, LoadingState } from '@/components/States';
import { ModeSwitch } from '@/components/ModeSwitch';
import { DateField } from '@/components/DateField';
import { useAppMode } from '@/lib/mode-store';

type Period = 'daily' | 'weekly' | 'monthly';

const DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
/** Monday of the week containing d. */
function weekStart(d: Date): Date {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7));
  return x;
}
function addDays(d: Date, n: number): Date {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
}
function weekLabel(startD: Date): string {
  const endD = addDays(startD, 6);
  const f = (d: Date, withMonth: boolean) => d.toLocaleDateString([], withMonth ? { month: 'short', day: 'numeric' } : { day: 'numeric' });
  const sameMonth = startD.getMonth() === endD.getMonth();
  const thisWeek = toDateKey(weekStart(new Date())) === toDateKey(startD);
  return thisWeek ? 'This week' : `${f(startD, true)} – ${f(endD, !sameMonth)}`;
}

export default function ExpensesScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ add?: string; scope?: string }>();
  const { user } = useAuthStore();
  const { family, members } = useFamilyStore();
  const { expenses, loading, load, add, update, remove, subscribe, budgets, loadBudgets, saveBudgets } = useExpenseStore();

  const [scope] = useAppMode(!!family);
  const [period, setPeriod] = useState<Period>('monthly');
  const [cursor, setCursor] = useState<Date>(new Date());
  const [showAdd, setShowAdd] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [showBudget, setShowBudget] = useState(false);
  const [budgetDraft, setBudgetDraft] = useState<Record<string, string>>({});
  const [budgetSaving, setBudgetSaving] = useState(false);
  const [budgetError, setBudgetError] = useState<string | null>(null);

  // Form
  const [amount, setAmount] = useState('');
  const [category, setCategory] = useState<ExpenseCategory>('food');
  const [note, setNote] = useState('');
  const [spentOn, setSpentOn] = useState(toDateKey(new Date()));
  const [formScope, setFormScope] = useState<ExpenseScope>('family');
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const familyId = family?.id ?? null;
  const effectiveScope: ExpenseScope = family ? scope : 'personal';
  const moneyEntries = useMoneyStore((st) => (user?.id ? st.byUser[user.id] : undefined));
  const moneySum = useMemo(() => summarize(moneyEntries ?? []), [moneyEntries]);
  useEffect(() => {
    if (user?.id) useMoneyStore.getState().load(user.id);
  }, [user?.id]);

  // Weekly view: load the month the week ends in (plus the one before, as always).
  const wStart = weekStart(cursor);
  const wEnd = addDays(wStart, 6);
  const dataMonth = period === 'weekly' && wEnd <= new Date() ? wEnd : period === 'weekly' ? new Date() : cursor;
  const monthKey = `${dataMonth.getFullYear()}-${dataMonth.getMonth()}`;

  useFocusEffect(
    useCallback(() => {
      if (user) {
        load(user.id, familyId, dataMonth);
        loadBudgets(user.id, familyId);
      }
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [user?.id, familyId, monthKey])
  );

  useEffect(() => {
    if (!user) return;
    return subscribe(user.id, familyId);
  }, [user?.id, familyId, subscribe]);

  // Open the add sheet when navigated with ?add=1 (from Home quick actions)
  useEffect(() => {
    if (params.add) {
      openAdd(params.scope === 'personal' || params.scope === 'family' ? (params.scope as ExpenseScope) : undefined);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.add]);

  const scoped = useMemo(
    () =>
      expenses.filter((e) =>
        inScope(e, effectiveScope, user?.id, familyId)
      ),
    [expenses, effectiveScope, familyId, user?.id]
  );

  const { start, end, days } = monthRange(cursor);
  const monthItems = useMemo(() => scoped.filter((e) => e.spent_on >= start && e.spent_on <= end), [scoped, start, end]);
  const prevMonth = new Date(cursor.getFullYear(), cursor.getMonth() - 1, 1);
  const prevRange = monthRange(prevMonth);
  const prevMonthTotal = sumAmounts(scoped.filter((e) => e.spent_on >= prevRange.start && e.spent_on <= prevRange.end));

  const dayKey = toDateKey(cursor);
  const dayItems = useMemo(() => scoped.filter((e) => e.spent_on === dayKey), [scoped, dayKey]);

  const monthTotal = sumAmounts(monthItems);
  const dayTotal = sumAmounts(dayItems);

  const todayKey = toDateKey(new Date());
  const isCurrentMonth = start <= todayKey && todayKey <= end;
  const elapsedDays = isCurrentMonth ? new Date().getDate() : days;
  const dailyAvg = elapsedDays > 0 ? monthTotal / elapsedDays : 0;
  const changePct = prevMonthTotal > 0 ? ((monthTotal - prevMonthTotal) / prevMonthTotal) * 100 : null;

  // Budgets for the visible scope (they repeat every month)
  const { overall: overallBudget, byCategory: catBudgets } = budgetsFor(budgets, effectiveScope, familyId);
  const budgetLimit = overallBudget?.amount ?? 0;
  const budgetPct = budgetLimit > 0 ? (monthTotal / budgetLimit) * 100 : 0;
  const budgetLvl = budgetLevel(monthTotal, budgetLimit);
  const daysLeft = isCurrentMonth ? days - new Date().getDate() + 1 : 0;
  const perDayLeft = budgetLimit > 0 && daysLeft > 0 ? Math.max(0, budgetLimit - monthTotal) / daysLeft : 0;

  // Week (Mon–Sun) containing the cursor
  const weekStartKey = toDateKey(wStart);
  const weekEndKey = toDateKey(wEnd);
  const weekItems = useMemo(
    () => scoped.filter((e) => e.spent_on >= weekStartKey && e.spent_on <= weekEndKey),
    [scoped, weekStartKey, weekEndKey]
  );
  const weekTotal = sumAmounts(weekItems);
  const prevWeekStartKey = toDateKey(addDays(wStart, -7));
  const prevWeekEndKey = toDateKey(addDays(wStart, -1));
  const prevWeekTotal = sumAmounts(scoped.filter((e) => e.spent_on >= prevWeekStartKey && e.spent_on <= prevWeekEndKey));
  const weekChangePct = prevWeekTotal > 0 ? ((weekTotal - prevWeekTotal) / prevWeekTotal) * 100 : null;
  const weekElapsed = todayKey > weekEndKey ? 7 : todayKey < weekStartKey ? 0 : Math.round((fromDateKey(todayKey).getTime() - wStart.getTime()) / 86400000) + 1;
  const weekBars = useMemo(() => {
    const arr = [0, 0, 0, 0, 0, 0, 0];
    weekItems.forEach((e) => {
      const i = Math.round((fromDateKey(e.spent_on).getTime() - wStart.getTime()) / 86400000);
      if (i >= 0 && i < 7) arr[i] += Number(e.amount);
    });
    return arr;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [weekItems, weekStartKey]);
  const maxWeekBar = Math.max(1, ...weekBars);

  const periodItems = period === 'daily' ? dayItems : period === 'weekly' ? weekItems : monthItems;
  const periodTotal = period === 'daily' ? dayTotal : period === 'weekly' ? weekTotal : monthTotal;
  const periodLabel = period === 'daily' ? formatDayLabel(dayKey) : period === 'weekly' ? weekLabel(wStart) : formatMonthLabel(cursor);

  // Inspect one member's spending (family view): filters categories + transactions.
  const [memberFilter, setMemberFilter] = useState<string | null>(null);
  useEffect(() => {
    if (effectiveScope !== 'family') setMemberFilter(null);
  }, [effectiveScope]);
  const viewItems = useMemo(
    () => (memberFilter ? periodItems.filter((e) => e.user_id === memberFilter) : periodItems),
    [periodItems, memberFilter]
  );
  const viewTotal = memberFilter ? sumAmounts(viewItems) : periodTotal;

  // Category breakdown
  const byCategory = useMemo(() => {
    const map = new Map<ExpenseCategory, number>();
    viewItems.forEach((e) => map.set(e.category, (map.get(e.category) ?? 0) + Number(e.amount)));
    return [...map.entries()].sort((a, b) => b[1] - a[1]);
  }, [viewItems]);

  // Member breakdown (family only)
  const byMember = useMemo(() => {
    const map = new Map<string, { total: number; count: number; cats: Map<ExpenseCategory, number> }>();
    // Everyone in the family appears, even with nothing spent.
    members.forEach((m) => map.set(m.id, { total: 0, count: 0, cats: new Map() }));
    periodItems.forEach((e) => {
      const row = map.get(e.user_id) ?? { total: 0, count: 0, cats: new Map() };
      row.total += Number(e.amount);
      row.count += 1;
      row.cats.set(e.category, (row.cats.get(e.category) ?? 0) + Number(e.amount));
      map.set(e.user_id, row);
    });
    return [...map.entries()]
      .map(([uid, r]) => {
        const top = [...r.cats.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
        return { uid, total: r.total, count: r.count, top };
      })
      .sort((a, b) => b.total - a.total);
  }, [periodItems, members]);

  // Day bars for the month
  const dailyBars = useMemo(() => {
    const arr = new Array(days).fill(0) as number[];
    monthItems.forEach((e) => {
      const d = fromDateKey(e.spent_on).getDate();
      arr[d - 1] += Number(e.amount);
    });
    return arr;
  }, [monthItems, days]);
  const maxBar = Math.max(1, ...dailyBars);

  // Group list by day
  const grouped = useMemo(() => {
    const groups: { key: string; items: Expense[]; total: number }[] = [];
    viewItems.forEach((e) => {
      let g = groups.find((x) => x.key === e.spent_on);
      if (!g) {
        g = { key: e.spent_on, items: [], total: 0 };
        groups.push(g);
      }
      g.items.push(e);
      g.total += Number(e.amount);
    });
    return groups;
  }, [viewItems]);

  const memberName = (id: string) =>
    id === user?.id ? 'You' : members.find((m) => m.id === id)?.display_name ?? 'Member';
  const colorIndexFor = (id: string) => Math.max(0, members.findIndex((m) => m.id === id));

  const shift = (dir: -1 | 1) => {
    const d = new Date(cursor);
    if (period === 'daily') d.setDate(d.getDate() + dir);
    else if (period === 'weekly') d.setDate(d.getDate() + dir * 7);
    else d.setMonth(d.getMonth() + dir, 1);
    setCursor(d);
  };
  const canGoForward =
    period === 'daily' ? dayKey < todayKey : period === 'weekly' ? weekEndKey < todayKey : cursor.getFullYear() * 12 + cursor.getMonth() < new Date().getFullYear() * 12 + new Date().getMonth();

  function openAdd(forceScope?: ExpenseScope) {
    setAmount('');
    setCategory('food');
    setNote('');
    setSpentOn(period === 'daily' ? dayKey : todayKey);
    setFormScope(forceScope ?? (family ? effectiveScope : 'personal'));
    setFormError(null);
    setEditingId(null);
    setShowAdd(true);
  }

  function openEdit(e: Expense) {
    setEditingId(e.id);
    setAmount(String(e.amount));
    setCategory(e.category);
    setNote(e.note ?? '');
    setSpentOn(e.spent_on);
    setFormScope(e.family_id ? 'family' : 'personal');
    setFormError(null);
    setShowAdd(true);
  }

  function openBudget() {
    const draft: Record<string, string> = { __all__: overallBudget ? String(overallBudget.amount) : '' };
    categoryOrder.forEach((c) => {
      const v = catBudgets.get(c);
      draft[c] = v ? String(v) : '';
    });
    setBudgetDraft(draft);
    setBudgetError(null);
    setShowBudget(true);
  }

  const handleSaveBudget = async () => {
    if (!user) return;
    const parse = (v?: string) => {
      const n = parseFloat((v ?? '').replace(/,/g, ''));
      return isNaN(n) || n <= 0 ? null : n;
    };
    const overallAmt = parse(budgetDraft.__all__);
    const catTotal = categoryOrder.reduce((sum, c) => sum + (parse(budgetDraft[c]) ?? 0), 0);
    if (overallAmt && catTotal > overallAmt) {
      setBudgetError(`Category limits add up to ${formatMoney(catTotal)}, more than the monthly limit.`);
      return;
    }
    setBudgetSaving(true);
    const { error } = await saveBudgets({
      userId: user.id,
      familyId: effectiveScope === 'family' ? familyId : null,
      entries: [
        { category: null, amount: overallAmt },
        ...categoryOrder.map((c) => ({ category: c, amount: parse(budgetDraft[c]) })),
      ],
    });
    setBudgetSaving(false);
    if (error) {
      setBudgetError(error);
      return;
    }
    if (Platform.OS !== 'web') Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    setShowBudget(false);
  };

  /** After saving, tell the user if this pushed them close to / over a budget. */
  const warnIfOverBudget = (scopeSaved: ExpenseScope, dateKeySaved: string, cat: ExpenseCategory) => {
    const all = useExpenseStore.getState().expenses;
    const r = monthRange(fromDateKey(dateKeySaved));
    const checks: { label: string; spent: number; limit: number }[] = [];
    // A family expense you paid also counts toward your personal budget.
    const scopes: ExpenseScope[] = scopeSaved === 'family' ? ['family', 'personal'] : ['personal'];
    scopes.forEach((sc) => {
      const items = all.filter(
        (e) => inScope(e, sc, user?.id, familyId) && e.spent_on >= r.start && e.spent_on <= r.end
      );
      const b = budgetsFor(useExpenseStore.getState().budgets, sc, familyId);
      const prefix = scopes.length > 1 ? `${sc} ` : '';
      if (b.overall) checks.push({ label: `${prefix}monthly`, spent: sumAmounts(items), limit: b.overall.amount });
      const catLimit = b.byCategory.get(cat);
      if (catLimit)
        checks.push({
          label: `${prefix}${categoryMeta[cat].label}`,
          spent: sumAmounts(items.filter((e) => e.category === cat)),
          limit: catLimit,
        });
    });
    const worst = checks
      .map((c) => ({ ...c, lvl: budgetLevel(c.spent, c.limit) }))
      .filter((c) => c.lvl !== 'ok')
      .sort((a, b2) => b2.spent / b2.limit - a.spent / a.limit)[0];
    if (!worst) return;
    const pct = Math.round((worst.spent / worst.limit) * 100);
    const title = worst.lvl === 'over' ? 'Over budget' : 'Budget almost used';
    const msg =
      worst.lvl === 'over'
        ? `You're ${formatMoney(worst.spent - worst.limit)} over your ${worst.label} budget (${pct}% used).`
        : `You've used ${pct}% of your ${worst.label} budget. ${formatMoney(worst.limit - worst.spent)} left.`;
    if (Platform.OS === 'web') {
      // eslint-disable-next-line no-alert
      if (typeof window !== 'undefined') window.alert(`${title}\n\n${msg}`);
    } else {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
      Alert.alert(title, msg);
    }
  };

  const handleSave = async () => {
    if (!user) return;
    const value = parseFloat(amount.replace(/,/g, ''));
    if (!value || value <= 0) {
      setFormError('Enter an amount greater than 0.');
      return;
    }
    const dateKey = spentOn;
    if (dateKey > todayKey) {
      setFormError('Date cannot be in the future.');
      return;
    }
    setSaving(true);
    const payload = {
      familyId: formScope === 'family' ? familyId : null,
      amount: Math.round(value * 100) / 100,
      category,
      note,
      spentOn: dateKey,
    };
    const { error } = editingId ? await update(editingId, payload) : await add({ userId: user.id, ...payload });
    setSaving(false);
    if (error) {
      setFormError(error);
      return;
    }
    if (Platform.OS !== 'web') Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    setShowAdd(false);
    setEditingId(null);
    warnIfOverBudget(formScope, dateKey, category);
  };

  const confirmDelete = (e: Expense) => {
    const run = () => {
      setShowAdd(false);
      setEditingId(null);
      remove(e.id);
    };
    const msg = `Delete ${formatMoney(e.amount)} (${categoryMeta[e.category]?.label ?? 'Other'})?`;
    if (Platform.OS === 'web') {
      // eslint-disable-next-line no-alert
      if (typeof window !== 'undefined' && window.confirm(msg)) run();
    } else {
      Alert.alert('Delete expense', msg, [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Delete', style: 'destructive', onPress: run },
      ]);
    }
  };

  const yesterdayKey = (() => {
    const d = new Date();
    d.setDate(d.getDate() - 1);
    return toDateKey(d);
  })();

  return (
    <View style={styles.container}>
      <Stack.Screen options={{ headerShown: false }} />
      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        <View style={styles.header}>
          <View>
            <Text style={styles.eyebrow}>Money</Text>
            <Text style={styles.screenTitle}>Expenses</Text>
          </View>
          <TouchableOpacity style={styles.addButton} onPress={() => openAdd()} accessibilityLabel="Add expense">
            <Plus size={24} color={colors.neutral[0]} strokeWidth={2.5} />
          </TouchableOpacity>
        </View>

        <ModeSwitch />

        {/* Period + navigator */}
        <View style={styles.periodRow}>
          <View style={styles.pills}>
            {(['daily', 'weekly', 'monthly'] as Period[]).map((p) => (
              <TouchableOpacity
                key={p}
                style={[styles.pill, period === p && styles.pillActive]}
                onPress={() => {
                  setPeriod(p);
                  if (p !== 'monthly' && !isCurrentMonth) setCursor(fromDateKey(end));
                }}
              >
                <Text style={[styles.pillText, period === p && styles.pillTextActive]}>{p === 'daily' ? 'Daily' : p === 'weekly' ? 'Weekly' : 'Monthly'}</Text>
              </TouchableOpacity>
            ))}
          </View>
          <View style={styles.navigator}>
            <TouchableOpacity onPress={() => shift(-1)} hitSlop={10} style={styles.navBtn}>
              <ChevronLeft size={18} color={colors.neutral[700]} strokeWidth={2.2} />
            </TouchableOpacity>
            <Text style={styles.navLabel} numberOfLines={1}>
              {periodLabel}
            </Text>
            <TouchableOpacity onPress={() => canGoForward && shift(1)} hitSlop={10} style={[styles.navBtn, !canGoForward && { opacity: 0.3 }]}>
              <ChevronRight size={18} color={colors.neutral[700]} strokeWidth={2.2} />
            </TouchableOpacity>
          </View>
        </View>

        {/* Summary card */}
        <View style={styles.hero}>
          <Text style={styles.heroLabel}>
            {effectiveScope === 'family' ? 'Family spending' : 'Your spending'} · {periodLabel}
          </Text>
          <Text style={styles.heroAmount}>{formatMoney(periodTotal)}</Text>
          <View style={styles.heroStats}>
            {period === 'weekly' ? (
              <>
                <HeroStat label="Daily average" value={formatMoney(Math.round(weekElapsed ? weekTotal / weekElapsed : 0), { compact: true })} />
                <HeroStat label="Entries" value={String(weekItems.length)} />
                <HeroStat
                  label="vs last week"
                  value={weekChangePct === null ? '—' : `${weekChangePct > 0 ? '+' : ''}${weekChangePct.toFixed(0)}%`}
                  trend={weekChangePct === null ? undefined : weekChangePct > 0 ? 'up' : 'down'}
                />
              </>
            ) : period === 'monthly' ? (
              <>
                <HeroStat label="Daily average" value={formatMoney(Math.round(dailyAvg))} />
                <HeroStat label="Entries" value={String(monthItems.length)} />
                <HeroStat
                  label="vs last month"
                  value={changePct === null ? '—' : `${changePct > 0 ? '+' : ''}${changePct.toFixed(0)}%`}
                  trend={changePct === null ? undefined : changePct > 0 ? 'up' : 'down'}
                />
              </>
            ) : (
              <>
                <HeroStat label="Entries" value={String(dayItems.length)} />
                <HeroStat label="Month so far" value={formatMoney(monthTotal, { compact: true })} />
                <HeroStat label="Daily average" value={formatMoney(Math.round(dailyAvg), { compact: true })} />
              </>
            )}
          </View>
        </View>

        {/* Money to get back */}
        <TouchableOpacity style={styles.oweCard} onPress={() => router.push('/money')} activeOpacity={0.85}>
          <View style={styles.oweIcon}>
            <HandCoins size={18} color={colors.success[700]} strokeWidth={2.2} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.oweTitle}>
              {moneySum.toGet > 0 ? `${formatMoney(moneySum.toGet)} to get back` : 'Money to get back'}
            </Text>
            <Text style={styles.oweSub}>
              {moneySum.toGet > 0 || moneySum.toGive > 0
                ? `${moneySum.people.filter((p) => p.toGet > 0).length} owe you${moneySum.toGive > 0 ? ` · you owe ${formatMoney(moneySum.toGive)}` : ''}${moneySum.overdue > 0 ? ' · some overdue' : ''}`
                : 'Track money you lent or paid for someone'}
            </Text>
          </View>
          <ChevronRight size={18} color={colors.neutral[400]} strokeWidth={2.2} />
        </TouchableOpacity>

        {/* Budget */}
        {budgetLimit > 0 ? (
          <TouchableOpacity style={styles.card} onPress={openBudget} activeOpacity={0.85}>
            <View style={styles.cardHeader}>
              <View style={styles.budgetTitleRow}>
                <Target size={16} color={budgetColors[budgetLvl].text} strokeWidth={2.4} />
                <Text style={styles.cardTitle}>Monthly budget</Text>
              </View>
              <View style={[styles.budgetBadge, { backgroundColor: budgetColors[budgetLvl].bg }]}>
                <Text style={[styles.budgetBadgeText, { color: budgetColors[budgetLvl].text }]}>
                  {budgetLvl === 'over' ? 'Over budget' : `${Math.round(budgetPct)}% used`}
                </Text>
              </View>
            </View>
            <View style={styles.budgetTrack}>
              <View
                style={[
                  styles.fill,
                  { width: `${Math.min(100, budgetPct)}%`, backgroundColor: budgetColors[budgetLvl].fill },
                ]}
              />
            </View>
            <View style={styles.budgetFooter}>
              <Text style={styles.budgetSpent}>
                {formatMoney(monthTotal)} <Text style={styles.budgetOf}>of {formatMoney(budgetLimit)}</Text>
              </Text>
              <Text style={[styles.budgetLeft, budgetLvl === 'over' && { color: colors.error[600] }]}>
                {budgetLvl === 'over'
                  ? `${formatMoney(monthTotal - budgetLimit)} over`
                  : `${formatMoney(budgetLimit - monthTotal)} left`}
              </Text>
            </View>
            {isCurrentMonth && budgetLvl !== 'over' && (
              <Text style={styles.budgetHint}>
                You can spend about {formatMoney(Math.floor(perDayLeft))} a day for the {daysLeft} day
                {daysLeft === 1 ? '' : 's'} left this month.
              </Text>
            )}
          </TouchableOpacity>
        ) : (
          <TouchableOpacity style={styles.budgetCta} onPress={openBudget} activeOpacity={0.85}>
            <Target size={18} color={colors.primary[600]} strokeWidth={2.2} />
            <View style={{ flex: 1 }}>
              <Text style={styles.budgetCtaTitle}>
                Set a {effectiveScope === 'family' ? 'family' : 'personal'} monthly budget
              </Text>
              <Text style={styles.budgetCtaSub}>Track how much is left and get a warning before you overspend.</Text>
            </View>
            <ChevronRight size={18} color={colors.primary[600]} strokeWidth={2.2} />
          </TouchableOpacity>
        )}

        {/* Week chart: Mon–Sun */}
        {period === 'weekly' && (
          <View style={styles.card}>
            <View style={styles.cardHeader}>
              <Text style={styles.cardTitle}>Day by day</Text>
              <Text style={styles.cardMeta}>Last week {formatMoney(prevWeekTotal, { compact: true })}</Text>
            </View>
            <View style={styles.weekBars}>
              {weekBars.map((v, i) => {
                const key = toDateKey(addDays(wStart, i));
                const isToday = key === todayKey;
                return (
                  <TouchableOpacity
                    key={i}
                    style={styles.weekCol}
                    disabled={key > todayKey}
                    onPress={() => {
                      setPeriod('daily');
                      setCursor(fromDateKey(key));
                    }}
                  >
                    <Text style={styles.weekAmt} numberOfLines={1}>
                      {v > 0 ? formatMoney(v, { compact: true }).replace(/^Rs\. /, '') : ''}
                    </Text>
                    <View
                      style={[
                        styles.weekBar,
                        {
                          height: v > 0 ? Math.max(6, (v / maxWeekBar) * 90) : 3,
                          backgroundColor: v > 0 ? (isToday ? colors.primary[500] : colors.secondary[400]) : colors.neutral[200],
                        },
                      ]}
                    />
                    <Text style={[styles.weekDay, isToday && { color: colors.primary[600], fontFamily: typography.fontFamilyBold }]}>
                      {DAY_NAMES[i]}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          </View>
        )}

        {/* Month daily chart */}
        {period === 'monthly' && monthTotal > 0 && (
          <View style={styles.card}>
            <View style={styles.cardHeader}>
              <Text style={styles.cardTitle}>Day by day</Text>
              <Text style={styles.cardMeta}>Highest {formatMoney(maxBar, { compact: true })}</Text>
            </View>
            <View style={styles.bars}>
              {dailyBars.map((v, i) => {
                const key = toDateKey(new Date(cursor.getFullYear(), cursor.getMonth(), i + 1));
                const isToday = key === todayKey;
                return (
                  <TouchableOpacity
                    key={i}
                    style={styles.barCol}
                    onPress={() => {
                      setPeriod('daily');
                      setCursor(fromDateKey(key));
                    }}
                    disabled={key > todayKey}
                  >
                    <View
                      style={[
                        styles.bar,
                        {
                          height: v > 0 ? Math.max(4, (v / maxBar) * 72) : 2,
                          backgroundColor: v > 0 ? (isToday ? colors.primary[500] : colors.secondary[400]) : colors.neutral[200],
                        },
                      ]}
                    />
                  </TouchableOpacity>
                );
              })}
            </View>
            <View style={styles.barAxis}>
              <Text style={styles.axisText}>1</Text>
              <Text style={styles.axisText}>{Math.ceil(days / 2)}</Text>
              <Text style={styles.axisText}>{days}</Text>
            </View>
          </View>
        )}

        {/* Categories */}
        {byCategory.length > 0 && (
          <View style={styles.card}>
            <View style={styles.cardHeader}>
              <Text style={styles.cardTitle}>
                {memberFilter ? `${memberName(memberFilter)} · by category` : 'By category'}
              </Text>
              <Text style={styles.cardMeta}>{byCategory.length} categories</Text>
            </View>
            {byCategory.map(([cat, total]) => {
              const meta = categoryMeta[cat] ?? categoryMeta.other;
              const pct = viewTotal > 0 ? (total / viewTotal) * 100 : 0;
              // Budgets are for the whole family, so hide them while inspecting one member.
              const catLimit = period === 'monthly' && !memberFilter ? catBudgets.get(cat) : undefined;
              const catLvl = catLimit ? budgetLevel(total, catLimit) : 'ok';
              const barPct = catLimit ? Math.min(100, (total / catLimit) * 100) : pct;
              return (
                <View key={cat} style={styles.catRow}>
                  <View style={[styles.catIcon, { backgroundColor: meta.bg }]}>
                    <meta.Icon size={16} color={meta.color} strokeWidth={2.2} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <View style={styles.catTop}>
                      <Text style={styles.catLabel}>{meta.label}</Text>
                      <Text style={styles.catAmount}>
                        {formatMoney(total)}
                        {catLimit ? <Text style={styles.budgetOf}> / {formatMoney(catLimit, { compact: true })}</Text> : null}
                      </Text>
                    </View>
                    <View style={styles.track}>
                      <View
                        style={[
                          styles.fill,
                          { width: `${barPct}%`, backgroundColor: catLimit ? budgetColors[catLvl].fill : meta.color },
                        ]}
                      />
                    </View>
                  </View>
                  <Text style={[styles.catPct, !!catLimit && catLvl !== 'ok' && { color: budgetColors[catLvl].text }]}>
                    {catLimit ? `${Math.round((total / catLimit) * 100)}%` : `${pct.toFixed(0)}%`}
                  </Text>
                </View>
              );
            })}
          </View>
        )}

        {/* Members: who spent what, tap to inspect */}
        {effectiveScope === 'family' && members.length > 1 && (
          <View style={styles.card}>
            <View style={styles.cardHeader}>
              <Text style={styles.cardTitle}>Spending by member</Text>
              <Text style={styles.cardMeta}>{memberFilter ? 'Tap again to show all' : 'Tap to inspect'}</Text>
            </View>
            {byMember.map(({ uid, total, count, top }) => {
              const share = periodTotal > 0 ? (total / periodTotal) * 100 : 0;
              const selected = memberFilter === uid;
              const dimmed = !!memberFilter && !selected;
              const topMeta = top ? categoryMeta[top] ?? categoryMeta.other : null;
              return (
                <TouchableOpacity
                  key={uid}
                  activeOpacity={0.7}
                  onPress={() => setMemberFilter(selected ? null : uid)}
                  style={[styles.memberRow, selected && styles.memberRowActive, dimmed && styles.memberRowDim]}
                >
                  <Avatar userId={uid} name={memberName(uid)} size={36} colorIndex={colorIndexFor(uid)} />
                  <View style={styles.memberInfo}>
                    <View style={styles.memberTop}>
                      <Text style={styles.memberName} numberOfLines={1}>{memberName(uid)}</Text>
                      <Text style={styles.memberAmount}>{formatMoney(total)}</Text>
                    </View>
                    <View style={styles.memberTrack}>
                      <View style={[styles.memberFill, { width: `${Math.min(100, share)}%` }]} />
                    </View>
                    <Text style={styles.memberMeta} numberOfLines={1}>
                      {count === 0
                        ? 'No expenses'
                        : `${Math.round(share)}% · ${count} expense${count === 1 ? '' : 's'}${topMeta ? ` · mostly ${topMeta.label.toLowerCase()}` : ''}`}
                    </Text>
                  </View>
                </TouchableOpacity>
              );
            })}
          </View>
        )}

        {/* Transactions */}
        <View style={styles.txHeader}>
          <Text style={styles.sectionTitle}>Transactions</Text>
          {memberFilter && (
            <TouchableOpacity style={styles.filterChip} onPress={() => setMemberFilter(null)}>
              <Text style={styles.filterChipText}>
                {memberName(memberFilter)} · {formatMoney(viewTotal)}
              </Text>
              <X size={14} color={colors.primary[700]} strokeWidth={2.5} />
            </TouchableOpacity>
          )}
        </View>
        {loading && !expenses.length ? (
          <LoadingState label="Loading expenses..." />
        ) : grouped.length === 0 ? (
          <View style={styles.emptyCard}>
            <EmptyState
              icon={<Wallet size={48} color={colors.neutral[300]} strokeWidth={1.5} />}
              title={period === 'daily' ? 'Nothing spent this day' : 'No expenses this month'}
              subtitle="Tap + to record what you spend."
            />
          </View>
        ) : (
          grouped.map((g) => (
            <View key={g.key} style={styles.dayGroup}>
              <View style={styles.dayHeader}>
                <Text style={styles.dayLabel}>{formatDayLabel(g.key)}</Text>
                <Text style={styles.dayTotal}>{formatMoney(g.total)}</Text>
              </View>
              <View style={styles.txCard}>
                {g.items.map((e, i) => {
                  const meta = categoryMeta[e.category] ?? categoryMeta.other;
                  const mine = e.user_id === user?.id;
                  return (
                    <TouchableOpacity
                      key={e.id}
                      style={[styles.txRow, i > 0 && styles.txDivider]}
                      onPress={() => mine && openEdit(e)}
                      disabled={!mine}
                      activeOpacity={0.7}
                    >
                      <View style={[styles.catIcon, { backgroundColor: meta.bg }]}>
                        <meta.Icon size={16} color={meta.color} strokeWidth={2.2} />
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.txTitle} numberOfLines={1}>
                          {e.note || meta.label}
                        </Text>
                        <Text style={styles.txSub} numberOfLines={1}>
                          {meta.label}
                          {effectiveScope === 'family'
                            ? ` · ${memberName(e.user_id)}`
                            : e.family_id
                            ? ' · Family'
                            : ''}
                        </Text>
                      </View>
                      <Text style={styles.txAmount}>{formatMoney(e.amount)}</Text>
                      {mine && <Pencil size={14} color={colors.neutral[300]} strokeWidth={2} style={styles.txDelete} />}
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>
          ))
        )}
      </ScrollView>

      {/* Add expense sheet */}
      <ModalBase visible={showAdd} onClose={() => setShowAdd(false)} title={editingId ? 'Edit expense' : 'Add expense'}>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
            <View style={styles.amountWrap}>
              <Text style={styles.amountPrefix}>{CURRENCY}</Text>
              <TextInput
                style={styles.amountInput}
                value={amount}
                onChangeText={(t) => setAmount(t.replace(/[^0-9.,]/g, ''))}
                placeholder="0"
                placeholderTextColor={colors.neutral[300]}
                keyboardType="decimal-pad"
                autoFocus={!editingId}
              />
            </View>

            {family && (
              <>
                <Text style={styles.fieldLabel}>Expense type</Text>
                <View style={styles.segment}>
                  {(['family', 'personal'] as ExpenseScope[]).map((s) => {
                    const active = formScope === s;
                    const Icon = s === 'family' ? Users : UserIcon;
                    return (
                      <TouchableOpacity key={s} style={[styles.segItem, active && styles.segItemActive]} onPress={() => setFormScope(s)}>
                        <Icon size={16} color={active ? colors.neutral[900] : colors.neutral[500]} strokeWidth={2} />
                        <Text style={[styles.segText, active && styles.segTextActive]}>
                          {s === 'family' ? 'Family (shared)' : 'Personal'}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </>
            )}

            <Text style={styles.fieldLabel}>Category</Text>
            <View style={styles.catGrid}>
              {categoryOrder.map((c) => {
                const meta = categoryMeta[c];
                const active = category === c;
                return (
                  <TouchableOpacity
                    key={c}
                    style={[styles.catChip, active && { borderColor: meta.color, backgroundColor: meta.bg }]}
                    onPress={() => setCategory(c)}
                  >
                    <meta.Icon size={18} color={active ? meta.color : colors.neutral[500]} strokeWidth={2.2} />
                    <Text style={[styles.catChipText, active && { color: meta.color, fontFamily: typography.fontFamilyBold }]}>
                      {meta.label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            <Text style={styles.fieldLabel}>Note (optional)</Text>
            <TextInput
              style={styles.textInput}
              value={note}
              onChangeText={setNote}
              placeholder="e.g. Vegetables from market"
              placeholderTextColor={colors.neutral[400]}
              maxLength={120}
            />

            <Text style={styles.fieldLabel}>Date</Text>
            <View style={styles.dateRow}>
              {[
                { key: todayKey, label: 'Today' },
                { key: yesterdayKey, label: 'Yesterday' },
              ].map((d) => {
                const active = spentOn === d.key;
                return (
                  <TouchableOpacity
                    key={d.key}
                    style={[styles.dateChip, active && styles.dateChipActive]}
                    onPress={() => setSpentOn(d.key)}
                  >
                    <Text style={[styles.dateChipText, active && styles.dateChipTextActive]}>{d.label}</Text>
                  </TouchableOpacity>
                );
              })}
            </View>
            <View style={{ marginTop: spacing.sm }}>
              <DateField
                value={fromDateKey(spentOn)}
                onChange={(d) => d && setSpentOn(toDateKey(d))}
                maximumDate={new Date()}
              />
            </View>

            {formError && <Text style={styles.errorText}>{formError}</Text>}

            <View style={{ marginTop: spacing.lg, paddingBottom: spacing.md }}>
              <Button
                label={editingId ? 'Save changes' : 'Save expense'}
                onPress={handleSave}
                loading={saving}
                fullWidth
                size="lg"
              />
              {editingId && (
                <TouchableOpacity
                  style={styles.deleteRow}
                  onPress={() => {
                    const e = expenses.find((x) => x.id === editingId);
                    if (e) confirmDelete(e);
                  }}
                >
                  <Trash2 size={16} color={colors.error[600]} strokeWidth={2.2} />
                  <Text style={styles.deleteText}>Delete expense</Text>
                </TouchableOpacity>
              )}
            </View>
          </ScrollView>
        </KeyboardAvoidingView>
      </ModalBase>

      {/* Budget sheet */}
      <ModalBase
        visible={showBudget}
        onClose={() => setShowBudget(false)}
        title={effectiveScope === 'family' ? 'Family budget' : 'Personal budget'}
      >
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
            <Text style={styles.budgetIntro}>
              Limits repeat every month.{' '}
              {effectiveScope === 'family' ? 'Everyone in the family shares this budget.' : 'Only you can see this budget.'}{' '}
              Leave a field empty for no limit.
            </Text>

            <Text style={styles.fieldLabel}>Monthly limit (all spending)</Text>
            <View style={styles.budgetInputRow}>
              <Text style={styles.budgetPrefix}>{CURRENCY}</Text>
              <TextInput
                style={styles.budgetInput}
                value={budgetDraft.__all__ ?? ''}
                onChangeText={(t) => setBudgetDraft((d) => ({ ...d, __all__: t.replace(/[^0-9.,]/g, '') }))}
                placeholder="No limit"
                placeholderTextColor={colors.neutral[400]}
                keyboardType="decimal-pad"
              />
            </View>

            <Text style={[styles.fieldLabel, { marginTop: spacing.md }]}>Category limits (optional)</Text>
            {categoryOrder.map((c) => {
              const meta = categoryMeta[c];
              return (
                <View key={c} style={styles.budgetCatRow}>
                  <View style={[styles.catIcon, { backgroundColor: meta.bg }]}>
                    <meta.Icon size={16} color={meta.color} strokeWidth={2.2} />
                  </View>
                  <Text style={styles.budgetCatLabel}>{meta.label}</Text>
                  <TextInput
                    style={styles.budgetCatInput}
                    value={budgetDraft[c] ?? ''}
                    onChangeText={(t) => setBudgetDraft((d) => ({ ...d, [c]: t.replace(/[^0-9.,]/g, '') }))}
                    placeholder="—"
                    placeholderTextColor={colors.neutral[300]}
                    keyboardType="decimal-pad"
                  />
                </View>
              );
            })}

            {budgetError && <Text style={styles.errorText}>{budgetError}</Text>}

            <View style={{ marginTop: spacing.lg, paddingBottom: spacing.md }}>
              <Button label="Save budget" onPress={handleSaveBudget} loading={budgetSaving} fullWidth size="lg" />
            </View>
          </ScrollView>
        </KeyboardAvoidingView>
      </ModalBase>
    </View>
  );
}

function HeroStat({ label, value, trend }: { label: string; value: string; trend?: 'up' | 'down' }) {
  return (
    <View style={styles.heroStat}>
      <Text style={styles.heroStatLabel}>{label}</Text>
      <View style={styles.heroStatValueRow}>
        {trend === 'up' && <TrendingUp size={14} color={colors.error[300]} strokeWidth={2.4} />}
        {trend === 'down' && <TrendingDown size={14} color={colors.success[300]} strokeWidth={2.4} />}
        <Text style={styles.heroStatValue} numberOfLines={1}>
          {value}
        </Text>
      </View>
    </View>
  );
}

const cardShadow = {
  shadowColor: colors.neutral[900],
  shadowOffset: { width: 0, height: 1 },
  shadowOpacity: 0.05,
  shadowRadius: 8,
  elevation: 1,
};

const styles = StyleSheet.create({
  oweCard: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, backgroundColor: colors.neutral[0], borderRadius: radius.lg, padding: spacing.md, marginBottom: spacing.md, borderWidth: 1, borderColor: colors.neutral[100] },
  oweIcon: { width: 38, height: 38, borderRadius: 19, backgroundColor: colors.success[50], alignItems: 'center', justifyContent: 'center' },
  oweTitle: { fontSize: 15, fontFamily: typography.fontFamilyBold, color: colors.neutral[900] },
  oweSub: { fontSize: 12.5, fontFamily: typography.fontFamilyRegular, color: colors.neutral[500], marginTop: 2 },
  weekBars: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', height: 130, marginTop: 8 },
  weekCol: { flex: 1, alignItems: 'center', justifyContent: 'flex-end' },
  weekAmt: { fontSize: 10, fontFamily: typography.fontFamilyMedium, color: colors.neutral[500], marginBottom: 4 },
  weekBar: { width: '58%', borderRadius: 6 },
  weekDay: { fontSize: 11.5, fontFamily: typography.fontFamilyMedium, color: colors.neutral[500], marginTop: 6 },
  container: { flex: 1, backgroundColor: colors.neutral[50] },
  scroll: { paddingHorizontal: spacing.lg, paddingBottom: spacing.xxl + 40 },
  header: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    paddingTop: spacing.xl + spacing.md,
    paddingBottom: spacing.md,
  },
  eyebrow: { fontSize: 13, fontFamily: typography.fontFamilyMedium, color: colors.neutral[500] },
  screenTitle: { fontSize: 28, lineHeight: 34, fontFamily: typography.fontFamilyBold, color: colors.neutral[900] },
  addButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.primary[500],
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: colors.primary[600],
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.25,
    shadowRadius: 8,
    elevation: 4,
  },
  segment: {
    flexDirection: 'row',
    backgroundColor: colors.neutral[100],
    borderRadius: radius.md,
    padding: 4,
    marginBottom: spacing.md,
  },
  segItem: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: spacing.sm + 2,
    borderRadius: radius.sm,
  },
  segItemActive: { backgroundColor: colors.neutral[0], ...cardShadow },
  segText: { fontSize: 14, fontFamily: typography.fontFamilyMedium, color: colors.neutral[500] },
  segTextActive: { color: colors.neutral[900], fontFamily: typography.fontFamilyBold },
  periodRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: spacing.md, gap: spacing.sm },
  pills: { flexDirection: 'row', gap: 6 },
  pill: {
    paddingHorizontal: spacing.md,
    paddingVertical: 7,
    borderRadius: radius.full,
    borderWidth: 1,
    borderColor: colors.neutral[200],
    backgroundColor: colors.neutral[0],
  },
  pillActive: { backgroundColor: colors.neutral[900], borderColor: colors.neutral[900] },
  pillText: { fontSize: 13, fontFamily: typography.fontFamilyMedium, color: colors.neutral[600] },
  pillTextActive: { color: colors.neutral[0], fontFamily: typography.fontFamilyBold },
  navigator: { flexDirection: 'row', alignItems: 'center', gap: 4, flexShrink: 1 },
  navBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.neutral[0],
    borderWidth: 1,
    borderColor: colors.neutral[200],
  },
  navLabel: {
    fontSize: 14,
    fontFamily: typography.fontFamilyBold,
    color: colors.neutral[800],
    minWidth: 96,
    textAlign: 'center',
    flexShrink: 1,
  },
  hero: {
    backgroundColor: colors.neutral[900],
    borderRadius: radius.xl,
    padding: spacing.lg,
    marginBottom: spacing.md,
  },
  heroLabel: { fontSize: 13, fontFamily: typography.fontFamilyMedium, color: colors.neutral[400] },
  heroAmount: {
    fontSize: 36,
    lineHeight: 44,
    fontFamily: typography.fontFamilyBold,
    color: colors.neutral[0],
    marginTop: 4,
    letterSpacing: -0.5,
  },
  heroStats: {
    flexDirection: 'row',
    marginTop: spacing.md,
    paddingTop: spacing.md,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255,255,255,0.1)',
  },
  heroStat: { flex: 1 },
  heroStatLabel: { fontSize: 11, fontFamily: typography.fontFamilyMedium, color: colors.neutral[400], marginBottom: 2 },
  heroStatValueRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  heroStatValue: { fontSize: 15, fontFamily: typography.fontFamilyBold, color: colors.neutral[0] },
  card: {
    backgroundColor: colors.neutral[0],
    borderRadius: radius.lg,
    padding: spacing.md,
    marginBottom: spacing.md,
    ...cardShadow,
  },
  cardHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: spacing.md },
  cardTitle: { fontSize: 16, fontFamily: typography.fontFamilyBold, color: colors.neutral[900] },
  cardMeta: { fontSize: 12, fontFamily: typography.fontFamilyMedium, color: colors.neutral[500] },
  bars: { flexDirection: 'row', alignItems: 'flex-end', height: 76, gap: 2 },
  barCol: { flex: 1, height: '100%', justifyContent: 'flex-end' },
  bar: { width: '100%', borderRadius: 3 },
  barAxis: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 6 },
  axisText: { fontSize: 10, fontFamily: typography.fontFamilyMedium, color: colors.neutral[400] },
  catRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm + 4, marginBottom: spacing.md },
  catIcon: { width: 36, height: 36, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  catTop: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 6 },
  catLabel: { fontSize: 14, fontFamily: typography.fontFamilyMedium, color: colors.neutral[800] },
  catAmount: { fontSize: 14, fontFamily: typography.fontFamilyBold, color: colors.neutral[900] },
  catPct: { width: 36, textAlign: 'right', fontSize: 12, fontFamily: typography.fontFamilyMedium, color: colors.neutral[500] },
  track: { height: 6, borderRadius: 3, backgroundColor: colors.neutral[100], overflow: 'hidden' },
  fill: { height: '100%', borderRadius: 3 },
  memberRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm + 4,
    paddingVertical: 8,
    paddingHorizontal: 8,
    marginHorizontal: -8,
    borderRadius: radius.md,
  },
  memberRowActive: { backgroundColor: colors.primary[50] },
  memberRowDim: { opacity: 0.45 },
  memberInfo: { flex: 1, gap: 4 },
  memberTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  memberName: { flex: 1, fontSize: 14, fontFamily: typography.fontFamilyMedium, color: colors.neutral[800] },
  memberAmount: { fontSize: 14, fontFamily: typography.fontFamilyBold, color: colors.neutral[900] },
  memberTrack: { height: 5, borderRadius: 3, backgroundColor: colors.neutral[100], overflow: 'hidden' },
  memberFill: { height: 5, borderRadius: 3, backgroundColor: colors.primary[500] },
  memberMeta: { fontSize: 12, fontFamily: typography.fontFamilyRegular, color: colors.neutral[500] },
  txHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  filterChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: colors.primary[50],
    borderRadius: 14,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  filterChipText: { fontSize: 12, fontFamily: typography.fontFamilyBold, color: colors.primary[700] },
  sectionTitle: {
    fontSize: 18,
    fontFamily: typography.fontFamilyBold,
    color: colors.neutral[900],
    marginTop: spacing.sm,
    marginBottom: spacing.sm,
  },
  emptyCard: { backgroundColor: colors.neutral[0], borderRadius: radius.lg, ...cardShadow },
  dayGroup: { marginBottom: spacing.md },
  dayHeader: { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 4, marginBottom: 6 },
  dayLabel: { fontSize: 13, fontFamily: typography.fontFamilyBold, color: colors.neutral[600] },
  dayTotal: { fontSize: 13, fontFamily: typography.fontFamilyBold, color: colors.neutral[600] },
  txCard: { backgroundColor: colors.neutral[0], borderRadius: radius.lg, paddingHorizontal: spacing.md, ...cardShadow },
  txRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm + 4, paddingVertical: spacing.sm + 4 },
  txDivider: { borderTopWidth: 1, borderTopColor: colors.neutral[100] },
  txTitle: { fontSize: 15, fontFamily: typography.fontFamilyMedium, color: colors.neutral[900] },
  txSub: { fontSize: 12, fontFamily: typography.fontFamilyRegular, color: colors.neutral[500], marginTop: 1 },
  txAmount: { fontSize: 15, fontFamily: typography.fontFamilyBold, color: colors.neutral[900] },
  txDelete: { paddingLeft: 4 },
  // Form
  amountWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: spacing.md,
    marginBottom: spacing.sm,
    borderRadius: radius.lg,
    backgroundColor: colors.neutral[50],
  },
  amountPrefix: { fontSize: 22, fontFamily: typography.fontFamilyBold, color: colors.neutral[400], marginRight: 8 },
  amountInput: {
    fontSize: 40,
    fontFamily: typography.fontFamilyBold,
    color: colors.neutral[900],
    minWidth: 80,
    textAlign: 'left',
    paddingVertical: 0,
  },
  fieldLabel: {
    fontSize: 13,
    fontFamily: typography.fontFamilyBold,
    color: colors.neutral[700],
    marginBottom: spacing.sm,
    marginTop: spacing.sm,
  },
  catGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  catChip: {
    width: '18%',
    minWidth: 60,
    flexGrow: 1,
    alignItems: 'center',
    gap: 4,
    paddingVertical: spacing.sm + 2,
    borderRadius: radius.md,
    borderWidth: 1.5,
    borderColor: colors.neutral[200],
    backgroundColor: colors.neutral[0],
  },
  catChipText: { fontSize: 11, fontFamily: typography.fontFamilyMedium, color: colors.neutral[600] },
  textInput: {
    borderWidth: 1.5,
    borderColor: colors.neutral[200],
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + 6,
    fontSize: 15,
    fontFamily: typography.fontFamilyRegular,
    color: colors.neutral[900],
  },
  dateRow: { flexDirection: 'row', gap: spacing.sm },
  dateChip: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + 2,
    borderRadius: radius.md,
    borderWidth: 1.5,
    borderColor: colors.neutral[200],
  },
  dateChipActive: { borderColor: colors.primary[400], backgroundColor: colors.primary[50] },
  dateChipText: { fontSize: 14, fontFamily: typography.fontFamilyMedium, color: colors.neutral[600] },
  dateChipTextActive: { color: colors.primary[700], fontFamily: typography.fontFamilyBold },
  budgetTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  budgetBadge: { paddingHorizontal: spacing.sm, paddingVertical: 3, borderRadius: radius.full },
  budgetBadgeText: { fontSize: 12, fontFamily: typography.fontFamilyBold },
  budgetTrack: { height: 10, borderRadius: 5, backgroundColor: colors.neutral[100], overflow: 'hidden' },
  budgetFooter: { flexDirection: 'row', justifyContent: 'space-between', marginTop: spacing.sm },
  budgetSpent: { fontSize: 14, fontFamily: typography.fontFamilyBold, color: colors.neutral[900] },
  budgetOf: { fontSize: 13, fontFamily: typography.fontFamilyRegular, color: colors.neutral[500] },
  budgetLeft: { fontSize: 14, fontFamily: typography.fontFamilyBold, color: colors.success[700] },
  budgetHint: { fontSize: 12, fontFamily: typography.fontFamilyRegular, color: colors.neutral[500], marginTop: spacing.sm },
  budgetCta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm + 4,
    padding: spacing.md,
    marginBottom: spacing.md,
    borderRadius: radius.lg,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: colors.primary[200],
    backgroundColor: colors.primary[50],
  },
  budgetCtaTitle: { fontSize: 15, fontFamily: typography.fontFamilyBold, color: colors.primary[700] },
  budgetCtaSub: { fontSize: 12, fontFamily: typography.fontFamilyRegular, color: colors.neutral[600], marginTop: 2 },
  budgetIntro: { fontSize: 13, lineHeight: 19, fontFamily: typography.fontFamilyRegular, color: colors.neutral[600] },
  budgetInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1.5,
    borderColor: colors.neutral[200],
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
  },
  budgetPrefix: { fontSize: 16, fontFamily: typography.fontFamilyBold, color: colors.neutral[400], marginRight: 6 },
  budgetInput: {
    flex: 1,
    paddingVertical: spacing.sm + 6,
    fontSize: 18,
    fontFamily: typography.fontFamilyBold,
    color: colors.neutral[900],
  },
  budgetCatRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm + 4, paddingVertical: 6 },
  budgetCatLabel: { flex: 1, fontSize: 14, fontFamily: typography.fontFamilyMedium, color: colors.neutral[800] },
  budgetCatInput: {
    width: 110,
    textAlign: 'right',
    borderWidth: 1.5,
    borderColor: colors.neutral[200],
    borderRadius: radius.md,
    paddingHorizontal: spacing.sm + 4,
    paddingVertical: spacing.sm,
    fontSize: 15,
    fontFamily: typography.fontFamilyBold,
    color: colors.neutral[900],
  },
  deleteRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: spacing.md,
    marginTop: spacing.sm,
  },
  deleteText: { fontSize: 15, fontFamily: typography.fontFamilyBold, color: colors.error[600] },
  errorText: {
    color: colors.error[600],
    fontSize: 14,
    fontFamily: typography.fontFamilyMedium,
    textAlign: 'center',
    marginTop: spacing.md,
  },
});
