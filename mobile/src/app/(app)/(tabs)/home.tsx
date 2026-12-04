import { StyleSheet, View } from 'react-native';

import { useMe } from '@/api/hooks';
import { DosarHome } from '@/components/dosar/DosarHome';
import { MemberHome } from '@/components/home/MemberHome';
import { colors } from '@/theme';

/** Acasă, by role (§14.3): leader/manager get the Dosar; members keep the spec's daily view. */
export default function HomeScreen() {
  const { data: me, isPending } = useMe();

  if (isPending) return <View style={styles.root} />;
  if (me?.role === 'leader' || me?.role === 'manager') return <DosarHome />;

  return <MemberHome />;
}

const styles = StyleSheet.create({ root: { flex: 1, backgroundColor: colors.background } });
