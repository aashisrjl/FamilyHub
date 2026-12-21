import { useState } from 'react';
import { StyleSheet, View, Text, TextInput, TouchableOpacity, Platform } from 'react-native';
import * as Haptics from 'expo-haptics';
import { Mail, Send, RotateCw, X, Clock } from 'lucide-react-native';
import { colors, typography, radius, spacing } from '@/lib/theme';
import { useAuthStore } from '@/lib/auth-store';
import { useFamilyStore } from '@/lib/family-store';
import { useInvitationStore, type InviteResult } from '@/lib/invitations';
import { formatRelativeDay } from '@/lib/helpers';

/** Invite people by email + list of pending invitations from this family. */
export function InviteMembers() {
  const { user, profile } = useAuthStore();
  const { family, members } = useFamilyStore();
  const { sent, send, resend, cancel } = useInvitationStore();
  const [email, setEmail] = useState('');
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'ok' | 'warn' | 'error'; text: string } | null>(null);
  const [resending, setResending] = useState<string | null>(null);

  if (!family || !user) return null;

  const show = (res: InviteResult, target: string) => {
    if (!res.ok) return setNotice({ tone: 'error', text: res.error });
    if (res.emailSent) {
      setNotice({ tone: 'ok', text: `Invitation emailed to ${target}. They'll also see it in the app when they sign in.` });
    } else {
      setNotice({
        tone: 'warn',
        text: `Invitation saved: ${target} will see it in the app when they sign in with that email. ${res.emailNote ?? ''} You can also share code ${family.code}.`,
      });
    }
  };

  const handleSend = async () => {
    setNotice(null);
    setSending(true);
    const target = email.trim().toLowerCase();
    const res = await send({
      email: target,
      familyId: family.id,
      familyName: family.name,
      familyCode: family.code,
      inviterId: user.id,
      inviterName: profile?.display_name ?? 'A family member',
      memberEmails: members.map((m) => m.email ?? '').filter(Boolean),
    });
    setSending(false);
    show(res, target);
    if (res.ok) {
      setEmail('');
      if (Platform.OS !== 'web') Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    }
  };

  const toneStyle =
    notice?.tone === 'ok'
      ? { bg: colors.success[50], fg: colors.success[700] }
      : notice?.tone === 'warn'
      ? { bg: colors.warning[50], fg: colors.warning[800] }
      : { bg: colors.error[50], fg: colors.error[700] };

  return (
    <View style={styles.card}>
      <View style={styles.titleRow}>
        <Mail size={18} color={colors.secondary[600]} strokeWidth={2.2} />
        <Text style={styles.title}>Invite by email</Text>
      </View>
      <Text style={styles.sub}>They get an email with your family code, and the invite waits in their Family tab.</Text>

      <View style={styles.inputRow}>
        <TextInput
          style={styles.input}
          value={email}
          onChangeText={setEmail}
          placeholder="name@example.com"
          placeholderTextColor={colors.neutral[400]}
          keyboardType="email-address"
          autoCapitalize="none"
          autoCorrect={false}
          onSubmitEditing={handleSend}
        />
        <TouchableOpacity
          style={[styles.sendBtn, (!email.trim() || sending) && { opacity: 0.5 }]}
          onPress={handleSend}
          disabled={!email.trim() || sending}
          accessibilityLabel="Send invitation"
        >
          <Send size={18} color={colors.neutral[0]} strokeWidth={2.4} />
        </TouchableOpacity>
      </View>

      {notice && (
        <View style={[styles.notice, { backgroundColor: toneStyle.bg }]}>
          <Text style={[styles.noticeText, { color: toneStyle.fg }]}>{notice.text}</Text>
        </View>
      )}

      {sent.length > 0 && (
        <View style={styles.pending}>
          <Text style={styles.pendingTitle}>Pending ({sent.length})</Text>
          {sent.map((inv) => (
            <View key={inv.id} style={styles.pendingRow}>
              <Clock size={14} color={colors.neutral[400]} strokeWidth={2.2} />
              <View style={{ flex: 1 }}>
                <Text style={styles.pendingEmail} numberOfLines={1}>
                  {inv.invited_email}
                </Text>
                <Text style={styles.pendingMeta}>
                  by {inv.invited_by === user.id ? 'you' : inv.inviter_name} · {formatRelativeDay(inv.created_at)}
                </Text>
              </View>
              <TouchableOpacity
                onPress={async () => {
                  setResending(inv.id);
                  const res = await resend(inv);
                  setResending(null);
                  show(res, inv.invited_email);
                }}
                hitSlop={8}
                style={styles.iconBtn}
                accessibilityLabel="Resend invitation email"
              >
                <RotateCw size={16} color={resending === inv.id ? colors.neutral[300] : colors.secondary[600]} strokeWidth={2.2} />
              </TouchableOpacity>
              <TouchableOpacity onPress={() => cancel(inv.id)} hitSlop={8} style={styles.iconBtn} accessibilityLabel="Cancel invitation">
                <X size={16} color={colors.neutral[400]} strokeWidth={2.4} />
              </TouchableOpacity>
            </View>
          ))}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.neutral[0],
    borderRadius: radius.lg,
    padding: spacing.md,
    marginBottom: spacing.md,
    shadowColor: colors.neutral[900],
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 8,
    elevation: 1,
  },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { fontSize: 16, fontFamily: typography.fontFamilyBold, color: colors.neutral[900] },
  sub: { fontSize: 13, lineHeight: 19, fontFamily: typography.fontFamilyRegular, color: colors.neutral[500], marginTop: 4 },
  inputRow: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.md },
  input: {
    flex: 1,
    borderWidth: 1.5,
    borderColor: colors.neutral[200],
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + 4,
    fontSize: 15,
    fontFamily: typography.fontFamilyRegular,
    color: colors.neutral[900],
  },
  sendBtn: {
    width: 48,
    borderRadius: radius.md,
    backgroundColor: colors.secondary[600],
    alignItems: 'center',
    justifyContent: 'center',
  },
  notice: { borderRadius: radius.md, padding: spacing.sm + 4, marginTop: spacing.sm + 2 },
  noticeText: { fontSize: 13, lineHeight: 19, fontFamily: typography.fontFamilyMedium },
  pending: { marginTop: spacing.md, borderTopWidth: 1, borderTopColor: colors.neutral[100], paddingTop: spacing.sm },
  pendingTitle: {
    fontSize: 12,
    fontFamily: typography.fontFamilyBold,
    color: colors.neutral[500],
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    marginBottom: 4,
  },
  pendingRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: 8 },
  pendingEmail: { fontSize: 14, fontFamily: typography.fontFamilyMedium, color: colors.neutral[800] },
  pendingMeta: { fontSize: 12, fontFamily: typography.fontFamilyRegular, color: colors.neutral[500] },
  iconBtn: { padding: 4 },
});
