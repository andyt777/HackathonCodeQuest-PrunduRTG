import { LinearGradient } from 'expo-linear-gradient';
import { Pressable, StyleSheet, View } from 'react-native';
import Animated, {
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  type SharedValue,
} from 'react-native-reanimated';
import Svg, { Defs, Ellipse, RadialGradient, Stop } from 'react-native-svg';

import { Text } from '@/components/ui/Text';
import { colors } from '@/theme';

export const FOLDER_W = 250;
export const FOLDER_H = 190;
/** How far the folder drops, and how much it shrinks, when it opens (room for the pills above). */
export const OPEN_DROP = 56;
export const OPEN_SCALE = 0.78;

const PRESS = { mass: 1, damping: 18, stiffness: 260 };

/** Paper rise: hidden in the pocket when closed, peeking when pressed, out when open. */
function paperY(open: number, press: number, lift: number) {
  'worklet';
  return interpolate(open, [0, 1], [34, -12 * lift]) - press * 14 * (1 - open);
}

type Props = {
  /** 0 = closed, 1 = open (shared driver owned by the Dosar screen). */
  open: SharedValue<number>;
  /** Ambient clock in radians, for the idle float. */
  clock: SharedValue<number>;
  /** 0..1 pulse when something lands in the folder or a tap is refused. */
  bump: SharedValue<number>;
  label: string;
  sublabel: string;
  onPress: () => void;
  disabled?: boolean;
};

/**
 * The Dosar: a folder with a tab, two papers peeking out and a front flap that tilts open.
 * Inspired by React Bits FolderFloat, rebuilt with Reanimated: one `open` driver fans out to
 * the flap angle, the papers' rise and the folder's drop/scale.
 */
export function Folder({ open, clock, bump, label, sublabel, onPress, disabled }: Props) {
  const press = useSharedValue(0);

  const rootStyle = useAnimatedStyle(() => {
    const o = open.get();
    const float = Math.sin(clock.get()) * 4 * (1 - o);
    return {
      transform: [
        { translateY: o * OPEN_DROP + float },
        { scale: (1 - o * (1 - OPEN_SCALE)) * (1 + bump.get() * 0.06) },
      ],
    };
  });
  const flapStyle = useAnimatedStyle(() => ({
    transform: [
      { perspective: 600 },
      { rotateX: `${-(open.get() * 26 + press.get() * 9 * (1 - open.get()))}deg` },
    ],
  }));
  // Both papers share the same driver; the back one rises a little less.
  const paperBack = useAnimatedStyle(() => ({
    transform: [{ translateY: paperY(open.get(), press.get(), 0.6) }],
  }));
  const paperFront = useAnimatedStyle(() => ({
    transform: [{ translateY: paperY(open.get(), press.get(), 1) }],
  }));

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${label}, ${sublabel}. Atinge ca să deschizi dosarul.`}
      disabled={disabled}
      onPress={onPress}
      onPressIn={() => press.set(withSpring(1, PRESS))}
      onPressOut={() => press.set(withSpring(0, PRESS))}>
      <Animated.View style={[styles.root, rootStyle]}>
        {/* soft silk light under the folder, so it lifts off the ink */}
        <Svg style={styles.glow} width={FOLDER_W + 120} height={120} pointerEvents="none">
          <Defs>
            <RadialGradient id="folderGlow" cx="50%" cy="50%" rx="50%" ry="50%">
              <Stop offset="0" stopColor={colors.silk} stopOpacity="0.16" />
              <Stop offset="1" stopColor={colors.silk} stopOpacity="0" />
            </RadialGradient>
          </Defs>
          <Ellipse cx={(FOLDER_W + 120) / 2} cy={60} rx={(FOLDER_W + 120) / 2} ry={60} fill="url(#folderGlow)" />
        </Svg>
        <View style={styles.tab} />
        <LinearGradient colors={['#2E2720', '#1C1814']} style={styles.back} />
        <Animated.View style={[styles.paper, styles.paperBack, paperBack]} />
        <Animated.View style={[styles.paper, paperFront]}>
          <LinearGradient colors={['#F7F1E8', '#DCCFBD']} style={StyleSheet.absoluteFill} />
        </Animated.View>
        <Animated.View style={[styles.front, flapStyle]}>
          <LinearGradient
            colors={['#4F4337', '#2C251E']}
            style={[StyleSheet.absoluteFill, { borderRadius: 20 }]}
          />
          <View style={styles.label}>
            <Text style={styles.labelText}>{label}</Text>
            <Text style={styles.sublabel}>{sublabel}</Text>
          </View>
        </Animated.View>
      </Animated.View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: { width: FOLDER_W, height: FOLDER_H },
  glow: { position: 'absolute', left: -60, bottom: -58 },
  tab: {
    position: 'absolute',
    left: 10,
    top: 0,
    width: 102,
    height: 40,
    borderTopLeftRadius: 15,
    borderTopRightRadius: 15,
    backgroundColor: '#2E2720',
  },
  back: { position: 'absolute', left: 0, right: 0, top: 16, bottom: 0, borderRadius: 18 },
  paper: {
    position: 'absolute',
    left: 18,
    right: 18,
    top: 34,
    height: 110,
    borderRadius: 9,
    overflow: 'hidden',
  },
  paperBack: { left: 28, right: 28, top: 28, backgroundColor: '#CDBFA9' },
  front: {
    position: 'absolute',
    left: -7,
    right: -7,
    bottom: 0,
    height: 140,
    borderRadius: 20,
    transformOrigin: ['50%', '100%', 0],
    borderWidth: 1,
    borderColor: 'rgba(217,205,187,0.16)',
    borderTopColor: 'rgba(217,205,187,0.32)',
  },
  label: { position: 'absolute', left: 24, bottom: 20 },
  labelText: { color: colors.text, fontSize: 16, fontWeight: '600' },
  sublabel: { color: colors.textMuted, fontSize: 12.5, marginTop: 2 },
});
