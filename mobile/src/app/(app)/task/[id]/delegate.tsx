import Ionicons from '@expo/vector-icons/Ionicons';
import * as Haptics from 'expo-haptics';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import Animated, {
  FadeInDown,
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useDelegateTask, useDelegationCandidates, useTask } from '@/api/hooks';
import type { DispatchCandidate, DispatchWeights, IneligibleCandidate } from '@/api/types';
import { Avatar } from '@/components/Avatar';
import { DelegationChain } from '@/components/DelegationChain';
import { Spider } from '@/components/mascot/Spider';
import { useToast } from '@/components/Toast';
import { Screen } from '@/components/ui/Screen';
import { Surface } from '@/components/ui/Surface';
import { Text } from '@/components/ui/Text';
import { colors, radius, spacing } from '@/theme';

const pct = (v: number) => `${Math.round(v * 100)}%`;
const first = (name: string) => name.split(' ')[0];

/**
 * Delegare (§7, §14.4): the Dispatcher's ranking with its score broken down, who cannot get the
 * task and why, a handoff note, and the chain growing once it is done. The server enforces the
 * rules (max 3, never to someone who already got it, clearance); a refusal shakes and says why.
 */
export default function DelegateScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data: task } = useTask(id);
  const { data: options, isPending } = useDelegationCandidates(id);
  const delegate = useDelegateTask(id);
  const toast = useToast();
  const insets = useSafeAreaInsets();
  const [picked, setPicked] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const shake = useSharedValue(0);

  const shakeStyle = useAnimatedStyle(() => ({ transform: [{ translateX: shake.get() }] }));
  const refuse = (message: string) => {
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
    shake.set(
      withSequence(
        withTiming(-10, { duration: 50 }),
        withTiming(10, { duration: 50 }),
        withTiming(-6, { duration: 50 }),
        withTiming(6, { duration: 50 }),
        withTiming(0, { duration: 50 }),
      ),
    );
    toast.show(message, 'alert-circle-outline');
  };

  if (!task || isPending || !options) {
    return (
      <Screen noTopInset style={styles.center}>
        <Spider size={80} mood="thinking" />
        <Text style={styles.muted}>Dispecerul calculează…</Text>
      </Screen>
    );
  }

  const limitReached = options.delegationCount >= options.delegationLimit;
  const best = options.candidates[0];
  const chosen = options.candidates.find((c) => c.user.id === picked) ?? null;

  const submit = () => {
    if (!chosen) return;
    delegate.mutate(
      { userId: chosen.user.id, note },
      {
        onSuccess: (r) => {
          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
          toast.show(r.message, 'git-branch-outline');
          setPicked(null);
          setNote('');
          setTimeout(() => router.back(), 1400);
        },
        onError: (e) => refuse(e.message),
      },
    );
  };

  return (
    <Screen noTopInset>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={[styles.content, { paddingBottom: (chosen ? 190 : 40) + insets.bottom }]}>
          <Animated.View style={shakeStyle}>
            <Surface style={styles.taskCard}>
              <Text style={styles.small}>Deleghezi taskul</Text>
              <Text style={styles.taskTitle}>{task.title}</Text>
              <DelegationChain chain={task.chain} variant="full" />
              <View style={styles.counter}>
                {Array.from({ length: options.delegationLimit }, (_, i) => (
                  <View key={i} style={[styles.dot, i < options.delegationCount && styles.dotOn]} />
                ))}
                <Text style={[styles.small, limitReached && { color: colors.warning }]}>
                  {options.delegationCount}/{options.delegationLimit} delegări
                  {limitReached ? ' · limita a fost atinsă' : ''}
                </Text>
              </View>
            </Surface>
          </Animated.View>

          {best && !limitReached && (
            <Recommendation candidate={best} weights={options.weights} onPick={() => setPicked(best.user.id)} />
          )}

          <Text style={styles.listTitle}>Candidați · ordonați de Dispecer</Text>
          {options.candidates.map((c, i) => (
            <CandidateRow
              key={c.user.id}
              c={c}
              index={i}
              selected={picked === c.user.id}
              disabled={limitReached}
              onPress={() =>
                limitReached
                  ? refuse(`Taskul a fost deja delegat de ${options.delegationLimit} ori, limita maximă.`)
                  : setPicked((p) => (p === c.user.id ? null : c.user.id))
              }
            />
          ))}

          {options.ineligible.length > 0 && <Text style={styles.listTitle}>Nu pot primi taskul</Text>}
          {options.ineligible.map((x) => (
            <IneligibleRow
              key={x.user.id}
              x={x}
              onPress={() =>
                refuse(
                  x.reason === 'a primit deja taskul'
                    ? 'Nu poți delega cuiva care a primit deja taskul.'
                    : `${first(x.user.name)}: ${x.reason}.`,
                )
              }
            />
          ))}
          <Text style={styles.footnote}>Determinist · aceleași date → aceeași recomandare. Regulile le verifică serverul.</Text>
        </ScrollView>

        {chosen && (
          <Animated.View entering={FadeInDown.springify().damping(18)} style={[styles.panel, { paddingBottom: Math.max(insets.bottom, 12) }]}>
            <View style={styles.panelHead}>
              <Avatar user={chosen.user} size={36} />
              <View style={{ flex: 1 }}>
                <Text style={styles.panelName}>{chosen.user.name}</Text>
                <Text style={styles.small}>
                  {chosen.alreadyHasKey ? 'are deja cheia · cercul nu crește' : 'primește cheia taskului · cerc +1'}
                </Text>
              </View>
              <Pressable onPress={() => setPicked(null)} hitSlop={10} accessibilityLabel="Renunță">
                <Ionicons name="close" size={18} color={colors.textMuted} />
              </Pressable>
            </View>
            <TextInput
              value={note}
              onChangeText={setNote}
              placeholder="Notă de predare (criptată cu cheia taskului)"
              placeholderTextColor={colors.textMuted}
              maxLength={300}
              multiline
              style={styles.note}
            />
            <Pressable
              accessibilityRole="button"
              disabled={delegate.isPending}
              onPress={submit}
              style={({ pressed }) => [styles.submit, (pressed || delegate.isPending) && { opacity: 0.85 }]}>
              <Ionicons name="git-branch-outline" size={17} color={colors.onAction} />
              <Text style={styles.submitText}>{delegate.isPending ? 'Se deleagă…' : `Deleagă lui ${first(chosen.user.name)}`}</Text>
            </Pressable>
          </Animated.View>
        )}
      </KeyboardAvoidingView>
      {toast.element}
    </Screen>
  );
}

function Recommendation({ candidate: c, weights, onPick }: { candidate: DispatchCandidate; weights: DispatchWeights; onPick: () => void }) {
  const terms = [
    { label: 'Competențe', w: weights.skills, v: c.skillMatch },
    { label: 'Disponibilitate', w: weights.load, v: 1 - c.load },
    { label: 'Rată aprobare', w: weights.approval, v: c.approvalRate },
    { label: 'Are cheia', w: weights.hasKey, v: c.alreadyHasKey ? 1 : 0 },
  ];
  return (
    <Pressable accessibilityRole="button" onPress={onPick}>
      <Surface style={styles.reco} level="raised">
        <View style={styles.recoHead}>
          <Spider size={30} mood="happy" />
          <Text style={styles.recoTitle}>Dispecerul recomandă</Text>
          <Text style={styles.score}>{pct(c.score)}</Text>
        </View>
        <Text style={styles.explanation}>{c.explanation}</Text>
        {terms.map((t) => (
          <View key={t.label} style={styles.term}>
            <Text style={styles.termLabel}>{t.label}</Text>
            <View style={styles.track}>
              <View style={[styles.fill, { width: pct(t.v) as `${number}%` }]} />
            </View>
            <Text style={styles.termValue}>
              {t.w.toFixed(2)}×{pct(t.v)}
            </Text>
          </View>
        ))}
        <Text style={styles.tap}>Atinge ca să-l alegi</Text>
      </Surface>
    </Pressable>
  );
}

function CandidateRow({
  c,
  index,
  selected,
  disabled,
  onPress,
}: {
  c: DispatchCandidate;
  index: number;
  selected: boolean;
  disabled: boolean;
  onPress: () => void;
}) {
  return (
    <Animated.View entering={FadeInDown.delay(index * 60)}>
      <Pressable accessibilityRole="button" accessibilityState={{ selected }} onPress={onPress}>
        <Surface style={[styles.row, selected && styles.rowOn, disabled && { opacity: 0.5 }]}>
          <Avatar user={c.user} size={40} />
          <View style={{ flex: 1, gap: 4 }}>
            <Text style={styles.name}>{c.user.name}</Text>
            <Text style={styles.small} numberOfLines={1}>
              {c.skills.slice(0, 2).join(', ') || 'fără competențe declarate'} · {c.activeTasks} active
            </Text>
            <View style={styles.loadTrack}>
              <View style={[styles.loadFill, { width: pct(c.load) as `${number}%`, backgroundColor: c.load > 0.75 ? colors.warning : colors.silk }]} />
            </View>
          </View>
          <View style={{ alignItems: 'flex-end', gap: 4 }}>
            <Text style={styles.score}>{pct(c.score)}</Text>
            <View style={[styles.keyChip, c.alreadyHasKey && styles.keyChipOn]}>
              <Ionicons name="key-outline" size={10} color={c.alreadyHasKey ? colors.accent : colors.textMuted} />
              <Text style={[styles.keyText, c.alreadyHasKey && { color: colors.accent }]}>cerc +{c.circleDelta}</Text>
            </View>
          </View>
        </Surface>
      </Pressable>
    </Animated.View>
  );
}

function IneligibleRow({ x, onPress }: { x: IneligibleCandidate; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} accessibilityLabel={`${x.user.name}: ${x.reason}`}>
      <Surface style={[styles.row, { opacity: 0.5 }]}>
        <Avatar user={x.user} size={40} dimmed />
        <View style={{ flex: 1 }}>
          <Text style={styles.name}>{x.user.name}</Text>
          <Text style={styles.small}>{x.reason}</Text>
        </View>
        <Ionicons name="lock-closed" size={16} color={colors.textMuted} />
      </Surface>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  center: { alignItems: 'center', justifyContent: 'center', gap: spacing.md },
  muted: { color: colors.textMuted, fontSize: 13 },
  content: { padding: spacing.lg, gap: 10 },
  taskCard: { padding: spacing.lg, gap: 10 },
  taskTitle: { color: colors.text, fontSize: 19, fontWeight: '800', letterSpacing: -0.3 },
  small: { color: colors.textMuted, fontSize: 11.5 },
  counter: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  dot: { width: 18, height: 6, borderRadius: 3, backgroundColor: colors.surfaceHigh },
  dotOn: { backgroundColor: colors.silk },
  reco: { padding: spacing.lg, gap: 8 },
  recoHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  recoTitle: { flex: 1, color: colors.text, fontSize: 14, fontWeight: '700' },
  explanation: { color: colors.silk, fontSize: 13, lineHeight: 18 },
  term: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  termLabel: { width: 100, color: colors.text, fontSize: 12 },
  track: { flex: 1, height: 5, borderRadius: 3, backgroundColor: colors.surfaceHigh, overflow: 'hidden' },
  fill: { height: '100%', backgroundColor: colors.silk },
  termValue: { width: 74, textAlign: 'right', color: colors.textMuted, fontSize: 11, fontFamily: 'monospace' },
  tap: { color: colors.textMuted, fontSize: 11, textAlign: 'right' },
  listTitle: { color: colors.text, fontSize: 13.5, fontWeight: '700', marginTop: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12 },
  rowOn: { borderColor: colors.action, borderWidth: 1.5 },
  name: { color: colors.text, fontSize: 14, fontWeight: '700' },
  loadTrack: { height: 4, borderRadius: 2, backgroundColor: colors.surfaceHigh, overflow: 'hidden' },
  loadFill: { height: '100%' },
  score: { color: colors.text, fontSize: 14, fontWeight: '800' },
  keyChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: radius.pill,
    backgroundColor: colors.surfaceHigh,
  },
  keyChipOn: { backgroundColor: colors.accentSoft },
  keyText: { color: colors.textMuted, fontSize: 10, fontWeight: '700' },
  footnote: { color: colors.textFaint, fontSize: 11, textAlign: 'center', marginTop: 6 },
  panel: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    gap: 10,
    padding: spacing.lg,
    backgroundColor: colors.surface,
    borderTopWidth: 1,
    borderColor: colors.borderStrong,
  },
  panelHead: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  panelName: { color: colors.text, fontSize: 15, fontWeight: '700' },
  note: {
    minHeight: 54,
    borderRadius: radius.md,
    padding: 12,
    color: colors.text,
    fontSize: 14,
    fontFamily: 'Manrope_500Medium',
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.border,
    textAlignVertical: 'top',
  },
  submit: {
    height: 48,
    borderRadius: radius.button,
    flexDirection: 'row',
    gap: 8,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.action,
  },
  submitText: { color: colors.onAction, fontSize: 15, fontWeight: '800' },
});
