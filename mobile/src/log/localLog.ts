/**
 * Local audit log on the phone (spec §9, criterion 10: "logging local și pe server").
 *
 * Every entry is sealed on its own with AES-256-GCM (`sealText`) under a 32-byte key kept in
 * expo-secure-store, then appended as one base64 line to a file in the app's documents folder.
 * Nothing in clear on disk: someone who copies the file sees only base64; a line changed by
 * anyone fails GCM authentication and shows as "Intrare alterată".
 * Web (development only) has no secure store or file system: the log stays in memory there.
 */
import { File, Paths } from 'expo-file-system';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

import { fromBase64, openText, randomBytes, sealText, toBase64 } from '@/crypto/index.ts';

const KEY_NAME = 'reteaua.localLogKey';
const FILE_NAME = 'jurnal-local.enc';
const AAD = 'RETEAUA-local-log-v1';
const MAX_ENTRIES = 500;
const NATIVE = Platform.OS !== 'web';

export type LogEntry = { ts: string; action: string; detail?: string };
export type ReadEntry = LogEntry & { tampered?: boolean; raw: string };

let memory: string[] = [];
let memoryKey: Uint8Array | null = null;
let queue: Promise<void> = Promise.resolve();

async function key(): Promise<Uint8Array> {
  if (!NATIVE) return (memoryKey ??= randomBytes(32));
  const stored = await SecureStore.getItemAsync(KEY_NAME);
  if (stored) return fromBase64(stored);
  const fresh = randomBytes(32);
  await SecureStore.setItemAsync(KEY_NAME, toBase64(fresh));
  return fresh;
}

const file = () => new File(Paths.document, FILE_NAME);

async function readLines(): Promise<string[]> {
  if (!NATIVE) return memory;
  const f = file();
  if (!f.exists) return [];
  return (await f.text()).split('\n').filter(Boolean);
}

async function writeLines(lines: string[]): Promise<void> {
  if (!NATIVE) {
    memory = lines;
    return;
  }
  const f = file();
  if (!f.exists) f.create();
  await f.write(lines.join('\n'));
}

/** Appends one action to the encrypted log. Never throws: logging must not break the action. */
export function record(action: string, detail?: string): Promise<void> {
  queue = queue.then(async () => {
    try {
      const entry: LogEntry = { ts: new Date().toISOString(), action, detail };
      const line = toBase64(sealText(await key(), JSON.stringify(entry), AAD));
      const lines = await readLines();
      await writeLines([...lines, line].slice(-MAX_ENTRIES));
    } catch {
      // The action already happened; a failed local log line is not a reason to fail it.
    }
  });
  return queue;
}

/** Decrypts the log, newest first. A line that fails authentication is flagged, not hidden. */
export async function readLog(): Promise<ReadEntry[]> {
  await queue;
  const k = await key();
  const lines = await readLines();
  return lines
    .map((raw): ReadEntry => {
      try {
        return { ...(JSON.parse(openText(k, fromBase64(raw), AAD)) as LogEntry), raw };
      } catch {
        return { ts: '', action: 'Intrare alterată', detail: 'Nu trece verificarea AES-GCM', tampered: true, raw };
      }
    })
    .reverse();
}

/** On logout / device revocation (§9.1): the log and its key are erased from the phone. */
export async function wipeLocalLog(): Promise<void> {
  await queue;
  memory = [];
  memoryKey = null;
  if (!NATIVE) return;
  const f = file();
  if (f.exists) f.delete();
  await SecureStore.deleteItemAsync(KEY_NAME);
}
