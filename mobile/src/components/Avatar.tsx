import { LinearGradient } from 'expo-linear-gradient';
import { StyleSheet, View } from 'react-native';

import type { UserSummary } from '@/api/types';
import { Text } from '@/components/ui/Text';
import { colors, personGradient } from '@/theme';

type Props = {
  user: UserSummary;
  /** Outer size, ring included (the footprint never changes with the ring). */
  size?: number;
  /** Status ring, e.g. dew = holds the key; dashed = pending. None by default. */
  ringColor?: string;
  dashed?: boolean;
  dimmed?: boolean;
};

/** AI agents are silver silk; people get a stable hue of their own. */
const AGENT_GRADIENT: [string, string] = ['#F1F4F9', '#9AA6BC'];

/**
 * Initials avatar. People are circles with their own gradient; agents are rounded squares in
 * silver, so a glance tells who is human. The status ring sits outside the fill with a thin gap.
 */
export function Avatar({ user, size = 32, ringColor, dashed, dimmed }: Props) {
  const isAgent = user.type === 'agent';
  const inner = size - 6;
  const shape = (s: number) => (isAgent ? s * 0.3 : s / 2);
  return (
    <View
      style={[
        styles.ring,
        {
          width: size,
          height: size,
          borderRadius: shape(size),
          borderColor: ringColor ?? 'transparent',
          borderStyle: dashed ? 'dashed' : 'solid',
          opacity: dimmed ? 0.4 : 1,
        },
      ]}>
      <LinearGradient
        colors={isAgent ? AGENT_GRADIENT : personGradient(user.id)}
        start={{ x: 0.15, y: 0 }}
        end={{ x: 0.85, y: 1 }}
        style={[styles.fill, { width: inner, height: inner, borderRadius: shape(inner) }]}>
        <Text style={[styles.initials, { fontSize: Math.max(9, inner * 0.38) }]}>{user.initials}</Text>
      </LinearGradient>
    </View>
  );
}

const styles = StyleSheet.create({
  ring: { alignItems: 'center', justifyContent: 'center', borderWidth: 1.5 },
  fill: { alignItems: 'center', justifyContent: 'center' },
  initials: { color: colors.paperInk, fontWeight: '800', letterSpacing: 0.3 },
});
