import { useState } from 'react';
import { Image, StyleSheet, View, Text } from 'react-native';
import { useAuthStore } from '@/lib/auth-store';
import { useFamilyStore } from '@/lib/family-store';
import { colors, typography, radius, spacing } from '@/lib/theme';
import { getInitials } from '@/lib/helpers';
import type { MemberStatus, ShownStatus } from '@/lib/types';
import { shownStatus, usePresenceVersion } from '@/lib/presence';
import { statusColors } from '@/lib/theme';

interface AvatarProps {
  name: string;
  size?: number;
  /** Chosen status; shown as offline when that member isn't connected. */
  status?: MemberStatus | ShownStatus | null;
  colorIndex?: number;
  /** Photo URL; if omitted, looked up from `userId` (you or a family member). */
  uri?: string | null;
  userId?: string | null;
}

const avatarColors = [
  colors.primary[400],
  colors.secondary[400],
  colors.accent[400],
  colors.warning[400],
  colors.success[400],
  colors.secondary[300],
  colors.primary[300],
  colors.accent[300],
];

function useAvatarUrl(userId?: string | null) {
  const mine = useAuthStore((s) => (userId && s.profile?.id === userId ? s.profile.avatar_url : null));
  const member = useFamilyStore((s) => (userId ? s.members.find((m) => m.id === userId)?.avatar_url : null));
  return mine ?? member ?? null;
}

export function Avatar({ name, size = 44, status = null, colorIndex = 0, uri, userId }: AvatarProps) {
  const looked = useAvatarUrl(uri === undefined ? userId : null);
  const photo = uri === undefined ? looked : uri;
  const [failed, setFailed] = useState<string | null>(null);
  const showPhoto = !!photo && failed !== photo;
  const bg = avatarColors[colorIndex % avatarColors.length];
  const initials = getInitials(name);
  const fontSize = size * 0.38;
  usePresenceVersion();
  const myId = useAuthStore((st) => st.user?.id);
  const effective = status && userId && status !== 'offline' ? shownStatus({ id: userId, status: status as MemberStatus }, myId) : status;
  const sc = effective ? statusColors[effective] : null;

  return (
    <View style={styles.wrapper}>
      <View
        style={[
          styles.avatar,
          { width: size, height: size, borderRadius: size / 2, backgroundColor: bg },
        ]}
      >
        {showPhoto ? (
          <Image
            source={{ uri: photo! }}
            style={{ width: size, height: size, borderRadius: size / 2 }}
            onError={() => setFailed(photo!)}
          />
        ) : (
          <Text style={[styles.initials, { fontSize }]}>{initials}</Text>
        )}
      </View>
      {sc && (
        <View
          style={[
            styles.statusDot,
            {
              width: size * 0.28,
              height: size * 0.28,
              borderRadius: (size * 0.28) / 2,
              backgroundColor: sc.dot,
              borderColor: colors.neutral[0],
            },
          ]}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    position: 'relative',
  },
  avatar: {
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  initials: {
    color: colors.neutral[0],
    fontFamily: typography.fontFamilyBold,
    fontWeight: '700',
  },
  statusDot: {
    position: 'absolute',
    bottom: 0,
    right: 0,
    borderWidth: 2,
  },
});
