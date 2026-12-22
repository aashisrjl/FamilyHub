import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import { supabase } from './supabase';
import { TONES, builtInTone, channelForTone, type ToneId } from './alarm-tones';
import { comparePhotos, type MatchResult, type PhotoSignature } from './photo-signature';

/**
 * Strict alarm clock. Everything lives on the phone (no internet needed):
 * alarms are saved in local storage and rung by notifications scheduled
 * with the system alarm manager. An alarm only stops when its 10-character
 * keyword is typed in the app; until then it keeps re-ringing for 30 minutes
 * even if the app is closed or the notification is swiped away.
 */

export const KEYWORD_LENGTH = 10;
/** Minutes after the alarm time at which it rings again unless stopped. */
const NUDGE_MINUTES = [0, 1, 2, 3, 4, 5, 6, 8, 10, 12, 15, 20, 25, 30];
/** How many upcoming rings per alarm are scheduled ahead (Android caps alarms at ~500). */
const OCCURRENCES_AHEAD = 4;
/** An alarm counts as "going off" for this long after its time. */
export const RING_WINDOW_MS = 31 * 60 * 1000;

export type AlarmScope = 'personal' | 'family';

export interface Alarm {
  id: string;
  /** personal: only this phone. family: shared, rings on every member's phone. */
  scope?: AlarmScope;
  createdBy?: string | null;
  hour: number; // 0-23
  minute: number; // 0-59
  /** Weekdays it repeats on (0 = Sunday). Empty = rings once. */
  days: number[];
  label: string;
  keyword: string;
  enabled: boolean;
  /** For one-time alarms: the moment it rings. */
  onceAt: number | null;
  /** Ring tone; 'custom' = a file chosen by the user (personal alarms only). */
  tone?: ToneId;
  customToneUri?: string | null;
  customToneName?: string | null;
  /** How it is stopped: type the keyword, or photograph the reference spot (personal only). */
  mission?: 'keyword' | 'photo';
  photoRef?: PhotoSignature | null;
  photoPreview?: string | null;
}

export interface Ringing {
  alarmId: string;
  occurrence: number;
}

interface AlarmState {
  alarms: Alarm[];
  ringing: Ringing | null;
  /** occurrence keys already stopped (`id@ms`) */
  stopped: Record<string, number>;
  save: (
    alarm: Omit<Alarm, 'id' | 'onceAt' | 'enabled' | 'createdBy'> & { id?: string },
    ctx?: { familyId: string | null; userId: string | null }
  ) => Promise<void>;
  /** Download the family's shared alarms (keeps the offline copy if this fails). */
  syncFamily: (familyId: string | null) => Promise<void>;
  toggle: (id: string, enabled: boolean) => Promise<void>;
  remove: (id: string) => Promise<void>;
  startRinging: (r: Ringing) => void;
  /** Returns false when the keyword is wrong. */
  stop: (typed: string) => Promise<boolean>;
  /** Photo mission: stops the alarm if the photo matches the reference spot. */
  stopWithPhoto: (shot: PhotoSignature) => Promise<MatchResult>;
  finishRinging: () => Promise<void>;
  resync: () => Promise<void>;
}

const keyOf = (id: string, occ: number) => `${id}@${occ}`;

function newId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

const SAFE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
export function randomKeyword() {
  let s = '';
  for (let i = 0; i < KEYWORD_LENGTH; i++) s += SAFE_CHARS[Math.floor(Math.random() * SAFE_CHARS.length)];
  return s;
}

export function validKeyword(k: string) {
  return k.length === KEYWORD_LENGTH && !/\s/.test(k);
}

/** Next moment (after `from`) that hour:minute happens. */
function nextAt(hour: number, minute: number, from = Date.now()) {
  const d = new Date(from);
  d.setSeconds(0, 0);
  d.setHours(hour, minute);
  if (d.getTime() <= from) d.setDate(d.getDate() + 1);
  return d.getTime();
}

/** Ring times of an alarm between two moments, in order. */
export function occurrencesBetween(a: Alarm, fromMs: number, toMs: number): number[] {
  if (!a.days.length) return a.onceAt != null && a.onceAt >= fromMs && a.onceAt <= toMs ? [a.onceAt] : [];
  const out: number[] = [];
  const d = new Date(fromMs);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - 1);
  for (let i = 0; i < 40; i++) {
    const t = new Date(d);
    t.setHours(a.hour, a.minute, 0, 0);
    if (t.getTime() > toMs) break;
    if (t.getTime() >= fromMs && a.days.includes(t.getDay())) out.push(t.getTime());
    d.setDate(d.getDate() + 1);
  }
  return out;
}

/** The next time this alarm will ring, or null. */
export function nextRing(a: Alarm, from = Date.now()): number | null {
  if (!a.enabled) return null;
  return occurrencesBetween(a, from, from + 8 * 24 * 3600 * 1000)[0] ?? null;
}

let channelsReady = false;
async function ensureChannels() {
  if (Platform.OS !== 'android' || channelsReady) return;
  for (const t of TONES) {
    await Notifications.setNotificationChannelAsync(channelForTone(t.id), {
      name: `Alarm clock · ${t.name}`,
      description: 'Alarms you set in FamilyHub. They ring until you type the keyword.',
      importance: Notifications.AndroidImportance.MAX,
      sound: t.file,
      audioAttributes: {
        usage: Notifications.AndroidAudioUsage.ALARM,
        contentType: Notifications.AndroidAudioContentType.SONIFICATION,
      },
      vibrationPattern: [0, 1000, 500, 1000, 500, 1000],
      enableVibrate: true,
      bypassDnd: true,
      lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
    });
  }
  channelsReady = true;
}

export async function ensureAlarmPermission(): Promise<boolean> {
  if (Platform.OS === 'web') {
    if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'default') {
      try {
        await Notification.requestPermission();
      } catch {
        // ignore
      }
    }
    return true;
  }
  const cur = await Notifications.getPermissionsAsync();
  if (cur.granted) return true;
  const req = await Notifications.requestPermissionsAsync();
  return req.granted;
}

async function cancelAlarmNotifications(filter?: (id: string) => boolean) {
  if (Platform.OS === 'web') return;
  const scheduled = await Notifications.getAllScheduledNotificationsAsync();
  await Promise.all(
    scheduled
      .filter((n) => n.identifier.startsWith('alarm:') && (!filter || filter(n.identifier)))
      .map((n) => Notifications.cancelScheduledNotificationAsync(n.identifier).catch(() => {}))
  );
}

async function dismissShownAlarmNotifications() {
  if (Platform.OS === 'web') return;
  try {
    const shown = await Notifications.getPresentedNotificationsAsync();
    await Promise.all(
      shown
        .filter((n) => (n.request.content.data as { kind?: string } | undefined)?.kind === 'alarm')
        .map((n) => Notifications.dismissNotificationAsync(n.request.identifier))
    );
  } catch {
    // ignore
  }
}

export const scopeOf = (a: Alarm): AlarmScope => a.scope ?? 'personal';

type FamilyAlarmRow = {
  id: string;
  created_by: string | null;
  hour: number;
  minute: number;
  days: number[];
  label: string;
  keyword: string;
  enabled: boolean;
  once_at: string | null;
  tone: string | null;
};

function fromRow(r: FamilyAlarmRow): Alarm {
  return {
    id: r.id,
    scope: 'family',
    createdBy: r.created_by,
    hour: r.hour,
    minute: r.minute,
    days: [...(r.days ?? [])].sort(),
    label: r.label ?? '',
    keyword: r.keyword,
    enabled: r.enabled,
    onceAt: r.once_at ? new Date(r.once_at).getTime() : null,
    tone: builtInTone(r.tone as ToneId).id,
  };
}

function describe(a: Alarm) {
  return a.label.trim() || 'Alarm';
}

export const useAlarmStore = create<AlarmState>()(
  persist(
    (set, get) => ({
      alarms: [],
      ringing: null,
      stopped: {},

      save: async (input, ctx) => {
        const scope: AlarmScope = input.scope ?? 'personal';
        const days = [...input.days].sort();
        const onceAt = days.length ? null : nextAt(input.hour, input.minute);

        if (scope === 'family') {
          if (!ctx?.familyId || !ctx.userId) throw new Error('Join a family to set family alarms.');
          const row = {
            family_id: ctx.familyId,
            hour: input.hour,
            minute: input.minute,
            days,
            label: input.label.trim(),
            keyword: input.keyword,
            enabled: true,
            once_at: onceAt ? new Date(onceAt).toISOString() : null,
            tone: builtInTone(input.tone).id,
            updated_at: new Date().toISOString(),
          };
          const existing = input.id ? get().alarms.find((a) => a.id === input.id) : null;
          if (existing && scopeOf(existing) === 'personal') {
            // moved from personal to family: drop the personal copy
            set((s) => ({ alarms: s.alarms.filter((a) => a.id !== existing.id) }));
          }
          const q =
            existing && scopeOf(existing) === 'family'
              ? supabase.from('family_alarms').update(row).eq('id', existing.id).select().single()
              : supabase.from('family_alarms').insert({ ...row, created_by: ctx.userId }).select().single();
          const { data, error } = await q;
          if (error || !data) throw new Error(error?.message ?? 'Could not save the family alarm. Check your internet.');
          const saved = fromRow(data as FamilyAlarmRow);
          set((s) => ({ alarms: [...s.alarms.filter((a) => a.id !== saved.id), saved] }));
          await ensureAlarmPermission();
          await get().resync();
          return;
        }

        const existing = input.id ? get().alarms.find((a) => a.id === input.id) : null;
        if (existing && scopeOf(existing) === 'family') {
          // moved from family to personal: remove it for everyone
          const { error } = await supabase.from('family_alarms').delete().eq('id', existing.id);
          if (error) throw new Error(error.message);
        }
        const id = existing && scopeOf(existing) === 'personal' ? existing.id : newId();
        const alarm: Alarm = {
          id,
          scope: 'personal',
          hour: input.hour,
          minute: input.minute,
          days,
          label: input.label.trim(),
          keyword: input.keyword,
          enabled: true,
          onceAt,
          tone: input.tone ?? 'classic',
          customToneUri: input.tone === 'custom' ? input.customToneUri ?? null : null,
          customToneName: input.tone === 'custom' ? input.customToneName ?? null : null,
          mission: input.mission === 'photo' && input.photoRef ? 'photo' : 'keyword',
          photoRef: input.mission === 'photo' ? input.photoRef ?? null : null,
          photoPreview: input.mission === 'photo' ? input.photoPreview ?? null : null,
        };
        set((s) => ({ alarms: [...s.alarms.filter((x) => x.id !== id && x.id !== existing?.id), alarm] }));
        await ensureAlarmPermission();
        await get().resync();
      },

      syncFamily: async (familyId) => {
        if (!familyId) {
          if (get().alarms.some((a) => scopeOf(a) === 'family')) {
            set((s) => ({ alarms: s.alarms.filter((a) => scopeOf(a) !== 'family') }));
            await get().resync();
          }
          return;
        }
        const { data, error } = await supabase.from('family_alarms').select('*').eq('family_id', familyId);
        if (error || !data) return; // offline: keep the saved copy
        const family = (data as FamilyAlarmRow[]).map(fromRow);
        const before = JSON.stringify(get().alarms.filter((a) => scopeOf(a) === 'family').sort((a, b) => a.id.localeCompare(b.id)));
        const after = JSON.stringify([...family].sort((a, b) => a.id.localeCompare(b.id)));
        if (before === after) return;
        set((s) => ({ alarms: [...s.alarms.filter((a) => scopeOf(a) !== 'family'), ...family] }));
        await get().resync();
      },

      toggle: async (id, enabled) => {
        const a = get().alarms.find((x) => x.id === id);
        if (!a) return;
        const onceAt = !a.days.length && enabled ? nextAt(a.hour, a.minute) : a.onceAt;
        if (scopeOf(a) === 'family') {
          const { error } = await supabase
            .from('family_alarms')
            .update({ enabled, once_at: onceAt ? new Date(onceAt).toISOString() : null, updated_at: new Date().toISOString() })
            .eq('id', id);
          if (error) throw new Error('Could not change the family alarm. Check your internet.');
        }
        set((s) => ({ alarms: s.alarms.map((x) => (x.id === id ? { ...x, enabled, onceAt } : x)) }));
        if (enabled) await ensureAlarmPermission();
        await get().resync();
      },

      remove: async (id) => {
        const r = get().ringing;
        if (r?.alarmId === id) return; // can't delete your way out of a ringing alarm
        const a = get().alarms.find((x) => x.id === id);
        if (a && scopeOf(a) === 'family') {
          const { error } = await supabase.from('family_alarms').delete().eq('id', id);
          if (error) throw new Error('Could not delete the family alarm. Check your internet.');
        }
        set((s) => ({ alarms: s.alarms.filter((x) => x.id !== id) }));
        await get().resync();
      },

      startRinging: (r) => {
        const cur = get().ringing;
        if (cur && cur.alarmId === r.alarmId && cur.occurrence === r.occurrence) return;
        if (get().stopped[keyOf(r.alarmId, r.occurrence)]) return;
        if (!get().alarms.some((a) => a.id === r.alarmId)) return;
        set({ ringing: r });
      },

      stop: async (typed) => {
        const r = get().ringing;
        if (!r) return true;
        const alarm = get().alarms.find((a) => a.id === r.alarmId);
        if (alarm && typed !== alarm.keyword) return false;
        await get().finishRinging();
        return true;
      },

      stopWithPhoto: async (shot) => {
        const r = get().ringing;
        const alarm = r ? get().alarms.find((a) => a.id === r.alarmId) : null;
        if (!r || !alarm?.photoRef) return { score: 0, match: false };
        const result = comparePhotos(alarm.photoRef, shot);
        if (result.match) await get().finishRinging();
        return result;
      },

      finishRinging: async () => {
        const r = get().ringing;
        if (!r) return;
        const cutoff = Date.now() - 3 * 24 * 3600 * 1000;
        const stopped = Object.fromEntries(Object.entries(get().stopped).filter(([, at]) => at > cutoff));
        stopped[keyOf(r.alarmId, r.occurrence)] = Date.now();
        set((s) => ({
          ringing: null,
          stopped,
          // a one-time alarm is done once stopped
          alarms: s.alarms.map((a) =>
            a.id === r.alarmId && !a.days.length && scopeOf(a) === 'personal' ? { ...a, enabled: false } : a
          ),
        }));
        await cancelAlarmNotifications((nid) => nid.startsWith(`alarm:${r.alarmId}:${r.occurrence}:`));
        await dismissShownAlarmNotifications();
        await get().resync();
      },

      /** Re-schedules every enabled alarm's upcoming rings (call on app open). */
      resync: async () => {
        if (Platform.OS === 'web') return;
        try {
          await ensureChannels();
          await cancelAlarmNotifications();
          const now = Date.now();
          const { alarms, stopped } = get();
          for (const a of alarms) {
            if (!a.enabled) continue;
            const occs = occurrencesBetween(a, now - RING_WINDOW_MS, now + 29 * 24 * 3600 * 1000)
              .filter((o) => !stopped[keyOf(a.id, o)])
              .slice(0, OCCURRENCES_AHEAD);
            for (const occ of occs) {
              for (const m of NUDGE_MINUTES) {
                const at = occ + m * 60 * 1000;
                if (at <= now + 1000) continue;
                await Notifications.scheduleNotificationAsync({
                  identifier: `alarm:${a.id}:${occ}:${m}`,
                  content: {
                    title: `⏰ ${describe(a)}${scopeOf(a) === 'family' ? ' · Family' : ''}`,
                    body:
                      a.mission === 'photo'
                        ? m === 0
                          ? 'Open FamilyHub and photograph your spot to stop it.'
                          : `Still ringing (${m} min). Photograph your spot to stop it.`
                        : m === 0
                        ? 'Open FamilyHub and type your keyword to stop it.'
                        : `Still ringing (${m} min). Type your keyword to stop it.`,
                    // a custom file can't ring from a closed app: use Classic there
                    sound: builtInTone(a.tone).file,
                    priority: Notifications.AndroidNotificationPriority.MAX,
                    sticky: true,
                    autoDismiss: false,
                    data: { kind: 'alarm', alarmId: a.id, occurrence: occ },
                  },
                  trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: new Date(at), channelId: channelForTone(a.tone) },
                });
              }
            }
          }
        } catch {
          // keep the in-app alarm working even if scheduling fails
        }
      },
    }),
    {
      name: 'familyhub-alarms',
      storage: createJSONStorage(() => AsyncStorage),
      partialize: (s) => ({ alarms: s.alarms, ringing: s.ringing, stopped: s.stopped }),
    }
  )
);

/** The occurrence that should be ringing right now, if any. */
export function dueNow(now = Date.now()): Ringing | null {
  const { alarms, stopped } = useAlarmStore.getState();
  for (const a of alarms) {
    if (!a.enabled) continue;
    const occ = occurrencesBetween(a, now - RING_WINDOW_MS, now).pop();
    if (occ != null && !stopped[keyOf(a.id, occ)]) return { alarmId: a.id, occurrence: occ };
  }
  return null;
}

export function formatAlarmTime(hour: number, minute: number) {
  const h = hour % 12 || 12;
  return { time: `${h}:${String(minute).padStart(2, '0')}`, ampm: hour < 12 ? 'AM' : 'PM' };
}

export const DAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export function describeDays(days: number[]) {
  if (!days.length) return 'Once';
  if (days.length === 7) return 'Every day';
  const s = [...days].sort().join(',');
  if (s === '1,2,3,4,5') return 'Weekdays';
  if (s === '0,6') return 'Weekends';
  return [...days].sort().map((d) => DAY_SHORT[d]).join(' ');
}
