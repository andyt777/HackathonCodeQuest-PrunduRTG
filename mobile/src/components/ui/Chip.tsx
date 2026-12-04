import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { colors, radius } from '@/theme';

import { Text } from './Text';

type Props = {
  label: string;
  selected?: boolean;
  disabled?: boolean;
  /** Small coloured dot before the label (status, priority, classification). */
  dot?: string;
  icon?: ReactNode;
  onPress?: () => void;
  maxWidth?: number;
};

/** The one chip: filters, choices in forms, task pickers. Selected = silk (near-white). */
export function Chip({ label, selected, disabled, dot, icon, onPress, maxWidth = 220 }: Props) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityState={{ selected: !!selected, disabled: !!disabled }}
      style={({ pressed }) => [
        styles.chip,
        { maxWidth },
        selected && styles.on,
        disabled && styles.disabled,
        pressed && !selected && styles.pressed,
      ]}>
      {!!dot && <View style={[styles.dot, { backgroundColor: dot }]} />}
      {icon}
      <Text style={[styles.text, selected && styles.textOn]} numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: radius.pill,
    backgroundColor: colors.surfaceRaised,
    borderWidth: 1,
    borderColor: colors.border,
  },
  on: { backgroundColor: colors.action, borderColor: colors.action },
  disabled: { opacity: 0.35 },
  pressed: { backgroundColor: colors.surfaceHigh },
  dot: { width: 7, height: 7, borderRadius: 4 },
  text: { color: colors.text, fontSize: 12.5, fontWeight: '600', flexShrink: 1 },
  textOn: { color: colors.onAction },
});
