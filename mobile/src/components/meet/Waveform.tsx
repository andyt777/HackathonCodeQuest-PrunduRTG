import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';

import { colors } from '@/theme';

const BARS = 28;
const MAX_H = 64;

/**
 * Live voice wave: every bar is the same driver (`level`, the microphone loudness) shaped by
 * its own phase on one ambient clock, so it breathes when quiet and jumps when someone speaks.
 */
export function Waveform({ level, active }: { level: SharedValue<number>; active: boolean }) {
  const clock = useSharedValue(0);
  const reduced = useReducedMotion();

  useEffect(() => {
    if (reduced || !active) return;
    clock.set(withRepeat(withTiming(Math.PI * 40, { duration: 20_000, easing: Easing.linear }), -1));
  }, [clock, reduced, active]);

  return (
    <View style={styles.row} accessibilityLabel="Undă vocală" accessible>
      {Array.from({ length: BARS }, (_, i) => (
        <Bar key={i} index={i} level={level} clock={clock} active={active} />
      ))}
    </View>
  );
}

function Bar({
  index,
  level,
  clock,
  active,
}: {
  index: number;
  level: SharedValue<number>;
  clock: SharedValue<number>;
  active: boolean;
}) {
  const style = useAnimatedStyle(() => {
    const wave = 0.45 + 0.55 * Math.abs(Math.sin(clock.get() * 1.3 + index * 0.55));
    const centre = 1 - Math.abs(index - (BARS - 1) / 2) / BARS; // taller in the middle
    const h = active ? 6 + (MAX_H - 6) * level.get() * wave * centre : 6;
    // scaleY, not height: no layout pass per frame.
    return { transform: [{ scaleY: h / MAX_H }] };
  });
  return <Animated.View style={[styles.bar, style]} />;
}

const styles = StyleSheet.create({
  row: { height: MAX_H, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4 },
  bar: { width: 5, height: MAX_H, borderRadius: 3, backgroundColor: colors.silk },
});
