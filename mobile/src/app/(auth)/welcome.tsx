import { router } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Text } from '@/components/ui/Text';
import { Button } from '@/components/Button';
import { useSession } from '@/store/session';
import { colors, spacing, typography } from '@/theme';

export default function WelcomeScreen() {
  const signInDemo = useSession((s) => s.signInDemo);

  return (
    <SafeAreaView style={styles.root}>
      <View style={styles.hero}>
        <Text style={styles.brand}>REȚEAUA</Text>
        <Text style={styles.tagline}>Cercul celor care știu</Text>
        <Text style={styles.subtitle}>
          Taskuri pentru oameni și agenți AI, criptate end-to-end. Doar cine are cheia poate citi.
        </Text>
      </View>
      <View style={styles.actions}>
        <Button label="Creează cont" onPress={() => router.push('/register')} />
        <Button label="Am deja cont" variant="secondary" onPress={() => router.push('/login')} />
        {/* E0 only: enter the app without a backend to check navigation. Removed in E1. */}
        <Text style={styles.devLink} onPress={signInDemo}>
          Intră fără cont (doar pentru dezvoltare)
        </Text>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background, padding: spacing.xl, justifyContent: 'space-between' },
  hero: { marginTop: spacing.xl * 3, gap: spacing.md },
  brand: { color: colors.accent, fontSize: 34, fontWeight: '800', letterSpacing: 4 },
  tagline: { color: colors.gold, fontSize: typography.subtitle, fontWeight: '600' },
  subtitle: { color: colors.textMuted, fontSize: typography.body, lineHeight: 21 },
  actions: { gap: spacing.md, marginBottom: spacing.lg },
  devLink: { color: colors.textMuted, fontSize: typography.label, textAlign: 'center', marginTop: spacing.sm },
});
