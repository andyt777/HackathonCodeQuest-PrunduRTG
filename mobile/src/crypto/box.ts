import { gcm } from '@noble/ciphers/aes.js';

import { concatBytes, utf8Decode, utf8Encode } from './bytes.ts';
import { KEY_BYTES, NONCE_BYTES, TAG_BYTES } from './params.ts';
import { randomBytes } from './random.ts';

/**
 * AES-256-GCM (FIPS 197 + SP 800-38D). Output layout: nonce(12) || ciphertext || tag(16).
 * A fresh random nonce per message; the AAD binds the ciphertext to its context
 * (e.g. task id + field), so it cannot be moved to another task or field undetected.
 */
export function seal(key: Uint8Array, plaintext: Uint8Array, aad: Uint8Array): Uint8Array {
  if (key.length !== KEY_BYTES) throw new Error('AES-256 key must be 32 bytes');
  const nonce = randomBytes(NONCE_BYTES);
  return concatBytes(nonce, gcm(key, nonce, aad).encrypt(plaintext));
}

/** Throws if the key is wrong, the AAD differs or a single bit was changed. */
export function open(key: Uint8Array, sealed: Uint8Array, aad: Uint8Array): Uint8Array {
  if (sealed.length < NONCE_BYTES + TAG_BYTES) throw new Error('ciphertext too short');
  return gcm(key, sealed.subarray(0, NONCE_BYTES), aad).decrypt(sealed.subarray(NONCE_BYTES));
}

export function sealText(key: Uint8Array, text: string, aad: string): Uint8Array {
  return seal(key, utf8Encode(text), utf8Encode(aad));
}

export function openText(key: Uint8Array, sealed: Uint8Array, aad: string): string {
  return utf8Decode(open(key, sealed, utf8Encode(aad)));
}

export type TaskAadContext = {
  taskId: string;
  keyVersion: number;
  /** Immutable metadata the server stores in clear: bound here so it cannot be changed undetected. */
  classification: string;
  creatorId: string;
};

/**
 * AAD for an encrypted task field. Binds the ciphertext to the task, the field name, the key
 * version, and the clear-text metadata that must not change (classification, creator): if the
 * server downgrades "secret" to "nesecret" or swaps the creator, decryption fails.
 */
export function taskFieldAad(ctx: TaskAadContext, field: string): string {
  return `task:${ctx.taskId}:${field}:v${ctx.keyVersion}:${ctx.classification}:${ctx.creatorId}`;
}

export function newTaskKey(): Uint8Array {
  return randomBytes(KEY_BYTES);
}
