import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useLocalSearchParams } from 'expo-router';
import { ScrollView, StyleSheet, View } from 'react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';

import { useTeamWeb } from '@/api/hooks';
import { Avatar } from '@/components/Avatar';
import { Button } from '@/components/Button';
import { Spider } from '@/components/mascot/Spider';
import { Screen } from '@/components/ui/Screen';
import { Surface } from '@/components/ui/Surface';
import { Text } from '@/components/ui/Text';
import { classificationLabel } from '@/lib/labels';
import { classificationColor, colors, radius, spacing } from '@/theme';

/** Profil coleg / agent (§14.4): load, approval rate, skills, clearance and the key fingerprint. */
export function ProfileScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data: web, isPending } = useTeamWeb();
  const node = web?.nodes.find((n) => n.user.id === id);

  if (isPending) return <Screen noTopInset>{null}</Screen>;
  if (!node)
    return (
      <Screen noTopInset style={styles.missing}>
        <Spider size={72} mood="idle" />
        <Text style={styles.muted}>Colegul nu mai e în echipă.</Text>
      </Screen>
    );

  const { user } = node;
  const isAgent = user.type === 'agent';
  const delegations = (web?.edges ?? []).filter((e) => e.from === user.id || e.to === user.id).reduce((s, e) => s + e.count, 0);

  return (
    <Screen noTopInset>
      <ScrollView contentContainerStyle={styles.content}>
        <Animated.View entering={FadeInDown} style={styles.hero}>
          <Avatar user={user} size={84} />
          <Text style={styles.name}>{user.name}</Text>
          <View style={styles.row}>
            <View style={[styles.pill, { borderColor: classificationColor[user.clearance] }]}>
              <Ionicons name="shield-outline" size={12} color={classificationColor[user.clearance]} />
              <Text style={[styles.pillText, { color: classificationColor[user.clearance] }]}>
                {classificationLabel[user.clearance]}
              </Text>
            </View>
            <View style={styles.pill}>
              <Ionicons name={isAgent ? 'hardware-chip-outline' : 'person-outline'} size={12} color={colors.textMuted} />
              <Text style={[styles.pillText, { color: colors.textMuted }]}>{isAgent ? 'Agent AI' : 'Om'}</Text>
            </View>
          </View>
        </Animated.View>

        <Animated.View entering={FadeInDown.delay(70)} style={styles.stats}>
          <Stat label="Taskuri active" value={String(node.activeTasks)} />
          <Stat label="Aprobare" value={`${Math.round(node.approvalRate * 100)}%`} />
          <Stat label="Fire de delegare" value={String(delegations)} />
        </Animated.View>

        <Animated.View entering={FadeInDown.delay(140)}>
          <Surface style={styles.card}>
            <Text style={styles.cardTitle}>Încărcare</Text>
            <View style={styles.bar}>
              <View style={[styles.fill, { width: `${Math.round(node.load * 100)}%` }, node.load > 0.75 && { backgroundColor: colors.warning }]} />
            </View>
            <Text style={styles.muted}>{node.load > 0.75 ? 'Aproape plin' : node.load > 0.4 ? 'Ocupat moderat' : 'Are loc de taskuri noi'}</Text>
          </Surface>
        </Animated.View>

        <Animated.View entering={FadeInDown.delay(210)}>
          <Surface style={styles.card}>
            <Text style={styles.cardTitle}>Competențe</Text>
            <View style={styles.skills}>
              {node.skills.length === 0 && <Text style={styles.muted}>Nicio competență declarată.</Text>}
              {node.skills.map((s) => (
                <View key={s} style={styles.skill}>
                  <Text style={styles.skillText}>{s}</Text>
                </View>
              ))}
            </View>
          </Surface>
        </Animated.View>

        <Animated.View entering={FadeInDown.delay(280)}>
          <Surface style={styles.card}>
            <View style={styles.row}>
              <Ionicons name="key-outline" size={15} color={colors.accent} />
              <Text style={styles.cardTitle}>Amprenta cheii publice</Text>
            </View>
            <Text style={styles.fp}>{node.fingerprint}</Text>
            <View style={styles.row}>
              <Ionicons
                name={node.verified ? 'checkmark-circle' : 'help-circle-outline'}
                size={15}
                color={node.verified ? colors.success : colors.textMuted}
              />
              <Text style={styles.muted}>
                {node.verified ? 'Verificată față în față' : 'Neverificată: compară amprenta cu colegul'}
              </Text>
            </View>
          </Surface>
        </Animated.View>

        <Button label="Vezi pe Pânză" variant="secondary" onPress={() => router.push('/panza')} />
      </ScrollView>
    </Screen>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <Surface style={styles.stat}>
      <Text style={styles.statValue}>{value}</Text>
      <Text style={styles.muted}>{label}</Text>
    </Surface>
  );
}

const styles = StyleSheet.create({
  content: { padding: spacing.lg, gap: spacing.md, paddingBottom: 40 },
  missing: { alignItems: 'center', justifyContent: 'center', gap: 10 },
  hero: { alignItems: 'center', gap: 8, paddingVertical: spacing.md },
  name: { color: colors.text, fontSize: 22, fontWeight: '800' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    borderRadius: radius.pill,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  pillText: { fontSize: 12, fontWeight: '700' },
  stats: { flexDirection: 'row', gap: 10 },
  stat: { flex: 1, alignItems: 'center', paddingVertical: 14, gap: 2 },
  statValue: { color: colors.text, fontSize: 20, fontWeight: '800' },
  card: { padding: 16, gap: 10 },
  cardTitle: { color: colors.text, fontSize: 14, fontWeight: '700' },
  bar: { height: 8, borderRadius: 4, backgroundColor: colors.surfaceHigh, overflow: 'hidden' },
  fill: { height: '100%', borderRadius: 4, backgroundColor: colors.action },
  skills: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  skill: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: radius.pill, backgroundColor: colors.surfaceHigh },
  skillText: { color: colors.text, fontSize: 12.5 },
  fp: { color: colors.accent, fontSize: 18, fontWeight: '700', letterSpacing: 1.5, fontFamily: 'monospace' },
  muted: { color: colors.textMuted, fontSize: 12 },
});
