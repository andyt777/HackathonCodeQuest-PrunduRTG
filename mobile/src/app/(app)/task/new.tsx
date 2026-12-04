import { router } from 'expo-router';
import { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text } from 'react-native';

import { encryptNewTask, type Classification, type Priority, type TaskDto } from '@/account/flows.ts';
import { CLASSIFICATION_LABEL, PRIORITY_LABEL } from '@/account/profile';
import { api, errorMessage } from '@/api/client';
import { Button } from '@/components/Button';
import { Chips, ErrorBanner, Field, LockBadge, PRIVATE_INPUT } from '@/components/ui';
import { useSession } from '@/store/session';
import { colors, spacing, typography } from '@/theme';

const CLASSIFICATIONS = (Object.keys(CLASSIFICATION_LABEL) as Classification[]).map((value) => ({
  value,
  label: CLASSIFICATION_LABEL[value],
}));
const PRIORITIES = (Object.keys(PRIORITY_LABEL) as Priority[]).map((value) => ({ value, label: PRIORITY_LABEL[value] }));

export default function NewTaskScreen() {
  const identity = useSession((s) => s.identity);
  const userId = useSession((s) => s.userId);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [classification, setClassification] = useState<Classification>('confidential');
  const [priority, setPriority] = useState<Priority>('normala');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit() {
    if (!identity || !userId) return;
    if (title.trim().length < 3) {
      setError('Titlul trebuie să aibă cel puțin 3 caractere.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      // Encrypted here, on the phone; only ciphertext and the wrapped key leave the device.
      const payload = encryptNewTask(identity, userId, {
        title: title.trim(),
        description: description.trim(),
        classification,
        priority,
      });
      await api<TaskDto>('/tasks', { method: 'POST', body: payload });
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
        <Text style={styles.label}>CLASIFICARE</Text>
        <Chips options={CLASSIFICATIONS} value={classification} onChange={setClassification} />
        <Text style={styles.label}>PRIORITATE</Text>
        <Chips options={PRIORITIES} value={priority} onChange={setPriority} />
        <Button label={busy ? 'Se criptează…' : 'Creează taskul'} onPress={() => !busy && void submit()} />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  content: { padding: spacing.lg, gap: spacing.lg },
  label: { color: colors.textMuted, fontSize: typography.label, fontWeight: '700', letterSpacing: 0.5 },
});
