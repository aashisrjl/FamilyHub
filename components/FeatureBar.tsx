import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useRouter, type Href } from 'expo-router';
import { AlarmClock, BookUser, HandCoins, ListChecks, MessageCircle, Timer, User, Users, Wallet } from 'lucide-react-native';
import { colors, radius, spacing, typography } from '@/lib/theme';

type Feature = { label: string; href: Href; Icon: typeof Wallet; color: string; bg: string };

const FEATURES: Feature[] = [
  { label: 'Expenses', href: '/(tabs)/expenses', Icon: Wallet, color: colors.primary[600], bg: colors.primary[50] },
  { label: 'To get', href: '/money', Icon: HandCoins, color: colors.success[700], bg: colors.success[50] },
  { label: 'Tasks', href: '/(tabs)/tasks', Icon: ListChecks, color: colors.accent[600], bg: colors.accent[50] },
  { label: 'Stopwatch', href: '/timer', Icon: Timer, color: '#6D4AFF', bg: '#F2EEFF' },
  { label: 'Alarms', href: '/alarms', Icon: AlarmClock, color: colors.error[600], bg: colors.error[50] },
  { label: 'Chat', href: '/(tabs)/messages', Icon: MessageCircle, color: colors.secondary[600], bg: colors.secondary[50] },
  { label: 'Family', href: '/(tabs)/members', Icon: Users, color: colors.success[700], bg: colors.success[50] },
  { label: 'Contacts', href: '/contacts', Icon: BookUser, color: '#0E7C86', bg: '#E8F7F8' },
  { label: 'Profile', href: '/(tabs)/profile', Icon: User, color: colors.neutral[700], bg: colors.neutral[100] },
];

/** Every feature in one row; scroll sideways. */
export function FeatureBar() {
  const router = useRouter();
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.row}
      style={styles.scroller}
    >
      {FEATURES.map(({ label, href, Icon, color, bg }) => (
        <TouchableOpacity key={label} style={styles.item} onPress={() => router.push(href)} activeOpacity={0.8} accessibilityLabel={label}>
          <View style={[styles.icon, { backgroundColor: bg }]}>
            <Icon size={22} color={color} strokeWidth={2.2} />
          </View>
          <Text style={styles.label} numberOfLines={1}>
            {label}
          </Text>
        </TouchableOpacity>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  // bleed to the screen edges so it's obvious the row scrolls
  scroller: { marginHorizontal: -spacing.lg, marginBottom: spacing.md },
  row: { paddingHorizontal: spacing.lg, gap: spacing.md, paddingVertical: 4 },
  item: { alignItems: 'center', width: 66 },
  icon: { width: 54, height: 54, borderRadius: radius.lg, alignItems: 'center', justifyContent: 'center', marginBottom: 6 },
  label: { fontSize: 12, fontFamily: typography.fontFamilyMedium, color: colors.neutral[700] },
});
