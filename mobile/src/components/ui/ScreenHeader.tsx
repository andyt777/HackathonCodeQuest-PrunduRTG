import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { colors, spacing, typography } from '@/theme';

import { Text } from './Text';

type Props = {
  eyebrow?: string;
  title: string;
  /** Right side: an avatar, a count pill, an action. */
  right?: ReactNode;
};

/** The one header every tab uses: small eyebrow, large title, optional element on the right. */
export function ScreenHeader({ eyebrow, title, right }: Props) {
  return (
    <View style={styles.root}>
      <View style={{ flex: 1 }}>
        {!!eyebrow && <Text style={styles.eyebrow}>{eyebrow}</Text>}
        <Text style={styles.title} accessibilityRole="header">
          {title}
        </Text>
      </View>
      {right}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.md,
    paddingHorizontal: spacing.screen,
    paddingTop: spacing.md,
    paddingBottom: spacing.sm,
  },
  eyebrow: { color: colors.textMuted, fontSize: 12.5, fontWeight: '500' },
  title: { color: colors.text, fontSize: typography.display, fontWeight: '700', letterSpacing: -0.6, marginTop: 2 },
});
