import Ionicons from '@expo/vector-icons/Ionicons';
import * as Haptics from 'expo-haptics';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import Animated, { FadeIn, FadeInDown, FadeOut, LinearTransition } from 'react-native-reanimated';

import { useAddGroupMember, useCreateGroup, useDirectory, useGroupList, useMe, useRemoveGroupMember } from '@/api/hooks';
import type { GroupInfo, UserSummary } from '@/api/types';
import { Avatar } from '@/components/Avatar';
import { Button } from '@/components/Button';
import { Spider } from '@/components/mascot/Spider';
import { useToast } from '@/components/Toast';
import { Screen } from '@/components/ui/Screen';
import { Surface } from '@/components/ui/Surface';
import { Text } from '@/components/ui/Text';
import { classificationLabel } from '@/lib/labels';
import { classificationColor, colors, radius, spacing } from '@/theme';

/**
 * Grupuri (§6): teams of people and AI agents. The manager creates a team and names its leader;
 * the manager or the leader adds and removes members and agents. Membership decides who a leader
 * can delegate to, so every change refreshes tasks, the web and the team view.
 */
export default function GroupsScreen() {
  const me = useMe().data;
  const { data: groups, isPending } = useGroupList();
  const directory = useDirectory().data ?? [];
  const toast = useToast();
  const [creating, setCreating] = useState(false);
  const isManager = me?.role === 'manager';

  return (
    <Screen noTopInset>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Text style={styles.lead}>
          Un lider deleagă doar în grupurile lui. Agenții AI din grup pot primi taskuri ca oricare membru, în limita
          clearance-ului lor.
        </Text>

        {isManager && !creating && (
          <Button label="+ Grup nou" onPress={() => setCreating(true)} />
        )}
        {creating && (
          <NewGroup
            directory={directory}
            onDone={(name) => {
              setCreating(false);
              if (name) toast.show(`Grupul ${name} a fost creat`, 'people-outline');
            }}
            onError={(m) => toast.show(m, 'alert-circle-outline')}
          />
        )}

        {(groups ?? []).map((g, i) => (
          <Animated.View key={g.id} entering={FadeInDown.delay(i * 60)} layout={LinearTransition}>
            <GroupCard
              group={g}
              directory={directory}
              canManage={!!me && (isManager || me.id === g.leaderId)}
              isManager={isManager}
              onToast={(m, icon) => toast.show(m, icon)}
            />
          </Animated.View>
        ))}

        {!isPending && (groups ?? []).length === 0 && (
          <View style={styles.empty}>
            <Spider size={72} mood="idle" />
            <Text style={styles.muted}>{isManager ? 'Niciun grup încă. Creează primul.' : 'Nu faci parte din niciun grup.'}</Text>
          </View>
        )}
      </ScrollView>
      {toast.element}
    </Screen>
  );
}

function GroupCard({
  group,
  directory,
  canManage,
  isManager,
  onToast,
}: {
  group: GroupInfo;
  directory: UserSummary[];
  canManage: boolean;
  isManager: boolean;
  onToast: (m: string, icon: 'person-add-outline' | 'person-remove-outline' | 'alert-circle-outline') => void;
}) {
  const add = useAddGroupMember();
  const remove = useRemoveGroupMember();
  const [adding, setAdding] = useState(false);
  const [confirming, setConfirming] = useState<string | null>(null);

  const leader = group.members.find((m) => m.inGroup === 'leader')?.user;
  const people = group.members.filter((m) => m.user.type === 'human');
  const agents = group.members.filter((m) => m.user.type === 'agent');
  const inGroup = new Set(group.members.map((m) => m.user.id));
  // A leader may recruit only ordinary members and agents (the server enforces it too).
  const candidates = directory.filter((u) => !inGroup.has(u.id) && (isManager || u.role === 'member' || u.role === 'agent'));

  const onAdd = (u: UserSummary) =>
    add.mutate(
      { groupId: group.id, userId: u.id, name: u.name },
      {
        onSuccess: () => {
          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
          onToast(`${u.name} a intrat în ${group.name}`, 'person-add-outline');
        },
        onError: (e) => onToast(e.message, 'alert-circle-outline'),
      },
    );

  const onRemove = (u: UserSummary) => {
    if (confirming !== u.id) {
      Haptics.selectionAsync();
      setConfirming(u.id);
      return;
    }
    remove.mutate(
      { groupId: group.id, userId: u.id, name: u.name },
      {
        onSuccess: () => {
          setConfirming(null);
          onToast(`${u.name} a ieșit din ${group.name}`, 'person-remove-outline');
        },
        onError: (e) => {
          setConfirming(null);
          onToast(e.message, 'alert-circle-outline');
        },
      },
    );
  };

  const row = (u: UserSummary, isLeader: boolean) => (
    <Animated.View key={u.id} entering={FadeIn} exiting={FadeOut} layout={LinearTransition} style={styles.member}>
      <Avatar user={u} size={34} />
      <View style={{ flex: 1 }}>
        <Text style={styles.memberName}>{u.name}</Text>
        <Text style={[styles.small, { color: classificationColor[u.clearance] }]}>
          {isLeader ? 'lider · ' : ''}
          {classificationLabel[u.clearance]}
        </Text>
      </View>
      {canManage && !isLeader && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Scoate ${u.name} din grup`}
          hitSlop={8}
          onPress={() => onRemove(u)}
          style={[styles.remove, confirming === u.id && styles.removeConfirm]}>
          {confirming === u.id ? (
            <Text style={styles.removeText}>Scoate?</Text>
          ) : (
            <Ionicons name="close" size={15} color={colors.textMuted} />
          )}
        </Pressable>
      )}
    </Animated.View>
  );

  return (
    <Surface style={styles.card}>
      <View style={styles.cardHead}>
        <View style={styles.groupIcon}>
          <Ionicons name="people" size={18} color={colors.accent} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={styles.groupName}>{group.name}</Text>
          <Text style={styles.small}>
            lider {leader?.name.split(' ')[0] ?? '–'} · {people.length} {people.length === 1 ? 'om' : 'oameni'} · {agents.length}{' '}
            {agents.length === 1 ? 'agent' : 'agenți'}
          </Text>
        </View>
      </View>

      <Text style={styles.section}>Oameni</Text>
      {people.map((m) => row(m.user, m.inGroup === 'leader'))}

      <View style={styles.sectionRow}>
        <Ionicons name="hardware-chip-outline" size={13} color={colors.textMuted} />
        <Text style={styles.section}>Agenți AI</Text>
      </View>
      {agents.length === 0 && <Text style={styles.small}>Niciun agent în echipă.</Text>}
      {agents.map((m) => row(m.user, false))}

      {canManage &&
        (adding ? (
          <Animated.View entering={FadeInDown} style={styles.picker}>
            <Picker title="Adaugă oameni" users={candidates.filter((u) => u.type === 'human')} onPick={onAdd} busy={add.isPending} />
            <Picker title="Adaugă agenți AI" users={candidates.filter((u) => u.type === 'agent')} onPick={onAdd} busy={add.isPending} />
            <Button label="Gata" variant="secondary" onPress={() => setAdding(false)} />
          </Animated.View>
        ) : (
          <Pressable accessibilityRole="button" onPress={() => setAdding(true)} style={styles.addBtn}>
            <Ionicons name="person-add-outline" size={15} color={colors.text} />
            <Text style={styles.addText}>Adaugă membri sau agenți</Text>
          </Pressable>
        ))}
    </Surface>
  );
}

function Picker({
  title,
  users,
  onPick,
  busy,
  selected,
}: {
  title: string;
  users: UserSummary[];
  onPick: (u: UserSummary) => void;
  busy?: boolean;
  selected?: Set<string>;
}) {
  return (
    <View style={{ gap: 8 }}>
      <Text style={styles.section}>{title}</Text>
      {users.length === 0 ? (
        <Text style={styles.small}>Toți sunt deja în grup.</Text>
      ) : (
        <View style={styles.chips}>
          {users.map((u) => {
            const on = selected?.has(u.id);
            return (
              <Pressable
                key={u.id}
                accessibilityRole="button"
                accessibilityLabel={`${title}: ${u.name}`}
                disabled={busy}
                onPress={() => onPick(u)}
                style={[styles.chip, on && styles.chipOn]}>
                <Avatar user={u} size={22} />
                <Text style={[styles.chipText, on && { color: colors.onAction }]}>{u.name.split(' ')[0]}</Text>
                {u.type === 'agent' && <Ionicons name="hardware-chip-outline" size={12} color={on ? colors.onAction : colors.textMuted} />}
              </Pressable>
            );
          })}
        </View>
      )}
    </View>
  );
}

function NewGroup({
  directory,
  onDone,
  onError,
}: {
  directory: UserSummary[];
  onDone: (name?: string) => void;
  onError: (m: string) => void;
}) {
  const create = useCreateGroup();
  const [name, setName] = useState('');
  const [leaderId, setLeaderId] = useState<string | null>(null);
  const [members, setMembers] = useState<Set<string>>(new Set());
  const humans = directory.filter((u) => u.type === 'human' && u.role !== 'manager');
  const toggle = (u: UserSummary) =>
    setMembers((s) => {
      const n = new Set(s);
      if (n.has(u.id)) n.delete(u.id);
      else n.add(u.id);
      return n;
    });
  const ready = name.trim().length >= 2 && !!leaderId;

  return (
    <Animated.View entering={FadeInDown}>
      <Surface style={styles.card}>
        <Text style={styles.groupName}>Grup nou</Text>
        <TextInput
          value={name}
          onChangeText={setName}
          placeholder="Numele grupului, ex. Achiziții"
          placeholderTextColor={colors.textMuted}
          style={styles.input}
        />
        <Picker
          title="Lider (un om)"
          users={humans}
          onPick={(u) => setLeaderId(u.id)}
          selected={new Set(leaderId ? [leaderId] : [])}
        />
        <Picker
          title="Membri"
          users={humans.filter((u) => u.id !== leaderId)}
          onPick={toggle}
          selected={members}
        />
        <Picker title="Agenți AI" users={directory.filter((u) => u.type === 'agent')} onPick={toggle} selected={members} />
        <View style={styles.formRow}>
          <View style={{ flex: 1 }}>
            <Button label="Renunță" variant="secondary" onPress={() => onDone()} />
          </View>
          <View style={{ flex: 1 }}>
            <Button
              label={create.isPending ? 'Se creează…' : 'Creează'}
              onPress={() => {
                if (!ready) return onError(leaderId ? 'Scrie un nume de cel puțin 2 litere.' : 'Alege liderul grupului.');
                if (create.isPending) return;
                create.mutate(
                  { name: name.trim(), leaderId: leaderId!, memberIds: [...members].filter((id) => id !== leaderId) },
                  { onSuccess: () => onDone(name.trim()), onError: (e) => onError(e.message) },
                );
              }}
            />
          </View>
        </View>
      </Surface>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  content: { padding: spacing.lg, gap: spacing.md, paddingBottom: 48 },
  lead: { color: colors.textMuted, fontSize: 12.5, lineHeight: 18 },
  card: { padding: 16, gap: 10 },
  cardHead: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 2 },
  groupIcon: {
    width: 38,
    height: 38,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.accentSoft,
  },
  groupName: { color: colors.text, fontSize: 17, fontWeight: '800' },
  section: { color: colors.textMuted, fontSize: 11.5, fontWeight: '700', letterSpacing: 0.6, textTransform: 'uppercase' },
  sectionRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 4 },
  member: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  memberName: { color: colors.text, fontSize: 14, fontWeight: '600' },
  small: { color: colors.textMuted, fontSize: 11.5 },
  muted: { color: colors.textMuted, fontSize: 12.5 },
  remove: {
    minWidth: 30,
    height: 30,
    paddingHorizontal: 8,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surfaceHigh,
  },
  removeConfirm: { backgroundColor: colors.danger },
  removeText: { color: colors.text, fontSize: 12, fontWeight: '700' },
  addBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    height: 42,
    marginTop: 4,
    borderRadius: radius.button,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: colors.borderStrong,
  },
  addText: { color: colors.text, fontSize: 13, fontWeight: '700' },
  picker: { gap: 12, marginTop: 4 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingLeft: 4,
    paddingRight: 10,
    paddingVertical: 4,
    borderRadius: radius.pill,
    backgroundColor: colors.surfaceHigh,
    borderWidth: 1,
    borderColor: colors.border,
  },
  chipOn: { backgroundColor: colors.action, borderColor: colors.action },
  chipText: { color: colors.text, fontSize: 12.5, fontWeight: '600' },
  input: {
    height: 46,
    borderRadius: radius.md,
    paddingHorizontal: 12,
    color: colors.text,
    fontFamily: 'Manrope_500Medium',
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.borderStrong,
  },
  formRow: { flexDirection: 'row', gap: 10, marginTop: 4 },
  empty: { alignItems: 'center', gap: 8, paddingTop: 40 },
});
