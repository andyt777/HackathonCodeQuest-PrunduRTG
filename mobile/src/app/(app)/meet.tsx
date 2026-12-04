import Ionicons from '@expo/vector-icons/Ionicons';
import { useQueryClient } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { useCallback, useEffect, useRef, useState, type ComponentRef } from 'react';
import { Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import Animated, { FadeIn, FadeInDown } from 'react-native-reanimated';

import { api } from '@/api/client';
import { useDecideSuggestion, useMe, useMeeting, useMeetings, useMeetingSuggestions, useParentOptions, useTeam } from '@/api/hooks';
import type { MeetingSummary, ParentOption, TranscriptLine } from '@/api/types';
import { Spider } from '@/components/mascot/Spider';
import { SuggestionCard } from '@/components/meet/SuggestionCard';
import { useChunkedRecorder, type RecordedChunk } from '@/components/meet/useChunkedRecorder';
import { Waveform } from '@/components/meet/Waveform';
import { useToast } from '@/components/Toast';
import { Chip } from '@/components/ui/Chip';
import { Screen } from '@/components/ui/Screen';
import { ScreenHeader } from '@/components/ui/ScreenHeader';
import { Surface } from '@/components/ui/Surface';
import { Text } from '@/components/ui/Text';
import { colors, radius, spacing } from '@/theme';

type Phase =
  | { kind: 'home' }
  | { kind: 'recording'; meeting: MeetingSummary; parent: ParentOption | null }
  | { kind: 'ending'; meetingId: string; parent: ParentOption | null }
  | { kind: 'review'; meetingId: string; parent: ParentOption | null };

const clock = (ms: number) => {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

/**
 * Ședință (§11, Scrib): the leader records the meeting; every ~15 s a chunk goes to Scrib and
 * comes back transcribed. At the end Scrib proposes tasks; they fall on the spider's threads and
 * the organizer approves (→ a subtask or the Dosar), edits or rejects them.
 */
export default function MeetScreen() {
  const [phase, setPhase] = useState<Phase>({ kind: 'home' });
  const toast = useToast();

  return (
    <Screen>
      {phase.kind === 'home' && (
        <MeetHome
          onStarted={(meeting, parent) => setPhase({ kind: 'recording', meeting, parent })}
          onOpen={(meetingId) => setPhase({ kind: 'review', meetingId, parent: null })}
          toast={toast.show}
        />
      )}
      {phase.kind === 'recording' && (
        <Recording
          meeting={phase.meeting}
          toast={toast.show}
          onEnding={() => setPhase({ kind: 'ending', meetingId: phase.meeting.id, parent: phase.parent })}
          onEnded={() => setPhase({ kind: 'review', meetingId: phase.meeting.id, parent: phase.parent })}
        />
      )}
      {phase.kind === 'ending' && (
        <View style={styles.center}>
          <Spider size={96} mood="thinking" thread />
          <Text style={styles.big}>Scrib extrage taskurile…</Text>
          <Text style={styles.muted}>Rezumat, decizii și cine ce are de făcut.</Text>
        </View>
      )}
      {phase.kind === 'review' && (
        <Review
          meetingId={phase.meetingId}
          initialParent={phase.parent}
          onBack={() => setPhase({ kind: 'home' })}
          toast={toast.show}
        />
      )}
      {toast.element}
    </Screen>
  );
}

// --- 1. Start a meeting + history ----------------------------------------------------------

function MeetHome({
  onStarted,
  onOpen,
  toast,
}: {
  onStarted: (m: MeetingSummary, parent: ParentOption | null) => void;
  onOpen: (id: string) => void;
  toast: (text: string) => void;
}) {
  const me = useMe().data;
  const team = useTeam().data ?? [];
  const parents = useParentOptions().data ?? [];
  const meetings = useMeetings().data ?? [];
  const [title, setTitle] = useState('');
  const [parentId, setParentId] = useState<string | null>(null);
  const [excluded, setExcluded] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const canStart = me?.role === 'leader' || me?.role === 'manager';
  const others = team.filter((u) => u.id !== me?.id);

  const start = async () => {
    setBusy(true);
    try {
      const m = await api.createMeeting({
        title: title.trim() || 'Ședința echipei',
        participantIds: others.filter((u) => !excluded.includes(u.id)).map((u) => u.id),
      });
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      onStarted(m, parents.find((p) => p.id === parentId) ?? null);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Nu am putut porni ședința.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <Pressable accessibilityRole="button" onPress={() => router.back()} style={styles.back}>
        <Ionicons name="chevron-back" size={16} color={colors.text} />
        <Text style={styles.backText}>Acasă</Text>
      </Pressable>
      <ScreenHeader eyebrow="Scrib transcrie, tu decizi" title="Ședință" />
      {canStart && (
        <Surface style={styles.section}>
          <Text style={styles.sectionTitle}>Ședință nouă</Text>
          <TextInput
            value={title}
            onChangeText={setTitle}
            placeholder="ex. Ședința de luni · contracte"
            placeholderTextColor={colors.textMuted}
            maxLength={120}
            style={styles.input}
            accessibilityLabel="Titlul ședinței"
          />
          <Text style={styles.label}>Despre taskul</Text>
          <View style={styles.chips}>
            <Chip label="Niciun task" selected={parentId === null} onPress={() => setParentId(null)} />
            {parents.map((p) => (
              <Chip key={p.id} label={p.title} selected={parentId === p.id} onPress={() => setParentId(p.id)} maxWidth={240} />
            ))}
          </View>
          <Text style={styles.small}>Taskurile aprobate pot deveni subtaskuri ale lui, delegate pe loc.</Text>
          <Text style={styles.label}>Participanți · Scrib potrivește numele rostite cu ei</Text>
          <View style={styles.chips}>
            {others.map((u) => (
              <Chip
                key={u.id}
                label={u.name.split(' ')[0]}
                selected={!excluded.includes(u.id)}
                onPress={() => setExcluded((x) => (x.includes(u.id) ? x.filter((i) => i !== u.id) : [...x, u.id]))}
              />
            ))}
          </View>
          <Pressable
            accessibilityRole="button"
            disabled={busy}
            onPress={start}
            style={({ pressed }) => [styles.primary, (pressed || busy) && { opacity: 0.85 }]}>
            <Ionicons name="mic" size={18} color={colors.onAction} />
            <Text style={styles.primaryText}>{busy ? 'Se pornește…' : 'Pornește înregistrarea'}</Text>
          </Pressable>
          <Text style={styles.small}>
            Audio-ul pleacă la Scrib pe server, e transcris și apoi șters; se păstrează doar textul, criptat.
          </Text>
        </Surface>
      )}

      <Text style={styles.listTitle}>{canStart ? 'Ședințele tale' : 'Ședințele mele'}</Text>
      {meetings.length === 0 && (
        <View style={styles.empty}>
          <Spider size={72} mood="idle" />
          <Text style={styles.muted}>Nicio ședință încă.</Text>
        </View>
      )}
      {meetings.map((m) => (
        <Pressable key={m.id} accessibilityRole="button" onPress={() => onOpen(m.id)}>
          <Surface style={styles.meetingRow}>
            <Ionicons name="mic-outline" size={18} color={colors.textMuted} />
            <View style={{ flex: 1 }}>
              <Text style={styles.rowTitle}>{m.title}</Text>
              <Text style={styles.small}>
                {new Date(m.createdAt).toLocaleDateString('ro-RO', { day: 'numeric', month: 'short' })} ·{' '}
                {clock(m.recordedMs)} · {m.suggestions.approved} aprobate, {m.suggestions.pending} în așteptare
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={16} color={colors.textMuted} />
          </Surface>
        </Pressable>
      ))}
    </ScrollView>
  );
}

// --- 2. Recording ---------------------------------------------------------------------------

function Recording({
  meeting,
  toast,
  onEnding,
  onEnded,
}: {
  meeting: MeetingSummary;
  toast: (text: string) => void;
  onEnding: () => void;
  onEnded: () => void;
}) {
  const qc = useQueryClient();
  const [lines, setLines] = useState<TranscriptLine[]>([]);
  const [pending, setPending] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const chain = useRef<Promise<void>>(Promise.resolve());
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);

  // Chunks go up one at a time, so the transcript stays in order.
  const onChunk = useCallback(
    (c: RecordedChunk) => {
      setPending((n) => n + 1);
      chain.current = chain.current.then(async () => {
        try {
          const r = await api.uploadMeetingChunk(meeting.id, c);
          setLines((l) => [...l, { seq: r.seq, startMs: r.recordedMs - r.durationMs, text: r.text, fromCache: r.fromCache }]);
        } catch (e) {
          toast(e instanceof Error ? e.message : 'Un fragment nu a putut fi trimis.');
        } finally {
          setPending((n) => n - 1);
        }
      });
    },
    [meeting.id, toast],
  );
  const rec = useChunkedRecorder(onChunk);

  useEffect(() => {
    let alive = true;
    rec
      .start()
      .then(() => alive && setStartedAt(Date.now()))
      .catch((e: Error) => toast(e.message));
    return () => {
      alive = false;
    };
    // Start once, when the screen opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!startedAt) return;
    const id = setInterval(() => setElapsed(Date.now() - startedAt), 1000);
    return () => clearInterval(id);
  }, [startedAt]);

  const end = async () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    onEnding();
    try {
      await rec.stop();
      await chain.current;
      await api.endMeeting(meeting.id);
      qc.invalidateQueries({ queryKey: ['meetings'] });
      onEnded();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Ședința nu a putut fi încheiată.');
      onEnded();
    }
  };

  return (
    <View style={{ flex: 1 }}>
      <ScreenHeader eyebrow="Înregistrare · Scrib ascultă" title={meeting.title} />
      <View style={styles.stage}>
        <Spider size={70} mood={rec.isRecording ? 'thinking' : 'idle'} thread />
        <Text style={styles.timer}>{clock(elapsed)}</Text>
        <Waveform level={rec.level} active={rec.isRecording} />
        <Text style={styles.muted}>
          {lines.length} {lines.length === 1 ? 'fragment transcris' : 'fragmente transcrise'}
          {pending > 0 ? ` · ${pending} în curs` : ''} · câte unul la 15 secunde
        </Text>
      </View>
      <ScrollView
        ref={scroll}
        style={styles.transcript}
        contentContainerStyle={{ gap: 8, padding: spacing.lg }}
        onContentSizeChange={() => scroll.current?.scrollToEnd({ animated: true })}>
        {lines.length === 0 && <Text style={styles.small}>Primul fragment apare după aproximativ 15–20 de secunde.</Text>}
        {lines.map((l) => (
          <Animated.View key={l.seq} entering={FadeInDown.springify().damping(18)} style={styles.line}>
            <Text style={styles.lineTime}>{clock(l.startMs)}</Text>
            <Text style={styles.lineText}>{l.text || '…'}</Text>
          </Animated.View>
        ))}
      </ScrollView>
      <View style={styles.bottom}>
        <Pressable accessibilityRole="button" onPress={end} style={({ pressed }) => [styles.primary, pressed && { opacity: 0.85 }]}>
          <Ionicons name="stop" size={18} color={colors.onAction} />
          <Text style={styles.primaryText}>Încheie ședința</Text>
        </Pressable>
      </View>
    </View>
  );
}

// --- 3. Review: summary, decisions, suggestions on threads -----------------------------------

function Review({
  meetingId,
  initialParent,
  onBack,
  toast,
}: {
  meetingId: string;
  initialParent: ParentOption | null;
  onBack: () => void;
  toast: (text: string) => void;
}) {
  const { data: meeting } = useMeeting(meetingId);
  const { data: suggestions } = useMeetingSuggestions(meetingId);
  const parents = useParentOptions().data ?? [];
  const decide = useDecideSuggestion(meetingId);
  const [parent, setParent] = useState<ParentOption | null>(initialParent);
  const [showTranscript, setShowTranscript] = useState(false);

  if (!meeting || !suggestions) {
    return (
      <View style={styles.center}>
        <Spider size={80} mood="thinking" />
      </View>
    );
  }
  const pending = suggestions.filter((s) => s.status === 'pending').length;
  const done = (msg: string) => ({
    onSuccess: () => toast(msg),
    onError: (e: Error) => toast(e.message),
  });

  return (
    <ScrollView contentContainerStyle={styles.content}>
      <Pressable accessibilityRole="button" onPress={onBack} style={styles.back}>
        <Ionicons name="chevron-back" size={16} color={colors.text} />
        <Text style={styles.backText}>Ședințe</Text>
      </Pressable>
      <ScreenHeader
        eyebrow={`${clock(meeting.recordedMs)} înregistrate · ${meeting.participants.length} participanți`}
        title={meeting.title}
      />

      <Animated.View entering={FadeIn}>
        <Surface style={styles.section}>
          <View style={styles.rowBetween}>
            <Text style={styles.sectionTitle}>Rezumat</Text>
            {meeting.aiFromCache && <Text style={styles.cache}>rezultat din cache</Text>}
          </View>
          <Text style={styles.body}>{meeting.summary || 'Fără rezumat.'}</Text>
          {meeting.decisions.length > 0 && (
            <>
              <Text style={styles.label}>Decizii</Text>
              {meeting.decisions.map((d) => (
                <View key={d} style={styles.decision}>
                  <Ionicons name="checkmark" size={14} color={colors.success} />
                  <Text style={styles.body}>{d}</Text>
                </View>
              ))}
            </>
          )}
          <Pressable onPress={() => setShowTranscript((v) => !v)} accessibilityRole="button">
            <Text style={styles.link}>
              {showTranscript ? 'Ascunde transcrierea' : `Transcrierea (${meeting.transcript.length} fragmente)`}
            </Text>
          </Pressable>
          {showTranscript &&
            meeting.transcript.map((l) => (
              <View key={l.seq} style={styles.line}>
                <Text style={styles.lineTime}>{clock(l.startMs)}</Text>
                <Text style={styles.lineText}>{l.text}</Text>
              </View>
            ))}
        </Surface>
      </Animated.View>

      <Text style={styles.listTitle}>
        Scrib a propus {suggestions.length} {suggestions.length === 1 ? 'task' : 'taskuri'}
        {pending ? ` · ${pending} de decis` : ''}
      </Text>
      {meeting.isOrganizer && pending > 0 && (
        <View style={{ gap: 6, marginHorizontal: spacing.lg }}>
          <Text style={styles.label}>Aprobatele pot deveni subtaskuri ale:</Text>
          <View style={styles.chips}>
            <Chip label="Niciun task" selected={!parent} onPress={() => setParent(null)} />
            {parents.map((p) => (
              <Chip key={p.id} label={p.title} selected={parent?.id === p.id} onPress={() => setParent(p)} maxWidth={240} />
            ))}
          </View>
        </View>
      )}
      {suggestions.length === 0 && (
        <View style={styles.empty}>
          <Spider size={72} mood="idle" />
          <Text style={styles.muted}>Scrib nu a găsit sarcini în această ședință.</Text>
        </View>
      )}
      <View style={{ marginHorizontal: spacing.lg }}>
        {suggestions.map((s, i) => (
          <SuggestionCard
            key={`${s.id}-${parent?.id ?? 'none'}`}
            suggestion={s}
            index={i}
            participants={meeting.participants}
            parent={parent}
            canDecide={meeting.isOrganizer}
            busy={decide.isPending}
            onApprove={(approval) =>
              decide.mutate(
                { kind: 'approve', id: s.id, approval },
                done(approval.target.kind === 'subtask' ? 'Aprobat · subtask delegat' : 'Aprobat · e în dosarul tău'),
              )
            }
            onReject={() => decide.mutate({ kind: 'reject', id: s.id }, done('Sugestie respinsă'))}
          />
        ))}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { paddingBottom: 40, gap: spacing.md, paddingHorizontal: 0 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.md, padding: spacing.xl },
  big: { color: colors.text, fontSize: 18, fontWeight: '700' },
  muted: { color: colors.textMuted, fontSize: 13, textAlign: 'center' },
  small: { color: colors.textMuted, fontSize: 11.5, lineHeight: 16 },
  section: { marginHorizontal: spacing.lg, padding: spacing.lg, gap: 10 },
  sectionTitle: { color: colors.text, fontSize: 15, fontWeight: '700' },
  label: { color: colors.textMuted, fontSize: 11.5, fontWeight: '600', marginTop: 2 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  input: {
    height: 46,
    borderRadius: radius.md,
    paddingHorizontal: 12,
    color: colors.text,
    fontSize: 15,
    fontFamily: 'Manrope_600SemiBold',
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.border,
  },
  primary: {
    height: 50,
    borderRadius: radius.button,
    flexDirection: 'row',
    gap: 8,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.action,
  },
  primaryText: { color: colors.onAction, fontSize: 15, fontWeight: '800' },
  listTitle: { color: colors.text, fontSize: 14, fontWeight: '700', marginHorizontal: spacing.screen, marginTop: spacing.sm },
  meetingRow: { marginHorizontal: spacing.lg, padding: 14, flexDirection: 'row', alignItems: 'center', gap: 12 },
  rowTitle: { color: colors.text, fontSize: 14, fontWeight: '700' },
  empty: { alignItems: 'center', gap: 8, paddingVertical: spacing.lg },
  stage: { alignItems: 'center', gap: 10, paddingTop: spacing.sm },
  timer: { color: colors.text, fontSize: 40, fontWeight: '800', letterSpacing: 1 },
  transcript: { flex: 1, marginTop: spacing.md },
  line: { flexDirection: 'row', gap: 10 },
  lineTime: { color: colors.textFaint, fontSize: 11.5, width: 38, marginTop: 2, fontFamily: 'Manrope_600SemiBold' },
  lineText: { flex: 1, color: colors.silk, fontSize: 13.5, lineHeight: 19 },
  bottom: { padding: spacing.lg, borderTopWidth: 1, borderColor: colors.border },
  back: { flexDirection: 'row', alignItems: 'center', gap: 2, marginHorizontal: spacing.lg, marginTop: spacing.sm },
  backText: { color: colors.text, fontSize: 13, fontWeight: '600' },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  cache: { color: colors.warning, fontSize: 11, fontWeight: '700' },
  body: { color: colors.silk, fontSize: 13.5, lineHeight: 20, flexShrink: 1 },
  decision: { flexDirection: 'row', gap: 6, alignItems: 'flex-start' },
  link: { color: colors.text, fontSize: 12.5, fontWeight: '700', textDecorationLine: 'underline' },
});
