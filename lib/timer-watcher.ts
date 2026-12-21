import { useEffect } from 'react';
import { Platform } from 'react-native';
import { useTimerStore } from './timer-store';
import { playChime, showSystemNotification } from './sound-notifications';

/**
 * Mounted once at the app root: finishes the countdown when its end time
 * passes, wherever you are in the app. (On phones a scheduled notification
 * also fires if the app is closed.)
 */
export function useTimerWatcher() {
  const endsAt = useTimerStore((s) => s.endsAt);
  useEffect(() => {
    if (!endsAt) return;
    const fire = () => {
      const s = useTimerStore.getState();
      if (s.endsAt !== endsAt) return;
      s.markFinished();
      // The one routine sound we keep: you asked for an alarm.
      playChime('success');
      setTimeout(() => playChime('success'), 700);
      setTimeout(() => playChime('success'), 1400);
      if (Platform.OS === 'web') {
        showSystemNotification("⏰ Time's up", s.label ? `Timer for "${s.label}" finished.` : 'Your timer finished.', true);
      }
    };
    const wait = endsAt - Date.now();
    if (wait <= 0) {
      fire();
      return;
    }
    const id = setTimeout(fire, wait);
    return () => clearTimeout(id);
  }, [endsAt]);
}
