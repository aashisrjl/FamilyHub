import { Platform } from 'react-native';
import { create } from 'zustand';
import { supabase } from '@/lib/supabase';
import { notifyNewMessage } from '@/lib/sound-notifications';
import type { Message } from '@/lib/types';

export const CHAT_BUCKET = 'family-media';
/** Conversation key: 'family' for the group chat, otherwise the other member's id. */
export type ConvoKey = 'family' | string;

export const convoKeyFor = (m: Pick<Message, 'sender_id' | 'recipient_id'>, myId: string): ConvoKey =>
  !m.recipient_id ? 'family' : m.sender_id === myId ? m.recipient_id : m.sender_id;

export function newId(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c?.randomUUID) return c.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (ch) => {
    const r = (Math.random() * 16) | 0;
    return (ch === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

const EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/heic': 'heic',
  'audio/webm': 'webm',
  'audio/mp4': 'm4a',
  'audio/m4a': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/aac': 'aac',
  'audio/mpeg': 'mp3',
  'audio/ogg': 'ogg',
  'audio/wav': 'wav',
};

/**
 * Upload a local photo/voice file (file://, blob: or data: URI) into
 * `<familyId>/<kind>/<id>.<ext>` and return the storage path.
 */
export async function uploadChatMedia(
  familyId: string,
  uri: string,
  kind: 'image' | 'audio',
  fallbackType: string
): Promise<string> {
  const res = await fetch(uri);
  let body: Blob | ArrayBuffer;
  let type = fallbackType;
  if (Platform.OS === 'web') {
    const blob = await res.blob();
    // MediaRecorder reports e.g. "audio/webm;codecs=opus"
    type = (blob.type || fallbackType).split(';')[0];
    body = blob;
  } else {
    body = await res.arrayBuffer();
  }
  if (type === 'audio/x-m4a' || type === 'audio/m4a') type = 'audio/mp4';
  const path = `${familyId}/${kind}/${newId()}.${EXT[type] ?? (kind === 'image' ? 'jpg' : 'm4a')}`;
  const { error } = await supabase.storage.from(CHAT_BUCKET).upload(path, body, {
    contentType: type,
    upsert: false,
  });
  if (error) throw new Error(error.message);
  return path;
}

// ---- Private media links (signed URLs, cached) ----

const urlCache = new Map<string, { url: string; expires: number }>();
const pending = new Map<string, Promise<string | null>>();
const URL_TTL = 60 * 60 * 6; // seconds

export async function getMediaUrl(path: string): Promise<string | null> {
  const hit = urlCache.get(path);
  if (hit && hit.expires > Date.now() + 60_000) return hit.url;
  const inflight = pending.get(path);
  if (inflight) return inflight;
  const p = supabase.storage
    .from(CHAT_BUCKET)
    .createSignedUrl(path, URL_TTL)
    .then(({ data }) => {
      pending.delete(path);
      if (!data?.signedUrl) return null;
      urlCache.set(path, { url: data.signedUrl, expires: Date.now() + URL_TTL * 1000 });
      return data.signedUrl;
    })
    .catch(() => {
      pending.delete(path);
      return null;
    });
  pending.set(path, p);
  return p;
}

export function cachedMediaUrl(path: string): string | null {
  const hit = urlCache.get(path);
  return hit && hit.expires > Date.now() + 60_000 ? hit.url : null;
}

export async function deleteChatMedia(path: string) {
  try {
    await supabase.storage.from(CHAT_BUCKET).remove([path]);
  } catch {
    // best effort
  }
}

export function messagePreview(m: Pick<Message, 'text' | 'media_type'>): string {
  if (m.media_type === 'image') return '📷 Photo';
  if (m.media_type === 'audio') return '🎤 Voice message';
  return (m.text ?? '').slice(0, 120);
}

// ---- Unread counts + incoming-message notifications (app-wide) ----

interface ChatState {
  unread: Record<ConvoKey, number>;
  /** Conversation currently open on screen (null when chat isn't focused). */
  active: ConvoKey | null;
  setActive: (key: ConvoKey | null) => void;
  markRead: (key: ConvoKey) => void;
  subscribe: (familyId: string, myId: string, nameOf: (id: string) => string) => () => void;
}

let notifyChannel: ReturnType<typeof supabase.channel> | null = null;
let notifyKey: string | null = null;

export const useChatStore = create<ChatState>((set, get) => ({
  unread: {},
  active: null,
  setActive: (key) => {
    set({ active: key });
    if (key) get().markRead(key);
  },
  markRead: (key) =>
    set((s) => {
      if (!s.unread[key]) return s;
      const next = { ...s.unread };
      delete next[key];
      return { unread: next };
    }),
  subscribe: (familyId, myId, nameOf) => {
    const key = `chat-notify-${familyId}-${myId}`;
    if (notifyKey === key && notifyChannel) return () => {};
    if (notifyChannel) supabase.removeChannel(notifyChannel);
    notifyKey = key;
    notifyChannel = supabase
      .channel(key)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'messages', filter: `family_id=eq.${familyId}` },
        (payload) => {
          const m = payload.new as Message;
          if (!m || m.sender_id === myId) return;
          if (m.recipient_id && m.recipient_id !== myId) return;
          const convo = convoKeyFor(m, myId);
          const visible =
            Platform.OS !== 'web' || typeof document === 'undefined' || document.visibilityState === 'visible';
          if (get().active === convo && visible) return;
          if (get().active !== convo) {
            set((s) => ({ unread: { ...s.unread, [convo]: (s.unread[convo] ?? 0) + 1 } }));
          }
          const from = nameOf(m.sender_id);
          notifyNewMessage(convo === 'family' ? `${from} · Family` : from, messagePreview(m));
        }
      )
      .subscribe();
    return () => {
      if (notifyChannel && notifyKey === key) {
        supabase.removeChannel(notifyChannel);
        notifyChannel = null;
        notifyKey = null;
      }
    };
  },
}));

export const totalUnread = (u: Record<string, number>) => Object.values(u).reduce((a, b) => a + b, 0);
