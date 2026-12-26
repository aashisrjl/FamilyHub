import { useEffect, useRef } from 'react';
import { Platform } from 'react-native';
import { useRouter, type Href } from 'expo-router';
import * as Notifications from 'expo-notifications';

/** Which screen a tapped notification opens, by its `kind` (or legacy `type`). */
export function routeFor(data: unknown): Href | null {
  const d = (data ?? {}) as { kind?: string; type?: string };
  switch (d.kind ?? d.type) {
    case 'message':
      return '/(tabs)/messages';
    case 'task':
    case 'task-reminder':
      return '/(tabs)/tasks';
    case 'money-reminder':
      return '/money';
    case 'sos':
    case 'ring':
    case 'family':
    case 'family_join':
      return '/(tabs)/members';
    case 'timer':
      return '/timer';
    default:
      return null; // alarms open the ring screen themselves
  }
}

/**
 * Tapping a notification (app open, in the background, or closed) opens the
 * matching screen. Waits until the app is ready and you're signed in.
 */
export function useNotificationRouting(ready: boolean) {
  const router = useRouter();
  const handled = useRef(new Set<string>());

  useEffect(() => {
    if (!ready || Platform.OS === 'web') return;
    const go = (resp: Notifications.NotificationResponse | null | undefined) => {
      if (!resp || resp.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER) return;
      const id = resp.notification.request.identifier + ':' + resp.notification.date;
      if (handled.current.has(id)) return;
      handled.current.add(id);
      const to = routeFor(resp.notification.request.content.data);
      if (to) setTimeout(() => router.push(to), 60);
    };
    // the tap that opened the app from closed
    Notifications.getLastNotificationResponseAsync().then(go).catch(() => {});
    const sub = Notifications.addNotificationResponseReceivedListener(go);
    return () => sub.remove();
  }, [ready, router]);
}
