import { gcm } from '@noble/ciphers/aes.js';
import { p256 } from '@noble/curves/nist.js';
import { ml_kem768 } from '@noble/post-quantum/ml-kem.js';

import { concatBytes, utf8Encode, wipe } from './bytes.ts';
import { hkdfSha256 } from './kdf.ts';
import { INFO_TASK_KEY, KEY_BYTES, NONCE_BYTES } from './params.ts';
import { randomBytes } from './random.ts';

/**
 * Hybrid post-quantum key wrapping of a task key for one recipient (spec §5):
 *
 *   ss_ecdh  = ECDH-P256(ephemeral secret, recipient P-256 public)      (SP 800-56A)
 *   ct, ss_k = ML-KEM-768.Encapsulate(recipient ML-KEM public)          (FIPS 203)
 *   KEK      = HKDF-SHA256(ss_ecdh || ss_k, salt = eph_pub || ct,
 *                          info = "RETEAUA-task-key-v1")                (SP 800-56C)
 *   envelope = AES-256-GCM(KEK, nonce, task_key, AAD = context)
 *
 * The KEK stays secret as long as EITHER ECDH or ML-KEM is unbroken, which protects
 * against "harvest now, decrypt later" attacks by a future quantum computer.
 */
export type Envelope = {
  ephemeralPub: Uint8Array; // 65 B
  mlkemCiphertext: Uint8Array; // 1088 B
  nonce: Uint8Array; // 12 B
  ciphertext: Uint8Array; // 32 B key + 16 B tag
};

export type RecipientKeys = { ecdhPublic: Uint8Array; mlkemPublic: Uint8Array };
export type RecipientSecrets = { ecdhSecret: Uint8Array; mlkemSecret: Uint8Array };

/** Binds an envelope to one task, one recipient and one key version (no copy/paste between them). */
export type EnvelopeContext = { taskId: string; userId: string; keyVersion: number };

function contextAad(ctx: EnvelopeContext): Uint8Array {
  return utf8Encode(`envelope:${ctx.taskId}:${ctx.userId}:v${ctx.keyVersion}`);
}

function deriveKek(ssEcdh: Uint8Array, ssMlkem: Uint8Array, ephemeralPub: Uint8Array, mlkemCt: Uint8Array) {
  const ikm = concatBytes(ssEcdh, ssMlkem);
  try {
    return hkdfSha256(ikm, concatBytes(ephemeralPub, mlkemCt), INFO_TASK_KEY, KEY_BYTES);
  } finally {
    wipe(ikm);
  }
}

/** x-coordinate of the ECDH shared point (the standard ECDH shared secret). */
function ecdhSecret(secret: Uint8Array, publicKey: Uint8Array): Uint8Array {
  const point = p256.getSharedSecret(secret, publicKey, true); // 0x02/0x03 || x
  const x = point.slice(1);
  wipe(point);
  return x;
}

export function wrapTaskKey(taskKey: Uint8Array, to: RecipientKeys, ctx: EnvelopeContext): Envelope {
  if (taskKey.length !== KEY_BYTES) throw new Error('task key must be 32 bytes');
  const ephSecret = p256.utils.randomSecretKey();
  const ephemeralPub = p256.getPublicKey(ephSecret, false);
  const ssEcdh = ecdhSecret(ephSecret, to.ecdhPublic);
  const { cipherText: mlkemCiphertext, sharedSecret: ssMlkem } = ml_kem768.encapsulate(to.mlkemPublic);
  const kek = deriveKek(ssEcdh, ssMlkem, ephemeralPub, mlkemCiphertext);
  const nonce = randomBytes(NONCE_BYTES);
  const ciphertext = gcm(kek, nonce, contextAad(ctx)).encrypt(taskKey);
  wipe(ephSecret, ssEcdh, ssMlkem, kek);
  return { ephemeralPub, mlkemCiphertext, nonce, ciphertext };
}

/** Throws if the envelope was not made for these keys/context or was altered. */
export function unwrapTaskKey(env: Envelope, me: RecipientSecrets, ctx: EnvelopeContext): Uint8Array {
  const ssEcdh = ecdhSecret(me.ecdhSecret, env.ephemeralPub);
  const ssMlkem = ml_kem768.decapsulate(env.mlkemCiphertext, me.mlkemSecret);
  const kek = deriveKek(ssEcdh, ssMlkem, env.ephemeralPub, env.mlkemCiphertext);
  try {
    return gcm(kek, env.nonce, contextAad(ctx)).decrypt(env.ciphertext);
  } finally {
    wipe(ssEcdh, ssMlkem, kek);
  }
}
