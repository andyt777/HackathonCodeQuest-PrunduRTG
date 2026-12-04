import Ionicons from '@expo/vector-icons/Ionicons';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, { Extrapolation, interpolate, useAnimatedStyle, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import type { TaskSummary } from '@/api/types';
import { TaskCard } from '@/components/TaskCard';
import { Text } from '@/components/ui/Text';
import { colors, radius } from '@/theme';

const COMMIT = 110;
const BACK = { mass: 1, damping: 18, stiffness: 220 };

/**
 * A received task: swipe right to accept, left to refuse (the reason is asked after).
 * One driver (`x`): the card follows the finger, leans a little, and the side it moves away
 * from reveals what will happen. A flick or a long enough drag commits.
 */
export function SwipeTaskCard({
  task,
  onAccept,
  onRefuse,
}: {
  task: TaskSummary;
  onAccept: () => void;
  onRefuse: () => void;
}) {
  const x = useSharedValue(0);
  // A drag ends with a release that would also count as a tap: ignore taps right after a drag.
  const dragging = useRef(false);
  const startDrag = () => {
    dragging.current = true;
  };
  const endDrag = () => {
    setTimeout(() => {
      dragging.current = false;
    }, 350);
  };

  const accept = () => {
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    onAccept();
  };
  const refuse = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    onRefuse();
  };

  const pan = usePanGesture({
    activeOffsetX: [-12, 12],
    failOffsetY: [-10, 10],
    onActivate: () => {
      'worklet';
      scheduleOnRN(startDrag);
    },
    onUpdate: (e) => {
      'worklet';
      x.set(e.translationX);
    },
    onDeactivate: (e) => {
      'worklet';
      scheduleOnRN(endDrag);
      if (e.translationX > COMMIT || e.velocityX > 700) {
        x.set(withTiming(500, { duration: 220 }, (f) => f && scheduleOnRN(accept)));
        return;
      }
      if (e.translationX < -COMMIT || e.velocityX < -700) {
        x.set(withSpring(0, { ...BACK, velocity: e.velocityX }));
        scheduleOnRN(refuse);
        return;
      }
      x.set(withSpring(0, { ...BACK, velocity: e.velocityX }));
    },
  });

  const card = useAnimatedStyle(() => ({
    transform: [{ translateX: x.get() }, { rotate: `${x.get() * 0.03}deg` }],
  }));
  const acceptHint = useAnimatedStyle(() => ({ opacity: interpolate(x.get(), [20, COMMIT], [0, 1], Extrapolation.CLAMP) }));
  const refuseHint = useAnimatedStyle(() => ({ opacity: interpolate(x.get(), [-20, -COMMIT], [0, 1], Extrapolation.CLAMP) }));

  return (
    <View>
      <View style={styles.under}>
        <Animated.View style={[styles.hint, acceptHint]}>
          <Ionicons name="checkmark-circle" size={20} color={colors.success} />
          <Text style={[styles.hintText, { color: colors.success }]}>Acceptă</Text>
        </Animated.View>
        <Animated.View style={[styles.hint, refuseHint]}>
          <Text style={[styles.hintText, { color: colors.warning }]}>Refuză</Text>
          <Ionicons name="close-circle" size={20} color={colors.warning} />
        </Animated.View>
      </View>
      <GestureDetector gesture={pan}>
        <Animated.View style={card}>
          <TaskCard
            task={task}
            onPress={() => {
              if (!dragging.current) router.push(`/task/${task.id}`);
            }}
          />
        </Animated.View>
      </GestureDetector>
    </View>
  );
}

const styles = StyleSheet.create({
  under: {
    ...StyleSheet.absoluteFill,
    borderRadius: radius.card,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 22,
    backgroundColor: colors.surfaceRaised,
  },
  hint: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  hintText: { fontSize: 14, fontWeight: '800' },
});
