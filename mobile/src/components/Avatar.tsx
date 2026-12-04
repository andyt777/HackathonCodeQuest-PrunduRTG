import { StyleSheet, Text, View } from 'react-native';

import type { UserSummary } from '@/api/types';
import { colors } from '@/theme';

type Props = {
  user: UserSummary;
  size?: number;
  /** Ring colour; dashed when the assignment is still pending. */
  ringColor?: string;
  dashed?: boolean;
  dimmed?: boolean;
};

/** Initials avatar. Humans are circles, AI agents are rounded squares (visibly "special members"). */
export function Avatar({ user, size = 32, ringColor = colors.border, dashed, dimmed }: Props) {
  const isAgent = user.type === 'agent';
  return (
    <View
      style={[
        styles.base,
        {
          width: size,
          height: size,
          borderRadius: isAgent ? size * 0.28 : size / 2,
          borderColor: ringColor,
          borderStyle: dashed ? 'dashed' : 'solid',
          backgroundColor: isAgent ? colors.cardElevated : colors.background,
          opacity: dimmed ? 0.45 : 1,
        },
      ]}>
      <Text style={[styles.initials, { fontSize: size * 0.36, color: isAgent ? colors.gold : colors.text }]}>
        {user.initials}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  base: { alignItems: 'center', justifyContent: 'center', borderWidth: 2 },
  initials: { fontWeight: '700', letterSpacing: 0.5 },
});
