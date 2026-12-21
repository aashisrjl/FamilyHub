import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View, Text, TouchableOpacity, Modal, Platform } from 'react-native';
import * as Haptics from 'expo-haptics';
import { Siren, AlertTriangle } from 'lucide-react-native';
import { colors, typography, radius, spacing } from '@/lib/theme';
import { supabase } from '@/lib/supabase';
import { useAuthStore } from '@/lib/auth-store';
import { useFamilyStore } from '@/lib/family-store';
import { sendExpoPushNotification } from '@/lib/push-notifications';
import { sendEmergencyEmailToFamily } from '@/lib/email-service';
import { Button } from './Button';

const HOLD_MS = 1500;

/** Compact hold-to-send emergency alert, plus the incoming-SOS dialog. */
export function SosCard() {
  const { user, profile } = useAuthStore();
  const { family, members, recentSos, clearSos } = useFamilyStore();
  const [progress, setProgress] = useState(0);
  const [holding, setHolding] = useState(false);
  const [modal, setModal] = useState(false);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const fired = useRef(false);

  useEffect(() => {
    if (recentSos && recentSos.sent_by !== user?.id) {
      setModal(true);
      if (Platform.OS !== 'web') Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
    }
  }, [recentSos, user?.id]);

  useEffect(() => () => {
    if (timer.current) clearInterval(timer.current);
  }, []);

  const cancel = () => {
    setHolding(false);
    setProgress(0);
    if (timer.current) {
      clearInterval(timer.current);
      timer.current = null;
    }
  };

  const start = () => {
    setHolding(true);
    fired.current = false;
    const t0 = Date.now();
    timer.current = setInterval(() => {
      const pct = Math.min(100, ((Date.now() - t0) / HOLD_MS) * 100);
      setProgress(pct);
      if (pct >= 100 && !fired.current) {
        fired.current = true;
        fire();
      }
    }, 30);
  };

  const fire = async () => {
    cancel();
    setModal(true);
    if (Platform.OS !== 'web') Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
    if (!family || !user) return;
    await supabase.from('sos_alerts').insert({ family_id: family.id, sent_by: user.id });
    const senderName = profile?.display_name ?? 'Family Member';
    const tokens = members
      .filter((m) => m.id !== user.id)
      .map((m) => m.push_token)
      .filter((t): t is string => !!t && t.startsWith('ExponentPushToken'));
    if (tokens.length) {
      sendExpoPushNotification(
        tokens,
        `🚨 Emergency SOS Alert from ${senderName}`,
        `${senderName} triggered an emergency SOS alert on FamilyHub!`,
        { type: 'sos', senderId: user.id }
      );
    }
    sendEmergencyEmailToFamily(
      family.id,
      user.id,
      senderName,
      'Emergency SOS Alert',
      `${senderName} pressed Emergency SOS alert on FamilyHub!`
    );
  };

  const acknowledge = async () => {
    if (recentSos) {
      await supabase.from('sos_alerts').update({ acknowledged_at: new Date().toISOString() }).eq('id', recentSos.id);
    }
    setModal(false);
    clearSos();
  };

  if (!family) return null;

  return (
    <>
      <TouchableOpacity
        activeOpacity={0.9}
        onPressIn={start}
        onPressOut={cancel}
        delayPressIn={0}
        style={styles.card}
        accessibilityLabel="Hold to send emergency SOS"
      >
        <View style={[styles.fill, { width: `${progress}%` }]} />
        <View style={styles.icon}>
          <Siren size={18} color={colors.error[600]} strokeWidth={2.2} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={styles.title}>{holding ? 'Keep holding…' : 'Emergency SOS'}</Text>
          <Text style={styles.sub}>Hold for 1.5 seconds to alert your family</Text>
        </View>
      </TouchableOpacity>

      <Modal visible={modal} transparent animationType="fade" onRequestClose={acknowledge}>
        <View style={styles.overlay}>
          <View style={styles.modalCard}>
            <View style={styles.modalIcon}>
              <AlertTriangle size={44} color={colors.neutral[0]} strokeWidth={2.5} />
            </View>
            <Text style={styles.modalTitle}>Emergency Alert</Text>
            <Text style={styles.modalBody}>
              {!recentSos || recentSos.sent_by === user?.id
                ? 'Your SOS has been sent to all family members.'
                : 'A family member has triggered an emergency alert. Please check in!'}
            </Text>
            <Button label="Acknowledge" onPress={acknowledge} variant="danger" fullWidth size="lg" />
          </View>
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm + 4,
    padding: spacing.md,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.error[100],
    backgroundColor: colors.neutral[0],
    overflow: 'hidden',
  },
  fill: { position: 'absolute', left: 0, top: 0, bottom: 0, backgroundColor: colors.error[50] },
  icon: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: colors.error[50],
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: { fontSize: 15, fontFamily: typography.fontFamilyBold, color: colors.error[700] },
  sub: { fontSize: 12, fontFamily: typography.fontFamilyRegular, color: colors.neutral[500], marginTop: 1 },
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.6)',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.xl,
  },
  modalCard: {
    backgroundColor: colors.neutral[0],
    borderRadius: radius.xl,
    padding: spacing.xl,
    alignItems: 'center',
    width: '100%',
    maxWidth: 420,
  },
  modalIcon: {
    width: 80,
    height: 80,
    borderRadius: 40,
    backgroundColor: colors.error[500],
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.md,
  },
  modalTitle: { fontSize: 22, fontFamily: typography.fontFamilyBold, color: colors.neutral[900], marginBottom: spacing.xs },
  modalBody: {
    fontSize: 15,
    lineHeight: 22,
    fontFamily: typography.fontFamilyRegular,
    color: colors.neutral[600],
    textAlign: 'center',
    marginBottom: spacing.lg,
  },
});
