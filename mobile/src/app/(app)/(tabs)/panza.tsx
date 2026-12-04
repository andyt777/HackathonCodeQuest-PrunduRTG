import Ionicons from '@expo/vector-icons/Ionicons';
import * as Haptics from 'expo-haptics';
import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native';
import {
  GestureDetector,
  usePanGesture,
  usePinchGesture,
  useSimultaneousGestures,
} from 'react-native-gesture-handler';
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useDelegateFolderTask, useFolder, useTaskCircle, useTasks, useTeamWeb } from '@/api/hooks';
import type { Classification, FolderTask, TaskCircle, WebNode } from '@/api/types';
import { Spider } from '@/components/mascot/Spider';
import { DosarTray, type DragState } from '@/components/panza/DosarTray';
import { placeNodes, threadPath } from '@/components/panza/geometry';
import { NodeCard } from '@/components/panza/NodeCard';
import { SpiderWalker, type Segment } from '@/components/panza/SpiderWalker';
import { circleLinks, WebCanvas } from '@/components/panza/WebCanvas';
import { WebNodeView, type NodeState } from '@/components/panza/WebNodeView';
import { useToast } from '@/components/Toast';
import { statusColor } from '@/lib/labels';
import { colors, spacing } from '@/theme';

const LEVEL: Record<Classification, number> = { nesecret: 0, confidential: 1, secret: 2 };
const ZOOM = { mass: 1, damping: 20, stiffness: 180 };

/**
 * Pânza: the team as a spider web. Rings = clearance (Secret in the centre), threads = delegations.
 * Pick a task to light up who holds its key and watch the spider walk the chain; when the task is
 * done, the intermediaries' threads snap ("închiderea cercului"). Drag a Dosar task onto a person
 * to delegate it.
 */
export default function PanzaScreen() {
  const { data: web } = useTeamWeb();
  const tasks = useTasks('group').data ?? [];
  const folder = useFolder().data ?? [];
  const delegate = useDelegateFolderTask();
  const toast = useToast();
  const reduced = useReducedMotion();

  const [taskId, setTaskId] = useState<string | null>(null);
  const circle = useTaskCircle(taskId).data;
  const [focusId, setFocusId] = useState<string | null>(null);
  const [pending, setPending] = useState<{ task: FolderTask; node: WebNode } | null>(null);
  const [dragTask, setDragTask] = useState<FolderTask | null>(null);
  const [area, setArea] = useState({ x: 0, y: 0, w: 0, h: 0 });
  const rootRef = useRef<ComponentRef<typeof View>>(null);
  const insets = useSafeAreaInsets();

  // Shared drivers: ambient clock, zoom/pan, drag ghost, web position for hit tests.
  const clock = useSharedValue(0);
  const scale = useSharedValue(1);
  const tx = useSharedValue(0);
  const ty = useSharedValue(0);
  const start = useSharedValue({ s: 1, x: 0, y: 0 });
  const rootOffset = useSharedValue({ x: 0, y: 0 });
  const webBox = useSharedValue({ left: 0, top: 0, size: 0 });
  const drag: DragState = {
    x: useSharedValue(0),
    y: useSharedValue(0),
    active: useSharedValue(0),
    hoverIdx: useSharedValue(-1),
  };

  useEffect(() => {
    if (reduced) return;
    clock.set(withRepeat(withTiming(Math.PI * 20, { duration: 40_000, easing: Easing.linear }), -1));
  }, [clock, reduced]);

  const size = Math.max(0, Math.min(area.w - 8, area.h - 8));
  const left = (area.w - size) / 2;
  const top = area.y + (area.h - size) / 2;
  useEffect(() => {
    webBox.set({ left, top, size });
  }, [left, top, size, webBox]);

  const nodes = web?.nodes ?? [];
  const pos = placeNodes(nodes, size);
  const targets = nodes.map((n) => pos.get(n.user.id) ?? { x: -999, y: -999 });

  const hitTest = (x: number, y: number) => {
    'worklet';
    const b = webBox.get();
    const s = scale.get();
    let best = -1;
    let bestD = 34 * s;
    for (let i = 0; i < targets.length; i++) {
      const sx = b.left + b.size / 2 + tx.get() + (targets[i].x - b.size / 2) * s;
      const sy = b.top + b.size / 2 + ty.get() + (targets[i].y - b.size / 2) * s;
      const d = Math.hypot(sx - x, sy - y);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    return best;
  };

  const pinch = usePinchGesture({
    onBegin: () => {
      'worklet';
      start.set({ s: scale.get(), x: tx.get(), y: ty.get() });
    },
    onUpdate: (e) => {
      'worklet';
      scale.set(Math.min(2.6, Math.max(0.8, start.get().s * e.scale)));
    },
  });
  const pan = usePanGesture({
    minDistance: 12,
    onBegin: () => {
      'worklet';
      start.set({ s: scale.get(), x: tx.get(), y: ty.get() });
    },
    onUpdate: (e) => {
      'worklet';
      tx.set(start.get().x + e.translationX);
      ty.set(start.get().y + e.translationY);
    },
  });
  const zoomPan = useSimultaneousGestures(pinch, pan);

  const webStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: tx.get() },
      { translateY: ty.get() },
      { scale: scale.get() },
      { rotate: `${Math.sin(clock.get() * 0.5) * 0.6}deg` },
    ],
  }));
  const ghostStyle = useAnimatedStyle(() => ({
    opacity: drag.active.get(),
    transform: [
      { translateX: drag.x.get() - 80 },
      { translateY: drag.y.get() - 44 },
      { scale: withSpring(drag.active.get() ? 1.05 : 0.8) },
    ],
  }));

  const resetZoom = () => {
    scale.set(withSpring(1, ZOOM));
    tx.set(withSpring(0, ZOOM));
    ty.set(withSpring(0, ZOOM));
  };

  const stateOf = (n: WebNode): NodeState => {
    if (!circle) return 'normal';
    if (circle.keyHolders.includes(n.user.id)) return 'holder';
    if (circle.formerHolders.includes(n.user.id)) return 'former';
    if (LEVEL[n.user.clearance] < LEVEL[circle.classification]) return 'fogged';
    return 'outside';
  };

  // The spider walks the live threads: the chain, or the new direct keys once the circle closed.
  const segments: Segment[] = circleLinks(circle).live.flatMap((l) => {
    const a = pos.get(l.from);
    const b = pos.get(l.to);
    return a && b ? [{ a, ctrl: threadPath(a, b, size).ctrl, b }] : [];
  });

  const confirmDelegate = () => {
    if (!pending) return;
    const { task, node } = pending;
    delegate.mutate(
      { taskId: task.id, userId: node.user.id },
      {
        onSuccess: () => {
          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
          setPending(null);
          setTaskId(null);
          setFocusId(node.user.id);
          toast.show(`Delegat lui ${node.user.name.split(' ')[0]} · fir nou pe pânză`, 'git-branch-outline');
        },
        onError: (e) => {
          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
          toast.show(e.message, 'alert-circle-outline');
        },
      },
    );
  };

  return (
    <View
      ref={rootRef}
      style={[styles.root, { paddingTop: insets.top }]}
      onLayout={() =>
        rootRef.current?.measureInWindow((x: number, y: number) => {
          rootOffset.set({ x, y });
        })
      }>
      <View style={styles.header}>
        <Text style={styles.eyebrow}>Cercul celor care știu</Text>
        <Text style={styles.title}>Pânza</Text>
      </View>

      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips} style={styles.chipsBar}>
        <Chip label="Toată echipa" on={!taskId} onPress={() => setTaskId(null)} />
        {tasks.map((t) => (
          <Chip
            key={t.id}
            label={t.title}
            dot={statusColor[t.status]}
            on={taskId === t.id}
            onPress={() => {
              setTaskId(t.id);
              setFocusId(null);
              Haptics.selectionAsync();
            }}
          />
        ))}
      </ScrollView>
      <Text style={styles.summary}>{summary(circle, taskId, web?.nodes, web?.edges.length)}</Text>

      <View
        style={styles.area}
        onLayout={(e: LayoutChangeEvent) => {
          const { x, y, width, height } = e.nativeEvent.layout;
          setArea({ x, y, w: width, h: height });
        }}>
        {size > 0 && web && (
          <GestureDetector gesture={zoomPan}>
            <Animated.View style={[styles.web, { width: size, height: size, left, top: (area.h - size) / 2 }, webStyle]}>
              <WebCanvas size={size} web={web} pos={pos} circle={circle} focusId={focusId} clock={clock} />
              {nodes.map((n, i) => {
                const at = pos.get(n.user.id);
                return at ? (
                  <WebNodeView
                    key={n.user.id}
                    node={n}
                    index={i}
                    at={at}
                    state={stateOf(n)}
                    focused={focusId === n.user.id}
                    hoverIdx={drag.hoverIdx}
                    onPress={() => {
                      Haptics.selectionAsync();
                      setPending(null);
                      setFocusId((f) => (f === n.user.id ? null : n.user.id));
                    }}
                  />
                ) : null;
              })}
              <SpiderWalker segments={segments} centre={{ x: size / 2, y: size / 2 }} clock={clock} />
            </Animated.View>
          </GestureDetector>
        )}
        {!web && (
          <View style={styles.loading}>
            <Spider size={72} mood="thinking" />
            <Text style={styles.muted}>Țes pânza…</Text>
          </View>
        )}
        <Pressable onPress={resetZoom} accessibilityLabel="Recentrează pânza" style={styles.recenter}>
          <Ionicons name="scan-outline" size={18} color={colors.text} />
        </Pressable>
      </View>

      <DosarTray
        tasks={folder}
        drag={drag}
        rootOffset={rootOffset}
        hitTest={hitTest}
        onPick={(t) => {
          setDragTask(t);
          setFocusId(null);
          setPending(null);
        }}
        onDrop={(task, idx) => {
          const node = nodes[idx];
          if (node) setPending({ task, node });
        }}
      />

      <Animated.View style={[styles.ghost, ghostStyle]} pointerEvents="none">
        <Ionicons name="document-text-outline" size={14} color="#16223A" />
        <Text style={styles.ghostText} numberOfLines={1}>
          {dragTask?.title}
        </Text>
      </Animated.View>

      {pending ? (
        <NodeCard
          mode="delegate"
          node={pending.node}
          task={pending.task}
          busy={delegate.isPending}
          onConfirm={confirmDelegate}
          onClose={() => setPending(null)}
        />
      ) : focusId && nodes.find((n) => n.user.id === focusId) ? (
        <NodeCard mode="profile" node={nodes.find((n) => n.user.id === focusId)!} onClose={() => setFocusId(null)} />
      ) : null}
      {toast.element}
    </View>
  );
}

function summary(circle: TaskCircle | undefined, taskId: string | null, nodes?: WebNode[], threads?: number) {
  if (!taskId) {
    if (!nodes) return ' ';
    const agents = nodes.filter((n) => n.user.type === 'agent').length;
    return `${nodes.length - agents} oameni · ${agents} agenți · ${threads ?? 0} fire de delegare`;
  }
  if (!circle) return 'Se încarcă cercul…';
  if (circle.closed) {
    const n = circle.formerHolders.length;
    return `Cerc închis · cheie v${circle.keyVersion} · ${n ? `${n} ${n === 1 ? 'intermediar a' : 'intermediari au'} pierdut accesul` : 'nimeni nu a pierdut accesul'}`;
  }
  return `Cerc: ${circle.keyHolders.length} au cheia · ${circle.delegationCount}/${circle.delegationLimit} delegări · cheie v${circle.keyVersion}`;
}

function Chip({ label, on, dot, onPress }: { label: string; on: boolean; dot?: string; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: on }}
      style={[styles.chip, on && styles.chipOn]}>
      {dot && <View style={[styles.dot, { backgroundColor: dot }]} />}
      <Text style={[styles.chipText, on && styles.chipTextOn]} numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  header: { paddingHorizontal: 22, paddingTop: spacing.md },
  eyebrow: { color: colors.textMuted, fontSize: 12.5 },
  title: { color: colors.text, fontSize: 28, fontWeight: '600', letterSpacing: -0.5, marginTop: 2 },
  chipsBar: { flexGrow: 0, marginTop: spacing.md },
  chips: { paddingHorizontal: 18, gap: 6 },
  chip: {
    maxWidth: 200,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.border,
  },
  chipOn: { backgroundColor: colors.text, borderColor: colors.text },
  chipText: { color: colors.text, fontSize: 12.5, fontWeight: '500', flexShrink: 1 },
  chipTextOn: { color: colors.background },
  dot: { width: 7, height: 7, borderRadius: 4 },
  summary: { color: colors.textMuted, fontSize: 12, paddingHorizontal: 22, marginTop: 10 },
  area: { flex: 1, overflow: 'hidden' },
  web: { position: 'absolute' },
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 8 },
  muted: { color: colors.textMuted, fontSize: 13 },
  recenter: {
    position: 'absolute',
    right: 16,
    bottom: 8,
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.border,
  },
  ghost: {
    position: 'absolute',
    left: 0,
    top: 0,
    width: 160,
    height: 36,
    borderRadius: 18,
    paddingHorizontal: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#F2F5FA',
    zIndex: 30,
    shadowColor: '#000',
    shadowOpacity: 0.4,
    shadowRadius: 14,
    elevation: 8,
  },
  ghostText: { color: '#16223A', fontSize: 12, fontWeight: '600', flex: 1 },
});
