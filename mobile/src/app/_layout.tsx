// Must run before anything generates random bytes (noble reads globalThis.crypto).
import '@/crypto/polyfill';

import { DarkTheme, Stack, ThemeProvider } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { ActivityIndicator, View } from 'react-native';

import { bootstrapSession } from '@/account/bootstrap';
import { useSession } from '@/store/session';
import { colors } from '@/theme';

const navigationTheme = {
  ...DarkTheme,
  colors: {
    ...DarkTheme.colors,
    background: colors.background,
    card: colors.card,
    text: colors.text,
    primary: colors.accent,
    border: colors.border,
    notification: colors.danger,
  },
};

/** Root navigator: (auth) routes when signed out, (app) routes when signed in. */
export default function RootLayout() {
  const status = useSession((s) => s.status);

  useEffect(() => {
    void bootstrapSession();
  }, []);

  if (status === 'booting') {
    return (
      <View style={{ flex: 1, backgroundColor: colors.background, alignItems: 'center', justifyContent: 'center' }}>
        <StatusBar style="light" />
        <ActivityIndicator color={colors.accent} />
      </View>
    );
  }

  const isAuthenticated = status === 'signedIn';
  return (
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
  );
}
