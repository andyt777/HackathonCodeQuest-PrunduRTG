import Ionicons from '@expo/vector-icons/Ionicons';
import * as Haptics from 'expo-haptics';
import { useState } from 'react';
import { FlatList, Pressable, StyleSheet, View } from 'react-native';
import Animated, { FadeIn, ZoomIn } from 'react-native-reanimated';

import { useDevices, useRevokeDevice } from '@/api/hooks';
import type { DeviceInfo } from '@/api/types';
import { Avatar } from '@/components/Avatar';
import { Spider } from '@/components/mascot/Spider';
import { useToast } from '@/components/Toast';
import { Screen } from '@/components/ui/Screen';
import { Surface } from '@/components/ui/Surface';
import { Text } from '@/components/ui/Text';
import { formatAgo } from '@/lib/labels';
import { colors, radius, spacing } from '@/theme';

/**
 * Dispozitive (§10): the phones signed in to the team. Revoking one invalidates its tokens; at its
 * next request (or instantly over WS) the phone wipes its keys, cache and local log.
 */
export default function DevicesScreen() {
  const { data, isPending } = useDevices();
  const revoke = useRevokeDevice();
  const toast = useToast();
  const [confirming, setConfirming] = useState<string | null>(null);

  const onRevoke = (d: DeviceInfo) => {
    if (confirming !== d.id) {
      Haptics.selectionAsync();
      setConfirming(d.id);
      return;
    }
    revoke.mutate(d.id, {
      onSuccess: () => {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
        setConfirming(null);
        toast.show(`${d.name} revocat · cheile se șterg de pe telefon`, 'lock-closed-outline');
      },
      onError: (e) => {
        setConfirming(null);
        toast.show(e.message, 'alert-circle-outline');
      },
    });
  };

  return (
    <Screen noTopInset>
      <FlatList
        data={data ?? []}
        keyExtractor={(d) => d.id}
        contentContainerStyle={styles.list}
        ListHeaderComponent={
          <Text style={styles.lead}>
            Revocarea închide sesiunea pe acel telefon: la următoarea conectare își șterge cheile, datele și jurnalul local.
          </Text>
        }
        renderItem={({ item: d }) => {
          const revoked = d.status === 'revoked';
          return (
            <Animated.View entering={FadeIn}>
              <Surface style={[styles.card, revoked && { opacity: 0.75 }]}>
                <Avatar user={d.user} size={42} dimmed={revoked} />
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={styles.name}>
                    {d.user.name}
                    {d.isCurrent ? ' · acest telefon' : ''}
                  </Text>
                  <Text style={styles.small}>
                    {d.name} · {d.model}
                  </Text>
                  <Text style={styles.small}>activ {formatAgo(d.lastSeen)}</Text>
                </View>
                {revoked ? (
                  <Animated.View entering={ZoomIn.springify().damping(11)} style={styles.stamp}>
                    <Text style={styles.stampText}>REVOCAT</Text>
                  </Animated.View>
                ) : d.isCurrent ? (
                  <Ionicons name="phone-portrait" size={18} color={colors.textMuted} />
                ) : (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Revocă ${d.name}`}
                    disabled={revoke.isPending}
                    onPress={() => onRevoke(d)}
                    style={[styles.revoke, confirming === d.id && styles.revokeConfirm]}>
                    <Text style={[styles.revokeText, confirming === d.id && { color: colors.text }]}>
                      {confirming === d.id ? 'Sigur?' : 'Revocă'}
                    </Text>
                  </Pressable>
                )}
              </Surface>
            </Animated.View>
          );
        }}
        ListEmptyComponent={
          isPending ? undefined : (
            <View style={styles.empty}>
              <Spider size={72} mood="idle" />
              <Text style={styles.small}>Niciun dispozitiv de afișat.</Text>
            </View>
          )
        }
      />
      {toast.element}
    </Screen>
  );
}

const styles = StyleSheet.create({
  list: { padding: spacing.lg, gap: 10 },
  lead: { color: colors.textMuted, fontSize: 12.5, lineHeight: 18, marginBottom: 4 },
  card: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14 },
  name: { color: colors.text, fontSize: 14, fontWeight: '700' },
  small: { color: colors.textMuted, fontSize: 11.5 },
  revoke: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.danger,
  },
  revokeConfirm: { backgroundColor: colors.danger },
  revokeText: { color: colors.danger, fontSize: 12.5, fontWeight: '700' },
  stamp: {
    borderWidth: 2,
    borderColor: colors.danger,
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 3,
    transform: [{ rotate: '-8deg' }],
  },
  stampText: { color: colors.danger, fontSize: 12, fontWeight: '800', letterSpacing: 1.5 },
  empty: { alignItems: 'center', gap: 8, paddingTop: 40 },
});
