import { Stack } from 'expo-router';

import { colors } from '@/theme';

export default function AuthLayout() {
  return (
    <Stack
      screenOptions={{
        headerStyle: { backgroundColor: colors.background },
        headerTintColor: colors.text,
        contentStyle: { backgroundColor: colors.background },
      }}>
      <Stack.Screen name="welcome" options={{ headerShown: false }} />
      <Stack.Screen name="register" options={{ title: 'Creează cont' }} />
      <Stack.Screen name="login" options={{ title: 'Autentificare' }} />
      <Stack.Screen name="unlock" options={{ title: 'Deblocare' }} />
    </Stack>
  );
}
