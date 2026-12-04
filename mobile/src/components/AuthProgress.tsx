import { StyleSheet, Text, View } from 'react-native';

import type { AuthStage } from '@/account/flows.ts';
import { ProgressBar } from '@/components/forms';
import { colors, spacing, typography } from '@/theme';

const LABELS: Record<AuthStage, string> = {
  keys: 'Se generează cheile tale… (P-256, ML-KEM-768, Ed25519)',
  kdf: 'Se protejează cheile cu parola (PBKDF2, 600.000 de iterații)…',
  server: 'Se comunică cu serverul…',
  restore: 'Se recuperează cheile din backup…',
};

/** Long-running crypto step indicator: PBKDF2 takes several seconds on a phone. */
export function AuthProgress({ stage, fraction }: { stage: AuthStage; fraction: number }) {
  const overall = stage === 'keys' ? 0.02 : stage === 'kdf' ? 0.02 + fraction * 0.9 : stage === 'server' ? 0.95 : 0.98;
  return (
    <View style={styles.root}>
      <Text style={styles.title}>{LABELS[stage]}</Text>
      <ProgressBar value={overall} />
      <Text style={styles.hint}>
        Cheile private nu părăsesc telefonul. Serverul primește doar cheile publice și o copie criptată.
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { gap: spacing.md, paddingVertical: spacing.lg },
  title: { color: colors.text, fontSize: typography.body, fontWeight: '600' },
  hint: { color: colors.textMuted, fontSize: typography.label, lineHeight: 16 },
});
