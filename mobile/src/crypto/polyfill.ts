/**
 * React Native has no WebCrypto. The noble libraries draw randomness from
 * `globalThis.crypto.getRandomValues`, so we wire it to expo-crypto, which uses the
 * operating system CSPRNG (SecRandomCopyBytes on iOS, SecureRandom on Android).
 * Must be imported before any key is generated (first import of the root layout).
 */
import { getRandomValues } from 'expo-crypto';

type CryptoLike = { getRandomValues?: (array: Uint8Array) => Uint8Array };
const g = globalThis as unknown as { crypto?: CryptoLike };

if (typeof g.crypto?.getRandomValues !== 'function') {
  g.crypto = { ...(g.crypto ?? {}), getRandomValues: (array: Uint8Array) => getRandomValues(array) };
}
