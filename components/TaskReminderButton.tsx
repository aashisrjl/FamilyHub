import { useState } from 'react';
import { Platform, StyleSheet, Switch, Text, TouchableOpacity, View } from 'react-native';
import { Bell, BellOff, Minus, Plus } from 'lucide-react-native';
import * as Notifications from 'expo-notifications';
import { colors, radius, spacing, typography } from '@/lib/theme';
import { formatHour, useReminderStore } from '@/lib/task-reminders';
import { ModalBase } from './ModalBase';

/** Bell in the Tasks header: daily + hourly reminder settings. */
export function TaskReminderButton() {
  const [open, setOpen] = useState(false);
  const { daily, dailyHour, dailyMinute, hourly, set } = useReminderStore();
  const [denied, setDenied] = useState(false);
  const on = daily || hourly;

  const openSheet = async () => {
    setOpen(true);
    if (Platform.OS === 'web') return;
    const p = await Notifications.getPermissionsAsync();
    if (!p.granted) {
      const r = await Notifications.requestPermissionsAsync();
      setDenied(!r.granted);
    } else setDenied(false);
  };

  const step = (dir: 1 | -1) => {
    let mins = dailyHour * 60 + dailyMinute + dir * 30;
    mins = (mins + 24 * 60) % (24 * 60);
    set({ dailyHour: Math.floor(mins / 60), dailyMinute: mins % 60 });
  };

  return (
    <>
      <TouchableOpacity onPress={openSheet} style={styles.btn} accessibilityLabel="Task reminders">
        {on ? <Bell size={18} color={colors.neutral[800]} strokeWidth={2.2} /> : <BellOff size={18} color={colors.neutral[400]} strokeWidth={2.2} />}
      </TouchableOpacity>
      <ModalBase visible={open} onClose={() => setOpen(false)} title="Task reminders">
        {Platform.OS === 'web' ? (
          <Text style={styles.note}>Reminders work in the phone app. They're saved here and used on your phone.</Text>
        ) : denied ? (
          <Text style={[styles.note, { color: colors.error[600] }]}>
            Notifications are off for FamilyHub. Turn them on in your phone's settings to get reminders.
          </Text>
        ) : null}

        <View style={styles.row}>
          <View style={{ flex: 1 }}>
            <Text style={styles.title}>Daily reminder</Text>
            <Text style={styles.sub}>Every day, a list of your unfinished tasks.</Text>
          </View>
          <Switch value={daily} onValueChange={(v) => set({ daily: v })} trackColor={{ true: colors.primary[400], false: colors.neutral[300] }} />
        </View>
        {daily && (
          <View style={styles.timeRow}>
            <TouchableOpacity style={styles.stepBtn} onPress={() => step(-1)}>
              <Minus size={16} color={colors.neutral[700]} />
            </TouchableOpacity>
            <Text style={styles.time}>{formatHour(dailyHour, dailyMinute)}</Text>
            <TouchableOpacity style={styles.stepBtn} onPress={() => step(1)}>
              <Plus size={16} color={colors.neutral[700]} />
            </TouchableOpacity>
          </View>
        )}

        <View style={styles.row}>
          <View style={{ flex: 1 }}>
            <Text style={styles.title}>Hourly on the last day</Text>
            <Text style={styles.sub}>When a task is due within 24 hours, remind me every hour until it's due.</Text>
          </View>
          <Switch value={hourly} onValueChange={(v) => set({ hourly: v })} trackColor={{ true: colors.primary[400], false: colors.neutral[300] }} />
        </View>
        <Text style={styles.note}>Only your tasks: personal ones, and family tasks for you or for everyone. Done tasks stop reminding.</Text>
      </ModalBase>
    </>
  );
}

const styles = StyleSheet.create({
  btn: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.neutral[100], alignItems: 'center', justifyContent: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingVertical: spacing.md, borderBottomWidth: 1, borderBottomColor: colors.neutral[100] },
  title: { fontSize: 15.5, fontFamily: typography.fontFamilyBold, color: colors.neutral[900] },
  sub: { fontSize: 13, fontFamily: typography.fontFamilyRegular, color: colors.neutral[500], marginTop: 2 },
  timeRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.lg, paddingVertical: spacing.md },
  stepBtn: { width: 40, height: 40, borderRadius: radius.full, backgroundColor: colors.neutral[100], alignItems: 'center', justifyContent: 'center' },
  time: { fontSize: 24, fontFamily: typography.fontFamilyBold, color: colors.neutral[900], minWidth: 120, textAlign: 'center' },
  note: { fontSize: 12.5, fontFamily: typography.fontFamilyRegular, color: colors.neutral[500], marginTop: spacing.md },
});
