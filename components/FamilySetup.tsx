import { useState } from 'react';
import {
  StyleSheet,
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import { Users, Plus, KeyRound, Wallet, ListChecks, MessageSquare } from 'lucide-react-native';
import { colors, typography, radius, spacing } from '@/lib/theme';
import { useAuthStore } from '@/lib/auth-store';
import { useFamilyStore } from '@/lib/family-store';
import { useInvitationStore } from '@/lib/invitations';
import { useModeStore } from '@/lib/mode-store';
import { Button } from './Button';
import { IncomingInvites } from './IncomingInvites';

type Panel = 'create' | 'join';

/** Shown in the Family tab when the user isn't in a family yet. */
export function FamilySetup() {
  const { user, profile, refreshProfile } = useAuthStore();
  const { createFamily, joinFamily, loading } = useFamilyStore();
  const { load } = useInvitationStore();
  const setMode = useModeStore((s) => s.setMode);

  const [panel, setPanel] = useState<Panel>('create');
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);

  const done = async () => {
    await refreshProfile();
    setMode('family');
    if (Platform.OS !== 'web') Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    load(user?.email, useFamilyStore.getState().family?.id ?? null);
  };

  const handleCreate = async () => {
    setError(null);
    if (!user) return;
    if (!name.trim()) return setError('Give your family a name.');
    const { error: err } = await createFamily(name.trim(), user.id);
    if (err) return setError(err);
    await done();
  };

  const handleJoin = async () => {
    setError(null);
    if (!user) return;
    const clean = code.trim().toUpperCase();
    if (clean.length !== 6) return setError('Family codes are 6 characters.');
    const { error: err } = await joinFamily(clean, user.id);
    if (err) return setError(err);
    await done();
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        <View style={styles.header}>
          <Text style={styles.eyebrow}>Optional</Text>
          <Text style={styles.title}>Family</Text>
          <Text style={styles.subtitle}>
            You're using FamilyHub on your own{profile?.display_name ? `, ${profile.display_name}` : ''}. Create or join a
            family to share expenses, tasks and chat.
          </Text>
        </View>

        <IncomingInvites />

        {/* Create / Join */}
        <View style={styles.segment}>
          {(['create', 'join'] as Panel[]).map((p) => {
            const active = panel === p;
            const Icon = p === 'create' ? Plus : KeyRound;
            return (
              <TouchableOpacity
                key={p}
                style={[styles.segItem, active && styles.segItemActive]}
                onPress={() => {
                  setPanel(p);
                  setError(null);
                }}
              >
                <Icon size={16} color={active ? colors.neutral[900] : colors.neutral[500]} strokeWidth={2.2} />
                <Text style={[styles.segText, active && styles.segTextActive]}>
                  {p === 'create' ? 'Create family' : 'Join with code'}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>

        <View style={styles.card}>
          {panel === 'create' ? (
            <>
              <Text style={styles.label}>Family name</Text>
              <TextInput
                style={styles.input}
                value={name}
                onChangeText={setName}
                placeholder="e.g. Rijal Family"
                placeholderTextColor={colors.neutral[400]}
                maxLength={40}
                onSubmitEditing={handleCreate}
              />
              <Text style={styles.hint}>You'll be the admin and get a code to invite others.</Text>
            </>
          ) : (
            <>
              <Text style={styles.label}>Family code</Text>
              <TextInput
                style={[styles.input, styles.codeInput]}
                value={code}
                onChangeText={(t) => setCode(t.replace(/[^a-zA-Z0-9]/g, '').toUpperCase())}
                placeholder="ABC123"
                placeholderTextColor={colors.neutral[300]}
                autoCapitalize="characters"
                maxLength={6}
                onSubmitEditing={handleJoin}
              />
              <Text style={styles.hint}>Ask a family member for the code in their Family tab.</Text>
            </>
          )}

          {error && <Text style={styles.error}>{error}</Text>}

          <View style={{ marginTop: spacing.md }}>
            <Button
              label={panel === 'create' ? 'Create family' : 'Join family'}
              onPress={panel === 'create' ? handleCreate : handleJoin}
              loading={loading}
              fullWidth
              size="lg"
            />
          </View>
        </View>

        {/* What you get */}
        <Text style={[styles.sectionTitle, { marginTop: spacing.lg }]}>With a family you get</Text>
        <View style={styles.card}>
          {[
            { Icon: Wallet, text: 'Shared family expenses and a family budget' },
            { Icon: ListChecks, text: 'Family tasks you can assign to each other' },
            { Icon: MessageSquare, text: 'Family chat, ring alerts and emergency SOS' },
            { Icon: Users, text: 'Your personal expenses and tasks stay private' },
          ].map(({ Icon, text }) => (
            <View key={text} style={styles.benefitRow}>
              <Icon size={16} color={colors.primary[600]} strokeWidth={2.2} />
              <Text style={styles.benefitText}>{text}</Text>
            </View>
          ))}
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const shadow = {
  shadowColor: colors.neutral[900],
  shadowOffset: { width: 0, height: 1 },
  shadowOpacity: 0.05,
  shadowRadius: 8,
  elevation: 1,
};

const styles = StyleSheet.create({
  scroll: { paddingHorizontal: spacing.lg, paddingBottom: spacing.xxl + 40 },
  header: { paddingTop: spacing.xl + spacing.md, paddingBottom: spacing.lg },
  eyebrow: { fontSize: 13, fontFamily: typography.fontFamilyMedium, color: colors.neutral[500] },
  title: { fontSize: 28, lineHeight: 34, fontFamily: typography.fontFamilyBold, color: colors.neutral[900] },
  subtitle: { fontSize: 14, lineHeight: 21, fontFamily: typography.fontFamilyRegular, color: colors.neutral[600], marginTop: 6 },
  sectionTitle: { fontSize: 16, fontFamily: typography.fontFamilyBold, color: colors.neutral[900], marginBottom: spacing.sm },
  segment: {
    flexDirection: 'row',
    backgroundColor: colors.neutral[100],
    borderRadius: radius.md,
    padding: 4,
    marginBottom: spacing.md,
  },
  segItem: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: spacing.sm + 2,
    borderRadius: radius.sm,
  },
  segItemActive: { backgroundColor: colors.neutral[0], ...shadow },
  segText: { fontSize: 14, fontFamily: typography.fontFamilyMedium, color: colors.neutral[500] },
  segTextActive: { color: colors.neutral[900], fontFamily: typography.fontFamilyBold },
  card: { backgroundColor: colors.neutral[0], borderRadius: radius.lg, padding: spacing.md, ...shadow },
  label: { fontSize: 13, fontFamily: typography.fontFamilyBold, color: colors.neutral[700], marginBottom: spacing.sm },
  input: {
    borderWidth: 1.5,
    borderColor: colors.neutral[200],
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + 6,
    fontSize: 16,
    fontFamily: typography.fontFamilyMedium,
    color: colors.neutral[900],
  },
  codeInput: { fontSize: 24, letterSpacing: 6, textAlign: 'center', fontFamily: typography.fontFamilyBold },
  hint: { fontSize: 12, fontFamily: typography.fontFamilyRegular, color: colors.neutral[500], marginTop: spacing.sm },
  error: { fontSize: 14, fontFamily: typography.fontFamilyMedium, color: colors.error[600], marginTop: spacing.md, textAlign: 'center' },
  benefitRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm + 2, paddingVertical: 6 },
  benefitText: { flex: 1, fontSize: 14, fontFamily: typography.fontFamilyRegular, color: colors.neutral[700] },
});
