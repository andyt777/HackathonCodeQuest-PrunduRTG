import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';

import { DEADLINE_OPTIONS, formatDeadline, presetToDate, type DeadlinePreset } from '@/account/deadlines';
import { decryptTask, encryptNewTask, selfRecipient, type DecryptedTask, type TaskDto } from '@/account/flows.ts';
import { CLEARANCE_RANK, fetchRecipient, useGroups } from '@/account/groups';
import { api, errorMessage } from '@/api/client';
import { Button } from '@/components/Button';
import { Card, Chips, ErrorBanner, Field, PRIVATE_INPUT } from '@/components/ui';
import { useSession } from '@/store/session';
import { colors, spacing, typography } from '@/theme';

type Row = { title: string; description: string; assigneeId: string; deadline: DeadlinePreset };

const emptyRow = (): Row => ({ title: '', description: '', assigneeId: '', deadline: '3d' });

/** A subtask never outlives its parent: no deadline or a later one becomes the parent's deadline. */
function clampDeadline(chosen: string | null, parentDeadline: string | null): string | null {
  if (!parentDeadline) return chosen;
  if (!chosen || new Date(chosen) > new Date(parentDeadline)) return parentDeadline;
  return chosen;
}

/** The leader splits a task into subtasks. Each one gets its own key, wrapped only for the
 *  leader and that subtask's executor – the circle stays as small as possible. */
export default function SplitScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const identity = useSession((s) => s.identity);
  const userId = useSession((s) => s.userId);
  const { groups } = useGroups();
  const [parent, setParent] = useState<DecryptedTask | null>(null);
  const [rows, setRows] = useState<Row[]>([emptyRow()]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!identity || !userId || !id) return;
    api<TaskDto>(`/tasks/${id}`)
      .then((t) => setParent(decryptTask(t, identity, userId)))
      .catch((e) => setError(errorMessage(e)));
  }, [id, identity, userId]);

  const group = groups?.find((g) => g.id === parent?.group_id);
  // Only members with enough clearance for the parent's classification can receive a subtask.
  const assignees = useMemo(
    () =>
      (group?.members ?? [])
        // The leader reviews subtasks, so is never their executor (separation of duties).
        .filter(
          (m) =>
            m.status === 'active' &&
            m.user_id !== userId &&
            parent &&
            CLEARANCE_RANK[m.clearance] >= CLEARANCE_RANK[parent.classification],
        )
        .map((m) => ({ value: m.user_id, label: m.type === 'agent' ? `${m.name} (agent)` : m.name })),
    [group, parent, userId],
  );

  // A subtask's deadline cannot exceed the parent's.
  const deadlineOptions = DEADLINE_OPTIONS.filter((o) => {
    if (!parent?.deadline) return true;
    const d = presetToDate(o.value);
    return d !== null && new Date(d) <= new Date(parent.deadline);
  });

  const update = (i: number, patch: Partial<Row>) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  async function submit() {
    if (!parent || !identity || !userId) return;
    const invalid = rows.findIndex((r) => r.title.trim().length < 3 || !r.assigneeId);
    if (invalid >= 0) {
      setError(`Subtaskul ${invalid + 1}: completează titlul și alege executantul.`);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      for (const r of [...rows]) {
        const recipients = [selfRecipient(identity, userId), await fetchRecipient(r.assigneeId)];
        const payload = encryptNewTask(userId, recipients, {
          title: r.title.trim(),
          description: r.description.trim(),
          classification: parent.classification,
          priority: parent.priority,
          deadline: clampDeadline(presetToDate(r.deadline), parent.deadline),
        });
        await api(`/tasks/${parent.id}/subtasks`, { method: 'POST', body: { ...payload, assignee_id: r.assigneeId } });
        // Created: drop the row so a retry after a later failure cannot create it twice.
        setRows((rs) => rs.filter((x) => x !== r));
      }
      router.back();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  if (!parent) {
    return (
      <View style={[styles.root, styles.content]}>
        {error ? <ErrorBanner message={error} /> : <Text style={styles.muted}>Se decriptează…</Text>}
      </View>
    );
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView style={styles.root} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Card>
          <Text style={styles.label}>TASKUL PRINCIPAL</Text>
          <Text style={styles.title}>{parent.plainTitle}</Text>
          <Text style={styles.muted}>Termen: {formatDeadline(parent.deadline)} · {group?.name ?? ''}</Text>
        </Card>
        <ErrorBanner message={error} />
        {rows.map((r, i) => (
          <Card key={i}>
            <Text style={styles.label}>SUBTASK {i + 1}</Text>
            <Field label="TITLU" value={r.title} onChangeText={(t) => update(i, { title: t })} {...PRIVATE_INPUT} />
            <Field
              label="DESCRIERE"
              value={r.description}
              onChangeText={(t) => update(i, { description: t })}
              multiline
              {...PRIVATE_INPUT}
            />
            <Text style={styles.small}>EXECUTANT</Text>
            <Chips options={assignees} value={r.assigneeId} onChange={(v) => update(i, { assigneeId: v })} />
            <Text style={styles.small}>TERMEN</Text>
            <Chips options={deadlineOptions} value={r.deadline} onChange={(v) => update(i, { deadline: v })} />
            {rows.length > 1 ? (
              <Button label="Șterge" variant="secondary" onPress={() => setRows((rs) => rs.filter((_, j) => j !== i))} />
            ) : null}
          </Card>
        ))}
        <Button label="Adaugă încă un subtask" variant="secondary" onPress={() => setRows((rs) => [...rs, emptyRow()])} />
        <Button label={busy ? 'Se criptează și se trimit…' : 'Creează subtaskurile'} onPress={() => !busy && void submit()} />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  content: { padding: spacing.lg, gap: spacing.lg },
  title: { color: colors.text, fontSize: typography.subtitle, fontWeight: '700' },
  label: { color: colors.gold, fontSize: typography.label, fontWeight: '700' },
  small: { color: colors.textMuted, fontSize: typography.label, fontWeight: '700', letterSpacing: 0.5 },
  muted: { color: colors.textMuted, fontSize: typography.bodySmall },
});
