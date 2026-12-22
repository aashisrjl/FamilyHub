import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import * as Device from 'expo-device';
import Constants from 'expo-constants';
import { supabase } from '@/lib/supabase';

/** Configure notification handler behavior */
if (Platform.OS !== 'web') {
  try {
    Notifications.setNotificationHandler({
      handleNotification: async (n) => {
        // Only emergencies make a sound while the app is open; everything else is a quiet banner.
        const kind = (n.request.content.data as { kind?: string } | undefined)?.kind;
        const urgent = kind === 'sos' || kind === 'ring' || kind === 'timer';
        // Chat messages are already shown in the open app (badge + live list).
        // Alarms: the open app shows the ring screen with its own looping sound.
        const inAppOnly = kind === 'message' || kind === 'alarm';
        return {
          shouldShowAlert: !inAppOnly,
          shouldShowBanner: !inAppOnly,
          shouldShowList: true,
          shouldPlaySound: urgent,
          shouldSetBadge: false,
          priority: urgent
            ? Notifications.AndroidNotificationPriority.MAX
            : Notifications.AndroidNotificationPriority.DEFAULT,
        };
      },
    });
  } catch {
    // silent
  }
}

/** Register device for Expo Push Token and update Supabase profiles table */
export async function registerForPushNotificationsAsync(userId?: string): Promise<string | null> {
  let token: string | null = null;

  if (Platform.OS === 'web') {
    // Web push permission fallback check
    if (typeof window !== 'undefined' && 'Notification' in window) {
      try {
        if (Notification.permission !== 'granted' && Notification.permission !== 'denied') {
          await Notification.requestPermission();
        }
      } catch {
        // silent
      }
    }
    return null;
  }

  try {
    if (!Device.isDevice) {
      console.log('Push notifications require physical device');
    }

    const { status: existingStatus } = await Notifications.getPermissionsAsync();
    let finalStatus = existingStatus;
    if (existingStatus !== 'granted') {
      const { status } = await Notifications.requestPermissionsAsync();
      finalStatus = status;
    }

    if (finalStatus !== 'granted') {
      console.log('Failed to get push token for push notification!');
      return null;
    }

    // Get Expo Push Token
    const projectId = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
    const tokenData = await Notifications.getExpoPushTokenAsync(projectId ? { projectId } : undefined);
    token = tokenData.data;

    // Set Android high priority channels
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync('familyhub-alarms', {
        name: 'Family Hub Emergency & Motor Alarms',
        importance: Notifications.AndroidImportance.MAX,
        vibrationPattern: [0, 500, 250, 500, 250, 500],
        lightColor: '#EF4444',
        lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
        sound: 'default',
      });
      await Notifications.setNotificationChannelAsync('familyhub-updates', {
        name: 'Messages & family updates',
        importance: Notifications.AndroidImportance.DEFAULT,
        sound: 'default',
      });
    }

    // Save token to Supabase profiles table if userId is provided
    if (userId && token) {
      await savePushTokenToProfile(userId, token);
    }
  } catch (err) {
    console.error('Error fetching Expo Push Token:', err);
  }

  return token;
}

/** Save push token to user profile in Supabase */
export async function savePushTokenToProfile(userId: string, token: string) {
  try {
    await supabase.from('profiles').update({ push_token: token }).eq('id', userId);
  } catch (err) {
    console.error('Error saving push_token to profile:', err);
  }
}

export type NotifyKind = 'message' | 'task' | 'sos' | 'ring' | 'family';

/**
 * Push-notify members of your family (everyone else, or `targetIds`).
 * Sent by the `notify` server function, which looks up device tokens itself.
 * Best effort: never throws.
 */
export async function notifyFamily(params: {
  title: string;
  body: string;
  kind: NotifyKind;
  targetIds?: string[];
  data?: Record<string, unknown>;
}) {
  try {
    await supabase.functions.invoke('notify', { body: params });
  } catch {
    // best effort
  }
}
