import Ionicons from '@expo/vector-icons/Ionicons';
import * as Haptics from 'expo-haptics';
import { LinearGradient } from 'expo-linear-gradient';
import { useEffect, useImperativeHandle, useState, type ReactNode, type Ref } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import {
  GestureDetector,
  useCompetingGestures,
  useExclusiveGestures,
  usePanGesture,
  useTapGesture,
} from 'react-native-gesture-handler';
import Animated, {
  Easing,
  Extrapolation,
  interpolate,
  type SharedValue,
  useAnimatedReaction,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Polyline } from 'react-native-svg';
import { scheduleOnRN } from 'react-native-worklets';

import { Text } from '@/components/ui/Text';
import type { DispatchProposal } from '@/api/types';
import { colors } from '@/theme';

import { CARD_H, CARD_RADIUS, CARD_W, ProposalBack, ProposalFront } from './ProposalFace';

/** Length of the silk thread between the spider and the card, at rest. */
export const THREAD = 46;
/** Vertical gap between stacked cards behind the hanging one. */
export const STACK_STEP = 18;

// Personality knobs (see animatereactnative: "coupling is a multiply").
const SWING_PER_PX = 0.12; // degrees of swing per px of horizontal drag
const MAX_SWING = 24;
const TEAR_AT = 140; // px pulled down before releasing tears the card
const CRACK_FROM = 30;

// Under-damped spring (ratio ≈ 0.26): the card keeps swinging a few times, like on a thread.
const PENDULUM = { mass: 1, damping: 4, stiffness: 60 };
const SETTLE = { mass: 1, damping: 14, stiffness: 160 };
const FLIP = { mass: 1, damping: 15, stiffness: 120 };

export type HangingCardHandle = { approve: () => void; reject: () => void; flip: () => void };

type Props = {
  proposal: DispatchProposal;
  /** drop = first card falls in on its thread; promote = moves up from the stack behind. */
  intro: 'drop' | 'promote';
  /** Centre of the tray the approved card flies into, relative to the thread's anchor point. */
  trayOffset: { x: number; y: number };
  onApproved: (p: DispatchProposal) => void;
  onRejected: (p: DispatchProposal) => void;
  onPullChange?: (state: 'idle' | 'pulling' | 'armed') => void;
  ref?: Ref<HangingCardHandle>;
};

const haptic = {
  approve: () => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success),
  tear: () => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy),
  tick: () => Haptics.selectionAsync(),
};

/**
 * The top approval card, hanging from the spider's thread (spec mascot + prototype deck).
 *   tap = flip ("De ce X?") · double tap = approve · drag sideways = swing · drag down = tear (reject)
 * Each interaction has one driver: swing (deg), pull (px), flip (0..1), gold (0..1), fly (0..1).
 */
export function HangingCard({ proposal, intro, trayOffset, onApproved, onRejected, onPullChange, ref }: Props) {
  const reduced = useReducedMotion();
  const swing = useSharedValue(intro === 'drop' && !reduced ? -14 : 0);
  const pull = useSharedValue(intro === 'drop' && !reduced ? -260 : STACK_STEP);
  const depth = useSharedValue(intro === 'promote' ? 1 : 0);
  const flip = useSharedValue(0);
  const flipTarget = useSharedValue(0);
  const gold = useSharedValue(0);
  const fly = useSharedValue(0);
  const busy = useSharedValue(false);
  const [torn, setTorn] = useState<null | { y: number; back: boolean }>(null);

  useEffect(() => {
    pull.set(withSpring(0, SETTLE));
    swing.set(withSpring(0, PENDULUM));
    depth.set(withSpring(0, SETTLE));
  }, [pull, swing, depth]);

  const finishApprove = () => onApproved(proposal);
  const startTear = (y: number, back: boolean) => {
    haptic.tear();
    setTorn({ y, back });
  };

  const approve = () => {
    'worklet';
    if (busy.get()) return;
    busy.set(true);
    scheduleOnRN(haptic.approve);
    gold.set(withTiming(1, { duration: 220 }));
    swing.set(withSpring(0, SETTLE));
    pull.set(withSpring(0, SETTLE));
    fly.set(
      withDelay(
        650,
        withTiming(1, { duration: 600, easing: Easing.in(Easing.back(1.4)) }, (finished) => {
          if (finished) scheduleOnRN(finishApprove);
        }),
      ),
    );
  };

  const reject = (fromY: number) => {
    'worklet';
    if (busy.get()) return;
    busy.set(true);
    scheduleOnRN(startTear, fromY, flipTarget.get() === 1);
  };

  const toggleFlip = () => {
    'worklet';
    if (busy.get()) return;
    flipTarget.set(1 - flipTarget.get());
    flip.set(withSpring(flipTarget.get(), FLIP));
    scheduleOnRN(haptic.tick);
  };

  useImperativeHandle(ref, () => ({
    approve: () => approve(),
    reject: () => reject(0),
    flip: () => toggleFlip(),
  }));

  const notifyPull = (s: 'idle' | 'pulling' | 'armed') => onPullChange?.(s);
  // Tell React only when the pull crosses a threshold, never per frame.
  useAnimatedReaction(
    () => (busy.get() ? 'idle' : pull.get() >= TEAR_AT ? 'armed' : pull.get() > CRACK_FROM ? 'pulling' : 'idle'),
    (state, prev) => {
      if (prev !== null && state !== prev) scheduleOnRN(notifyPull, state);
    },
  );

  const pan = usePanGesture({
    minDistance: 8,
    onUpdate: (e) => {
      'worklet';
      if (busy.get()) return;
      swing.set(Math.max(-MAX_SWING, Math.min(MAX_SWING, e.translationX * SWING_PER_PX)));
      // Down stretches the thread; up meets strong resistance.
      pull.set(e.translationY > 0 ? e.translationY : e.translationY * 0.2);
    },
    onDeactivate: (e) => {
      'worklet';
      if (busy.get()) return;
      // Destructive commit: far enough AND not moving back up at release.
      if (pull.get() >= TEAR_AT && e.velocityY > -100) {
        reject(pull.get());
        return;
      }
      swing.set(withSpring(0, { ...PENDULUM, velocity: e.velocityX * SWING_PER_PX }));
      pull.set(withSpring(0, { ...SETTLE, velocity: e.velocityY }));
    },
  });

  const doubleTap = useTapGesture({
    numberOfTaps: 2,
    onDeactivate: (e) => {
      'worklet';
      if (!e.canceled) approve();
    },
  });
  const singleTap = useTapGesture({
    onDeactivate: (e) => {
      'worklet';
      if (!e.canceled) toggleFlip();
    },
  });
  const gesture = useCompetingGestures(pan, useExclusiveGestures(doubleTap, singleTap));

  const pendulumStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${swing.get()}deg` }],
  }));

  const threadStyle = useAnimatedStyle(() => ({
    opacity: interpolate(fly.get(), [0, 0.4], [1, 0], Extrapolation.CLAMP),
    transform: [{ scaleY: Math.max(0.02, (THREAD + pull.get() + depth.get() * STACK_STEP) / THREAD) }],
  }));

  const cardStyle = useAnimatedStyle(() => ({
    opacity:
      interpolate(pull.get(), [-260, -120], [0, 1], Extrapolation.CLAMP) *
      interpolate(fly.get(), [0.6, 1], [1, 0.2], Extrapolation.CLAMP),
    transform: [
      { translateX: fly.get() * trayOffset.x },
      { translateY: pull.get() + depth.get() * STACK_STEP + fly.get() * (trayOffset.y - THREAD - CARD_H / 2) },
      { rotate: `${fly.get() * -10}deg` },
      { scale: (1 - depth.get() * 0.05) * interpolate(fly.get(), [0, 1], [1, 0.1]) },
    ],
  }));

  const frontStyle = useAnimatedStyle(() => ({
    opacity: flip.get() < 0.5 ? 1 : 0,
    transform: [{ perspective: 1000 }, { rotateY: `${flip.get() * 180}deg` }],
  }));
  const backStyle = useAnimatedStyle(() => ({
    opacity: flip.get() >= 0.5 ? 1 : 0,
    transform: [{ perspective: 1000 }, { rotateY: `${flip.get() * 180 + 180}deg` }],
  }));
  const goldStyle = useAnimatedStyle(() => ({
    opacity: gold.get(),
    transform: [{ scale: interpolate(gold.get(), [0, 0.6, 1], [0.96, 1.03, 1]) }],
  }));
  const stampStyle = useAnimatedStyle(() => ({
    opacity: interpolate(gold.get(), [0.5, 1], [0, 1], Extrapolation.CLAMP),
    transform: [{ rotate: '-12deg' }, { scale: interpolate(gold.get(), [0.5, 1], [1.8, 1], Extrapolation.CLAMP) }],
  }));
  const crackStyle = useAnimatedStyle(() => ({
    opacity: interpolate(pull.get(), [CRACK_FROM, TEAR_AT], [0, 1], Extrapolation.CLAMP),
  }));
  const dimStyle = useAnimatedStyle(() => ({ opacity: depth.get() * 0.45 }));

  return (
    <Animated.View style={[styles.pendulum, pendulumStyle]} pointerEvents="box-none">
      <Animated.View style={[styles.thread, threadStyle]} />
      {torn ? (
        <TornCard proposal={proposal} fromY={torn.y} back={torn.back} onDone={() => onRejected(proposal)} />
      ) : (
        <GestureDetector gesture={gesture}>
          <Animated.View style={[styles.card, cardStyle]}>
            <Animated.View style={[styles.faceAbs, frontStyle]}>
              <ProposalFront proposal={proposal} />
            </Animated.View>
            <Animated.View style={[styles.faceAbs, backStyle]}>
              <ProposalBack proposal={proposal} />
            </Animated.View>
            <Animated.View style={[styles.faceAbs, styles.goldFace, goldStyle]} pointerEvents="none">
              <LinearGradient
                colors={['#F6E7B8', colors.gold, '#B8913E', '#EED79A']}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={StyleSheet.absoluteFill}
              />
              <Animated.View style={[styles.stamp, stampStyle]}>
                <Ionicons name="checkmark-circle" size={22} color="#3A2800" />
                <Text style={styles.stampText}>APROBAT</Text>
              </Animated.View>
              <Text style={styles.goldName}>{proposal.best.user.name}</Text>
            </Animated.View>
            <Animated.View style={[styles.crack, crackStyle]} pointerEvents="none">
              <Crack />
            </Animated.View>
            <Animated.View style={[styles.faceAbs, styles.dim, dimStyle]} pointerEvents="none" />
          </Animated.View>
        </GestureDetector>
      )}
    </Animated.View>
  );
}

/** Zig-zag tear line down the middle of the card. */
function Crack() {
  const pts = '12,0 7,38 15,76 8,114 16,152 7,190 17,228 8,266 15,304 7,342 12,384';
  return (
    <Svg width={24} height={CARD_H} viewBox={`0 0 24 ${CARD_H}`}>
      <Polyline points={pts} fill="none" stroke="rgba(0,0,0,0.55)" strokeWidth={3} />
      <Polyline points={pts} fill="none" stroke="#fff" strokeWidth={1.4} />
    </Svg>
  );
}

/** The card ripped in two: halves fall apart and fade, then the proposal is rejected. */
function TornCard({
  proposal,
  fromY,
  back,
  onDone,
}: {
  proposal: DispatchProposal;
  fromY: number;
  back: boolean;
  onDone: () => void;
}) {
  const t = useSharedValue(0);
  useEffect(() => {
    t.set(
      withTiming(1, { duration: 900, easing: Easing.in(Easing.quad) }, (finished) => {
        if (finished) scheduleOnRN(onDone);
      }),
    );
  }, [t, onDone]);

  const Face = back ? ProposalBack : ProposalFront;

  return (
    <View style={styles.card} pointerEvents="none">
      <TornHalf t={t} side={-1} fromY={fromY}>
        <Face proposal={proposal} />
      </TornHalf>
      <TornHalf t={t} side={1} fromY={fromY}>
        <View style={{ marginLeft: -CARD_W / 2 }}>
          <Face proposal={proposal} />
        </View>
      </TornHalf>
    </View>
  );
}

function TornHalf({
  t,
  side,
  fromY,
  children,
}: {
  t: SharedValue<number>;
  side: -1 | 1;
  fromY: number;
  children: ReactNode;
}) {
  const style = useAnimatedStyle(() => ({
    opacity: interpolate(t.get(), [0.5, 1], [1, 0], Extrapolation.CLAMP),
    transform: [
      { translateX: interpolate(t.get(), [0, 0.18, 1], [0, 10 * side, 90 * side]) },
      { translateY: fromY + interpolate(t.get(), [0, 0.18, 1], [0, 5, 440]) },
      { rotate: `${interpolate(t.get(), [0, 0.18, 1], [0, 4 * side, 30 * side])}deg` },
    ],
  }));
  return (
    <Animated.View style={[styles.half, { left: side < 0 ? 0 : CARD_W / 2 }, style]}>{children}</Animated.View>
  );
}

const styles = StyleSheet.create({
  pendulum: {
    position: 'absolute',
    top: 0,
    left: '50%',
    marginLeft: -CARD_W / 2,
    width: CARD_W,
    height: THREAD + CARD_H,
    transformOrigin: ['50%', 0, 0],
  },
  thread: {
    position: 'absolute',
    top: 0,
    left: CARD_W / 2 - 0.75,
    width: 1.5,
    height: THREAD,
    backgroundColor: colors.textMuted,
    transformOrigin: ['50%', 0, 0],
  },
  card: {
    position: 'absolute',
    top: THREAD,
    left: 0,
    width: CARD_W,
    height: CARD_H,
    ...Platform.select({
      ios: { shadowColor: '#000', shadowOpacity: 0.5, shadowRadius: 24, shadowOffset: { width: 0, height: 18 } },
      default: {},
    }),
  },
  faceAbs: { position: 'absolute', inset: 0, backfaceVisibility: 'hidden' },
  goldFace: { borderRadius: CARD_RADIUS, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  stamp: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderWidth: 3,
    borderColor: colors.ink,
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 6,
  },
  stampText: { color: colors.ink, fontSize: 24, fontWeight: '800', letterSpacing: 2 },
  goldName: { color: colors.ink, fontSize: 14, fontWeight: '600', marginTop: 14 },
  crack: { position: 'absolute', top: 0, bottom: 0, left: CARD_W / 2 - 12, width: 24 },
  dim: { backgroundColor: colors.background, borderRadius: CARD_RADIUS },
  half: { position: 'absolute', top: 0, width: CARD_W / 2, height: CARD_H, overflow: 'hidden' },
});
