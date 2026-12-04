import Ionicons from '@expo/vector-icons/Ionicons';
import { Pressable, StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle, withSpring, type SharedValue } from 'react-native-reanimated';

import { Text } from '@/components/ui/Text';
import type { WebNode } from '@/api/types';
import { Avatar } from '@/components/Avatar';
import { colors } from '@/theme';

import type { Placed } from './geometry';

export const NODE = 40;
const LIFT = { mass: 1, damping: 14, stiffness: 220 };

export type NodeState = 'normal' | 'holder' | 'former' | 'outside' | 'fogged';

type Props = {
  node: WebNode;
  index: number;
  at: Placed;
  state: NodeState;
  focused: boolean;
  /** Index of the node a dragged task hovers over (-1 = none). */
  hoverIdx: SharedValue<number>;
  onPress: () => void;
};

const RING: Record<NodeState, { color: string; dashed?: boolean; opacity: number }> = {
  normal: { color: 'transparent', opacity: 1 },
  holder: { color: colors.accent, opacity: 1 },
  former: { color: colors.textMuted, dashed: true, opacity: 0.75 },
  outside: { color: 'transparent', opacity: 0.5 },
  fogged: { color: 'transparent', opacity: 0.28 },
};

/** A person or agent on the web: avatar on its clearance ring, first name and a load bar. */
export function WebNodeView({ node, index, at, state, focused, hoverIdx, onPress }: Props) {
  const ring = RING[state];
  const hoverStyle = useAnimatedStyle(() => {
    const hover = hoverIdx.get() === index;
    return {
      transform: [{ scale: withSpring(hover ? 1.25 : focused ? 1.15 : 1, LIFT) }],
      borderColor: hover ? colors.action : 'transparent',
    };
  });
  const loadColor = node.load > 0.75 ? colors.warning : node.load > 0.45 ? colors.silk : colors.success;

  return (
    <Pressable
      onPress={onPress}
      hitSlop={8}
      accessibilityRole="button"
      accessibilityLabel={`${node.user.name}${state === 'holder' ? ', are cheia' : ''}${state === 'fogged' ? ', fără clearance' : ''}`}
      style={[styles.root, { left: at.x - 34, top: at.y - NODE / 2, opacity: ring.opacity }]}>
      <Animated.View style={[styles.halo, hoverStyle]}>
        <Avatar user={node.user} size={NODE} ringColor={ring.color} dashed={ring.dashed} />
        {state === 'holder' && (
          <View style={styles.key}>
            <Ionicons name="key" size={9} color={colors.background} />
          </View>
        )}
        {state === 'fogged' && (
          <View style={[styles.key, { backgroundColor: colors.textMuted }]}>
            <Ionicons name="lock-closed" size={9} color={colors.background} />
          </View>
        )}
      </Animated.View>
      <Text style={[styles.name, focused && { color: colors.accent }]} numberOfLines={1}>
        {node.user.name.split(' ')[0]}
      </Text>
      <View style={styles.load}>
        <View style={[styles.loadFill, { width: `${Math.round(node.load * 100)}%`, backgroundColor: loadColor }]} />
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: { position: 'absolute', width: 68, alignItems: 'center' },
  halo: { borderRadius: NODE, borderWidth: 2, padding: 2 },
  key: {
    position: 'absolute',
    right: -2,
    bottom: -2,
    width: 16,
    height: 16,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.accent,
    borderWidth: 2,
    borderColor: colors.background,
  },
  name: { color: colors.text, fontSize: 10.5, fontWeight: '600', marginTop: 2 },
  load: { width: 30, height: 3, borderRadius: 2, backgroundColor: colors.border, marginTop: 3, overflow: 'hidden' },
  loadFill: { height: '100%' },
});
