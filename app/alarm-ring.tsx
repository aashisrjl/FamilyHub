import { KeyboardAvoider } from '@/components/Keyboard';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  AppState,
  BackHandler,
  Easing,
  Platform,
  StyleSheet,
  Text,
  TextInput,
  View,
  Vibration,
} from 'react-native';
import { useRouter } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import { Audio } from 'expo-av';
import * as Haptics from 'expo-haptics';
import { AlarmClock, Camera, Lock } from 'lucide-react-native';
import { ActivityIndicator, Image, TouchableOpacity } from 'react-native';
import { photoSignature, takeMissionPhoto } from '@/lib/photo-match';
import { typography } from '@/lib/theme';
import { dismissShownAlarmNotifications, formatAlarmTime, KEYWORD_LENGTH, useAlarmStore } from '@/lib/alarm-store';
import { nativeAlarmAvailable, nativeRingingId, showOverLockScreen } from '@/modules/strict-alarm';
import { playChime } from '@/lib/sound-notifications';
import { TONES, toneSource } from '@/lib/alarm-tones';

const FALLBACK = TONES[0].asset;

const INK = '#FFF4F0';
const MUTED = 'rgba(255,244,240,0.6)';

/** Loud looping alarm until stopped. */
function useAlarmSound(active: boolean, source: any) {
  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    let sound: Audio.Sound | null = null;
    let webAudio: HTMLAudioElement | null = null;
    let fallback: ReturnType<typeof setInterval> | null = null;

    (async () => {
      // The built-in Android alarm may already be sounding (it keeps going
      // when the app is closed): don't play a second tone on top of it.
      if (nativeAlarmAvailable) {
        await new Promise((r) => setTimeout(r, 1500));
        if (cancelled || nativeRingingId()) return;
      }
      if (Platform.OS === 'web') {
        try {
          const pick = (x: any) => (typeof x === 'string' ? x : x?.uri ?? x?.default);
          try {
            webAudio = new window.Audio(pick(source));
            webAudio.loop = true;
            await webAudio.play();
          } catch (e) {
            if ((e as Error)?.name === 'NotAllowedError') throw e;
            webAudio = new window.Audio(pick(FALLBACK));
            webAudio.loop = true;
            await webAudio.play();
          }
        } catch {
          // browser blocked autoplay: beep with Web Audio instead
          fallback = setInterval(() => playChime('error'), 1200);
        }
        return;
      }
      try {
        await Audio.setAudioModeAsync({
          playsInSilentModeIOS: true,
          staysActiveInBackground: true,
          shouldDuckAndroid: false,
          playThroughEarpieceAndroid: false,
        });
        const res = await Audio.Sound.createAsync(source, { isLooping: true, shouldPlay: true, volume: 1 }).catch(() =>
          // custom file missing: ring the built-in tone instead
          Audio.Sound.createAsync(FALLBACK, { isLooping: true, shouldPlay: true, volume: 1 })
        );
        if (cancelled) await res.sound.unloadAsync();
        else sound = res.sound;
      } catch {
        fallback = setInterval(() => playChime('error'), 1200);
      }
      Vibration.vibrate([0, 900, 500], true);
    })();

    return () => {
      cancelled = true;
      Vibration.cancel();
      if (fallback) clearInterval(fallback);
      if (webAudio) {
        webAudio.pause();
        webAudio.src = '';
      }
      sound?.stopAsync().catch(() => {});
      sound?.unloadAsync().catch(() => {});
    };
  }, [active, source]);
}

export default function AlarmRing() {
  const router = useRouter();
  const ringing = useAlarmStore((s) => s.ringing);
  const alarm = useAlarmStore((s) => s.alarms.find((a) => a.id === s.ringing?.alarmId));
  const stop = useAlarmStore((s) => s.stop);
  const [typed, setTyped] = useState('');
  const [wrong, setWrong] = useState(false);
  const shake = useRef(new Animated.Value(0)).current;
  const pulse = useRef(new Animated.Value(0)).current;
  const inputRef = useRef<TextInput>(null);
  const [now, setNow] = useState(Date.now());

  const source = useMemo(() => toneSource(alarm?.tone, alarm?.customToneUri), [alarm?.tone, alarm?.customToneUri]);
  useAlarmSound(!!ringing, source);

  // show the ring screen over the lock screen while it rings
  useEffect(() => {
    if (!ringing) return;
    showOverLockScreen(true);
    return () => showOverLockScreen(false);
  }, [ringing]);

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  // No way out with the back button.
  // The app plays its own looping tone here, so clear the alarm notifications
  // already showing (their minute-long sound would play over it).
  useEffect(() => {
    if (!ringing) return;
    dismissShownAlarmNotifications();
    const sub = AppState.addEventListener('change', (st) => st === 'active' && dismissShownAlarmNotifications());
    return () => sub.remove();
  }, [ringing?.alarmId, ringing?.occurrence]);

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => !!useAlarmStore.getState().ringing);
    return () => sub.remove();
  }, []);

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 1, duration: 700, easing: Easing.out(Easing.quad), useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 0, duration: 700, easing: Easing.in(Easing.quad), useNativeDriver: true }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [pulse]);

  // Nothing ringing (stopped, or opened by mistake): leave.
  useEffect(() => {
    if (ringing) return;
    if (router.canGoBack()) router.back();
    else router.replace('/(tabs)');
  }, [ringing, router]);

  const keyword = alarm?.keyword ?? '';
  const normalMode = alarm?.mission === 'normal';
  const photoMode = !normalMode && alarm?.mission === 'photo' && !!alarm.photoRef;
  const [fails, setFails] = useState(0);
  const [checking, setChecking] = useState(false);
  const [lastScore, setLastScore] = useState<number | null>(null);
  const [photoMsg, setPhotoMsg] = useState<string | null>(null);
  const showKeyword = !normalMode && (!photoMode || fails >= 3);

  const snap = async () => {
    setPhotoMsg(null);
    try {
      const uri = await takeMissionPhoto();
      if (!uri) return;
      setChecking(true);
      const result = await useAlarmStore.getState().stopWithPhoto(await photoSignature(uri));
      if (result.match) return;
      setFails((f) => f + 1);
      setLastScore(result.score);
      setPhotoMsg(
        result.reason === 'blank'
          ? 'Too dark or blank. Turn on the light and photograph the spot.'
          : 'Not the same spot yet. Stand where you took the reference and match the angle.'
      );
      if (Platform.OS !== 'web') Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
    } catch (e) {
      setPhotoMsg((e as Error)?.message ?? 'Could not check the photo.');
    } finally {
      setChecking(false);
    }
  };

  const onType = async (v: string) => {
    if (!keyword) return;
    // Strict: one wrong character clears everything typed so far.
    if (!keyword.startsWith(v)) {
      setTyped('');
      setWrong(true);
      if (Platform.OS !== 'web') Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      Animated.sequence(
        [12, -12, 8, -8, 0].map((x) => Animated.timing(shake, { toValue: x, duration: 55, useNativeDriver: true }))
      ).start();
      return;
    }
    setWrong(false);
    setTyped(v);
    if (v === keyword) {
      const ok = await stop(v);
      if (!ok) setTyped('');
    }
  };

  const at = ringing ? new Date(ringing.occurrence) : new Date();
  const { time, ampm } = formatAlarmTime(at.getHours(), at.getMinutes());
  const ringingFor = ringing ? Math.max(0, Math.floor((now - ringing.occurrence) / 60000)) : 0;
  const scale = pulse.interpolate({ inputRange: [0, 1], outputRange: [1, 1.18] });
  const glow = pulse.interpolate({ inputRange: [0, 1], outputRange: [0.25, 0.6] });

  return (
    <LinearGradient colors={['#2A0A12', '#4A0F1E', '#7A1E2C']} start={{ x: 0, y: 0 }} end={{ x: 0.6, y: 1 }} style={styles.fill}>
      <KeyboardAvoider style={styles.fill}>
        <View style={styles.top}>
          <View style={styles.iconWrap}>
            <Animated.View style={[styles.glow, { opacity: glow, transform: [{ scale }] }]} />
            <Animated.View style={{ transform: [{ scale }] }}>
              <AlarmClock size={54} color={INK} strokeWidth={2.2} />
            </Animated.View>
          </View>
          <Text style={styles.time}>
            {time}
            <Text style={styles.ampm}> {ampm}</Text>
          </Text>
          <Text style={styles.label}>{alarm?.label || 'Alarm'}</Text>
          {ringingFor > 0 && <Text style={styles.since}>Ringing for {ringingFor} min</Text>}
        </View>

        {normalMode && (
          <View style={[styles.card, { gap: 12 }]}>
            <TouchableOpacity onPress={() => useAlarmStore.getState().dismiss()} activeOpacity={0.85}>
              <LinearGradient colors={['#FFC857', '#FF8A4C']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.snapBtn}>
                <Text style={[styles.snapText, { fontSize: 20 }]}>Stop</Text>
              </LinearGradient>
            </TouchableOpacity>
            <TouchableOpacity onPress={() => useAlarmStore.getState().snooze()} activeOpacity={0.85} style={styles.snoozeBtn}>
              <Text style={styles.snoozeText}>Snooze {alarm?.snoozeMinutes ?? 10} min</Text>
            </TouchableOpacity>
          </View>
        )}

        {photoMode && (
          <View style={styles.card}>
            <View style={styles.cardHead}>
              <Camera size={15} color={MUTED} />
              <Text style={styles.cardTitle}>Photograph this spot to stop</Text>
            </View>
            <View style={styles.missionRow}>
              {!!alarm?.photoPreview && <Image source={{ uri: alarm.photoPreview }} style={styles.refImg} />}
              <View style={{ flex: 1, gap: 6 }}>
                <Text style={styles.missionText}>Go to the place in this photo and take the same picture.</Text>
                {lastScore != null && (
                  <View style={styles.meter}>
                    <View style={[styles.meterFill, { width: `${Math.round(Math.min(1, lastScore) * 100)}%` }]} />
                  </View>
                )}
                {lastScore != null && <Text style={styles.hint}>Match {Math.round(Math.min(1, lastScore) * 100)}% (needs 50%) · try {fails}/3</Text>}
              </View>
            </View>
            <TouchableOpacity onPress={snap} disabled={checking} activeOpacity={0.85}>
              <LinearGradient colors={['#FFC857', '#FF8A4C']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.snapBtn}>
                {checking ? <ActivityIndicator color="#1A0E06" /> : <Camera size={20} color="#1A0E06" />}
                <Text style={styles.snapText}>{checking ? 'Checking…' : 'Take photo'}</Text>
              </LinearGradient>
            </TouchableOpacity>
            {!!photoMsg && <Text style={[styles.hint, { color: '#FFB4A8' }]}>{photoMsg}</Text>}
            {fails >= 3 && <Text style={styles.hint}>Photo not matching? Your backup keyword is unlocked below.</Text>}
          </View>
        )}

        {showKeyword && (
        <View style={styles.card}>
          <View style={styles.cardHead}>
            <Lock size={15} color={MUTED} />
            <Text style={styles.cardTitle}>Type the keyword to stop</Text>
          </View>

          <Animated.View style={[styles.keyRow, { transform: [{ translateX: shake }] }]}>
            {Array.from({ length: KEYWORD_LENGTH }).map((_, i) => {
              const done = i < typed.length;
              const next = i === typed.length;
              return (
                <View key={i} style={[styles.cell, done && styles.cellDone, next && styles.cellNext]}>
                  <Text style={[styles.cellChar, done && styles.cellCharDone]}>{keyword[i] ?? ''}</Text>
                </View>
              );
            })}
          </Animated.View>

          <TextInput
            ref={inputRef}
            value={typed}
            onChangeText={onType}
            autoFocus={!photoMode}
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="off"
            spellCheck={false}
            contextMenuHidden
            keyboardType={Platform.OS === 'android' ? 'visible-password' : 'default'}
            maxLength={KEYWORD_LENGTH}
            placeholder="Start typing…"
            placeholderTextColor="rgba(255,244,240,0.35)"
            style={[styles.input, wrong && styles.inputWrong]}
            onBlur={() => !photoMode && setTimeout(() => inputRef.current?.focus(), 150)}
          />
          <Text style={[styles.hint, wrong && { color: '#FFB4A8' }]}>
            {wrong
              ? 'Wrong character: start again from the first letter.'
              : `${typed.length}/${KEYWORD_LENGTH} · exact letters, capitals count, no pasting`}
          </Text>
        </View>
        )}
      </KeyboardAvoider>
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  snoozeBtn: { borderRadius: 16, paddingVertical: 16, alignItems: 'center', borderWidth: 1.5, borderColor: 'rgba(255,244,240,0.35)' },
  snoozeText: { color: INK, fontSize: 17, fontFamily: typography.fontFamilyBold },
  fill: { flex: 1 },
  top: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingTop: 40, gap: 6 },
  iconWrap: { width: 120, height: 120, alignItems: 'center', justifyContent: 'center', marginBottom: 10 },
  glow: { position: 'absolute', width: 120, height: 120, borderRadius: 60, backgroundColor: '#FF5A5F' },
  time: { fontSize: 72, color: INK, fontFamily: typography.fontFamilyBold, letterSpacing: -2 },
  ampm: { fontSize: 26, color: MUTED, fontFamily: typography.fontFamilyMedium, letterSpacing: 0 },
  label: { fontSize: 20, color: INK, fontFamily: typography.fontFamilyMedium },
  since: { fontSize: 13, color: MUTED, fontFamily: typography.fontFamilyRegular, marginTop: 2 },
  card: {
    margin: 16,
    marginBottom: 28,
    padding: 18,
    borderRadius: 24,
    backgroundColor: 'rgba(0,0,0,0.28)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.08)',
    gap: 14,
  },
  cardHead: { flexDirection: 'row', alignItems: 'center', gap: 6, justifyContent: 'center' },
  cardTitle: { color: MUTED, fontSize: 13, fontFamily: typography.fontFamilyMedium, letterSpacing: 0.4 },
  keyRow: { flexDirection: 'row', justifyContent: 'center', gap: 5 },
  cell: {
    flex: 1,
    maxWidth: 34,
    aspectRatio: 0.78,
    borderRadius: 9,
    backgroundColor: 'rgba(255,255,255,0.07)',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
    borderColor: 'transparent',
  },
  cellNext: { borderColor: '#FFC857' },
  cellDone: { backgroundColor: '#3DDC97' },
  cellChar: { color: INK, fontSize: 19, fontFamily: Platform.select({ ios: 'Menlo', android: 'monospace', default: 'monospace' }) },
  cellCharDone: { color: '#0B2A1C', fontWeight: '700' },
  input: {
    height: 52,
    borderRadius: 14,
    backgroundColor: 'rgba(255,255,255,0.1)',
    color: INK,
    fontSize: 20,
    paddingHorizontal: 16,
    letterSpacing: 3,
    textAlign: 'center',
    fontFamily: Platform.select({ ios: 'Menlo', android: 'monospace', default: 'monospace' }),
  },
  inputWrong: { borderWidth: 1.5, borderColor: '#FF8A80' },
  missionRow: { flexDirection: 'row', gap: 12, alignItems: 'center' },
  refImg: { width: 92, height: 92, borderRadius: 14 },
  missionText: { color: INK, fontSize: 14, fontFamily: typography.fontFamilyMedium },
  meter: { height: 6, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.12)', overflow: 'hidden' },
  meterFill: { height: 6, borderRadius: 3, backgroundColor: '#FFC857' },
  snapBtn: { height: 54, borderRadius: 16, flexDirection: 'row', gap: 10, alignItems: 'center', justifyContent: 'center' },
  snapText: { color: '#1A0E06', fontSize: 16, fontFamily: typography.fontFamilyBold },
  hint: { color: MUTED, fontSize: 12, textAlign: 'center', fontFamily: typography.fontFamilyRegular },
});
