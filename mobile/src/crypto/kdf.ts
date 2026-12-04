import { hkdf } from '@noble/hashes/hkdf.js';
import { hmac, type _HMAC } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';

import { concatBytes, utf8Encode, wipe } from './bytes.ts';
import { INFO_AUTH_KEY, INFO_BACKUP_KEY, KEY_BYTES, PBKDF2_ITERATIONS } from './params.ts';

export type ProgressFn = (fraction: number) => void;

const yieldToEventLoop = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/**
 * PBKDF2-HMAC-SHA256 (RFC 8018 / SP 800-132) producing one 32-byte block, computed in
 * chunks so the UI stays responsive and can show progress during the 600 000 iterations.
 * Same algorithm as noble's pbkdf2 (which has no progress callback); equality with
 * noble and with WebCrypto is checked in the tests.
 */
export async function pbkdf2Sha256(
  password: Uint8Array,
  salt: Uint8Array,
  iterations: number,
  onProgress?: ProgressFn,
  chunk = 4000,
): Promise<Uint8Array> {
  if (iterations < 1) throw new Error('iterations must be >= 1');
  const prf = hmac.create(sha256, password);
  // U1 = PRF(P, S || INT_32_BE(1))
  const u = prf._cloneInto().update(concatBytes(salt, Uint8Array.of(0, 0, 0, 1))).digest();
  const t = u.slice();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let tmp: _HMAC<any> | undefined;
  for (let i = 1; i < iterations; i++) {
    // U_i = PRF(P, U_{i-1});  T ^= U_i
    const next: _HMAC<any> = prf._cloneInto(tmp); // eslint-disable-line @typescript-eslint/no-explicit-any
    next.update(u).digestInto(u);
    tmp = next;
    for (let j = 0; j < t.length; j++) t[j] ^= u[j];
    if (i % chunk === 0) {
      onProgress?.(i / iterations);
      await yieldToEventLoop();
    }
  }
  prf.destroy();
  tmp?.destroy();
  wipe(u);
  onProgress?.(1);
  return t;
}

export function hkdfSha256(ikm: Uint8Array, salt: Uint8Array | undefined, info: string, length = KEY_BYTES) {
  return hkdf(sha256, ikm, salt, utf8Encode(info), length);
}

export type AccountKeys = {
  /** Sent to the server instead of the password; the server stores argon2id(authKey). */
  authKey: Uint8Array;
  /** Encrypts the private-key backup. Never leaves the phone. */
  backupKey: Uint8Array;
};

/**
 * password --PBKDF2(600k)--> master --HKDF--> { authKey, backupKey }.
 * Two independent subkeys: knowing authKey (as the server does) reveals nothing about backupKey.
 */
export async function deriveAccountKeys(
  password: string,
  salt: Uint8Array,
  onProgress?: ProgressFn,
  iterations = PBKDF2_ITERATIONS,
): Promise<AccountKeys> {
  const pw = utf8Encode(password.normalize('NFKC'));
  const master = await pbkdf2Sha256(pw, salt, iterations, onProgress);
  const keys = {
    authKey: hkdfSha256(master, salt, INFO_AUTH_KEY),
    backupKey: hkdfSha256(master, salt, INFO_BACKUP_KEY),
  };
  wipe(master, pw);
  return keys;
}
