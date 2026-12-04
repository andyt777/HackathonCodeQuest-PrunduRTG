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
import { Platform } from 'react-native';

type CryptoLike = { getRandomValues?: (array: Uint8Array) => Uint8Array };
const g = globalThis as unknown as { crypto?: CryptoLike };

// On web (browser, and Node during server rendering) WebCrypto is native and already a CSPRNG;
// there `globalThis.crypto` is a read-only getter, so assigning it throws and breaks the page.
if (Platform.OS !== 'web') {
  g.crypto = { ...(g.crypto ?? {}), getRandomValues: (array: Uint8Array) => getRandomValues(array) };
}
