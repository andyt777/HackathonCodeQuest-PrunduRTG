import { useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { decryptTask, type DecryptedTask, type TaskDto } from '@/account/flows.ts';
import { CLASSIFICATION_LABEL, PRIORITY_LABEL, STATUS_LABEL } from '@/account/profile';
import { api, errorMessage } from '@/api/client';
import { Card, ErrorBanner, LockBadge } from '@/components/ui';
import { useSession } from '@/store/session';
import { colors, spacing, typography } from '@/theme';

/** Task detail. E2 scope: decrypted content + a view of what the server actually stores. */
export default function TaskDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const identity = useSession((s) => s.identity);
  const userId = useSession((s) => s.userId);
  const [task, setTask] = useState<DecryptedTask | null>(null);
  const [raw, setRaw] = useState<TaskDto | null>(null);
  const [showServerView, setShowServerView] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!identity || !userId || !id) return;
    api<TaskDto>(`/tasks/${id}`)
      .then((t) => {
        if (t.id !== id) throw new Error('Serverul a răspuns cu alt task decât cel cerut.');
        setRaw(t);
        setTask(decryptTask(t, identity, userId));
      })
      .catch((e) => setError(errorMessage(e)));
  }, [id, identity, userId]);

  if (error) {
    return (
      <View style={[styles.root, styles.content]}>
        <ErrorBanner message={error} />
      </View>
    );
  }
  if (!task || !raw) {
    return (
      <View style={[styles.root, styles.content]}>
        <Text style={styles.muted}>Se decriptează…</Text>
      </View>
    );
  }

  return (
    <ScrollView style={styles.root} contentContainerStyle={styles.content}>
      <Card>
        <LockBadge />
        <Text style={styles.title}>{task.plainTitle}</Text>
        <Text style={styles.meta}>
          {STATUS_LABEL[task.status] ?? task.status} · {CLASSIFICATION_LABEL[task.classification]} · prioritate{' '}
          {PRIORITY_LABEL[task.priority].toLowerCase()} · cheia v{task.key_version}
        </Text>
        <Text style={styles.body}>{task.plainDescription || 'Fără descriere.'}</Text>
      </Card>

      <Pressable accessibilityRole="button" onPress={() => setShowServerView((v) => !v)}>
        <Text style={styles.link}>{showServerView ? 'Ascunde' : 'Vezi'} ce stochează serverul</Text>
      </Pressable>

      {showServerView ? (
        <Card>
          <Text style={styles.label}>TITLU PE SERVER (nonce ‖ text criptat ‖ tag)</Text>
          <Text style={styles.mono} selectable>{raw.title}</Text>
          <Text style={styles.label}>DESCRIERE PE SERVER</Text>
          <Text style={styles.mono} numberOfLines={6} selectable>{raw.description}</Text>
          <Text style={styles.label}>CHEIA TASKULUI, ÎMPACHETATĂ PENTRU TINE (ML-KEM-768, 1088 B)</Text>
          <Text style={styles.mono} numberOfLines={4} selectable>{raw.my_envelope?.mlkem_ciphertext}</Text>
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
  title: { color: colors.text, fontSize: typography.title, fontWeight: '700' },
  meta: { color: colors.textMuted, fontSize: typography.label },
  body: { color: colors.text, fontSize: typography.body, lineHeight: 21, marginTop: spacing.sm },
  link: { color: colors.accent, fontSize: typography.body, fontWeight: '600' },
  label: { color: colors.gold, fontSize: typography.label, fontWeight: '700', marginTop: spacing.sm },
  mono: { color: colors.textMuted, fontFamily: 'monospace', fontSize: 11 },
  muted: { color: colors.textMuted, fontSize: typography.bodySmall, lineHeight: 18 },
});
