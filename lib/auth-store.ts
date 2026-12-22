import { create } from 'zustand';
import { Platform } from 'react-native';
import { supabase } from './supabase';
import type { Session, User } from '@supabase/supabase-js';
import type { Profile } from './types';
import { registerForPushNotificationsAsync } from './push-notifications';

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
    supabase.auth.onAuthStateChange((_event, session) => {
      set({ session, user: session?.user ?? null, loading: false });
      if (session?.user) {
        setTimeout(() => get().refreshProfile(), 0);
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
      set({ session: data.session, user: data.session?.user ?? null, loading: false });
      if (data.session?.user) get().refreshProfile();
    } catch {
      set({ loading: false });
    }
  },

  refreshProfile: async () => {
    const { user } = get();
    if (!user) return;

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
      registerForPushNotificationsAsync(user.id);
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
