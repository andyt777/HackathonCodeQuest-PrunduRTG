import Ionicons from '@expo/vector-icons/Ionicons';
import * as Haptics from 'expo-haptics';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import Animated, { FadeIn, FadeInDown, LinearTransition } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useTaskAction, useTaskDetail } from '@/api/hooks';
import type { ChainNode, TaskAction, TaskDetail } from '@/api/types';
import { Avatar } from '@/components/Avatar';
import { DelegationChain } from '@/components/DelegationChain';
import { Spider } from '@/components/mascot/Spider';
import { ChainThread } from '@/components/task/ChainThread';
import { ScrambleText } from '@/components/task/ScrambleText';
import { useToast } from '@/components/Toast';
import { Screen } from '@/components/ui/Screen';
import { Surface } from '@/components/ui/Surface';
import { Text } from '@/components/ui/Text';
import { classificationLabel, formatDeadline, priorityLabel, statusColor, statusLabel } from '@/lib/labels';
import { classificationColor, colors, radius, spacing } from '@/theme';

type Performable = Exclude<TaskAction, 'delegate' | 'split'>;

const ACTION_LABEL: Record<TaskAction, string> = {
  accept: 'Acceptă',
  refuse: 'Refuză',
  submit: 'Trimite la revizuire',
  approve: 'Aprobă',
  reject: 'Respinge',
  delegate: 'Deleagă',
  split: 'Împarte',
};

/** Task detail (§14.4): full chain, decrypted content vs what the server stores, circle, subtasks, actions. */
export default function TaskDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data, isPending, isError, error, refetch } = useTaskDetail(id);
  const act = useTaskAction();
  const toast = useToast();
  const insets = useSafeAreaInsets();

  const [serverView, setServerView] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const [refusing, setRefusing] = useState(false);
  const [reason, setReason] = useState('');

  const run = (action: Performable) => {
    if (action === 'refuse' && !refusing) {
      setRefusing(true);
      return;
    }
    act.mutate(
      { id, action, reason },
      {
        onSuccess: (r) => {
          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
          setRefusing(false);
          setReason('');
          toast.show(
            r.parentClosed ? `„${r.parentClosed.title}” s-a închis automat · tot lanțul a fost notificat` : r.message,
            r.parentClosed ? 'sparkles-outline' : 'checkmark',
          );
        },
        onError: (e) => {
          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
          toast.show(e.message, 'alert-circle-outline');
        },
      },
    );
  };

  return (
    <Screen>
      <View style={styles.topBar}>
        <IconButton icon="chevron-back" label="Înapoi" onPress={() => router.back()} />
        <Text style={styles.topTitle}>Task</Text>
        <IconButton icon="time-outline" label="Istoricul taskului" onPress={() => router.push(`/task/${id}/timeline`)} />
      </View>

      {isPending ? (
        <View style={styles.center}>
          <Spider size={80} mood="thinking" />
          <Text style={styles.muted}>Decriptez taskul pe telefon…</Text>
        </View>
      ) : isError ? (
        <View style={styles.center}>
          <Spider size={80} mood="worried" />
          <Text style={styles.muted}>{error.message}</Text>
          <Pressable onPress={() => refetch()} style={styles.retry}>
            <Text style={styles.retryText}>Reîncearcă</Text>
          </Pressable>
        </View>
      ) : (
        <>
          <ScrollView contentContainerStyle={[styles.content, { paddingBottom: 120 + insets.bottom }]}>
            <Header detail={data} serverView={serverView} />

            <ViewToggle serverView={serverView} onChange={setServerView} />
            {serverView && <ServerCard detail={data} />}

            <Section title="Lanțul de delegare" icon="git-branch-outline">
              <ChainThread
                chain={data.task.chain}
                circle={data.circle}
                selectedId={picked}
                onSelect={(n) => setPicked((p) => (p === n.user.id ? null : n.user.id))}
              />
              <Text style={styles.chainFoot}>
                {data.task.delegationCount}/{data.task.delegationLimit} delegări · cerc {data.circle.keyHolders.length} ·
                cheie v{data.circle.keyVersion}
              </Text>
              {picked && (
                <NotePanel
                  node={data.task.chain.find((n) => n.user.id === picked)!}
                  detail={data}
                  serverView={serverView}
                />
              )}
            </Section>

            <Section title="Descriere" icon="document-text-outline">
              <ScrambleText
                text={serverView ? data.sealed.description : data.description || 'Fără descriere.'}
                style={[styles.body, serverView && styles.cipher]}
              />
            </Section>

            <CircleSection detail={data} />

            {data.subtasks.length > 0 && <Subtasks detail={data} />}
          </ScrollView>

          {data.actions.length > 0 && (
            <Animated.View
              entering={FadeInDown}
              layout={LinearTransition}
              style={[styles.actionBar, { paddingBottom: Math.max(insets.bottom, 12) }]}>
              {refusing && (
                <TextInput
                  value={reason}
                  onChangeText={setReason}
                  autoFocus
                  placeholder="Motivul refuzului (obligatoriu)"
                  placeholderTextColor={colors.textMuted}
                  style={styles.reason}
                />
              )}
              <View style={styles.actions}>
                {data.actions.map((a) => (
                  <ActionButton
                    key={a}
                    action={a}
                    busy={act.isPending}
                    onPress={() => {
                      if (a === 'delegate') router.push(`/task/${id}/delegate`);
                      else if (a === 'split') router.push(`/task/${id}/split`);
                      else run(a);
                    }}
                  />
                ))}
              </View>
            </Animated.View>
          )}
        </>
      )}
      {toast.element}
    </Screen>
  );
}

function Header({ detail, serverView }: { detail: TaskDetail; serverView: boolean }) {
  const t = detail.task;
  const deadline = formatDeadline(t.deadline);
  const cls = classificationColor[t.classification];
  return (
    <View style={{ gap: 10 }}>
      <View style={styles.chips}>
        <View style={[styles.tag, { borderColor: statusColor[t.status] }]}>
          <Text style={[styles.tagText, { color: statusColor[t.status] }]}>{statusLabel[t.status]}</Text>
        </View>
        <View style={[styles.tag, { borderColor: cls }]}>
          <Ionicons name="shield-outline" size={11} color={cls} />
          <Text style={[styles.tagText, { color: cls }]}>{classificationLabel[t.classification]}</Text>
        </View>
        {t.isSynthetic && (
          <View style={[styles.tag, { borderColor: colors.border }]}>
            <Text style={[styles.tagText, { color: colors.textFaint }]}>SINTETIC</Text>
          </View>
        )}
      </View>
      <ScrambleText text={serverView ? detail.sealed.title : t.title} style={[styles.title, serverView && styles.cipherTitle]} />
      <View style={styles.meta}>
        <Meta icon="time-outline" text={deadline.text} warn={deadline.overdue && t.status !== 'finalizat'} />
        <Meta icon="flag-outline" text={priorityLabel[t.priority]} />
        <Meta icon="people-outline" text={t.groupName} />
      </View>
    </View>
  );
}

function ViewToggle({ serverView, onChange }: { serverView: boolean; onChange: (v: boolean) => void }) {
  return (
    <View style={styles.toggle}>
      {[
        { v: false, label: 'Tu vezi', icon: 'eye-outline' as const },
        { v: true, label: 'Serverul vede', icon: 'server-outline' as const },
      ].map((o) => (
        <Pressable
          key={o.label}
          accessibilityRole="button"
          accessibilityState={{ selected: serverView === o.v }}
          onPress={() => {
            Haptics.selectionAsync();
            onChange(o.v);
          }}
          style={[styles.toggleBtn, serverView === o.v && styles.toggleOn]}>
          <Ionicons name={o.icon} size={14} color={serverView === o.v ? colors.onAction : colors.textMuted} />
          <Text style={[styles.toggleText, serverView === o.v && { color: colors.onAction }]}>{o.label}</Text>
        </Pressable>
      ))}
    </View>
  );
}

function ServerCard({ detail }: { detail: TaskDetail }) {
  const s = detail.sealed;
  return (
    <Animated.View entering={FadeIn}>
      <Surface style={styles.server}>
        <View style={styles.serverHead}>
          <Ionicons name="lock-closed" size={14} color={colors.accent} />
          <Text style={styles.serverTitle}>Stocat pe server · fără cheie</Text>
        </View>
        <Row k="Algoritm" v={s.algorithm} />
        <Row k="Versiune cheie" v={`v${s.keyVersion}`} />
        <Row k="Nonce" v={s.nonce} mono />
        <Text style={styles.serverNote}>
          În clar rămân doar metadatele de care serverul are nevoie: status, termen, clasificare și cine e în lanț.
        </Text>
        {s.simulated && <Text style={styles.simulated}>Simulare vizuală · criptarea reală pe telefon vine în E2</Text>}
      </Surface>
    </Animated.View>
  );
}

function NotePanel({ node, detail, serverView }: { node: ChainNode; detail: TaskDetail; serverView: boolean }) {
  const by = detail.task.chain.find((n) => n.user.id === node.delegatedById)?.user;
  const note = detail.handoffNotes[node.user.id];
  return (
    <Animated.View entering={FadeInDown.springify().damping(18)} style={styles.note}>
      <Text style={styles.noteHead}>
        {node.delegatedById ? `Notă de predare de la ${by?.name.split(' ')[0] ?? '…'}` : 'A creat taskul'}
      </Text>
      {node.delegatedById ? (
        <ScrambleText
          text={note ? (serverView ? detail.sealed.description.slice(0, note.length) : `„${note}”`) : 'Fără notă de predare.'}
          style={[styles.noteText, serverView && styles.cipher]}
        />
      ) : null}
    </Animated.View>
  );
}

function CircleSection({ detail }: { detail: TaskDetail }) {
  const people = new Map(detail.task.chain.map((n) => [n.user.id, n.user]));
  const holders = detail.circle.keyHolders.map((id) => people.get(id)).filter((u) => u !== undefined);
  const former = detail.circle.formerHolders.map((id) => people.get(id)).filter((u) => u !== undefined);
  return (
    <Section title="Cercul celor care știu" icon="key-outline">
      <View style={styles.circleRow}>
        <View style={styles.stack}>
          {holders.map((u, i) => (
            <View key={u.id} style={{ marginLeft: i ? -10 : 0 }}>
              <Avatar user={u} size={36} ringColor={colors.accent} />
            </View>
          ))}
        </View>
        <Text style={styles.circleText}>
          {holders.length} {holders.length === 1 ? 'are' : 'au'} cheia
        </Text>
      </View>
      {former.length > 0 && (
        <Text style={styles.former}>
          Cerc închis la finalizare: {former.map((u) => u.name.split(' ')[0]).join(', ')}{' '}
          {former.length === 1 ? 'a pierdut' : 'au pierdut'} accesul (cheie v{detail.circle.keyVersion}).
        </Text>
      )}
      <Pressable
        accessibilityRole="button"
        onPress={() => router.navigate({ pathname: '/panza', params: { task: detail.task.id } })}
        style={styles.panzaBtn}>
        <Ionicons name="git-network-outline" size={15} color={colors.text} />
        <Text style={styles.panzaText}>Vezi pe Pânză</Text>
      </Pressable>
    </Section>
  );
}

function Subtasks({ detail }: { detail: TaskDetail }) {
  const { total, done } = detail.task.subtasks;
  return (
    <Section title={`Subtaskuri · ${done}/${total} finalizate`} icon="list-outline">
      <View style={styles.track}>
        <View style={[styles.fill, { width: `${total ? (done / total) * 100 : 0}%` }]} />
      </View>
      <Text style={styles.small}>Când toate sunt finalizate, taskul se închide automat și tot lanțul e notificat.</Text>
      {detail.subtasks.map((s) => (
        <Pressable
          key={s.id}
          accessibilityRole="button"
          onPress={() => router.push(`/task/${s.id}`)}
          style={({ pressed }) => [styles.sub, pressed && { backgroundColor: colors.surfaceHigh }]}>
          <View style={[styles.dot, { backgroundColor: statusColor[s.status] }]} />
          <View style={{ flex: 1, gap: 6 }}>
            <Text style={styles.subTitle} numberOfLines={1}>
              {s.title}
            </Text>
            <DelegationChain chain={s.chain} />
          </View>
          <Text style={[styles.small, { color: statusColor[s.status] }]}>{statusLabel[s.status]}</Text>
        </Pressable>
      ))}
    </Section>
  );
}

function Section({ title, icon, children }: { title: string; icon: keyof typeof Ionicons.glyphMap; children: React.ReactNode }) {
  return (
    <Surface style={styles.section}>
      <View style={styles.sectionHead}>
        <Ionicons name={icon} size={15} color={colors.textMuted} />
        <Text style={styles.sectionTitle}>{title}</Text>
      </View>
      {children}
    </Surface>
  );
}

function ActionButton({ action, busy, onPress }: { action: TaskAction; busy: boolean; onPress: () => void }) {
  const primary = action === 'accept' || action === 'submit';
  const gold = action === 'approve';
  return (
    <Pressable
      accessibilityRole="button"
      disabled={busy}
      onPress={onPress}
      style={({ pressed }) => [
        styles.action,
        primary && styles.actionPrimary,
        gold && styles.actionGold,
        (pressed || busy) && { opacity: 0.8 },
      ]}>
      <Text style={[styles.actionText, (primary || gold) && { color: gold ? colors.ink : colors.onAction }]}>
        {ACTION_LABEL[action]}
      </Text>
    </Pressable>
  );
}

function IconButton({ icon, label, onPress }: { icon: keyof typeof Ionicons.glyphMap; label: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={styles.iconBtn}>
      <Ionicons name={icon} size={19} color={colors.text} />
    </Pressable>
  );
}

function Meta({ icon, text, warn }: { icon: keyof typeof Ionicons.glyphMap; text: string; warn?: boolean }) {
  const color = warn ? colors.warning : colors.textMuted;
  return (
    <View style={styles.metaItem}>
      <Ionicons name={icon} size={13} color={color} />
      <Text style={[styles.metaText, { color }]}>{text}</Text>
    </View>
  );
}

function Row({ k, v, mono }: { k: string; v: string; mono?: boolean }) {
  return (
    <View style={styles.row}>
      <Text style={styles.small}>{k}</Text>
      <Text style={[styles.rowValue, mono && styles.mono]} numberOfLines={1}>
        {v}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
  },
  topTitle: { color: colors.textMuted, fontSize: 13, fontWeight: '600' },
  iconBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surfaceRaised,
    borderWidth: 1,
    borderColor: colors.border,
  },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.md, padding: spacing.xl },
  muted: { color: colors.textMuted, fontSize: 13.5, textAlign: 'center' },
  retry: { paddingHorizontal: 16, paddingVertical: 10, borderRadius: radius.pill, backgroundColor: colors.action },
  retryText: { color: colors.onAction, fontWeight: '700' },
  content: { padding: spacing.screen, paddingTop: spacing.md, gap: spacing.md },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  tag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: radius.pill,
    borderWidth: 1,
  },
  tagText: { fontSize: 11, fontWeight: '700' },
  title: { color: colors.text, fontSize: 26, fontWeight: '800', letterSpacing: -0.6, lineHeight: 31 },
  cipherTitle: { fontFamily: 'monospace', fontSize: 17, lineHeight: 23, color: colors.accent, letterSpacing: 0 },
  meta: { flexDirection: 'row', flexWrap: 'wrap', gap: 14 },
  metaItem: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  metaText: { fontSize: 12.5 },
  toggle: {
    flexDirection: 'row',
    padding: 3,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  toggleBtn: {
    flex: 1,
    height: 36,
    borderRadius: radius.sm,
    flexDirection: 'row',
    gap: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  toggleOn: { backgroundColor: colors.action },
  toggleText: { color: colors.textMuted, fontSize: 12.5, fontWeight: '700' },
  server: { padding: spacing.lg, gap: 8, borderColor: 'rgba(62,230,201,0.3)' },
  serverHead: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 2 },
  serverTitle: { color: colors.accent, fontSize: 13, fontWeight: '700' },
  serverNote: { color: colors.textMuted, fontSize: 12, lineHeight: 17, marginTop: 4 },
  simulated: { color: colors.textFaint, fontSize: 10.5 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  rowValue: { flex: 1, textAlign: 'right', color: colors.text, fontSize: 12.5, fontWeight: '600' },
  mono: { fontFamily: 'monospace', fontSize: 12 },
  section: { padding: spacing.lg, gap: spacing.md },
  sectionHead: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  sectionTitle: { color: colors.text, fontSize: 14, fontWeight: '700' },
  chainFoot: { color: colors.textMuted, fontSize: 12, textAlign: 'center' },
  note: {
    padding: 12,
    gap: 4,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceRaised,
    borderLeftWidth: 2,
    borderLeftColor: colors.accent,
  },
  noteHead: { color: colors.textMuted, fontSize: 11.5, fontWeight: '600' },
  noteText: { color: colors.text, fontSize: 13.5, lineHeight: 19 },
  body: { color: colors.silk, fontSize: 14, lineHeight: 21 },
  cipher: { fontFamily: 'monospace', fontSize: 12, color: colors.accent, lineHeight: 18 },
  circleRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  stack: { flexDirection: 'row' },
  circleText: { color: colors.text, fontSize: 13.5, fontWeight: '600' },
  former: { color: colors.textMuted, fontSize: 12, lineHeight: 17 },
  panzaBtn: {
    flexDirection: 'row',
    gap: 6,
    alignItems: 'center',
    justifyContent: 'center',
    height: 40,
    borderRadius: radius.button,
    borderWidth: 1,
    borderColor: colors.borderStrong,
  },
  panzaText: { color: colors.text, fontWeight: '600', fontSize: 13 },
  track: { height: 5, borderRadius: 3, backgroundColor: colors.surfaceHigh, overflow: 'hidden' },
  fill: { height: '100%', backgroundColor: colors.success },
  small: { color: colors.textMuted, fontSize: 11.5 },
  sub: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 10,
    marginHorizontal: -6,
    borderRadius: radius.md,
  },
  dot: { width: 8, height: 8, borderRadius: 4 },
  subTitle: { color: colors.text, fontSize: 13.5, fontWeight: '600' },
  actionBar: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: spacing.lg,
    paddingTop: 12,
    gap: 10,
    backgroundColor: colors.surface,
    borderTopWidth: 1,
    borderColor: colors.border,
  },
  reason: {
    height: 44,
    borderRadius: radius.md,
    paddingHorizontal: 14,
    color: colors.text,
    fontFamily: 'Manrope_500Medium',
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.warning,
  },
  actions: { flexDirection: 'row', gap: 8 },
  action: {
    flex: 1,
    height: 46,
    borderRadius: radius.button,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surfaceRaised,
    borderWidth: 1,
    borderColor: colors.borderStrong,
  },
  actionPrimary: { backgroundColor: colors.action, borderColor: colors.action },
  actionGold: { backgroundColor: colors.gold, borderColor: colors.gold },
  actionText: { color: colors.text, fontSize: 13.5, fontWeight: '700' },
});
