/**
 * Crypto core tests, run with Node's built-in test runner:  npm run test:crypto
 *
 * Besides round-trips, every primitive is cross-checked against an independent
 * implementation (Node's WebCrypto), so a bug in how we use the noble libraries
 * would show up as a mismatch.
 */
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { describe, test } from 'node:test';

import { pbkdf2 as noblePbkdf2 } from '@noble/hashes/pbkdf2.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { p256 } from '@noble/curves/nist.js';

import {
  decryptKeyBackup,
  deriveAccountKeys,
  encryptKeyBackup,
  fingerprint,
  fromBase64,
  generateIdentity,
  hkdfSha256,
  newTaskKey,
  open,
  openText,
  pbkdf2Sha256,
  randomBytes,
  seal,
  sealText,
  signMessage,
  taskFieldAad,
  toBase64,
  toHex,
  unwrapTaskKey,
  utf8Decode,
  utf8Encode,
  wrapTaskKey,
} from '../src/crypto/index.ts';

const subtle = webcrypto.subtle;
const u8 = (b: ArrayBuffer) => new Uint8Array(b);
const CTX = { taskId: 't-1', keyVersion: 1, classification: 'secret', creatorId: 'u-maria' };

describe('bytes', () => {
  test('utf8 round-trip matches Node, incl. Romanian diacritics and emoji', () => {
    for (const s of ['', 'abc', 'Ședință țărănească ÎĂÂȘȚ', 'cheie 🔐 secretă', '\u0000߿￿']) {
      assert.deepEqual(utf8Encode(s), new Uint8Array(Buffer.from(s, 'utf8')));
      assert.equal(utf8Decode(utf8Encode(s)), s);
    }
  });

  test('base64 matches Node for every length', () => {
    for (let n = 0; n < 70; n++) {
      const b = randomBytes(n);
      assert.equal(toBase64(b), Buffer.from(b).toString('base64'));
      assert.deepEqual(fromBase64(toBase64(b)), b);
    }
    assert.throws(() => fromBase64('a$b='));
  });
});

describe('PBKDF2-HMAC-SHA256', () => {
  test('known answer test (RFC 7914 §11 style vector)', async () => {
    const out = await pbkdf2Sha256(utf8Encode('password'), utf8Encode('salt'), 1);
    assert.equal(toHex(out), '120fb6cffcf8b32c43e7225256c4f837a86548c92ccc35480805987cb70be17b');
    const out4096 = await pbkdf2Sha256(utf8Encode('password'), utf8Encode('salt'), 4096);
    assert.equal(toHex(out4096), 'c5e478d59288c841aa530db6845c4c8d962893a001ce4e11a4963873aa98134a');
  });

  test('chunked implementation equals noble and WebCrypto', async () => {
    const pw = utf8Encode('parola-demo-sigură');
    const salt = randomBytes(16);
    const progress: number[] = [];
    const ours = await pbkdf2Sha256(pw, salt, 10_001, (f) => progress.push(f), 1000);
    assert.deepEqual(ours, noblePbkdf2(sha256, pw, salt, { c: 10_001, dkLen: 32 }));
    const key = await subtle.importKey('raw', pw, 'PBKDF2', false, ['deriveBits']);
    const web = u8(await subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 10_001 }, key, 256));
    assert.deepEqual(ours, web);
    assert.equal(progress.at(-1), 1);
    assert.ok(progress.length >= 10, 'progress is reported while running');
  });
});

describe('HKDF and account keys', () => {
  test('HKDF-SHA256 equals WebCrypto', async () => {
    const ikm = randomBytes(64);
    const salt = randomBytes(16);
    const key = await subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
    const web = u8(
      await subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info: utf8Encode('RETEAUA-x') }, key, 256),
    );
    assert.deepEqual(hkdfSha256(ikm, salt, 'RETEAUA-x'), web);
  });

  test('authKey and backupKey are independent and deterministic', async () => {
    const salt = randomBytes(16);
    const a = await deriveAccountKeys('o parolă lungă', salt, undefined, 1000);
    const b = await deriveAccountKeys('o parolă lungă', salt, undefined, 1000);
    assert.deepEqual(a.authKey, b.authKey);
    assert.notDeepEqual(a.authKey, a.backupKey);
    const c = await deriveAccountKeys('o parolă lungă', randomBytes(16), undefined, 1000);
    assert.notDeepEqual(a.authKey, c.authKey, 'different salt, different keys');
  });
});

describe('AES-256-GCM', () => {
  test('WebCrypto decrypts what we encrypt (same nonce||ct||tag layout)', async () => {
    const k = newTaskKey();
    const aad = utf8Encode(taskFieldAad(CTX, 'title'));
    const sealed = seal(k, utf8Encode('Analiza contractelor furnizor X'), aad);
    const key = await subtle.importKey('raw', k, 'AES-GCM', false, ['decrypt']);
    const plain = await subtle.decrypt(
      { name: 'AES-GCM', iv: sealed.subarray(0, 12), additionalData: aad },
      key,
      sealed.subarray(12),
    );
    assert.equal(utf8Decode(u8(plain)), 'Analiza contractelor furnizor X');
  });

  test('wrong key, wrong AAD or one flipped bit are all rejected', () => {
    const k = newTaskKey();
    const sealed = sealText(k, 'secret', taskFieldAad(CTX, 'title'));
    assert.equal(openText(k, sealed, taskFieldAad(CTX, 'title')), 'secret');
    assert.throws(() => openText(newTaskKey(), sealed, taskFieldAad(CTX, 'title')));
    assert.throws(() => openText(k, sealed, taskFieldAad({ ...CTX, taskId: 't-2' }, 'title')), 'moved to another task');
    assert.throws(() => openText(k, sealed, taskFieldAad(CTX, 'description')), 'swapped field');
    assert.throws(() => openText(k, sealed, taskFieldAad({ ...CTX, classification: 'nesecret' }, 'title')), 'downgraded classification');
    assert.throws(() => openText(k, sealed, taskFieldAad({ ...CTX, creatorId: 'u-mallory' }, 'title')), 'forged creator');
    const tampered = sealed.slice();
    tampered[20] ^= 1;
    assert.throws(() => openText(k, tampered, taskFieldAad(CTX, 'title')));
  });

  test('every encryption uses a fresh nonce', () => {
    const k = newTaskKey();
    const a = seal(k, utf8Encode('x'), new Uint8Array());
    const b = seal(k, utf8Encode('x'), new Uint8Array());
    assert.notDeepEqual(a.subarray(0, 12), b.subarray(0, 12));
  });
});

describe('identity keys', () => {
  test('sizes match the algorithms', () => {
    const id = generateIdentity();
    assert.equal(id.ecdhPublic.length, 65);
    assert.equal(id.mlkemPublic.length, 1184);
    assert.equal(id.signPublic.length, 32);
  });

  test('ECDH shared secret equals WebCrypto', async () => {
    const alice = generateIdentity();
    const bob = generateIdentity();
    const ours = p256.getSharedSecret(alice.ecdhSecret, bob.ecdhPublic, true).slice(1);
    const jwk = (pub: Uint8Array, d?: Uint8Array) => ({
      kty: 'EC', crv: 'P-256',
      x: Buffer.from(pub.subarray(1, 33)).toString('base64url'),
      y: Buffer.from(pub.subarray(33, 65)).toString('base64url'),
      ...(d ? { d: Buffer.from(d).toString('base64url') } : {}),
    });
    const priv = await subtle.importKey('jwk', jwk(alice.ecdhPublic, alice.ecdhSecret), { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
    const pub = await subtle.importKey('jwk', jwk(bob.ecdhPublic), { name: 'ECDH', namedCurve: 'P-256' }, false, []);
    const web = u8(await subtle.deriveBits({ name: 'ECDH', public: pub }, priv, 256));
    assert.deepEqual(ours, web);
  });

  test('Ed25519 signature verifies with WebCrypto', async () => {
    const id = generateIdentity();
    const msg = utf8Encode('delegate:task-1:to:user-2');
    const sig = signMessage(id, msg);
    const key = await subtle.importKey('raw', id.signPublic, 'Ed25519', false, ['verify']);
    assert.equal(await subtle.verify('Ed25519', key, sig, msg), true);
    assert.equal(await subtle.verify('Ed25519', key, sig, utf8Encode('altceva')), false);
  });

  test('key backup round-trips and is useless with the wrong password', async () => {
    const id = generateIdentity();
    const salt = randomBytes(16);
    const { backupKey } = await deriveAccountKeys('parola corectă!', salt, undefined, 1000);
    const sealed = encryptKeyBackup(id, backupKey);
    const restored = decryptKeyBackup(sealed, backupKey);
    assert.deepEqual(restored.mlkemPublic, id.mlkemPublic);
    assert.deepEqual(restored.ecdhPublic, id.ecdhPublic);
    assert.deepEqual(restored.signPublic, id.signPublic);
    const wrong = await deriveAccountKeys('parola greșită!', salt, undefined, 1000);
    assert.throws(() => decryptKeyBackup(sealed, wrong.backupKey));
  });

  test('fingerprint format and stability', () => {
    const id = generateIdentity();
    const fp = fingerprint(id);
    assert.match(fp, /^[0-9A-F]{4} · [0-9A-F]{4} · [0-9A-F]{4}$/);
    assert.equal(fingerprint(id), fp);
    assert.notEqual(fingerprint(generateIdentity()), fp);
  });
});

describe('hybrid envelope (ECDH P-256 + ML-KEM-768)', () => {
  const ctx = { taskId: '6f1c', userId: 'u-mihai', keyVersion: 1 };

  test('recipient unwraps the exact task key', () => {
    const mihai = generateIdentity();
    const taskKey = newTaskKey();
    const env = wrapTaskKey(taskKey, mihai, ctx);
    assert.equal(env.mlkemCiphertext.length, 1088);
    assert.equal(env.ciphertext.length, 48);
    assert.deepEqual(unwrapTaskKey(env, mihai, ctx), taskKey);
  });

  test('anyone else cannot unwrap', () => {
    const env = wrapTaskKey(newTaskKey(), generateIdentity(), ctx);
    assert.throws(() => unwrapTaskKey(env, generateIdentity(), ctx));
  });

  test('envelope cannot be reused for another task, user or key version', () => {
    const mihai = generateIdentity();
    const env = wrapTaskKey(newTaskKey(), mihai, ctx);
    assert.throws(() => unwrapTaskKey(env, mihai, { ...ctx, taskId: 'other' }));
    assert.throws(() => unwrapTaskKey(env, mihai, { ...ctx, userId: 'u-ana' }));
    assert.throws(() => unwrapTaskKey(env, mihai, { ...ctx, keyVersion: 2 }));
  });

  test('breaking only one of the two key exchanges is not enough', () => {
    // Simulates an attacker who broke ECDH (e.g. quantum computer) but not ML-KEM:
    // with the right P-256 secret but a wrong ML-KEM secret, unwrapping still fails.
    const mihai = generateIdentity();
    const other = generateIdentity();
    const env = wrapTaskKey(newTaskKey(), mihai, ctx);
    assert.throws(() => unwrapTaskKey(env, { ecdhSecret: mihai.ecdhSecret, mlkemSecret: other.mlkemSecret }, ctx));
    assert.throws(() => unwrapTaskKey(env, { ecdhSecret: other.ecdhSecret, mlkemSecret: mihai.mlkemSecret }, ctx));
  });

  test('tampering with any envelope part is detected', () => {
    const mihai = generateIdentity();
    const env = wrapTaskKey(newTaskKey(), mihai, ctx);
    for (const field of ['ephemeralPub', 'mlkemCiphertext', 'nonce', 'ciphertext'] as const) {
      const bad = { ...env, [field]: env[field].slice() };
      bad[field][bad[field].length - 1] ^= 1;
      assert.throws(() => unwrapTaskKey(bad, mihai, ctx), field);
    }
  });

  test('envelope survives base64 transport', () => {
    const mihai = generateIdentity();
    const key = newTaskKey();
    const env = wrapTaskKey(key, mihai, ctx);
    const wire = Object.fromEntries(Object.entries(env).map(([k, v]) => [k, toBase64(v)]));
    const back = Object.fromEntries(Object.entries(wire).map(([k, v]) => [k, fromBase64(v)])) as typeof env;
    assert.deepEqual(unwrapTaskKey(back, mihai, ctx), key);
  });
});

test('full PBKDF2 cost (600 000 iterations) – timing for the UI estimate', async () => {
  const t0 = performance.now();
  await deriveAccountKeys('parola-demo-sigura-123', randomBytes(16));
  const ms = Math.round(performance.now() - t0);
  console.log(`  PBKDF2 600k in Node/V8: ${ms} ms`);
  assert.ok(ms > 0);
});
