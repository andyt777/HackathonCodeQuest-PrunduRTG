import * as Haptics from 'expo-haptics';
import { useEffect, useState } from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';

import { useCreateFolderTask, useParentOptions, useTeam } from '@/api/hooks';
import {
  SKILL_CATALOG,
  type Classification,
  type FolderTask,
  type ParentOption,
  type Priority,
} from '@/api/types';
import { classificationLabel, priorityLabel } from '@/lib/labels';
import { colors, spacing, typography } from '@/theme';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const DEADLINES = [
  { label: 'Azi', ms: 8 * HOUR },
  { label: 'Mâine', ms: DAY },
  { label: '3 zile', ms: 3 * DAY },
  { label: 'O săptămână', ms: 7 * DAY },
  { label: '2 săptămâni', ms: 14 * DAY },
];
const PRIORITIES: Priority[] = ['scazuta', 'normala', 'ridicata', 'urgenta'];
const LEVELS: Classification[] = ['nesecret', 'confidential', 'secret'];
const LEVEL_RANK: Record<Classification, number> = { nesecret: 0, confidential: 1, secret: 2 };
const LEVEL_COLOR: Record<Classification, string> = {
  nesecret: colors.success,
  confidential: colors.accent,
  secret: colors.gold,
};

const OPEN = { mass: 1, damping: 22, stiffness: 220 };

type Props = {
  visible: boolean;
  onClose: () => void;
  onCreated: (task: FolderTask) => void;
};

/** "Task nou": rises from the bottom; drag the handle down (or tap outside) to dismiss. */
export function NewTaskSheet({ visible, onClose, onCreated }: Props) {
  const [mounted, setMounted] = useState(visible);
  const y = useSharedValue(800);
  const insets = useSafeAreaInsets();

  // Mount as soon as it should show (state adjusted during render, not in an effect).
  if (visible && !mounted) setMounted(true);

  useEffect(() => {
    if (visible) {
      y.set(withSpring(0, OPEN));
    } else {
      y.set(
        withTiming(800, { duration: 260 }, (finished) => {
          if (finished) scheduleOnRN(setMounted, false);
        }),
      );
    }
  }, [visible, y]);

  const pan = usePanGesture({
    onUpdate: (e) => {
      'worklet';
      y.set(Math.max(0, e.translationY));
    },
    onDeactivate: (e) => {
      'worklet';
      if (e.translationY > 120 || e.velocityY > 900) {
        scheduleOnRN(onClose);
      } else {
        y.set(withSpring(0, { ...OPEN, velocity: e.velocityY }));
      }
    },
  });

  const sheetStyle = useAnimatedStyle(() => ({ transform: [{ translateY: y.get() }] }));
  const scrimStyle = useAnimatedStyle(() => ({ opacity: Math.max(0, 1 - y.get() / 500) }));

  if (!mounted) return null;
  return (
    <Modal transparent visible animationType="none" onRequestClose={onClose} statusBarTranslucent>
      <Animated.View style={[styles.scrim, scrimStyle]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="Închide formularul" />
      </Animated.View>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.kav}
        pointerEvents="box-none">
        <Animated.View style={[styles.sheet, { paddingBottom: insets.bottom + spacing.lg }, sheetStyle]}>
          <GestureDetector gesture={pan}>
            <View style={styles.grabZone}>
              <View style={styles.grab} />
            </View>
          </GestureDetector>
          {visible && <NewTaskForm onCreated={onCreated} />}
        </Animated.View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function NewTaskForm({ onCreated }: { onCreated: (task: FolderTask) => void }) {
  const parents = useParentOptions().data ?? [];
  const team = useTeam().data ?? [];
  const create = useCreateFolderTask();

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [parentId, setParentId] = useState<string | null | undefined>(undefined);
  const [deadlineIdx, setDeadlineIdx] = useState(2);
  const [priority, setPriority] = useState<Priority>('normala');
  const [level, setLevel] = useState<Classification>('confidential');
  const [category, setCategory] = useState<string>(SKILL_CATALOG[0]);
  const [error, setError] = useState<string | null>(null);
  // Deadlines are relative to when the form opened (pure render, no Date.now() per render).
  const [openedAt] = useState(() => Date.now());

  // Default: a subtask of the first open big task (the leader is splitting it).
  const effectiveParentId = parentId === undefined ? (parents[0]?.id ?? null) : parentId;
  const parent: ParentOption | undefined = parents.find((p) => p.id === effectiveParentId);
  const parentDeadline = parent ? new Date(parent.deadline).getTime() : Infinity;
  const minLevel = parent ? LEVEL_RANK[parent.classification] : 0;
  const effectiveLevel = LEVEL_RANK[level] < minLevel ? parent!.classification : level;
  // A deadline past the parent's is not allowed: fall back to the latest one that fits.
  const fits = (i: number) => openedAt + DEADLINES[i].ms <= parentDeadline;
  const effectiveDeadlineIdx = fits(deadlineIdx)
    ? deadlineIdx
    : Math.max(0, ...DEADLINES.map((_, i) => i).filter((i) => i < deadlineIdx && fits(i)));
  const eligible = team.filter((u) => LEVEL_RANK[u.clearance] >= LEVEL_RANK[effectiveLevel]).length;

  const submit = () => {
    if (!title.trim()) {
      setError('Scrie un titlu pentru task.');
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
      return;
    }
    const deadline = new Date(Date.now() + DEADLINES[effectiveDeadlineIdx].ms);
    create.mutate(
      {
        title,
        description: description.trim(),
        parentId: effectiveParentId,
        deadline: deadline.toISOString(),
        priority,
        classification: effectiveLevel,
        category,
      },
      {
        onSuccess: (task) => {
          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
          onCreated(task);
        },
        onError: (e) => setError(e.message),
      },
    );
  };

  return (
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.form}>
      <Text style={styles.h3}>Task nou</Text>
      <TextInput
        value={title}
        onChangeText={(v) => {
          setTitle(v);
          setError(null);
        }}
        placeholder="ex. Verificarea anexei 3"
        placeholderTextColor={colors.textMuted}
        maxLength={60}
        style={styles.input}
        accessibilityLabel="Titlu"
      />
      <TextInput
        value={description}
        onChangeText={setDescription}
        placeholder="Descriere (opțional)"
        placeholderTextColor={colors.textMuted}
        multiline
        maxLength={400}
        style={[styles.input, styles.multiline]}
        accessibilityLabel="Descriere"
      />
      {error && <Text style={styles.error}>{error}</Text>}

      <Label text="Parte din" />
      <Chips
        items={[{ key: 'none', label: 'Task independent' }, ...parents.map((p) => ({ key: p.id, label: p.title }))]}
        selected={effectiveParentId ?? 'none'}
        onSelect={(k) => setParentId(k === 'none' ? null : k)}
      />

      <Label text="Termen" />
      <Chips
        items={DEADLINES.map((d, i) => ({
          key: String(i),
          label: d.label,
          disabled: !fits(i),
        }))}
        selected={String(effectiveDeadlineIdx)}
        onSelect={(k) => setDeadlineIdx(Number(k))}
      />
      {parent && <Text style={styles.note}>Nu poate depăși termenul taskului părinte.</Text>}

      <Label text="Prioritate" />
      <Chips
        items={PRIORITIES.map((p) => ({ key: p, label: priorityLabel[p] }))}
        selected={priority}
        onSelect={(k) => setPriority(k as Priority)}
      />

      <Label text="Clasificare" />
      <View style={styles.levels}>
        {LEVELS.map((l) => {
          const on = l === effectiveLevel;
          const disabled = LEVEL_RANK[l] < minLevel;
          return (
            <Pressable
              key={l}
              disabled={disabled}
              onPress={() => setLevel(l)}
              accessibilityRole="button"
              accessibilityState={{ selected: on, disabled }}
              style={[styles.level, on && { backgroundColor: LEVEL_COLOR[l] }, disabled && { opacity: 0.35 }]}>
              <Text style={[styles.levelText, on && { color: colors.background }]}>{classificationLabel[l]}</Text>
            </Pressable>
          );
        })}
      </View>
      <Text style={styles.note}>
        Îl pot primi {eligible} din {team.length} colegi (oameni și agenți)
        {minLevel > 0 ? ' · minim nivelul părintelui' : ''}
      </Text>

      <Label text="Competență necesară" />
      <Chips
        items={SKILL_CATALOG.map((c) => ({ key: c, label: c }))}
        selected={category}
        onSelect={setCategory}
      />

      <Pressable
        accessibilityRole="button"
        onPress={submit}
        disabled={create.isPending}
        style={({ pressed }) => [styles.add, (pressed || create.isPending) && { opacity: 0.8 }]}>
        <Text style={styles.addText}>{create.isPending ? 'Se adaugă…' : 'Adaugă în dosar'}</Text>
      </Pressable>
    </ScrollView>
  );
}

function Label({ text }: { text: string }) {
  return <Text style={styles.label}>{text}</Text>;
}

function Chips({
  items,
  selected,
  onSelect,
}: {
  items: { key: string; label: string; disabled?: boolean }[];
  selected: string;
  onSelect: (key: string) => void;
}) {
  return (
    <View style={styles.chips}>
      {items.map((it) => {
        const on = it.key === selected;
        return (
          <Pressable
            key={it.key}
            disabled={it.disabled}
            onPress={() => onSelect(it.key)}
            accessibilityRole="button"
            accessibilityState={{ selected: on, disabled: it.disabled }}
            style={[styles.chip, on && styles.chipOn, it.disabled && { opacity: 0.35 }]}>
            <Text style={[styles.chipText, on && styles.chipTextOn]} numberOfLines={1}>
              {it.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  scrim: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(5,9,18,0.6)' },
  kav: { flex: 1, justifyContent: 'flex-end' },
  sheet: {
    maxHeight: '88%',
    backgroundColor: colors.card,
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    borderTopWidth: 1,
    borderColor: colors.border,
  },
  grabZone: { paddingTop: 12, paddingBottom: 8, alignItems: 'center' },
  grab: { width: 38, height: 5, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.2)' },
  form: { paddingHorizontal: 22, paddingBottom: spacing.md },
  h3: { color: colors.text, fontSize: 20, fontWeight: '600', marginBottom: 14 },
  input: {
    minHeight: 48,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.background,
    color: colors.text,
    paddingHorizontal: 14,
    fontSize: 16,
  },
  multiline: { minHeight: 64, marginTop: 8, paddingTop: 12, fontSize: 14, textAlignVertical: 'top' },
  error: { color: colors.gold, fontSize: 12, marginTop: 6 },
  label: { color: colors.textMuted, fontSize: 12, marginTop: 16, marginBottom: 8 },
  note: { color: colors.textMuted, fontSize: 11.5, marginTop: 7 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: {
    maxWidth: '100%',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: colors.cardElevated,
  },
  chipOn: { backgroundColor: colors.text },
  chipText: { color: colors.text, fontSize: 12.5, fontWeight: '500' },
  chipTextOn: { color: colors.background },
  levels: { flexDirection: 'row', gap: 6 },
  level: {
    flex: 1,
    height: 40,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.cardElevated,
  },
  levelText: { color: colors.text, fontSize: typography.bodySmall, fontWeight: '600' },
  add: {
    marginTop: 22,
    height: 50,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.accent,
  },
  addText: { color: colors.background, fontSize: 15, fontWeight: '700' },
});
