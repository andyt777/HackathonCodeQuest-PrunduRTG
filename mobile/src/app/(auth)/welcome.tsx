import Ionicons from '@expo/vector-icons/Ionicons';
import { useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';

import { DEMO_PERSONAS } from '@/api/mock/client';
import { Avatar } from '@/components/Avatar';
import { Button } from '@/components/Button';
import { Spider } from '@/components/mascot/Spider';
import { Screen } from '@/components/ui/Screen';
import { Surface } from '@/components/ui/Surface';
import { Text } from '@/components/ui/Text';
import { ErrorBanner } from '@/components/forms';
import { API_MODE } from '@/config';
import { RevokedNotice } from '@/components/RevokedNotice';
import { useSession } from '@/store/session';
import { colors, spacing } from '@/theme';

const ROLE: Record<string, string> = { leader: 'Lider · grup Juridic', member: 'Membru · Juridic', manager: 'Manager' };

export default function WelcomeScreen() {
  const signInDemo = useSession((s) => s.signInDemo);
  const notice = useSession((s) => s.notice);
  const qc = useQueryClient();

  // Ended by a device revocation: the blocking screen from §10 until the user moves on.
  if (notice && /revocat/i.test(notice)) {
    return <RevokedNotice message={notice} onContinue={() => useSession.setState({ notice: null })} />;
  }

  return (
    <Screen style={styles.root}>
      <View style={styles.hero}>
        <Animated.View entering={FadeInDown.duration(700)} style={styles.spider}>
          <Spider size={92} mood="happy" thread />
        </Animated.View>
        <Text style={styles.brand}>REȚEAUA</Text>
        <Text style={styles.tagline}>Cercul celor care știu</Text>
        <Text style={styles.subtitle}>
          Taskuri pentru oameni și agenți AI, criptate end-to-end. Doar cine are cheia poate citi.
        </Text>
      </View>

      <View style={styles.actions}>
        <ErrorBanner message={notice} />
        <Button label="Creează cont" onPress={() => router.push('/register')} />
        <Button label="Am deja cont" variant="secondary" onPress={() => router.push('/login')} />

        {/* Mock mode only (EXPO_PUBLIC_API_MODE=mock): synthetic personas, no backend. */}
        {API_MODE === 'mock' ? (
        <Surface style={styles.demo}>
          <View style={styles.demoHead}>
            <Ionicons name="flask-outline" size={14} color={colors.textMuted} />
            <Text style={styles.demoTitle}>Demo fără server · intră ca</Text>
          </View>
          {DEMO_PERSONAS.map((u) => (
            <Pressable
              key={u.id}
              accessibilityRole="button"
              accessibilityLabel={`Intră ca ${u.name}`}
              onPress={() => {
                qc.clear();
                signInDemo(u.id);
              }}
              style={({ pressed }) => [styles.persona, pressed && { backgroundColor: colors.surfaceHigh }]}>
              <Avatar user={u} size={36} />
              <View style={{ flex: 1 }}>
                <Text style={styles.personaName}>{u.name}</Text>
                <Text style={styles.personaRole}>{ROLE[u.role]}</Text>
              </View>
              <Ionicons name="chevron-forward" size={16} color={colors.textMuted} />
            </Pressable>
          ))}
        </Surface>
        ) : null}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  root: { paddingHorizontal: spacing.xl, justifyContent: 'space-between' },
  hero: { gap: spacing.sm, marginTop: spacing.md },
  spider: { alignSelf: 'flex-start', marginLeft: -8, marginBottom: spacing.sm },
  brand: { color: colors.text, fontSize: 40, fontWeight: '800', letterSpacing: 3 },
  tagline: { color: colors.accent, fontSize: 16, fontWeight: '600' },
  subtitle: { color: colors.textMuted, fontSize: 14, lineHeight: 21, maxWidth: 340 },
  actions: { gap: spacing.md, marginBottom: spacing.xl },
  demo: { padding: 6, marginTop: spacing.sm },
  demoHead: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, paddingTop: 8, paddingBottom: 4 },
  demoTitle: { color: colors.textMuted, fontSize: 11.5, fontWeight: '600' },
  persona: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 10, borderRadius: 14 },
  personaName: { color: colors.text, fontSize: 14, fontWeight: '600' },
  personaRole: { color: colors.textMuted, fontSize: 11.5, marginTop: 1 },
});
