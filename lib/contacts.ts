import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import { supabase } from './supabase';

export interface FamilyContact {
  id: string;
  family_id: string;
  added_by: string | null;
  name: string;
  phone: string;
  label: string;
  created_at: string;
}

/** Digits and leading + only, for comparing and dialing. */
export const cleanPhone = (p: string) => p.replace(/[^\d+]/g, '');

interface ContactsState {
  byFamily: Record<string, FamilyContact[]>;
  load: (familyId: string) => Promise<void>;
  add: (input: { familyId: string; userId: string; name: string; phone: string; label?: string }) => Promise<string | null>;
  remove: (id: string, familyId: string) => Promise<string | null>;
}

export const useContactsStore = create<ContactsState>()(
  persist(
    (set, get) => ({
      byFamily: {},
      load: async (familyId) => {
        const { data, error } = await supabase
          .from('family_contacts')
          .select('*')
          .eq('family_id', familyId)
          .order('name');
        if (!error && data) set((s) => ({ byFamily: { ...s.byFamily, [familyId]: data as FamilyContact[] } }));
      },
      add: async ({ familyId, userId, name, phone, label }) => {
        const n = name.trim();
        const p = phone.trim();
        if (!n) return 'Please enter a name.';
        if (cleanPhone(p).replace('+', '').length < 3) return 'Please enter a valid phone number.';
        if ((get().byFamily[familyId] ?? []).some((c) => cleanPhone(c.phone) === cleanPhone(p))) {
          return 'This number is already in the contact book.';
        }
        const { data, error } = await supabase
          .from('family_contacts')
          .insert({ family_id: familyId, added_by: userId, name: n.slice(0, 80), phone: p.replace(/[^0-9+()\-\s.]/g, '').slice(0, 30), label: (label ?? '').trim().slice(0, 30) })
          .select()
          .single();
        if (error) {
          if (/duplicate|unique/i.test(error.message)) return 'This number is already in the contact book.';
          if (/network|fetch/i.test(error.message)) return 'No internet. Adding contacts needs a connection.';
          return error.message;
        }
        set((s) => ({
          byFamily: {
            ...s.byFamily,
            [familyId]: [...(s.byFamily[familyId] ?? []), data as FamilyContact].sort((a, b) => a.name.localeCompare(b.name)),
          },
        }));
        return null;
      },
      remove: async (id, familyId) => {
        const { error } = await supabase.from('family_contacts').delete().eq('id', id);
        if (error) return error.message;
        set((s) => ({ byFamily: { ...s.byFamily, [familyId]: (s.byFamily[familyId] ?? []).filter((c) => c.id !== id) } }));
        return null;
      },
    }),
    { name: 'familyhub-contacts', storage: createJSONStorage(() => AsyncStorage) }
  )
);

/** Opens the phone's own contact picker (Android / iOS). Returns name + numbers, or null. */
export async function pickPhoneContact(): Promise<{ name: string; phones: { label: string; number: string }[] } | null> {
  if (Platform.OS === 'web') return null;
  const Contacts = await import('expo-contacts');
  const perm = await Contacts.requestPermissionsAsync();
  if (perm.status !== 'granted') throw new Error('Allow contacts access in your phone settings to pick a contact.');
  const c = await Contacts.presentContactPickerAsync();
  if (!c) return null;
  const phones = (c.phoneNumbers ?? [])
    .filter((p) => p.number)
    .map((p) => ({ label: p.label ?? '', number: p.number! }));
  return { name: c.name ?? [c.firstName, c.lastName].filter(Boolean).join(' '), phones };
}
