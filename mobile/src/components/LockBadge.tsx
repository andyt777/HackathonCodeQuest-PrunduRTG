import Ionicons from '@expo/vector-icons/Ionicons';
import { Pressable, StyleSheet } from 'react-native';

import { Text } from '@/components/ui/Text';
import { colors, spacing, typography } from '@/theme';

type Props = {
  circleSize: number;
  /** Long-press opens the circle of people holding the key (CircleAvatars, later). */
  onLongPress?: () => void;
};

/** "E2E · cerc 4": the task is end-to-end encrypted and 4 participants hold its key. */
export function LockBadge({ circleSize, onLongPress }: Props) {
  return (
    <Pressable
      onLongPress={onLongPress}
      accessibilityLabel={`Criptat end-to-end, ${circleSize} persoane au cheia`}
      style={styles.badge}>
      <Ionicons name="lock-closed" size={11} color={colors.accent} />
      <Text style={styles.text}>E2E · cerc {circleSize}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: spacing.sm,
    paddingVertical: 3,
    borderRadius: 999,
    backgroundColor: colors.accentSoft,
  },
  text: { color: colors.accent, fontSize: typography.label, fontWeight: '600' },
});
