import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { KeyboardScrollView, useKeyboardOverlap } from '@/components/Keyboard';
import { canShowFullScreen, openFullScreenSettings } from '@/modules/strict-alarm';
import { useEffect, useState, useRef } from 'react';
import {
  Alert,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View, Linking, useWindowDimensions, AppState
} from 'react-native';
import { useRouter } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import { AlarmClock, Bell, ChevronDown, ChevronLeft, ChevronUp, Dices, Camera, FolderOpen, KeyRound, Music, Pause, Play, Plus, Trash2, User, Users, WifiOff } from 'lucide-react-native';
import { typography } from '@/lib/theme';
import {
  DAY_SHORT,
  KEYWORD_LENGTH,
  describeDays,
  formatAlarmTime,
  nextRing,
  randomKeyword,
  scopeOf,
  useAlarmStore,
  validKeyword,
  type Alarm,
  type AlarmScope,
  type AlarmMission,
  SNOOZE_CHOICES,
} from '@/lib/alarm-store';
import { useAuthStore } from '@/lib/auth-store';
import { TONES, pickCustomTone, toneSource, useTonePreview, type ToneId } from '@/lib/alarm-tones';
import { useFamilyStore } from '@/lib/family-store';
import { photoPreview, photoSignature, takeMissionPhoto } from '@/lib/photo-match';
import type { PhotoSignature } from '@/lib/photo-signature';
import { ActivityIndicator, Image } from 'react-native';

const BG = ['#0B1020', '#121A33', '#1A1433'] as const;
const ACCENT = '#FF8A4C';
const ACCENT_2 = '#FFC857';
const INK = '#F4F6FB';
const MUTED = 'rgba(244,246,251,0.55)';
const FAINT = 'rgba(244,246,251,0.10)';
const MONO = Platform.select({ ios: 'Menlo', android: 'monospace', default: 'monospace' });

function untilText(ms: number) {
  const mins = Math.max(1, Math.round((ms - Date.now()) / 60000));
  if (mins < 60) return `in ${mins} min`;
  const h = Math.floor(mins / 60);
  if (h < 24) return `in ${h} h ${mins % 60} min`;
  const d = Math.floor(h / 24);
  return `in ${d} day${d > 1 ? 's' : ''} ${h % 24} h`;
}

function confirm(title: string, message: string, onYes: () => void) {
  if (Platform.OS === 'web') {
    if (window.confirm(`${title}\n\n${message}`)) onYes();
    return;
  }
  Alert.alert(title, message, [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Delete', style: 'destructive', onPress: onYes },
  ]);
}

function showError(e: unknown) {
  const msg = (e as Error)?.message ?? 'Something went wrong.';
  if (Platform.OS === 'web') window.alert(msg);
  else Alert.alert('Alarm', msg);
}

function ScopeSwitch({ value, onChange, familyDisabled }: { value: AlarmScope; onChange: (v: AlarmScope) => void; familyDisabled?: boolean }) {
  return (
    <View style={styles.scopeRow}>
      {(['personal', 'family'] as const).map((sc) => {
        const on = value === sc;
        const Icon = sc === 'personal' ? User : Users;
        const disabled = sc === 'family' && familyDisabled;
        return (
          <TouchableOpacity
            key={sc}
            disabled={disabled}
            onPress={() => onChange(sc)}
            style={[styles.scopeBtn, on && styles.scopeOn, disabled && { opacity: 0.4 }]}
          >
            <Icon size={15} color={on ? '#1A0E06' : MUTED} />
            <Text style={[styles.scopeText, on && styles.scopeTextOn]}>{sc === 'personal' ? 'Personal' : 'Family'}</Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

export default function AlarmsScreen() {
  const router = useRouter();
  const alarms = useAlarmStore((s) => s.alarms);
  const toggle = useAlarmStore((s) => s.toggle);
  const remove = useAlarmStore((s) => s.remove);
  const [editing, setEditing] = useState<Alarm | 'new' | null>(null);
  const familyId = useAuthStore((s) => s.profile?.family_id ?? null);
  const members = useFamilyStore((s) => s.members);
  const myId = useAuthStore((s) => s.user?.id ?? null);
  const [tab, setTab] = useState<AlarmScope>('personal');
  const [fullScreenOk, setFullScreenOk] = useState(() => canShowFullScreen());
  useEffect(() => {
    const sub = AppState.addEventListener('change', (st) => st === 'active' && setFullScreenOk(canShowFullScreen()));
    return () => sub.remove();
  }, []);
  const whoSet = (a: Alarm) =>
    a.createdBy === myId ? 'you' : members.find((m) => m.id === a.createdBy)?.display_name?.split(' ')[0] ?? 'family';
  const [, tick] = useState(0);

  useEffect(() => {
    const id = setInterval(() => tick((x) => x + 1), 30000);
    return () => clearInterval(id);
  }, []);

  const sorted = alarms.filter((a) => scopeOf(a) === tab).sort((a, b) => a.hour * 60 + a.minute - (b.hour * 60 + b.minute));
  const upcoming = alarms
    .map((a) => ({ a, at: nextRing(a) }))
    .filter((x): x is { a: Alarm; at: number } => x.at != null)
    .sort((x, y) => x.at - y.at)[0];

  return (
    <LinearGradient colors={BG} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.fill}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)/tasks'))} style={styles.iconBtn}>
          <ChevronLeft size={22} color={INK} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Alarms</Text>
        <TouchableOpacity onPress={() => setEditing('new')} style={styles.iconBtn}>
          <Plus size={22} color={INK} />
        </TouchableOpacity>
      </View>

      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.hero}>
          <AlarmClock size={26} color={ACCENT_2} />
          <View style={{ flex: 1 }}>
            <Text style={styles.heroTitle}>
              {upcoming ? `Next: ${upcoming.a.label || 'Alarm'} ${untilText(upcoming.at)}` : 'No alarm set'}
            </Text>
            <Text style={styles.heroSub}>
              Strict mode: an alarm only stops when you type its {KEYWORD_LENGTH}-character keyword.
            </Text>
          </View>
        </View>

        <View style={styles.offline}>
          <WifiOff size={14} color={MUTED} />
          <Text style={styles.offlineText}>
            {Platform.OS === 'web'
              ? 'On the website, alarms ring only while this page is open. Use the phone app for real alarms.'
              : 'Works offline. Saved on this phone and rung by the system, even when the app is closed.'}
          </Text>
        </View>

        {Platform.OS === 'android' && !fullScreenOk && (
          <TouchableOpacity style={styles.offline} onPress={openFullScreenSettings} activeOpacity={0.8}>
            <Bell size={14} color={MUTED} />
            <Text style={styles.offlineText}>
              Let alarms open full screen over the lock screen: tap, then turn on <Text style={{ color: INK, fontFamily: typography.fontFamilyBold }}>Allow full screen notifications</Text>.
            </Text>
          </TouchableOpacity>
        )}

        {Platform.OS === 'android' && (
          <TouchableOpacity style={styles.offline} onPress={() => Linking.openSettings().catch(() => {})} activeOpacity={0.8}>
            <Bell size={14} color={MUTED} />
            <Text style={styles.offlineText}>
              Alarm quiet after closing the app? Set FamilyHub's battery use to <Text style={{ color: INK, fontFamily: typography.fontFamilyBold }}>Unrestricted</Text> (and allow Autostart on Xiaomi / Oppo / Vivo). Tap to open settings.
            </Text>
          </TouchableOpacity>
        )}

        <ScopeSwitch value={tab} onChange={setTab} />
        {tab === 'family' && (
          <Text style={styles.scopeNote}>
            {familyId
              ? 'Family alarms ring on every member\'s phone. Everyone stops it on their own phone with the keyword.'
              : 'Join or create a family to share alarms with them.'}
          </Text>
        )}

        {sorted.length === 0 && (tab === 'personal' || familyId) && (
          <TouchableOpacity style={styles.empty} onPress={() => setEditing('new')}>
            <Plus size={28} color={ACCENT} />
            <Text style={styles.emptyText}>{tab === 'family' ? 'Set a family alarm' : 'Set your first alarm'}</Text>
          </TouchableOpacity>
        )}

        {sorted.map((a) => {
          const { time, ampm } = formatAlarmTime(a.hour, a.minute);
          const next = nextRing(a);
          return (
            <TouchableOpacity key={a.id} activeOpacity={0.85} onPress={() => setEditing(a)} style={[styles.card, !a.enabled && { opacity: 0.55 }]}>
              <View style={{ flex: 1 }}>
                <Text style={styles.cardTime}>
                  {time}
                  <Text style={styles.cardAmpm}> {ampm}</Text>
                </Text>
                <Text style={styles.cardMeta}>
                  {a.label ? `${a.label} · ` : ''}
                  {describeDays(a.days)}
                  {next ? ` · ${untilText(next)}` : ''}
                  {scopeOf(a) === 'family' ? ` · set by ${whoSet(a)}` : ''}
                  {a.mission === 'photo' ? ' · 📷 photo' : a.mission === 'normal' ? ' · normal' : ' · strict'}
                  {` · ♪ ${a.tone === 'custom' ? a.customToneName ?? 'My tone' : TONES.find((t) => t.id === (a.tone ?? 'classic'))?.name}`}
                </Text>
              </View>
              <TouchableOpacity
                onPress={() =>
                  confirm(
                    scopeOf(a) === 'family' ? 'Delete for the whole family?' : 'Delete alarm?',
                    `${time} ${ampm} ${a.label}`.trim(),
                    () => remove(a.id).catch(showError)
                  )
                }
                style={styles.trash}
                hitSlop={8}
              >
                <Trash2 size={17} color={MUTED} />
              </TouchableOpacity>
              <Switch
                value={a.enabled}
                onValueChange={(v) => toggle(a.id, v).catch(showError)}
                trackColor={{ false: FAINT, true: ACCENT }}
                thumbColor={a.enabled ? ACCENT_2 : '#ccc'}
              />
            </TouchableOpacity>
          );
        })}
      </ScrollView>

      {editing && (
        <AlarmEditor
          alarm={editing === 'new' ? null : editing}
          defaultScope={familyId ? tab : 'personal'}
          familyId={familyId}
          userId={myId}
          onClose={() => setEditing(null)}
        />
      )}
    </LinearGradient>
  );
}

function Stepper({ value, onChange, min, max, pad = true }: { value: number; onChange: (v: number) => void; min: number; max: number; pad?: boolean }) {
  const span = max - min + 1;
  const step = (d: number) => onChange((((value - min + d) % span) + span) % span + min);
  return (
    <View style={styles.stepper}>
      <TouchableOpacity onPress={() => step(1)} style={styles.stepBtn} hitSlop={6}>
        <ChevronUp size={22} color={INK} />
      </TouchableOpacity>
      <Text style={styles.stepValue}>{pad ? String(value).padStart(2, '0') : value}</Text>
      <TouchableOpacity onPress={() => step(-1)} style={styles.stepBtn} hitSlop={6}>
        <ChevronDown size={22} color={INK} />
      </TouchableOpacity>
    </View>
  );
}

function AlarmEditor({
  alarm,
  defaultScope,
  familyId,
  userId,
  onClose,
}: {
  alarm: Alarm | null;
  defaultScope: AlarmScope;
  familyId: string | null;
  userId: string | null;
  onClose: () => void;
}) {
  const [scope, setScope] = useState<AlarmScope>(alarm ? scopeOf(alarm) : defaultScope);
  const save = useAlarmStore((s) => s.save);
  const init = (() => {
    if (alarm) return { h: alarm.hour, m: alarm.minute };
    const d = new Date(Date.now() + 60 * 60 * 1000);
    return { h: d.getHours(), m: Math.floor(d.getMinutes() / 5) * 5 };
  })();
  const [hour12, setHour12] = useState(init.h % 12 || 12);
  const [minute, setMinute] = useState(init.m);
  const [pm, setPm] = useState(init.h >= 12);
  const [days, setDays] = useState<number[]>(alarm?.days ?? []);
  const [label, setLabel] = useState(alarm?.label ?? '');
  const [keyword, setKeyword] = useState(alarm?.keyword ?? '');
  const [busy, setBusy] = useState(false);
  const [tone, setTone] = useState<ToneId>(alarm?.tone ?? 'classic');
  const [custom, setCustom] = useState<{ uri: string; name: string } | null>(
    alarm?.customToneUri ? { uri: alarm.customToneUri, name: alarm.customToneName ?? 'My tone' } : null
  );
  const preview = useTonePreview();
  const sheetRef = useRef<View>(null);
  const kbLift = useKeyboardOverlap(sheetRef);
  const { height: winH } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [mission, setMission] = useState<AlarmMission>(alarm?.mission ?? 'keyword');
  const [snoozeMinutes, setSnoozeMinutes] = useState<number>(alarm?.snoozeMinutes ?? 10);
  const [photoRef, setPhotoRef] = useState<PhotoSignature | null>(alarm?.photoRef ?? null);
  const [photoThumb, setPhotoThumb] = useState<string | null>(alarm?.photoPreview ?? null);
  const [photoBusy, setPhotoBusy] = useState(false);
  useEffect(() => {
    if (scope === 'family' && mission === 'photo') setMission('keyword');
  }, [scope, mission]);

  const takeReference = async () => {
    try {
      const uri = await takeMissionPhoto();
      if (!uri) return;
      setPhotoBusy(true);
      const sig = await photoSignature(uri);
      if (sig.detail < 14) throw new Error('That photo is too dark or plain. Pick a spot with some detail (a sink, a door, a poster) and good light.');
      setPhotoRef(sig);
      setPhotoThumb(await photoPreview(uri));
    } catch (e) {
      showError(e);
    } finally {
      setPhotoBusy(false);
    }
  };
  const photoOk = mission !== 'photo' || !!photoRef;
  // Your own file only lives on this phone, so family alarms use built-in tones.
  useEffect(() => {
    if (scope === 'family' && tone === 'custom') setTone('classic');
  }, [scope, tone]);

  const chooseFile = async () => {
    try {
      const picked = await pickCustomTone();
      if (!picked) return;
      setCustom(picked);
      setTone('custom');
      preview.play('custom', { uri: picked.uri });
    } catch (e) {
      showError(e);
    }
  };

  const hour24 = (hour12 % 12) + (pm ? 12 : 0);
  const keyOk = mission === 'normal' || validKeyword(keyword);

  const onSave = async () => {
    if (!keyOk || !photoOk) return;
    setBusy(true);
    try {
      preview.stop();
      await save(
        {
          id: alarm?.id,
          scope,
          hour: hour24,
          minute,
          days,
          label,
          keyword,
          tone,
          customToneUri: tone === 'custom' ? custom?.uri ?? null : null,
          customToneName: tone === 'custom' ? custom?.name ?? null : null,
          mission,
          snoozeMinutes,
          photoRef: mission === 'photo' ? photoRef : null,
          photoPreview: mission === 'photo' ? photoThumb : null,
        },
        { familyId, userId }
      );
      onClose();
    } catch (e) {
      showError(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <View style={styles.sheetBackdrop}>
        <View
          ref={sheetRef}
          collapsable={false}
          style={[styles.sheet, kbLift > 0 && { marginBottom: kbLift, maxHeight: winH - kbLift - insets.top - 12, paddingBottom: 16 }]}
        >
          <KeyboardScrollView contentContainerStyle={{ gap: 18 }} keyboardSpace={false}>
            <Text style={styles.sheetTitle}>{alarm ? 'Edit alarm' : 'New alarm'}</Text>
            <ScopeSwitch value={scope} onChange={setScope} familyDisabled={!familyId} />
            {scope === 'family' && (
              <Text style={styles.scopeNote}>Rings on every family member's phone. Needs internet to save; then it works offline.</Text>
            )}

            <View style={styles.timeRow}>
              <Stepper value={hour12} min={1} max={12} pad={false} onChange={setHour12} />
              <Text style={styles.colon}>:</Text>
              <Stepper value={minute} min={0} max={59} onChange={setMinute} />
              <View style={styles.ampmCol}>
                {(['AM', 'PM'] as const).map((p) => {
                  const on = (p === 'PM') === pm;
                  return (
                    <TouchableOpacity key={p} onPress={() => setPm(p === 'PM')} style={[styles.ampmBtn, on && styles.ampmOn]}>
                      <Text style={[styles.ampmText, on && styles.ampmTextOn]}>{p}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>

            <View>
              <Text style={styles.fieldLabel}>Repeat {days.length ? '' : '(none = rings once)'}</Text>
              <View style={styles.daysRow}>
                {DAY_SHORT.map((d, i) => {
                  const on = days.includes(i);
                  return (
                    <TouchableOpacity
                      key={d}
                      onPress={() => setDays(on ? days.filter((x) => x !== i) : [...days, i])}
                      style={[styles.day, on && styles.dayOn]}
                    >
                      <Text style={[styles.dayText, on && styles.dayTextOn]}>{d[0]}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>

            <View>
              <Text style={styles.fieldLabel}>Label</Text>
              <TextInput
                value={label}
                onChangeText={setLabel}
                placeholder="Wake up, Medicine, Gym…"
                placeholderTextColor="rgba(244,246,251,0.3)"
                style={styles.input}
                maxLength={40}
              />
            </View>

            <View>
              <Text style={styles.fieldLabel}>Alarm tone</Text>
              <View style={styles.toneGrid}>
                {TONES.map((t) => {
                  const on = tone === t.id;
                  const isPlaying = preview.playing === t.id;
                  return (
                    <TouchableOpacity key={t.id} onPress={() => setTone(t.id)} style={[styles.tone, on && styles.toneOn]}>
                      <Music size={14} color={on ? '#1A0E06' : MUTED} />
                      <Text style={[styles.toneText, on && styles.toneTextOn]}>{t.name}</Text>
                      <TouchableOpacity
                        hitSlop={8}
                        onPress={() => (isPlaying ? preview.stop() : preview.play(t.id, toneSource(t.id)))}
                        style={[styles.tonePlay, on && { backgroundColor: 'rgba(0,0,0,0.12)' }]}
                      >
                        {isPlaying ? <Pause size={12} color={on ? '#1A0E06' : INK} /> : <Play size={12} color={on ? '#1A0E06' : INK} />}
                      </TouchableOpacity>
                    </TouchableOpacity>
                  );
                })}
              </View>
              {scope === 'personal' ? (
                <TouchableOpacity
                  onPress={() => (custom && tone !== 'custom' ? setTone('custom') : chooseFile())}
                  style={[styles.customTone, tone === 'custom' && styles.toneOn]}
                >
                  <FolderOpen size={16} color={tone === 'custom' ? '#1A0E06' : ACCENT_2} />
                  <Text numberOfLines={1} style={[styles.toneText, { flex: 1 }, tone === 'custom' && styles.toneTextOn]}>
                    {custom ? custom.name : 'Choose your own audio file…'}
                  </Text>
                  {custom && (
                    <TouchableOpacity hitSlop={8} onPress={chooseFile}>
                      <Text style={[styles.changeText, tone === 'custom' && { color: '#1A0E06' }]}>Change</Text>
                    </TouchableOpacity>
                  )}
                </TouchableOpacity>
              ) : (
                <Text style={styles.keyHint}>Family alarms use a built-in tone so it rings the same on every phone.</Text>
              )}
              {tone === 'custom' && Platform.OS !== 'web' && (
                <Text style={styles.keyHint}>Your file plays on the alarm screen. If the app is closed, the alert rings with Classic until you open it.</Text>
              )}
            </View>

            <View>
              <Text style={styles.fieldLabel}>Stop by</Text>
              <View style={styles.scopeRow}>
                {(['normal', 'keyword', 'photo'] as const).map((m) => {
                  const on = mission === m;
                  const disabled = m === 'photo' && scope === 'family';
                  const Icon = m === 'normal' ? Bell : m === 'keyword' ? KeyRound : Camera;
                  return (
                    <TouchableOpacity
                      key={m}
                      disabled={disabled}
                      onPress={() => setMission(m)}
                      style={[styles.scopeBtn, on && styles.scopeOn, disabled && { opacity: 0.4 }]}
                    >
                      <Icon size={15} color={on ? '#1A0E06' : MUTED} />
                      <Text style={[styles.scopeText, on && styles.scopeTextOn]}>{m === 'normal' ? 'Normal' : m === 'keyword' ? 'Keyword' : 'Photo'}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
              {mission === 'normal' ? (
                <>
                  <Text style={styles.keyHint}>Not strict: tap Stop or Snooze, on the alarm screen or right on the notification.</Text>
                  <Text style={[styles.fieldLabel, { marginTop: 12 }]}>Snooze for</Text>
                  <View style={styles.scopeRow}>
                    {SNOOZE_CHOICES.map((n) => (
                      <TouchableOpacity key={n} onPress={() => setSnoozeMinutes(n)} style={[styles.scopeBtn, snoozeMinutes === n && styles.scopeOn]}>
                        <Text style={[styles.scopeText, snoozeMinutes === n && styles.scopeTextOn]}>{n} min</Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                </>
              ) : mission === 'keyword' ? (
                <Text style={styles.keyHint}>Strict: keeps ringing until the keyword is typed exactly.</Text>
              ) : null}
              {scope === 'family' && mission === 'photo' && <Text style={styles.keyHint}>Photo mission is for personal alarms (each home has its own spot).</Text>}
              {mission === 'photo' && (
                <View style={styles.photoBox}>
                  {photoThumb ? (
                    <Image source={{ uri: photoThumb }} style={styles.photoThumb} />
                  ) : (
                    <View style={[styles.photoThumb, styles.photoEmpty]}>
                      <Camera size={26} color={MUTED} />
                    </View>
                  )}
                  <View style={{ flex: 1, gap: 8 }}>
                    <Text style={styles.photoHelp}>
                      Take a photo of a spot away from your bed (bathroom sink, front door). To stop the alarm you must photograph the same spot.
                    </Text>
                    <TouchableOpacity onPress={takeReference} disabled={photoBusy} style={styles.randomBtn}>
                      {photoBusy ? <ActivityIndicator size="small" color={INK} /> : <Camera size={14} color={INK} />}
                      <Text style={styles.randomText}>{photoRef ? 'Retake reference' : 'Take reference photo'}</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              )}
            </View>

            {mission !== 'normal' && (
            <View>
              <View style={styles.keyHead}>
                <KeyRound size={14} color={ACCENT_2} />
                <Text style={[styles.fieldLabel, { marginBottom: 0, flex: 1 }]}>
                  {mission === 'photo' ? 'Backup keyword' : 'Stop keyword'} ({KEYWORD_LENGTH} characters)
                </Text>
                <TouchableOpacity onPress={() => setKeyword(randomKeyword())} style={styles.randomBtn}>
                  <Dices size={14} color={INK} />
                  <Text style={styles.randomText}>Random</Text>
                </TouchableOpacity>
              </View>
              <TextInput
                value={keyword}
                onChangeText={(v) => setKeyword(v.replace(/\s/g, '').slice(0, KEYWORD_LENGTH))}
                placeholder="e.g. Wake2Rise!"
                placeholderTextColor="rgba(244,246,251,0.3)"
                autoCapitalize="none"
                autoCorrect={false}
                spellCheck={false}
                maxLength={KEYWORD_LENGTH}
                style={[styles.input, styles.keyInput, keyword.length > 0 && !keyOk && styles.inputBad]}
              />
              <Text style={[styles.keyHint, keyOk && { color: '#3DDC97' }]}>
                {keyOk
                  ? mission === 'photo'
                    ? '✓ Unlocks only after 3 photos that don\'t match.'
                    : '✓ The alarm will keep ringing until these exact characters are typed.'
                  : `${keyword.length}/${KEYWORD_LENGTH}: needs exactly ${KEYWORD_LENGTH} characters, no spaces.`}
              </Text>
            </View>
            )}

            <View style={styles.sheetActions}>
              <TouchableOpacity onPress={onClose} style={styles.cancelBtn}>
                <Text style={styles.cancelText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={onSave} disabled={!keyOk || !photoOk || busy} style={{ flex: 1, opacity: keyOk && photoOk && !busy ? 1 : 0.4 }}>
                <LinearGradient colors={[ACCENT_2, ACCENT]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.saveBtn}>
                  <Text style={styles.saveText}>{busy ? 'Saving…' : 'Save alarm'}</Text>
                </LinearGradient>
              </TouchableOpacity>
            </View>
          </KeyboardScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingTop: 52, paddingHorizontal: 14, paddingBottom: 8 },
  headerTitle: { color: INK, fontSize: 18, fontFamily: typography.fontFamilyBold },
  iconBtn: { width: 40, height: 40, borderRadius: 20, backgroundColor: FAINT, alignItems: 'center', justifyContent: 'center' },
  content: { padding: 16, gap: 12, paddingBottom: 40 },
  hero: { flexDirection: 'row', gap: 12, alignItems: 'center', padding: 16, borderRadius: 20, backgroundColor: 'rgba(255,200,87,0.08)', borderWidth: 1, borderColor: 'rgba(255,200,87,0.18)' },
  heroTitle: { color: INK, fontSize: 15, fontFamily: typography.fontFamilyBold },
  heroSub: { color: MUTED, fontSize: 12.5, fontFamily: typography.fontFamilyRegular, marginTop: 3 },
  offline: { flexDirection: 'row', gap: 8, alignItems: 'center', paddingHorizontal: 4 },
  offlineText: { color: MUTED, fontSize: 12, fontFamily: typography.fontFamilyRegular, flex: 1 },
  empty: { alignItems: 'center', gap: 8, paddingVertical: 40, borderRadius: 20, borderWidth: 1.5, borderStyle: 'dashed', borderColor: 'rgba(255,138,76,0.4)' },
  emptyText: { color: INK, fontFamily: typography.fontFamilyMedium, fontSize: 15 },
  card: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 16, borderRadius: 20, backgroundColor: 'rgba(255,255,255,0.06)' },
  cardTime: { color: INK, fontSize: 34, fontFamily: typography.fontFamilyBold, letterSpacing: -1 },
  cardAmpm: { color: MUTED, fontSize: 15, fontFamily: typography.fontFamilyMedium, letterSpacing: 0 },
  cardMeta: { color: MUTED, fontSize: 12.5, fontFamily: typography.fontFamilyRegular, marginTop: 2 },
  trash: { padding: 6 },
  scopeRow: { flexDirection: 'row', backgroundColor: FAINT, borderRadius: 14, padding: 4, gap: 4 },
  scopeBtn: { flex: 1, flexDirection: 'row', gap: 6, alignItems: 'center', justifyContent: 'center', height: 38, borderRadius: 11 },
  scopeOn: { backgroundColor: ACCENT_2 },
  scopeText: { color: MUTED, fontFamily: typography.fontFamilyBold, fontSize: 13.5 },
  scopeTextOn: { color: '#1A0E06' },
  scopeNote: { color: MUTED, fontSize: 12, fontFamily: typography.fontFamilyRegular, paddingHorizontal: 4 },
  sheetBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.55)', justifyContent: 'flex-end' },
  sheet: { maxHeight: '92%', backgroundColor: '#151C36', borderTopLeftRadius: 28, borderTopRightRadius: 28, padding: 20, paddingBottom: 30 },
  sheetTitle: { color: INK, fontSize: 18, fontFamily: typography.fontFamilyBold, textAlign: 'center' },
  timeRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 },
  stepper: { alignItems: 'center', width: 78 },
  stepBtn: { width: 44, height: 34, alignItems: 'center', justifyContent: 'center', borderRadius: 12, backgroundColor: FAINT },
  stepValue: { color: INK, fontSize: 48, fontFamily: typography.fontFamilyBold, marginVertical: 2 },
  colon: { color: MUTED, fontSize: 44, fontFamily: typography.fontFamilyBold, marginBottom: 6 },
  ampmCol: { gap: 6, marginLeft: 8 },
  ampmBtn: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 10, backgroundColor: FAINT },
  ampmOn: { backgroundColor: ACCENT },
  ampmText: { color: MUTED, fontFamily: typography.fontFamilyBold, fontSize: 13 },
  ampmTextOn: { color: '#1A0E06' },
  fieldLabel: { color: MUTED, fontSize: 12.5, fontFamily: typography.fontFamilyMedium, marginBottom: 8 },
  daysRow: { flexDirection: 'row', justifyContent: 'space-between' },
  day: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: FAINT },
  dayOn: { backgroundColor: ACCENT },
  dayText: { color: MUTED, fontFamily: typography.fontFamilyBold },
  dayTextOn: { color: '#1A0E06' },
  input: { height: 48, borderRadius: 14, backgroundColor: 'rgba(255,255,255,0.07)', color: INK, paddingHorizontal: 14, fontSize: 15, fontFamily: typography.fontFamilyRegular },
  keyInput: { fontFamily: MONO, letterSpacing: 3, fontSize: 18, textAlign: 'center' },
  inputBad: { borderWidth: 1.5, borderColor: '#FF8A80' },
  keyHead: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 8 },
  randomBtn: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 10, backgroundColor: FAINT },
  randomText: { color: INK, fontSize: 12, fontFamily: typography.fontFamilyMedium },
  toneGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  tone: { flexDirection: 'row', alignItems: 'center', gap: 7, paddingLeft: 12, paddingRight: 6, height: 40, borderRadius: 12, backgroundColor: FAINT, width: '48%' },
  toneOn: { backgroundColor: ACCENT_2 },
  toneText: { color: INK, fontFamily: typography.fontFamilyMedium, fontSize: 13.5, flex: 1 },
  toneTextOn: { color: '#1A0E06' },
  tonePlay: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.08)' },
  customTone: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 8, paddingHorizontal: 12, height: 44, borderRadius: 12, backgroundColor: FAINT },
  changeText: { color: ACCENT_2, fontFamily: typography.fontFamilyBold, fontSize: 12.5 },
  photoBox: { flexDirection: 'row', gap: 12, marginTop: 10, padding: 10, borderRadius: 14, backgroundColor: 'rgba(255,255,255,0.05)', alignItems: 'center' },
  photoThumb: { width: 84, height: 84, borderRadius: 12 },
  photoEmpty: { backgroundColor: FAINT, alignItems: 'center', justifyContent: 'center' },
  photoHelp: { color: MUTED, fontSize: 12, fontFamily: typography.fontFamilyRegular },
  keyHint: { color: MUTED, fontSize: 12, fontFamily: typography.fontFamilyRegular, marginTop: 6 },
  sheetActions: { flexDirection: 'row', gap: 10, marginTop: 4 },
  cancelBtn: { paddingHorizontal: 20, height: 50, borderRadius: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: FAINT },
  cancelText: { color: INK, fontFamily: typography.fontFamilyMedium },
  saveBtn: { height: 50, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  saveText: { color: '#1A0E06', fontFamily: typography.fontFamilyBold, fontSize: 15 },
});
