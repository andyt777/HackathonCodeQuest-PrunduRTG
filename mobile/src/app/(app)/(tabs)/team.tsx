import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useState } from 'react';
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useMe, useTasks, useTeamWeb } from '@/api/hooks';
import type { WebNode } from '@/api/types';
import { Avatar } from '@/components/Avatar';
import { Spider } from '@/components/mascot/Spider';
import { classificationLabel } from '@/lib/labels';
import { colors, spacing } from '@/theme';

type Filter = 'all' | 'human' | 'agent';
const FILTERS: { key: Filter; label: string }[] = [
  { key: 'all', label: 'Toți' },
  { key: 'human', label: 'Oameni' },
  { key: 'agent', label: 'Agenți' },
];

/** Echipă (§14.4): members and agents with load, skills and approval rate; indicators; devices. */
export default function TeamScreen() {
  const { data: web, isPending } = useTeamWeb();
  const overdueTasks = useTasks('overdue').data;
  const [filter, setFilter] = useState<Filter>('all');
  const meId = useMe().data?.id;

  const nodes = (web?.nodes ?? []).filter((n) => n.user.role !== 'manager');
  const shown = nodes.filter((n) => filter === 'all' || n.user.type === filter);
  const humans = nodes.filter((n) => n.user.type === 'human').length;
  const active = nodes.reduce((s, n) => s + n.activeTasks, 0);
  const agents = nodes.filter((n) => n.user.type === 'agent');
  const agentRate = agents.length ? agents.reduce((s, n) => s + n.approvalRate, 0) / agents.length : null;
  const overdue = overdueTasks?.length;

  return (
    <SafeAreaView style={styles.root} edges={['top']}>
      <FlatList
        data={shown}
        keyExtractor={(n) => n.user.id}
        contentContainerStyle={styles.list}
        ListHeaderComponent={
          <View style={{ gap: spacing.md }}>
            <View style={styles.header}>
              <View>
                <Text style={styles.eyebrow}>
                  {humans} oameni · {agents.length} agenți · grup Juridic
                </Text>
                <Text style={styles.title}>Echipa ta</Text>
              </View>
              <Pressable
                accessibilityRole="button"
                onPress={() => router.push('/devices')}
                style={styles.devices}>
                <Ionicons name="phone-portrait-outline" size={15} color={colors.text} />
                <Text style={styles.devicesText}>Dispozitive</Text>
              </Pressable>
            </View>
            <View style={styles.tiles}>
              <Tile value={`${active}`} label="Taskuri active" />
              <Tile value={agentRate === null ? '–' : `${Math.round(agentRate * 100)}%`} label="Aprobare agenți" />
              <Tile value={overdue === undefined ? '–' : `${overdue}`} label="Întârziate" gold={!!overdue} />
            </View>
            <Text style={styles.demo}>Date demonstrative · calculate din taskurile sintetice</Text>
            <View style={styles.seg}>
              {FILTERS.map((f) => (
                <Pressable
                  key={f.key}
                  onPress={() => setFilter(f.key)}
                  accessibilityRole="button"
                  accessibilityState={{ selected: filter === f.key }}
                  style={[styles.segBtn, filter === f.key && styles.segOn]}>
                  <Text style={[styles.segText, filter === f.key && styles.segTextOn]}>{f.label}</Text>
                </Pressable>
              ))}
            </View>
          </View>
        }
        ListEmptyComponent={
          isPending ? (
            <View style={styles.skeleton} />
          ) : (
            <View style={styles.empty}>
              <Spider size={80} mood="thinking" />
              <Text style={styles.muted}>Nimeni aici încă.</Text>
            </View>
          )
        }
        renderItem={({ item }) => <MemberCard node={item} isMe={item.user.id === meId} />}
      />
    </SafeAreaView>
  );
}

function MemberCard({ node, isMe }: { node: WebNode; isMe: boolean }) {
  const isAgent = node.user.type === 'agent';
  const load = Math.round(node.load * 100);
  const loadColor = load > 75 ? colors.gold : load > 45 ? colors.accent : colors.success;
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => router.push(isAgent ? `/agent/${node.user.id}` : `/user/${node.user.id}`)}
      style={({ pressed }) => [styles.card, pressed && { opacity: 0.85 }]}>
      <View style={styles.top}>
        <Avatar user={node.user} size={40} ringColor={isAgent ? colors.gold : colors.accent} />
        <View style={{ flex: 1 }}>
          <Text style={styles.name}>
            {node.user.name}
            {isMe ? ' (tu)' : ''}
          </Text>
          <Text style={styles.muted} numberOfLines={1}>
            {isAgent ? 'Agent AI · ' : node.user.role === 'leader' ? 'Lider · ' : ''}
            {node.skills.slice(0, 2).join(', ')}
          </Text>
        </View>
        <View style={styles.badge}>
          <Ionicons name="shield-outline" size={11} color={colors.accent} />
          <Text style={styles.badgeText}>{classificationLabel[node.user.clearance]}</Text>
        </View>
      </View>
      <View style={styles.stats}>
        <Stat value={`${node.activeTasks}`} label="active" />
        <Stat value={`${Math.round(node.approvalRate * 100)}%`} label="aprobate din prima" />
        <View style={styles.key}>
          <Ionicons name="finger-print" size={14} color={node.verified || isMe ? colors.success : colors.textMuted} />
          <Text style={[styles.small, (node.verified || isMe) && { color: colors.success }]}>
            {isMe ? 'cheia ta' : node.verified ? 'cheie verificată' : 'cheie neverificată'}
          </Text>
        </View>
      </View>
      <View style={styles.loadRow}>
        <Text style={styles.small}>Încărcare</Text>
        <View style={styles.loadTrack}>
          <View style={[styles.loadFill, { width: `${load}%`, backgroundColor: loadColor }]} />
        </View>
        <Text style={styles.small}>{load}%</Text>
      </View>
    </Pressable>
  );
}

function Tile({ value, label, gold }: { value: string; label: string; gold?: boolean }) {
  return (
    <View style={styles.tile}>
      <Text style={[styles.tileValue, gold && { color: colors.gold }]}>{value}</Text>
      <Text style={styles.small}>{label}</Text>
    </View>
  );
}

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <View>
      <Text style={styles.statValue}>{value}</Text>
      <Text style={styles.small}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  list: { paddingHorizontal: 22, paddingTop: spacing.md, paddingBottom: spacing.xl, gap: 10 },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' },
  eyebrow: { color: colors.textMuted, fontSize: 12.5 },
  title: { color: colors.text, fontSize: 28, fontWeight: '600', letterSpacing: -0.5, marginTop: 2 },
  devices: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.border,
  },
  devicesText: { color: colors.text, fontSize: 12.5, fontWeight: '600' },
  tiles: { flexDirection: 'row', gap: 8 },
  tile: {
    flex: 1,
    padding: 12,
    borderRadius: 18,
    backgroundColor: 'rgba(255,255,255,0.05)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.07)',
  },
  tileValue: { color: colors.text, fontSize: 20, fontWeight: '600' },
  demo: { color: colors.textMuted, fontSize: 10.5, marginTop: -4 },
  seg: { flexDirection: 'row', height: 36, borderRadius: 12, padding: 3, backgroundColor: 'rgba(255,255,255,0.06)', marginBottom: 2 },
  segBtn: { flex: 1, alignItems: 'center', justifyContent: 'center', borderRadius: 9 },
  segOn: { backgroundColor: colors.text },
  segText: { color: colors.textMuted, fontSize: 12.5, fontWeight: '600' },
  segTextOn: { color: colors.background },
  card: {
    padding: 14,
    borderRadius: 20,
    gap: 12,
    backgroundColor: 'rgba(255,255,255,0.045)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.07)',
  },
  top: { flexDirection: 'row', alignItems: 'center', gap: 11 },
  name: { color: colors.text, fontSize: 14.5, fontWeight: '600' },
  muted: { color: colors.textMuted, fontSize: 11.5, marginTop: 1 },
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    backgroundColor: 'rgba(79,195,247,0.12)',
  },
  badgeText: { color: colors.accent, fontSize: 11, fontWeight: '600' },
  stats: { flexDirection: 'row', alignItems: 'flex-end', gap: 18 },
  statValue: { color: colors.text, fontSize: 15, fontWeight: '600' },
  small: { color: colors.textMuted, fontSize: 11 },
  key: { marginLeft: 'auto', flexDirection: 'row', alignItems: 'center', gap: 5 },
  loadRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  loadTrack: { flex: 1, height: 5, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.08)', overflow: 'hidden' },
  loadFill: { height: '100%', borderRadius: 3 },
  skeleton: { height: 120, borderRadius: 20, backgroundColor: colors.card, opacity: 0.6 },
  empty: { alignItems: 'center', gap: 8, paddingTop: spacing.xl },
});
