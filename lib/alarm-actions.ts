import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import * as TaskManager from 'expo-task-manager';
import { NORMAL_CATEGORY, useAlarmStore, type Ringing } from './alarm-store';

/**
 * Stop / Snooze buttons on normal-alarm notifications. On Android a button
 * press runs this even when the app is closed (no need to open it).
 */
export const STOP_ACTION = 'ALARM_STOP';
export const SNOOZE_ACTION = 'ALARM_SNOOZE';
const TASK = 'familyhub-alarm-actions';

export function ringingFromData(data: unknown): Ringing | null {
  const d = (data ?? {}) as { kind?: string; alarmId?: string; occurrence?: number | string };
  if (d.kind !== 'alarm' || !d.alarmId || d.occurrence == null) return null;
  const occurrence = Number(d.occurrence);
  return Number.isFinite(occurrence) ? { alarmId: String(d.alarmId), occurrence } : null;
}

/** Runs a Stop / Snooze press. Returns true if it was one. */
export async function handleAlarmAction(resp: Notifications.NotificationResponse | null | undefined): Promise<boolean> {
  if (!resp) return false;
  const action = resp.actionIdentifier;
  if (action !== STOP_ACTION && action !== SNOOZE_ACTION) return false;
  const r = ringingFromData(resp.notification?.request?.content?.data);
  if (!r) return false;
  // the app may have been started just for this: load the saved alarms first
  if (!useAlarmStore.persist.hasHydrated()) await useAlarmStore.persist.rehydrate();
  if (action === STOP_ACTION) await useAlarmStore.getState().dismiss(r);
  else await useAlarmStore.getState().snooze(r);
  return true;
}

if (Platform.OS !== 'web') {
  TaskManager.defineTask<Notifications.NotificationTaskPayload>(TASK, async ({ data }) => {
    if (data && 'actionIdentifier' in data) await handleAlarmAction(data as Notifications.NotificationResponse);
  });
  Notifications.registerTaskAsync(TASK).catch(() => {});
  Notifications.setNotificationCategoryAsync(NORMAL_CATEGORY, [
    { identifier: STOP_ACTION, buttonTitle: 'Stop', options: { opensAppToForeground: false } },
    { identifier: SNOOZE_ACTION, buttonTitle: 'Snooze', options: { opensAppToForeground: false } },
  ]).catch(() => {});
}
