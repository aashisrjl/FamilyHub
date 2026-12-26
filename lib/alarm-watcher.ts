import { useEffect, useState } from 'react';
import { AppState, Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import { useRouter, useSegments } from 'expo-router';
import { dueNow, useAlarmStore, type Ringing } from './alarm-store';
import { handleAlarmAction } from './alarm-actions';
import { useAuthStore } from './auth-store';
import { supabase } from './supabase';

function fromNotification(n: Notifications.Notification | undefined | null): Ringing | null {
  const d = n?.request.content.data as { kind?: string; alarmId?: string; occurrence?: number } | undefined;
  if (d?.kind !== 'alarm' || !d.alarmId || typeof d.occurrence !== 'number') return null;
  return { alarmId: d.alarmId, occurrence: d.occurrence };
}

/**
 * Mounted once at the app root. Rings an alarm whose time has come (works
 * offline), opens the ring screen from an alarm notification, and keeps the
 * ring screen up until the keyword is typed.
 */
export function useAlarmWatcher(navReady: boolean) {
  const router = useRouter();
  const segments = useSegments();
  const ringing = useAlarmStore((s) => s.ringing);
  const [hydrated, setHydrated] = useState(() => useAlarmStore.persist.hasHydrated());

  useEffect(() => {
    if (hydrated) return;
    return useAlarmStore.persist.onFinishHydration(() => setHydrated(true));
  }, [hydrated]);

  // Check for a due alarm now, every few seconds, and whenever the app comes back.
  useEffect(() => {
    if (!hydrated) return;
    const check = () => {
      const due = dueNow();
      if (due) useAlarmStore.getState().startRinging(due);
    };
    useAlarmStore.getState().resync();
    check();
    const id = setInterval(check, 3000);
    const sub = AppState.addEventListener('change', (st) => {
      if (st === 'active') {
        check();
        useAlarmStore.getState().resync();
      }
    });
    return () => {
      clearInterval(id);
      sub.remove();
    };
  }, [hydrated]);

  // Family alarms: download (offline copy kept) and follow live changes.
  const familyId = useAuthStore((s) => s.profile?.family_id ?? null);
  // Only once the profile has loaded (offline it may not): otherwise "no family"
  // would wipe the phone's offline copy of the family alarms.
  const profileLoaded = useAuthStore((s) => !!s.session && !!s.profile);
  useEffect(() => {
    if (!hydrated) return;
    if (!profileLoaded) return; // offline / signed out: keep ringing the saved copy
    const sync = () => useAlarmStore.getState().syncFamily(familyId);
    sync();
    if (!familyId) return;
    const channel = supabase
      .channel(`family-alarms-${familyId}-${Math.random().toString(36).slice(2, 7)}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'family_alarms', filter: `family_id=eq.${familyId}` }, sync)
      .subscribe();
    const sub = AppState.addEventListener('change', (st) => st === 'active' && sync());
    return () => {
      sub.remove();
      supabase.removeChannel(channel);
    };
  }, [hydrated, familyId, profileLoaded]);

  // Alarm notifications: arriving while open, or tapped from the tray / lock screen.
  useEffect(() => {
    if (!hydrated || Platform.OS === 'web') return;
    const ring = (r: Ringing | null) => r && useAlarmStore.getState().startRinging(r);
    const a = Notifications.addNotificationReceivedListener((n) => ring(fromNotification(n)));
    // Stop / Snooze buttons (normal alarms) stop it; a plain tap opens the ring screen.
    const onResponse = async (resp: Notifications.NotificationResponse | null) => {
      if (!resp) return;
      if (await handleAlarmAction(resp)) return;
      ring(fromNotification(resp.notification));
    };
    const b = Notifications.addNotificationResponseReceivedListener(onResponse);
    Notifications.getLastNotificationResponseAsync().then(onResponse).catch(() => {});
    return () => {
      a.remove();
      b.remove();
    };
  }, [hydrated]);

  // While ringing, the ring screen is the only screen.
  const onRingScreen = segments[0] === 'alarm-ring';
  useEffect(() => {
    if (!navReady || !ringing || onRingScreen) return;
    const id = setTimeout(() => router.push('/alarm-ring'), 50);
    return () => clearTimeout(id);
  }, [navReady, ringing, onRingScreen, router]);
}
