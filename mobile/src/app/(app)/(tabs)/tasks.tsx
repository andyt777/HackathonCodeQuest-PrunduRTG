import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';

import { decryptTask, type TaskDto } from '@/account/flows.ts';
import { CLASSIFICATION_LABEL, PRIORITY_LABEL, STATUS_LABEL, useProfile } from '@/account/profile';
import { api, errorMessage } from '@/api/client';
import { Button } from '@/components/Button';
import { ErrorBanner, LockBadge } from '@/components/ui';
import { useSession } from '@/store/session';
import { colors, radius, spacing, typography } from '@/theme';

type Row = TaskDto & { plainTitle: string | null };

export default function TasksScreen() {
  const identity = useSession((s) => s.identity);
  const userId = useSession((s) => s.userId);
  const profile = useProfile();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    if (!identity || !userId) return;
    try {
      const tasks = await api<TaskDto[]>('/tasks');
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
  }, [identity, userId]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const canCreate = profile?.role === 'manager' || profile?.role === 'leader';

  return (
    <View style={styles.root}>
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
            <View style={styles.empty}>
              <Text style={styles.muted}>
                {canCreate ? 'Nu ai taskuri încă. Creează primul task.' : 'Nu ai primit taskuri încă.'}
              </Text>
            </View>
          )
        }
        renderItem={({ item }) => (
          <Pressable
            accessibilityRole="button"
            onPress={() => router.push({ pathname: '/task/[id]', params: { id: item.id } })}
            style={({ pressed }) => [styles.card, pressed && { opacity: 0.8 }]}>
            <View style={styles.cardTop}>
              <LockBadge />
              <Text style={styles.meta}>{STATUS_LABEL[item.status] ?? item.status}</Text>
            </View>
            <Text style={styles.title} numberOfLines={2}>
              {item.plainTitle ?? '🔒 Nu poate fi decriptat pe acest dispozitiv'}
            </Text>
            <Text style={styles.meta}>
              {CLASSIFICATION_LABEL[item.classification]} · prioritate {PRIORITY_LABEL[item.priority].toLowerCase()}
            </Text>
          </Pressable>
        )}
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
  list: { padding: spacing.lg, gap: spacing.md },
  empty: { paddingVertical: spacing.xl, alignItems: 'center' },
  muted: { color: colors.textMuted, fontSize: typography.body, textAlign: 'center' },
  card: {
    backgroundColor: colors.card,
    borderRadius: radius.card,
    padding: spacing.lg,
    gap: spacing.sm,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  cardTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  title: { color: colors.text, fontSize: typography.subtitle, fontWeight: '700' },
  meta: { color: colors.textMuted, fontSize: typography.label },
  footer: { padding: spacing.lg, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
});
