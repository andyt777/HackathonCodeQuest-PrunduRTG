import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, { SlideInDown, SlideOutDown } from 'react-native-reanimated';

import type { Classification, FolderTask, WebNode } from '@/api/types';
import { Avatar } from '@/components/Avatar';
import { classificationLabel } from '@/lib/labels';
import { colors, spacing } from '@/theme';

const LEVEL: Record<Classification, number> = { nesecret: 0, confidential: 1, secret: 2 };

type Props =
  | { mode: 'profile'; node: WebNode; onClose: () => void }
  | {
      mode: 'delegate';
      node: WebNode;
      task: FolderTask;
      busy: boolean;
      onConfirm: () => void;
      onClose: () => void;
    };

/** Bottom card on the Pânza: a colleague's profile, or "delegate this task to them?". */
export function NodeCard(props: Props) {
  const { node, onClose } = props;
  const isAgent = node.user.type === 'agent';
  return (
    <Animated.View entering={SlideInDown.springify().damping(18)} exiting={SlideOutDown} style={styles.card}>
      <View style={styles.head}>
        <Avatar user={node.user} size={44} ringColor={isAgent ? colors.gold : colors.accent} />
        <View style={{ flex: 1 }}>
          <Text style={styles.name}>{node.user.name}</Text>
          <Text style={styles.muted}>
            {isAgent ? 'Agent AI' : roleLabel(node.user.role)} · clearance {classificationLabel[node.user.clearance]}
          </Text>
        </View>
        <Pressable onPress={onClose} hitSlop={10} accessibilityLabel="Închide" style={styles.close}>
          <Ionicons name="close" size={18} color={colors.text} />
        </Pressable>
      </View>

      {props.mode === 'profile' ? (
        <>
          <View style={styles.stats}>
            <Stat value={`${node.activeTasks}`} label="active" />
            <Stat value={`${Math.round(node.approvalRate * 100)}%`} label="aprobate din prima" />
            <Stat value={`${Math.round(node.load * 100)}%`} label="încărcare" />
          </View>
          <View style={styles.chips}>
            {node.skills.map((s) => (
              <View key={s} style={styles.chip}>
                <Text style={styles.chipText}>{s}</Text>
              </View>
            ))}
          </View>
          <View style={styles.fp}>
            <Ionicons name="finger-print" size={16} color={node.verified ? colors.success : colors.textMuted} />
            <Text style={styles.mono}>{node.fingerprint}</Text>
            <Text style={[styles.small, { color: node.verified ? colors.success : colors.textMuted }]}>
              {node.verified ? 'verificat' : 'neverificat'}
            </Text>
          </View>
          <Pressable
            accessibilityRole="button"
            onPress={() => router.push(isAgent ? `/agent/${node.user.id}` : `/user/${node.user.id}`)}
            style={styles.secondary}>
            <Text style={styles.secondaryText}>{isAgent ? 'Legitimația agentului' : 'Profil complet'}</Text>
          </Pressable>
          <Text style={styles.tip}>Trage un task din dosar peste un nod ca să-l delegi direct.</Text>
        </>
      ) : (
        <DelegateBody {...props} />
      )}
    </Animated.View>
  );
}

function DelegateBody({
  node,
  task,
  busy,
  onConfirm,
}: {
  node: WebNode;
  task: FolderTask;
  busy: boolean;
  onConfirm: () => void;
}) {
  const clearanceOk = LEVEL[node.user.clearance] >= LEVEL[task.classification];
  const skill = node.skills.find((s) => s.startsWith(task.category));
  const first = node.user.name.split(' ')[0];
  const checks = [
    {
      ok: clearanceOk,
      text: clearanceOk
        ? `Clearance ${classificationLabel[node.user.clearance]} ≥ ${classificationLabel[task.classification]}`
        : `Clearance insuficient pentru un task ${classificationLabel[task.classification].toLowerCase()}`,
    },
    { ok: !!skill, text: skill ? `Competență ${skill}` : `Fără competența ${task.category}` },
    { ok: true, text: `${node.activeTasks} taskuri active · cercul crește cu 1 (primește cheia)` },
  ];
  return (
    <>
      <Text style={styles.question}>
        Deleagă „{task.title}” lui {first}?
      </Text>
      {checks.map((c) => (
        <View key={c.text} style={styles.check}>
          <Ionicons
            name={c.ok ? 'checkmark-circle' : 'close-circle'}
            size={16}
            color={c.ok ? colors.success : colors.gold}
          />
          <Text style={styles.checkText}>{c.text}</Text>
        </View>
      ))}
      <Pressable
        accessibilityRole="button"
        disabled={busy || !clearanceOk}
        onPress={onConfirm}
        style={[styles.primary, (!clearanceOk || busy) && { opacity: 0.4 }]}>
        <Ionicons name="git-branch-outline" size={16} color={colors.background} />
        <Text style={styles.primaryText}>{busy ? 'Se deleagă…' : `Deleagă lui ${first}`}</Text>
      </Pressable>
      <Text style={styles.tip}>Regulile se verifică pe server; cheia taskului se împachetează pentru {first}.</Text>
    </>
  );
}

const roleLabel = (r: string) => (r === 'manager' ? 'Manager' : r === 'leader' ? 'Lider de grup' : 'Membru');

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <View style={{ flex: 1 }}>
      <Text style={styles.statValue}>{value}</Text>
      <Text style={styles.small}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    position: 'absolute',
    left: 12,
    right: 12,
    bottom: 12,
    padding: spacing.lg,
    gap: spacing.md,
    borderRadius: 22,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.border,
    zIndex: 20,
  },
  head: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  name: { color: colors.text, fontSize: 16, fontWeight: '600' },
  muted: { color: colors.textMuted, fontSize: 12, marginTop: 2 },
  close: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.cardElevated,
  },
  stats: { flexDirection: 'row', gap: 8 },
  statValue: { color: colors.text, fontSize: 17, fontWeight: '600' },
  small: { color: colors.textMuted, fontSize: 11 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999, backgroundColor: colors.cardElevated },
  chipText: { color: colors.text, fontSize: 11.5, fontWeight: '500' },
  fp: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  mono: { color: colors.text, fontFamily: 'monospace', fontSize: 13, letterSpacing: 0.5, flex: 1 },
  secondary: {
    height: 42,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.accent,
  },
  secondaryText: { color: colors.accent, fontWeight: '600' },
  tip: { color: colors.textMuted, fontSize: 11, textAlign: 'center' },
  question: { color: colors.text, fontSize: 15, fontWeight: '600', lineHeight: 20 },
  check: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  checkText: { color: colors.text, fontSize: 12.5, flex: 1 },
  primary: {
    height: 46,
    borderRadius: 14,
    flexDirection: 'row',
    gap: 8,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.accent,
  },
  primaryText: { color: colors.background, fontWeight: '700', fontSize: 14.5 },
});
