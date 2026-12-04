import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { useGroups, type DirectoryEntry, type GroupDto } from '@/account/groups';
import { CLASSIFICATION_LABEL, ROLE_LABEL, useProfile } from '@/account/profile';
import { api, errorMessage } from '@/api/client';
import { Button } from '@/components/Button';
import { Card, Chips, ErrorBanner, Field, MultiChips } from '@/components/ui';
import { useSession } from '@/store/session';
import { colors, spacing, typography } from '@/theme';

/** Team: groups and their members. Managers create groups; leaders manage their members.
 *  Workload, indicators and the agents' badges are added in E11/E8. */
export default function TeamScreen() {
  const profile = useProfile();
  const userId = useSession((s) => s.userId);
  const { groups, error: loadError, reload } = useGroups();
  const [directory, setDirectory] = useState<DirectoryEntry[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const isManager = profile?.role === 'manager';
  const canManage = (g: GroupDto) => isManager || g.leader_id === userId;

  useFocusEffect(
    useCallback(() => {
      void reload();
    }, [reload]),
  );

  useEffect(() => {
    if (profile && profile.role !== 'member') {
      api<DirectoryEntry[]>('/users').then(setDirectory).catch(() => {});
    }
  }, [profile]);

  async function addMember(group: GroupDto, uid: string) {
    try {
      await api(`/groups/${group.id}/members`, { method: 'POST', body: { user_id: uid } });
      await reload();
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  async function removeMember(group: GroupDto, uid: string) {
    try {
      await api(`/groups/${group.id}/members/${uid}`, { method: 'DELETE' });
      await reload();
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  return (
    <ScrollView style={styles.root} contentContainerStyle={styles.content}>
      <ErrorBanner message={error ?? (loadError ? errorMessage(loadError) : null)} />
      {isManager && !creating ? <Button label="Grup nou" onPress={() => setCreating(true)} /> : null}
      {creating ? (
        <NewGroupForm
          directory={directory}
          onDone={async () => {
            setCreating(false);
            await reload();
          }}
          onCancel={() => setCreating(false)}
        />
      ) : null}

      {groups?.length === 0 ? (
        <Text style={styles.muted}>{isManager ? 'Nu există grupuri. Creează primul grup.' : 'Nu faci parte din niciun grup.'}</Text>
      ) : null}

      {groups?.map((g) => {
        const memberIds = new Set(g.members.map((m) => m.user_id));
        const candidates = directory.filter((u) => !memberIds.has(u.id) && u.status === 'active');
        return (
          <Card key={g.id}>
            <Text style={styles.title}>{g.name}</Text>
            {g.members.map((m) => (
              <View key={m.user_id} style={styles.member}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.body}>
                    {m.name}
                    {m.role_in_group === 'leader' ? '  ★ lider' : ''}
                    {m.type === 'agent' ? '  · agent AI' : ''}
                  </Text>
                  <Text style={styles.meta}>
                    {ROLE_LABEL[m.role as keyof typeof ROLE_LABEL] ?? m.role} · clearance {CLASSIFICATION_LABEL[m.clearance]}
                  </Text>
                </View>
                {canManage(g) && m.role_in_group !== 'leader' ? (
                  <Text style={styles.remove} onPress={() => void removeMember(g, m.user_id)}>
                    Scoate
                  </Text>
                ) : null}
              </View>
            ))}
            {canManage(g) && candidates.length ? (
              <>
                <Text style={styles.label}>ADAUGĂ MEMBRU</Text>
                <MultiChips
                  options={candidates.map((u) => ({ value: u.id, label: u.name }))}
                  values={[]}
                  onToggle={(uid) => void addMember(g, uid)}
                />
              </>
            ) : null}
          </Card>
        );
      })}
      {isManager ? (
        <Button label="Dispozitive" variant="secondary" onPress={() => router.push('/devices')} />
      ) : null}
    </ScrollView>
  );
}

function NewGroupForm({
  directory,
  onDone,
  onCancel,
}: {
  directory: DirectoryEntry[];
  onDone: () => Promise<void>;
  onCancel: () => void;
}) {
  const [name, setName] = useState('');
  const [leaderId, setLeaderId] = useState('');
  const [memberIds, setMemberIds] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const humans = directory.filter((u) => u.type === 'human' && u.status === 'active' && u.role !== 'manager');

  async function submit() {
    if (name.trim().length < 2 || !leaderId) {
      setError('Completează numele și alege liderul.');
      return;
    }
    try {
      await api('/groups', { method: 'POST', body: { name: name.trim(), leader_id: leaderId, member_ids: memberIds } });
      await onDone();
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  return (
    <Card>
      <ErrorBanner message={error} />
      <Field label="NUMELE GRUPULUI" value={name} onChangeText={setName} />
      <Text style={styles.label}>LIDER</Text>
      <Chips options={humans.map((u) => ({ value: u.id, label: u.name }))} value={leaderId} onChange={setLeaderId} />
      <Text style={styles.label}>MEMBRI</Text>
      <MultiChips
        options={directory
          .filter((u) => u.id !== leaderId && u.status === 'active' && u.role !== 'manager')
          .map((u) => ({ value: u.id, label: u.type === 'agent' ? `${u.name} (agent)` : u.name }))}
        values={memberIds}
        onToggle={(v) => setMemberIds((ids) => (ids.includes(v) ? ids.filter((x) => x !== v) : [...ids, v]))}
      />
      <Button label="Creează grupul" onPress={() => void submit()} />
      <Button label="Renunță" variant="secondary" onPress={onCancel} />
    </Card>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  content: { padding: spacing.lg, gap: spacing.lg },
  title: { color: colors.text, fontSize: typography.subtitle, fontWeight: '700' },
  body: { color: colors.text, fontSize: typography.body },
  meta: { color: colors.textMuted, fontSize: typography.label },
  label: { color: colors.gold, fontSize: typography.label, fontWeight: '700', marginTop: spacing.sm },
  member: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: spacing.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
  },
  remove: { color: colors.danger, fontSize: typography.label, fontWeight: '700', padding: spacing.sm },
  muted: { color: colors.textMuted, fontSize: typography.body, textAlign: 'center' },
});
