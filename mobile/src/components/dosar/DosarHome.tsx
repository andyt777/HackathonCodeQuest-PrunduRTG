import Ionicons from '@expo/vector-icons/Ionicons';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import Animated, {
  Easing,
  Extrapolation,
  interpolate,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { Text } from '@/components/ui/Text';
import { useActivity, useFolder, useHomeStats, useMe, useSendToDispatcher } from '@/api/hooks';
import { formatAgo } from '@/lib/labels';
import { Avatar } from '@/components/Avatar';
import { useToast } from '@/components/Toast';
import { Screen } from '@/components/ui/Screen';
import { ScreenHeader } from '@/components/ui/ScreenHeader';
import { Surface } from '@/components/ui/Surface';
import { colors } from '@/theme';

import { Envelope, ENV_H, ENV_W } from './Envelope';
import { Folder, FOLDER_H, FOLDER_W, OPEN_DROP } from './Folder';
import { FolderPill, layoutPills } from './FolderPill';
import { NewTaskSheet } from './NewTaskSheet';

const FOLDER_TOP = 92;
const PILLS_TOP = 18;
const SEND_H = 52;
const OPEN_SPRING = { mass: 1, damping: 17, stiffness: 150 };
const SEND_STEPS = [
  'Sigilez plicul…',
  'Dispecerul filtrează: clearance, cine are deja taskul…',
  'Calculez scorurile: competențe, încărcare, cerc…',
  'Pregătesc propunerile…',
];

const today = () => {
  const s = new Date().toLocaleDateString('ro-RO', { weekday: 'long', day: 'numeric', month: 'long' });
  return s.charAt(0).toUpperCase() + s.slice(1);
};

/**
 * Acasă for a leader/manager: the Dosar. Tap the folder → tasks fly out as pills → drag them
 * into the envelope → "Trimite Dispecerului" seals it and the Dispatcher's proposals land in Aprobări.
 */
export function DosarHome() {
  const me = useMe().data;
  const folder = useFolder().data ?? [];
  const stats = useHomeStats().data;
  const activity = useActivity().data ?? [];
  const send = useSendToDispatcher();
  const toast = useToast();
  const reduced = useReducedMotion();

  const [size, setSize] = useState({ w: 0, h: 0 });
  const [isOpen, setIsOpen] = useState(false);
  const [letter, setLetter] = useState<string[]>([]);
  const [sending, setSending] = useState(false);
  const [step, setStep] = useState(0);
  const [sheet, setSheet] = useState(false);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);

  // Drivers: one per interaction (open, seal, send progress, fly) + ambient clock + bumps.
  const open = useSharedValue(0);
  const clock = useSharedValue(0);
  const hot = useSharedValue(0);
  const seal = useSharedValue(0);
  const progress = useSharedValue(0);
  const fly = useSharedValue(0);
  const folderBump = useSharedValue(0);
  const envBump = useSharedValue(0);

  useEffect(() => {
    if (reduced) return;
    clock.set(withRepeat(withTiming(Math.PI * 20, { duration: 34_000, easing: Easing.linear }), -1));
  }, [clock, reduced]);

  useEffect(() => {
    open.set(withSpring(isOpen ? 1 : 0, OPEN_SPRING));
  }, [isOpen, open]);

  useEffect(() => () => timers.current.forEach(clearTimeout), []);

  const pulse = (v: typeof folderBump) =>
    v.set(withSequence(withTiming(1, { duration: 110 }), withSpring(0, { mass: 1, damping: 10, stiffness: 220 })));

  const inLetter = letter.map((id) => folder.find((t) => t.id === id)).filter((t) => t !== undefined);
  const { w: W, h: H } = size;
  // Laid out over the whole folder, so pills left behind don't jump when one goes into the envelope.
  const spots = layoutPills(folder, W, PILLS_TOP);
  const origin = { x: W / 2, y: FOLDER_TOP + OPEN_DROP + 60 };
  const envelope = { x: (W - ENV_W) / 2, y: H - ENV_H - SEND_H - 34, w: ENV_W, h: ENV_H };

  const openFolder = () => {
    if (!folder.length) {
      pulse(folderBump);
      toast.show('Dosarul e gol · adaugă un task', 'folder-open-outline');
      return;
    }
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    seal.set(0);
    fly.set(0);
    progress.set(0);
    setIsOpen(true);
  };

  const closeFolder = () => {
    if (sending) return;
    setLetter([]);
    setIsOpen(false);
  };

  const onDropped = (id: string) => {
    setLetter((l) => [...l, id]);
    pulse(envBump);
  };

  const finishSend = (count: number) => {
    setSending(false);
    setLetter([]);
    setIsOpen(false);
    router.navigate({ pathname: '/approvals', params: { sent: String(count) } });
  };

  const sendLetter = () => {
    if (sending) return;
    if (!letter.length) {
      pulse(envBump);
      toast.show('Pune întâi un task în plic', 'hand-left-outline');
      return;
    }
    setSending(true);
    setStep(0);
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    seal.set(withTiming(1, { duration: 520, easing: Easing.out(Easing.back(1.6)) }));
    progress.set(withTiming(1, { duration: 2300, easing: Easing.linear }));
    timers.current = SEND_STEPS.slice(1).map((_, i) => setTimeout(() => setStep(i + 1), (i + 1) * 600));
    const ids = letter;
    timers.current.push(
      setTimeout(() => {
        send.mutate(ids, {
          onSuccess: ({ proposals }) => {
            fly.set(
              withTiming(1, { duration: 800, easing: Easing.in(Easing.quad) }, (finished) => {
                if (finished) scheduleOnRN(finishSend, proposals);
              }),
            );
          },
          onError: (e) => {
            setSending(false);
            seal.set(withTiming(0, { duration: 300 }));
            progress.set(0);
            toast.show(e.message || 'Nu am putut trimite plicul.', 'alert-circle-outline');
          },
        });
      }, 2400),
    );
  };

  const closedStyle = useAnimatedStyle(() => {
    const o = Math.min(1, Math.max(0, open.get()));
    return { opacity: 1 - o, transform: [{ translateY: -10 * o }] };
  });
  const sendStyle = useAnimatedStyle(() => ({
    opacity: interpolate(open.get(), [0.4, 1], [0, 1], Extrapolation.CLAMP),
    transform: [{ translateY: interpolate(open.get(), [0, 1], [120, 0]) }],
  }));
  const fillStyle = useAnimatedStyle(() => ({ transform: [{ scaleX: progress.get() }] }));

  const first = me?.name.split(' ')[0] ?? '';
  const sendLabel = sending
    ? SEND_STEPS[step]
    : letter.length
      ? `Trimite Dispecerului (${letter.length})`
      : 'Trimite Dispecerului';

  return (
    <Screen>
      <ScreenHeader
        eyebrow={isOpen ? 'Pas 1 · Trage taskurile în plic' : today()}
        title={isOpen ? 'Taskuri noi' : `Bună, ${first}`}
        right={
          <View style={styles.headerRight}>
            {!isOpen && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Notificări"
                onPress={() => router.push('/notifications')}
                style={styles.iconButton}>
                <Ionicons name="notifications-outline" size={19} color={colors.text} />
              </Pressable>
            )}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={isOpen ? 'Închide dosarul' : 'Setări'}
              onPress={isOpen ? closeFolder : () => router.push('/settings')}
              style={isOpen ? styles.iconButton : undefined}>
              {isOpen ? (
                <Ionicons name="close" size={20} color={colors.text} />
              ) : me ? (
                <Avatar user={me} size={42} />
              ) : null}
            </Pressable>
          </View>
        }
      />

      <View
        style={styles.scene}
        onLayout={(e: LayoutChangeEvent) =>
          setSize({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })
        }>
        {W > 0 && (
          <>
            <Animated.View style={[styles.tiles, closedStyle]} pointerEvents={isOpen ? 'none' : 'auto'}>
              <Tile value={stats?.inFolder} label="În dosar" />
              <Tile value={stats?.toApprove} label="De aprobat" gold />
              <Tile value={stats?.delegated} label="Delegate azi" />
            </Animated.View>

            <View style={[styles.folder, { top: FOLDER_TOP, left: (W - FOLDER_W) / 2 }]}>
              <Folder
                open={open}
                clock={clock}
                bump={folderBump}
                label="Taskuri noi"
                sublabel={folder.length ? `${folder.length} ${folder.length === 1 ? 'task' : 'taskuri'}` : 'Gol'}
                onPress={openFolder}
                disabled={isOpen}
              />
            </View>

            <Animated.View
              style={[styles.closedUi, { top: FOLDER_TOP + FOLDER_H + 20 }, closedStyle]}
              pointerEvents={isOpen ? 'none' : 'box-none'}>
              <Text style={styles.hint}>
                <Ionicons name="hand-left-outline" size={12} /> Atinge dosarul ca să-l deschizi
              </Text>
              <View style={styles.row}>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => setSheet(true)}
                  style={({ pressed }) => [styles.pillButton, styles.primary, pressed && styles.pressed]}>
                  <Ionicons name="add" size={16} color={colors.onAction} />
                  <Text style={[styles.pillButtonText, { color: colors.onAction }]}>Task nou</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => router.push('/meet')}
                  style={({ pressed }) => [styles.pillButton, pressed && styles.pressed]}>
                  <Ionicons name="mic-outline" size={16} color={colors.text} />
                  <Text style={styles.pillButtonText}>Pornește ședința</Text>
                </Pressable>
              </View>
              {activity.length > 0 && (
                <View style={styles.activity}>
                  <Text style={styles.activityLabel}>Activitate recentă</Text>
                  {activity.map((a) => (
                    <View key={a.id} style={styles.activityRow}>
                      <Avatar user={a.actor} size={28} />
                      <Text style={styles.activityText} numberOfLines={1}>
                        <Text style={styles.activityName}>{a.actor.name.split(' ')[0]} </Text>
                        {a.text}
                      </Text>
                      <Text style={styles.activityAgo}>{formatAgo(a.at)}</Text>
                    </View>
                  ))}
                </View>
              )}
            </Animated.View>

            <View style={[styles.envelope, { left: envelope.x, top: envelope.y }]} pointerEvents="none">
              <Envelope open={open} hot={hot} seal={seal} fly={fly} bump={envBump} letter={inLetter} />
            </View>

            {folder.map((t, i) =>
              letter.includes(t.id) ? null : (
                <FolderPill
                  key={t.id}
                  task={t}
                  index={i}
                  count={folder.length}
                  spot={spots[i]}
                  origin={origin}
                  isOpen={isOpen}
                  clock={clock}
                  envelope={envelope}
                  hot={hot}
                  disabled={sending}
                  onDropped={onDropped}
                />
              ),
            )}

            <Animated.View style={[styles.send, sendStyle]} pointerEvents={isOpen ? 'auto' : 'none'}>
              <Pressable
                accessibilityRole="button"
                onPress={sendLetter}
                style={[styles.sendButton, !letter.length && !sending && { opacity: 0.4 }, sending && styles.sendBusy]}>
                <Animated.View style={[styles.sendFill, fillStyle]} />
                <Ionicons name="paper-plane-outline" size={17} color={sending ? colors.text : colors.background} />
                <Text style={[styles.sendText, sending && { color: colors.text }]} numberOfLines={1}>
                  {sendLabel}
                </Text>
              </Pressable>
            </Animated.View>
          </>
        )}
      </View>

      <NewTaskSheet
        visible={sheet}
        onClose={() => setSheet(false)}
        onCreated={() => {
          setSheet(false);
          pulse(folderBump);
          toast.show('Adăugat în dosar', 'folder-outline');
        }}
      />
      {toast.element}
    </Screen>
  );
}

function Tile({ value, label, gold }: { value: number | undefined; label: string; gold?: boolean }) {
  return (
    <Surface style={styles.tile} rounded={18}>
      <Text style={[styles.tileValue, gold && !!value && { color: colors.gold }]}>{value ?? '–'}</Text>
      <Text style={styles.tileLabel}>{label}</Text>
    </Surface>
  );
}

const styles = StyleSheet.create({
  headerRight: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  iconButton: {
    width: 42,
    height: 42,
    borderRadius: 21,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surfaceRaised,
    borderWidth: 1,
    borderColor: colors.border,
  },
  scene: { flex: 1, userSelect: 'none' },
  tiles: { position: 'absolute', top: 0, left: 22, right: 22, flexDirection: 'row', gap: 8 },
  tile: { flex: 1, padding: 12 },
  tileValue: { color: colors.text, fontSize: 21, fontWeight: '700', letterSpacing: -0.4 },
  tileLabel: { color: colors.textMuted, fontSize: 11, marginTop: 2 },
  folder: { position: 'absolute', zIndex: 2 },
  closedUi: { position: 'absolute', left: 0, right: 0, alignItems: 'center', gap: 14 },
  activity: { alignSelf: 'stretch', marginHorizontal: 22, marginTop: 14 },
  activityLabel: { color: colors.textMuted, fontSize: 11.5, fontWeight: '600', marginBottom: 4 },
  activityRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 8,
    borderTopWidth: 1,
    borderColor: colors.border,
  },
  activityText: { flex: 1, color: colors.silk, fontSize: 12.5 },
  activityName: { color: colors.text, fontWeight: '700' },
  activityAgo: { color: colors.textFaint, fontSize: 11 },
  hint: { color: colors.textMuted, fontSize: 12.5 },
  row: { flexDirection: 'row', gap: 10 },
  pillButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 999,
    backgroundColor: colors.border,
    borderWidth: 1,
    borderColor: colors.border,
  },
  primary: { backgroundColor: colors.action, borderColor: colors.action },
  pressed: { transform: [{ scale: 0.96 }] },
  pillButtonText: { color: colors.text, fontSize: 13, fontWeight: '600' },
  envelope: { position: 'absolute', zIndex: 3 },
  send: { position: 'absolute', left: 22, right: 22, bottom: 16, zIndex: 4 },
  sendButton: {
    height: SEND_H,
    borderRadius: 17,
    overflow: 'hidden',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 16,
    backgroundColor: colors.text,
  },
  sendBusy: { backgroundColor: colors.cardElevated },
  sendFill: {
    ...StyleSheet.absoluteFill,
    backgroundColor: colors.accentSoft,
    transformOrigin: ['0%', '50%', 0],
  },
  sendText: { color: colors.background, fontSize: 15, fontWeight: '600', flexShrink: 1 },
});
