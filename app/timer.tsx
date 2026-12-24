import { useEffect, useMemo, useState } from 'react';
import { Platform, ScrollView, StyleSheet, Text, TouchableOpacity, View, useWindowDimensions } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import Svg, { Circle, Defs, G, Line, LinearGradient as SvgGradient, Stop } from 'react-native-svg';
import * as Haptics from 'expo-haptics';
import { Check, ChevronLeft, Flag, Pause, Play, Plus, RotateCcw, Target, X } from 'lucide-react-native';
import { typography } from '@/lib/theme';
import { supabase } from '@/lib/supabase';
import { queueChange } from '@/lib/offline';
import { formatClock, remainingMs, stopwatchMs, useTimerStore } from '@/lib/timer-store';

const BG = ['#0B1020', '#121A33', '#1A1433'] as const;
const ACCENT = '#FF8A4C';
const ACCENT_2 = '#FFC857';
const COOL = '#7CC6FE';
const INK = '#F4F6FB';
const MUTED = 'rgba(244,246,251,0.55)';
const FAINT = 'rgba(244,246,251,0.12)';
const PRESETS = [5, 10, 15, 25, 45, 60];

function useNow(active: boolean, every = 200) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => setNow(Date.now()), every);
    return () => clearInterval(id);
  }, [active, every]);
  return active ? now : Date.now();
}

const tap = () => {
  if (Platform.OS !== 'web') Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
};

export default function TimerScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ taskId?: string; title?: string; minutes?: string }>();
  const t = useTimerStore();
  const { width } = useWindowDimensions();
  const size = Math.min(320, width - 64);

  // Opened from a task: link it (unless a different timer is already running).
  useEffect(() => {
    if (params.taskId && params.taskId !== t.taskId && !t.endsAt) {
      t.setTask(params.taskId, params.title ?? null);
      t.setMode('timer');
      if (params.minutes) t.setDuration(Number(params.minutes) * 60);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.taskId]);

  const running = t.mode === 'timer' ? !!t.endsAt : !!t.swStartedAt;
  const now = useNow(running, t.mode === 'stopwatch' ? 100 : 250);

  const left = remainingMs(t, now);
  const total = t.durationSec * 1000;
  const paused = t.mode === 'timer' && !t.endsAt && t.pausedRemainingMs != null;
  const idle = t.mode === 'timer' && !t.endsAt && t.pausedRemainingMs == null;
  const swMs = stopwatchMs(t, now);

  // Countdown: share of time *used*. Stopwatch: sweep once per minute.
  const progress = t.mode === 'timer' ? (t.finishedAt ? 1 : total > 0 ? 1 - left / total : 0) : (swMs % 60000) / 60000;

  const endsLabel = useMemo(() => {
    if (t.mode !== 'timer' || !t.endsAt) return null;
    return new Date(t.endsAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  }, [t.mode, t.endsAt]);

  const [marking, setMarking] = useState(false);
  const [taskDone, setTaskDone] = useState(false);
  const markTaskDone = async () => {
    if (!t.taskId) return;
    setMarking(true);
    // works offline too: uploaded when back online
    queueChange('tasks', 'update', t.taskId, { completed: true, completed_at: new Date().toISOString() });
    setMarking(false);
    {
      setTaskDone(true);
      if (Platform.OS !== 'web') Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    }
  };

  const clearTask = () => {
    t.setTask(null, null);
    setTaskDone(false);
  };

  const status =
    t.mode === 'stopwatch'
      ? t.swStartedAt
        ? 'Running'
        : swMs > 0
        ? 'Paused'
        : 'Stopwatch'
      : t.finishedAt
      ? "Time's up"
      : t.endsAt
      ? 'Focus'
      : paused
      ? 'Paused'
      : 'Ready';

  return (
    <LinearGradient colors={BG} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.fill}>
      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        {/* Top bar */}
        <View style={styles.topBar}>
          <TouchableOpacity
            onPress={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)/tasks'))}
            style={styles.roundBtn}
            hitSlop={8}
          >
            <ChevronLeft size={22} color={INK} />
          </TouchableOpacity>
          <View style={styles.segment}>
            {(['timer', 'stopwatch'] as const).map((m) => (
              <TouchableOpacity
                key={m}
                onPress={() => {
                  tap();
                  t.setMode(m);
                }}
                style={[styles.segBtn, t.mode === m && styles.segBtnActive]}
              >
                <Text style={[styles.segText, t.mode === m && styles.segTextActive]}>
                  {m === 'timer' ? 'Timer' : 'Stopwatch'}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
          <View style={styles.roundBtnGhost} />
        </View>

        {/* Linked task */}
        {t.mode === 'timer' && t.label && (
          <View style={styles.taskCard}>
            <View style={styles.taskIcon}>
              <Target size={16} color={ACCENT} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.taskKicker}>FOCUSING ON</Text>
              <Text style={styles.taskTitle} numberOfLines={1}>
                {t.label}
              </Text>
            </View>
            {!t.endsAt && (
              <TouchableOpacity onPress={clearTask} hitSlop={10}>
                <X size={16} color={MUTED} />
              </TouchableOpacity>
            )}
          </View>
        )}

        {/* Dial */}
        <View style={[styles.dialWrap, { width: size, height: size }]}>
          <Dial size={size} progress={progress} mode={t.mode} running={running} done={!!t.finishedAt} />
          <View style={styles.dialCenter} pointerEvents="none">
            <Text style={[styles.status, !!t.finishedAt && { color: ACCENT_2 }]}>{status.toUpperCase()}</Text>
            <Text
              style={[styles.clock, { fontSize: size * 0.2 }, t.mode === 'stopwatch' && { fontSize: size * 0.16 }]}
              adjustsFontSizeToFit
              numberOfLines={1}
            >
              {t.mode === 'timer' ? formatClock(t.finishedAt ? 0 : left) : formatClock(swMs, true)}
            </Text>
            <Text style={styles.sub}>
              {t.mode === 'timer'
                ? endsLabel
                  ? `Ends at ${endsLabel}`
                  : `${Math.round(t.durationSec / 60)} min session`
                : t.laps.length
                ? `${t.laps.length} lap${t.laps.length === 1 ? '' : 's'}`
                : 'Tap play to start'}
            </Text>
          </View>
        </View>

        {/* Presets / adjust */}
        {t.mode === 'timer' && idle && !t.finishedAt && (
          <>
            <View style={styles.presets}>
              {PRESETS.map((m) => {
                const active = t.durationSec === m * 60;
                return (
                  <TouchableOpacity
                    key={m}
                    onPress={() => {
                      tap();
                      t.setDuration(m * 60);
                    }}
                    style={[styles.preset, active && styles.presetActive]}
                  >
                    <Text style={[styles.presetNum, active && styles.presetNumActive]}>{m}</Text>
                    <Text style={[styles.presetUnit, active && styles.presetNumActive]}>min</Text>
                  </TouchableOpacity>
                );
              })}
            </View>
            <View style={styles.stepper}>
              {[-5, -1, 1, 5].map((d) => (
                <TouchableOpacity
                  key={d}
                  onPress={() => {
                    tap();
                    t.setDuration(t.durationSec + d * 60);
                  }}
                  style={styles.stepBtn}
                >
                  <Text style={styles.stepText}>{d > 0 ? `+${d}` : d}</Text>
                </TouchableOpacity>
              ))}
            </View>
          </>
        )}

        {/* Finished */}
        {t.mode === 'timer' && t.finishedAt && (
          <View style={styles.doneCard}>
            <Text style={styles.doneTitle}>Nice work — session complete</Text>
            {t.taskId && !taskDone && (
              <TouchableOpacity style={styles.doneBtn} onPress={markTaskDone} disabled={marking}>
                <Check size={16} color="#1A1433" strokeWidth={3} />
                <Text style={styles.doneBtnText}>{marking ? 'Saving…' : 'Mark task done'}</Text>
              </TouchableOpacity>
            )}
            {taskDone && <Text style={styles.doneOk}>✓ Task marked as done</Text>}
            <View style={styles.doneRow}>
              <TouchableOpacity
                style={styles.ghostBtn}
                onPress={() => {
                  t.dismissFinished();
                  t.start();
                }}
              >
                <RotateCcw size={14} color={INK} />
                <Text style={styles.ghostText}>Again</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.ghostBtn} onPress={() => t.dismissFinished()}>
                <Text style={styles.ghostText}>Close</Text>
              </TouchableOpacity>
            </View>
          </View>
        )}

        {/* Controls */}
        {!(t.mode === 'timer' && t.finishedAt) && (
          <View style={styles.controls}>
            <TouchableOpacity
              style={styles.sideBtn}
              onPress={() => {
                tap();
                if (t.mode === 'timer') t.reset();
                else t.swReset();
              }}
              disabled={t.mode === 'timer' ? idle : swMs === 0}
            >
              <RotateCcw size={22} color={(t.mode === 'timer' ? idle : swMs === 0) ? FAINT : INK} />
              <Text style={styles.sideLabel}>Reset</Text>
            </TouchableOpacity>

            <TouchableOpacity
              activeOpacity={0.85}
              onPress={() => {
                tap();
                if (t.mode === 'timer') (t.endsAt ? t.pause : t.start)();
                else (t.swStartedAt ? t.swPause : t.swStart)();
              }}
            >
              <LinearGradient colors={[ACCENT_2, ACCENT]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.playBtn}>
                {running ? (
                  <Pause size={34} color="#1A1433" fill="#1A1433" />
                ) : (
                  <Play size={34} color="#1A1433" fill="#1A1433" style={{ marginLeft: 4 }} />
                )}
              </LinearGradient>
            </TouchableOpacity>

            {t.mode === 'timer' ? (
              <TouchableOpacity
                style={styles.sideBtn}
                onPress={() => {
                  tap();
                  t.addTime(60);
                }}
              >
                <Plus size={22} color={INK} />
                <Text style={styles.sideLabel}>1 min</Text>
              </TouchableOpacity>
            ) : (
              <TouchableOpacity
                style={styles.sideBtn}
                onPress={() => {
                  tap();
                  t.swLap();
                }}
                disabled={!t.swStartedAt}
              >
                <Flag size={22} color={t.swStartedAt ? INK : FAINT} />
                <Text style={styles.sideLabel}>Lap</Text>
              </TouchableOpacity>
            )}
          </View>
        )}

        {/* Laps */}
        {t.mode === 'stopwatch' && t.laps.length > 0 && (
          <View style={styles.laps}>
            {t.laps.map((lapAt, i) => {
              const prev = t.laps[i + 1] ?? 0;
              const n = t.laps.length - i;
              return (
                <View key={`${lapAt}-${i}`} style={styles.lapRow}>
                  <Text style={styles.lapN}>Lap {n}</Text>
                  <Text style={styles.lapSplit}>+{formatClock(lapAt - prev, true)}</Text>
                  <Text style={styles.lapTotal}>{formatClock(lapAt, true)}</Text>
                </View>
              );
            })}
          </View>
        )}
      </ScrollView>
    </LinearGradient>
  );
}

/** 60-tick dial with a gradient arc and a glowing head. */
function Dial({
  size,
  progress,
  mode,
  running,
  done,
}: {
  size: number;
  progress: number;
  mode: 'timer' | 'stopwatch';
  running: boolean;
  done: boolean;
}) {
  const c = size / 2;
  const stroke = 10;
  const r = c - 34;
  const circ = 2 * Math.PI * r;
  const p = Math.max(0, Math.min(1, progress));
  const angle = p * 2 * Math.PI - Math.PI / 2;
  const headX = c + r * Math.cos(angle);
  const headY = c + r * Math.sin(angle);
  const lit = Math.round(p * 60);
  const tickOuter = c - 6;
  const arcColorA = mode === 'stopwatch' ? COOL : ACCENT_2;
  const arcColorB = mode === 'stopwatch' ? '#5B8CFF' : ACCENT;

  return (
    <Svg width={size} height={size}>
      <Defs>
        <SvgGradient id="arc" x1="0" y1="0" x2="1" y2="1">
          <Stop offset="0" stopColor={arcColorA} />
          <Stop offset="1" stopColor={arcColorB} />
        </SvgGradient>
      </Defs>

      {/* Ticks */}
      <G>
        {Array.from({ length: 60 }).map((_, i) => {
          const a = (i / 60) * 2 * Math.PI - Math.PI / 2;
          const major = i % 5 === 0;
          const len = major ? 12 : 6;
          const on = i < lit || done;
          return (
            <Line
              key={i}
              x1={c + tickOuter * Math.cos(a)}
              y1={c + tickOuter * Math.sin(a)}
              x2={c + (tickOuter - len) * Math.cos(a)}
              y2={c + (tickOuter - len) * Math.sin(a)}
              stroke={on ? (major ? arcColorA : arcColorB) : major ? 'rgba(244,246,251,0.35)' : FAINT}
              strokeWidth={major ? 2.5 : 1.5}
              strokeLinecap="round"
            />
          );
        })}
      </G>

      {/* Track + progress arc */}
      <Circle cx={c} cy={c} r={r} stroke="rgba(255,255,255,0.06)" strokeWidth={stroke} fill="none" />
      <Circle
        cx={c}
        cy={c}
        r={r}
        stroke="url(#arc)"
        strokeWidth={stroke}
        fill="none"
        strokeLinecap="round"
        strokeDasharray={`${circ} ${circ}`}
        strokeDashoffset={circ * (1 - p)}
        transform={`rotate(-90 ${c} ${c})`}
      />

      {/* Inner face */}
      <Circle cx={c} cy={c} r={r - 18} fill="rgba(255,255,255,0.03)" />

      {/* Glowing head */}
      {(p > 0.002 || running) && !done && (
        <G>
          <Circle cx={headX} cy={headY} r={14} fill={arcColorB} opacity={0.18} />
          <Circle cx={headX} cy={headY} r={8} fill={arcColorB} opacity={0.35} />
          <Circle cx={headX} cy={headY} r={5} fill="#FFFFFF" />
        </G>
      )}
    </Svg>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  scroll: { alignItems: 'center', paddingTop: Platform.OS === 'web' ? 24 : 56, paddingBottom: 48, paddingHorizontal: 20 },
  topBar: { width: '100%', maxWidth: 480, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  roundBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(255,255,255,0.08)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  roundBtnGhost: { width: 40 },
  segment: { flexDirection: 'row', backgroundColor: 'rgba(255,255,255,0.07)', borderRadius: 22, padding: 4 },
  segBtn: { paddingHorizontal: 18, paddingVertical: 8, borderRadius: 18 },
  segBtnActive: { backgroundColor: 'rgba(255,255,255,0.14)' },
  segText: { color: MUTED, fontFamily: typography.fontFamilyMedium, fontSize: 14 },
  segTextActive: { color: INK, fontFamily: typography.fontFamilyBold },

  taskCard: {
    marginTop: 22,
    width: '100%',
    maxWidth: 420,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 14,
    borderRadius: 16,
    backgroundColor: 'rgba(255,138,76,0.10)',
    borderWidth: 1,
    borderColor: 'rgba(255,138,76,0.25)',
  },
  taskIcon: {
    width: 32,
    height: 32,
    borderRadius: 10,
    backgroundColor: 'rgba(255,138,76,0.15)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  taskKicker: { color: ACCENT, fontSize: 10, letterSpacing: 1.4, fontFamily: typography.fontFamilyBold },
  taskTitle: { color: INK, fontSize: 15, fontFamily: typography.fontFamilyBold, marginTop: 1 },

  dialWrap: { marginTop: 28, alignItems: 'center', justifyContent: 'center' },
  dialCenter: { position: 'absolute', alignItems: 'center', justifyContent: 'center', width: '70%' },
  status: { color: MUTED, fontSize: 12, letterSpacing: 3, fontFamily: typography.fontFamilyBold },
  clock: {
    color: INK,
    fontFamily: typography.fontFamilyBold,
    fontVariant: ['tabular-nums'],
    letterSpacing: -1,
    marginVertical: 4,
  },
  sub: { color: MUTED, fontSize: 13, fontFamily: typography.fontFamilyMedium },

  presets: { marginTop: 28, flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 8, maxWidth: 420 },
  preset: {
    width: 48,
    paddingVertical: 10,
    borderRadius: 16,
    alignItems: 'center',
    backgroundColor: 'rgba(255,255,255,0.06)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.08)',
  },
  presetActive: { backgroundColor: 'rgba(255,200,87,0.16)', borderColor: ACCENT_2 },
  presetNum: { color: INK, fontSize: 18, fontFamily: typography.fontFamilyBold },
  presetUnit: { color: MUTED, fontSize: 10, fontFamily: typography.fontFamilyMedium },
  presetNumActive: { color: ACCENT_2 },
  stepper: { marginTop: 14, flexDirection: 'row', gap: 10 },
  stepBtn: { paddingHorizontal: 16, paddingVertical: 8, borderRadius: 14, backgroundColor: 'rgba(255,255,255,0.05)' },
  stepText: { color: INK, fontSize: 14, fontFamily: typography.fontFamilyBold, fontVariant: ['tabular-nums'] },

  controls: { marginTop: 32, flexDirection: 'row', alignItems: 'center', gap: 34 },
  sideBtn: { alignItems: 'center', gap: 6, width: 56 },
  sideLabel: { color: MUTED, fontSize: 12, fontFamily: typography.fontFamilyMedium },
  playBtn: {
    width: 84,
    height: 84,
    borderRadius: 42,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: ACCENT,
    shadowOpacity: 0.5,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 6 },
    elevation: 10,
  },

  doneCard: {
    marginTop: 26,
    width: '100%',
    maxWidth: 420,
    padding: 18,
    borderRadius: 20,
    backgroundColor: 'rgba(255,255,255,0.06)',
    alignItems: 'center',
    gap: 12,
  },
  doneTitle: { color: INK, fontSize: 16, fontFamily: typography.fontFamilyBold },
  doneBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: ACCENT_2,
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderRadius: 14,
  },
  doneBtnText: { color: '#1A1433', fontSize: 15, fontFamily: typography.fontFamilyBold },
  doneOk: { color: '#7BE0A8', fontSize: 14, fontFamily: typography.fontFamilyBold },
  doneRow: { flexDirection: 'row', gap: 10 },
  ghostBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 12,
    backgroundColor: 'rgba(255,255,255,0.08)',
  },
  ghostText: { color: INK, fontSize: 14, fontFamily: typography.fontFamilyMedium },

  laps: { marginTop: 26, width: '100%', maxWidth: 420 },
  lapRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.06)',
  },
  lapN: { flex: 1, color: MUTED, fontSize: 14, fontFamily: typography.fontFamilyMedium },
  lapSplit: { color: COOL, fontSize: 14, fontFamily: typography.fontFamilyBold, fontVariant: ['tabular-nums'], marginRight: 18 },
  lapTotal: { color: INK, fontSize: 14, fontFamily: typography.fontFamilyBold, fontVariant: ['tabular-nums'] },
});
