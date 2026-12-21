import { useEffect, useState } from 'react';
import { StyleSheet, Text, TouchableOpacity } from 'react-native';
import { useRouter } from 'expo-router';
import { Timer } from 'lucide-react-native';
import { colors, typography } from '@/lib/theme';
import { formatClock, remainingMs, stopwatchMs, useTimerStore } from '@/lib/timer-store';

/** Header button for the timer page; shows the live time while one is running. */
export function TimerPill() {
  const router = useRouter();
  const t = useTimerStore();
  const active = !!t.endsAt || !!t.swStartedAt || !!t.finishedAt;
  const [, force] = useState(0);
  useEffect(() => {
    if (!t.endsAt && !t.swStartedAt) return;
    const id = setInterval(() => force((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, [t.endsAt, t.swStartedAt]);

  const label = t.finishedAt
    ? 'Done'
    : t.endsAt
    ? formatClock(remainingMs(t))
    : t.swStartedAt
    ? formatClock(stopwatchMs(t))
    : null;

  return (
    <TouchableOpacity
      onPress={() => router.push('/timer')}
      style={[styles.pill, active && styles.pillActive]}
      accessibilityLabel="Open timer"
    >
      <Timer size={18} color={active ? '#FFC857' : colors.neutral[700]} strokeWidth={2.2} />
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
