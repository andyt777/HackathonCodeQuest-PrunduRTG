import Ionicons from '@expo/vector-icons/Ionicons';
import { router, Stack } from 'expo-router';
import { Pressable } from 'react-native';

import { colors, fonts } from '@/theme';

function NotificationsBell() {
  // Unread counter and offline indicator are added in E5 / E7.
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Notificări"
      hitSlop={10}
      onPress={() => router.push('/notifications')}>
      <Ionicons name="notifications-outline" size={22} color={colors.text} />
    </Pressable>
  );
}

/** Signed-in area: tabs + every detail screen from §14.2, sharing one header. */
export default function AppLayout() {
  return (
    <Stack
      screenOptions={{
        headerStyle: { backgroundColor: colors.background },
        headerTintColor: colors.text,
        headerTitleStyle: { fontFamily: fonts.bold, fontSize: 17 },
        headerShadowVisible: false,
        contentStyle: { backgroundColor: colors.background },
        headerRight: () => <NotificationsBell />,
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
      <Stack.Screen name="notifications" options={{ title: 'Notificări', headerRight: () => null }} />
      <Stack.Screen name="devices" options={{ title: 'Dispozitive' }} />
      <Stack.Screen name="alerts/[id]" options={{ title: 'Alertă Santinela' }} />
      <Stack.Screen name="settings" options={{ title: 'Setări' }} />
      <Stack.Screen
        name="revoked"
        options={{ headerShown: false, gestureEnabled: false }}
      />
    </Stack>
  );
}
