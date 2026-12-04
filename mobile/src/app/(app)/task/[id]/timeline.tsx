import Ionicons from '@expo/vector-icons/Ionicons';
import { useLocalSearchParams } from 'expo-router';
import { ScrollView, StyleSheet, View } from 'react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';

import { useTaskDetail } from '@/api/hooks';
import type { TaskDetail } from '@/api/types';
import { Avatar } from '@/components/Avatar';
import { Screen } from '@/components/ui/Screen';
import { Text } from '@/components/ui/Text';
import { formatAgo, statusColor, statusLabel } from '@/lib/labels';
import { colors, spacing } from '@/theme';

type Event = { key: string; at: string; icon: keyof typeof Ionicons.glyphMap; color: string; text: string; who?: TaskDetail['task']['chain'][number]['user'] };

/** Builds the history from what the phone already has: the chain, the status and the subtasks. */
function events(d: TaskDetail): Event[] {
  const t = d.task;
  const name = (id: string | null) => t.chain.find((n) => n.user.id === id)?.user.name.split(' ')[0] ?? 'cineva';
  const out: Event[] = [];
  t.chain.forEach((n, i) => {
    const first = n.user.name.split(' ')[0];
    if (n.status === 'creator') {
      out.push({ key: `c${i}`, at: n.at, icon: 'create-outline', color: colors.silk, who: n.user, text: `${first} a creat taskul și cheia lui (v1)` });
      return;
    }
    out.push({
      key: `d${i}`,
      at: n.at,
      icon: 'git-branch-outline',
      color: colors.accent,
      who: n.user,
      text: `${name(n.delegatedById)} a delegat lui ${first}${n.viaGroupName ? ` (grupul ${n.viaGroupName})` : ''} · plic nou de cheie`,
    });
    if (n.status === 'accepted') out.push({ key: `a${i}`, at: n.at, icon: 'checkmark-circle-outline', color: colors.success, who: n.user, text: `${first} a acceptat` });
    if (n.status === 'refused') out.push({ key: `r${i}`, at: n.at, icon: 'close-circle-outline', color: colors.warning, who: n.user, text: `${first} a refuzat` });
    if (n.status === 'withdrawn') out.push({ key: `w${i}`, at: n.at, icon: 'arrow-undo-outline', color: colors.textMuted, who: n.user, text: `Delegarea către ${first} a fost retrasă` });
  });
  if (t.keyVersion > 1)
    out.push({ key: 'rk', at: t.chain[t.chain.length - 1]?.at ?? t.deadline, icon: 'key-outline', color: colors.accent, text: `Cheia a fost rotită la v${t.keyVersion}` });
  if (t.subtasks.total > 0)
    out.push({ key: 'st', at: t.chain[t.chain.length - 1]?.at ?? t.deadline, icon: 'git-network-outline', color: colors.silk, text: `Împărțit în ${t.subtasks.total} subtaskuri · ${t.subtasks.done} gata` });
  return out.sort((a, b) => a.at.localeCompare(b.at));
}

/** Istoricul taskului (§14.5): a vertical timeline, oldest first, current status at the end. */
export default function TimelineScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data } = useTaskDetail(id);
  if (!data) return <Screen noTopInset>{null}</Screen>;
  const list = events(data);

  return (
    <Screen noTopInset>
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.title}>{data.task.title}</Text>
        {list.map((e, i) => (
          <Animated.View key={e.key} entering={FadeInDown.delay(i * 60)} style={styles.row}>
            <View style={styles.rail}>
              <View style={[styles.dot, { borderColor: e.color }]}>
                <Ionicons name={e.icon} size={14} color={e.color} />
              </View>
              <View style={styles.line} />
            </View>
            <View style={styles.body}>
              <Text style={styles.text}>{e.text}</Text>
              <View style={styles.meta}>
                {e.who ? <Avatar user={e.who} size={18} /> : null}
                <Text style={styles.muted}>{formatAgo(e.at)}</Text>
              </View>
            </View>
          </Animated.View>
        ))}
        <Animated.View entering={FadeInDown.delay(list.length * 60)} style={styles.row}>
          <View style={styles.rail}>
            <View style={[styles.dot, styles.now, { borderColor: statusColor[data.task.status] }]} />
          </View>
          <View style={styles.body}>
            <Text style={[styles.text, { color: statusColor[data.task.status], fontWeight: '800' }]}>
              Acum: {statusLabel[data.task.status]}
            </Text>
            <Text style={styles.muted}>
              {data.task.circleSize} au cheia · {data.task.delegationCount}/{data.task.delegationLimit} delegări
            </Text>
          </View>
        </Animated.View>
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { padding: spacing.lg, paddingBottom: 40 },
  title: { color: colors.text, fontSize: 19, fontWeight: '800', marginBottom: spacing.lg },
  row: { flexDirection: 'row', gap: 12 },
  rail: { alignItems: 'center', width: 30 },
  dot: {
    width: 30,
    height: 30,
    borderRadius: 15,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface,
  },
  now: { width: 16, height: 16, borderRadius: 8, marginTop: 7, borderWidth: 3 },
  line: { flex: 1, width: 1.5, backgroundColor: colors.border, marginVertical: 2 },
  body: { flex: 1, paddingBottom: 22, gap: 4, paddingTop: 5 },
  text: { color: colors.text, fontSize: 13.5, lineHeight: 19 },
  meta: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  muted: { color: colors.textMuted, fontSize: 11.5 },
});
