import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text } from 'react-native';

import { DEADLINE_OPTIONS, presetToDate, type DeadlinePreset } from '@/account/deadlines';
import {
  encryptNewTask,
  selfRecipient,
  type Classification,
  type Priority,
  type Recipient,
  type TaskDto,
} from '@/account/flows.ts';
import { CLEARANCE_RANK, fetchRecipient, useGroups } from '@/account/groups';
import { CLASSIFICATION_LABEL, PRIORITY_LABEL, useProfile } from '@/account/profile';
import { apiFetch, errorMessage } from '@/api/authClient';
import { Button } from '@/components/Button';
import { Chips, ErrorBanner, Field, LockBadge, PRIVATE_INPUT } from '@/components/forms';
import { useSession } from '@/store/session';
import { colors, spacing, typography } from '@/theme';

const PRIORITIES = (Object.keys(PRIORITY_LABEL) as Priority[]).map((value) => ({ value, label: PRIORITY_LABEL[value] }));
const NO_GROUP = 'none';

export default function NewTaskScreen() {
  const identity = useSession((s) => s.identity);
  const userId = useSession((s) => s.userId);
  const profile = useProfile();
  const { groups } = useGroups();
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [classification, setClassification] = useState<Classification>('confidential');
  const [priority, setPriority] = useState<Priority>('normala');
  const [deadline, setDeadline] = useState<DeadlinePreset>('7d');
  const [groupId, setGroupId] = useState<string>(NO_GROUP);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Managers assign to any group; leaders to the groups they lead.
  const groupOptions = useMemo(() => {
    const own = (groups ?? []).filter((g) => profile?.role === 'manager' || g.leader_id === userId);
    return [{ value: NO_GROUP, label: 'Fără grup (îl păstrez eu)' }, ...own.map((g) => ({ value: g.id, label: g.name }))];
  }, [groups, profile, userId]);

  // You cannot classify above your own clearance.
  const classificationOptions = (Object.keys(CLASSIFICATION_LABEL) as Classification[])
    .filter((c) => !profile || CLEARANCE_RANK[c] <= CLEARANCE_RANK[profile.clearance])
    .map((value) => ({ value, label: CLASSIFICATION_LABEL[value] }));

  async function submit() {
    if (!identity || !userId) return;
    if (title.trim().length < 3) {
      setError('Titlul trebuie să aibă cel puțin 3 caractere.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const group = groups?.find((g) => g.id === groupId);
      const recipients: Recipient[] = [selfRecipient(identity, userId)];
      // A group task is assigned to the group's leader: their public key joins the circle.
      if (group && group.leader_id !== userId) recipients.push(await fetchRecipient(group.leader_id));
      const payload = encryptNewTask(userId, recipients, {
        title: title.trim(),
        description: description.trim(),
        classification,
        priority,
        deadline: presetToDate(deadline),
      });
      await apiFetch<TaskDto>('/tasks', { method: 'POST', body: { ...payload, group_id: group?.id ?? null } });
      router.back();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView style={styles.root} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <LockBadge label="SE CRIPTEAZĂ PE TELEFON · AES-256-GCM" />
        <ErrorBanner message={error} />
        <Field label="TITLU" value={title} onChangeText={setTitle} maxLength={200} {...PRIVATE_INPUT} />
        <Field
          label="DESCRIERE"
          value={description}
          onChangeText={setDescription}
          multiline
          numberOfLines={5}
          {...PRIVATE_INPUT}
          style={{ minHeight: 110, textAlignVertical: 'top' }}
        />
        <Text style={styles.label}>ATRIBUIE GRUPULUI</Text>
        <Chips options={groupOptions} value={groupId} onChange={setGroupId} />
        {groupId !== NO_GROUP ? (
          <Text style={styles.hint}>Taskul ajunge la liderul grupului. Cheia lui se împachetează doar pentru tine și pentru lider.</Text>
        ) : null}
        <Text style={styles.label}>CLASIFICARE</Text>
        <Chips options={classificationOptions} value={classification} onChange={setClassification} />
        <Text style={styles.label}>PRIORITATE</Text>
        <Chips options={PRIORITIES} value={priority} onChange={setPriority} />
        <Text style={styles.label}>TERMEN</Text>
        <Chips options={DEADLINE_OPTIONS} value={deadline} onChange={setDeadline} />
        <Button label={busy ? 'Se criptează…' : 'Creează taskul'} onPress={() => !busy && void submit()} />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  content: { padding: spacing.lg, gap: spacing.lg },
  label: { color: colors.textMuted, fontSize: typography.label, fontWeight: '700', letterSpacing: 0.5 },
  hint: { color: colors.textMuted, fontSize: typography.label, lineHeight: 16, marginTop: -spacing.sm },
});
