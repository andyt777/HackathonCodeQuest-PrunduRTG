import { useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { StyleSheet, View } from 'react-native';

import { DEMO_PERSONAS } from '@/api/mock/client';
import { Avatar } from '@/components/Avatar';
import { Button } from '@/components/Button';
import { PlaceholderScreen } from '@/components/PlaceholderScreen';
import { Chip } from '@/components/ui/Chip';
import { Surface } from '@/components/ui/Surface';
import { Text } from '@/components/ui/Text';
import { useSession } from '@/store/session';
import { colors, spacing } from '@/theme';

export default function SettingsScreen() {
  const signOut = useSession((s) => s.signOut);
  const personaId = useSession((s) => s.personaId);
  const switchPersona = useSession((s) => s.switchPersona);
  const qc = useQueryClient();
  const current = DEMO_PERSONAS.find((u) => u.id === personaId) ?? DEMO_PERSONAS[0];

  return (
    <PlaceholderScreen
      stage="E2 · E7"
      title="Setări"
      description="Amprenta cheii + cod QR, biometrie pornită/oprită, jurnalul local, ultima sincronizare.">
      {/* Demo persona switcher: role-based screens without a backend (removed when E1 lands). */}
      <Surface style={styles.card}>
        <View style={styles.head}>
          <Avatar user={current} size={40} />
          <View>
            <Text style={styles.label}>Demo · ești acum</Text>
            <Text style={styles.name}>{current.name}</Text>
          </View>
        </View>
        <View style={styles.chips}>
          {DEMO_PERSONAS.map((u) => (
            <Chip
              key={u.id}
              label={u.name.split(' ')[0]}
              selected={u.id === personaId}
              onPress={() => {
                switchPersona(u.id);
                qc.clear();
                router.navigate('/home');
              }}
            />
          ))}
        </View>
      </Surface>
      <Button label="Deconectare" variant="secondary" onPress={signOut} />
    </PlaceholderScreen>
  );
}

const styles = StyleSheet.create({
  card: { padding: spacing.lg, gap: spacing.md },
  head: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  label: { color: colors.textMuted, fontSize: 11.5 },
  name: { color: colors.text, fontSize: 16, fontWeight: '600' },
  chips: { flexDirection: 'row', gap: 6 },
});
