import { useEffect } from 'react';
import { AppState, Platform } from 'react-native';
import { useRouter } from 'expo-router';
import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';
import { useSyncStore, withPending } from './offline';
import { useAuthStore } from './auth-store';
import type { Task } from './types';
import { watchMoneyReminders } from './money';

/**
 * Reminders for unfinished tasks, scheduled on the phone itself (they work
 * offline and with the app closed):
 * - once a day at the chosen time: "You have N unfinished tasks"
 * - every hour for a task due within the next day, until it's due
 */

export interface ReminderSettings {
  daily: boolean;
  dailyHour: number; // 0-23
  dailyMinute: number;
  hourly: boolean; // hourly nudges in the last 24 h before a task is due
}

interface ReminderState extends ReminderSettings {
  set: (patch: Partial<ReminderSettings>) => void;
}

export const useReminderStore = create<ReminderState>()(
  persist(
    (set) => ({
      daily: true,
      dailyHour: 20,
      dailyMinute: 0,
      hourly: true,
      set: (patch) => set(patch),
    }),
    {
      name: 'familyhub-task-reminders',
      storage: createJSONStorage(() => AsyncStorage),
      partialize: ({ daily, dailyHour, dailyMinute, hourly }) => ({ daily, dailyHour, dailyMinute, hourly }),
    }
  )
);

const PREFIX = 'taskrem:';
const CHANNEL = 'familyhub-task-reminders';
const MAX_HOURLY = 40; // phones limit how many reminders an app may schedule

/** Unfinished tasks that are mine: my personal ones, and family ones for me or for everyone. */
export function myOpenTasks(userId: string): Task[] {
  const s = useSyncStore.getState();
  const byId = new Map<string, Task>();
  for (const [key, list] of Object.entries(s.tasks)) {
    if (!key.startsWith(`${userId}:`)) continue;
    list.forEach((t) => byId.set(t.id, t));
  }
  const all = withPending('tasks', [...byId.values()], (t) => t.user_id === userId || !!t.family_id);
  return all.filter(
    (t) =>
      !t.completed &&
      (t.family_id ? t.assignee_id === null || t.assignee_id === userId : t.user_id === userId)
  );
}

export function formatHour(h: number, m = 0) {
  const ampm = h >= 12 ? 'PM' : 'AM';
  const hh = h % 12 === 0 ? 12 : h % 12;
  return `${hh}:${String(m).padStart(2, '0')} ${ampm}`;
}

let channelReady = false;
async function ensureChannel() {
  if (channelReady || Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync(CHANNEL, {
    name: 'Task reminders',
    description: 'Daily summary of unfinished tasks, and hourly reminders on the day a task is due.',
    importance: Notifications.AndroidImportance.HIGH,
    sound: 'default',
    vibrationPattern: [0, 250, 150, 250],
  });
  channelReady = true;
}

let running: Promise<void> | null = null;
let again = false;

/** Recreates every task reminder from the current task lists. */
export async function rescheduleTaskReminders(userId: string | null | undefined) {
  if (Platform.OS === 'web') return;
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    try {
      do {
        again = false;
        await schedule(userId);
      } while (again);
    } finally {
      running = null;
    }
  })();
  return running;
}

async function schedule(userId: string | null | undefined) {
  try {
    const existing = await Notifications.getAllScheduledNotificationsAsync();
    await Promise.all(
      existing
        .filter((n) => n.identifier.startsWith(PREFIX))
        .map((n) => Notifications.cancelScheduledNotificationAsync(n.identifier).catch(() => {}))
    );
    if (!userId) return;
    const perm = await Notifications.getPermissionsAsync();
    if (!perm.granted) return;
    await ensureChannel();

    const cfg = useReminderStore.getState();
    const open = myOpenTasks(userId);
    const now = Date.now();

    if (cfg.daily && open.length) {
      const overdue = open.filter((t) => t.due_at && new Date(t.due_at).getTime() < now).length;
      const first = open
        .slice()
        .sort((a, b) => (a.due_at ?? '9').localeCompare(b.due_at ?? '9'))
        .slice(0, 3)
        .map((t) => `• ${t.title}`)
        .join('\n');
      await Notifications.scheduleNotificationAsync({
        identifier: `${PREFIX}daily`,
        content: {
          title: `📝 ${open.length} unfinished task${open.length > 1 ? 's' : ''}${overdue ? ` · ${overdue} overdue` : ''}`,
          body: first + (open.length > 3 ? `\n…and ${open.length - 3} more` : ''),
          data: { kind: 'task-reminder' },
        },
        trigger: {
          type: Notifications.SchedulableTriggerInputTypes.DAILY,
          hour: cfg.dailyHour,
          minute: cfg.dailyMinute,
          channelId: CHANNEL,
        },
      });
    }

    if (cfg.hourly) {
      const soon = open
        .filter((t) => t.due_at)
        .map((t) => ({ t, due: new Date(t.due_at!).getTime() }))
        .filter(({ due }) => due > now)
        .sort((a, b) => a.due - b.due);
      let count = 0;
      for (const { t, due } of soon) {
        // every hour during the last 24 h before it's due, then once when it's due
        const firstAt = Math.max(due - 24 * 3600_000, now + 60_000);
        const times: number[] = [];
        for (let at = due - 3600_000; at >= firstAt; at -= 3600_000) times.unshift(at);
        times.push(due);
        for (const at of times) {
          if (count >= MAX_HOURLY) break;
          const left = Math.round((due - at) / 3600_000);
          await Notifications.scheduleNotificationAsync({
            identifier: `${PREFIX}${t.id}:${at}`,
            content: {
              title: left === 0 ? `⏰ Due now: ${t.title}` : `⏳ ${t.title}`,
              body:
                left === 0
                  ? 'This task is due now. Tap to open your tasks.'
                  : `Due in ${left} hour${left > 1 ? 's' : ''}. Tap to mark it done.`,
              data: { kind: 'task-reminder', taskId: t.id },
            },
            trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: new Date(at), channelId: CHANNEL },
          });
          count += 1;
        }
      }
    }
  } catch {
    // reminders are best-effort; never break the app
  }
}

/** Run once in the tabs layout: keeps reminders in step with your tasks. */
export function useTaskReminders() {
  const router = useRouter();
  const userId = useAuthStore((s) => s.user?.id);

  useEffect(() => {
    if (Platform.OS === 'web' || !userId) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const soon = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => rescheduleTaskReminders(userId), 1500);
    };
    soon();
    ensureChannel().catch(() => {});
    const stopMoney = watchMoneyReminders(userId);
    const unsubTasks = useSyncStore.subscribe((s, prev) => {
      if (s.tasks !== prev.tasks || s.outbox !== prev.outbox) soon();
    });
    const unsubCfg = useReminderStore.subscribe(soon);
    const app = AppState.addEventListener('change', (st) => st === 'active' && soon());
    return () => {
      if (timer) clearTimeout(timer);
      unsubTasks();
      unsubCfg();
      stopMoney();
      app.remove();
    };
  }, [userId]);

  useEffect(() => {
    if (Platform.OS === 'web') return;
    const sub = Notifications.addNotificationResponseReceivedListener((r) => {
      const kind = (r.notification.request.content.data as { kind?: string } | undefined)?.kind;
      if (kind === 'task-reminder') router.push('/(tabs)/tasks');
      if (kind === 'money-reminder') router.push('/money');
    });
    return () => sub.remove();
  }, [router]);
}
