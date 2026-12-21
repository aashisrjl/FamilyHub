import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import * as Linking from 'expo-linking';
import { useRouter } from 'expo-router';
import { colors, typography } from '@/lib/theme';
import { completeOAuthFromUrl } from '@/lib/oauth';
import { supabase } from '@/lib/supabase';

/**
 * Google sends phone users back to familyhub://oauth-callback#access_token=…
 * On Android that link can open the app directly, so finish sign-in here.
 */
export default function OAuthCallback() {
  const router = useRouter();
  const url = Linking.useURL();
  const done = useRef(false);
  const [message, setMessage] = useState('Signing you in…');

  useEffect(() => {
    if (done.current) return;
    (async () => {
      const result = await completeOAuthFromUrl(url ?? (await Linking.getInitialURL()));
      const { data } = await supabase.auth.getSession();
      if (result.ok || data.session) {
        done.current = true;
        router.replace('/(tabs)');
      } else if (result.error) {
        done.current = true;
        setMessage(result.error);
        setTimeout(() => router.replace('/auth'), 2500);
      }
    })();
  }, [url, router]);

  // Nothing usable arrived: go back to the sign-in screen.
  useEffect(() => {
    const id = setTimeout(async () => {
      if (done.current) return;
      const { data } = await supabase.auth.getSession();
      router.replace(data.session ? '/(tabs)' : '/auth');
    }, 6000);
    return () => clearTimeout(id);
  }, [router]);

  return (
    <View style={styles.wrap}>
      <ActivityIndicator color={colors.primary[500]} size="large" />
      <Text style={styles.text}>{message}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 16, backgroundColor: colors.neutral[50], padding: 24 },
  text: { fontSize: 15, fontFamily: typography.fontFamilyMedium, color: colors.neutral[600], textAlign: 'center' },
});
