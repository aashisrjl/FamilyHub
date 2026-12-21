import { create } from 'zustand';
import { supabase } from './supabase';
import type { FamilyInvitation } from './types';
import { sendFamilyInviteEmail, type EmailResult } from './email-service';
import { showSystemNotification, playChime } from './sound-notifications';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type InviteResult =
  | { ok: true; emailSent: boolean; emailNote?: string }
  | { ok: false; error: string };

interface InvitationState {
  /** Pending invitations addressed to the signed-in user */
  received: FamilyInvitation[];
  /** Pending invitations sent from the user's current family */
  sent: FamilyInvitation[];
  load: (email: string | null | undefined, familyId: string | null) => Promise<void>;
  send: (input: {
    email: string;
    familyId: string;
    familyName: string;
    familyCode: string;
    inviterId: string;
    inviterName: string;
    memberEmails: string[];
  }) => Promise<InviteResult>;
  resend: (inv: FamilyInvitation) => Promise<InviteResult>;
  cancel: (id: string) => Promise<void>;
  decline: (id: string) => Promise<void>;
  subscribe: (email: string | null | undefined, familyId: string | null) => () => void;
}

export const useInvitationStore = create<InvitationState>((set, get) => ({
  received: [],
  sent: [],

  load: async (email, familyId) => {
    const lower = (email ?? '').toLowerCase();
    const [mine, ours] = await Promise.all([
      lower
        ? supabase
            .from('family_invitations')
            .select('*')
            .ilike('invited_email', lower)
            .eq('status', 'pending')
            .order('created_at', { ascending: false })
        : Promise.resolve({ data: [] as FamilyInvitation[] }),
      familyId
        ? supabase
            .from('family_invitations')
            .select('*')
            .eq('family_id', familyId)
            .eq('status', 'pending')
            .order('created_at', { ascending: false })
        : Promise.resolve({ data: [] as FamilyInvitation[] }),
    ]);
    set({
      // Don't show an invite to the family you're already in
      received: ((mine.data as FamilyInvitation[]) ?? []).filter((i) => i.family_id !== familyId),
      sent: (ours.data as FamilyInvitation[]) ?? [],
    });
  },

  send: async ({ email, familyId, familyName, familyCode, inviterId, inviterName, memberEmails }) => {
    const clean = email.trim().toLowerCase();
    if (!EMAIL_RE.test(clean)) return { ok: false, error: 'Enter a valid email address.' };
    if (memberEmails.map((e) => e.toLowerCase()).includes(clean)) {
      return { ok: false, error: 'This person is already in your family.' };
    }
    if (get().sent.some((i) => i.invited_email.toLowerCase() === clean)) {
      return { ok: false, error: 'An invitation to this email is already pending. Use Resend instead.' };
    }

    const { data, error } = await supabase
      .from('family_invitations')
      .insert({
        family_id: familyId,
        family_name: familyName,
        invited_email: clean,
        invited_by: inviterId,
        inviter_name: inviterName,
      })
      .select()
      .single();
    if (error) {
      return {
        ok: false,
        error: error.code === '23505' ? 'An invitation to this email is already pending.' : error.message,
      };
    }
    set((s) => ({ sent: [data as FamilyInvitation, ...s.sent] }));

    const mail = await sendFamilyInviteEmail((data as FamilyInvitation).id);
    return emailOutcome(mail);
  },

  resend: async (inv) => emailOutcome(await sendFamilyInviteEmail(inv.id)),

  cancel: async (id) => {
    set((s) => ({ sent: s.sent.filter((i) => i.id !== id) }));
    await supabase.from('family_invitations').update({ status: 'cancelled', responded_at: new Date().toISOString() }).eq('id', id);
  },

  decline: async (id) => {
    set((s) => ({ received: s.received.filter((i) => i.id !== id) }));
    await supabase.rpc('decline_family_invitation', { p_invitation_id: id });
  },

  subscribe: (email, familyId) => {
    const lower = (email ?? '').toLowerCase();
    const channel = supabase
      .channel(`invites-${lower || 'anon'}-${familyId ?? 'none'}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'family_invitations' }, (payload) => {
        const row = payload.new as Partial<FamilyInvitation> | undefined;
        const isForMe =
          payload.eventType === 'INSERT' &&
          !!row?.invited_email &&
          row.invited_email.toLowerCase() === lower &&
          row.status === 'pending';
        if (isForMe) {
          playChime('info');
          showSystemNotification(
            'Family invitation',
            `${row!.inviter_name ?? 'Someone'} invited you to join ${row!.family_name ?? 'their family'}`
          );
        }
        get().load(email, familyId);
      })
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  },
}));

function emailOutcome(mail: EmailResult): InviteResult {
  if (mail.ok) return { ok: true, emailSent: true };
  const emailNote =
    mail.code === 'resend_test_mode'
      ? 'Resend is in test mode and can only email your own address. Verify a domain in Resend to email anyone.'
      : mail.code === 'email_not_configured'
      ? 'Email is not set up on the server yet, so no email was sent.'
      : `The email could not be sent (${mail.message ?? 'unknown error'}).`;
  return { ok: true, emailSent: false, emailNote };
}
