import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useState } from 'react';
import { FlatList, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import type { TaskView } from '@/api/client';
import { useTasks } from '@/api/hooks';
import { Button } from '@/components/Button';
import { Spider } from '@/components/mascot/Spider';
import { TaskCard } from '@/components/TaskCard';
import { Chip } from '@/components/ui/Chip';
import { Screen } from '@/components/ui/Screen';
import { ScreenHeader } from '@/components/ui/ScreenHeader';
import { Text } from '@/components/ui/Text';
import { colors, radius, spacing } from '@/theme';

const VIEWS: { key: TaskView; label: string }[] = [
  { key: 'group', label: 'Grup' },
  { key: 'mine', label: 'Ale mele' },
  { key: 'delegated', label: 'Delegate de mine' },
  { key: 'overdue', label: 'Întârziate' },
];

const EMPTY: Record<TaskView, string> = {
  group: 'Grupul nu are taskuri încă.',
  mine: 'Nu ai taskuri noi. Creează unul.',
  delegated: 'Nu ai delegat nimic încă.',
  overdue: 'Niciun termen depășit. Bravo echipei!',
};

/** Taskuri (§14.4): filters + list of TaskCards with the delegation chain on top. Kanban comes next. */
export default function TasksScreen() {
  const [view, setView] = useState<TaskView>('group');
  const { data, isPending, isError, error, refetch, isRefetching } = useTasks(view);

  return (
    <Screen>
      <ScreenHeader
        eyebrow={data ? `${data.length} ${data.length === 1 ? 'task' : 'taskuri'} · criptate E2E` : ' '}
        title="Taskuri"
        right={
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Notificări"
            onPress={() => router.push('/notifications')}
            style={styles.iconButton}>
            <Ionicons name="notifications-outline" size={19} color={colors.text} />
          </Pressable>
        }
      />
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.filtersBar}
        contentContainerStyle={styles.filters}>
        {VIEWS.map((v) => (
          <Chip key={v.key} label={v.label} selected={view === v.key} onPress={() => setView(v.key)} />
        ))}
      </ScrollView>

      {isPending ? (
        <View style={styles.list}>
          {[0, 1, 2].map((i) => (
            <View key={i} style={styles.skeleton} />
          ))}
        </View>
      ) : isError ? (
        <View style={styles.center}>
          <Spider size={88} mood="worried" />
          <Text style={styles.message}>{error.message || 'Nu am putut încărca taskurile.'}</Text>
          <Button label="Reîncearcă" variant="secondary" onPress={() => refetch()} />
        </View>
      ) : (
        <FlatList
          data={data}
          keyExtractor={(t) => t.id}
          contentContainerStyle={styles.list}
          onRefresh={refetch}
          refreshing={isRefetching}
          renderItem={({ item }) => <TaskCard task={item} onPress={() => router.push(`/task/${item.id}`)} />}
          ListEmptyComponent={
            <View style={styles.center}>
              <Spider size={96} mood={view === 'overdue' ? 'happy' : 'idle'} />
              <Text style={styles.message}>{EMPTY[view]}</Text>
              {view === 'mine' && <Button label="Task nou" onPress={() => router.push('/task/new')} />}
            </View>
          }
        />
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  iconButton: {
    width: 42,
    height: 42,
    borderRadius: 21,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surfaceRaised,
    borderWidth: 1,
    borderColor: colors.border,
  },
  filtersBar: { flexGrow: 0, minHeight: 46 },
  filters: { paddingHorizontal: 18, gap: 6, paddingBottom: spacing.sm, alignItems: 'center' },
  list: { padding: spacing.lg, paddingTop: spacing.sm, gap: spacing.md },
  skeleton: { height: 168, borderRadius: radius.card, backgroundColor: colors.surface, opacity: 0.7 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.md, padding: spacing.xl },
  message: { color: colors.textMuted, fontSize: 13.5, textAlign: 'center' },
});
