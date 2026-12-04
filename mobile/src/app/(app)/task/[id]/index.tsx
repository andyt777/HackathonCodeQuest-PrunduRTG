import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { formatDeadline, isOverdue } from '@/account/deadlines';
import { decryptTask, encryptTaskNote, type DecryptedTask, type TaskDto } from '@/account/flows.ts';
import { CLASSIFICATION_LABEL, PRIORITY_LABEL, STATUS_LABEL } from '@/account/profile';
import { api, errorMessage } from '@/api/client';
import { Button } from '@/components/Button';
import { Card, ErrorBanner, Field, LockBadge, PRIVATE_INPUT, ProgressLine } from '@/components/ui';
import { useSession } from '@/store/session';
import { colors, spacing, typography } from '@/theme';

/** Button label for each target status the server allows (allowed_actions). */
function actionLabel(target: string, current: string): string {
  switch (target) {
    case 'acceptat':
      return 'Acceptă';
    case 'refuzat':
      return 'Refuză';
    case 'in_lucru':
      return current === 'in_revizuire' ? 'Trimite înapoi la lucru' : 'Începe lucrul';
    case 'in_revizuire':
      return 'Trimite la revizuire';
    case 'finalizat':
      return 'Aprobă';
    case 'anulat':
      return 'Anulează taskul';
    default:
      return target;
  }
}

export default function TaskDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const identity = useSession((s) => s.identity);
  const userId = useSession((s) => s.userId);
  const [task, setTask] = useState<DecryptedTask | null>(null);
  const [showServerView, setShowServerView] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [pending, setPending] = useState<'refuzat' | 'in_revizuire' | null>(null);

  const apply = useCallback(
    (t: TaskDto) => {
      if (t.id !== id) throw new Error('Serverul a răspuns cu alt task decât cel cerut.');
      setTask(decryptTask(t, identity!, userId!));
    },
    [id, identity, userId],
  );

  const load = useCallback(async () => {
    if (!identity || !userId || !id) return;
    try {
      apply(await api<TaskDto>(`/tasks/${id}`));
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, [apply, id, identity, userId]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  async function changeStatus(status: string, text?: string) {
    if (!task || !identity || !userId) return;
    setBusy(true);
    setError(null);
    try {
      const body: Record<string, string> = { status };
      // Notes are encrypted with the task key before leaving the phone.
      if (status === 'refuzat') body.reason = encryptTaskNote(task, identity, userId, 'refusal_reason', text!);
      if (status === 'in_revizuire' && text) body.result = encryptTaskNote(task, identity, userId, 'result', text);
      apply(await api<TaskDto>(`/tasks/${task.id}/status`, { method: 'PATCH', body }));
      setPending(null);
      setNote('');
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  function onAction(target: string) {
    if (target === 'split') {
      router.push({ pathname: '/task/[id]/split', params: { id: task!.id } });
    } else if (target === 'refuzat' || target === 'in_revizuire') {
      setPending(target);
    } else {
      void changeStatus(target);
    }
  }

  if (!task) {
    return (
      <View style={[styles.root, styles.content]}>
        {error ? <ErrorBanner message={error} /> : <Text style={styles.muted}>Se decriptează…</Text>}
      </View>
    );
  }

  const overdue = isOverdue(task.deadline, task.status);
  const active = task.assignments.filter((a) => a.status === 'pending' || a.status === 'accepted');

  return (
    <ScrollView style={styles.root} contentContainerStyle={styles.content}>
      <ErrorBanner message={error} />
      <Card>
        <View style={styles.row}>
          <LockBadge />
          <Text style={[styles.status, overdue && { color: colors.danger }]}>
            {STATUS_LABEL[task.status] ?? task.status}
            {overdue ? ' · întârziat' : ''}
          </Text>
        </View>
        <Text style={styles.title}>{task.plainTitle}</Text>
        <Text style={styles.meta}>
          {CLASSIFICATION_LABEL[task.classification]} · prioritate {PRIORITY_LABEL[task.priority].toLowerCase()} · termen{' '}
          {formatDeadline(task.deadline)}
        </Text>
        <Text style={styles.body}>{task.plainDescription || 'Fără descriere.'}</Text>
        <ProgressLine done={task.progress.done} total={task.progress.total} />
      </Card>

      {active.length ? (
        <Card>
          <Text style={styles.label}>EXECUTANT</Text>
          {active.map((a) => (
            <Text key={a.id} style={styles.body}>
              {a.assignee_name} · {a.status === 'accepted' ? 'a acceptat' : 'în așteptare'}
            </Text>
          ))}
        </Card>
      ) : null}

      {Object.entries(task.plainRefusals).map(([aid, reason]) => (
        <Card key={aid}>
          <Text style={styles.label}>MOTIVUL REFUZULUI</Text>
          <Text style={styles.body}>{reason}</Text>
        </Card>
      ))}

      {task.plainResult ? (
        <Card>
          <Text style={styles.label}>REZULTAT</Text>
          <Text style={styles.body}>{task.plainResult}</Text>
        </Card>
      ) : null}

      {task.subtasks?.length ? (
        <Card>
          <Text style={styles.label}>SUBTASKURI</Text>
          {task.subtasks.map((s) => (
            <Pressable
              key={s.id}
              disabled={!s.i_have_key}
              onPress={() => router.push({ pathname: '/task/[id]', params: { id: s.id } })}
              style={styles.subtask}>
              <Text style={styles.body}>{s.assignee_name ?? '—'}</Text>
              <Text style={styles.meta}>
                {STATUS_LABEL[s.status] ?? s.status} · {formatDeadline(s.deadline)}
                {s.i_have_key ? '' : ' · 🔒 nu ești în cercul lui'}
              </Text>
            </Pressable>
          ))}
        </Card>
      ) : null}

      {pending ? (
        <Card>
          <Field
            label={pending === 'refuzat' ? 'MOTIVUL REFUZULUI (OBLIGATORIU)' : 'REZULTATUL (OPȚIONAL)'}
            value={note}
            onChangeText={setNote}
            multiline
            {...PRIVATE_INPUT}
            style={{ minHeight: 80, textAlignVertical: 'top' }}
          />
          <Text style={styles.meta}>Textul se criptează cu cheia taskului înainte să fie trimis.</Text>
          <Button
            label={pending === 'refuzat' ? 'Trimite refuzul' : 'Trimite la revizuire'}
            onPress={() => {
              if (pending === 'refuzat' && note.trim().length < 3) {
                setError('Scrie motivul refuzului.');
                return;
              }
              if (!busy) void changeStatus(pending, note.trim() || undefined);
            }}
          />
          <Button label="Renunță" variant="secondary" onPress={() => setPending(null)} />
        </Card>
      ) : (
        <View style={{ gap: spacing.md }}>
          {task.allowed_actions.map((a) => (
            <Button
              key={a}
              label={a === 'split' ? 'Împarte în subtaskuri' : actionLabel(a, task.status)}
              variant={a === 'anulat' || a === 'refuzat' ? 'secondary' : 'primary'}
              onPress={() => !busy && onAction(a)}
            />
          ))}
        </View>
      )}

      <Pressable accessibilityRole="button" onPress={() => setShowServerView((v) => !v)}>
        <Text style={styles.link}>{showServerView ? 'Ascunde' : 'Vezi'} ce stochează serverul</Text>
      </Pressable>
      {showServerView ? (
        <Card>
          <Text style={styles.label}>TITLU PE SERVER (nonce ‖ text criptat ‖ tag)</Text>
          <Text style={styles.mono} selectable>{task.title}</Text>
          <Text style={styles.label}>CHEIA TASKULUI, ÎMPACHETATĂ PENTRU TINE (ML-KEM-768, 1088 B)</Text>
          <Text style={styles.mono} numberOfLines={4} selectable>{task.my_envelope?.mlkem_ciphertext}</Text>
          <Text style={styles.muted}>
            Fără cheile tale private (care există doar pe telefon), serverul nu poate obține cheia taskului.
          </Text>
        </Card>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  content: { padding: spacing.lg, gap: spacing.lg },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  status: { color: colors.accent, fontSize: typography.label, fontWeight: '700' },
  title: { color: colors.text, fontSize: typography.title, fontWeight: '700' },
  meta: { color: colors.textMuted, fontSize: typography.label },
  body: { color: colors.text, fontSize: typography.body, lineHeight: 21 },
  label: { color: colors.gold, fontSize: typography.label, fontWeight: '700' },
  subtask: { paddingVertical: spacing.sm, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  link: { color: colors.accent, fontSize: typography.body, fontWeight: '600' },
  mono: { color: colors.textMuted, fontFamily: 'monospace', fontSize: 11 },
  muted: { color: colors.textMuted, fontSize: typography.bodySmall, lineHeight: 18 },
});
