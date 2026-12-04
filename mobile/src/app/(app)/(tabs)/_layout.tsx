import { Tabs } from 'expo-router';

import { useProposals } from '@/api/hooks';
import { TabBar, type TabItem } from '@/components/ui/TabBar';
import { colors } from '@/theme';

export default function TabsLayout() {
  const pending = useProposals().data?.length ?? 0;
  const items: TabItem[] = [
    { name: 'home', title: 'Acasă', icon: 'home-outline', iconActive: 'home' },
    { name: 'tasks', title: 'Taskuri', icon: 'checkbox-outline', iconActive: 'checkbox' },
    { name: 'approvals', title: 'Aprobări', icon: 'albums-outline', iconActive: 'albums', badge: pending || undefined },
    { name: 'panza', title: 'Pânza', icon: 'git-network-outline', iconActive: 'git-network' },
    { name: 'team', title: 'Echipă', icon: 'people-outline', iconActive: 'people' },
  ];

  // Every tab draws its own ScreenHeader, so the navigator header is off.
  return (
    <Tabs
      tabBar={(props) => <TabBar {...props} items={items} />}
      screenOptions={{ headerShown: false, sceneStyle: { backgroundColor: colors.background } }}>
      {items.map((t) => (
        <Tabs.Screen key={t.name} name={t.name} options={{ title: t.title }} />
      ))}
      {/* Ședința moves to a button on Acasă (leader); the route stays reachable. */}
      <Tabs.Screen name="meet" options={{ href: null, title: 'Ședință' }} />
    </Tabs>
  );
}
