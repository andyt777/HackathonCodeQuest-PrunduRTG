import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';

import { formatDeadline, isOverdue } from '@/account/deadlines';
import { decryptTask, type TaskDto } from '@/account/flows.ts';
import { CLASSIFICATION_LABEL, STATUS_LABEL, useProfile } from '@/account/profile';
import { api, errorMessage } from '@/api/client';
import { Button } from '@/components/Button';
import { Chips, ErrorBanner, LockBadge, ProgressLine } from '@/components/ui';
import { useSession } from '@/store/session';
import { colors, radius, spacing, typography } from '@/theme';

type View_ = 'all' | 'mine' | 'created' | 'group' | 'overdue';
type Row = TaskDto & { plainTitle: string | null };

const VIEWS: { value: View_; label: string }[] = [
  { value: 'all', label: 'Toate' },
  { value: 'mine', label: 'Ale mele' },
  { value: 'created', label: 'Create de mine' },
  { value: 'group', label: 'Grup' },
  { value: 'overdue', label: 'Întârziate' },
];

export default function TasksScreen() {
  const identity = useSession((s) => s.identity);
  const userId = useSession((s) => s.userId);
  const profile = useProfile();
  const [view, setView] = useState<View_>('all');
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    if (!identity || !userId) return;
    try {
      const tasks = await api<TaskDto[]>(`/tasks?view=${view}`);
      // Decrypted in memory only; nothing in clear is written to disk.
      setRows(
        tasks.map((t) => {
          try {
            return { ...t, plainTitle: decryptTask(t, identity, userId).plainTitle };
          } catch {
            return { ...t, plainTitle: null };
          }
        }),
      );
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, [identity, userId, view]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const canCreate = profile?.role === 'manager' || profile?.role === 'leader';

  return (
    <View style={styles.root}>
      <View style={styles.filters}>
        <Chips options={VIEWS} value={view} onChange={(v) => { setRows(null); setView(v); }} />
      </View>
      <FlatList
        data={rows ?? []}
        keyExtractor={(t) => t.id}
        contentContainerStyle={styles.list}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            tintColor={colors.accent}
            onRefresh={async () => {
              setRefreshing(true);
              await load();
              setRefreshing(false);
            }}
          />
        }
        ListHeaderComponent={<ErrorBanner message={error} />}
        ListEmptyComponent={
          rows === null ? (
            <Text style={styles.muted}>Se încarcă…</Text>
          ) : (
            <Text style={styles.muted}>
              {view === 'overdue' ? 'Nimic întârziat.' : canCreate ? 'Nu ai taskuri aici. Creează unul.' : 'Nu ai taskuri aici.'}
            </Text>
          )
        }
        renderItem={({ item }) => {
          const overdue = isOverdue(item.deadline, item.status);
          const assignee = item.assignments.find((a) => a.status === 'pending' || a.status === 'accepted');
          return (
            <Pressable
              accessibilityRole="button"
              onPress={() => router.push({ pathname: '/task/[id]', params: { id: item.id } })}
              style={({ pressed }) => [styles.card, pressed && { opacity: 0.8 }]}>
              <View style={styles.cardTop}>
                <LockBadge />
                <Text style={[styles.status, overdue && { color: colors.danger }]}>
                  {STATUS_LABEL[item.status] ?? item.status}
                </Text>
              </View>
              <Text style={styles.title} numberOfLines={2}>
                {item.parent_id ? '↳ ' : ''}
                {item.plainTitle ?? '🔒 Nu poate fi decriptat pe acest dispozitiv'}
              </Text>
              <Text style={styles.meta}>
                {CLASSIFICATION_LABEL[item.classification]} · termen {formatDeadline(item.deadline)}
                {assignee ? ` · ${assignee.assignee_name}` : ''}
              </Text>
              <ProgressLine done={item.progress.done} total={item.progress.total} />
            </Pressable>
          );
        }}
      />
      {canCreate ? (
        <View style={styles.footer}>
          <Button label="Task nou" onPress={() => router.push('/task/new')} />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  filters: { paddingHorizontal: spacing.lg, paddingTop: spacing.md },
  list: { padding: spacing.lg, gap: spacing.md },
  muted: { color: colors.textMuted, fontSize: typography.body, textAlign: 'center', paddingVertical: spacing.xl },
  card: {
    backgroundColor: colors.card,
    borderRadius: radius.card,
    padding: spacing.lg,
    gap: spacing.sm,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  cardTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  status: { color: colors.accent, fontSize: typography.label, fontWeight: '700' },
  title: { color: colors.text, fontSize: typography.subtitle, fontWeight: '700' },
  meta: { color: colors.textMuted, fontSize: typography.label },
  footer: { padding: spacing.lg, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
});
