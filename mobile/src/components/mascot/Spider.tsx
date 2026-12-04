import { useEffect } from 'react';
import { View } from 'react-native';
import Animated, {
  useAnimatedProps,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Circle, Ellipse, G, Path, Rect } from 'react-native-svg';

import { colors } from '@/theme';

const AnimatedEllipse = Animated.createAnimatedComponent(Ellipse);

export type SpiderMood = 'idle' | 'happy' | 'thinking' | 'worried';

type Props = {
  size?: number;
  mood?: SpiderMood;
  /** Draw the silk thread going up from the head (for hanging poses). */
  thread?: boolean;
};

const MOUTH: Record<SpiderMood, string> = {
  idle: 'M46 45 Q50 47.5 54 45',
  happy: 'M44.5 44 Q50 50 55.5 44',
  thinking: 'M46.5 46 L53.5 45',
  worried: 'M45.5 47 Q50 43.5 54.5 47',
};

// Left legs as [hipX, hipY, kneeX, kneeY, footX, footY]; the right side mirrors x around 50.
const LEGS: number[][] = [
  [39, 52, 24, 34, 14, 40],
  [38, 57, 20, 48, 9, 57],
  [38, 62, 20, 64, 11, 75],
  [40, 67, 27, 78, 22, 90],
];
const legPath = ([hx, hy, kx, ky, fx, fy]: number[]) => `M${hx} ${hy} Q${kx} ${ky} ${fx} ${fy}`;
const LEG_PATHS = [
  ...LEGS.map(legPath),
  ...LEGS.map(([hx, hy, kx, ky, fx, fy]) => legPath([100 - hx, hy, 100 - kx, ky, 100 - fx, fy])),
];

/**
 * REȚEAUA mascot: the Spider agent. Friendly vector spider in the spec palette,
 * with a gold keyhole on its back (the circle of people who hold the key).
 * Idle animation: a blink every few seconds. Respects reduced motion.
 */
export function Spider({ size = 96, mood = 'idle', thread = false }: Props) {
  const eye = useSharedValue(1);
  const reduced = useReducedMotion();

  useEffect(() => {
    if (reduced) return;
    eye.set(
      withRepeat(
        withSequence(withDelay(2600, withTiming(0.1, { duration: 70 })), withTiming(1, { duration: 110 })),
        -1,
      ),
    );
  }, [eye, reduced]);

  const eyeProps = useAnimatedProps(() => ({ ry: 4.6 * eye.get() }));

  return (
    <View style={{ width: size, height: size }} accessibilityLabel="Spider, mascota REȚEAUA">
      <Svg width={size} height={size} viewBox="0 0 100 100">
        {thread && <Rect x={49.4} y={-40} width={1.2} height={70} fill={colors.textMuted} opacity={0.7} />}
        <G stroke={colors.accent} strokeWidth={3.2} strokeLinecap="round" fill="none">
          {LEG_PATHS.map((d) => (
            <Path key={d} d={d} />
          ))}
        </G>
        {/* abdomen */}
        <Ellipse cx={50} cy={66} rx={17} ry={19} fill={colors.cardElevated} stroke={colors.accent} strokeWidth={2.5} />
        {/* gold keyhole */}
        <Circle cx={50} cy={63} r={4.2} fill={colors.gold} />
        <Path d="M48 65.5 L52 65.5 L53.2 74 L46.8 74 Z" fill={colors.gold} />
        {/* head */}
        <Circle cx={50} cy={40} r={14} fill={colors.card} stroke={colors.accent} strokeWidth={2.5} />
        {/* eyes */}
        <AnimatedEllipse cx={44.5} cy={37} rx={4.2} fill={colors.text} animatedProps={eyeProps} />
        <AnimatedEllipse cx={55.5} cy={37} rx={4.2} fill={colors.text} animatedProps={eyeProps} />
        <Circle cx={45.3} cy={37.8} r={1.9} fill={colors.background} />
        <Circle cx={56.3} cy={37.8} r={1.9} fill={colors.background} />
        {mood === 'thinking' && <Path d="M40 30 L48 31.5" stroke={colors.accent} strokeWidth={1.6} strokeLinecap="round" />}
        <Path d={MOUTH[mood]} stroke={colors.text} strokeWidth={1.8} strokeLinecap="round" fill="none" />
      </Svg>
    </View>
  );
}
