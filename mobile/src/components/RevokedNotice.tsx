import Ionicons from '@expo/vector-icons/Ionicons';
import { StyleSheet, View } from 'react-native';
import Animated, { FadeIn, ZoomIn } from 'react-native-reanimated';

import { Button } from '@/components/Button';
import { Spider } from '@/components/mascot/Spider';
import { Screen } from '@/components/ui/Screen';
import { Text } from '@/components/ui/Text';
import { colors, spacing } from '@/theme';

/**
 * Blocking screen after a device revocation (§10): the session is over and the phone has already
 * wiped its keys, cache and local log. The only way on is signing in again.
 */
export function RevokedNotice({ message, onContinue }: { message: string; onContinue: () => void }) {
  return (
    <Screen style={styles.root}>
      <Animated.View entering={FadeIn.duration(500)} style={styles.center}>
        <Spider size={110} mood="worried" thread />
        <Animated.View entering={ZoomIn.delay(350).springify().damping(10)} style={styles.stamp}>
          <Text style={styles.stampText}>REVOCAT</Text>
        </Animated.View>
        <Text style={styles.title}>{message}</Text>
        <View style={styles.list}>
          {['Cheile private au fost șterse de pe acest telefon', 'Taskurile din cache și jurnalul local au fost șterse', 'Sesiunea a fost închisă pe server'].map(
            (l) => (
              <View key={l} style={styles.row}>
                <Ionicons name="checkmark-circle" size={16} color={colors.textMuted} />
                <Text style={styles.item}>{l}</Text>
              </View>
            ),
          )}
        </View>
      </Animated.View>
      <Button label="Autentifică-te din nou" onPress={onContinue} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  root: { padding: spacing.xl, justifyContent: 'space-between' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.lg },
  stamp: {
    borderWidth: 3,
    borderColor: colors.danger,
    borderRadius: 10,
    paddingHorizontal: 16,
    paddingVertical: 6,
    transform: [{ rotate: '-8deg' }],
  },
  stampText: { color: colors.danger, fontSize: 26, fontWeight: '800', letterSpacing: 3 },
  title: { color: colors.text, fontSize: 19, fontWeight: '700', textAlign: 'center' },
  list: { gap: 8, alignSelf: 'stretch' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  item: { color: colors.textMuted, fontSize: 13 },
});
