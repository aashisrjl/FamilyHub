import { useEffect } from 'react';
import { AppState } from 'react-native';
import { create } from 'zustand';
import { supabase } from './supabase';
import { useSyncStore } from './offline';
import type { Profile, ShownStatus } from './types';

/**
 * Who in the family has the app open right now (Supabase Realtime presence),
 * plus a "last seen" time saved on each profile.
 */
interface PresenceState {
  onlineIds: Set<string>;
  ready: boolean;
}

export const usePresenceStore = create<PresenceState>(() => ({ onlineIds: new Set(), ready: false }));

const HEARTBEAT_MS = 5 * 60_000; // live dot comes from presence; this is only for "last seen"

/** Run once (tabs layout): joins the family presence channel while the app is open. */
export function useFamilyPresence(familyId: string | null | undefined, userId: string | null | undefined) {
  useEffect(() => {
    if (!familyId || !userId) return;
    const channel = supabase.channel(`presence-${familyId}`, { config: { presence: { key: userId } } });
    const sync = () => {
      const ids = new Set(Object.keys(channel.presenceState()));
      usePresenceStore.setState({ onlineIds: ids, ready: true });
    };
    const seen = () => {
      supabase
        .from('profiles')
        .update({ last_seen_at: new Date().toISOString() })
        .eq('id', userId)
        .then(() => {});
    };
    let active = AppState.currentState === 'active';
    channel
      .on('presence', { event: 'sync' }, sync)
      .on('presence', { event: 'join' }, sync)
      .on('presence', { event: 'leave' }, sync)
      .subscribe((status) => {
        if (status === 'SUBSCRIBED' && active) channel.track({ at: Date.now() });
      });
    seen();
    const beat = setInterval(() => active && seen(), HEARTBEAT_MS);
    const sub = AppState.addEventListener('change', (st) => {
      const now = st === 'active';
      if (now === active) return;
      active = now;
      seen();
      if (now) channel.track({ at: Date.now() });
      else channel.untrack();
    });
    return () => {
      clearInterval(beat);
      sub.remove();
      seen();
      supabase.removeChannel(channel);
      usePresenceStore.setState({ onlineIds: new Set(), ready: false });
    };
  }, [familyId, userId]);
}

/** Status to show for a member: their chosen status if connected, otherwise offline. */
export function shownStatus(m: Pick<Profile, 'id' | 'status'>, myId?: string | null): ShownStatus {
  const { onlineIds, ready } = usePresenceStore.getState();
  if (m.id === myId) return useSyncStore.getState().online ? m.status ?? 'online' : 'offline';
  if (!ready) return m.status ?? 'online';
  return onlineIds.has(m.id) ? m.status ?? 'online' : 'offline';
}

/** Re-render when presence changes. */
export function usePresenceVersion() {
  usePresenceStore((s) => s.onlineIds);
  useSyncStore((s) => s.online);
}

export function lastSeenLabel(iso?: string | null): string {
  if (!iso) return 'Offline';
  const mins = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 2) return 'Last seen just now';
  if (mins < 60) return `Last seen ${mins} min ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `Last seen ${hrs} h ago`;
  const days = Math.floor(hrs / 24);
  return days === 1 ? 'Last seen yesterday' : `Last seen ${days} days ago`;
}
