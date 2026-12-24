import { useEffect, useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CloudOff, RefreshCw, AlertTriangle, X } from 'lucide-react-native';
import { typography } from '@/lib/theme';
import { useSyncStore } from '@/lib/offline';

/** Small bar at the top: offline / uploading N changes / a change that failed. */
export function SyncStatus() {
  const insets = useSafeAreaInsets();
  const online = useSyncStore((s) => s.online);
  const pending = useSyncStore((s) => s.outbox.length);
  const lastError = useSyncStore((s) => s.lastError);
  const [showSynced, setShowSynced] = useState(false);
  const [prevPending, setPrevPending] = useState(pending);

  // Briefly confirm when everything waiting has been uploaded.
  useEffect(() => {
    if (prevPending > 0 && pending === 0 && online) {
      setShowSynced(true);
      const id = setTimeout(() => setShowSynced(false), 2500);
      setPrevPending(pending);
      return () => clearTimeout(id);
    }
    setPrevPending(pending);
  }, [pending, online, prevPending]);

  let content: { text: string; bg: string; Icon: typeof CloudOff; dismiss?: () => void } | null = null;
  if (lastError) {
    content = { text: lastError, bg: '#B42318', Icon: AlertTriangle, dismiss: () => useSyncStore.setState({ lastError: null }) };
  } else if (!online) {
    content = {
      text: pending ? `Offline · ${pending} change${pending > 1 ? 's' : ''} saved on this phone` : 'Offline · showing saved data',
      bg: '#344054',
      Icon: CloudOff,
    };
  } else if (pending) {
    content = { text: `Uploading ${pending} change${pending > 1 ? 's' : ''}…`, bg: '#1A6BB0', Icon: RefreshCw };
  } else if (showSynced) {
    content = { text: 'All changes saved', bg: '#067647', Icon: RefreshCw };
  }
  if (!content) return null;
  const { Icon } = content;

  return (
    <View pointerEvents="box-none" style={[styles.wrap, { top: insets.top + 6 }]}>
      <TouchableOpacity
        activeOpacity={0.85}
        onPress={() => (content?.dismiss ? content.dismiss() : useSyncStore.getState().flush())}
        style={[styles.pill, { backgroundColor: content.bg }]}
      >
        <Icon size={14} color="#fff" strokeWidth={2.4} />
        <Text style={styles.text} numberOfLines={2}>
          {content.text}
        </Text>
        {content.dismiss && <X size={14} color="#fff" />}
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', left: 0, right: 0, alignItems: 'center', zIndex: 50 },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 18,
    maxWidth: '92%',
    shadowColor: '#000',
    shadowOpacity: 0.18,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
    elevation: 4,
  },
  text: { color: '#fff', fontSize: 12.5, fontFamily: typography.fontFamilyMedium, flexShrink: 1 },
});
