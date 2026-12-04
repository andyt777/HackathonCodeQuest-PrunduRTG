import {
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
  useAudioRecorderState,
} from 'expo-audio';
import { useEffect, useRef } from 'react';
import { Platform } from 'react-native';
import { useSharedValue, withTiming } from 'react-native-reanimated';

/** Scrib wants ~30 s pieces (spec §11): transcribed while the meeting is still going. */
export const CHUNK_MS = 30_000;
const MIME = Platform.OS === 'web' ? 'audio/webm' : 'audio/mp4';

export type RecordedChunk = { seq: number; durationMs: number; uri: string; mime: string };

/**
 * Records a meeting in consecutive chunks: every 30 s it stops, hands the file to `onChunk`,
 * and starts again at once. `level` (0..1, a shared value) follows the voice for the waveform.
 */
export function useChunkedRecorder(onChunk: (chunk: RecordedChunk) => void) {
  const recorder = useAudioRecorder({ ...RecordingPresets.HIGH_QUALITY, isMeteringEnabled: true });
  const state = useAudioRecorderState(recorder, 120);
  const level = useSharedValue(0);
  const seq = useRef(0);
  const chunkStart = useRef(0);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const rotating = useRef(false);
  const handler = useRef(onChunk);

  useEffect(() => {
    handler.current = onChunk;
  }, [onChunk]);

  // Metering is in dBFS (about -60 = silence, 0 = loud); web may not report it.
  useEffect(() => {
    const db = state.metering;
    const v = db === undefined ? (state.isRecording ? 0.35 : 0) : Math.min(1, Math.max(0, (db + 60) / 60));
    level.set(withTiming(v, { duration: 120 }));
  }, [state.metering, state.isRecording, level]);

  useEffect(
    () => () => {
      if (timer.current) clearInterval(timer.current);
    },
    [],
  );

  const begin = async () => {
    await recorder.prepareToRecordAsync();
    recorder.record();
    chunkStart.current = Date.now();
  };

  const cut = async () => {
    const durationMs = Date.now() - chunkStart.current;
    await recorder.stop();
    const uri = recorder.uri;
    if (uri && durationMs > 800) handler.current({ seq: seq.current++, durationMs, uri, mime: MIME });
  };

  const rotate = async () => {
    if (rotating.current) return;
    rotating.current = true;
    try {
      await cut();
      await begin();
    } finally {
      rotating.current = false;
    }
  };

  /** Asks for the microphone, then records until `stop()`. Throws a Romanian message if refused. */
  const start = async () => {
    const perm = await requestRecordingPermissionsAsync();
    if (!perm.granted) throw new Error('Fără acces la microfon nu pot înregistra ședința.');
    await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
    seq.current = 0;
    await begin();
    timer.current = setInterval(() => {
      if (Date.now() - chunkStart.current >= CHUNK_MS) rotate();
    }, 1000);
  };

  /** Stops and hands over the last (partial) chunk. */
  const stop = async () => {
    if (timer.current) clearInterval(timer.current);
    timer.current = null;
    await cut();
    await setAudioModeAsync({ allowsRecording: false });
  };

  return { start, stop, level, isRecording: state.isRecording };
}
