import { useState } from 'react';
import { StyleSheet, View, Text, TouchableOpacity, Platform, Alert } from 'react-native';
import * as Haptics from 'expo-haptics';
import { Mail, Check, X } from 'lucide-react-native';
import { colors, typography, radius, spacing } from '@/lib/theme';
import { useAuthStore } from '@/lib/auth-store';
import { useFamilyStore } from '@/lib/family-store';
import { useInvitationStore } from '@/lib/invitations';
import { useModeStore } from '@/lib/mode-store';
import { formatRelativeDay } from '@/lib/helpers';
import type { FamilyInvitation } from '@/lib/types';

/** Invitations addressed to the signed-in user, with Accept / Decline. */
export function IncomingInvites() {
  const { user, refreshProfile } = useAuthStore();
  const { family, acceptInvitation } = useFamilyStore();
  const { received, decline, load } = useInvitationStore();
  const setMode = useModeStore((s) => s.setMode);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (received.length === 0) return null;

  const accept = async (inv: FamilyInvitation) => {
    setError(null);
    setBusy(inv.id);
    const { error: err } = await acceptInvitation(inv.id);
    setBusy(null);
    if (err) return setError(err);
    await refreshProfile();
    setMode('family');
    if (Platform.OS !== 'web') Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    load(user?.email, useFamilyStore.getState().family?.id ?? null);
  };

  const confirmAccept = (inv: FamilyInvitation) => {
    if (!family) return accept(inv);
    const msg = `You'll leave ${family.name} and join ${inv.family_name}. Your personal expenses and tasks stay with you.`;
    if (Platform.OS === 'web') {
      // eslint-disable-next-line no-alert
      if (typeof window !== 'undefined' && window.confirm(`Switch family?\n\n${msg}`)) accept(inv);
    } else {
      Alert.alert('Switch family?', msg, [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Join', onPress: () => accept(inv) },
      ]);
    }
  };

  return (
    <View style={{ marginBottom: spacing.lg }}>
      <Text style={styles.sectionTitle}>Invitations for you</Text>
      {received.map((inv) => (
        <View key={inv.id} style={styles.card}>
          <View style={styles.icon}>
            <Mail size={18} color={colors.secondary[600]} strokeWidth={2.2} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.title}>{inv.family_name}</Text>
            <Text style={styles.sub}>
              {inv.inviter_name} invited you · {formatRelativeDay(inv.created_at)}
            </Text>
            <View style={styles.actions}>
              <TouchableOpacity style={styles.accept} onPress={() => confirmAccept(inv)} disabled={!!busy}>
                <Check size={16} color={colors.neutral[0]} strokeWidth={2.6} />
                <Text style={styles.acceptText}>{busy === inv.id ? 'Joining…' : 'Accept'}</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.decline} onPress={() => decline(inv.id)} disabled={!!busy}>
                <X size={16} color={colors.neutral[600]} strokeWidth={2.4} />
                <Text style={styles.declineText}>Decline</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      ))}
      {error && <Text style={styles.error}>{error}</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  sectionTitle: { fontSize: 16, fontFamily: typography.fontFamilyBold, color: colors.neutral[900], marginBottom: spacing.sm },
  card: {
    flexDirection: 'row',
    gap: spacing.sm + 4,
    padding: spacing.md,
    marginBottom: spacing.sm,
    borderRadius: radius.lg,
    borderWidth: 1.5,
    borderColor: colors.secondary[200],
    backgroundColor: colors.secondary[50],
  },
  icon: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: colors.neutral[0],
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: { fontSize: 16, fontFamily: typography.fontFamilyBold, color: colors.neutral[900] },
  sub: { fontSize: 13, fontFamily: typography.fontFamilyRegular, color: colors.neutral[600], marginTop: 2 },
  actions: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.sm + 2 },
  accept: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.secondary[600],
    paddingHorizontal: spacing.md,
    paddingVertical: 8,
    borderRadius: radius.full,
  },
  acceptText: { fontSize: 14, fontFamily: typography.fontFamilyBold, color: colors.neutral[0] },
  decline: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.neutral[0],
    paddingHorizontal: spacing.md,
    paddingVertical: 8,
    borderRadius: radius.full,
    borderWidth: 1,
    borderColor: colors.neutral[200],
  },
  declineText: { fontSize: 14, fontFamily: typography.fontFamilyMedium, color: colors.neutral[700] },
  error: { fontSize: 14, fontFamily: typography.fontFamilyMedium, color: colors.error[600], textAlign: 'center', marginTop: 4 },
});
