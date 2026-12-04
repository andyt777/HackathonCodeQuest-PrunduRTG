import * as Haptics from 'expo-haptics';
import { useEffect } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import Animated, {
  Easing,
  FadeIn,
  useAnimatedProps,
  useSharedValue,
  withDelay,
  withTiming,
  ZoomIn,
} from 'react-native-reanimated';
import Svg, { Path } from 'react-native-svg';

import type { ChainNode, TaskCircle } from '@/api/types';
import { Avatar } from '@/components/Avatar';
import { chainToLevels } from '@/components/DelegationChain';
import { Text } from '@/components/ui/Text';
import { colors } from '@/theme';

const AnimatedPath = Animated.createAnimatedComponent(Path);

const COL = 104;
const ROW = 96;
const AV = 46;
const STAGGER = 140;

type Props = {
  chain: ChainNode[];
  circle?: TaskCircle;
  selectedId: string | null;
  onSelect: (node: ChainNode) => void;
};

const shortDate = (iso: string) =>
  new Date(iso).toLocaleDateString('ro-RO', { day: 'numeric', month: 'short' }).replace('.', '');

function statusText(n: ChainNode, circle?: TaskCircle) {
  if (circle?.formerHolders.includes(n.user.id)) return 'a pierdut cheia';
  switch (n.status) {
    case 'creator':
      return 'creator';
    case 'accepted':
      return n.viaGroupName ? `grup ${n.viaGroupName}` : 'acceptat';
    case 'pending':
      return 'în așteptare';
    case 'refused':
      return 'a refuzat';
    case 'withdrawn':
      return 'retras';
  }
}

/**
 * The full delegation chain as a silk thread (criterion 8): X → Y → Z și T. Each level is a column,
 * siblings delegated by the same person branch downwards; threads are drawn as curves between
 * delegator and delegate, nodes pop in one after another and the threads draw themselves.
 */
export function ChainThread({ chain, circle, selectedId, onSelect }: Props) {
  const levels = chainToLevels(chain);
  // Position: column = level, row = index inside the level.
  const pos = new Map<string, { x: number; y: number; order: number }>();
  let order = 0;
  levels.forEach((lvl, col) =>
    lvl.forEach((n, row) => pos.set(n.user.id, { x: col * COL + COL / 2, y: row * ROW + AV / 2 + 6, order: order++ })),
  );
  const width = levels.length * COL;
  const height = Math.max(...levels.map((l) => l.length)) * ROW;

  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.scroll}>
      <View style={{ width, height }}>
        <Svg width={width} height={height} style={StyleSheet.absoluteFill}>
          {levels.flat().map((n) => {
            if (!n.delegatedById) return null;
            const a = pos.get(n.delegatedById);
            const b = pos.get(n.user.id);
            if (!a || !b) return null;
            const lost = circle?.formerHolders.includes(n.user.id);
            return (
              <Thread
                key={n.user.id}
                from={a}
                to={b}
                delay={b.order * STAGGER}
                dashed={n.status === 'pending'}
                color={lost || n.status === 'refused' ? colors.textFaint : n.status === 'pending' ? colors.silk : colors.accent}
              />
            );
          })}
        </Svg>
        {levels.flat().map((n) => {
          const p = pos.get(n.user.id)!;
          const lost = circle?.formerHolders.includes(n.user.id);
          const ring =
            n.status === 'creator'
              ? colors.silk
              : n.status === 'pending'
                ? colors.textMuted
                : lost || n.status === 'refused'
                  ? colors.textFaint
                  : colors.accent;
          const selected = selectedId === n.user.id;
          return (
            <Animated.View
              key={n.user.id}
              entering={ZoomIn.delay(p.order * STAGGER).springify().damping(14)}
              style={[styles.node, { left: p.x - COL / 2, top: p.y - AV / 2 - 6 }]}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${n.user.name}, ${statusText(n, circle)}`}
                onPress={() => {
                  Haptics.selectionAsync();
                  onSelect(n);
                }}
                style={styles.press}>
                <View style={[styles.halo, selected && styles.haloOn]}>
                  <Avatar
                    user={n.user}
                    size={AV}
                    ringColor={ring}
                    dashed={n.status === 'pending' || lost}
                    dimmed={n.status === 'refused'}
                  />
                </View>
                <Text style={[styles.name, selected && { color: colors.accent }]} numberOfLines={1}>
                  {n.user.name.split(' ')[0]}
                </Text>
                <Text style={[styles.sub, lost && { color: colors.textFaint }]} numberOfLines={1}>
                  {statusText(n, circle)}
                </Text>
                <Animated.Text entering={FadeIn.delay(p.order * STAGGER + 200)} style={styles.date}>
                  {shortDate(n.at)}
                </Animated.Text>
              </Pressable>
            </Animated.View>
          );
        })}
      </View>
    </ScrollView>
  );
}

/** A curved thread that draws itself from delegator to delegate. */
function Thread({
  from,
  to,
  delay,
  dashed,
  color,
}: {
  from: { x: number; y: number };
  to: { x: number; y: number };
  delay: number;
  dashed: boolean;
  color: string;
}) {
  const draw = useSharedValue(0);
  useEffect(() => {
    draw.set(withDelay(delay, withTiming(1, { duration: 520, easing: Easing.out(Easing.cubic) })));
  }, [draw, delay]);

  const x1 = from.x + AV / 2 + 2;
  const x2 = to.x - AV / 2 - 2;
  const mid = (x1 + x2) / 2;
  const d = `M${x1} ${from.y} C${mid} ${from.y} ${mid} ${to.y} ${x2} ${to.y}`;
  const len = Math.abs(x2 - x1) + Math.abs(to.y - from.y) + 10;
  const props = useAnimatedProps(() => ({ strokeDashoffset: (1 - draw.get()) * len }));

  // Pending delegations stay a faint dashed thread: "not accepted yet".
  if (dashed) {
    return <Path d={d} stroke={color} strokeOpacity={0.5} strokeWidth={2} strokeDasharray="3 5" fill="none" />;
  }
  return (
    <AnimatedPath
      d={d}
      stroke={color}
      strokeWidth={2.2}
      strokeLinecap="round"
      fill="none"
      strokeDasharray={`${len} ${len}`}
      animatedProps={props}
    />
  );
}

const styles = StyleSheet.create({
  scroll: { paddingHorizontal: 10 },
  node: { position: 'absolute', width: COL, alignItems: 'center' },
  press: { alignItems: 'center' },
  halo: { borderRadius: 30, padding: 3, borderWidth: 1.5, borderColor: 'transparent' },
  haloOn: { borderColor: colors.accent, backgroundColor: colors.accentSoft },
  name: { color: colors.text, fontSize: 12.5, fontWeight: '700', marginTop: 4 },
  sub: { color: colors.textMuted, fontSize: 10.5, marginTop: 1 },
  date: { color: colors.textFaint, fontSize: 10, marginTop: 1, fontFamily: 'Manrope_500Medium' },
});
