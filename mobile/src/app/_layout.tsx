// Must run before anything generates random bytes (noble reads globalThis.crypto).
import '@/crypto/polyfill';

import {
  Manrope_400Regular,
  Manrope_500Medium,
  Manrope_600SemiBold,
  Manrope_700Bold,
  Manrope_800ExtraBold,
  useFonts,
} from '@expo-google-fonts/manrope';
import { MutationCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { DarkTheme, SplashScreen, Stack, ThemeProvider } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { GestureHandlerRootView } from 'react-native-gesture-handler';

import { bootstrapSession } from '@/account/bootstrap';
import { API_MODE } from '@/config';
import { record } from '@/log/localLog';
import { useSession } from '@/store/session';
import { colors } from '@/theme';

// Keep the splash up until Manrope is loaded, so text never flashes in the system font.
SplashScreen.preventAutoHideAsync();

// Every successful action tagged with `meta.log` lands in the encrypted local log (§9, criterion 10).
const mutationCache = new MutationCache({
  onSuccess: (_data, variables, _ctx, mutation) => {
    const log = mutation.options.meta?.log;
    if (typeof log === 'function') record(String((log as (v: unknown) => unknown)(variables)));
  },
});

const queryClient = new QueryClient({
  mutationCache,
  defaultOptions: { queries: { retry: 1, staleTime: 30_000 } },
});

const navigationTheme = {
  ...DarkTheme,
  colors: {
    ...DarkTheme.colors,
    background: colors.background,
    card: colors.surface,
    text: colors.text,
    primary: colors.accent,
    border: colors.border,
    notification: colors.danger,
  },
};

/** Root navigator: (auth) routes when signed out, (app) routes when signed in. */
export default function RootLayout() {
  const isAuthenticated = useSession((s) => s.isAuthenticated);
  const booting = useSession((s) => s.status === 'booting');
  const [fontsLoaded, fontError] = useFonts({
    Manrope_400Regular,
    Manrope_500Medium,
    Manrope_600SemiBold,
    Manrope_700Bold,
    Manrope_800ExtraBold,
  });
  const ready = fontsLoaded || !!fontError;

  // Real mode: resume the session from the keystore (keys + refresh token). Mock: start signed out.
  useEffect(() => {
    if (API_MODE === 'real') void bootstrapSession();
    else useSession.getState().markSignedOut();
  }, []);

  useEffect(() => {
    if (ready && !booting) SplashScreen.hideAsync();
  }, [ready, booting]);

  if (!ready || booting) return null;

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <QueryClientProvider client={queryClient}>
        <ThemeProvider value={navigationTheme}>
          <StatusBar style="light" />
          <Stack screenOptions={{ headerShown: false }}>
            <Stack.Screen name="index" />
            <Stack.Protected guard={isAuthenticated}>
              <Stack.Screen name="(app)" />
            </Stack.Protected>
            <Stack.Protected guard={!isAuthenticated}>
              <Stack.Screen name="(auth)" />
            </Stack.Protected>
          </Stack>
        </ThemeProvider>
      </QueryClientProvider>
    </GestureHandlerRootView>
  );
}
