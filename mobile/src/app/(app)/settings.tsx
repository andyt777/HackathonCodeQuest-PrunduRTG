import { useState } from 'react';
import { ScrollView, StyleSheet, Text } from 'react-native';

import { ROLE_LABEL, useProfile } from '@/account/profile';
import { api } from '@/api/client';
import { Button } from '@/components/Button';
import { Card, KeyFingerprint } from '@/components/ui';
import { useSession } from '@/store/session';
import { colors, spacing, typography } from '@/theme';

export default function SettingsScreen() {
  const profile = useProfile();
  const fp = useSession((s) => s.fingerprint);
  const signOut = useSession((s) => s.signOut);
  const [busy, setBusy] = useState(false);

  async function logout() {
    setBusy(true);
    try {
      await api('/auth/logout', { method: 'POST' });
    } catch {
      // Even if the server is unreachable, the keys are removed from this phone.
    }
    await signOut();
  }

  return (
    <ScrollView style={styles.root} contentContainerStyle={styles.content}>
      <Card>
        <Text style={styles.title}>{profile?.name ?? '…'}</Text>
        <Text style={styles.muted}>{profile?.email}</Text>
        <Text style={styles.muted}>{profile ? ROLE_LABEL[profile.role] : ''}</Text>
      </Card>
      <Card>
        <KeyFingerprint value={fp} large />
        <Text style={styles.muted}>
          Compară amprenta cu un coleg ca să verificați că serverul nu a înlocuit cheile. Scanarea prin cod QR și
          biometria se adaugă în etapele următoare.
        </Text>
      </Card>
      <Text style={styles.muted}>
        La deconectare, cheile private și tokenurile sunt șterse de pe acest telefon. Le poți recupera oricând cu
        parola.
      </Text>
      <Button label={busy ? 'Se deconectează…' : 'Deconectare'} variant="secondary" onPress={() => !busy && void logout()} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  content: { padding: spacing.lg, gap: spacing.lg },
  title: { color: colors.text, fontSize: typography.title, fontWeight: '700' },
  muted: { color: colors.textMuted, fontSize: typography.bodySmall, lineHeight: 18 },
});
