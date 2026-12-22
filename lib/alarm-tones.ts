import { useEffect, useRef, useState } from 'react';
import { Platform } from 'react-native';
import { Audio } from 'expo-av';
import * as DocumentPicker from 'expo-document-picker';

export type ToneId = 'classic' | 'digital' | 'siren' | 'bell' | 'custom';
export type BuiltInTone = Exclude<ToneId, 'custom'>;

/** Built-in tones are bundled in the app, so they also ring when the app is closed. */
export const TONES: { id: BuiltInTone; name: string; file: string; asset: number }[] = [
  { id: 'classic', name: 'Classic', file: 'alarm.wav', asset: require('../assets/sounds/alarm.wav') },
  { id: 'digital', name: 'Digital', file: 'alarm_digital.wav', asset: require('../assets/sounds/alarm_digital.wav') },
  { id: 'siren', name: 'Siren', file: 'alarm_siren.wav', asset: require('../assets/sounds/alarm_siren.wav') },
  { id: 'bell', name: 'Bell', file: 'alarm_bell.wav', asset: require('../assets/sounds/alarm_bell.wav') },
];

export function builtInTone(id: ToneId | undefined | null) {
  return TONES.find((t) => t.id === id) ?? TONES[0];
}

/** Android notification channel per tone (a channel's sound can't change later). */
export function channelForTone(id: ToneId | undefined | null) {
  return `familyhub-alarm-${builtInTone(id).id}`;
}

/** Sound source for the in-app ring screen / preview. */
export function toneSource(id: ToneId | undefined | null, customUri?: string | null): any {
  if (id === 'custom' && customUri) return { uri: customUri };
  return builtInTone(id).asset;
}

function webSrc(source: any): string | null {
  if (typeof source === 'string') return source;
  if (source?.uri) return source.uri;
  if (source?.default) return source.default;
  return null;
}

/**
 * Let the user choose an audio file (a song, ringtone…). On phones it is
 * copied into the app's own storage so the alarm still has it later, offline.
 */
export async function pickCustomTone(): Promise<{ uri: string; name: string } | null> {
  const res = await DocumentPicker.getDocumentAsync({ type: 'audio/*', copyToCacheDirectory: true, multiple: false });
  if (res.canceled || !res.assets?.[0]) return null;
  const asset = res.assets[0];
  const name = asset.name?.replace(/\.[^.]+$/, '') || 'My tone';
  if (Platform.OS === 'web') {
    // Browsers can't keep picked files; keep small ones inline so they survive reloads.
    if ((asset.size ?? 0) > 3 * 1024 * 1024) throw new Error('On the website, pick an audio file under 3 MB.');
    const blob = await (await fetch(asset.uri)).blob();
    const dataUrl: string = await new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result));
      r.onerror = () => reject(new Error('Could not read that file.'));
      r.readAsDataURL(blob);
    });
    return { uri: dataUrl, name };
  }
  const { Directory, File, Paths } = await import('expo-file-system');
  const dir = new Directory(Paths.document, 'alarm-tones');
  if (!dir.exists) dir.create({ intermediates: true });
  const ext = (asset.name?.match(/\.[^.]+$/)?.[0] ?? '.mp3').toLowerCase();
  const dest = new File(dir, `${Date.now().toString(36)}${ext}`);
  new File(asset.uri).copy(dest);
  return { uri: dest.uri, name };
}

/** Plays a tone for a few seconds as a preview. */
export function useTonePreview() {
  const [playing, setPlaying] = useState<string | null>(null);
  const soundRef = useRef<Audio.Sound | null>(null);
  const webRef = useRef<HTMLAudioElement | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const stop = async () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    setPlaying(null);
    if (webRef.current) {
      webRef.current.pause();
      webRef.current = null;
    }
    const s = soundRef.current;
    soundRef.current = null;
    if (s) {
      await s.stopAsync().catch(() => {});
      await s.unloadAsync().catch(() => {});
    }
  };

  const play = async (key: string, source: any) => {
    await stop();
    setPlaying(key);
    try {
      if (Platform.OS === 'web') {
        const src = webSrc(source);
        if (!src) return;
        const a = new window.Audio(src);
        webRef.current = a;
        await a.play();
      } else {
        await Audio.setAudioModeAsync({ playsInSilentModeIOS: true, shouldDuckAndroid: false });
        const { sound } = await Audio.Sound.createAsync(source, { shouldPlay: true, volume: 1 });
        soundRef.current = sound;
      }
      timer.current = setTimeout(stop, 5000);
    } catch {
      setPlaying(null);
    }
  };

  useEffect(() => () => void stop(), []);
  return { playing, play, stop };
}
