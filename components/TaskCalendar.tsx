import { useMemo } from 'react';
import { StyleSheet, View, Text, TouchableOpacity } from 'react-native';
import { ChevronLeft, ChevronRight } from 'lucide-react-native';
import { colors, typography, radius, spacing, priorityColors } from '@/lib/theme';
import { toDateKey } from '@/lib/expenses';
import type { Task } from '@/lib/types';

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

interface Props {
  tasks: Task[];
  month: Date; // any date inside the visible month
  selectedKey: string; // YYYY-MM-DD
  onSelect: (key: string) => void;
  onMonthChange: (d: Date) => void;
}

/** Month grid showing which days have tasks due. */
export function TaskCalendar({ tasks, month, selectedKey, onSelect, onMonthChange }: Props) {
  const todayKey = toDateKey(new Date());
  const now = new Date();

  // Tasks per day key
  const byDay = useMemo(() => {
    const map = new Map<string, Task[]>();
    tasks.forEach((t) => {
      if (!t.due_at) return;
      const k = toDateKey(new Date(t.due_at));
      const list = map.get(k) ?? [];
      list.push(t);
      map.set(k, list);
    });
    return map;
  }, [tasks]);

  const cells = useMemo(() => {
    const first = new Date(month.getFullYear(), month.getMonth(), 1);
    const daysInMonth = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
    const lead = first.getDay();
    const arr: (Date | null)[] = [];
    for (let i = 0; i < lead; i++) arr.push(null);
    for (let d = 1; d <= daysInMonth; d++) arr.push(new Date(month.getFullYear(), month.getMonth(), d));
    while (arr.length % 7 !== 0) arr.push(null);
    return arr;
  }, [month]);

  const shift = (dir: -1 | 1) => onMonthChange(new Date(month.getFullYear(), month.getMonth() + dir, 1));

  const monthTasks = tasks.filter((t) => {
    if (!t.due_at) return false;
    const d = new Date(t.due_at);
    return d.getFullYear() === month.getFullYear() && d.getMonth() === month.getMonth();
  });
  const monthPending = monthTasks.filter((t) => !t.completed).length;

  return (
    <View style={styles.card}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => shift(-1)} style={styles.navBtn} hitSlop={10}>
          <ChevronLeft size={18} color={colors.neutral[700]} strokeWidth={2.2} />
        </TouchableOpacity>
        <View style={{ alignItems: 'center' }}>
          <Text style={styles.monthLabel}>
            {month.toLocaleDateString([], { month: 'long', year: 'numeric' })}
          </Text>
          <Text style={styles.monthMeta}>
            {monthTasks.length} tasks · {monthPending} pending
          </Text>
        </View>
        <TouchableOpacity onPress={() => shift(1)} style={styles.navBtn} hitSlop={10}>
          <ChevronRight size={18} color={colors.neutral[700]} strokeWidth={2.2} />
        </TouchableOpacity>
      </View>

      <View style={styles.weekRow}>
        {WEEKDAYS.map((w) => (
          <Text key={w} style={styles.weekday}>
            {w}
          </Text>
        ))}
      </View>

      <View style={styles.grid}>
        {cells.map((d, i) => {
          if (!d) return <View key={`e${i}`} style={styles.cell} />;
          const key = toDateKey(d);
          const list = byDay.get(key) ?? [];
          const pending = list.filter((t) => !t.completed);
          const overdue = pending.some((t) => new Date(t.due_at!) < now);
          const selected = key === selectedKey;
          const isToday = key === todayKey;
          const dots = (pending.length ? pending : list).slice(0, 3);
          return (
            <TouchableOpacity key={key} style={styles.cell} onPress={() => onSelect(key)} activeOpacity={0.7}>
              <View
                style={[
                  styles.dayCircle,
                  isToday && styles.todayCircle,
                  selected && styles.selectedCircle,
                ]}
              >
                <Text
                  style={[
                    styles.dayText,
                    isToday && styles.todayText,
                    selected && styles.selectedText,
                  ]}
                >
                  {d.getDate()}
                </Text>
              </View>
              <View style={styles.dots}>
                {dots.map((t) => (
                  <View
                    key={t.id}
                    style={[
                      styles.dot,
                      {
                        backgroundColor: t.completed
                          ? colors.success[400]
                          : overdue
                          ? colors.error[500]
                          : priorityColors[t.priority].text,
                      },
                    ]}
                  />
                ))}
              </View>
            </TouchableOpacity>
          );
        })}
      </View>

      <View style={styles.legend}>
        <Legend color={colors.error[500]} label="Overdue" />
        <Legend color={priorityColors.high.text} label="High" />
        <Legend color={priorityColors.medium.text} label="Medium" />
        <Legend color={colors.success[400]} label="Done" />
      </View>
    </View>
  );
}

function Legend({ color, label }: { color: string; label: string }) {
  return (
    <View style={styles.legendItem}>
      <View style={[styles.dot, { backgroundColor: color }]} />
      <Text style={styles.legendText}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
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
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: spacing.md },
  navBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.neutral[200],
  },
  monthLabel: { fontSize: 16, fontFamily: typography.fontFamilyBold, color: colors.neutral[900] },
  monthMeta: { fontSize: 12, fontFamily: typography.fontFamilyMedium, color: colors.neutral[500], marginTop: 1 },
  weekRow: { flexDirection: 'row', marginBottom: 4 },
  weekday: {
    flex: 1,
    textAlign: 'center',
    fontSize: 11,
    fontFamily: typography.fontFamilyBold,
    color: colors.neutral[400],
    textTransform: 'uppercase',
  },
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  cell: { width: `${100 / 7}%`, alignItems: 'center', paddingVertical: 4, minHeight: 48 },
  dayCircle: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
  todayCircle: { borderWidth: 1.5, borderColor: colors.primary[400] },
  selectedCircle: { backgroundColor: colors.neutral[900], borderColor: colors.neutral[900] },
  dayText: { fontSize: 14, fontFamily: typography.fontFamilyMedium, color: colors.neutral[800] },
  todayText: { color: colors.primary[600], fontFamily: typography.fontFamilyBold },
  selectedText: { color: colors.neutral[0], fontFamily: typography.fontFamilyBold },
  dots: { flexDirection: 'row', gap: 3, height: 6, marginTop: 2 },
  dot: { width: 5, height: 5, borderRadius: 3 },
  legend: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: spacing.md,
    marginTop: spacing.sm,
    paddingTop: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.neutral[100],
  },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  legendText: { fontSize: 11, fontFamily: typography.fontFamilyMedium, color: colors.neutral[500] },
});
