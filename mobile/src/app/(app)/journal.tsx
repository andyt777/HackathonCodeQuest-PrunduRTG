import Ionicons from '@expo/vector-icons/Ionicons';
import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { FlatList, Pressable, StyleSheet, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';

import { Spider } from '@/components/mascot/Spider';
import { Screen } from '@/components/ui/Screen';
import { Surface } from '@/components/ui/Surface';
import { Text } from '@/components/ui/Text';
import { formatAgo } from '@/lib/labels';
import { readLog, type ReadEntry } from '@/log/localLog';
import { colors, radius, spacing } from '@/theme';

/**
 * Jurnal local (§9, criterion 10): the user's own actions, encrypted on this phone. The toggle
 * shows what someone who copies the file would see: base64 ciphertext, one line per entry.
 */
export default function JournalScreen() {
  const [entries, setEntries] = useState<ReadEntry[] | null>(null);
  const [raw, setRaw] = useState(false);

  useFocusEffect(
    useCallback(() => {
      let alive = true;
      readLog().then((e) => alive && setEntries(e));
      return () => {
        alive = false;
      };
    }, []),
  );

  const tampered = entries?.filter((e) => e.tampered).length ?? 0;

  return (
    <Screen noTopInset>
      <FlatList
        data={entries ?? []}
        keyExtractor={(e, i) => `${i}-${e.raw.slice(0, 12)}`}
        contentContainerStyle={styles.list}
        ListHeaderComponent={
          <View style={{ gap: spacing.md }}>
            <Surface style={styles.head}>
              <View style={styles.row}>
                <Ionicons name="lock-closed" size={16} color={colors.accent} />
                <Text style={styles.headTitle}>Criptat pe acest telefon</Text>
              </View>
              <Text style={styles.small}>
                AES-256-GCM, câte o intrare criptată separat · cheia stă în secure store · {entries?.length ?? 0} intrări
              </Text>
              {tampered > 0 && (
                <Text style={[styles.small, { color: colors.danger }]}>
                  {tampered} {tampered === 1 ? 'intrare nu trece' : 'intrări nu trec'} verificarea: fișierul a fost modificat.
                </Text>
              )}
            </Surface>
            <View style={styles.toggle}>
              {[
                { v: false, label: 'Tu vezi', icon: 'eye-outline' as const },
                { v: true, label: 'Pe disc', icon: 'document-lock-outline' as const },
              ].map((o) => (
                <Pressable
                  key={o.label}
                  accessibilityRole="button"
                  accessibilityState={{ selected: raw === o.v }}
                  onPress={() => setRaw(o.v)}
                  style={[styles.toggleBtn, raw === o.v && styles.toggleOn]}>
                  <Ionicons name={o.icon} size={14} color={raw === o.v ? colors.onAction : colors.textMuted} />
                  <Text style={[styles.toggleText, raw === o.v && { color: colors.onAction }]}>{o.label}</Text>
                </Pressable>
              ))}
            </View>
          </View>
        }
        renderItem={({ item }) => (
          <Animated.View entering={FadeIn}>
            {raw ? (
              <Text style={styles.cipher} numberOfLines={2}>
                {item.raw}
              </Text>
            ) : (
              <Surface style={[styles.entry, item.tampered && { borderColor: colors.danger }]}>
                <Ionicons
                  name={item.tampered ? 'warning-outline' : 'checkmark-circle-outline'}
                  size={16}
                  color={item.tampered ? colors.danger : colors.success}
                />
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={styles.action}>{item.action}</Text>
                  {!!item.detail && <Text style={styles.small}>{item.detail}</Text>}
                </View>
                {!!item.ts && (
                  <View style={{ alignItems: 'flex-end' }}>
                    <Text style={styles.small}>{formatAgo(item.ts)}</Text>
                    <Text style={styles.time}>
                      {new Date(item.ts).toLocaleTimeString('ro-RO', { hour: '2-digit', minute: '2-digit' })}
                    </Text>
                  </View>
                )}
              </Surface>
            )}
          </Animated.View>
        )}
        ListEmptyComponent={
          entries ? (
            <View style={styles.empty}>
              <Spider size={80} mood="idle" />
              <Text style={styles.small}>Nicio acțiune încă. Ce faci în aplicație apare aici, criptat.</Text>
            </View>
          ) : undefined
        }
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  list: { padding: spacing.lg, gap: 8 },
  head: { padding: spacing.lg, gap: 6 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  headTitle: { color: colors.text, fontSize: 15, fontWeight: '700' },
  small: { color: colors.textMuted, fontSize: 11.5, lineHeight: 16 },
  toggle: {
    flexDirection: 'row',
    padding: 3,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  toggleBtn: { flex: 1, height: 36, borderRadius: radius.sm, flexDirection: 'row', gap: 6, alignItems: 'center', justifyContent: 'center' },
  toggleOn: { backgroundColor: colors.action },
  toggleText: { color: colors.textMuted, fontSize: 12.5, fontWeight: '700' },
  entry: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12 },
  action: { color: colors.text, fontSize: 13.5, fontWeight: '600' },
  time: { color: colors.textFaint, fontSize: 10.5 },
  cipher: { color: colors.accent, fontFamily: 'monospace', fontSize: 11, lineHeight: 15, paddingVertical: 4 },
  empty: { alignItems: 'center', gap: 8, paddingTop: 40 },
});
