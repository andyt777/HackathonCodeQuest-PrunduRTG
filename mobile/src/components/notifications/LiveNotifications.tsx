import Ionicons from '@expo/vector-icons/Ionicons';
import { useQueryClient } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';

import { api } from '@/api/client';
import { queryKeys, useMarkRead, useTasks } from '@/api/hooks';
import type { AppNotification } from '@/api/types';
import { Spider } from '@/components/mascot/Spider';
import { Text } from '@/components/ui/Text';
import { localNotify, prepareNotifications } from '@/lib/localNotifications';
import { colors, radius } from '@/theme';

import { NOTIFICATION_META } from './meta';

const SHOW_MS = 4600;
const THREAD = 38;

/**
 * Live notifications (§8): listens to the server's push channel, refreshes the notification
 * centre, shows a local phone notification when in background, and in the foreground lowers
 * the notice on the spider's thread. One at a time; the rest wait in a queue.
 */
export function LiveNotifications() {
  // Ask for permission and create the channel while the app is on screen (Android 13+ cannot ask from the background).
  useEffect(() => {
    void prepareNotifications();
  }, []);
  const qc = useQueryClient();
  const [queue, setQueue] = useState<AppNotification[]>([]);
  const titles = new Map((useTasks('group').data ?? []).map((t) => [t.id, t.title]));

  useEffect(
    () =>
      api.subscribe((e) => {
        if (e.type !== 'notification.new') return;
        qc.invalidateQueries({ queryKey: queryKeys.notifications });
        setQueue((q) => [...q, e.notification]);
        localNotify(e.notification.body);
      }),
    [qc],
  );

  // Stable, so the notice's animation effect never restarts on a re-render.
  const next = useCallback(() => setQueue((q) => q.slice(1)), []);

  const current = queue[0];
  if (!current) return null;
  return (
    <ThreadNotice
      key={current.id}
      notification={current}
      title={current.taskId ? titles.get(current.taskId) : undefined}
      onDone={next}
    />
  );
}

function ThreadNotice({
  notification: n,
  title,
  onDone,
}: {
  notification: AppNotification;
  title?: string;
  onDone: () => void;
}) {
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const reduced = useReducedMotion();
  const markRead = useMarkRead();
  const drop = useSharedValue(0);
  const swing = useSharedValue(reduced ? 0 : -7);
  const meta = NOTIFICATION_META[n.type];
  const cardW = Math.min(360, width - 32);

  useEffect(() => {
    Haptics.notificationAsync(
      n.sealVerified ? Haptics.NotificationFeedbackType.Success : Haptics.NotificationFeedbackType.Warning,
    );
    drop.set(
      withSequence(
        withSpring(1, { mass: 1, damping: 13, stiffness: 140 }),
        withDelay(
          SHOW_MS,
          withTiming(0, { duration: 380, easing: Easing.in(Easing.quad) }, (finished) => {
            if (finished) scheduleOnRN(onDone);
          }),
        ),
      ),
    );
    swing.set(withSpring(0, { mass: 1, damping: 4, stiffness: 60 }));
  }, [drop, swing, n.sealVerified, onDone]);

  const dismiss = () => drop.set(withTiming(0, { duration: 260 }, (f) => f && scheduleOnRN(onDone)));
  const open = () => {
    markRead.mutate(n.id);
    dismiss();
    if (n.taskId) router.push(`/task/${n.taskId}`);
  };

  const style = useAnimatedStyle(() => ({
    opacity: Math.min(1, drop.get() * 1.4),
    transform: [{ translateY: (drop.get() - 1) * 240 }, { rotate: `${swing.get()}deg` }],
  }));

  return (
    <Animated.View
      pointerEvents="box-none"
      style={[styles.root, { top: insets.top - THREAD + 6, left: (width - cardW) / 2, width: cardW }, style]}>
      <View style={styles.thread} />
      <View style={styles.spider}>
        <Spider size={30} mood={n.sealVerified ? 'happy' : 'idle'} />
      </View>
      <Pressable accessibilityRole="alert" accessibilityLabel={n.body} onPress={open} style={styles.card}>
        <View style={[styles.icon, { borderColor: meta.color }]}>
          <Ionicons name={meta.icon} size={17} color={meta.color} />
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={styles.body} numberOfLines={2}>
            {n.body}
          </Text>
          {!!title && (
            <Text style={styles.title} numberOfLines={1}>
              „{title}”
            </Text>
          )}
          {n.sealVerified && (
            <View style={styles.seal}>
              <Ionicons name="shield-checkmark" size={11} color={colors.accent} />
              <Text style={styles.sealText}>Sigiliu verificat · semnătură Ed25519</Text>
            </View>
          )}
        </View>
        <Pressable onPress={dismiss} hitSlop={10} accessibilityLabel="Închide notificarea">
          <Ionicons name="close" size={16} color={colors.textMuted} />
        </Pressable>
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  root: { position: 'absolute', zIndex: 200, alignItems: 'center', transformOrigin: ['50%', 0, 0] },
  thread: { width: 1.5, height: THREAD, backgroundColor: colors.silk, opacity: 0.6 },
  spider: { marginTop: -12, marginBottom: -10, zIndex: 2 },
  card: {
    alignSelf: 'stretch',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 14,
    borderRadius: radius.lg,
    backgroundColor: colors.surfaceHigh,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    shadowColor: '#000',
    shadowOpacity: 0.5,
    shadowRadius: 20,
    shadowOffset: { width: 0, height: 10 },
    elevation: 12,
  },
  icon: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
  },
  body: { color: colors.text, fontSize: 13.5, fontWeight: '700', lineHeight: 18 },
  title: { color: colors.textMuted, fontSize: 12 },
  seal: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 2 },
  sealText: { color: colors.accent, fontSize: 10.5, fontWeight: '700' },
});
