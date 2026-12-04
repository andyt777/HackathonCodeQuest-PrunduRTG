import Ionicons from '@expo/vector-icons/Ionicons';
import { Pressable, StyleSheet, View } from 'react-native';

import { Text } from '@/components/ui/Text';
import type { TaskSummary } from '@/api/types';
import {
  classificationLabel,
  formatDeadline,
  priorityLabel,
  statusColor,
  statusLabel,
} from '@/lib/labels';
import { colors, radius, spacing, typography } from '@/theme';

import { DelegationChain } from './DelegationChain';
import { LockBadge } from './LockBadge';

type Props = {
  task: TaskSummary;
  onPress?: () => void;
};

/** Task card (§14.4): delegation chain ABOVE the card content, then title, deadline, meta. */
export function TaskCard({ task, onPress }: Props) {
  const deadline = formatDeadline(task.deadline);
  const overdue = deadline.overdue && task.status !== 'finalizat';
  const limitReached = task.delegationCount >= task.delegationLimit;
  const { total, done } = task.subtasks;

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      style={({ pressed }) => [styles.card, pressed && styles.pressed]}>
      <View style={styles.chainRow}>
        <DelegationChain chain={task.chain} />
        <View style={[styles.status, { borderColor: statusColor[task.status] }]}>
          <Text style={[styles.statusText, { color: statusColor[task.status] }]}>
            {statusLabel[task.status]}
          </Text>
        </View>
      </View>

      <Text style={styles.title} numberOfLines={2}>
        {task.title}
      </Text>

      <View style={styles.metaRow}>
        <Meta icon="time-outline" text={deadline.text} color={overdue ? colors.warning : colors.textMuted} />
        <Meta icon="flag-outline" text={priorityLabel[task.priority]} />
        <Meta icon="shield-outline" text={classificationLabel[task.classification]} />
      </View>

      {total > 0 && (
        <View style={styles.progressRow}>
          <View style={styles.progressTrack}>
            <View style={[styles.progressFill, { width: `${(done / total) * 100}%` }]} />
          </View>
          <Text style={styles.progressText}>
            {done}/{total} subtaskuri
          </Text>
        </View>
      )}

      <View style={styles.footer}>
        <LockBadge circleSize={task.circleSize} />
        <Text style={[styles.delegations, limitReached && { color: colors.warning }]}>
          {task.delegationCount}/{task.delegationLimit} delegări
        </Text>
        {task.isSynthetic && <Text style={styles.synthetic}>SINTETIC</Text>}
      </View>
    </Pressable>
  );
}

function Meta({
  icon,
  text,
  color = colors.textMuted,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  text: string;
  color?: string;
}) {
  return (
    <View style={styles.meta}>
      <Ionicons name={icon} size={13} color={color} />
      <Text style={[styles.metaText, { color }]}>{text}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.card,
    padding: spacing.lg,
    gap: spacing.md,
    borderWidth: 1,
    borderColor: colors.border,
    borderTopColor: colors.edge,
  },
  pressed: { opacity: 0.85 },
  chainRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    paddingBottom: spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  status: { borderWidth: 1, borderRadius: 999, paddingHorizontal: spacing.sm, paddingVertical: 2 },
  statusText: { fontSize: typography.label, fontWeight: '700' },
  title: { color: colors.text, fontSize: 17, fontWeight: '700', lineHeight: 22, letterSpacing: -0.3 },
  metaRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md },
  meta: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  metaText: { fontSize: typography.bodySmall },
  progressRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  progressTrack: { flex: 1, height: 4, borderRadius: 2, backgroundColor: colors.surfaceHigh, overflow: 'hidden' },
  progressFill: { height: '100%', backgroundColor: colors.success },
  progressText: { color: colors.textMuted, fontSize: typography.label },
  footer: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  delegations: { color: colors.textMuted, fontSize: typography.label, fontWeight: '600' },
  synthetic: {
    marginLeft: 'auto',
    color: colors.textMuted,
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 1,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 4,
    paddingHorizontal: 4,
  },
});
