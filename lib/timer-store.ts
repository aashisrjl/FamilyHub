import { Platform } from 'react-native';
import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';

export type TimerMode = 'timer' | 'stopwatch';

/**
 * Countdown + stopwatch. Time is kept as timestamps (not ticking counters), so
 * it stays exact across screen changes, reloads and the app being closed.
 */
interface TimerState {
  mode: TimerMode;
  // Countdown
  durationSec: number;
  endsAt: number | null; // running → when it ends
  pausedRemainingMs: number | null; // paused → time left
  finishedAt: number | null; // set once a countdown completes (until dismissed)
  label: string | null;
  taskId: string | null;
  notificationId: string | null;
  // Stopwatch
  swStartedAt: number | null;
  swElapsedMs: number; // accumulated while paused
  laps: number[]; // lap split times (ms since start)

  setMode: (m: TimerMode) => void;
  setDuration: (sec: number) => void;
  setTask: (taskId: string | null, label: string | null) => void;
  start: () => void;
  pause: () => void;
  reset: () => void;
  addTime: (sec: number) => void;
  markFinished: () => void;
  dismissFinished: () => void;

  swStart: () => void;
  swPause: () => void;
  swReset: () => void;
  swLap: () => void;
}

async function scheduleDone(at: number, label: string | null): Promise<string | null> {
  if (Platform.OS === 'web') return null;
  try {
    const seconds = Math.max(1, Math.round((at - Date.now()) / 1000));
    return await Notifications.scheduleNotificationAsync({
      content: {
        title: "⏰ Time's up",
        body: label ? `Timer for "${label}" finished.` : 'Your timer finished.',
        sound: true,
        data: { kind: 'timer' },
      },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL, seconds },
    });
  } catch {
    return null;
  }
}

function cancelScheduled(id: string | null) {
  if (id && Platform.OS !== 'web') Notifications.cancelScheduledNotificationAsync(id).catch(() => {});
}

export const useTimerStore = create<TimerState>()(
  persist(
    (set, get) => ({
      mode: 'timer',
      durationSec: 25 * 60,
      endsAt: null,
      pausedRemainingMs: null,
      finishedAt: null,
      label: null,
      taskId: null,
      notificationId: null,
      swStartedAt: null,
      swElapsedMs: 0,
      laps: [],

      setMode: (mode) => set({ mode }),

      setDuration: (sec) => {
        if (get().endsAt) return; // don't change a running timer
        set({ durationSec: Math.max(60, Math.min(sec, 24 * 3600)), pausedRemainingMs: null, finishedAt: null });
      },

      setTask: (taskId, label) => set({ taskId, label }),

      start: () => {
        const { pausedRemainingMs, durationSec, label, notificationId } = get();
        cancelScheduled(notificationId);
        const endsAt = Date.now() + (pausedRemainingMs ?? durationSec * 1000);
        set({ endsAt, pausedRemainingMs: null, finishedAt: null, notificationId: null });
        scheduleDone(endsAt, label).then((id) => {
          if (get().endsAt === endsAt) set({ notificationId: id });
          else cancelScheduled(id);
        });
      },

      pause: () => {
        const { endsAt, notificationId } = get();
        if (!endsAt) return;
        cancelScheduled(notificationId);
        set({ endsAt: null, pausedRemainingMs: Math.max(0, endsAt - Date.now()), notificationId: null });
      },

      reset: () => {
        cancelScheduled(get().notificationId);
        set({ endsAt: null, pausedRemainingMs: null, finishedAt: null, notificationId: null });
      },

      addTime: (sec) => {
        const { endsAt, pausedRemainingMs, durationSec, label, notificationId } = get();
        if (endsAt) {
          cancelScheduled(notificationId);
          const next = endsAt + sec * 1000;
          set({ endsAt: next, durationSec: durationSec + sec, notificationId: null });
          scheduleDone(next, label).then((id) => {
            if (get().endsAt === next) set({ notificationId: id });
            else cancelScheduled(id);
          });
        } else if (pausedRemainingMs != null) {
          set({ pausedRemainingMs: pausedRemainingMs + sec * 1000, durationSec: durationSec + sec });
        } else {
          get().setDuration(durationSec + sec);
        }
      },

      markFinished: () => set({ endsAt: null, pausedRemainingMs: null, finishedAt: Date.now(), notificationId: null }),
      dismissFinished: () => set({ finishedAt: null }),

      swStart: () => {
        if (get().swStartedAt) return;
        set({ swStartedAt: Date.now() });
      },
      swPause: () => {
        const { swStartedAt, swElapsedMs } = get();
        if (!swStartedAt) return;
        set({ swStartedAt: null, swElapsedMs: swElapsedMs + (Date.now() - swStartedAt) });
      },
      swReset: () => set({ swStartedAt: null, swElapsedMs: 0, laps: [] }),
      swLap: () => {
        const { swStartedAt, swElapsedMs, laps } = get();
        const total = swElapsedMs + (swStartedAt ? Date.now() - swStartedAt : 0);
        if (total > 0) set({ laps: [total, ...laps].slice(0, 50) });
      },
    }),
    {
      name: 'familyhub-timer',
      storage: createJSONStorage(() => AsyncStorage),
    }
  )
);

/** Milliseconds left on the countdown right now. */
export function remainingMs(s: Pick<TimerState, 'endsAt' | 'pausedRemainingMs' | 'durationSec'>, now = Date.now()) {
  if (s.endsAt) return Math.max(0, s.endsAt - now);
  if (s.pausedRemainingMs != null) return s.pausedRemainingMs;
  return s.durationSec * 1000;
}

export function stopwatchMs(s: Pick<TimerState, 'swStartedAt' | 'swElapsedMs'>, now = Date.now()) {
  return s.swElapsedMs + (s.swStartedAt ? now - s.swStartedAt : 0);
}

export function formatClock(ms: number, withTenths = false) {
  const total = withTenths ? Math.floor(ms / 100) : Math.ceil(ms / 1000);
  const tenths = withTenths ? total % 10 : 0;
  const secs = withTenths ? Math.floor(total / 10) : total;
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const s = secs % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(s).padStart(2, '0');
  const base = h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
  return withTenths ? `${base}.${tenths}` : base;
}
