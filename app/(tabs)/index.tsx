import { onSynced, queueChange } from '@/lib/offline';
import { cachedTasks, loadTasksOffline } from '@/lib/task-sync';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { StyleSheet, View, Text, TouchableOpacity, ScrollView, Platform } from 'react-native';
import { Stack, useFocusEffect, useRouter } from 'expo-router';
import * as Haptics from 'expo-haptics';
import {
  Plus,
  Users,
  User as UserIcon,
  ChevronRight,
  Square,
  CheckCircle2,
  Calendar,
  ListChecks,
  Wallet,
  AlertCircle,
  Mail,
  UserPlus,
} from 'lucide-react-native';
import { useAuthStore } from '@/lib/auth-store';
import { useFamilyStore } from '@/lib/family-store';
import { supabase } from '@/lib/supabase';
import { colors, typography, radius, spacing, priorityColors } from '@/lib/theme';
import { formatDueDate } from '@/lib/helpers';
import { inScope,
  useExpenseStore,
  categoryMeta,
  formatMoney,
  toDateKey,
  monthRange,
  formatDayLabel,
  sumAmounts,
  budgetsFor,
  budgetLevel,
  budgetColors,
} from '@/lib/expenses';
import type { Task } from '@/lib/types';
import { Avatar } from '@/components/Avatar';
import { SosCard } from '@/components/SosCard';
import { FeatureBar } from '@/components/FeatureBar';
import { AlarmPill } from '@/components/AlarmPill';
import { TimerPill } from '@/components/TimerPill';
import { ModeSwitch } from '@/components/ModeSwitch';
import { useAppMode } from '@/lib/mode-store';
import { useInvitationStore } from '@/lib/invitations';

function greeting() {
  const h = new Date().getHours();
  if (h < 12) return 'Good morning';
  if (h < 17) return 'Good afternoon';
  return 'Good evening';
}

export default function HomeScreen() {
  const router = useRouter();
  const { user, profile } = useAuthStore();
  const { family, members, lastJoined } = useFamilyStore();
  const pendingInvites = useInvitationStore((st) => st.received);
  const { expenses, budgets, load: loadExpenses, loadBudgets, subscribe: subscribeExpenses } = useExpenseStore();
  const [tasks, setTasks] = useState<Task[]>([]);

  const familyId = family?.id ?? null;
  const [mode] = useAppMode(!!family);
  const isFamily = mode === 'family';

  const loadTasks = useCallback(async () => {
    if (!user) return;
    const filter = familyId ? `family_id.eq.${familyId},and(user_id.eq.${user.id},family_id.is.null)` : `and(user_id.eq.${user.id},family_id.is.null)`;
    const key = `${user.id}:home:${familyId ?? '-'}`;
    const belongs = (t: Task) => (familyId && t.family_id === familyId) || (t.user_id === user.id && !t.family_id);
    const saved = cachedTasks(key, belongs);
    if (saved) setTasks((prev) => (prev.length ? prev : saved));
    const query = supabase
      .from('tasks')
      .select('*')
      .or(filter)
      .order('due_at', { ascending: true, nullsFirst: false })
      .order('created_at', { ascending: false });
    const { tasks: rows } = await loadTasksOffline(key, query, belongs);
    setTasks(rows);
  }, [user?.id, familyId]);

  useEffect(() => onSynced((tables) => tables.includes('tasks') && loadTasks()), [loadTasks]);

  useFocusEffect(
    useCallback(() => {
      if (!user) return;
      loadExpenses(user.id, familyId, new Date());
      loadBudgets(user.id, familyId);
      loadTasks();
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [user?.id, familyId, loadTasks])
  );

  useEffect(() => {
    if (!user) return;
    const unsubExpenses = subscribeExpenses(user.id, familyId);
    const channel = supabase
      .channel(`home-tasks-${user.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'tasks' }, () => loadTasks())
      .subscribe();
    return () => {
      unsubExpenses();
      supabase.removeChannel(channel);
    };
  }, [user?.id, familyId, loadTasks, subscribeExpenses]);

  // ---- Expense summaries (current month) ----
  const today = new Date();
  const todayKey = toDateKey(today);
  const { start, end } = monthRange(today);
  const thisMonth = useMemo(
    () => expenses.filter((e) => e.spent_on >= start && e.spent_on <= end),
    [expenses, start, end]
  );
  // Personal = everything you paid, including your family expenses.
  const modeMonth = thisMonth.filter((e) => inScope(e, isFamily ? 'family' : 'personal', user?.id, familyId));
  const monthTotal = sumAmounts(modeMonth);
  const todayTotal = sumAmounts(modeMonth.filter((e) => e.spent_on === todayKey));
  const weekStart = new Date(today);
  weekStart.setDate(today.getDate() - 6);
  const weekTotal = sumAmounts(modeMonth.filter((e) => e.spent_on >= toDateKey(weekStart)));
  const dailyAvg = monthTotal / Math.max(1, today.getDate());
  const myShare = sumAmounts(modeMonth.filter((e) => e.user_id === user?.id));
  const recent = modeMonth.slice(0, 4);
  const budgetLimit = budgetsFor(budgets, mode, familyId).overall?.amount ?? 0;
  const budgetPct = budgetLimit > 0 ? (monthTotal / budgetLimit) * 100 : 0;
  const budgetLvl = budgetLevel(monthTotal, budgetLimit);

  // ---- Task summaries ----
  const modeTasks = tasks.filter((t) => (isFamily ? !!t.family_id : !t.family_id));
  const pending = modeTasks.filter((t) => !t.completed);
  const assignedToMe = pending.filter((t) => t.assignee_id === user?.id).length;
  const endOfToday = new Date();
  endOfToday.setHours(23, 59, 59, 999);
  const overdue = pending.filter((t) => t.due_at && new Date(t.due_at) < new Date()).length;
  const dueToday = pending.filter((t) => t.due_at && new Date(t.due_at) <= endOfToday && new Date(t.due_at) >= new Date()).length;
  const doneCount = modeTasks.filter((t) => t.completed).length;
  const focus = pending
    .filter((t) => !isFamily || !t.assignee_id || t.assignee_id === user?.id)
    .slice(0, 5);

  const toggleTask = async (task: Task) => {
    const completed = !task.completed;
    setTasks((prev) => prev.map((t) => (t.id === task.id ? { ...t, completed } : t)));
    if (Platform.OS !== 'web') Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    queueChange('tasks', 'update', task.id, { completed, completed_at: completed ? new Date().toISOString() : null });
  };

  const memberName = (id: string) =>
    id === user?.id ? 'You' : members.find((m) => m.id === id)?.display_name ?? 'Member';

  const goAddExpense = () =>
    router.push({ pathname: '/(tabs)/expenses', params: { add: String(Date.now()) } });
  const goAddTask = () => router.push({ pathname: '/(tabs)/tasks', params: { add: String(Date.now()) } });

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
      <Stack.Screen options={{ headerShown: false }} />

      {/* Header */}
      <View style={styles.header}>
        <View style={{ flex: 1 }}>
          <Text style={styles.greeting}>{greeting()},</Text>
          <Text style={styles.userName} numberOfLines={1}>
            {profile?.display_name ?? 'there'}
          </Text>
        </View>
        <View style={styles.headerPills}>
          <AlarmPill />
          <TimerPill />
        </View>
      </View>

      <ModeSwitch />

      <FeatureBar />

      {pendingInvites.length > 0 && (
        <TouchableOpacity style={styles.inviteBanner} onPress={() => router.push('/(tabs)/members')} activeOpacity={0.85}>
          <Mail size={18} color={colors.secondary[700]} strokeWidth={2.2} />
          <View style={{ flex: 1 }}>
            <Text style={styles.inviteBannerTitle}>
              {pendingInvites.length === 1
                ? `${pendingInvites[0].inviter_name} invited you to ${pendingInvites[0].family_name}`
                : `You have ${pendingInvites.length} family invitations`}
            </Text>
            <Text style={styles.inviteBannerSub}>
              {family ? 'Accepting moves you to that family' : 'Tap to accept or decline'}
            </Text>
          </View>
          <ChevronRight size={18} color={colors.secondary[700]} strokeWidth={2.2} />
        </TouchableOpacity>
      )}

      {family && lastJoined && Date.now() - lastJoined.at < 1000 * 60 * 60 && (
        <View style={styles.joinedBanner}>
          <UserPlus size={16} color={colors.success[700]} strokeWidth={2.2} />
          <Text style={styles.joinedText}>{lastJoined.name} joined {family.name}</Text>
        </View>
      )}

      {!family && pendingInvites.length === 0 && (
        <TouchableOpacity style={styles.setupCard} onPress={() => router.push('/(tabs)/members')} activeOpacity={0.85}>
          <View style={styles.setupIcon}>
            <Users size={18} color={colors.primary[600]} strokeWidth={2.2} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.setupTitle}>Using FamilyHub on your own</Text>
            <Text style={styles.setupSub}>Create or join a family any time to share expenses and tasks.</Text>
          </View>
          <ChevronRight size={18} color={colors.primary[600]} strokeWidth={2.2} />
        </TouchableOpacity>
      )}

      {/* Spending hero */}
      <View style={styles.hero}>
        <View style={styles.heroTop}>
          <View>
            <Text style={styles.heroLabel}>{isFamily ? 'Family spending' : 'Your spending'} · this month</Text>
            <Text style={styles.heroAmount}>{formatMoney(monthTotal)}</Text>
          </View>
          <TouchableOpacity style={styles.heroAdd} onPress={goAddExpense} accessibilityLabel="Add expense">
            <Plus size={18} color={colors.neutral[900]} strokeWidth={2.6} />
            <Text style={styles.heroAddText}>Expense</Text>
          </TouchableOpacity>
        </View>
        {budgetLimit > 0 && (
          <View style={styles.budgetWrap}>
            <View style={styles.budgetTrack}>
              <View
                style={[styles.budgetFill, { width: `${Math.min(100, budgetPct)}%`, backgroundColor: budgetColors[budgetLvl].fill }]}
              />
            </View>
            <Text style={[styles.budgetText, budgetLvl !== 'ok' && { color: budgetLvl === 'over' ? colors.error[300] : colors.warning[300] }]}>
              {budgetLvl === 'over'
                ? `${formatMoney(monthTotal - budgetLimit)} over the ${formatMoney(budgetLimit)} budget`
                : `${Math.round(budgetPct)}% of ${formatMoney(budgetLimit)} budget · ${formatMoney(budgetLimit - monthTotal)} left`}
            </Text>
          </View>
        )}
        <View style={styles.heroSplit}>
          <HeroCell label="Today" value={formatMoney(todayTotal)} />
          <HeroCell label="Last 7 days" value={formatMoney(weekTotal)} />
          {isFamily ? (
            <HeroCell label="Paid by you" value={formatMoney(myShare)} />
          ) : (
            <HeroCell label="Daily avg" value={formatMoney(Math.round(dailyAvg))} />
          )}
        </View>
      </View>

      {/* Tasks overview */}
      <View style={styles.statRow}>
        <StatTile
          icon={<ListChecks size={16} color={colors.secondary[600]} strokeWidth={2.2} />}
          tint={colors.secondary[50]}
          value={pending.length}
          label={isFamily ? 'Family to do' : 'To do'}
          onPress={() => router.push('/(tabs)/tasks')}
        />
        {isFamily ? (
          <StatTile
            icon={<UserIcon size={16} color={colors.accent[600]} strokeWidth={2.2} />}
            tint={colors.accent[50]}
            value={assignedToMe}
            label="Assigned to me"
            onPress={() => router.push('/(tabs)/tasks')}
          />
        ) : (
          <StatTile
            icon={<CheckCircle2 size={16} color={colors.accent[600]} strokeWidth={2.2} />}
            tint={colors.accent[50]}
            value={doneCount}
            label="Completed"
            onPress={() => router.push('/(tabs)/tasks')}
          />
        )}
        <StatTile
          icon={<AlertCircle size={16} color={overdue ? colors.error[600] : colors.warning[700]} strokeWidth={2.2} />}
          tint={overdue ? colors.error[50] : colors.warning[50]}
          value={overdue || dueToday}
          label={overdue ? 'Overdue' : 'Due today'}
          onPress={() => router.push('/(tabs)/tasks')}
        />
      </View>

      {/* Focus list */}
      <SectionHeader title="Up next" action="All tasks" onPress={() => router.push('/(tabs)/tasks')} />
      <View style={styles.card}>
        {focus.length === 0 ? (
          <View style={styles.emptyRow}>
            <ListChecks size={22} color={colors.neutral[300]} strokeWidth={2} />
            <Text style={styles.emptyText}>
              {doneCount > 0 ? 'All caught up. Nice work!' : 'No pending tasks.'}
            </Text>
            <TouchableOpacity onPress={goAddTask}>
              <Text style={styles.linkText}>Add task</Text>
            </TouchableOpacity>
          </View>
        ) : (
          focus.map((t, i) => {
            const pc = priorityColors[t.priority];
            const isOverdue = !!t.due_at && new Date(t.due_at) < new Date();
            return (
              <View key={t.id} style={[styles.taskRow, i > 0 && styles.divider]}>
                <TouchableOpacity onPress={() => toggleTask(t)} hitSlop={8}>
                  {t.completed ? (
                    <CheckCircle2 size={22} color={colors.success[500]} strokeWidth={2} />
                  ) : (
                    <Square size={22} color={colors.neutral[300]} strokeWidth={2} />
                  )}
                </TouchableOpacity>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.taskTitle, t.completed && styles.taskDone]} numberOfLines={1}>
                    {t.title}
                  </Text>
                  <View style={styles.taskMeta}>
                    <View style={[styles.dot, { backgroundColor: pc.text }]} />
                    <Text style={styles.metaText}>
                      {t.family_id ? (t.assignee_id ? memberName(t.assignee_id) : 'Everyone') : 'Personal'}
                    </Text>
                    {t.due_at && (
                      <>
                        <Calendar size={11} color={isOverdue ? colors.error[600] : colors.neutral[500]} strokeWidth={2} />
                        <Text style={[styles.metaText, isOverdue && { color: colors.error[600] }]}>
                          {formatDueDate(t.due_at)}
                        </Text>
                      </>
                    )}
                  </View>
                </View>
              </View>
            );
          })
        )}
      </View>

      {/* Recent expenses */}
      <SectionHeader title="Recent expenses" action="See all" onPress={() => router.push('/(tabs)/expenses')} />
      <View style={styles.card}>
        {recent.length === 0 ? (
          <View style={styles.emptyRow}>
            <Wallet size={22} color={colors.neutral[300]} strokeWidth={2} />
            <Text style={styles.emptyText}>No expenses recorded this month.</Text>
            <TouchableOpacity onPress={goAddExpense}>
              <Text style={styles.linkText}>Add expense</Text>
            </TouchableOpacity>
          </View>
        ) : (
          recent.map((e, i) => {
            const meta = categoryMeta[e.category] ?? categoryMeta.other;
            return (
              <View key={e.id} style={[styles.txRow, i > 0 && styles.divider]}>
                <View style={[styles.catIcon, { backgroundColor: meta.bg }]}>
                  <meta.Icon size={16} color={meta.color} strokeWidth={2.2} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.taskTitle} numberOfLines={1}>
                    {e.note || meta.label}
                  </Text>
                  <Text style={styles.metaText} numberOfLines={1}>
                    {formatDayLabel(e.spent_on)} · {e.family_id ? (isFamily ? memberName(e.user_id) : 'Family') : (categoryMeta[e.category] ?? categoryMeta.other).label}
                  </Text>
                </View>
                <Text style={styles.txAmount}>{formatMoney(e.amount)}</Text>
              </View>
            );
          })
        )}
      </View>

      {/* Family */}
      {isFamily && members.length > 1 && (
        <>
          <SectionHeader title="Family" action="Members" onPress={() => router.push('/(tabs)/members')} />
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.membersRow}>
            {members.map((m, idx) => (
              <TouchableOpacity key={m.id} style={styles.memberChip} onPress={() => router.push('/(tabs)/members')}>
                <Avatar userId={m.id} name={m.display_name} size={40} status={m.status} colorIndex={idx} />
                <Text style={styles.memberName} numberOfLines={1}>
                  {m.id === user?.id ? 'You' : m.display_name}
                </Text>
              </TouchableOpacity>
            ))}
          </ScrollView>
        </>
      )}

      {isFamily && (
        <View style={{ marginTop: spacing.lg }}>
          <SosCard />
        </View>
      )}
    </ScrollView>
  );
}

function HeroCell({ label, value }: { label: string; value: string }) {
  return (
    <View style={{ flex: 1 }}>
      <Text style={styles.heroCellLabel}>{label}</Text>
      <Text style={styles.heroCellValue} numberOfLines={1}>
        {value}
      </Text>
    </View>
  );
}

function StatTile({
  icon,
  tint,
  value,
  label,
  onPress,
  hidden,
}: {
  icon: React.ReactNode;
  tint: string;
  value: number;
  label: string;
  onPress: () => void;
  hidden?: boolean;
}) {
  if (hidden) return null;
  return (
    <TouchableOpacity style={styles.statTile} onPress={onPress} activeOpacity={0.8}>
      <View style={[styles.statIcon, { backgroundColor: tint }]}>{icon}</View>
      <Text style={styles.statValue}>{value}</Text>
      <Text style={styles.statLabel} numberOfLines={1}>
        {label}
      </Text>
    </TouchableOpacity>
  );
}

function SectionHeader({ title, action, onPress }: { title: string; action?: string; onPress?: () => void }) {
  return (
    <View style={styles.sectionHeader}>
      <Text style={styles.sectionTitle}>{title}</Text>
      {action && (
        <TouchableOpacity onPress={onPress} style={styles.sectionAction} hitSlop={8}>
          <Text style={styles.linkText}>{action}</Text>
          <ChevronRight size={14} color={colors.primary[600]} strokeWidth={2.4} />
        </TouchableOpacity>
      )}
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
  container: { flex: 1, backgroundColor: colors.neutral[50] },
  scroll: { paddingHorizontal: spacing.lg, paddingBottom: spacing.xxl + 40 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingTop: spacing.xl + spacing.md,
    paddingBottom: spacing.lg,
  },
  headerPills: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  greeting: { fontSize: 14, fontFamily: typography.fontFamilyMedium, color: colors.neutral[500] },
  userName: { fontSize: 26, lineHeight: 32, fontFamily: typography.fontFamilyBold, color: colors.neutral[900] },
  familyBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    maxWidth: 150,
    backgroundColor: colors.primary[50],
    paddingHorizontal: spacing.sm + 4,
    paddingVertical: 6,
    borderRadius: radius.full,
  },
  familyBadgeText: { fontSize: 13, fontFamily: typography.fontFamilyBold, color: colors.primary[700] },
  inviteBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm + 4,
    padding: spacing.md,
    marginBottom: spacing.md,
    borderRadius: radius.lg,
    backgroundColor: colors.secondary[50],
    borderWidth: 1.5,
    borderColor: colors.secondary[200],
  },
  inviteBannerTitle: { fontSize: 14, fontFamily: typography.fontFamilyBold, color: colors.secondary[800] },
  inviteBannerSub: { fontSize: 12, fontFamily: typography.fontFamilyRegular, color: colors.secondary[700], marginTop: 2 },
  joinedBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + 2,
    marginBottom: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.success[50],
  },
  joinedText: { fontSize: 13, fontFamily: typography.fontFamilyMedium, color: colors.success[700] },
  setupCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm + 4,
    padding: spacing.md,
    marginBottom: spacing.md,
    borderRadius: radius.lg,
    backgroundColor: colors.neutral[0],
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: colors.primary[200],
  },
  setupIcon: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: colors.primary[50],
    alignItems: 'center',
    justifyContent: 'center',
  },
  setupTitle: { fontSize: 15, fontFamily: typography.fontFamilyBold, color: colors.neutral[900] },
  setupSub: { fontSize: 12, fontFamily: typography.fontFamilyRegular, color: colors.neutral[500], marginTop: 2 },
  hero: {
    backgroundColor: colors.neutral[900],
    borderRadius: radius.xl,
    padding: spacing.lg,
    marginBottom: spacing.md,
  },
  heroTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' },
  heroLabel: { fontSize: 13, fontFamily: typography.fontFamilyMedium, color: colors.neutral[400] },
  heroAmount: {
    fontSize: 34,
    lineHeight: 42,
    fontFamily: typography.fontFamilyBold,
    color: colors.neutral[0],
    marginTop: 4,
    letterSpacing: -0.5,
  },
  heroAdd: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.neutral[0],
    paddingHorizontal: spacing.sm + 4,
    paddingVertical: 8,
    borderRadius: radius.full,
  },
  heroAddText: { fontSize: 13, fontFamily: typography.fontFamilyBold, color: colors.neutral[900] },
  budgetWrap: { marginTop: spacing.md },
  budgetTrack: { height: 6, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.12)', overflow: 'hidden' },
  budgetFill: { height: '100%', borderRadius: 3 },
  budgetText: { fontSize: 12, fontFamily: typography.fontFamilyMedium, color: colors.neutral[300], marginTop: 6 },
  heroSplit: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginTop: spacing.md,
    paddingTop: spacing.md,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255,255,255,0.1)',
  },
  heroCellLabel: { fontSize: 11, fontFamily: typography.fontFamilyMedium, color: colors.neutral[400], marginBottom: 2 },
  heroCellValue: { fontSize: 15, fontFamily: typography.fontFamilyBold, color: colors.neutral[0] },
  statRow: { flexDirection: 'row', gap: spacing.sm, marginBottom: spacing.sm },
  statTile: {
    flex: 1,
    backgroundColor: colors.neutral[0],
    borderRadius: radius.lg,
    padding: spacing.sm + 4,
    ...cardShadow,
  },
  statIcon: { width: 30, height: 30, borderRadius: 8, alignItems: 'center', justifyContent: 'center', marginBottom: spacing.sm },
  statValue: { fontSize: 22, fontFamily: typography.fontFamilyBold, color: colors.neutral[900] },
  statLabel: { fontSize: 12, fontFamily: typography.fontFamilyMedium, color: colors.neutral[500] },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: spacing.lg,
    marginBottom: spacing.sm,
  },
  sectionTitle: { fontSize: 18, fontFamily: typography.fontFamilyBold, color: colors.neutral[900] },
  sectionAction: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  linkText: { fontSize: 13, fontFamily: typography.fontFamilyBold, color: colors.primary[600] },
  card: { backgroundColor: colors.neutral[0], borderRadius: radius.lg, paddingHorizontal: spacing.md, ...cardShadow },
  divider: { borderTopWidth: 1, borderTopColor: colors.neutral[100] },
  emptyRow: { alignItems: 'center', gap: 6, paddingVertical: spacing.lg },
  emptyText: { fontSize: 14, fontFamily: typography.fontFamilyRegular, color: colors.neutral[500] },
  taskRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm + 4, paddingVertical: spacing.sm + 4 },
  taskTitle: { fontSize: 15, fontFamily: typography.fontFamilyMedium, color: colors.neutral[900] },
  taskDone: { textDecorationLine: 'line-through', color: colors.neutral[400] },
  taskMeta: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 2 },
  dot: { width: 6, height: 6, borderRadius: 3 },
  metaText: { fontSize: 12, fontFamily: typography.fontFamilyRegular, color: colors.neutral[500] },
  txRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm + 4, paddingVertical: spacing.sm + 4 },
  catIcon: { width: 36, height: 36, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  txAmount: { fontSize: 15, fontFamily: typography.fontFamilyBold, color: colors.neutral[900] },
  membersRow: { gap: spacing.md, paddingVertical: 4 },
  memberChip: { alignItems: 'center', width: 60 },
  memberName: {
    fontSize: 12,
    fontFamily: typography.fontFamilyMedium,
    color: colors.neutral[700],
    marginTop: 4,
    textAlign: 'center',
  },
});
