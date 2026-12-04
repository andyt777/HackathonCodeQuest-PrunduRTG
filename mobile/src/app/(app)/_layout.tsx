import { Stack } from 'expo-router';
import { useEffect } from 'react';

import { LiveNotifications } from '@/components/notifications/LiveNotifications';
import { record } from '@/log/localLog';
import { NotificationBell } from '@/components/notifications/NotificationBell';
import { colors, fonts } from '@/theme';

/** Signed-in area: tabs + every detail screen from §14.2, sharing one header, plus live notifications. */
export default function AppLayout() {
  useEffect(() => {
    record('Sesiune deschisă pe acest dispozitiv');
  }, []);

  return (
    <>
    <Stack
      screenOptions={{
        headerStyle: { backgroundColor: colors.background },
        headerTintColor: colors.text,
        headerTitleStyle: { fontFamily: fonts.bold, fontSize: 17 },
        headerShadowVisible: false,
        contentStyle: { backgroundColor: colors.background },
        headerRight: () => <NotificationBell framed={false} />,
      }}>
      <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
      <Stack.Screen name="task/new" options={{ title: 'Task nou' }} />
      <Stack.Screen name="task/[id]/index" options={{ headerShown: false, title: 'Detaliu task' }} />
      <Stack.Screen name="task/[id]/delegate" options={{ title: 'Delegare' }} />
      <Stack.Screen name="task/[id]/split" options={{ title: 'Împărțire în subtaskuri' }} />
      <Stack.Screen name="task/[id]/timeline" options={{ title: 'Istoricul taskului' }} />
      <Stack.Screen name="doc/[id]" options={{ title: 'Spider · document' }} />
      <Stack.Screen name="agent/[id]" options={{ title: 'Legitimație agent' }} />
      <Stack.Screen name="user/[id]" options={{ title: 'Profil coleg' }} />
      <Stack.Screen name="meet" options={{ headerShown: false, title: 'Ședință' }} />
      <Stack.Screen name="notifications" options={{ title: 'Notificări', headerRight: () => null }} />
      <Stack.Screen name="devices" options={{ title: 'Dispozitive' }} />
      <Stack.Screen name="groups" options={{ title: 'Grupuri' }} />
      <Stack.Screen name="alerts/[id]" options={{ title: 'Alertă Santinela' }} />
      <Stack.Screen name="settings" options={{ title: 'Setări' }} />
      <Stack.Screen name="journal" options={{ title: 'Jurnal local' }} />
      <Stack.Screen
        name="revoked"
        options={{ headerShown: false, gestureEnabled: false }}
      />
    </Stack>
    {/* Live events lowered on the spider's thread, above every screen. */}
    <LiveNotifications />
    </>
  );
}
