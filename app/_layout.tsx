import { useEffect } from 'react';
import { Stack, useRouter, useSegments, SplashScreen } from 'expo-router';
import { useTimerWatcher } from '@/lib/timer-watcher';
import { StatusBar } from 'expo-status-bar';
import { useFonts } from 'expo-font';
import {
  Inter_400Regular,
  Inter_500Medium,
  Inter_700Bold,
} from '@expo-google-fonts/inter';
import { useFrameworkReady } from '@/hooks/useFrameworkReady';
import { useAuthStore } from '@/lib/auth-store';

SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  useFrameworkReady();
  const router = useRouter();
  const segments = useSegments();
  useTimerWatcher();
  const { init, session, loading } = useAuthStore();

  const [fontsLoaded, fontError] = useFonts({
    'Inter-Regular': Inter_400Regular,
    'Inter-Medium': Inter_500Medium,
    'Inter-Bold': Inter_700Bold,
  });

  useEffect(() => {
    init();
  }, [init]);

  useEffect(() => {
    if (fontsLoaded || fontError) {
      SplashScreen.hideAsync();
    }
  }, [fontsLoaded, fontError]);

  // A family is optional: signed-in users always land in the app and can
  // create or join a family later from the Family tab.
  const onAuthScreen = segments[0] === 'auth';
  // The Google sign-in return page finishes signing in by itself.
  const onOAuthReturn = segments[0] === 'oauth-callback';
  useEffect(() => {
    if (loading || !fontsLoaded) return;
    if (onOAuthReturn) return;
    if (!session && !onAuthScreen) router.replace('/auth');
    else if (session && onAuthScreen) router.replace('/(tabs)');
  }, [session, loading, fontsLoaded, onAuthScreen, router]);

  if (!fontsLoaded && !fontError) {
    return null;
  }

  return (
    <>
      <Stack screenOptions={{ headerShown: false }}>
        <Stack.Screen name="auth" />
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="oauth-callback" />
        <Stack.Screen name="timer" options={{ animation: 'slide_from_bottom' }} />
        <Stack.Screen name="+not-found" />
      </Stack>
      <StatusBar style="auto" />
    </>
  );
}
