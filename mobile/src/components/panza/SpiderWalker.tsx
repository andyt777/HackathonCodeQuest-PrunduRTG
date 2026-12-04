import { useEffect } from 'react';
import { StyleSheet } from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';

import { Spider } from '@/components/mascot/Spider';

import { onThread, type Point } from './geometry';

const SIZE = 34;
const PER_SEGMENT_MS = 1600;

export type Segment = { a: Point; ctrl: Point; b: Point };

type Props = {
  /** The chain's threads in order (creator → … → last delegate). Empty: rest at the hub. */
  segments: Segment[];
  centre: Point;
  clock: SharedValue<number>;
};

/**
 * The mascot walks the chosen task's delegation chain, thread by thread, then starts again.
 * One driver: progress in "segment space" (0 … n), the position is a pure function of it.
 */
export function SpiderWalker({ segments, centre, clock }: Props) {
  const progress = useSharedValue(0);
  const reduced = useReducedMotion();
  const n = segments.length;

  useEffect(() => {
    cancelAnimation(progress);
    progress.set(0);
    if (!n || reduced) return;
    progress.set(withRepeat(withTiming(n, { duration: n * PER_SEGMENT_MS, easing: Easing.linear }), -1));
  }, [n, segments, progress, reduced]);

  const style = useAnimatedStyle(() => {
    if (!n) {
      return {
        transform: [
          { translateX: centre.x - SIZE / 2 },
          { translateY: centre.y - SIZE / 2 + Math.sin(clock.get()) * 3 },
          { rotate: '0deg' },
        ],
      };
    }
    const p = Math.min(progress.get(), n - 0.0001);
    const i = Math.floor(p);
    const t = p - i;
    // Ease within each thread: the spider pauses briefly at every person.
    const e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
    const s = segments[i];
    const at = onThread(s.a, s.ctrl, s.b, e);
    const ahead = onThread(s.a, s.ctrl, s.b, Math.min(1, e + 0.02));
    const angle = Math.atan2(ahead.y - at.y, ahead.x - at.x) * (180 / Math.PI) + 90;
    return {
      transform: [{ translateX: at.x - SIZE / 2 }, { translateY: at.y - SIZE / 2 }, { rotate: `${angle}deg` }],
    };
  });

  return (
    <Animated.View style={[styles.spider, style]} pointerEvents="none">
      <Spider size={SIZE} mood={n ? 'happy' : 'idle'} />
    </Animated.View>
  );
}

const styles = StyleSheet.create({ spider: { position: 'absolute', left: 0, top: 0 } });
