import { StyleSheet, View, Text, TouchableOpacity, Platform } from 'react-native';
import * as Haptics from 'expo-haptics';
import { Users, User as UserIcon } from 'lucide-react-native';
import { colors, typography, radius, spacing } from '@/lib/theme';
import { useFamilyStore } from '@/lib/family-store';
import { useAppMode, type AppMode } from '@/lib/mode-store';

/** Family / Personal segmented switch, shared across screens. */
export function ModeSwitch({ style }: { style?: object }) {
  const { family } = useFamilyStore();
  const [mode, setMode] = useAppMode(!!family);
  if (!family) return null;

  const pick = (m: AppMode) => {
    if (m === mode) return;
    if (Platform.OS !== 'web') Haptics.selectionAsync();
    setMode(m);
  };

  return (
    <View style={[styles.wrap, style]}>
      {(['family', 'personal'] as AppMode[]).map((m) => {
        const active = mode === m;
        const Icon = m === 'family' ? Users : UserIcon;
        return (
          <TouchableOpacity
            key={m}
            style={[styles.item, active && (m === 'family' ? styles.activeFamily : styles.activePersonal)]}
            onPress={() => pick(m)}
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
          >
            <Icon size={15} color={active ? colors.neutral[0] : colors.neutral[500]} strokeWidth={2.2} />
            <Text style={[styles.text, active && styles.textActive]} numberOfLines={1}>
              {m === 'family' ? family.name || 'Family' : 'Personal'}
            </Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    flexDirection: 'row',
    backgroundColor: colors.neutral[100],
    borderRadius: radius.full,
    padding: 4,
    marginBottom: spacing.md,
  },
  item: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: spacing.sm + 1,
    paddingHorizontal: spacing.sm,
    borderRadius: radius.full,
  },
  activeFamily: { backgroundColor: colors.secondary[600] },
  activePersonal: { backgroundColor: colors.accent[600] },
  text: { fontSize: 14, fontFamily: typography.fontFamilyMedium, color: colors.neutral[500], flexShrink: 1 },
  textActive: { color: colors.neutral[0], fontFamily: typography.fontFamilyBold },
});
