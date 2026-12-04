import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { Pressable, SectionList, StyleSheet, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';

import { useMarkRead, useNotifications, useTasks } from '@/api/hooks';
import type { AppNotification } from '@/api/types';
import { Avatar } from '@/components/Avatar';
import { Spider } from '@/components/mascot/Spider';
import { NOTIFICATION_META } from '@/components/notifications/meta';
import { Screen } from '@/components/ui/Screen';
import { Surface } from '@/components/ui/Surface';
import { Text } from '@/components/ui/Text';
import { formatAgo } from '@/lib/labels';
import { colors, radius, spacing } from '@/theme';

const DAY = 24 * 3_600_000;

/** Notification centre (§8): history, unread highlighted, verified seal, read receipts for delegators. */
export default function NotificationsScreen() {
  const { data, isPending } = useNotifications();
  const markRead = useMarkRead();
  const titles = new Map((useTasks('group').data ?? []).map((t) => [t.id, t.title]));
  const list = data ?? [];
  const unread = list.filter((n) => !n.readAt).length;

  // Group by recency; "now" is the newest notification's time, so render stays pure.
  const newest = list[0] ? new Date(list[0].createdAt).getTime() : 0;
  const sections = [
    { title: 'Ultimele 24 de ore', data: list.filter((n) => newest - new Date(n.createdAt).getTime() < DAY) },
    { title: 'Mai devreme', data: list.filter((n) => newest - new Date(n.createdAt).getTime() >= DAY) },
  ].filter((s) => s.data.length);

  return (
    <Screen noTopInset>
      <View style={styles.bar}>
        <Text style={styles.count}>{unread ? `${unread} necitite` : 'Totul citit'}</Text>
        {unread > 0 && (
          <Pressable accessibilityRole="button" onPress={() => markRead.mutate('all')} style={styles.markAll}>
            <Ionicons name="checkmark-done" size={15} color={colors.text} />
            <Text style={styles.markAllText}>Marchează toate citite</Text>
          </Pressable>
        )}
      </View>
      <SectionList
        sections={sections}
        keyExtractor={(n) => n.id}
        contentContainerStyle={styles.list}
        stickySectionHeadersEnabled={false}
        renderSectionHeader={({ section }) => <Text style={styles.section}>{section.title}</Text>}
        renderItem={({ item }) => (
          <Row
            n={item}
            title={item.taskId ? titles.get(item.taskId) : undefined}
            onPress={() => {
              if (!item.readAt) markRead.mutate(item.id);
              if (item.taskId) router.push(`/task/${item.taskId}`);
            }}
          />
        )}
        ListEmptyComponent={
          isPending ? undefined : (
            <View style={styles.empty}>
              <Spider size={96} mood="happy" />
              <Text style={styles.emptyText}>Nicio notificare. Pânza e liniștită.</Text>
            </View>
          )
        }
      />
    </Screen>
  );
}

function Row({ n, title, onPress }: { n: AppNotification; title?: string; onPress: () => void }) {
  const meta = NOTIFICATION_META[n.type];
  const unread = !n.readAt;
  return (
    <Animated.View entering={FadeIn}>
      <Pressable accessibilityRole="button" onPress={onPress}>
        <Surface style={[styles.row, unread && styles.rowUnread]} level={unread ? 'raised' : 'base'}>
          <View style={[styles.icon, { borderColor: meta.color }]}>
            <Ionicons name={meta.icon} size={16} color={meta.color} />
          </View>
          <View style={{ flex: 1, gap: 3 }}>
            <View style={styles.head}>
              <Text style={[styles.label, { color: meta.color }]}>{meta.label}</Text>
              <Text style={styles.ago}>{formatAgo(n.createdAt)}</Text>
            </View>
            <Text style={[styles.body, unread && { fontWeight: '700' }]}>{n.body}</Text>
            {!!title && (
              <Text style={styles.title} numberOfLines={1}>
                „{title}” · decriptat local
              </Text>
            )}
            {n.sealVerified && (
              <View style={styles.seal}>
                <Ionicons name="shield-checkmark" size={12} color={colors.accent} />
                <Text style={styles.sealText}>Sigiliu verificat · semnătură Ed25519 validată de server</Text>
              </View>
            )}
            {!!n.receipts?.length && (
              <View style={styles.receipts}>
                <Text style={styles.small}>Văzut de</Text>
                {n.receipts.map((r) => (
                  <View key={r.user.id} style={[styles.receipt, !r.readAt && { opacity: 0.4 }]}>
                    <Avatar user={r.user} size={20} />
                    <Ionicons
                      name={r.readAt ? 'checkmark-done' : 'ellipsis-horizontal'}
                      size={12}
                      color={r.readAt ? colors.accent : colors.textMuted}
                    />
                  </View>
                ))}
              </View>
            )}
          </View>
          {unread && <View style={styles.dot} />}
        </Surface>
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.screen,
    paddingTop: spacing.sm,
  },
  count: { color: colors.textMuted, fontSize: 12.5, fontWeight: '600' },
  markAll: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: radius.pill,
    backgroundColor: colors.surfaceRaised,
    borderWidth: 1,
    borderColor: colors.border,
  },
  markAllText: { color: colors.text, fontSize: 12, fontWeight: '600' },
  list: { padding: spacing.lg, gap: 10 },
  section: { color: colors.textMuted, fontSize: 11.5, fontWeight: '700', marginTop: 6, marginBottom: 2 },
  row: { flexDirection: 'row', gap: 12, padding: 14 },
  rowUnread: { borderLeftWidth: 2, borderLeftColor: colors.action },
  icon: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center', borderWidth: 1.5 },
  head: { flexDirection: 'row', justifyContent: 'space-between' },
  label: { fontSize: 11, fontWeight: '700', letterSpacing: 0.3 },
  ago: { color: colors.textFaint, fontSize: 11 },
  body: { color: colors.text, fontSize: 13.5, lineHeight: 19 },
  title: { color: colors.textMuted, fontSize: 12 },
  seal: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 2 },
  sealText: { color: colors.accent, fontSize: 11, fontWeight: '600' },
  receipts: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 4 },
  receipt: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  small: { color: colors.textMuted, fontSize: 11 },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.action, marginTop: 4 },
  empty: { alignItems: 'center', gap: 10, paddingTop: 60 },
  emptyText: { color: colors.textMuted, fontSize: 13.5 },
});
