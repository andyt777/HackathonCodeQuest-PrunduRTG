import Ionicons from '@expo/vector-icons/Ionicons';
import { useQueryClient } from '@tanstack/react-query';
import { LinearGradient } from 'expo-linear-gradient';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import Animated, { ZoomIn } from 'react-native-reanimated';

import { Text } from '@/components/ui/Text';
import { queryKeys, useDecideProposal, useProposals } from '@/api/hooks';
import { resetMockProposals } from '@/api/mock/client';
import type { DispatchProposal } from '@/api/types';
import { CARD_H, CARD_RADIUS, CARD_W, ProposalFront } from '@/components/approvals/ProposalFace';
import { HangingCard, STACK_STEP, THREAD, type HangingCardHandle } from '@/components/approvals/HangingCard';
import { Button } from '@/components/Button';
import { Spider } from '@/components/mascot/Spider';
import { useToast } from '@/components/Toast';
import { Screen } from '@/components/ui/Screen';
import { ScreenHeader } from '@/components/ui/ScreenHeader';
import { API_MODE } from '@/config';
import { colors, spacing, typography } from '@/theme';

/** Height of the spider above the thread's anchor point. */
const SPIDER = 56;
const ANCHOR_Y = SPIDER - 8;
/** Height the hanging deck needs at full size; smaller stages scale the whole scene down. */
const SCENE_H = ANCHOR_Y + THREAD + CARD_H + 2 * STACK_STEP + 16;

const HINTS = {
  idle: 'Atinge = întoarce · 2× atinge = aprobă · trage jos = respinge',
  pulling: 'Trage mai jos ca să respingi',
  armed: 'Eliberează ca să respingi',
} as const;

type Approved = { id: string; initials: string };

/**
 * Aprobări: the Dispatcher's proposals hang one by one from the spider's thread.
 * Approving delegates the task to the proposed person; rejecting sends it back to the Dosar.
 */
export default function ApprovalsScreen() {
  const { data, isPending, isError, refetch } = useProposals();
  const decide = useDecideProposal();
  const qc = useQueryClient();
  const card = useRef<HangingCardHandle>(null);

  const [decided, setDecided] = useState<string[]>([]);
  const [approved, setApproved] = useState<Approved[]>([]);
  const [intro, setIntro] = useState<'drop' | 'promote'>('drop');
  const [hint, setHint] = useState<keyof typeof HINTS>('idle');
  const toast = useToast();
  const { sent } = useLocalSearchParams<{ sent?: string }>();
  const [layout, setLayout] = useState({ trayY: 0, stageY: 0, width: 0, height: 0 });

  const queue = (data ?? []).filter((p) => !decided.includes(p.id));
  const top = queue[0];

  const showToast = toast.show;

  // Arrived from the Dosar with a freshly sealed letter.
  useEffect(() => {
    const n = Number(sent);
    if (!n) return;
    showToast(`Dispecerul a propus ${n} ${n === 1 ? 'atribuire' : 'atribuiri'}`, 'sparkles-outline');
    router.setParams({ sent: undefined });
  }, [sent, showToast]);

  const finish = (p: DispatchProposal, decision: 'approve' | 'reject') => {
    setDecided((d) => [...d, p.id]);
    setIntro('promote');
    setHint('idle');
    decide.mutate(
      { id: p.id, decision },
      {
        onError: (e) => {
          setDecided((d) => d.filter((id) => id !== p.id));
          showToast(e.message || 'Nu am putut salva decizia.', 'arrow-undo');
        },
      },
    );
    const first = p.best.user.name.split(' ')[0];
    if (decision === 'approve') {
      setApproved((a) => [...a, { id: p.id, initials: p.best.user.initials }]);
      showToast(`Aprobat · delegat lui ${first}`, 'checkmark');
    } else {
      showToast('Respins · taskul s-a întors în dosar', 'arrow-undo');
    }
  };

  const resetDemo = () => {
    resetMockProposals();
    setDecided([]);
    setApproved([]);
    setIntro('drop');
    for (const key of [queryKeys.proposals, queryKeys.folder, queryKeys.homeStats]) {
      qc.invalidateQueries({ queryKey: key });
    }
  };

  // Tray centre relative to the thread anchor, so an approved card can fly into it.
  const chipX = 92 + Math.min(approved.length, 7) * 30 + 12;
  const scale = layout.height ? Math.min(1, layout.height / SCENE_H) : 1;
  // Offsets live inside the scaled scene, so screen distances are divided by the scale.
  const trayOffset = {
    x: (chipX - layout.width / 2) / scale,
    y: (layout.trayY + 28 - (layout.stageY + ANCHOR_Y * scale)) / scale,
  };

  return (
    <Screen>
      <ScreenHeader
        eyebrow="Propuneri de la Dispecer"
        title="Aprobă"
        right={
          <View style={styles.countPill}>
            <Text style={styles.countText}>{queue.length} de aprobat</Text>
          </View>
        }
      />

      <View
        style={styles.tray}
        onLayout={(e: LayoutChangeEvent) => {
          const { y } = e.nativeEvent.layout;
          setLayout((l) => ({ ...l, trayY: y }));
        }}>
        <LinearGradient
          colors={['rgba(156,203,122,0.16)', 'rgba(156,203,122,0.03)']}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 0 }}
          style={StyleSheet.absoluteFill}
        />
        <View style={styles.trayLabel}>
          <Text style={styles.trayCount}>{approved.length}</Text>
          <Text style={styles.trayText}>Aprobate</Text>
        </View>
        <View style={styles.chips}>
          {approved.slice(-7).map((a) => (
            <Animated.View key={a.id} entering={ZoomIn.springify()} style={styles.chip}>
              <Text style={styles.chipText}>{a.initials[0]}</Text>
            </Animated.View>
          ))}
        </View>
      </View>

      <View
        style={styles.stage}
        onLayout={(e: LayoutChangeEvent) => {
          const { y, width, height } = e.nativeEvent.layout;
          setLayout((l) => ({ ...l, stageY: y, width, height }));
        }}>
        {isPending ? (
          <View style={[styles.skeleton, { top: ANCHOR_Y + THREAD }]} />
        ) : isError ? (
          <View style={styles.center}>
            <Spider size={88} mood="worried" />
            <Text style={styles.message}>Nu am putut încărca propunerile.</Text>
            <Button label="Reîncearcă" variant="secondary" onPress={() => refetch()} />
          </View>
        ) : !top ? (
          <View style={styles.center}>
            <Spider size={110} mood="happy" />
            <Text style={styles.emptyTitle}>Totul e la zi</Text>
            <Text style={styles.message}>
              Deschide dosarul și trimite o scrisoare cu taskuri. Dispecerul îți propune cui să le dai.
            </Text>
            {API_MODE === 'mock' && <Button label="Repune propunerile (demo)" variant="secondary" onPress={resetDemo} />}
          </View>
        ) : (
          <View style={[styles.scene, { transform: [{ scale }] }]} pointerEvents="box-none">
            {/* cards waiting behind, deepest first */}
            {queue
              .slice(1, 3)
              .reverse()
              .map((p, idx, arr) => {
                const depth = arr.length - idx;
                return (
                  <View
                    key={p.id}
                    pointerEvents="none"
                    style={[
                      styles.behind,
                      {
                        top: ANCHOR_Y + THREAD,
                        transform: [{ translateY: depth * STACK_STEP }, { scale: 1 - depth * 0.05 }],
                      },
                    ]}>
                    <ProposalFront proposal={p} />
                    <View style={[styles.behindDim, { opacity: 0.35 + depth * 0.15 }]} />
                  </View>
                );
              })}
            <View style={[styles.anchor, { top: ANCHOR_Y }]} pointerEvents="box-none">
              <HangingCard
                key={top.id}
                ref={card}
                proposal={top}
                intro={intro}
                trayOffset={trayOffset}
                onApproved={(p) => finish(p, 'approve')}
                onRejected={(p) => finish(p, 'reject')}
                onPullChange={setHint}
              />
            </View>
            <View style={styles.spider} pointerEvents="none">
              <Spider size={SPIDER} mood={hint === 'armed' ? 'worried' : 'idle'} thread />
            </View>
          </View>
        )}
      </View>

      {top && (
        <View style={styles.controls}>
          <Text style={[styles.hint, hint === 'armed' && { color: colors.warning }]}>{HINTS[hint]}</Text>
          <View style={styles.actions}>
            <RoundButton icon="close" label="Respinge" onPress={() => card.current?.reject()} />
            <RoundButton icon="refresh" label="Întoarce" onPress={() => card.current?.flip()} />
            <RoundButton icon="checkmark" label="Aprobă" gold onPress={() => card.current?.approve()} />
          </View>
        </View>
      )}

      {toast.element}
    </Screen>
  );
}

function RoundButton({
  icon,
  label,
  gold,
  onPress,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  gold?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [styles.round, gold && styles.roundGold, pressed && { transform: [{ scale: 0.94 }] }]}>
      <Ionicons name={icon} size={22} color={gold ? colors.ink : colors.text} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  countPill: {
    marginTop: 8,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: colors.goldSoft,
  },
  countText: { color: colors.gold, fontSize: 12, fontWeight: '600' },
  tray: {
    marginHorizontal: 22,
    marginTop: spacing.sm,
    height: 56,
    borderRadius: 18,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: 'rgba(156,203,122,0.25)',
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    gap: 12,
  },
  trayLabel: { width: 64 },
  trayCount: { color: colors.gold, fontSize: 19, fontWeight: '600' },
  trayText: { color: colors.gold, fontSize: typography.label, opacity: 0.85 },
  chips: { flex: 1, flexDirection: 'row', gap: 6, alignItems: 'center' },
  chip: {
    width: 24,
    height: 32,
    borderRadius: 5,
    backgroundColor: colors.gold,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chipText: { color: colors.ink, fontSize: 11, fontWeight: '700' },
  stage: { flex: 1, marginTop: spacing.sm },
  scene: { ...StyleSheet.absoluteFill, transformOrigin: 'top' },
  anchor: { position: 'absolute', left: 0, right: 0, height: 0 },
  spider: { position: 'absolute', top: 0, left: 0, right: 0, alignItems: 'center' },
  behind: {
    position: 'absolute',
    left: '50%',
    marginLeft: -CARD_W / 2,
    width: CARD_W,
    height: CARD_H,
  },
  behindDim: { ...StyleSheet.absoluteFill, backgroundColor: colors.background, borderRadius: CARD_RADIUS },
  skeleton: {
    position: 'absolute',
    alignSelf: 'center',
    width: CARD_W,
    height: CARD_H,
    borderRadius: CARD_RADIUS,
    backgroundColor: colors.card,
    opacity: 0.6,
  },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.md, padding: spacing.xl },
  emptyTitle: { color: colors.text, fontSize: typography.title, fontWeight: '600' },
  message: { color: colors.textMuted, fontSize: typography.bodySmall, textAlign: 'center', lineHeight: 19 },
  controls: { paddingBottom: spacing.lg, gap: spacing.md, alignItems: 'center' },
  hint: { color: colors.textMuted, fontSize: 11.5 },
  actions: { flexDirection: 'row', gap: 22 },
  round: {
    width: 52,
    height: 52,
    borderRadius: 26,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surfaceRaised,
    borderWidth: 1,
    borderColor: colors.border,
  },
  roundGold: { backgroundColor: colors.gold, borderColor: colors.gold },
});
