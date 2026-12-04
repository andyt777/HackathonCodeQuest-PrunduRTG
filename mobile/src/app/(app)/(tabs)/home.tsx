import { router } from 'expo-router';
import { StyleSheet, View } from 'react-native';

import { useMe } from '@/api/hooks';
import { Button } from '@/components/Button';
import { DosarHome } from '@/components/dosar/DosarHome';
import { PlaceholderScreen } from '@/components/PlaceholderScreen';
import { colors } from '@/theme';

/** Acasă, by role (§14.3): leader/manager get the Dosar; members keep the spec's daily view. */
export default function HomeScreen() {
  const { data: me, isPending } = useMe();

  if (isPending) return <View style={styles.root} />;
  if (me?.role === 'leader' || me?.role === 'manager') return <DosarHome />;

  return (
    <PlaceholderScreen
      stage="E6"
      title="Acasă"
      description="Membru: „Primite azi” (glisare accept/refuz cu motiv), „În lucru” cu termene, „Aștept aprobare”, notificări recente.">
      <Button label="Setări" variant="secondary" onPress={() => router.push('/settings')} />
    </PlaceholderScreen>
  );
}

const styles = StyleSheet.create({ root: { flex: 1, backgroundColor: colors.background } });
