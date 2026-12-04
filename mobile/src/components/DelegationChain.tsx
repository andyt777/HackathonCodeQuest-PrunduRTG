import Ionicons from '@expo/vector-icons/Ionicons';
import { Fragment } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { ZoomIn } from 'react-native-reanimated';

import { Text } from '@/components/ui/Text';
import type { ChainNode } from '@/api/types';
import { colors, spacing, typography } from '@/theme';

import { Avatar } from './Avatar';

/**
 * Groups chain nodes into levels: level 0 is the creator, level n holds everyone
 * delegated by someone on level n-1. "X → Y → Z și T" becomes [[X], [Y], [Z, T]].
 * Withdrawn delegations are not shown.
 */
export function chainToLevels(chain: ChainNode[]): ChainNode[][] {
  const visible = chain.filter((n) => n.status !== 'withdrawn');
  const levels: ChainNode[][] = [];
  let current = visible.filter((n) => n.delegatedById === null);
  const seen = new Set<string>();
  while (current.length > 0) {
    current.forEach((n) => seen.add(n.user.id));
    levels.push(current);
    const ids = new Set(current.map((n) => n.user.id));
    current = visible.filter((n) => n.delegatedById !== null && ids.has(n.delegatedById) && !seen.has(n.user.id));
  }
  return levels;
}

/** Plain-language form for screen readers: "Ana → Mihai → Ioana și Redactor". */
export function chainSentence(levels: ChainNode[][]): string {
  const join = (names: string[]) =>
    names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} și ${names.at(-1)}`;
  return levels.map((lvl) => join(lvl.map((n) => n.user.name.split(' ')[0]))).join(' → ');
}

function ringFor(node: ChainNode) {
  switch (node.status) {
    case 'creator':
      return { ringColor: colors.silk };
    case 'accepted':
      return { ringColor: colors.accent };
    case 'pending':
      return { ringColor: colors.textMuted, dashed: true };
    case 'refused':
    case 'withdrawn':
      return { ringColor: colors.border, dimmed: true };
  }
}

type Props = {
  chain: ChainNode[];
  /** compact = above a TaskCard; full = task detail, with names under avatars. */
  variant?: 'compact' | 'full';
};

/** Delegation chain X → Y → Z și T (criterion 8). Nodes pop in one after another. */
export function DelegationChain({ chain, variant = 'compact' }: Props) {
  const levels = chainToLevels(chain);
  const full = variant === 'full';
  const size = full ? 40 : 26;
  let order = 0;

  return (
    <View
      accessible
      accessibilityLabel={`Lanț de delegare: ${chainSentence(levels)}`}
      style={styles.row}>
      {levels.map((level, i) => (
        <Fragment key={level.map((n) => n.user.id).join('-')}>
          {i > 0 && (
            <Ionicons
              name="arrow-forward"
              size={full ? 16 : 12}
              color={colors.textMuted}
              style={full ? styles.arrowFull : undefined}
            />
          )}
          <View style={[styles.level, level.length > 1 && styles.branch]}>
            {level.map((node) => (
              <Animated.View
                key={node.user.id}
                entering={ZoomIn.delay(order++ * 90).springify()}
                style={[styles.node, !full && styles.nodeCompact]}>
                <Avatar user={node.user} size={size} {...ringFor(node)} />
                {full && (
                  <Text style={styles.name} numberOfLines={1}>
                    {node.user.name.split(' ')[0]}
                  </Text>
                )}
                {full && node.status === 'pending' && <Text style={styles.pending}>în așteptare</Text>}
              </Animated.View>
            ))}
          </View>
        </Fragment>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, flexWrap: 'wrap' },
  level: { gap: spacing.xs },
  // Siblings delegated from the same node ("Z și T") sit in a bracketed column.
  branch: {
    borderLeftWidth: 1.5,
    borderColor: colors.textMuted,
    paddingLeft: spacing.xs,
    borderTopLeftRadius: 6,
    borderBottomLeftRadius: 6,
  },
  node: { alignItems: 'center', minWidth: 52 },
  nodeCompact: { minWidth: 0 },
  arrowFull: { marginBottom: 16 },
  name: { color: colors.text, fontSize: typography.label, marginTop: 4, maxWidth: 64 },
  pending: { color: colors.textMuted, fontSize: 9 },
});
