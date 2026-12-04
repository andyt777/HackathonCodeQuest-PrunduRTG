/**
 * React Native has no WebCrypto. The noble libraries draw randomness from
 * `globalThis.crypto.getRandomValues`, so we wire it to expo-crypto, which uses the
 * operating system CSPRNG (SecRandomCopyBytes on iOS, SecureRandom on Android).
 *
 * Always overridden (not only when missing): another library could have installed a weak
 * Math.random-based shim, and every key in the app depends on this source.
 * If the polyfill were not loaded at all, noble throws "crypto.getRandomValues must be
 * defined" – it fails closed, never with weak randomness.
 * Must be the first import of the root layout.
 */
import { getRandomValues } from 'expo-crypto';

type CryptoLike = { getRandomValues?: (array: Uint8Array) => Uint8Array };
const g = globalThis as unknown as { crypto?: CryptoLike };

g.crypto = { ...(g.crypto ?? {}), getRandomValues: (array: Uint8Array) => getRandomValues(array) };
