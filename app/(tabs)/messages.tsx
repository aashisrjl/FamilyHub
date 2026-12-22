import { useCallback, useEffect, useMemo, useRef, useState, memo } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Image,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import * as ImagePicker from 'expo-image-picker';
import * as Haptics from 'expo-haptics';
import { Camera, Image as ImageIcon, Mic, Pause, Play, RotateCw, Send, Trash2, Users, X } from 'lucide-react-native';
import { useAuthStore } from '@/lib/auth-store';
import { useFamilyStore } from '@/lib/family-store';
import { supabase } from '@/lib/supabase';
import { colors, radius, spacing, typography } from '@/lib/theme';
import { formatDuration, formatTime } from '@/lib/helpers';
import { LinkedText } from '@/components/LinkedText';
import { Avatar } from '@/components/Avatar';
import { useAudioPlayer, useVoiceRecorder } from '@/lib/audio-utils';
import {
  cachedMediaUrl,
  convoKeyFor,
  deleteChatMedia,
  getMediaUrl,
  messagePreview,
  newId,
  uploadChatMedia,
  useChatStore,
  type ConvoKey,
} from '@/lib/chat';
import { notifyFamily } from '@/lib/push-notifications';
import type { Message } from '@/lib/types';

type Status = 'sending' | 'failed';
type ChatMessage = Message & {
  _status?: Status;
  /** Local file for a photo/voice note that's still uploading (or failed). */
  _localUri?: string;
  _mime?: string;
};

const PAGE = 50;
/** Conversations stay cached while the app is open, so switching is instant. */
const convoCache = new Map<ConvoKey, { items: ChatMessage[]; hasMore: boolean }>();
let cacheScope = '';

const sameDay = (a: string, b: string) => new Date(a).toDateString() === new Date(b).toDateString();
function dayLabel(iso: string) {
  const d = new Date(iso);
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return 'Today';
  if (d.toDateString() === yesterday.toDateString()) return 'Yesterday';
  return d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
}

export default function MessagesScreen() {
  const params = useLocalSearchParams<{ directMemberId?: string }>();
  const { user, profile } = useAuthStore();
  const { family, members } = useFamilyStore();
  const { unread, setActive } = useChatStore();

  const [convo, setConvo] = useState<ConvoKey>('family');
  const [items, setItems] = useState<ChatMessage[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [input, setInput] = useState('');
  const [preview, setPreview] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const recorder = useVoiceRecorder();
  const player = useAudioPlayer();
  const convoRef = useRef(convo);
  convoRef.current = convo;

  const myId = user?.id ?? '';
  // Cache belongs to one user in one family.
  const scope = `${myId}:${family?.id ?? ''}`;
  if (cacheScope !== scope) {
    convoCache.clear();
    cacheScope = scope;
  }
  const others = useMemo(() => members.filter((m) => m.id !== myId), [members, myId]);
  const memberIndex = useCallback((id: string) => Math.max(0, members.findIndex((m) => m.id === id)), [members]);
  const nameOf = useCallback(
    (id: string) => (id === myId ? 'You' : members.find((m) => m.id === id)?.display_name ?? 'Family member'),
    [members, myId]
  );
  const partner = convo === 'family' ? null : members.find((m) => m.id === convo) ?? null;

  useEffect(() => {
    if (params.directMemberId) setConvo(params.directMemberId);
  }, [params.directMemberId]);

  // Tell the unread tracker which conversation is on screen.
  useFocusEffect(
    useCallback(() => {
      setActive(convo);
      return () => setActive(null);
    }, [convo, setActive])
  );

  const belongs = useCallback(
    (m: Pick<Message, 'sender_id' | 'recipient_id'>, key: ConvoKey) => convoKeyFor(m, myId) === key,
    [myId]
  );

  const commit = useCallback((key: ConvoKey, next: ChatMessage[], more?: boolean) => {
    const prev = convoCache.get(key);
    convoCache.set(key, { items: next, hasMore: more ?? prev?.hasMore ?? false });
    if (convoRef.current === key) {
      setItems(next);
      if (more !== undefined) setHasMore(more);
    }
  }, []);

  const query = useCallback(
    (key: ConvoKey) => {
      let q = supabase
        .from('messages')
        .select('id, family_id, sender_id, recipient_id, text, media_url, media_type, duration_seconds, created_at')
        .eq('family_id', family!.id)
        .order('created_at', { ascending: false })
        .limit(PAGE);
      q =
        key === 'family'
          ? q.is('recipient_id', null)
          : q.or(`and(sender_id.eq.${myId},recipient_id.eq.${key}),and(sender_id.eq.${key},recipient_id.eq.${myId})`);
      return q;
    },
    [family, myId]
  );

  // Load (newest first) whenever the conversation changes; show cache instantly.
  useEffect(() => {
    if (!family || !myId) return;
    const key = convo;
    const cached = convoCache.get(key);
    setItems(cached?.items ?? []);
    setHasMore(cached?.hasMore ?? false);
    setLoading(!cached);
    let cancelled = false;
    query(key).then(({ data }) => {
      if (cancelled) return;
      const fresh = (data as Message[]) ?? [];
      const local = (convoCache.get(key)?.items ?? []).filter((m) => m._status);
      const ids = new Set(fresh.map((m) => m.id));
      commit(key, [...local.filter((m) => !ids.has(m.id)), ...fresh], fresh.length === PAGE);
      setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [convo, family?.id, myId, query, commit]);

  const loadOlder = async () => {
    if (!family || !hasMore || loadingOlder || items.length === 0) return;
    const key = convo;
    setLoadingOlder(true);
    const oldest = items[items.length - 1].created_at;
    const { data } = await query(key).lt('created_at', oldest);
    const older = (data as Message[]) ?? [];
    const current = convoCache.get(key)?.items ?? items;
    commit(key, [...current, ...older], older.length === PAGE);
    setLoadingOlder(false);
  };

  // Live updates for every conversation in this family.
  useEffect(() => {
    if (!family || !myId) return;
    const channel = supabase
      .channel(`chat-${family.id}-${myId}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'messages', filter: `family_id=eq.${family.id}` },
        (payload) => {
          const m = payload.new as Message;
          if (m.recipient_id && m.recipient_id !== myId && m.sender_id !== myId) return;
          const key = convoKeyFor(m, myId);
          const cached = convoCache.get(key);
          if (!cached) return; // loaded fresh when opened
          const exists = cached.items.some((x) => x.id === m.id);
          const next = exists
            ? cached.items.map((x) => (x.id === m.id ? { ...m, _localUri: x._localUri } : x))
            : [m, ...cached.items];
          commit(key, next);
        }
      )
      .on(
        'postgres_changes',
        { event: 'DELETE', schema: 'public', table: 'messages', filter: `family_id=eq.${family.id}` },
        (payload) => {
          const id = (payload.old as { id?: string })?.id;
          if (!id) return;
          convoCache.forEach((v, key) => {
            if (v.items.some((x) => x.id === id)) commit(key, v.items.filter((x) => x.id !== id));
          });
        }
      )
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [family?.id, myId, commit]);

  // ---------- Sending ----------

  const patch = (key: ConvoKey, id: string, change: Partial<ChatMessage>) => {
    const cur = convoCache.get(key)?.items ?? [];
    commit(key, cur.map((m) => (m.id === id ? { ...m, ...change } : m)));
  };

  const pushAlert = (key: ConvoKey, m: Pick<Message, 'text' | 'media_type'>) => {
    const me = profile?.display_name ?? 'Family member';
    notifyFamily({
      title: key === 'family' ? `${me} · ${family?.name ?? 'Family'}` : me,
      body: messagePreview(m),
      kind: 'message',
      targetIds: key === 'family' ? undefined : [key],
      data: { type: 'message', convo: key === 'family' ? 'family' : myId },
    });
  };

  /** Uploads media if needed, then inserts the row. Safe to call again to retry. */
  const deliver = async (key: ConvoKey, msg: ChatMessage) => {
    if (!family) return;
    patch(key, msg.id, { _status: 'sending' });
    try {
      let mediaPath = msg.media_url;
      if (msg._localUri && !mediaPath && msg.media_type) {
        mediaPath = await uploadChatMedia(
          family.id,
          msg._localUri,
          msg.media_type === 'image' ? 'image' : 'audio',
          msg._mime ?? (msg.media_type === 'image' ? 'image/jpeg' : 'audio/mp4')
        );
        patch(key, msg.id, { media_url: mediaPath });
      }
      const { error } = await supabase.from('messages').insert({
        id: msg.id,
        family_id: family.id,
        sender_id: myId,
        recipient_id: key === 'family' ? null : key,
        text: msg.text,
        media_url: mediaPath,
        media_type: msg.media_type,
        duration_seconds: msg.duration_seconds,
      });
      if (error && !/duplicate key/i.test(error.message)) throw new Error(error.message);
      patch(key, msg.id, { _status: undefined });
      pushAlert(key, msg);
    } catch {
      patch(key, msg.id, { _status: 'failed' });
    }
  };

  const queue = (partial: Pick<ChatMessage, 'text' | 'media_type' | 'duration_seconds' | '_localUri' | '_mime'>) => {
    if (!family || !myId) return;
    const key = convo;
    const msg: ChatMessage = {
      id: newId(),
      family_id: family.id,
      sender_id: myId,
      recipient_id: key === 'family' ? null : key,
      media_url: null,
      created_at: new Date().toISOString(),
      _status: 'sending',
      ...partial,
    };
    commit(key, [msg, ...(convoCache.get(key)?.items ?? [])]);
    deliver(key, msg);
  };

  const sendText = () => {
    const text = input.trim();
    if (!text) return;
    setInput('');
    queue({ text, media_type: null, duration_seconds: null });
  };

  const pickPhoto = async (source: 'camera' | 'library') => {
    setNotice(null);
    try {
      if (source === 'camera') {
        const perm = await ImagePicker.requestCameraPermissionsAsync();
        if (!perm.granted) {
          setNotice('Allow camera access to take a photo.');
          return;
        }
      }
      const opts: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 0.6, exif: false };
      const result =
        source === 'camera' ? await ImagePicker.launchCameraAsync(opts) : await ImagePicker.launchImageLibraryAsync(opts);
      if (result.canceled || !result.assets?.[0]) return;
      const asset = result.assets[0];
      queue({ text: null, media_type: 'image', duration_seconds: null, _localUri: asset.uri, _mime: asset.mimeType ?? 'image/jpeg' });
    } catch {
      setNotice('Could not open photos.');
    }
  };

  const startVoice = async () => {
    setNotice(null);
    const ok = await recorder.startRecording();
    if (ok && Platform.OS !== 'web') Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  };

  const sendVoice = async () => {
    const rec = await recorder.stopRecording();
    if (!rec) return;
    queue({ text: null, media_type: 'audio', duration_seconds: rec.duration, _localUri: rec.uri, _mime: rec.mimeType });
  };

  useEffect(() => {
    if (recorder.error) setNotice(recorder.error);
  }, [recorder.error]);

  const removeMessage = (m: ChatMessage) => {
    const go = async () => {
      const key = convo;
      commit(key, (convoCache.get(key)?.items ?? []).filter((x) => x.id !== m.id));
      if (m._status === 'failed' && !m.media_url) return;
      await supabase.from('messages').delete().eq('id', m.id);
      if (m.media_url) deleteChatMedia(m.media_url);
    };
    if (Platform.OS === 'web') {
      // eslint-disable-next-line no-alert
      if (window.confirm('Delete this message for everyone?')) go();
    } else {
      Alert.alert('Delete message?', 'It will be removed for everyone.', [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Delete', style: 'destructive', onPress: go },
      ]);
    }
  };

  // ---------- Render ----------

  const renderItem = ({ item, index }: { item: ChatMessage; index: number }) => {
    const older = items[index + 1];
    const newer = items[index - 1];
    const mine = item.sender_id === myId;
    const showDay = !older || !sameDay(older.created_at, item.created_at);
    const firstOfGroup = showDay || older?.sender_id !== item.sender_id;
    const lastOfGroup = !newer || newer.sender_id !== item.sender_id || !sameDay(newer.created_at, item.created_at);
    return (
      <View>
        {showDay && (
          <View style={styles.dayWrap}>
            <Text style={styles.dayText}>{dayLabel(item.created_at)}</Text>
          </View>
        )}
        <Bubble
          m={item}
          mine={mine}
          showName={convo === 'family' && !mine && firstOfGroup}
          showAvatar={convo === 'family' && !mine && lastOfGroup}
          name={nameOf(item.sender_id)}
          colorIndex={memberIndex(item.sender_id)}
          tight={!lastOfGroup}
          playing={player.playingId === item.id}
          audioLoading={player.loadingId === item.id}
          progress={player.playingId === item.id ? player.progress : 0}
          onPlay={() => player.toggle(item.id, item.media_url ?? item._localUri ?? '')}
          onOpenImage={(url) => setPreview(url)}
          onRetry={() => deliver(convo, item)}
          onLongPress={mine ? () => removeMessage(item) : undefined}
        />
      </View>
    );
  };

  const recording = recorder.recordState === 'recording';

  if (!family) {
    return (
      <View style={[styles.container, styles.center]}>
        <Text style={styles.emptyTitle}>Join a family to chat</Text>
      </View>
    );
  }

  return (
    <KeyboardAvoidingView style={styles.container} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      {/* Header */}
      <View style={styles.header}>
        <Text style={styles.screenTitle}>Chat</Text>
        <Text style={styles.headerSub} numberOfLines={1}>
          {partner ? `Private chat with ${partner.display_name}` : `${family.name} · everyone`}
        </Text>
      </View>

      {/* Conversations */}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.convoRow} style={styles.convoScroll}>
        <ConvoChip label="Family" active={convo === 'family'} unread={unread.family} onPress={() => setConvo('family')}>
          <View style={[styles.groupIcon, convo === 'family' && styles.groupIconActive]}>
            <Users size={20} color={convo === 'family' ? colors.neutral[0] : colors.primary[600]} strokeWidth={2} />
          </View>
        </ConvoChip>
        {others.map((m) => (
          <ConvoChip
            key={m.id}
            label={m.display_name.split(' ')[0]}
            active={convo === m.id}
            unread={unread[m.id]}
            onPress={() => setConvo(m.id)}
          >
            <Avatar userId={m.id} name={m.display_name} size={40} status={m.status} colorIndex={memberIndex(m.id)} />
          </ConvoChip>
        ))}
      </ScrollView>

      {/* Messages */}
      <View style={styles.listWrap}>
        {loading && items.length === 0 ? (
          <View style={styles.center}>
            <ActivityIndicator color={colors.primary[500]} />
          </View>
        ) : items.length === 0 ? (
          <View style={styles.center}>
            <Text style={styles.emptyTitle}>No messages yet</Text>
            <Text style={styles.emptySub}>
              {partner ? `Say hi to ${partner.display_name}` : 'Start the family conversation'}
            </Text>
          </View>
        ) : (
          <FlatList
            inverted
            data={items}
            keyExtractor={(m) => m.id}
            renderItem={renderItem}
            contentContainerStyle={styles.listContent}
            onEndReached={loadOlder}
            onEndReachedThreshold={0.3}
            keyboardShouldPersistTaps="handled"
            initialNumToRender={20}
            windowSize={11}
            ListFooterComponent={loadingOlder ? <ActivityIndicator style={{ margin: spacing.md }} color={colors.neutral[400]} /> : null}
          />
        )}
      </View>

      {notice && (
        <TouchableOpacity style={styles.notice} onPress={() => setNotice(null)}>
          <Text style={styles.noticeText}>{notice}</Text>
          <X size={14} color={colors.neutral[600]} />
        </TouchableOpacity>
      )}

      {/* Composer */}
      {recording ? (
        <View style={styles.composer}>
          <TouchableOpacity onPress={() => recorder.cancelRecording()} style={styles.iconBtn} hitSlop={8}>
            <Trash2 size={22} color={colors.error[500]} strokeWidth={2} />
          </TouchableOpacity>
          <View style={styles.recBar}>
            <View style={styles.recDot} />
            <Text style={styles.recText}>Recording  {formatDuration(recorder.recordSeconds)}</Text>
          </View>
          <TouchableOpacity onPress={sendVoice} style={styles.sendBtn}>
            <Send size={20} color={colors.neutral[0]} strokeWidth={2} />
          </TouchableOpacity>
        </View>
      ) : (
        <View style={styles.composer}>
          {Platform.OS !== 'web' && (
            <TouchableOpacity onPress={() => pickPhoto('camera')} style={styles.iconBtn} hitSlop={6}>
              <Camera size={22} color={colors.neutral[500]} strokeWidth={2} />
            </TouchableOpacity>
          )}
          <TouchableOpacity onPress={() => pickPhoto('library')} style={styles.iconBtn} hitSlop={6}>
            <ImageIcon size={22} color={colors.neutral[500]} strokeWidth={2} />
          </TouchableOpacity>
          <TextInput
            style={styles.input}
            placeholder="Message"
            placeholderTextColor={colors.neutral[400]}
            value={input}
            onChangeText={setInput}
            multiline
            maxLength={2000}
            onKeyPress={(e) => {
              // Enter sends on web; Shift+Enter adds a new line.
              const ne = e.nativeEvent as unknown as { key: string; shiftKey?: boolean };
              if (Platform.OS === 'web' && ne.key === 'Enter' && !ne.shiftKey) {
                (e as unknown as { preventDefault: () => void }).preventDefault();
                sendText();
              }
            }}
          />
          {input.trim() ? (
            <TouchableOpacity onPress={sendText} style={styles.sendBtn}>
              <Send size={20} color={colors.neutral[0]} strokeWidth={2} />
            </TouchableOpacity>
          ) : (
            <TouchableOpacity onPress={startVoice} style={styles.micBtn}>
              <Mic size={22} color={colors.neutral[0]} strokeWidth={2} />
            </TouchableOpacity>
          )}
        </View>
      )}

      {/* Full-screen photo */}
      <Modal visible={!!preview} transparent animationType="fade" onRequestClose={() => setPreview(null)}>
        <Pressable style={styles.previewOverlay} onPress={() => setPreview(null)}>
          {preview && <Image source={{ uri: preview }} style={styles.previewImage} resizeMode="contain" />}
          <TouchableOpacity style={styles.previewClose} onPress={() => setPreview(null)}>
            <X size={26} color={colors.neutral[0]} strokeWidth={2} />
          </TouchableOpacity>
        </Pressable>
      </Modal>
    </KeyboardAvoidingView>
  );
}

function ConvoChip({
  label,
  active,
  unread,
  onPress,
  children,
}: {
  label: string;
  active: boolean;
  unread?: number;
  onPress: () => void;
  children: React.ReactNode;
}) {
  return (
    <TouchableOpacity style={styles.chip} onPress={onPress} activeOpacity={0.7}>
      <View style={[styles.chipRing, active && styles.chipRingActive]}>{children}</View>
      {!!unread && (
        <View style={styles.badge}>
          <Text style={styles.badgeText}>{unread > 9 ? '9+' : unread}</Text>
        </View>
      )}
      <Text style={[styles.chipLabel, active && styles.chipLabelActive]} numberOfLines={1}>
        {label}
      </Text>
    </TouchableOpacity>
  );
}

const Bubble = memo(function Bubble({
  m,
  mine,
  showName,
  showAvatar,
  name,
  colorIndex,
  tight,
  playing,
  audioLoading,
  progress,
  onPlay,
  onOpenImage,
  onRetry,
  onLongPress,
}: {
  m: ChatMessage;
  mine: boolean;
  showName: boolean;
  showAvatar: boolean;
  name: string;
  colorIndex: number;
  tight: boolean;
  playing: boolean;
  audioLoading: boolean;
  progress: number;
  onPlay: () => void;
  onOpenImage: (url: string) => void;
  onRetry: () => void;
  onLongPress?: () => void;
}) {
  const [imageUrl, setImageUrl] = useState<string | null>(
    m._localUri ?? (m.media_type === 'image' && m.media_url ? cachedMediaUrl(m.media_url) : null)
  );
  useEffect(() => {
    if (m.media_type !== 'image' || imageUrl || !m.media_url) return;
    let live = true;
    getMediaUrl(m.media_url).then((u) => live && u && setImageUrl(u));
    return () => {
      live = false;
    };
  }, [m.media_type, m.media_url, imageUrl]);

  const isImage = m.media_type === 'image';
  const fg = mine ? colors.neutral[0] : colors.neutral[900];

  return (
    <View style={[styles.row, mine ? styles.rowMine : styles.rowOther, tight && styles.rowTight]}>
      {!mine && (
        <View style={styles.avatarSlot}>{showAvatar && <Avatar userId={m.sender_id} name={name} size={28} colorIndex={colorIndex} />}</View>
      )}
      <Pressable
        onLongPress={onLongPress}
        delayLongPress={350}
        style={[
          styles.bubble,
          mine ? styles.bubbleMine : styles.bubbleOther,
          isImage && styles.bubbleImage,
          m._status === 'failed' && styles.bubbleFailed,
        ]}
      >
        {showName && <Text style={[styles.sender, isImage && styles.senderOnImage]}>{name}</Text>}

        {isImage && (
          <TouchableOpacity activeOpacity={0.9} onPress={() => imageUrl && onOpenImage(imageUrl)} onLongPress={onLongPress}>
            {imageUrl ? (
              <Image source={{ uri: imageUrl }} style={styles.photo} resizeMode="cover" />
            ) : (
              <View style={[styles.photo, styles.photoLoading]}>
                <ActivityIndicator color={colors.neutral[400]} />
              </View>
            )}
            {m._status === 'sending' && (
              <View style={styles.photoOverlay}>
                <ActivityIndicator color={colors.neutral[0]} />
              </View>
            )}
          </TouchableOpacity>
        )}

        {m.media_type === 'audio' && (
          <View style={styles.voice}>
            <TouchableOpacity onPress={onPlay} style={[styles.playBtn, mine && styles.playBtnMine]} disabled={audioLoading}>
              {audioLoading ? (
                <ActivityIndicator size="small" color={mine ? colors.primary[600] : colors.neutral[0]} />
              ) : playing ? (
                <Pause size={16} color={mine ? colors.primary[600] : colors.neutral[0]} fill={mine ? colors.primary[600] : colors.neutral[0]} />
              ) : (
                <Play size={16} color={mine ? colors.primary[600] : colors.neutral[0]} fill={mine ? colors.primary[600] : colors.neutral[0]} />
              )}
            </TouchableOpacity>
            <View style={[styles.track, mine && styles.trackMine]}>
              <View style={[styles.trackFill, mine && styles.trackFillMine, { width: `${Math.round(progress * 100)}%` }]} />
            </View>
            <Text style={[styles.voiceTime, { color: fg }]}>{formatDuration(m.duration_seconds ?? 0)}</Text>
          </View>
        )}

        {!m.media_type && !!m.text && <LinkedText text={m.text} style={[styles.text, { color: fg }]} />}
        {m.media_type === 'file' && <Text style={[styles.text, { color: fg }]}>📎 {m.text ?? 'File'}</Text>}

        <View style={[styles.meta, isImage && styles.metaOnImage]}>
          {m._status === 'failed' ? (
            <TouchableOpacity onPress={onRetry} style={styles.retry} hitSlop={8}>
              <RotateCw size={12} color={colors.error[500]} />
              <Text style={styles.retryText}>Not sent · Retry</Text>
            </TouchableOpacity>
          ) : (
            <Text style={[styles.time, mine && !isImage && styles.timeMine]}>
              {m._status === 'sending' ? 'Sending…' : formatTime(m.created_at)}
            </Text>
          )}
        </View>
      </Pressable>
    </View>
  );
});

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.neutral[50] },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.xl },
  header: {
    paddingTop: spacing.xl + spacing.md,
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.xs,
  },
  screenTitle: { fontSize: 28, lineHeight: 34, fontFamily: typography.fontFamilyBold, color: colors.neutral[900] },
  headerSub: { fontSize: 13, fontFamily: typography.fontFamilyRegular, color: colors.neutral[500] },

  convoScroll: { flexGrow: 0, borderBottomWidth: 1, borderBottomColor: colors.neutral[200] },
  convoRow: { paddingHorizontal: spacing.md, paddingVertical: spacing.sm, gap: spacing.sm },
  chip: { alignItems: 'center', width: 60 },
  chipRing: { padding: 2, borderRadius: 26, borderWidth: 2, borderColor: 'transparent' },
  chipRingActive: { borderColor: colors.primary[500] },
  groupIcon: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.primary[50],
    alignItems: 'center',
    justifyContent: 'center',
  },
  groupIconActive: { backgroundColor: colors.primary[500] },
  chipLabel: { marginTop: 2, fontSize: 11, fontFamily: typography.fontFamilyMedium, color: colors.neutral[500] },
  chipLabelActive: { color: colors.primary[700], fontFamily: typography.fontFamilyBold },
  badge: {
    position: 'absolute',
    top: 0,
    right: 6,
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    paddingHorizontal: 4,
    backgroundColor: colors.error[500],
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: colors.neutral[50],
  },
  badgeText: { fontSize: 10, color: colors.neutral[0], fontFamily: typography.fontFamilyBold },

  listWrap: { flex: 1 },
  listContent: { paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  emptyTitle: { fontSize: 17, fontFamily: typography.fontFamilyBold, color: colors.neutral[700] },
  emptySub: { marginTop: 4, fontSize: 14, fontFamily: typography.fontFamilyRegular, color: colors.neutral[500] },

  dayWrap: { alignItems: 'center', marginVertical: spacing.sm },
  dayText: {
    fontSize: 11,
    fontFamily: typography.fontFamilyMedium,
    color: colors.neutral[500],
    backgroundColor: colors.neutral[100],
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 10,
    overflow: 'hidden',
  },

  row: { flexDirection: 'row', alignItems: 'flex-end', marginBottom: 8 },
  rowTight: { marginBottom: 2 },
  rowMine: { justifyContent: 'flex-end' },
  rowOther: { justifyContent: 'flex-start' },
  avatarSlot: { width: 32 },
  bubble: { maxWidth: '78%', borderRadius: 18, paddingHorizontal: 12, paddingTop: 8, paddingBottom: 6 },
  bubbleMine: { backgroundColor: colors.primary[500], borderBottomRightRadius: 6 },
  bubbleOther: {
    backgroundColor: colors.neutral[0],
    borderBottomLeftRadius: 6,
    borderWidth: 1,
    borderColor: colors.neutral[100],
  },
  bubbleImage: { padding: 3, paddingTop: 3, paddingBottom: 3 },
  bubbleFailed: { opacity: 0.75 },
  sender: { fontSize: 12, fontFamily: typography.fontFamilyBold, color: colors.primary[700], marginBottom: 2 },
  senderOnImage: { marginHorizontal: 8, marginTop: 4 },
  text: { fontSize: 15, lineHeight: 21, fontFamily: typography.fontFamilyRegular },
  meta: { alignSelf: 'flex-end', marginTop: 2 },
  metaOnImage: { position: 'absolute', right: 10, bottom: 8 },
  time: { fontSize: 10, fontFamily: typography.fontFamilyRegular, color: colors.neutral[400] },
  timeMine: { color: 'rgba(255,255,255,0.8)' },
  retry: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: colors.neutral[0], borderRadius: 8, paddingHorizontal: 6, paddingVertical: 2 },
  retryText: { fontSize: 11, fontFamily: typography.fontFamilyBold, color: colors.error[500] },

  photo: { width: 220, height: 260, borderRadius: 15, backgroundColor: colors.neutral[100] },
  photoLoading: { alignItems: 'center', justifyContent: 'center' },
  photoOverlay: {
    ...StyleSheet.absoluteFillObject,
    borderRadius: 15,
    backgroundColor: 'rgba(0,0,0,0.3)',
    alignItems: 'center',
    justifyContent: 'center',
  },

  voice: { flexDirection: 'row', alignItems: 'center', gap: 10, minWidth: 190, paddingVertical: 2 },
  playBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: colors.primary[500],
    alignItems: 'center',
    justifyContent: 'center',
  },
  playBtnMine: { backgroundColor: colors.neutral[0] },
  track: { flex: 1, height: 4, borderRadius: 2, backgroundColor: colors.neutral[200], overflow: 'hidden' },
  trackMine: { backgroundColor: 'rgba(255,255,255,0.35)' },
  trackFill: { height: 4, backgroundColor: colors.primary[500] },
  trackFillMine: { backgroundColor: colors.neutral[0] },
  voiceTime: { fontSize: 12, fontFamily: typography.fontFamilyMedium, minWidth: 34, textAlign: 'right' },

  notice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginHorizontal: spacing.md,
    marginBottom: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: colors.neutral[100],
    borderRadius: radius.md,
  },
  noticeText: { flex: 1, fontSize: 13, fontFamily: typography.fontFamilyRegular, color: colors.neutral[700] },

  composer: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 6,
    paddingHorizontal: spacing.sm,
    paddingTop: spacing.sm,
    paddingBottom: Platform.OS === 'ios' ? spacing.md : spacing.sm,
    backgroundColor: colors.neutral[0],
    borderTopWidth: 1,
    borderTopColor: colors.neutral[200],
  },
  iconBtn: { width: 40, height: 44, alignItems: 'center', justifyContent: 'center' },
  input: {
    flex: 1,
    minHeight: 44,
    maxHeight: 120,
    borderRadius: 22,
    paddingHorizontal: 16,
    paddingTop: 11,
    paddingBottom: 11,
    fontSize: 15,
    fontFamily: typography.fontFamilyRegular,
    color: colors.neutral[900],
    backgroundColor: colors.neutral[100],
  },
  sendBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.primary[500],
    alignItems: 'center',
    justifyContent: 'center',
  },
  micBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.primary[500],
    alignItems: 'center',
    justifyContent: 'center',
  },
  recBar: {
    flex: 1,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.error[50],
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    gap: 8,
  },
  recDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.error[500] },
  recText: { fontSize: 15, fontFamily: typography.fontFamilyMedium, color: colors.error[700] },

  previewOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.92)', alignItems: 'center', justifyContent: 'center' },
  previewImage: { width: '94%', height: '80%' },
  previewClose: {
    position: 'absolute',
    top: 50,
    right: 20,
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: 'rgba(255,255,255,0.15)',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
