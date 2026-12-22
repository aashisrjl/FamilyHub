import { StyleSheet, Text, TouchableOpacity } from 'react-native';
import { useRouter } from 'expo-router';
import { AlarmClock } from 'lucide-react-native';
import { colors, typography } from '@/lib/theme';
import { formatAlarmTime, nextRing, useAlarmStore } from '@/lib/alarm-store';

/** Header button for the alarm page; shows the next alarm time when one is set. */
export function AlarmPill() {
  const router = useRouter();
  const alarms = useAlarmStore((s) => s.alarms);
  const next = alarms
    .map((a) => nextRing(a))
    .filter((x): x is number => x != null)
    .sort((a, b) => a - b)[0];
  const label = next ? (() => {
    const d = new Date(next);
    const { time, ampm } = formatAlarmTime(d.getHours(), d.getMinutes());
    return `${time} ${ampm}`;
  })() : null;

  return (
    <TouchableOpacity
      onPress={() => router.push('/alarms')}
      style={[styles.pill, !!label && styles.pillActive]}
      accessibilityLabel="Open alarms"
    >
      <AlarmClock size={18} color={label ? '#FFC857' : colors.neutral[700]} strokeWidth={2.2} />
      {label && <Text style={styles.text}>{label}</Text>}
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  pill: {
    height: 40,
    minWidth: 40,
    paddingHorizontal: 11,
    borderRadius: 20,
    backgroundColor: colors.neutral[100],
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  pillActive: { backgroundColor: '#121A33' },
  text: { color: '#F4F6FB', fontSize: 13, fontFamily: typography.fontFamilyBold, fontVariant: ['tabular-nums'] },
});
