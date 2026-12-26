import { Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo-modules-core';

export type NativeAlarm = { id: string; at: number; title: string; body: string; tone: string };

type StrictAlarmNative = {
  setAlarms(items: NativeAlarm[]): void;
  ringingId(): string | null;
  stopRinging(): void;
  showOverLockScreen(on: boolean): void;
  canShowFullScreen(): boolean;
  openFullScreenSettings(): void;
};

/**
 * The Android alarm clock built into the app (modules/strict-alarm). Missing
 * on web, iPhone and older builds: every call is then a harmless no-op.
 */
const native = Platform.OS === 'android' ? requireOptionalNativeModule<StrictAlarmNative>('StrictAlarm') : null;

export const nativeAlarmAvailable = !!native;

function safe<T>(fn: () => T, fallback: T): T {
  if (!native) return fallback;
  try {
    return fn();
  } catch {
    return fallback;
  }
}

export const setNativeAlarms = (items: NativeAlarm[]) => safe(() => native!.setAlarms(items), undefined);
export const nativeRingingId = () => safe(() => native!.ringingId(), null);
export const stopNativeRinging = () => safe(() => native!.stopRinging(), undefined);
export const showOverLockScreen = (on: boolean) => safe(() => native!.showOverLockScreen(on), undefined);
export const canShowFullScreen = () => safe(() => native!.canShowFullScreen(), true);
export const openFullScreenSettings = () => safe(() => native!.openFullScreenSettings(), undefined);
