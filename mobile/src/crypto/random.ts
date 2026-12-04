import { randomBytes as cryptoRandomBytes } from '@noble/hashes/utils.js';

/**
 * CSPRNG bytes. Backed by `globalThis.crypto.getRandomValues`, which on the phone is
 * provided by expo-crypto (see polyfill.ts) and in Node by the built-in WebCrypto.
 */
export function randomBytes(length: number): Uint8Array {
  return cryptoRandomBytes(length);
}
