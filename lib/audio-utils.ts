import { useState, useRef, useCallback, useEffect } from 'react';
import { Platform } from 'react-native';
import { Audio, InterruptionModeIOS, InterruptionModeAndroid } from 'expo-av';
import { getMediaUrl } from './chat';

type RecordState = 'idle' | 'recording';
export interface RecordingResult {
  uri: string;
  duration: number; // seconds
  mimeType: string;
}

const PLAYBACK_MODE = {
  allowsRecordingIOS: false,
  playsInSilentModeIOS: true,
  staysActiveInBackground: false,
  interruptionModeIOS: InterruptionModeIOS.DoNotMix,
  interruptionModeAndroid: InterruptionModeAndroid.DoNotMix,
  shouldDuckAndroid: true,
  playThroughEarpieceAndroid: false,
};

/** Voice notes: MediaRecorder on web, expo-av on iOS/Android. */
export function useVoiceRecorder() {
  const [recordState, setRecordState] = useState<RecordState>('idle');
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const nativeRec = useRef<Audio.Recording | null>(null);
  const webRec = useRef<{ recorder: MediaRecorder; chunks: Blob[]; stream: MediaStream } | null>(null);
  const startedAt = useRef(0);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  const stopTimer = () => {
    if (timer.current) clearInterval(timer.current);
    timer.current = null;
  };

  useEffect(() => () => {
    stopTimer();
    webRec.current?.stream.getTracks().forEach((t) => t.stop());
    nativeRec.current?.stopAndUnloadAsync().catch(() => {});
  }, []);

  const startRecording = useCallback(async (): Promise<boolean> => {
    setError(null);
    try {
      if (Platform.OS === 'web') {
        if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
          setError('Voice notes are not supported in this browser.');
          return false;
        }
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        const mimeType = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'].find((t) =>
          MediaRecorder.isTypeSupported(t)
        );
        const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
        const chunks: Blob[] = [];
        recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
        recorder.start(250);
        webRec.current = { recorder, chunks, stream };
      } else {
        const permission = await Audio.requestPermissionsAsync();
        if (!permission.granted) {
          setError('Allow microphone access to send voice notes.');
          return false;
        }
        await Audio.setAudioModeAsync({ ...PLAYBACK_MODE, allowsRecordingIOS: true });
        const { recording } = await Audio.Recording.createAsync(Audio.RecordingOptionsPresets.HIGH_QUALITY);
        nativeRec.current = recording;
      }
      startedAt.current = Date.now();
      setRecordSeconds(0);
      setRecordState('recording');
      timer.current = setInterval(() => {
        setRecordSeconds(Math.floor((Date.now() - startedAt.current) / 1000));
      }, 250);
      return true;
    } catch {
      setError(Platform.OS === 'web' ? 'Microphone permission was blocked.' : 'Could not start recording.');
      setRecordState('idle');
      return false;
    }
  }, []);

  const finish = useCallback(async (keep: boolean): Promise<RecordingResult | null> => {
    stopTimer();
    const duration = Math.max(1, Math.round((Date.now() - startedAt.current) / 1000));
    setRecordState('idle');
    setRecordSeconds(0);

    if (Platform.OS === 'web') {
      const rec = webRec.current;
      webRec.current = null;
      if (!rec) return null;
      const done = new Promise<void>((resolve) => {
        rec.recorder.onstop = () => resolve();
      });
      if (rec.recorder.state !== 'inactive') rec.recorder.stop();
      await done;
      rec.stream.getTracks().forEach((t) => t.stop());
      if (!keep || rec.chunks.length === 0) return null;
      const type = (rec.recorder.mimeType || 'audio/webm').split(';')[0];
      const blob = new Blob(rec.chunks, { type });
      return { uri: URL.createObjectURL(blob), duration, mimeType: type };
    }

    const rec = nativeRec.current;
    nativeRec.current = null;
    if (!rec) return null;
    try {
      await rec.stopAndUnloadAsync();
    } catch {
      // already stopped
    }
    await Audio.setAudioModeAsync(PLAYBACK_MODE).catch(() => {});
    const uri = rec.getURI();
    if (!keep || !uri) return null;
    return { uri, duration, mimeType: 'audio/mp4' };
  }, []);

  return {
    recordState,
    recordSeconds,
    error,
    startRecording,
    stopRecording: () => finish(true),
    cancelRecording: () => finish(false),
  };
}

/** Plays one voice note at a time; `progress` is 0..1 for the playing message. */
export function useAudioPlayer() {
  const [playingId, setPlayingId] = useState<string | null>(null);
  const [loadingId, setLoadingId] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);
  const nativeSound = useRef<Audio.Sound | null>(null);
  const webAudio = useRef<HTMLAudioElement | null>(null);

  const stop = useCallback(async () => {
    if (webAudio.current) {
      webAudio.current.pause();
      webAudio.current = null;
    }
    if (nativeSound.current) {
      const s = nativeSound.current;
      nativeSound.current = null;
      await s.unloadAsync().catch(() => {});
    }
    setPlayingId(null);
    setProgress(0);
  }, []);

  useEffect(() => () => {
    stop();
  }, [stop]);

  /** `source` is a storage path, or a local URI (blob:/file:) for a note still uploading. */
  const toggle = useCallback(
    async (id: string, source: string) => {
      if (playingId === id) {
        await stop();
        return;
      }
      await stop();
      setLoadingId(id);
      const isLocal = /^(blob:|file:|data:)/.test(source);
      const url = isLocal ? source : await getMediaUrl(source);
      if (!url) {
        setLoadingId(null);
        return;
      }
      try {
        if (Platform.OS === 'web') {
          const el = new window.Audio(url);
          webAudio.current = el;
          el.ontimeupdate = () => el.duration && setProgress(el.currentTime / el.duration);
          el.onended = () => {
            webAudio.current = null;
            setPlayingId(null);
            setProgress(0);
          };
          await el.play();
        } else {
          await Audio.setAudioModeAsync(PLAYBACK_MODE).catch(() => {});
          const { sound } = await Audio.Sound.createAsync({ uri: url }, { shouldPlay: true, progressUpdateIntervalMillis: 100 });
          nativeSound.current = sound;
          sound.setOnPlaybackStatusUpdate((st) => {
            if (!st.isLoaded) return;
            if (st.durationMillis) setProgress(st.positionMillis / st.durationMillis);
            if (st.didJustFinish) {
              sound.unloadAsync().catch(() => {});
              nativeSound.current = null;
              setPlayingId(null);
              setProgress(0);
            }
          });
        }
        setPlayingId(id);
      } catch {
        setPlayingId(null);
      } finally {
        setLoadingId(null);
      }
    },
    [playingId, stop]
  );

  return { playingId, loadingId, progress, toggle, stop };
}
