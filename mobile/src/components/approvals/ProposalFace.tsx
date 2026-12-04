import Ionicons from '@expo/vector-icons/Ionicons';
import { LinearGradient } from 'expo-linear-gradient';
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { Text } from '@/components/ui/Text';
import type { DispatchCandidate, DispatchProposal } from '@/api/types';
import { Avatar } from '@/components/Avatar';
import { Spider } from '@/components/mascot/Spider';
import { classificationLabel, formatDeadline, priorityLabel } from '@/lib/labels';
import { colors, spacing, typography } from '@/theme';

export const CARD_W = 280;
export const CARD_H = 384;
export const CARD_RADIUS = 24;

const pct = (v: number) => `${Math.round(v * 100)}%`;
const firstName = (c: DispatchCandidate) => c.user.name.split(' ')[0];
const PRIORITY_DOT: Record<string, string> = {
  scazuta: colors.textMuted,
  normala: colors.success,
  ridicata: colors.warning,
  urgenta: colors.warning,
};

/** Shared card body: dark graphite face with a soft diagonal streak, like the prototype's foil card. */
function Shell({ children }: { children: ReactNode }) {
  return (
    <View style={styles.face}>
      <LinearGradient
        colors={[colors.cardElevated, colors.card, colors.surface]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={StyleSheet.absoluteFill}
      />
      <LinearGradient
        colors={['transparent', 'rgba(255,255,255,0.10)', 'transparent']}
        locations={[0.35, 0.5, 0.62]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 0.8 }}
        style={StyleSheet.absoluteFill}
      />
      <View style={styles.content}>{children}</View>
    </View>
  );
}

/** Front: who the Dispatcher recommends, for which task. */
export function ProposalFront({ proposal }: { proposal: DispatchProposal }) {
  const { task, best } = proposal;
  const deadline = formatDeadline(task.deadline);
  const isAgent = best.user.type === 'agent';
  return (
    <Shell>
      <View style={styles.row}>
        <View style={styles.badge}>
          <Spider size={20} />
          <Text style={styles.badgeText}>Dispecerul recomandă</Text>
        </View>
        <View style={styles.row}>
          <View style={[styles.dot, { backgroundColor: PRIORITY_DOT[task.priority] }]} />
          <Text style={styles.muted}>{priorityLabel[task.priority]}</Text>
        </View>
      </View>

      <View style={styles.who}>
        <Avatar user={best.user} size={46} />
        <View style={{ flex: 1 }}>
          <Text style={styles.name}>{best.user.name}</Text>
          <Text style={styles.muted}>{isAgent ? 'Agent AI' : 'Om'} · {best.skills.slice(0, 2).join(', ')}</Text>
        </View>
      </View>
      <KeyChip candidate={best} />

      <View style={{ flex: 1 }} />

      <Text style={styles.muted}>
        Potrivire <Text style={styles.score}>{pct(best.score)}</Text>
      </Text>
      <Text style={styles.title} numberOfLines={3}>
        {task.title}
      </Text>
      <Text style={[styles.muted, deadline.overdue && { color: colors.warning }]}>
        {task.category} · ~{task.estimateHours}h · termen {deadline.text}
      </Text>

      <View style={[styles.row, { marginTop: spacing.md, alignItems: 'flex-end' }]}>
        <View>
          <Text style={styles.small}>ID task · delegări</Text>
          <Text style={styles.mono}>
            {task.id.slice(0, 8).toUpperCase()} · {task.delegationCount}/{task.delegationLimit}
          </Text>
        </View>
        <View style={styles.lock}>
          <Ionicons name="lock-closed" size={17} color={colors.accent} />
          <Text style={styles.lockText}>{classificationLabel[task.classification].slice(0, 4).toUpperCase()}</Text>
        </View>
      </View>
    </Shell>
  );
}

function KeyChip({ candidate }: { candidate: DispatchCandidate }) {
  const has = candidate.alreadyHasKey;
  return (
    <View style={[styles.keyChip, { backgroundColor: has ? colors.accentSoft : colors.surfaceHigh }]}>
      <Ionicons name="key-outline" size={12} color={has ? colors.accent : colors.textMuted} />
      <Text style={[styles.keyText, { color: has ? colors.accent : colors.textMuted }]}>
        {has ? 'are deja cheia · cerc +0' : 'nu are cheia · cerc +1'}
      </Text>
    </View>
  );
}

/** Back: the deterministic score, broken down term by term, and who else was considered. */
export function ProposalBack({ proposal }: { proposal: DispatchProposal }) {
  const { best, weights, alternatives, ineligible } = proposal;
  const terms = [
    { label: 'Competențe', w: weights.skills, v: best.skillMatch, note: best.skills[0] ?? '–' },
    { label: 'Disponibilitate', w: weights.load, v: 1 - best.load, note: `${best.activeTasks} active` },
    { label: 'Rată aprobare', w: weights.approval, v: best.approvalRate, note: pct(best.approvalRate) },
    { label: 'Are cheia', w: weights.hasKey, v: best.alreadyHasKey ? 1 : 0, note: best.alreadyHasKey ? 'da' : 'nu' },
  ];
  return (
    <Shell>
      <View style={styles.row}>
        <View style={styles.badge}>
          <Ionicons name="bulb-outline" size={15} color={colors.accent} />
          <Text style={styles.badgeText}>De ce {firstName(best)}?</Text>
        </View>
        <Text style={styles.score}>{pct(best.score)}</Text>
      </View>
      <View style={styles.bar}>
        <LinearGradient
          colors={[colors.accent, colors.gold]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 0 }}
          style={{ width: pct(best.score) as `${number}%`, height: '100%' }}
        />
      </View>

      {terms.map((t) => (
        <View key={t.label} style={styles.term}>
          <Ionicons name="checkmark-circle" size={14} color={t.v > 0 ? colors.success : colors.textMuted} />
          <Text style={styles.termLabel}>{t.label}</Text>
          <Text style={[styles.small, { flex: 1 }]} numberOfLines={1}>
            {t.note}
          </Text>
          <Text style={styles.termValue}>
            {t.w.toFixed(2)}×{pct(t.v)}
          </Text>
        </View>
      ))}

      <Text style={[styles.small, { marginTop: spacing.md, marginBottom: 2 }]}>Alternative analizate</Text>
      {alternatives.map((a) => (
        <View key={a.user.id} style={styles.alt}>
          <Avatar user={a.user} size={22} />
          <Text style={styles.altName}>{firstName(a)}</Text>
          <Text style={[styles.small, { flex: 1 }]}>cerc +{a.circleDelta}</Text>
          <Text style={styles.altScore}>{pct(a.score)}</Text>
        </View>
      ))}
      {ineligible.slice(0, 2).map((x) => (
        <View key={x.user.id} style={[styles.alt, { opacity: 0.55 }]}>
          <Avatar user={x.user} size={22} dimmed />
          <Text style={styles.altName}>{x.user.name.split(' ')[0]}</Text>
          <Text style={[styles.small, { flex: 1 }]}>{x.reason}</Text>
          <Ionicons name="lock-closed" size={12} color={colors.textMuted} />
        </View>
      ))}

      <View style={{ flex: 1 }} />
      <Text style={styles.footnote}>Determinist · aceleași date → aceeași decizie</Text>
    </Shell>
  );
}

const styles = StyleSheet.create({
  face: {
    width: CARD_W,
    height: CARD_H,
    borderRadius: CARD_RADIUS,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: colors.borderStrong,
  },
  content: { flex: 1, padding: 20 },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 6 },
  badge: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  badgeText: { color: colors.text, fontSize: typography.bodySmall, fontWeight: '600' },
  dot: { width: 7, height: 7, borderRadius: 4 },
  muted: { color: colors.textMuted, fontSize: 12 },
  small: { color: colors.textMuted, fontSize: typography.label },
  who: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    marginTop: 18,
    padding: 10,
    borderRadius: 16,
    backgroundColor: colors.surfaceRaised,
    borderWidth: 1,
    borderColor: colors.border,
  },
  name: { color: colors.text, fontSize: typography.subtitle, fontWeight: '600' },
  keyChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    alignSelf: 'flex-start',
    marginTop: 8,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
  },
  keyText: { fontSize: typography.label, fontWeight: '600' },
  score: { color: colors.accent, fontSize: typography.bodySmall, fontWeight: '700' },
  title: {
    color: colors.text,
    fontSize: 22,
    fontWeight: '600',
    letterSpacing: -0.4,
    lineHeight: 26,
    marginTop: 4,
    marginBottom: 4,
  },
  mono: { color: colors.text, fontFamily: 'monospace', fontSize: 13, letterSpacing: 0.6, marginTop: 3 },
  lock: {
    width: 50,
    height: 50,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.accentSoft,
    borderWidth: 1,
    borderColor: 'rgba(242,184,75,0.28)',
  },
  lockText: { color: colors.accent, fontSize: 9, fontWeight: '700', marginTop: 2 },
  bar: {
    height: 6,
    borderRadius: 3,
    backgroundColor: colors.border,
    marginVertical: 11,
    overflow: 'hidden',
  },
  term: { flexDirection: 'row', alignItems: 'center', gap: 7, paddingVertical: 3 },
  termLabel: { color: colors.text, fontSize: 12.5, fontWeight: '500', width: 96 },
  termValue: { color: colors.text, fontSize: 11.5, fontFamily: 'monospace' },
  alt: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 4,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  altName: { color: colors.text, fontSize: 12.5, fontWeight: '500' },
  altScore: { color: colors.text, fontSize: 12, fontWeight: '600' },
  footnote: { color: colors.textMuted, fontSize: 10, textAlign: 'center' },
});
