import { ed25519 } from '@noble/curves/ed25519.js';
import { p256 } from '@noble/curves/nist.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { ml_kem768 } from '@noble/post-quantum/ml-kem.js';

import { concatBytes, toHex, utf8Encode, wipe } from './bytes.ts';
import { open, seal } from './box.ts';
import { AAD_KEY_BACKUP } from './params.ts';
import { randomBytes } from './random.ts';

/** A user's three key pairs (spec §5). Secret parts live only on the phone. */
export type Identity = {
  ecdhSecret: Uint8Array; // P-256, 32 B
  ecdhPublic: Uint8Array; // P-256 uncompressed point, 65 B
  mlkemSeed: Uint8Array; // ML-KEM-768 keygen seed, 64 B (the secret key is re-derived from it)
  mlkemSecret: Uint8Array; // 2400 B
  mlkemPublic: Uint8Array; // 1184 B
  signSecret: Uint8Array; // Ed25519 seed, 32 B
  signPublic: Uint8Array; // 32 B
};

export type PublicIdentity = Pick<Identity, 'ecdhPublic' | 'mlkemPublic' | 'signPublic'>;

const BUNDLE_VERSION = 1;
const BUNDLE_BYTES = 1 + 32 + 64 + 32;

function fromSecrets(ecdhSecret: Uint8Array, mlkemSeed: Uint8Array, signSecret: Uint8Array): Identity {
  const mlkem = ml_kem768.keygen(mlkemSeed);
  return {
    ecdhSecret,
    ecdhPublic: p256.getPublicKey(ecdhSecret, false),
    mlkemSeed,
    mlkemSecret: mlkem.secretKey,
    mlkemPublic: mlkem.publicKey,
    signSecret,
    signPublic: ed25519.getPublicKey(signSecret),
  };
}

/** Generates P-256 (ECDH), ML-KEM-768 (post-quantum KEM) and Ed25519 (signatures) key pairs. */
export function generateIdentity(): Identity {
  return fromSecrets(p256.utils.randomSecretKey(), randomBytes(64), ed25519.utils.randomSecretKey());
}

/** Compact secret bundle: version(1) || ecdh secret(32) || ML-KEM seed(64) || Ed25519 seed(32). */
export function serializeSecrets(id: Identity): Uint8Array {
  return concatBytes(Uint8Array.of(BUNDLE_VERSION), id.ecdhSecret, id.mlkemSeed, id.signSecret);
}

export function restoreIdentity(bundle: Uint8Array): Identity {
  if (bundle.length !== BUNDLE_BYTES || bundle[0] !== BUNDLE_VERSION) throw new Error('invalid key bundle');
  return fromSecrets(bundle.slice(1, 33), bundle.slice(33, 97), bundle.slice(97, 129));
}

/** Private keys encrypted with the password-derived backupKey; safe to store on the server. */
export function encryptKeyBackup(id: Identity, backupKey: Uint8Array): Uint8Array {
  const bundle = serializeSecrets(id);
  try {
    return seal(backupKey, bundle, utf8Encode(AAD_KEY_BACKUP));
  } finally {
    wipe(bundle);
  }
}

/** Throws if the password (hence backupKey) is wrong or the backup was altered. */
export function decryptKeyBackup(sealed: Uint8Array, backupKey: Uint8Array): Identity {
  const bundle = open(backupKey, sealed, utf8Encode(AAD_KEY_BACKUP));
  try {
    return restoreIdentity(bundle);
  } finally {
    wipe(bundle);
  }
}

/**
 * Key fingerprint (spec §5): first 6 bytes of SHA-256 over the three public keys,
 * shown as "7F3A · 91C2 · E0B4". Two people compare it to detect a substituted key.
 */
export function fingerprint(pub: PublicIdentity): string {
  const digest = sha256(concatBytes(pub.ecdhPublic, pub.mlkemPublic, pub.signPublic));
  const hex = toHex(digest.subarray(0, 6)).toUpperCase();
  return `${hex.slice(0, 4)} · ${hex.slice(4, 8)} · ${hex.slice(8, 12)}`;
}

export function signMessage(id: Identity, message: Uint8Array): Uint8Array {
  return ed25519.sign(message, id.signSecret);
}

export function wipeIdentity(id: Identity): void {
  wipe(id.ecdhSecret, id.mlkemSeed, id.mlkemSecret, id.signSecret);
}
