import Ionicons from '@expo/vector-icons/Ionicons';
import * as Haptics from 'expo-haptics';
import { ScrollView, StyleSheet, View } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import type { SharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { Text } from '@/components/ui/Text';
import type { FolderTask } from '@/api/types';
import { priorityColor } from '@/components/dosar/FolderPill';
import { colors } from '@/theme';

export type DragState = {
  /** Finger position in the screen root's coordinates. */
  x: SharedValue<number>;
  y: SharedValue<number>;
  /** 1 while a task is being dragged (ghost visible). */
  active: SharedValue<number>;
  /** Index of the node under the finger, -1 if none. */
  hoverIdx: SharedValue<number>;
};

type Props = {
  tasks: FolderTask[];
  drag: DragState;
  /** Window offset of the screen root, to turn absolute finger coordinates into root coordinates. */
  rootOffset: SharedValue<{ x: number; y: number }>;
  /** Worklet: index of the node under a root-space point, or -1. */
  hitTest: (x: number, y: number) => number;
  onPick: (task: FolderTask) => void;
  onDrop: (task: FolderTask, nodeIdx: number) => void;
};

/** A strip of the Dosar under the web: drag a task up onto a person to delegate it. */
export function DosarTray({ tasks, drag, rootOffset, hitTest, onPick, onDrop }: Props) {
  if (!tasks.length) {
    return (
      <View style={styles.empty}>
        <Ionicons name="folder-open-outline" size={14} color={colors.textMuted} />
        <Text style={styles.emptyText}>Dosarul e gol · taskurile noi apar aici</Text>
      </View>
    );
  }
  return (
    <View style={styles.root}>
      <Text style={styles.label}>Din dosar · trage un task peste un nod</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row}>
        {tasks.map((t) => (
          <TrayPill key={t.id} task={t} {...{ drag, rootOffset, hitTest, onPick, onDrop }} />
        ))}
      </ScrollView>
    </View>
  );
}

function TrayPill({ task, drag, rootOffset, hitTest, onPick, onDrop }: Omit<Props, 'tasks'> & { task: FolderTask }) {
  const pick = () => {
    Haptics.selectionAsync();
    onPick(task);
  };
  const drop = (idx: number) => onDrop(task, idx);

  const pan = usePanGesture({
    // Vertical drag picks the task up; horizontal swipes keep scrolling the strip.
    activeOffsetY: [-10, 10],
    failOffsetX: [-18, 18],
    onActivate: (e) => {
      'worklet';
      drag.x.set(e.absoluteX - rootOffset.get().x);
      drag.y.set(e.absoluteY - rootOffset.get().y);
      drag.active.set(1);
      scheduleOnRN(pick);
    },
    onUpdate: (e) => {
      'worklet';
      const x = e.absoluteX - rootOffset.get().x;
      const y = e.absoluteY - rootOffset.get().y;
      drag.x.set(x);
      drag.y.set(y);
      drag.hoverIdx.set(hitTest(x, y));
    },
    onDeactivate: () => {
      'worklet';
      const idx = drag.hoverIdx.get();
      drag.active.set(0);
      drag.hoverIdx.set(-1);
      if (idx >= 0) scheduleOnRN(drop, idx);
    },
  });

  return (
    <GestureDetector gesture={pan}>
      <View style={styles.pill} accessibilityRole="button" accessibilityLabel={`${task.title}. Trage peste un coleg.`}>
        <View style={[styles.dot, { backgroundColor: priorityColor(task.priority) }]} />
        <Text style={styles.pillText} numberOfLines={1}>
          {task.title}
        </Text>
      </View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  root: { paddingBottom: 10 },
  label: { color: colors.textMuted, fontSize: 11, marginLeft: 22, marginBottom: 6 },
  row: { paddingHorizontal: 18, gap: 8 },
  pill: {
    maxWidth: 190,
    height: 34,
    paddingHorizontal: 12,
    borderRadius: 17,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: colors.paper,
  },
  dot: { width: 7, height: 7, borderRadius: 4 },
  pillText: { color: colors.paperInk, fontSize: 12, fontWeight: '600', flexShrink: 1 },
  empty: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingVertical: 12 },
  emptyText: { color: colors.textMuted, fontSize: 11.5 },
});
