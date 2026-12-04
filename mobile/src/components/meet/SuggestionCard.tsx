import Ionicons from '@expo/vector-icons/Ionicons';
import * as Haptics from 'expo-haptics';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withSpring,
  ZoomIn,
} from 'react-native-reanimated';

import type { MeetingPerson, MeetingSuggestion, ParentOption, SuggestionApproval, UserSummary } from '@/api/types';
import { Avatar } from '@/components/Avatar';
import { Chip } from '@/components/ui/Chip';
import { Text } from '@/components/ui/Text';
import { colors, radius, spacing } from '@/theme';

const DAY = 24 * 3_600_000;
const asUser = (p: MeetingPerson): UserSummary => ({
  id: p.id,
  name: p.name,
  type: p.type,
  initials: p.name
    .split(/\s+/)
    .map((w) => w[0] ?? '')
    .join('')
    .slice(0, 2)
    .toUpperCase(),
  role: p.type === 'agent' ? 'agent' : 'member',
  clearance: 'nesecret',
});
const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const niceDay = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('ro-RO', { day: 'numeric', month: 'short' });

type Props = {
  suggestion: MeetingSuggestion;
  /** Order on screen: each card drops a little after the one above it. */
  index: number;
  participants: MeetingPerson[];
  /** The task the meeting is about: approved suggestions can become its subtasks. */
  parent: ParentOption | null;
  canDecide: boolean;
  busy: boolean;
  onApprove: (approval: SuggestionApproval) => void;
  onReject: () => void;
};

/** A Scrib suggestion lowered on its thread; approve, edit or reject, then the stamp lands. */
export function SuggestionCard({ suggestion: s, index, participants, parent, canDecide, busy, onApprove, onReject }: Props) {
  const reduced = useReducedMotion();
  const drop = useSharedValue(reduced ? 1 : 0);
  const swing = useSharedValue(reduced ? 0 : index % 2 ? 6 : -6);
  const [openedAt] = useState(() => Date.now());
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(s.title);
  const [assigneeId, setAssigneeId] = useState<string | null>(s.assignee?.id ?? null);
  const [deadline, setDeadline] = useState<string | null>(s.deadline);
  const [target, setTarget] = useState<'subtask' | 'folder'>(parent ? 'subtask' : 'folder');

  useEffect(() => {
    drop.set(withDelay(250 + index * 280, withSpring(1, { mass: 1, damping: 13, stiffness: 120 })));
    swing.set(withDelay(250 + index * 280, withSpring(0, { mass: 1, damping: 5, stiffness: 70 })));
  }, [drop, swing, index]);

  const fall = useAnimatedStyle(() => ({
    opacity: Math.min(1, drop.get() * 1.5),
    transform: [{ translateY: (drop.get() - 1) * 260 }, { rotate: `${swing.get()}deg` }],
  }));

  const assignee = participants.find((p) => p.id === assigneeId) ?? s.assignee;
  const decided = s.status !== 'pending';
  const effectiveTarget = parent ? target : 'folder';

  const approve = () => {
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    onApprove({
      title,
      description: s.description,
      assigneeId,
      deadline,
      target: effectiveTarget === 'subtask' && parent ? { kind: 'subtask', parentId: parent.id } : { kind: 'folder' },
    });
  };

  return (
    <Animated.View style={[styles.wrap, fall]}>
      <View style={styles.thread} />
      <View style={[styles.card, decided && styles.cardDone]}>
        <View style={styles.head}>
          <Text style={styles.position}>#{s.position + 1}</Text>
          {s.minute !== null && <Text style={styles.small}>minutul {s.minute}</Text>}
        </View>

        {editing ? (
          <TextInput
            value={title}
            onChangeText={setTitle}
            maxLength={120}
            style={styles.input}
            accessibilityLabel="Titlul taskului"
          />
        ) : (
          <Text style={styles.title}>{title}</Text>
        )}

        <View style={styles.meta}>
          {assignee ? (
            <View style={styles.who}>
              <Avatar user={asUser(assignee)} size={26} />
              <Text style={styles.metaText}>{assignee.name}</Text>
            </View>
          ) : (
            <Text style={[styles.metaText, { color: colors.warning }]}>
              {s.responsible ? `„${s.responsible}” nu e printre participanți` : 'Fără responsabil'}
            </Text>
          )}
          {deadline && <Text style={styles.metaText}>· până la {niceDay(deadline)}</Text>}
        </View>

        {!!s.quote && (
          <View style={styles.quote}>
            <Text style={styles.quoteText}>„{s.quote}”</Text>
            <View style={styles.verified}>
              <Ionicons
                name={s.quoteVerified ? 'checkmark-circle' : 'help-circle-outline'}
                size={13}
                color={s.quoteVerified ? colors.success : colors.textMuted}
              />
              <Text style={[styles.small, s.quoteVerified && { color: colors.success }]}>
                {s.quoteVerified ? 'citat verificat în transcriere' : 'citat neverificat'}
              </Text>
            </View>
          </View>
        )}

        {editing && (
          <View style={{ gap: 6 }}>
            <Text style={styles.label}>Responsabil</Text>
            <View style={styles.chips}>
              {participants.map((p) => (
                <Chip key={p.id} label={p.name.split(' ')[0]} selected={assigneeId === p.id} onPress={() => setAssigneeId(p.id)} />
              ))}
            </View>
            <Text style={styles.label}>Termen</Text>
            <View style={styles.chips}>
              <Chip label="Fără" selected={deadline === null} onPress={() => setDeadline(null)} />
              {[
                { l: 'Mâine', d: 1 },
                { l: '3 zile', d: 3 },
                { l: 'O săptămână', d: 7 },
              ].map((o) => (
                <Chip
                  key={o.l}
                  label={o.l}
                  selected={deadline === isoDay(openedAt + o.d * DAY)}
                  onPress={() => setDeadline(isoDay(openedAt + o.d * DAY))}
                />
              ))}
            </View>
          </View>
        )}

        {canDecide && !decided && (
          <>
            <View style={styles.chips}>
              {parent && (
                <Chip
                  label={`Subtask al „${parent.title}”`}
                  selected={effectiveTarget === 'subtask'}
                  onPress={() => setTarget('subtask')}
                  maxWidth={260}
                />
              )}
              <Chip label="În dosar" selected={effectiveTarget === 'folder'} onPress={() => setTarget('folder')} />
            </View>
            {effectiveTarget === 'folder' && (
              <Text style={styles.small}>Intră în dosarul tău; îl dai mai departe prin Dispecer.</Text>
            )}
            <View style={styles.actions}>
              <Action label="Respinge" onPress={onReject} disabled={busy} />
              <Action label={editing ? 'Gata' : 'Editează'} onPress={() => setEditing((e) => !e)} disabled={busy} />
              <Action
                label="Aprobă"
                gold
                onPress={approve}
                disabled={busy || (effectiveTarget === 'subtask' && !assigneeId) || !title.trim()}
              />
            </View>
          </>
        )}

        {decided && (
          <Animated.View entering={ZoomIn.springify().damping(12)} style={styles.stampWrap} pointerEvents="none">
            <View style={[styles.stamp, s.status === 'approved' ? styles.stampOk : styles.stampNo]}>
              <Text style={[styles.stampText, { color: s.status === 'approved' ? colors.gold : colors.textMuted }]}>
                {s.status === 'approved' ? 'APROBAT' : 'RESPINS'}
              </Text>
            </View>
          </Animated.View>
        )}
      </View>
    </Animated.View>
  );
}

function Action({ label, gold, disabled, onPress }: { label: string; gold?: boolean; disabled?: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.action, gold && styles.actionGold, (pressed || disabled) && { opacity: 0.6 }]}>
      <Text style={[styles.actionText, gold && { color: colors.ink }]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  wrap: { alignItems: 'center', transformOrigin: ['50%', 0, 0] },
  thread: { width: 1.5, height: 26, backgroundColor: colors.silk, opacity: 0.5 },
  card: {
    alignSelf: 'stretch',
    padding: spacing.lg,
    gap: 10,
    borderRadius: radius.lg,
    backgroundColor: colors.surfaceRaised,
    borderWidth: 1,
    borderColor: colors.border,
    borderTopColor: colors.edge,
    overflow: 'hidden',
  },
  cardDone: { opacity: 0.85 },
  head: { flexDirection: 'row', justifyContent: 'space-between' },
  position: { color: colors.textFaint, fontSize: 11.5, fontWeight: '700' },
  title: { color: colors.text, fontSize: 16.5, fontWeight: '700', lineHeight: 22 },
  input: {
    height: 44,
    borderRadius: radius.md,
    paddingHorizontal: 12,
    color: colors.text,
    fontSize: 15,
    fontFamily: 'Manrope_600SemiBold',
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.borderStrong,
  },
  meta: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 },
  who: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  metaText: { color: colors.silk, fontSize: 12.5, fontWeight: '600' },
  quote: { gap: 4, paddingLeft: 10, borderLeftWidth: 2, borderLeftColor: colors.borderStrong },
  quoteText: { color: colors.textMuted, fontSize: 12.5, fontStyle: 'italic', lineHeight: 18 },
  verified: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  small: { color: colors.textMuted, fontSize: 11.5 },
  label: { color: colors.textMuted, fontSize: 11.5, fontWeight: '600' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  actions: { flexDirection: 'row', gap: 8, marginTop: 2 },
  action: {
    flex: 1,
    height: 42,
    borderRadius: radius.button,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surfaceHigh,
    borderWidth: 1,
    borderColor: colors.borderStrong,
  },
  actionGold: { backgroundColor: colors.gold, borderColor: colors.gold },
  actionText: { color: colors.text, fontSize: 13.5, fontWeight: '700' },
  stampWrap: { position: 'absolute', right: 14, top: 14 },
  stamp: { borderWidth: 2.5, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 4, transform: [{ rotate: '-10deg' }] },
  stampOk: { borderColor: colors.gold },
  stampNo: { borderColor: colors.textMuted },
  stampText: { fontSize: 15, fontWeight: '800', letterSpacing: 2 },
});
