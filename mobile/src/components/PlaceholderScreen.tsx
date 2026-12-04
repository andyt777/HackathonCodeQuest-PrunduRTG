import type { ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { Text } from '@/components/ui/Text';
import { colors, radius, spacing, typography } from '@/theme';

type Props = {
  title: string;
  /** What this screen will contain, shown until the stage that implements it. */
  description: string;
  /** Stage (E1…E12) that implements the screen. */
  stage: string;
  children?: ReactNode;
};

/** Temporary screen used by E0 so the whole navigation map from §14.2 is reachable. */
export function PlaceholderScreen({ title, description, stage, children }: Props) {
  return (
    <ScrollView style={styles.root} contentContainerStyle={styles.content}>
      <View style={styles.card}>
        <Text style={styles.stage}>{stage}</Text>
        <Text style={styles.title}>{title}</Text>
        <Text style={styles.description}>{description}</Text>
      </View>
      {children}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  content: { padding: spacing.lg, gap: spacing.lg },
  card: {
    backgroundColor: colors.card,
    borderRadius: radius.card,
    padding: spacing.lg,
    gap: spacing.sm,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  stage: { color: colors.gold, fontSize: typography.label, fontWeight: '700', letterSpacing: 1 },
  title: { color: colors.text, fontSize: typography.title, fontWeight: '700' },
  description: { color: colors.textMuted, fontSize: typography.body, lineHeight: 20 },
});
