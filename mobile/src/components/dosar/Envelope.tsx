import { StyleSheet, View } from 'react-native';
import Animated, {
  Extrapolation,
  interpolate,
  interpolateColor,
  Keyframe,
  useAnimatedStyle,
  type SharedValue,
} from 'react-native-reanimated';
import Svg, { Defs, LinearGradient as SvgGradient, Polygon, Stop } from 'react-native-svg';

import { Text } from '@/components/ui/Text';
import type { FolderTask } from '@/api/types';
import { Spider } from '@/components/mascot/Spider';
import { colors } from '@/theme';

import { priorityColor } from './FolderPill';

export const ENV_W = 230;
export const ENV_H = 140;
const FLAP_H = 84;

type Props = {
  /** 0 = hidden below, 1 = in place (follows the folder). */
  open: SharedValue<number>;
  /** 1 while a pill hovers over the envelope. */
  hot: SharedValue<number>;
  /** 0 = flap open, 1 = sealed with the spider seal. */
  seal: SharedValue<number>;
  /** 0..1 the sealed envelope flies off to the Dispatcher. */
  fly: SharedValue<number>;
  /** 0..1 pulse when a task lands inside. */
  bump: SharedValue<number>;
  letter: FolderTask[];
};

const slipIn = new Keyframe({
  0: { opacity: 0, transform: [{ translateY: -40 }] },
  100: { opacity: 1, transform: [{ translateY: 0 }] },
}).duration(380);

/** The letter for the Dispatcher: tasks dropped in stick out as slips; sending seals it. */
export function Envelope({ open, hot, seal, fly, bump, letter }: Props) {
  const rootStyle = useAnimatedStyle(() => {
    const f = fly.get();
    return {
      opacity: open.get() * interpolate(f, [0.6, 1], [1, 0], Extrapolation.CLAMP),
      transform: [
        { translateX: f * 70 },
        { translateY: interpolate(open.get(), [0, 1], [260, 0]) + interpolate(f, [0, 0.2, 1], [0, 16, -640]) },
        { rotate: `${f * -14}deg` },
        { scale: (1 + hot.get() * 0.07 + bump.get() * 0.05) * interpolate(f, [0, 0.2, 1], [1, 0.95, 0.4]) },
      ],
    };
  });
  const glowStyle = useAnimatedStyle(() => ({
    borderColor: interpolateColor(hot.get(), [0, 1], ['rgba(242,184,75,0)', 'rgba(242,184,75,0.9)']),
  }));
  // The flap swings from pointing up (open, behind the slips) to down (sealed, in front).
  const flapBackStyle = useAnimatedStyle(() => ({
    opacity: seal.get() < 0.5 ? 1 : 0,
    transform: [{ perspective: 600 }, { rotateX: `${180 * (1 - seal.get())}deg` }],
  }));
  const flapFrontStyle = useAnimatedStyle(() => ({
    opacity: seal.get() >= 0.5 ? 1 : 0,
    transform: [{ perspective: 600 }, { rotateX: `${180 * (1 - seal.get())}deg` }],
  }));
  const sealStyle = useAnimatedStyle(() => ({
    transform: [{ scale: interpolate(seal.get(), [0.7, 1], [0, 1], Extrapolation.CLAMP) }],
  }));

  const n = letter.length;
  return (
    <Animated.View style={[styles.root, rootStyle]} pointerEvents="none">
      <View style={styles.back} />
      <Animated.View style={[styles.flap, flapBackStyle]}>
        <Flap />
      </Animated.View>
      <View style={styles.slips}>
        {letter.map((t, i) => (
          <Animated.View key={t.id} entering={slipIn} style={[styles.slipWrap, { top: -(14 + Math.min(i, 7) * 6) }]}>
            <View style={[styles.slip, { transform: [{ rotate: `${i % 2 ? 1.5 : -1.5}deg` }] }]}>
              <View style={[styles.slipDot, { backgroundColor: priorityColor(t.priority) }]} />
              <Text style={styles.slipText} numberOfLines={1}>
                {t.title}
              </Text>
            </View>
          </Animated.View>
        ))}
      </View>
      <View style={styles.front}>
        <Svg width={ENV_W} height={ENV_H} style={StyleSheet.absoluteFill}>
          <Defs>
            <SvgGradient id="pocket" x1="0" y1="0" x2="0.3" y2="1">
              <Stop offset="0" stopColor="#F3ECE0" />
              <Stop offset="1" stopColor="#D9CDB9" />
            </SvgGradient>
          </Defs>
          <Polygon points={`0,0 ${ENV_W / 2},${ENV_H * 0.58} ${ENV_W},0 ${ENV_W},${ENV_H} 0,${ENV_H}`} fill="url(#pocket)" />
        </Svg>
        <Text style={styles.count}>
          {n ? `${n} ${n === 1 ? 'task în plic' : 'taskuri în plic'}` : 'Plic gol'}
        </Text>
      </View>
      <Animated.View style={[styles.flap, flapFrontStyle]}>
        <Flap />
      </Animated.View>
      <Animated.View style={[styles.glow, glowStyle]} />
      <Animated.View style={[styles.seal, sealStyle]}>
        <Spider size={34} mood="happy" />
      </Animated.View>
    </Animated.View>
  );
}

function Flap() {
  return (
    <Svg width={ENV_W} height={FLAP_H}>
      <Defs>
        <SvgGradient id="flap" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor="#E6DCCB" />
          <Stop offset="1" stopColor="#CFC2AC" />
        </SvgGradient>
      </Defs>
      <Polygon points={`0,0 ${ENV_W},0 ${ENV_W / 2},${FLAP_H}`} fill="url(#flap)" />
    </Svg>
  );
}

const styles = StyleSheet.create({
  root: { width: ENV_W, height: ENV_H },
  back: { ...StyleSheet.absoluteFill, borderRadius: 12, backgroundColor: '#C2B49D' },
  glow: { ...StyleSheet.absoluteFill, borderRadius: 12, borderWidth: 3 },
  flap: { position: 'absolute', left: 0, top: 0, width: ENV_W, height: FLAP_H, transformOrigin: ['50%', 0, 0] },
  slips: { position: 'absolute', left: 22, right: 22, top: 0, height: 0 },
  slipWrap: { position: 'absolute', left: 0, right: 0, height: 70 },
  slip: {
    flex: 1,
    flexDirection: 'row',
    gap: 6,
    padding: 8,
    borderRadius: 6,
    backgroundColor: '#FDF9F2',
    shadowColor: '#000',
    shadowOpacity: 0.15,
    shadowRadius: 4,
  },
  slipDot: { width: 6, height: 6, borderRadius: 3, marginTop: 4 },
  slipText: { flex: 1, color: colors.paperInk, fontSize: 11, fontWeight: '600' },
  front: {
    ...StyleSheet.absoluteFill,
    borderRadius: 12,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'flex-end',
    paddingBottom: 14,
  },
  count: { color: colors.textFaint, fontSize: 12, fontWeight: '600' },
  seal: {
    position: 'absolute',
    left: ENV_W / 2 - 22,
    top: FLAP_H - 22,
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.background,
    borderWidth: 2,
    borderColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
