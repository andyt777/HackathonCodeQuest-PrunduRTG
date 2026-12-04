import { router } from 'expo-router';
import { FlatList, StyleSheet, Text, View } from 'react-native';

import { useTasks } from '@/api/hooks';
import { Button } from '@/components/Button';
import { TaskCard } from '@/components/TaskCard';
import { colors, radius, spacing, typography } from '@/theme';

/**
 * Tasks tab. First iteration: list of TaskCards from the mock client.
 * Filters, local search and the Kanban toggle come next.
 */
export default function TasksScreen() {
  const { data, isPending, isError, error, refetch, isRefetching } = useTasks('group');

  if (isPending) {
    return (
      <View style={styles.list}>
        {[0, 1, 2].map((i) => (
          <View key={i} style={styles.skeleton} />
        ))}
      </View>
    );
  }

  if (isError) {
    return (
      <View style={styles.center}>
        <Text style={styles.message}>{error.message || 'Nu am putut încărca taskurile.'}</Text>
        <Button label="Reîncearcă" variant="secondary" onPress={() => refetch()} />
      </View>
    );
  }

  return (
    <FlatList
      data={data}
      keyExtractor={(t) => t.id}
      contentContainerStyle={styles.list}
      onRefresh={refetch}
      refreshing={isRefetching}
      renderItem={({ item }) => (
        <TaskCard task={item} onPress={() => router.push(`/task/${item.id}`)} />
      )}
      ListEmptyComponent={
        <View style={styles.center}>
          <Text style={styles.message}>Nu ai taskuri noi. Creează unul.</Text>
          <Button label="Task nou" onPress={() => router.push('/task/new')} />
        </View>
      }
    />
  );
}

const styles = StyleSheet.create({
  list: { padding: spacing.lg, gap: spacing.md },
  skeleton: { height: 168, borderRadius: radius.card, backgroundColor: colors.card, opacity: 0.6 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.lg, padding: spacing.xl },
  message: { color: colors.textMuted, fontSize: typography.body, textAlign: 'center' },
});
