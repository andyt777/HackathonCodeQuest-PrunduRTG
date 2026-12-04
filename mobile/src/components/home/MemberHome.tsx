import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import Animated, { FadeInDown, FadeOut, LinearTransition } from 'react-native-reanimated';

import { useMe, useNotifications, useTaskAction, useTasks } from '@/api/hooks';
import type { TaskSummary } from '@/api/types';
import { Avatar } from '@/components/Avatar';
import { Spider } from '@/components/mascot/Spider';
import { NotificationBell } from '@/components/notifications/NotificationBell';
import { TaskCard } from '@/components/TaskCard';
import { useToast } from '@/components/Toast';
import { Screen } from '@/components/ui/Screen';
import { ScreenHeader } from '@/components/ui/ScreenHeader';
import { Surface } from '@/components/ui/Surface';
import { Text } from '@/components/ui/Text';
import { formatAgo } from '@/lib/labels';
import { colors, radius, spacing } from '@/theme';

import { SwipeTaskCard } from './SwipeTaskCard';

const today = () => {
  const s = new Date().toLocaleDateString('ro-RO', { weekday: 'long', day: 'numeric', month: 'long' });
  return s.charAt(0).toUpperCase() + s.slice(1);
};

/**
 * Acasă for a member (§14.3): "Primite" (swipe to accept / refuse with a reason), "În lucru"
 * with deadlines, "Aștept aprobare", and the latest notifications.
 */
export function MemberHome() {
  const me = useMe().data;
  const { data: tasks } = useTasks('mine');
  const notifications = (useNotifications().data ?? []).slice(0, 3);
  const act = useTaskAction();
  const toast = useToast();
  const [refusing, setRefusing] = useState<TaskSummary | null>(null);
  const [reason, setReason] = useState('');

  const mine = (t: TaskSummary) => (me ? [...t.chain].reverse().find((n) => n.user.id === me.id) : undefined);
  const delegatedOn = (t: TaskSummary) => !!me && t.chain.some((n) => n.delegatedById === me.id && n.status !== 'refused');
  const list = tasks ?? [];
  const received = list.filter((t) => mine(t)?.status === 'pending');
  const working = list.filter(
    (t) => mine(t)?.status === 'accepted' && !delegatedOn(t) && ['nou', 'acceptat', 'in_lucru'].includes(t.status),
  );
  const waiting = list.filter((t) => mine(t)?.status === 'accepted' && !delegatedOn(t) && t.status === 'in_revizuire');

  const run = (task: TaskSummary, action: 'accept' | 'refuse', why?: string) =>
    act.mutate(
      { id: task.id, action, reason: why },
      {
        onSuccess: (r) => {
          toast.show(r.message, action === 'accept' ? 'checkmark' : 'arrow-undo');
          setRefusing(null);
          setReason('');
        },
        onError: (e) => toast.show(e.message, 'alert-circle-outline'),
      },
    );

  return (
    <Screen>
      <ScrollView contentContainerStyle={styles.content}>
        <ScreenHeader
          eyebrow={today()}
          title={`Bună, ${me?.name.split(' ')[0] ?? ''}`}
          right={
            <View style={styles.headerRight}>
              <NotificationBell />
              <Pressable accessibilityRole="button" accessibilityLabel="Setări" onPress={() => router.push('/settings')}>
                {me ? <Avatar user={me} size={42} /> : null}
              </Pressable>
            </View>
          }
        />

        <Section title="Primite" count={received.length} hint={received.length ? 'glisează → acceptă · ← refuză' : undefined}>
          {received.length === 0 && <Empty text="Nimic nou primit. Pânza e liniștită." />}
          {received.map((t) => (
            <Animated.View key={t.id} layout={LinearTransition} exiting={FadeOut} entering={FadeInDown}>
              <SwipeTaskCard task={t} onAccept={() => run(t, 'accept')} onRefuse={() => setRefusing(t)} />
              {refusing?.id === t.id && (
                <Animated.View entering={FadeInDown} style={styles.reasonBox}>
                  <TextInput
                    value={reason}
                    onChangeText={setReason}
                    autoFocus
                    placeholder="Motivul refuzului (obligatoriu)"
                    placeholderTextColor={colors.textMuted}
                    style={styles.reason}
                  />
                  <View style={styles.reasonRow}>
                    <Pressable onPress={() => setRefusing(null)} style={styles.btn}>
                      <Text style={styles.btnText}>Renunță</Text>
                    </Pressable>
                    <Pressable
                      disabled={!reason.trim() || act.isPending}
                      onPress={() => run(t, 'refuse', reason)}
                      style={[styles.btn, styles.btnWarn, !reason.trim() && { opacity: 0.4 }]}>
                      <Text style={[styles.btnText, { color: colors.ink }]}>Refuză</Text>
                    </Pressable>
                  </View>
                </Animated.View>
              )}
            </Animated.View>
          ))}
        </Section>

        <Section title="În lucru" count={working.length}>
          {working.length === 0 && <Empty text="Niciun task în lucru." />}
          {working.map((t) => (
            <Animated.View key={t.id} layout={LinearTransition} entering={FadeInDown}>
              <TaskCard task={t} onPress={() => router.push(`/task/${t.id}`)} />
            </Animated.View>
          ))}
        </Section>

        <Section title="Aștept aprobare" count={waiting.length}>
          {waiting.length === 0 && <Empty text="Nimic în revizuire." />}
          {waiting.map((t) => (
            <TaskCard key={t.id} task={t} onPress={() => router.push(`/task/${t.id}`)} />
          ))}
        </Section>

        {notifications.length > 0 && (
          <Section title="Notificări recente" count={notifications.length}>
            {notifications.map((n) => (
              <Pressable key={n.id} onPress={() => (n.taskId ? router.push(`/task/${n.taskId}`) : router.push('/notifications'))}>
                <Surface style={styles.notif}>
                  {!n.readAt && <View style={styles.dot} />}
                  <Text style={styles.notifText} numberOfLines={2}>
                    {n.body}
                  </Text>
                  <Text style={styles.small}>{formatAgo(n.createdAt)}</Text>
                </Surface>
              </Pressable>
            ))}
          </Section>
        )}
      </ScrollView>
      {toast.element}
    </Screen>
  );
}

function Section({ title, count, hint, children }: { title: string; count: number; hint?: string; children: React.ReactNode }) {
  return (
    <View style={styles.section}>
      <View style={styles.sectionHead}>
        <Text style={styles.sectionTitle}>{title}</Text>
        <View style={styles.count}>
          <Text style={styles.countText}>{count}</Text>
        </View>
        {!!hint && (
          <Text style={styles.hint}>
            <Ionicons name="swap-horizontal" size={11} /> {hint}
          </Text>
        )}
      </View>
      <View style={{ gap: 10 }}>{children}</View>
    </View>
  );
}

function Empty({ text }: { text: string }) {
  return (
    <View style={styles.empty}>
      <Spider size={44} mood="idle" />
      <Text style={styles.small}>{text}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  content: { paddingBottom: 40, gap: spacing.lg },
  headerRight: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  section: { paddingHorizontal: spacing.lg, gap: 10 },
  sectionHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  sectionTitle: { color: colors.text, fontSize: 16, fontWeight: '800' },
  count: { minWidth: 22, height: 22, borderRadius: 11, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surfaceHigh },
  countText: { color: colors.text, fontSize: 11.5, fontWeight: '800' },
  hint: { marginLeft: 'auto', color: colors.textMuted, fontSize: 11 },
  empty: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 4 },
  small: { color: colors.textMuted, fontSize: 11.5 },
  reasonBox: { gap: 8, marginTop: 8 },
  reason: {
    height: 44,
    borderRadius: radius.md,
    paddingHorizontal: 12,
    color: colors.text,
    fontFamily: 'Manrope_500Medium',
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.warning,
  },
  reasonRow: { flexDirection: 'row', gap: 8 },
  btn: {
    flex: 1,
    height: 42,
    borderRadius: radius.button,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surfaceRaised,
    borderWidth: 1,
    borderColor: colors.borderStrong,
  },
  btnWarn: { backgroundColor: colors.warning, borderColor: colors.warning },
  btnText: { color: colors.text, fontWeight: '700' },
  notif: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12 },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.action },
  notifText: { flex: 1, color: colors.text, fontSize: 13 },
});
