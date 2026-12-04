import Ionicons from '@expo/vector-icons/Ionicons';
import { router, Tabs } from 'expo-router';
import type { ComponentProps } from 'react';
import { Pressable } from 'react-native';

import { useProposals } from '@/api/hooks';
import { colors } from '@/theme';

type IconName = ComponentProps<typeof Ionicons>['name'];

const TABS: { name: string; title: string; icon: IconName }[] = [
  { name: 'home', title: 'Acasă', icon: 'home-outline' },
  { name: 'tasks', title: 'Taskuri', icon: 'checkbox-outline' },
  { name: 'approvals', title: 'Aprobări', icon: 'albums-outline' },
  { name: 'panza', title: 'Pânza', icon: 'git-network-outline' },
  { name: 'team', title: 'Echipă', icon: 'people-outline' },
];

export default function TabsLayout() {
  const pending = useProposals().data?.length ?? 0;
  return (
    <Tabs
      screenOptions={{
        headerStyle: { backgroundColor: colors.background },
        headerTintColor: colors.text,
        headerTitleStyle: { fontWeight: '700' },
        tabBarStyle: { backgroundColor: colors.card, borderTopColor: colors.border },
        tabBarActiveTintColor: colors.accent,
        tabBarInactiveTintColor: colors.textMuted,
        sceneStyle: { backgroundColor: colors.background },
        headerRight: () => (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Notificări"
            hitSlop={10}
            style={{ marginRight: 16 }}
            onPress={() => router.push('/notifications')}>
            <Ionicons name="notifications-outline" size={22} color={colors.text} />
          </Pressable>
        ),
      }}>
      {TABS.map((tab) => (
        <Tabs.Screen
          key={tab.name}
          name={tab.name}
          options={{
            title: tab.title,
            tabBarIcon: ({ color, size }) => (
              <Ionicons name={tab.icon} size={size} color={String(color)} />
            ),
            ...(['approvals', 'home', 'panza', 'team'].includes(tab.name) && { headerShown: false }),
            ...(tab.name === 'approvals' && {
              headerShown: false,
              tabBarBadge: pending > 0 ? pending : undefined,
              tabBarBadgeStyle: { backgroundColor: colors.gold, color: colors.background, fontWeight: '700' },
            }),
          }}
        />
      ))}
      {/* Ședința moves to a button on Acasă (leader); the route stays reachable. */}
      <Tabs.Screen name="meet" options={{ href: null, title: 'Ședință' }} />
    </Tabs>
  );
}
