/**
 * Ed25519 signatures on sensitive actions (spec §10 "Autenticitate").
 * Format shared with backend/app/core/signatures.py – keep them identical:
 *
 *   "RETEAUA-sig-v1\n" + canonical JSON (sorted keys, no spaces, UTF-8)
 */
import { ed25519 } from '@noble/curves/ed25519.js';
import { sha256 } from '@noble/hashes/sha2.js';

import { concatBytes, fromBase64, toBase64, toHex, utf8Encode } from './bytes.ts';
import type { Identity } from './keys.ts';

export const SIG_PREFIX = 'RETEAUA-sig-v1\n';

export type SigFields = Record<string, string | number>;

/** Same output as Python json.dumps(sort_keys=True, separators=(",", ":"), ensure_ascii=False) for flat objects. */
export function canonicalJson(fields: SigFields): string {
  const keys = Object.keys(fields).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${JSON.stringify(fields[k])}`).join(',')}}`;
}

export function sigMessage(fields: SigFields): Uint8Array {
  return utf8Encode(SIG_PREFIX + canonicalJson(fields));
}

export function sha256Hex(...parts: Uint8Array[]): string {
  return toHex(sha256(concatBytes(...parts)));
}

export function signAction(identity: Identity, fields: SigFields): string {
  return toBase64(ed25519.sign(sigMessage(fields), identity.signSecret));
}

/** Strict RFC 8032 / FIPS 186-5 verification. */
export function verifyAction(signPublic: Uint8Array, fields: SigFields, signatureB64: string): boolean {
  try {
    return ed25519.verify(fromBase64(signatureB64), sigMessage(fields), signPublic, { zip215: false });
  } catch {
    return false;
  }
}

type EnvelopeWire = { user_id: string; ephemeral_pub: string; mlkem_ciphertext: string; nonce: string; ciphertext: string };

/** Binds a delegation signature to the exact key envelopes (sorted by recipient id). */
export function envelopesHash(envelopes: EnvelopeWire[]): string {
  const parts: Uint8Array[] = [];
  for (const e of [...envelopes].sort((a, b) => (a.user_id < b.user_id ? -1 : a.user_id > b.user_id ? 1 : 0))) {
    parts.push(utf8Encode(e.user_id), fromBase64(e.ephemeral_pub), fromBase64(e.mlkem_ciphertext), fromBase64(e.nonce), fromBase64(e.ciphertext));
  }
  return sha256Hex(...parts);
}
