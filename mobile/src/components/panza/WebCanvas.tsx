import { useEffect } from 'react';
import { Platform } from 'react-native';
import Animated, {
  Easing,
  useAnimatedProps,
  useSharedValue,
  withDelay,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import Svg, { Circle, G, Path, Text as SvgText } from 'react-native-svg';

import type { Classification, TaskCircle, TeamWeb } from '@/api/types';
import { classificationColor, colors } from '@/theme';

import {
  RING_LABEL,
  RING_ORDER,
  ringBand,
  threadPath,
  webPaths,
  type Placed,
  type Point,
} from './geometry';

const AnimatedPath = Animated.createAnimatedComponent(Path);
const LABEL_FONT = Platform.select({ web: 'system-ui, -apple-system, Roboto, sans-serif', default: undefined });
const LEVEL: Record<Classification, number> = { nesecret: 0, confidential: 1, secret: 2 };

type Props = {
  size: number;
  web: TeamWeb;
  pos: Map<string, Placed>;
  circle?: TaskCircle;
  /** Node whose threads are lit (tapped). */
  focusId: string | null;
  clock: SharedValue<number>;
};

export type Link = { from: string; to: string; pending?: boolean };

/**
 * The chosen task's threads. Open circle: the delegation chain as it is. Closed circle (rekey on
 * completion): every thread touching an intermediary is cut, and the creator's new key reaches the
 * remaining holders directly.
 */
export function circleLinks(circle?: TaskCircle): { live: Link[]; cut: Link[] } {
  const chain = (circle?.chain ?? []).filter(
    (n) => n.delegatedById && n.status !== 'withdrawn' && n.status !== 'refused',
  );
  const links = chain.map((n) => ({ from: n.delegatedById!, to: n.user.id, pending: n.status === 'pending' }));
  if (!circle?.closed) return { live: links, cut: [] };
  const former = new Set(circle.formerHolders);
  const creator = circle.chain.find((n) => n.delegatedById === null)?.user.id;
  const cut = links.filter((l) => former.has(l.from) || former.has(l.to));
  const kept = links.filter((l) => !former.has(l.from) && !former.has(l.to));
  const reached = new Set(kept.map((l) => l.to));
  const rekeyed = circle.keyHolders
    .filter((id) => id !== creator && !reached.has(id))
    .map((id) => ({ from: creator!, to: id }));
  return { live: [...kept, ...rekeyed], cut };
}

/** The web itself (SVG): silk, clearance rings, fog, delegation threads, the chosen task's chain. */
export function WebCanvas({ size, web, pos, circle, focusId, clock }: Props) {
  const paths = webPaths(size);
  const c = size / 2;
  const links = circleLinks(circle);
  const chain = new Set([...links.live, ...links.cut].map((l) => `${l.from}>${l.to}`));
  const fogged = circle ? RING_ORDER.filter((r) => LEVEL[r] < LEVEL[circle.classification]) : [];

  return (
    <Svg width={size} height={size}>
      {/* fog over rings that cannot receive this task */}
      {fogged.map((ring) => {
        const { inner, outer } = ringBand(ring, size);
        return (
          <Circle
            key={ring}
            cx={c}
            cy={c}
            r={(inner + outer) / 2}
            stroke={colors.background}
            strokeOpacity={0.78}
            strokeWidth={outer - inner}
            fill="none"
          />
        );
      })}

      <Path d={paths.spokes} stroke={colors.silk} strokeOpacity={0.2} strokeWidth={0.9} fill="none" />
      <Path d={paths.silk} stroke={colors.silk} strokeOpacity={0.14} strokeWidth={0.8} fill="none" />
      {paths.rings.map(({ ring, d, r }) => {
        const dim = fogged.includes(ring);
        return (
          <G key={ring}>
            <Path d={d} stroke={classificationColor[ring]} strokeOpacity={dim ? 0.1 : 0.45} strokeWidth={1.4} fill="none" />
            <SvgText
              x={c}
              y={c - r - 6}
              fill={dim ? colors.textMuted : classificationColor[ring]}
              fillOpacity={dim ? 0.55 : 0.9}
              fontSize={10.5}
              fontWeight="600"
              fontFamily={LABEL_FONT}
              textAnchor="middle">
              {RING_LABEL[ring].toUpperCase()}
              {dim ? ' · FĂRĂ ACCES' : ''}
            </SvgText>
          </G>
        );
      })}

      {/* delegation threads across all tasks */}
      {web.edges.map((e) => {
        const a = pos.get(e.from);
        const b = pos.get(e.to);
        if (!a || !b) return null;
        const key = `${e.from}>${e.to}`;
        if (chain.has(key)) return null; // drawn below, on top
        const touches = focusId === e.from || focusId === e.to;
        const opacity = focusId ? (touches ? 0.9 : 0.08) : circle ? 0.12 : 0.45;
        return (
          <Path
            key={key}
            d={threadPath(a, b, size).d}
            stroke={touches ? colors.action : colors.silk}
            strokeOpacity={opacity}
            strokeWidth={1.2 + Math.min(e.count, 4) * 0.6}
            fill="none"
          />
        );
      })}

      {/* the chosen task's chain: flowing silk; threads to intermediaries snap when the circle closes */}
      {links.cut.map((l) => {
        const a = pos.get(l.from);
        const b = pos.get(l.to);
        if (!a || !b) return null;
        return <CutThread key={`${circle?.taskId}-cut-${l.from}-${l.to}`} a={a} ctrl={threadPath(a, b, size).ctrl} b={b} />;
      })}
      {links.live.map((l) => {
        const a = pos.get(l.from);
        const b = pos.get(l.to);
        if (!a || !b) return null;
        return (
          <ChainThread
            key={`${circle?.taskId}-${l.from}-${l.to}`}
            d={threadPath(a, b, size).d}
            pending={!!l.pending}
            clock={clock}
          />
        );
      })}
    </Svg>
  );
}

/** A live link of the chain: dashes flow from delegator to delegate. */
function ChainThread({ d, pending, clock }: { d: string; pending: boolean; clock: SharedValue<number> }) {
  const draw = useSharedValue(0);
  useEffect(() => {
    draw.set(withTiming(1, { duration: 700, easing: Easing.out(Easing.cubic) }));
  }, [draw]);
  const props = useAnimatedProps(() => ({
    strokeDashoffset: -clock.get() * 6,
    strokeOpacity: draw.get() * (pending ? 0.6 : 1),
  }));
  return (
    <AnimatedPath
      d={d}
      stroke={colors.accent}
      strokeWidth={2.6}
      strokeDasharray={pending ? '3 6' : '10 5'}
      strokeLinecap="round"
      fill="none"
      animatedProps={props}
    />
  );
}

/**
 * "Închiderea cercului": the thread to an intermediary snaps in the middle and both halves retract
 * towards their ends. Split with de Casteljau at t = 0.5.
 */
function CutThread({ a, ctrl, b }: { a: Point; ctrl: Point; b: Point }) {
  const cut = useSharedValue(0);
  useEffect(() => {
    cut.set(withDelay(500, withTiming(1, { duration: 900, easing: Easing.out(Easing.cubic) })));
  }, [cut]);

  const m = { x: (a.x + 2 * ctrl.x + b.x) / 4, y: (a.y + 2 * ctrl.y + b.y) / 4 };
  const c1 = { x: (a.x + ctrl.x) / 2, y: (a.y + ctrl.y) / 2 };
  const c2 = { x: (ctrl.x + b.x) / 2, y: (ctrl.y + b.y) / 2 };
  const len = (Math.hypot(a.x - m.x, a.y - m.y) + Math.hypot(b.x - m.x, b.y - m.y)) / 2 + 4;

  const props = useAnimatedProps(() => ({
    strokeDashoffset: cut.get() * len * 0.62,
    strokeOpacity: 1 - cut.get() * 0.3,
  }));
  return (
    <G>
      <AnimatedPath
        d={`M${a.x} ${a.y} Q${c1.x} ${c1.y} ${m.x} ${m.y}`}
        stroke={colors.silk}
        strokeWidth={2.4}
        strokeLinecap="round"
        strokeDasharray={`${len} ${len}`}
        fill="none"
        animatedProps={props}
      />
      <AnimatedPath
        d={`M${b.x} ${b.y} Q${c2.x} ${c2.y} ${m.x} ${m.y}`}
        stroke={colors.silk}
        strokeWidth={2.4}
        strokeLinecap="round"
        strokeDasharray={`${len} ${len}`}
        fill="none"
        animatedProps={props}
      />
    </G>
  );
}
