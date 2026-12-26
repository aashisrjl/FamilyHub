import { useRef } from 'react';
import { StyleSheet, Text, View, Modal, TouchableOpacity, Platform, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { KeyboardScrollView, useKeyboardOverlap } from './Keyboard';
import { colors, typography, radius, spacing } from '@/lib/theme';
import { X } from 'lucide-react-native';

interface ModalBaseProps {
  visible: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
}

export function ModalBase({ visible, onClose, title, children }: ModalBaseProps) {
  const sheetRef = useRef<View>(null);
  const { height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  // Lift the sheet above the keyboard and keep it on screen.
  const overlap = useKeyboardOverlap(sheetRef);
  const lift = overlap > 0 ? overlap : 0;
  const maxHeight = Math.max(220, (lift ? height - lift - insets.top - 12 : height * 0.88));

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <View style={styles.overlay}>
        <View
          ref={sheetRef}
          collapsable={false}
          style={[styles.sheet, { maxHeight, marginBottom: lift }, lift > 0 && { paddingBottom: spacing.md }]}
        >
          <View style={styles.header}>
            <Text style={styles.title}>{title}</Text>
            <TouchableOpacity onPress={onClose} style={styles.closeBtn} hitSlop={12}>
              <X size={22} color={colors.neutral[500]} strokeWidth={2} />
            </TouchableOpacity>
          </View>
          <KeyboardScrollView showsVerticalScrollIndicator={false} keyboardSpace={false}>{children}</KeyboardScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(15,18,22,0.5)',
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: colors.neutral[0],
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    paddingBottom: Platform.OS === 'web' ? spacing.lg : spacing.xxl,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: spacing.md,
  },
  title: {
    fontSize: 20,
    lineHeight: 26,
    fontFamily: typography.fontFamilyBold,
    color: colors.neutral[900],
  },
  closeBtn: {
    padding: spacing.xs,
    borderRadius: radius.sm,
  },
});
