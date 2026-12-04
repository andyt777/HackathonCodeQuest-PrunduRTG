import { router } from 'expo-router';
import { ScrollView, StyleSheet, Text } from 'react-native';

import { ROLE_LABEL, useProfile } from '@/account/profile';
import { Button } from '@/components/Button';
import { Card, KeyFingerprint, LockBadge } from '@/components/ui';
import { useSession } from '@/store/session';
import { colors, spacing, typography } from '@/theme';

export default function HomeScreen() {
  const profile = useProfile();
  const fp = useSession((s) => s.fingerprint);
  const canCreate = profile?.role === 'manager' || profile?.role === 'leader';

  return (
    <ScrollView style={styles.root} contentContainerStyle={styles.content}>
      <Card>
        <Text style={styles.hello}>Bună, {profile?.name.split(' ')[0] ?? '…'}</Text>
        <Text style={styles.muted}>
          {profile ? `${ROLE_LABEL[profile.role]} · clearance ${profile.clearance}` : 'Se încarcă profilul…'}
        </Text>
      </Card>
      <Card>
        <LockBadge />
        <Text style={styles.muted}>
          Taskurile tale se criptează și se decriptează doar pe acest telefon. Serverul păstrează numai text criptat.
        </Text>
        <KeyFingerprint value={fp} />
      </Card>
      {canCreate ? <Button label="Task nou" onPress={() => router.push('/task/new')} /> : null}
      <Button label="Taskurile mele" variant="secondary" onPress={() => router.push('/tasks')} />
      {/* The role-specific home (decisions, team load, indicators) is built in E6. */}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  content: { padding: spacing.lg, gap: spacing.lg },
  hello: { color: colors.text, fontSize: typography.title, fontWeight: '700' },
  muted: { color: colors.textMuted, fontSize: typography.body, lineHeight: 20 },
});
