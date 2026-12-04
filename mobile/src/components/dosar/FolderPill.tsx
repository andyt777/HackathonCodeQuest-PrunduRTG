import Ionicons from '@expo/vector-icons/Ionicons';
import * as Haptics from 'expo-haptics';
import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSpring,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { Text } from '@/components/ui/Text';
import type { FolderTask, Priority } from '@/api/types';
import { colors } from '@/theme';

export const PILL_H = 36;
const ROW = 48;
const GAP = 10;

export const priorityColor = (p: Priority) =>
  p === 'urgenta' || p === 'ridicata' ? colors.warning : p === 'normala' ? colors.success : colors.textMuted;

export type PillSpot = { x: number; y: number; r: number; w: number };
export type Rect = { x: number; y: number; w: number; h: number };

/** Deterministic 0..1 jitter per index (same layout every time). */
const jitter = (i: number) => {
  const x = Math.sin(i * 12.9898 + 4.1414) * 43758.5453;
  return x - Math.floor(x);
};

const pillWidth = (title: string) => Math.min(176, 46 + Math.min(title.length, 22) * 6.4);

/**
 * Packs pills into centred rows (FolderFloat's layout): alternate rows shift a little,
 * each pill leans by a small deterministic angle. x/y are the pill's centre.
 */
export function layoutPills(tasks: FolderTask[], width: number, top: number): PillSpot[] {
  const maxRow = width - 32;
  const rows: { i: number; w: number }[][] = [[]];
  let rowW = 0;
  tasks.forEach((t, i) => {
    const w = pillWidth(t.title);
    const row = rows[rows.length - 1];
    if (row.length && rowW + GAP + w > maxRow) {
      rows.push([]);
      rowW = 0;
    }
    rows[rows.length - 1].push({ i, w });
    rowW += (rows[rows.length - 1].length > 1 ? GAP : 0) + w;
  });
  const spots: PillSpot[] = [];
  rows.forEach((row, ri) => {
    const total = row.reduce((s, p) => s + p.w, 0) + GAP * (row.length - 1);
    let x = (width - total) / 2 + (ri % 2 ? 10 : -10);
    row.forEach(({ i, w }) => {
      const j = jitter(i);
      spots[i] = { x: x + w / 2 + (j - 0.5) * 6, y: top + ri * ROW + PILL_H / 2 - j * 6, r: 7 * (j * 2 - 1), w };
      x += w + GAP;
    });
  });
  return spots;
}

type Props = {
  task: FolderTask;
  index: number;
  count: number;
  spot: PillSpot;
  /** Where pills come from: the open folder's mouth. */
  origin: { x: number; y: number };
  isOpen: boolean;
  /** Ambient clock (radians) for the drift. */
  clock: SharedValue<number>;
  envelope: Rect;
  /** Set to 1 while this pill hovers over the envelope. */
  hot: SharedValue<number>;
  disabled: boolean;
  onDropped: (id: string) => void;
};

const BOUNCE = { mass: 1, damping: 11, stiffness: 170 };
const BACK = { mass: 1, damping: 16, stiffness: 220 };

/** A task pill: rises out of the folder, drifts, and can be dragged into the envelope. */
export function FolderPill({
  task,
  index,
  count,
  spot,
  origin,
  isOpen,
  clock,
  envelope,
  hot,
  disabled,
  onDropped,
}: Props) {
  const enter = useSharedValue(0);
  const dx = useSharedValue(0);
  const dy = useSharedValue(0);
  const lift = useSharedValue(0);
  const drop = useSharedValue(0);
  const wasOver = useSharedValue(false);
  // Guard on the UI thread instead of toggling `enabled`, so the first drag after opening isn't lost.
  const active = useSharedValue(false);
  useEffect(() => {
    active.set(isOpen && !disabled);
  }, [isOpen, disabled, active]);

  useEffect(() => {
    enter.set(
      isOpen
        ? withDelay(180 + index * 55, withSpring(1, BOUNCE))
        : withDelay((count - 1 - index) * 30, withTiming(0, { duration: 320, easing: Easing.in(Easing.quad) })),
    );
  }, [isOpen, index, count, enter]);

  const inside = (x: number, y: number) => {
    'worklet';
    return (
      x > envelope.x - 20 && x < envelope.x + envelope.w + 20 && y > envelope.y - 50 && y < envelope.y + envelope.h + 20
    );
  };
  const landed = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    onDropped(task.id);
  };
  const tick = () => Haptics.selectionAsync();

  const pan = usePanGesture({
    minDistance: 4,
    onBegin: () => {
      'worklet';
      if (!active.get()) return;
      lift.set(withSpring(1, BACK));
      scheduleOnRN(tick);
    },
    onUpdate: (e) => {
      'worklet';
      if (!active.get()) return;
      dx.set(e.translationX);
      dy.set(e.translationY);
      // Retarget the glow only when the pill crosses the envelope's edge, not every frame.
      const over = inside(spot.x + e.translationX, spot.y + e.translationY);
      if (over !== wasOver.get()) {
        wasOver.set(over);
        hot.set(withTiming(over ? 1 : 0, { duration: 120 }));
      }
    },
    onDeactivate: (e) => {
      'worklet';
      if (!active.get()) return;
      wasOver.set(false);
      hot.set(withTiming(0, { duration: 150 }));
      if (inside(spot.x + e.translationX, spot.y + e.translationY)) {
        // Slide into the envelope's mouth, shrink, then hand over to React.
        const tx = envelope.x + envelope.w / 2 - spot.x;
        const ty = envelope.y + 18 - spot.y;
        dx.set(withTiming(tx, { duration: 260, easing: Easing.in(Easing.quad) }));
        dy.set(withTiming(ty, { duration: 260, easing: Easing.in(Easing.quad) }));
        drop.set(
          withTiming(1, { duration: 300 }, (finished) => {
            if (finished) scheduleOnRN(landed);
          }),
        );
        return;
      }
      dx.set(withSpring(0, { ...BACK, velocity: e.velocityX }));
      dy.set(withSpring(0, { ...BACK, velocity: e.velocityY }));
    },
    onFinalize: () => {
      'worklet';
      lift.set(withSpring(0, BACK));
    },
  });

  const style = useAnimatedStyle(() => {
    const k = enter.get();
    const drift = Math.sin(clock.get() + index * 1.7) * 3 * k * (1 - lift.get());
    const x = origin.x + (spot.x - origin.x) * k + dx.get();
    const y = origin.y + (spot.y - origin.y) * k + dy.get() + drift;
    return {
      opacity: Math.min(1, k * 1.5) * (1 - drop.get()),
      transform: [
        { translateX: x - spot.w / 2 },
        { translateY: y - PILL_H / 2 },
        { rotate: `${spot.r * k + dx.get() * 0.06}deg` },
        { scale: (0.2 + 0.8 * k) * (1 + lift.get() * 0.08) * (1 - drop.get() * 0.7) },
      ],
    };
  });

  return (
    <GestureDetector gesture={pan}>
      <Animated.View
        style={[styles.pill, { width: spot.w }, style]}
        pointerEvents={isOpen ? 'auto' : 'none'}
        accessibilityRole="button"
        accessibilityLabel={`${task.title}. Trage în plic.`}>
        <View style={[styles.dot, { backgroundColor: priorityColor(task.priority) }]} />
        <Text style={styles.text} numberOfLines={1}>
          {task.title}
        </Text>
        {task.returned && <Ionicons name="arrow-undo" size={12} color={colors.textMuted} />}
        {task.classification === 'secret' && <Ionicons name="lock-closed" size={12} color="#6B5D4D" />}
      </Animated.View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  pill: {
    position: 'absolute',
    zIndex: 5,
    left: 0,
    top: 0,
    height: PILL_H,
    borderRadius: PILL_H / 2,
    paddingHorizontal: 13,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    backgroundColor: colors.paper,
    shadowColor: '#000',
    shadowOpacity: 0.35,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 8 },
    elevation: 6,
  },
  dot: { width: 7, height: 7, borderRadius: 4 },
  text: { flex: 1, color: colors.paperInk, fontSize: 12.5, fontWeight: '600' },
});
