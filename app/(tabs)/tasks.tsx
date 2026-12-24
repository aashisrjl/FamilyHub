import { useEffect, useState, useCallback, useRef } from 'react';
import {
  StyleSheet,
  View,
  Text,
  TouchableOpacity,
  TextInput,
  Platform,
  KeyboardAvoidingView,
  Alert,
  ScrollView,
} from 'react-native';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { TimerPill } from '@/components/TimerPill';
import { onSynced, queueChange, useSyncStore, uuid } from '@/lib/offline';
import { cachedTasks, loadTasksOffline, sortTasks } from '@/lib/task-sync';
import { AlarmPill } from '@/components/AlarmPill';
import { useAuthStore } from '@/lib/auth-store';
import { useFamilyStore } from '@/lib/family-store';
import { supabase } from '@/lib/supabase';
import { colors, typography, radius, spacing, priorityColors, priorityLabels } from '@/lib/theme';
import { formatDueDate } from '@/lib/helpers';
import { toDateKey, fromDateKey, formatDayLabel } from '@/lib/expenses';
import { Avatar } from '@/components/Avatar';
import { Button } from '@/components/Button';
import { ModalBase } from '@/components/ModalBase';
import { EmptyState, LoadingState } from '@/components/States';
import type { Task, Priority } from '@/lib/types';
import { notifyFamily } from '@/lib/push-notifications';
import { ModeSwitch } from '@/components/ModeSwitch';
import { useAppMode } from '@/lib/mode-store';
import { TaskCalendar } from '@/components/TaskCalendar';
import { DateField } from '@/components/DateField';
import {
  CheckSquare,
  Square,
  Plus,
  Trash2,
  Calendar,
  Flag,
  User as UserIcon,
  Users,
  CheckCircle2,
  PartyPopper,
  AlertCircle,
  Clock,
  Inbox,
  LayoutList,
  CalendarDays,
  Timer,
} from 'lucide-react-native';
import * as Haptics from 'expo-haptics';

type TaskTab = 'shared' | 'personal';
type Filter = 'pending' | 'done' | 'all';

function startOfDay(d = new Date()) {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}

export default function TasksScreen() {
  const { user, profile } = useAuthStore();
  const { family, members, subscribe } = useFamilyStore();
  const params = useLocalSearchParams<{ tab?: string; add?: string }>();
  const router = useRouter();
  const [mode, setMode] = useAppMode(!!family);
  const tab: TaskTab = mode === 'family' ? 'shared' : 'personal';
  const setTab = (t: TaskTab) => setMode(t === 'shared' ? 'family' : 'personal');
  const [view, setView] = useState<'list' | 'calendar'>('list');
  const [calMonth, setCalMonth] = useState(new Date());
  const [selectedDay, setSelectedDay] = useState(toDateKey(new Date()));
  const [filter, setFilter] = useState<Filter>('pending');
  const [tasks, setTasks] = useState<Task[]>([]);
  const [loading, setLoading] = useState(false);
  const [showAddModal, setShowAddModal] = useState(false);
  const [celebrating, setCelebrating] = useState<string | null>(null);

  // Track whether we've loaded data for each tab at least once
  const hasLoadedRef = useRef<Record<string, boolean>>({});

  // Add task form state
  const [title, setTitle] = useState('');
  const [priority, setPriority] = useState<Priority>('medium');
  const [assigneeId, setAssigneeId] = useState<string | null>(null);
  const [dueDate, setDueDate] = useState<Date | null>(null);
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [editingTask, setEditingTask] = useState<Task | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [taskError, setTaskError] = useState<string | null>(null);

  // Deep links from Home: ?tab=personal|shared and ?add=1
  useEffect(() => {
    if (params.tab === 'personal' || params.tab === 'shared') setTab(params.tab);
  }, [params.tab]);
  useEffect(() => {
    if (params.add) openNewTask();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.add]);

  // Subscribe to family realtime
  useEffect(() => {
    if (family) subscribe(family.id);
  }, [family?.id]);

  // Load tasks
  const loadTasks = useCallback(async (background = false) => {
    if (!user) return;
    const cacheKey = `${tab}-${family?.id ?? 'personal'}`;
    const offlineKey = `${user.id}:${tab}:${family?.id ?? '-'}`;
    const belongs = (t: Task) =>
      tab === 'shared' ? !!family && t.family_id === family.id : t.user_id === user.id && !t.family_id;
    // Only show loading spinner on the very first load for this tab
    const isFirstLoad = !hasLoadedRef.current[cacheKey];
    if (tab === 'shared' && !family) {
      setTasks([]);
      setLoading(false);
      hasLoadedRef.current[cacheKey] = true;
      return;
    }
    // Saved copy first (instant, and all there is offline)
    const saved = isFirstLoad ? cachedTasks(offlineKey, belongs) : null;
    if (saved) setTasks(saved);
    else if (isFirstLoad && !background) setLoading(true);

    const base = supabase.from('tasks').select('*');
    const query = (tab === 'shared' ? base.eq('family_id', family!.id) : base.eq('user_id', user.id).is('family_id', null))
      .order('completed', { ascending: true })
      .order('due_at', { ascending: true, nullsFirst: false })
      .order('created_at', { ascending: false });
    const { tasks: rows } = await loadTasksOffline(offlineKey, query, belongs);
    setTasks(rows);
    hasLoadedRef.current[cacheKey] = true;
    setLoading(false);
  }, [tab, user, family]);

  // Reload once changes made offline have reached the server.
  useEffect(() => onSynced((tables) => tables.includes('tasks') && loadTasksRef.current(true)), []);

  useEffect(() => {
    loadTasks();
  }, [loadTasks]);

  // Keep a stable ref to the latest loadTasks so the realtime channel
  // doesn't need to be recreated whenever the callback identity changes.
  const loadTasksRef = useRef(loadTasks);
  useEffect(() => {
    loadTasksRef.current = loadTasks;
  });

  // Realtime subscription
  useEffect(() => {
    if (!family && tab === 'shared') return;
    const channel = supabase
      .channel(`tasks-${tab}-${family?.id ?? 'personal'}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'tasks' },
        // Background refresh — no loading flash
        () => loadTasksRef.current(true)
      )
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [tab, family?.id]);

  const toggleTask = async (task: Task) => {
    const newCompleted = !task.completed;
    // Optimistic update
    setTasks((prev) =>
      prev.map((t) =>
        t.id === task.id
          ? { ...t, completed: newCompleted, completed_at: newCompleted ? new Date().toISOString() : null }
          : t
      )
    );
    queueChange('tasks', 'update', task.id, {
      completed: newCompleted,
      completed_at: newCompleted ? new Date().toISOString() : null,
    });

    if (newCompleted) {
      setCelebrating(task.id);
      // Let whoever created a family task know it's done (no sound here).
      if (task.family_id && task.user_id !== user?.id) {
        notifyFamily({
          title: 'Task done ✓',
          body: `${profile?.display_name ?? 'Someone'} completed "${task.title}"`,
          kind: 'task',
          targetIds: [task.user_id],
          data: { type: 'task', taskId: task.id },
        });
      }
      setTimeout(() => setCelebrating(null), 2000);
    }
  };

  const deleteTask = async (taskId: string) => {
    setTasks((prev) => prev.filter((t) => t.id !== taskId));
    queueChange('tasks', 'delete', taskId);
  };

  const confirmDeleteTask = (task: Task) => {
    const run = () => {
      setShowAddModal(false);
      setEditingTask(null);
      deleteTask(task.id);
    };
    const msg = `"${task.title}" will be removed${task.family_id ? ' for everyone in the family' : ''}.`;
    if (Platform.OS === 'web') {
      // eslint-disable-next-line no-alert
      if (typeof window !== 'undefined' && window.confirm(`Delete task?\n\n${msg}`)) run();
    } else {
      Alert.alert('Delete task?', msg, [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Delete', style: 'destructive', onPress: run },
      ]);
    }
  };

  const resetForm = () => {
    setEditingTask(null);
    setTitle('');
    setPriority('medium');
    setAssigneeId(null);
    setDueDate(null);
    setTaskError(null);
  };

  const openNewTask = () => {
    resetForm();
    setShowAddModal(true);
  };

  const openEditTask = (task: Task) => {
    setEditingTask(task);
    setTitle(task.title);
    setPriority(task.priority);
    setAssigneeId(task.assignee_id);
    setDueDate(task.due_at ? new Date(task.due_at) : null);
    setTaskError(null);
    setShowAddModal(true);
  };

  const handleAddTask = async () => {
    setTaskError(null);
    if (!title.trim()) {
      setTaskError('Please enter a task title.');
      return;
    }
    if (!user) return;
    setSubmitting(true);
    if (editingTask) {
      const patch = {
        title: title.trim(),
        priority,
        assignee_id: editingTask.family_id ? assigneeId : null,
        due_at: dueDate ? dueDate.toISOString() : null,
      };
      setTasks((prev) => sortTasks(prev.map((t) => (t.id === editingTask.id ? { ...t, ...patch } : t))));
      queueChange('tasks', 'update', editingTask.id, patch);
      setSubmitting(false);
      setShowAddModal(false);
      resetForm();
      return;
    }
    // Saved on the phone at once; uploaded now, or when back online.
    const newTask: Task = {
      id: uuid(),
      user_id: user.id,
      title: title.trim(),
      priority,
      assignee_id: tab === 'shared' ? assigneeId : null,
      family_id: tab === 'shared' ? family?.id ?? null : null,
      due_at: dueDate ? dueDate.toISOString() : null,
      completed: false,
      completed_at: null,
      created_at: new Date().toISOString(),
    };
    setTasks((prev) => sortTasks([...prev, newTask]));
    queueChange('tasks', 'insert', newTask.id, { ...newTask });
    setShowAddModal(false);
    // Family task: tell the assignee, or everyone if it's for all (no sound here).
    if (tab === 'shared' && family && assigneeId !== user.id && useSyncStore.getState().online) {
      notifyFamily({
        title: assigneeId ? 'New task for you' : 'New family task',
        body: `${profile?.display_name ?? 'Someone'}: ${title.trim()}`,
        kind: 'task',
        targetIds: assigneeId ? [assigneeId] : undefined,
        data: { type: 'task' },
      });
    }
    setTitle('');
    setPriority('medium');
    setAssigneeId(null);
    setDueDate(null);
    setSubmitting(false);
  };

  const getMemberName = (id: string | null) => {
    if (!id) return 'All';
    const m = members.find((mem) => mem.id === id);
    return m?.display_name ?? 'Unknown';
  };

  const colorIndexFor = (id: string) => members.findIndex((m) => m.id === id);

  const completedCount = tasks.filter((t) => t.completed).length;
  const totalCount = tasks.length;
  const now = new Date();
  const todayStart = startOfDay(now);
  const tomorrowStart = new Date(todayStart);
  tomorrowStart.setDate(tomorrowStart.getDate() + 1);
  const overdueCount = tasks.filter((t) => !t.completed && t.due_at && new Date(t.due_at) < now).length;

  const visible = tasks.filter((t) => (filter === 'all' ? true : filter === 'done' ? t.completed : !t.completed));
  const bucket = (t: Task) => {
    if (t.completed) return 'done';
    if (!t.due_at) return 'nodate';
    const d = new Date(t.due_at);
    if (d < now) return 'overdue';
    if (d < tomorrowStart) return 'today';
    return 'upcoming';
  };
  const sectionDefs: { key: string; title: string; icon: React.ReactNode }[] = [
    { key: 'overdue', title: 'Overdue', icon: <AlertCircle size={14} color={colors.error[600]} strokeWidth={2.4} /> },
    { key: 'today', title: 'Today', icon: <Clock size={14} color={colors.primary[600]} strokeWidth={2.4} /> },
    { key: 'upcoming', title: 'Upcoming', icon: <Calendar size={14} color={colors.secondary[600]} strokeWidth={2.4} /> },
    { key: 'nodate', title: 'Anytime', icon: <Inbox size={14} color={colors.neutral[500]} strokeWidth={2.4} /> },
    { key: 'done', title: 'Completed', icon: <CheckCircle2 size={14} color={colors.success[600]} strokeWidth={2.4} /> },
  ];
  const sections = sectionDefs
    .map((d) => ({ ...d, items: visible.filter((t) => bucket(t) === d.key) }))
    .filter((d) => d.items.length > 0);

  const dayTasks = tasks
    .filter((t) => t.due_at && toDateKey(new Date(t.due_at)) === selectedDay)
    .sort((x, y) => Number(x.completed) - Number(y.completed) || x.due_at!.localeCompare(y.due_at!));
  const noDateCount = tasks.filter((t) => !t.due_at && !t.completed).length;

  const openAddForDay = (key: string) => {
    const d = fromDateKey(key);
    d.setHours(18, 0, 0, 0);
    resetForm();
    setDueDate(d);
    setShowDatePicker(false);
    setShowAddModal(true);
  };

  const renderTask = ({ item }: { item: Task }) => {
    const pc = priorityColors[item.priority];
    const isCelebrating = celebrating === item.id;
    return (
      <View style={[styles.taskCard, item.completed && styles.taskCardCompleted]}>
        <TouchableOpacity
          onPress={() => toggleTask(item)}
          style={styles.checkboxWrap}
          hitSlop={8}
        >
          {item.completed ? (
            <CheckCircle2 size={28} color={colors.success[500]} strokeWidth={2} />
          ) : (
            <Square size={28} color={colors.neutral[300]} strokeWidth={2} />
          )}
        </TouchableOpacity>
        <TouchableOpacity style={styles.taskBody} onPress={() => openEditTask(item)} activeOpacity={0.7}>
          <Text style={[styles.taskTitle, item.completed && styles.taskTitleDone]} numberOfLines={2}>
            {item.title}
          </Text>
          <View style={styles.taskMeta}>
            <View style={[styles.priorityBadge, { backgroundColor: pc.bg, borderColor: pc.border }]}>
              <Flag size={11} color={pc.text} strokeWidth={2} />
              <Text style={[styles.priorityText, { color: pc.text }]}>{priorityLabels[item.priority]}</Text>
            </View>
            {item.due_at && (
              <View style={styles.metaItem}>
                <Calendar size={12} color={colors.neutral[500]} strokeWidth={2} />
                <Text style={styles.metaText}>{formatDueDate(item.due_at)}</Text>
              </View>
            )}
            {tab === 'shared' && (
              <View style={styles.metaItem}>
                {item.assignee_id ? (
                  <>
                    <Avatar userId={item.assignee_id} name={getMemberName(item.assignee_id)} size={16} colorIndex={colorIndexFor(item.assignee_id)} />
                    <Text style={styles.metaText}>{getMemberName(item.assignee_id)}</Text>
                  </>
                ) : (
                  <>
                    <Users size={12} color={colors.neutral[500]} strokeWidth={2} />
                    <Text style={styles.metaText}>All</Text>
                  </>
                )}
              </View>
            )}
          </View>
          {isCelebrating && (
            <View style={styles.celebration}>
              <PartyPopper size={16} color={colors.success[600]} strokeWidth={2} />
              <Text style={styles.celebrationText}>Task complete! Great job!</Text>
            </View>
          )}
        </TouchableOpacity>
        {!item.completed && (
          <TouchableOpacity
            onPress={() => router.push({ pathname: '/timer', params: { taskId: item.id, title: item.title } })}
            style={styles.deleteBtn}
            hitSlop={8}
            accessibilityLabel="Start a timer for this task"
          >
            <Timer size={18} color={colors.neutral[400]} strokeWidth={2} />
          </TouchableOpacity>
        )}
        <TouchableOpacity onPress={() => confirmDeleteTask(item)} style={styles.deleteBtn} hitSlop={8}>
          <Trash2 size={18} color={colors.neutral[400]} strokeWidth={2} />
        </TouchableOpacity>
      </View>
    );
  };

  return (
    <View style={styles.container}>
      <Stack.Screen options={{ headerShown: false }} />
      <View style={styles.header}>
        <View>
          <Text style={styles.eyebrow}>Organize</Text>
          <Text style={styles.screenTitle}>Tasks</Text>
        </View>
        <View style={styles.headerActions}>
          <AlarmPill />
          <TimerPill />
          <View style={styles.viewToggle}>
            <TouchableOpacity
              style={[styles.viewBtn, view === 'list' && styles.viewBtnActive]}
              onPress={() => setView('list')}
              accessibilityLabel="List view"
            >
              <LayoutList size={18} color={view === 'list' ? colors.neutral[900] : colors.neutral[400]} strokeWidth={2.2} />
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.viewBtn, view === 'calendar' && styles.viewBtnActive]}
              onPress={() => setView('calendar')}
              accessibilityLabel="Calendar view"
            >
              <CalendarDays size={18} color={view === 'calendar' ? colors.neutral[900] : colors.neutral[400]} strokeWidth={2.2} />
            </TouchableOpacity>
          </View>
          <TouchableOpacity
            style={styles.addButton}
            onPress={() => {
              if (view === 'calendar') openAddForDay(selectedDay);
              else {
                openNewTask();
              }
            }}
            accessibilityLabel="Add task"
          >
            <Plus size={24} color={colors.neutral[0]} strokeWidth={2.5} />
          </TouchableOpacity>
        </View>
      </View>

      <ModeSwitch />

      {/* Progress Summary */}
      <View style={styles.progressCard}>
        <View style={styles.progressStats}>
          <ProgressStat value={totalCount - completedCount} label="Pending" color={colors.neutral[900]} />
          <ProgressStat value={overdueCount} label="Overdue" color={overdueCount ? colors.error[600] : colors.neutral[900]} />
          <ProgressStat value={completedCount} label="Done" color={colors.success[600]} />
        </View>
        <View style={styles.progressBarTrack}>
          <View
            style={[
              styles.progressBarFill,
              { width: `${totalCount ? (completedCount / totalCount) * 100 : 0}%` },
            ]}
          />
        </View>
        <Text style={styles.progressText}>
          {totalCount === 0
            ? 'No tasks yet'
            : `${Math.round((completedCount / totalCount) * 100)}% complete · ${completedCount} of ${totalCount}`}
        </Text>
      </View>

      {view === 'calendar' ? (
        loading ? (
          <LoadingState label="Loading tasks..." />
        ) : (
          <ScrollView contentContainerStyle={styles.listContent} showsVerticalScrollIndicator={false}>
            <TaskCalendar
              tasks={tasks}
              month={calMonth}
              selectedKey={selectedDay}
              onSelect={setSelectedDay}
              onMonthChange={(d) => {
                setCalMonth(d);
                const now = new Date();
                setSelectedDay(
                  d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth()
                    ? toDateKey(now)
                    : toDateKey(d)
                );
              }}
            />
            <View style={styles.sectionHeader}>
              <CalendarDays size={14} color={colors.neutral[600]} strokeWidth={2.4} />
              <Text style={styles.sectionTitle}>{formatDayLabel(selectedDay)}</Text>
              <Text style={styles.sectionCount}>{dayTasks.length}</Text>
            </View>
            {dayTasks.length === 0 ? (
              <TouchableOpacity style={styles.dayEmpty} onPress={() => openAddForDay(selectedDay)}>
                <Plus size={16} color={colors.primary[600]} strokeWidth={2.4} />
                <Text style={styles.dayEmptyText}>Nothing due. Add a task for this day</Text>
              </TouchableOpacity>
            ) : (
              dayTasks.map((item) => <View key={item.id}>{renderTask({ item })}</View>)
            )}
            {noDateCount > 0 && (
              <TouchableOpacity onPress={() => { setView('list'); setFilter('pending'); }}>
                <Text style={styles.noDateHint}>
                  {noDateCount} pending task{noDateCount > 1 ? 's' : ''} without a due date. View in list
                </Text>
              </TouchableOpacity>
            )}
          </ScrollView>
        )
      ) : (
        <>
          {/* Filters */}
          <View style={styles.filterRow}>
            {([
              ['pending', 'To do'],
              ['done', 'Completed'],
              ['all', 'All'],
            ] as [Filter, string][]).map(([f, label]) => (
              <TouchableOpacity
                key={f}
                style={[styles.filterChip, filter === f && styles.filterChipActive]}
                onPress={() => setFilter(f)}
              >
                <Text style={[styles.filterText, filter === f && styles.filterTextActive]}>{label}</Text>
              </TouchableOpacity>
            ))}
          </View>

          {loading ? (
            <LoadingState label="Loading tasks..." />
          ) : sections.length === 0 ? (
            <EmptyState
              icon={<CheckSquare size={56} color={colors.neutral[300]} strokeWidth={1.5} />}
              title={
                filter === 'done'
                  ? 'Nothing completed yet'
                  : filter === 'pending' && totalCount > 0
                  ? 'All caught up!'
                  : tab === 'shared'
                  ? 'No family tasks yet'
                  : 'No personal tasks yet'
              }
              subtitle="Tap the + button to add a task."
            />
          ) : (
            <ScrollView contentContainerStyle={styles.listContent} showsVerticalScrollIndicator={false}>
              {sections.map((sec) => (
                <View key={sec.key} style={{ marginBottom: spacing.md }}>
                  <View style={styles.sectionHeader}>
                    {sec.icon}
                    <Text style={[styles.sectionTitle, sec.key === 'overdue' && { color: colors.error[600] }]}>
                      {sec.title}
                    </Text>
                    <Text style={styles.sectionCount}>{sec.items.length}</Text>
                  </View>
                  {sec.items.map((item) => (
                    <View key={item.id}>{renderTask({ item })}</View>
                  ))}
                </View>
              ))}
            </ScrollView>
          )}

        </>
      )}

      {/* Add Task Modal */}
      <ModalBase
        visible={showAddModal}
        onClose={() => setShowAddModal(false)}
        title={editingTask ? 'Edit task' : tab === 'shared' ? 'New Family Task' : 'New Personal Task'}
      >
        <KeyboardAvoidingView behavior={Platform.OS === 'web' ? undefined : 'padding'}>
          <ScrollView showsVerticalScrollIndicator={false}>
            <Text style={styles.fieldLabel}>Task Title</Text>
            <TextInput
              style={styles.textInput}
              placeholder="What needs to be done?"
              placeholderTextColor={colors.neutral[400]}
              value={title}
              onChangeText={setTitle}
            />

            <Text style={styles.fieldLabel}>Priority</Text>
            <View style={styles.priorityRow}>
              {(['high', 'medium', 'low'] as Priority[]).map((p) => {
                const pc = priorityColors[p];
                return (
                  <TouchableOpacity
                    key={p}
                    style={[
                      styles.priorityOption,
                      priority === p && { backgroundColor: pc.bg, borderColor: pc.border },
                    ]}
                    onPress={() => setPriority(p)}
                  >
                    <Flag size={14} color={priority === p ? pc.text : colors.neutral[500]} strokeWidth={2} />
                    <Text
                      style={[
                        styles.priorityOptionText,
                        { color: priority === p ? pc.text : colors.neutral[500] },
                      ]}
                    >
                      {priorityLabels[p]}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            {(editingTask ? !!editingTask.family_id : tab === 'shared') && (
              <>
                <Text style={styles.fieldLabel}>Assign To</Text>
                <View style={styles.assigneeRow}>
                  <TouchableOpacity
                    style={[styles.assigneeChip, !assigneeId && styles.assigneeChipActive]}
                    onPress={() => setAssigneeId(null)}
                  >
                    <Users size={16} color={!assigneeId ? colors.primary[600] : colors.neutral[500]} strokeWidth={2} />
                    <Text style={[styles.assigneeText, !assigneeId && styles.assigneeTextActive]}>All</Text>
                  </TouchableOpacity>
                  {members
                    .map((m) => {
                      const idx = colorIndexFor(m.id);
                      const selected = assigneeId === m.id;
                      return (
                        <TouchableOpacity
                          key={m.id}
                          style={[styles.assigneeChip, selected && styles.assigneeChipActive]}
                          onPress={() => setAssigneeId(m.id)}
                        >
                          <Avatar userId={m.id} name={m.display_name} size={20} colorIndex={idx} />
                          <Text style={[styles.assigneeText, selected && styles.assigneeTextActive]} numberOfLines={1}>
                            {m.id === user?.id ? 'Me' : m.display_name}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                </View>
              </>
            )}

            <Text style={styles.fieldLabel}>Due Date (optional)</Text>
            <View style={styles.quickDueRow}>
              {[
                { label: 'Today', days: 0 },
                { label: 'Tomorrow', days: 1 },
                { label: 'Next week', days: 7 },
              ].map((q) => (
                <TouchableOpacity
                  key={q.label}
                  style={styles.quickDueChip}
                  onPress={() => {
                    const d = startOfDay();
                    d.setDate(d.getDate() + q.days);
                    d.setHours(18, 0, 0, 0);
                    setDueDate(d);
                    setShowDatePicker(false);
                  }}
                >
                  <Text style={styles.quickDueText}>{q.label}</Text>
                </TouchableOpacity>
              ))}
            </View>
            <DateField
              value={dueDate}
              onChange={setDueDate}
              mode="datetime"
              placeholder="No due date"
              clearable
            />

            {taskError && <Text style={styles.errorText}>{taskError}</Text>}

            <View style={styles.submitRow}>
              <Button
                label={editingTask ? 'Save changes' : 'Add Task'}
                onPress={handleAddTask}
                loading={submitting}
                fullWidth
                size="lg"
                icon={editingTask ? undefined : <Plus size={20} color={colors.neutral[0]} strokeWidth={2} />}
              />
              {editingTask && (
                <TouchableOpacity style={styles.modalDelete} onPress={() => confirmDeleteTask(editingTask)}>
                  <Trash2 size={16} color={colors.error[600]} strokeWidth={2.2} />
                  <Text style={styles.modalDeleteText}>Delete task</Text>
                </TouchableOpacity>
              )}
            </View>
          </ScrollView>
        </KeyboardAvoidingView>
      </ModalBase>
    </View>
  );
}

function ProgressStat({ value, label, color }: { value: number; label: string; color: string }) {
  return (
    <View style={{ flex: 1 }}>
      <Text style={[styles.progressValue, { color }]}>{value}</Text>
      <Text style={styles.progressLabel}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.neutral[50],
    paddingHorizontal: spacing.lg,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: spacing.xl + spacing.md,
    paddingBottom: spacing.md,
  },
  screenTitle: {
    fontSize: 28,
    lineHeight: 34,
    fontFamily: typography.fontFamilyBold,
    color: colors.neutral[900],
  },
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
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  viewToggle: {
    flexDirection: 'row',
    backgroundColor: colors.neutral[100],
    borderRadius: radius.full,
    padding: 3,
  },
  viewBtn: {
    width: 36,
    height: 34,
    borderRadius: radius.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  viewBtnActive: {
    backgroundColor: colors.neutral[0],
  },
  dayEmpty: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: spacing.md,
    borderRadius: radius.lg,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: colors.primary[200],
    backgroundColor: colors.primary[50],
  },
  dayEmptyText: {
    fontSize: 14,
    fontFamily: typography.fontFamilyMedium,
    color: colors.primary[700],
  },
  noDateHint: {
    fontSize: 13,
    fontFamily: typography.fontFamilyMedium,
    color: colors.neutral[500],
    textAlign: 'center',
    marginTop: spacing.md,
  },
  eyebrow: {
    fontSize: 13,
    fontFamily: typography.fontFamilyMedium,
    color: colors.neutral[500],
  },
  progressCard: {
    backgroundColor: colors.neutral[0],
    borderRadius: radius.lg,
    padding: spacing.md,
    marginBottom: spacing.md,
    shadowColor: colors.neutral[900],
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 8,
    elevation: 1,
  },
  progressStats: {
    flexDirection: 'row',
    marginBottom: spacing.sm + 4,
  },
  progressValue: {
    fontSize: 22,
    fontFamily: typography.fontFamilyBold,
  },
  progressLabel: {
    fontSize: 12,
    fontFamily: typography.fontFamilyMedium,
    color: colors.neutral[500],
  },
  filterRow: {
    flexDirection: 'row',
    gap: 6,
    marginBottom: spacing.md,
  },
  filterChip: {
    paddingHorizontal: spacing.md,
    paddingVertical: 7,
    borderRadius: radius.full,
    borderWidth: 1,
    borderColor: colors.neutral[200],
    backgroundColor: colors.neutral[0],
  },
  filterChipActive: {
    backgroundColor: colors.neutral[900],
    borderColor: colors.neutral[900],
  },
  filterText: {
    fontSize: 13,
    fontFamily: typography.fontFamilyMedium,
    color: colors.neutral[600],
  },
  filterTextActive: {
    color: colors.neutral[0],
    fontFamily: typography.fontFamilyBold,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: spacing.sm,
    paddingHorizontal: 2,
  },
  sectionTitle: {
    fontSize: 13,
    fontFamily: typography.fontFamilyBold,
    color: colors.neutral[700],
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  sectionCount: {
    fontSize: 12,
    fontFamily: typography.fontFamilyMedium,
    color: colors.neutral[400],
  },
  quickDueRow: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginBottom: spacing.sm,
  },
  quickDueChip: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.full,
    backgroundColor: colors.neutral[100],
  },
  quickDueText: {
    fontSize: 13,
    fontFamily: typography.fontFamilyMedium,
    color: colors.neutral[700],
  },
  progressText: {
    fontSize: 12,
    fontFamily: typography.fontFamilyMedium,
    color: colors.neutral[500],
    marginTop: spacing.sm,
  },
  progressBarTrack: {
    height: 6,
    backgroundColor: colors.neutral[200],
    borderRadius: radius.full,
    overflow: 'hidden',
  },
  progressBarFill: {
    height: '100%',
    backgroundColor: colors.success[500],
    borderRadius: radius.full,
  },
  tabRow: {
    flexDirection: 'row',
    backgroundColor: colors.neutral[100],
    borderRadius: radius.md,
    padding: 4,
    marginBottom: spacing.md,
  },
  tab: {
    flex: 1,
    flexDirection: 'row',
    paddingVertical: spacing.sm + 2,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    borderRadius: radius.sm,
  },
  tabActive: {
    backgroundColor: colors.neutral[0],
    shadowColor: colors.neutral[900],
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.08,
    shadowRadius: 4,
    elevation: 2,
  },
  tabText: {
    fontSize: 14,
    fontFamily: typography.fontFamilyMedium,
    color: colors.neutral[500],
  },
  tabTextActive: {
    color: colors.neutral[900],
    fontFamily: typography.fontFamilyBold,
  },
  listContent: {
    paddingBottom: spacing.xxl + 80,
  },
  taskCard: {
    flexDirection: 'row',
    backgroundColor: colors.neutral[0],
    borderRadius: radius.lg,
    padding: spacing.md,
    marginBottom: spacing.sm,
    alignItems: 'flex-start',
    shadowColor: colors.neutral[900],
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.04,
    shadowRadius: 6,
    elevation: 1,
  },
  taskCardCompleted: {
    opacity: 0.7,
  },
  checkboxWrap: {
    paddingTop: 2,
    paddingRight: spacing.sm,
  },
  taskBody: {
    flex: 1,
  },
  taskTitle: {
    fontSize: 16,
    lineHeight: 22,
    fontFamily: typography.fontFamilyMedium,
    color: colors.neutral[900],
  },
  taskTitleDone: {
    textDecorationLine: 'line-through',
    color: colors.neutral[400],
  },
  taskMeta: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: spacing.sm,
    marginTop: spacing.xs,
  },
  priorityBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: spacing.sm,
    paddingVertical: 3,
    borderRadius: radius.sm,
    borderWidth: 1,
  },
  priorityText: {
    fontSize: 11,
    fontFamily: typography.fontFamilyBold,
  },
  metaItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  metaText: {
    fontSize: 12,
    fontFamily: typography.fontFamilyRegular,
    color: colors.neutral[500],
  },
  celebration: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    marginTop: spacing.xs,
  },
  celebrationText: {
    fontSize: 13,
    fontFamily: typography.fontFamilyBold,
    color: colors.success[600],
  },
  deleteBtn: {
    padding: spacing.sm,
  },
  // Modal
  fieldLabel: {
    fontSize: 14,
    fontFamily: typography.fontFamilyBold,
    color: colors.neutral[700],
    marginBottom: spacing.xs,
    marginTop: spacing.md,
  },
  textInput: {
    borderWidth: 1.5,
    borderColor: colors.neutral[200],
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
    fontSize: 16,
    fontFamily: typography.fontFamilyRegular,
    color: colors.neutral[900],
  },
  priorityRow: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  priorityOption: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    paddingVertical: spacing.sm + 2,
    borderRadius: radius.md,
    borderWidth: 1.5,
    borderColor: colors.neutral[200],
    backgroundColor: colors.neutral[50],
  },
  priorityOptionText: {
    fontSize: 14,
    fontFamily: typography.fontFamilyMedium,
  },
  assigneeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  assigneeChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.full,
    backgroundColor: colors.neutral[100],
  },
  assigneeChipActive: {
    backgroundColor: colors.primary[50],
    borderWidth: 1.5,
    borderColor: colors.primary[300],
  },
  assigneeText: {
    fontSize: 13,
    fontFamily: typography.fontFamilyMedium,
    color: colors.neutral[600],
    maxWidth: 80,
  },
  assigneeTextActive: {
    color: colors.primary[700],
    fontFamily: typography.fontFamilyBold,
  },
  dueDateRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderWidth: 1.5,
    borderColor: colors.primary[200],
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
    backgroundColor: colors.primary[50],
  },
  dueDateText: {
    fontSize: 15,
    fontFamily: typography.fontFamilyMedium,
    color: colors.primary[700],
  },
  clearDateText: {
    fontSize: 13,
    fontFamily: typography.fontFamilyBold,
    color: colors.error[500],
  },
  dateInputBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    borderWidth: 1.5,
    borderColor: colors.neutral[200],
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
  },
  dateInputPlaceholder: {
    fontSize: 15,
    fontFamily: typography.fontFamilyRegular,
    color: colors.neutral[400],
  },
  datePickerRow: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginTop: spacing.sm,
    alignItems: 'center',
  },
  dateTextInput: {
    flex: 1,
    borderWidth: 1.5,
    borderColor: colors.neutral[200],
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + 2,
    fontSize: 14,
    fontFamily: 'monospace',
    color: colors.neutral[900],
  },
  errorText: {
    color: colors.error[600],
    fontSize: 14,
    fontFamily: typography.fontFamilyRegular,
    textAlign: 'center',
    marginTop: spacing.md,
  },
  modalDelete: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: spacing.md,
    marginTop: spacing.sm,
  },
  modalDeleteText: {
    fontSize: 15,
    fontFamily: typography.fontFamilyBold,
    color: colors.error[600],
  },
  submitRow: {
    marginTop: spacing.lg,
    paddingBottom: spacing.md,
  },
});
