import Ionicons from '@expo/vector-icons/Ionicons';
import { useQueryClient } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import Animated, { FadeInDown, FadeOut, LinearTransition } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useSplitTask, useSuggestAssignees, useTask } from '@/api/hooks';
import { SKILL_CATALOG, type DispatchCandidate, type TaskSummary } from '@/api/types';
import { Avatar } from '@/components/Avatar';
import { Spider } from '@/components/mascot/Spider';
import { useToast } from '@/components/Toast';
import { Chip } from '@/components/ui/Chip';
import { Screen } from '@/components/ui/Screen';
import { Surface } from '@/components/ui/Surface';
import { Text } from '@/components/ui/Text';
import { classificationLabel, formatDeadline } from '@/lib/labels';
import { classificationColor, colors, radius, spacing } from '@/theme';

const DAY = 24 * 3_600_000;
const DEADLINES = [
  { label: 'Mâine', ms: DAY },
  { label: '3 zile', ms: 3 * DAY },
  { label: 'O săptămână', ms: 7 * DAY },
];

type Row = { key: number; title: string; category: string; deadline: number | 'parent'; assigneeId: string | null };

/** Împărțire (§14.4): the leader splits a task into subtasks; the Dispatcher suggests who gets each one. */
export default function SplitScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data: parent } = useTask(id);
  const split = useSplitTask();
  const qc = useQueryClient();
  const toast = useToast();
  const insets = useSafeAreaInsets();
  const [openedAt] = useState(() => Date.now());
  const [nextKey, setNextKey] = useState(3);
  const [rows, setRows] = useState<Row[]>([
    { key: 1, title: '', category: 'Contracte', deadline: 1, assigneeId: null },
    { key: 2, title: '', category: 'Redactare', deadline: 1, assigneeId: null },
  ]);
  const [error, setError] = useState<string | null>(null);

  if (!parent) {
    return (
      <Screen noTopInset style={styles.center}>
        <Spider size={80} mood="thinking" />
      </Screen>
    );
  }

  const parentDeadline = new Date(parent.deadline).getTime();
  const deadlineOf = (r: Row) =>
    r.deadline === 'parent' ? parentDeadline : Math.min(parentDeadline, openedAt + DEADLINES[r.deadline].ms);
  const update = (key: number, patch: Partial<Row>) =>
    setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  const submit = () => {
    if (rows.some((r) => !r.title.trim())) {
      setError('Fiecare subtask are nevoie de un titlu.');
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
      return;
    }
    // Rows where the leader kept the Dispatcher's choice take its top candidate.
    const items = rows.map((r) => {
      const suggested = qc.getQueryData<DispatchCandidate[]>(['suggest', id, r.category])?.[0];
      return {
        title: r.title,
        category: r.category,
        deadline: new Date(deadlineOf(r)).toISOString(),
        assigneeId: r.assigneeId ?? suggested?.user.id ?? '',
      };
    });
    split.mutate(
      { parentId: id, items },
      {
        onSuccess: ({ created }) => {
          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
          toast.show(`${created} subtaskuri create și delegate`, 'git-branch-outline');
          setTimeout(() => router.back(), 900);
        },
        onError: (e) => {
          setError(e.message);
          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
        },
      },
    );
  };

  return (
    <Screen noTopInset>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={[styles.content, { paddingBottom: 110 + insets.bottom }]} keyboardShouldPersistTaps="handled">
          <ParentCard parent={parent} />
          {rows.map((r, i) => (
            <Animated.View key={r.key} entering={FadeInDown.springify().damping(18)} exiting={FadeOut} layout={LinearTransition}>
              <Surface style={styles.row}>
                <View style={styles.rowHead}>
                  <View style={styles.index}>
                    <Text style={styles.indexText}>{i + 1}</Text>
                  </View>
                  <TextInput
                    value={r.title}
                    onChangeText={(v) => {
                      update(r.key, { title: v });
                      setError(null);
                    }}
                    placeholder="Titlul subtaskului"
                    placeholderTextColor={colors.textMuted}
                    maxLength={60}
                    style={styles.input}
                    accessibilityLabel={`Titlul subtaskului ${i + 1}`}
                  />
                  {rows.length > 1 && (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Șterge subtaskul ${i + 1}`}
                      hitSlop={8}
                      onPress={() => setRows((rs) => rs.filter((x) => x.key !== r.key))}>
                      <Ionicons name="close" size={18} color={colors.textMuted} />
                    </Pressable>
                  )}
                </View>

                <Text style={styles.label}>Competență</Text>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
                  {SKILL_CATALOG.map((c) => (
                    <Chip
                      key={c}
                      label={c}
                      selected={r.category === c}
                      onPress={() => update(r.key, { category: c, assigneeId: null })}
                    />
                  ))}
                </ScrollView>

                <Text style={styles.label}>Termen</Text>
                <View style={styles.chipsWrap}>
                  {DEADLINES.map((d, di) => (
                    <Chip
                      key={d.label}
                      label={d.label}
                      selected={r.deadline === di}
                      disabled={openedAt + d.ms > parentDeadline}
                      onPress={() => update(r.key, { deadline: di })}
                    />
                  ))}
                  <Chip
                    label="Odată cu părintele"
                    selected={r.deadline === 'parent'}
                    onPress={() => update(r.key, { deadline: 'parent' })}
                  />
                </View>

                <Text style={styles.label}>Responsabil</Text>
                <Assignee parentId={id} category={r.category} selected={r.assigneeId} onPick={(uid) => update(r.key, { assigneeId: uid })} />
              </Surface>
            </Animated.View>
          ))}

          <Pressable
            accessibilityRole="button"
            onPress={() => {
              setRows((rs) => [...rs, { key: nextKey, title: '', category: 'Contracte', deadline: 1, assigneeId: null }]);
              setNextKey((k) => k + 1);
            }}
            style={styles.add}>
            <Ionicons name="add" size={18} color={colors.text} />
            <Text style={styles.addText}>Adaugă subtask</Text>
          </Pressable>
          {error && <Text style={styles.error}>{error}</Text>}
        </ScrollView>

        <View style={[styles.bar, { paddingBottom: Math.max(insets.bottom, 12) }]}>
          <Text style={styles.barNote}>
            Fiecare responsabil primește cheia subtaskului; clasificarea rămâne {classificationLabel[parent.classification]}.
          </Text>
          <Pressable
            accessibilityRole="button"
            disabled={split.isPending}
            onPress={submit}
            style={({ pressed }) => [styles.submit, (pressed || split.isPending) && { opacity: 0.85 }]}>
            <Ionicons name="git-branch-outline" size={17} color={colors.onAction} />
            <Text style={styles.submitText}>
              {split.isPending ? 'Se creează…' : `Creează și deleagă tot (${rows.length})`}
            </Text>
          </Pressable>
        </View>
      </KeyboardAvoidingView>
      {toast.element}
    </Screen>
  );
}

function ParentCard({ parent }: { parent: TaskSummary }) {
  const cls = classificationColor[parent.classification];
  return (
    <View style={styles.parent}>
      <Text style={styles.parentLabel}>Împarți taskul</Text>
      <Text style={styles.parentTitle}>{parent.title}</Text>
      <View style={styles.parentMeta}>
        <Ionicons name="time-outline" size={13} color={colors.textMuted} />
        <Text style={styles.small}>termen {formatDeadline(parent.deadline).text}</Text>
        <Ionicons name="shield-outline" size={13} color={cls} />
        <Text style={[styles.small, { color: cls }]}>{classificationLabel[parent.classification]}</Text>
        <Text style={styles.small}>· {parent.subtasks.total} subtaskuri existente</Text>
      </View>
    </View>
  );
}

/** The Dispatcher's top 3 for this row; the first is preselected, the leader can pick another. */
function Assignee({
  parentId,
  category,
  selected,
  onPick,
}: {
  parentId: string;
  category: string;
  selected: string | null;
  onPick: (userId: string) => void;
}) {
  const { data, isPending } = useSuggestAssignees(parentId, category);
  if (isPending) return <View style={styles.assigneeSkeleton} />;
  const list = data ?? [];
  const chosen = selected ?? list[0]?.user.id;
  return (
    <View style={{ gap: 6 }}>
      {list.map((c, i) => {
        const on = c.user.id === chosen;
        return (
          <Pressable
            key={c.user.id}
            accessibilityRole="button"
            accessibilityState={{ selected: on }}
            onPress={() => {
              Haptics.selectionAsync();
              onPick(c.user.id);
            }}
            style={[styles.cand, on && styles.candOn]}>
            <Avatar user={c.user} size={32} />
            <View style={{ flex: 1 }}>
              <Text style={styles.candName}>
                {c.user.name}
                {i === 0 ? '  ·  Dispecerul recomandă' : ''}
              </Text>
              <Text style={styles.small} numberOfLines={1}>
                {c.explanation}
              </Text>
            </View>
            <Text style={[styles.score, on && { color: colors.text }]}>{Math.round(c.score * 100)}%</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  center: { alignItems: 'center', justifyContent: 'center' },
  content: { padding: spacing.lg, gap: spacing.md },
  parent: { gap: 4, paddingHorizontal: 4, paddingBottom: 4 },
  parentLabel: { color: colors.textMuted, fontSize: 12, fontWeight: '600' },
  parentTitle: { color: colors.text, fontSize: 21, fontWeight: '800', letterSpacing: -0.4 },
  parentMeta: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 5, marginTop: 2 },
  row: { padding: spacing.lg, gap: 8 },
  rowHead: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  index: {
    width: 26,
    height: 26,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surfaceHigh,
  },
  indexText: { color: colors.text, fontSize: 12, fontWeight: '800' },
  input: {
    flex: 1,
    height: 44,
    borderRadius: radius.md,
    paddingHorizontal: 12,
    color: colors.text,
    fontSize: 15,
    fontFamily: 'Manrope_600SemiBold',
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.border,
  },
  label: { color: colors.textMuted, fontSize: 11.5, fontWeight: '600', marginTop: 4 },
  chips: { gap: 6 },
  chipsWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  cand: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 8,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
  },
  candOn: { borderColor: colors.action, backgroundColor: colors.surfaceRaised },
  candName: { color: colors.text, fontSize: 13, fontWeight: '700' },
  score: { color: colors.textMuted, fontSize: 13, fontWeight: '800' },
  assigneeSkeleton: { height: 50, borderRadius: radius.md, backgroundColor: colors.surfaceRaised },
  small: { color: colors.textMuted, fontSize: 11.5 },
  add: {
    height: 48,
    flexDirection: 'row',
    gap: 6,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.button,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: colors.borderStrong,
  },
  addText: { color: colors.text, fontWeight: '700' },
  error: { color: colors.warning, fontSize: 12.5, textAlign: 'center' },
  bar: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    gap: 8,
    paddingHorizontal: spacing.lg,
    paddingTop: 10,
    backgroundColor: colors.surface,
    borderTopWidth: 1,
    borderColor: colors.border,
  },
  barNote: { color: colors.textMuted, fontSize: 11, textAlign: 'center' },
  submit: {
    height: 50,
    flexDirection: 'row',
    gap: 8,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.button,
    backgroundColor: colors.action,
  },
  submitText: { color: colors.onAction, fontSize: 15, fontWeight: '800' },
});
