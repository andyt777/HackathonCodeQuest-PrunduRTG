import Ionicons from '@expo/vector-icons/Ionicons';
import { useQueryClient } from '@tanstack/react-query';
import { LinearGradient } from 'expo-linear-gradient';
import { useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native';
import Animated, { FadeInUp, FadeOutUp, ZoomIn } from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';

import { queryKeys, useDecideProposal, useProposals } from '@/api/hooks';
import { resetMockProposals } from '@/api/mock/client';
import type { DispatchProposal } from '@/api/types';
import { CARD_H, CARD_RADIUS, CARD_W, ProposalFront } from '@/components/approvals/ProposalFace';
import { HangingCard, STACK_STEP, THREAD, type HangingCardHandle } from '@/components/approvals/HangingCard';
import { Button } from '@/components/Button';
import { Spider } from '@/components/mascot/Spider';
import { colors, spacing, typography } from '@/theme';

/** Height of the spider above the thread's anchor point. */
const SPIDER = 56;
const ANCHOR_Y = SPIDER - 8;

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
  const [toast, setToast] = useState<{ key: number; text: string; icon: 'checkmark' | 'arrow-undo' } | null>(null);
  const [layout, setLayout] = useState({ trayY: 0, stageY: 0, width: 0 });

  const queue = (data ?? []).filter((p) => !decided.includes(p.id));
  const top = queue[0];

  const showToast = (text: string, icon: 'checkmark' | 'arrow-undo') => {
    const key = Date.now();
    setToast({ key, text, icon });
    setTimeout(() => setToast((t) => (t?.key === key ? null : t)), 2200);
  };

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
    qc.invalidateQueries({ queryKey: queryKeys.proposals });
  };

  // Tray centre relative to the thread anchor, so an approved card can fly into it.
  const chipX = 92 + Math.min(approved.length, 7) * 30 + 12;
  const trayOffset = {
    x: chipX - layout.width / 2,
    y: layout.trayY + 28 - (layout.stageY + ANCHOR_Y),
  };

  return (
    <SafeAreaView style={styles.root} edges={['top']}>
      <View style={styles.header}>
        <View>
          <Text style={styles.eyebrow}>Propuneri de la Dispecer</Text>
          <Text style={styles.title}>Aprobă</Text>
        </View>
        <View style={styles.countPill}>
          <Text style={styles.countText}>{queue.length} de aprobat</Text>
        </View>
      </View>

      <View
        style={styles.tray}
        onLayout={(e: LayoutChangeEvent) => {
          const { y } = e.nativeEvent.layout;
          setLayout((l) => ({ ...l, trayY: y }));
        }}>
        <LinearGradient
          colors={['rgba(212,176,98,0.16)', 'rgba(212,176,98,0.03)']}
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
          const { y, width } = e.nativeEvent.layout;
          setLayout((l) => ({ ...l, stageY: y, width }));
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
            <Button label="Repune propunerile (demo)" variant="secondary" onPress={resetDemo} />
          </View>
        ) : (
          <>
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
          </>
        )}
      </View>

      {top && (
        <View style={styles.controls}>
          <Text style={[styles.hint, hint === 'armed' && { color: colors.gold }]}>{HINTS[hint]}</Text>
          <View style={styles.actions}>
            <RoundButton icon="close" label="Respinge" onPress={() => card.current?.reject()} />
            <RoundButton icon="refresh" label="Întoarce" onPress={() => card.current?.flip()} />
            <RoundButton icon="checkmark" label="Aprobă" gold onPress={() => card.current?.approve()} />
          </View>
        </View>
      )}

      {toast && (
        <Animated.View key={toast.key} entering={FadeInUp.springify()} exiting={FadeOutUp} style={styles.toast}>
          <Ionicons name={toast.icon} size={15} color={colors.text} />
          <Text style={styles.toastText}>{toast.text}</Text>
        </Animated.View>
      )}
    </SafeAreaView>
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
      <Ionicons name={icon} size={22} color={gold ? '#2B1D02' : colors.text} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    paddingHorizontal: 22,
    paddingTop: spacing.md,
  },
  eyebrow: { color: colors.textMuted, fontSize: 12.5 },
  title: { color: colors.text, fontSize: 28, fontWeight: '600', letterSpacing: -0.5, marginTop: 2 },
  countPill: {
    marginTop: 8,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: 'rgba(212,176,98,0.14)',
  },
  countText: { color: colors.gold, fontSize: 12, fontWeight: '600' },
  tray: {
    marginHorizontal: 22,
    marginTop: spacing.lg,
    height: 56,
    borderRadius: 18,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: 'rgba(212,176,98,0.25)',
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
  chipText: { color: '#3A2800', fontSize: 11, fontWeight: '700' },
  stage: { flex: 1, marginTop: spacing.sm },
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
    backgroundColor: 'rgba(255,255,255,0.06)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
  },
  roundGold: { backgroundColor: colors.gold, borderWidth: 0 },
  toast: {
    position: 'absolute',
    top: 54,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 999,
    backgroundColor: colors.cardElevated,
    borderWidth: 1,
    borderColor: colors.border,
  },
  toastText: { color: colors.text, fontSize: 13, fontWeight: '500' },
});
