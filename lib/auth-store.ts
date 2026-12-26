import { create } from 'zustand';
import { Platform } from 'react-native';
import { supabase } from './supabase';
import type { Session, User } from '@supabase/supabase-js';
import type { Profile } from './types';
import { registerForPushNotificationsAsync } from './push-notifications';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSyncStore } from './offline';
import { useMoneyStore } from './money';
import { useContactsStore } from './contacts';

/**
 * The sign-in Supabase keeps on the phone. Offline, an expired token can't be
 * refreshed and getSession() reports no session even though you never signed
 * out; this lets the app stay open (Supabase refreshes it once back online).
 */
async function savedSignIn(): Promise<Session | null> {
  try {
    const ref = new URL(process.env.EXPO_PUBLIC_SUPABASE_URL ?? '').hostname.split('.')[0];
    const raw = await AsyncStorage.getItem(`sb-${ref}-auth-token`);
    if (!raw) return null;
    const s = JSON.parse(raw) as Session;
    return s?.user && s.refresh_token ? s : null;
  } catch {
    return null;
  }
}

interface AuthState {
  session: Session | null;
  user: User | null;
  profile: Profile | null;
  loading: boolean;
  error: string | null;
  init: () => void;
  signInWithEmail: (email: string, password: string) => Promise<{ error: string | null }>;
  signUpWithEmail: (email: string, password: string, displayName: string) => Promise<{ error: string | null }>;
  signOut: () => Promise<void>;
  refreshProfile: () => Promise<void>;
  updateProfile: (updates: Partial<Profile>) => Promise<{ error: string | null }>;
}

export const useAuthStore = create<AuthState>((set, get) => ({
  session: null,
  user: null,
  profile: null,
  loading: true,
  error: null,

  init: async () => {
    // Listen first, so a sign-in finished anywhere (Google return page,
    // email form) always reaches the app. Supabase advises not to call it
    // from inside this callback, so profile loading is deferred a tick.
    supabase.auth.onAuthStateChange((event, session) => {
      if (!session && event !== 'SIGNED_OUT') {
        // e.g. offline start-up with an expired token: keep the saved sign-in
        savedSignIn().then((saved) => {
          if (saved) {
            set({ session: get().session ?? saved, user: saved.user, loading: false });
            setTimeout(() => get().refreshProfile(), 0);
          } else {
            set({ session: null, user: null, profile: null, loading: false });
          }
        });
        return;
      }
      set({ session, user: session?.user ?? null, loading: false });
      if (session?.user) {
        setTimeout(() => {
          get().refreshProfile();
          useSyncStore.getState().flush(); // upload anything saved offline
        }, 0);
      } else {
        set({ profile: null });
      }
    });

    // Web only: returning from Google with #access_token=… in the address.
    // (Phones have no window.location; touching it crashed sign-in there.)
    if (Platform.OS === 'web' && typeof window !== 'undefined' && window.location?.hash?.includes('access_token=')) {
      try {
        const hashParams = new URLSearchParams(window.location.hash.substring(1));
        const accessToken = hashParams.get('access_token');
        const refreshToken = hashParams.get('refresh_token');
        if (accessToken && refreshToken) {
          await supabase.auth.setSession({ access_token: accessToken, refresh_token: refreshToken });
          window.history.replaceState(null, '', window.location.pathname);
        }
      } catch {
        // fall through to the stored session
      }
    }

    try {
      const { data } = await supabase.auth.getSession();
      const session = data.session ?? (await savedSignIn());
      set({ session, user: session?.user ?? null, loading: false });
      if (session?.user) get().refreshProfile();
    } catch {
      const saved = await savedSignIn();
      set({ session: saved, user: saved?.user ?? null, loading: false });
      if (saved) get().refreshProfile();
    }
  },

  refreshProfile: async () => {
    const { user } = get();
    if (!user) return;
    const cached = useSyncStore.getState().profile[user.id];
    if (!get().profile && cached) set({ profile: cached });

    // A phone that just finished Google sign-in can drop the first requests:
    // retry a few times instead of leaving the app without a profile.
    for (let attempt = 0; attempt < 4; attempt++) {
      if (attempt > 0) await new Promise((r) => setTimeout(r, 800 * attempt));
      if (get().user?.id !== user.id) return; // signed out / switched meanwhile

      const { data, error } = await supabase
        .from('profiles')
        .select('*')
        .eq('id', user.id)
        .maybeSingle();
      if (error) continue;

      if (!data) {
        // The server normally creates it; fall back to creating it here.
        const meta = user.user_metadata as { display_name?: string; full_name?: string; name?: string; avatar_url?: string; picture?: string } | null;
        const displayName = meta?.display_name ?? meta?.full_name ?? meta?.name ?? user.email?.split('@')[0] ?? 'Family Member';
        const avatarUrl = meta?.avatar_url ?? meta?.picture ?? null;
        const { data: newProfile, error: insertError } = await supabase
          .from('profiles')
          .upsert(
            { id: user.id, display_name: displayName, avatar_url: avatarUrl, email: user.email },
            { onConflict: 'id', ignoreDuplicates: true }
          )
          .select()
          .maybeSingle();
        if (insertError || !newProfile) continue; // re-read on the next attempt
        set({ profile: newProfile as Profile });
        registerForPushNotificationsAsync(user.id);
        return;
      }

      // Auto-update email on profile if it was missing
      if (!data.email && user.email) {
        await supabase.from('profiles').update({ email: user.email }).eq('id', user.id);
        data.email = user.email;
      }

      set({ profile: data as Profile, error: null });
      useSyncStore.getState().cacheSet('profile', user.id, data as Profile);
      useSyncStore.getState().setOnline(true);
      registerForPushNotificationsAsync(user.id);
      return;
    }
    // Offline: keep using the copy saved on the phone.
    if (cached) {
      useSyncStore.getState().setOnline(false);
      return;
    }
    set({ error: 'Could not load your profile. Check your connection and reopen the app.' });
  },

  signInWithEmail: async (email, password) => {
    set({ error: null });
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) {
      set({ error: error.message });
      return { error: error.message };
    }
    return { error: null };
  },

  signUpWithEmail: async (email, password, displayName) => {
    set({ error: null });
    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      options: { data: { display_name: displayName } },
    });
    if (error) {
      set({ error: error.message });
      return { error: error.message };
    }
    // Create profile row
    if (data.user) {
      await supabase
        .from('profiles')
        .upsert(
          { id: data.user.id, display_name: displayName, email: data.user.email },
          { onConflict: 'id', ignoreDuplicates: true }
        );
    }
    return { error: null };
  },

  signOut: async () => {
    await supabase.auth.signOut();
    // Don't leave this account's offline copy on the phone for the next person.
    useSyncStore.setState({ outbox: [], tasks: {}, expenses: {}, budgets: {}, profile: {}, family: {} });
    useMoneyStore.setState({ byUser: {} });
    useContactsStore.setState({ byFamily: {} });
    set({ session: null, user: null, profile: null });
  },

  updateProfile: async (updates) => {
    const { user } = get();
    if (!user) return { error: 'Not authenticated' };
    const { data, error } = await supabase
      .from('profiles')
      .update(updates)
      .eq('id', user.id)
      .select()
      .single();
    if (error) return { error: error.message };
    const updatedProfile = data as Profile;
    set({ profile: updatedProfile });
    useSyncStore.getState().cacheSet('profile', user.id, updatedProfile);

    // Dynamically update family store members
    try {
      const { useFamilyStore } = require('./family-store');
      const currentMembers = useFamilyStore.getState().members;
      if (currentMembers && currentMembers.length > 0) {
        const newMembers = currentMembers.map((m: Profile) =>
          m.id === user.id ? { ...m, ...updatedProfile } : m
        );
        useFamilyStore.setState({ members: newMembers });
      }
    } catch {
      // fallback
    }

    return { error: null };
  },
}));
