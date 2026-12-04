import type { ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { Spider } from '@/components/mascot/Spider';
import { Screen } from '@/components/ui/Screen';
import { Surface } from '@/components/ui/Surface';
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

/** Screen still being built: the spider explains what will be here and in which stage. */
export function PlaceholderScreen({ title, description, stage, children }: Props) {
  return (
    <Screen noTopInset>
      <ScrollView contentContainerStyle={styles.content}>
        <Surface style={styles.card}>
          <View style={styles.row}>
            <Spider size={52} mood="thinking" />
            <View style={styles.badge}>
              <Text style={styles.stage}>În lucru · {stage}</Text>
            </View>
          </View>
          <Text style={styles.title}>{title}</Text>
          <Text style={styles.description}>{description}</Text>
        </Surface>
        {children}
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { padding: spacing.lg, gap: spacing.lg },
  card: { padding: spacing.lg, gap: spacing.sm },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  badge: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radius.pill,
    backgroundColor: colors.surfaceHigh,
  },
  stage: { color: colors.textMuted, fontSize: typography.label, fontWeight: '700', letterSpacing: 0.5 },
  title: { color: colors.text, fontSize: 20, fontWeight: '700', letterSpacing: -0.3 },
  description: { color: colors.textMuted, fontSize: typography.body, lineHeight: 21 },
});
