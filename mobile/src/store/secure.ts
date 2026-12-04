/**
 * Persistent secrets in the OS keystore (iOS Keychain / Android Keystore) via expo-secure-store.
 * Only the compact 129-byte key bundle is stored (seeds, not the 2.4 KB ML-KEM secret key),
 * which keeps it under the platform's recommended value size.
 */
import * as NativeSecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

import { fromBase64, restoreIdentity, serializeSecrets, toBase64, wipe, type Identity } from '@/crypto/index.ts';

const OPTIONS: NativeSecureStore.SecureStoreOptions = {
  // Never synced to iCloud/backups, readable only while the device is unlocked.
  keychainAccessible: NativeSecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};

/**
 * Web (development and testing only) has no OS keystore: secrets stay in memory for the tab's
 * lifetime and are never written to localStorage. A reload signs out.
 */
const memory = new Map<string, string>();
const SecureStore =
  Platform.OS === 'web'
    ? {
        getItemAsync: async (k: string, _o?: unknown) => memory.get(k) ?? null,
        setItemAsync: async (k: string, v: string, _o?: unknown) => void memory.set(k, v),
        deleteItemAsync: async (k: string, _o?: unknown) => void memory.delete(k),
      }
    : NativeSecureStore;

const K_IDENTITY = 'reteaua.identity.v1';
const K_REFRESH = 'reteaua.refresh.v1';
const K_SESSION = 'reteaua.session.v1';
const K_DEVICE = 'reteaua.device.v1';

export type StoredSession = { userId: string; deviceId: string };

export async function saveIdentity(identity: Identity): Promise<void> {
  const bundle = serializeSecrets(identity);
  try {
    await SecureStore.setItemAsync(K_IDENTITY, toBase64(bundle), OPTIONS);
  } finally {
    wipe(bundle);
  }
}

export async function loadIdentity(): Promise<Identity | null> {
  const value = await SecureStore.getItemAsync(K_IDENTITY, OPTIONS);
  if (!value) return null;
  const bundle = fromBase64(value);
  try {
    return restoreIdentity(bundle);
  } finally {
    wipe(bundle);
  }
}

export async function saveSession(refreshToken: string, session: StoredSession): Promise<void> {
  await SecureStore.setItemAsync(K_REFRESH, refreshToken, OPTIONS);
  await SecureStore.setItemAsync(K_SESSION, JSON.stringify(session), OPTIONS);
  // The device id survives logout so the server keeps one record per physical phone.
  await SecureStore.setItemAsync(K_DEVICE, session.deviceId, OPTIONS);
}

export async function loadSession(): Promise<{ refreshToken: string; session: StoredSession } | null> {
  const [refreshToken, raw] = await Promise.all([
    SecureStore.getItemAsync(K_REFRESH, OPTIONS),
    SecureStore.getItemAsync(K_SESSION, OPTIONS),
  ]);
  if (!refreshToken || !raw) return null;
  return { refreshToken, session: JSON.parse(raw) as StoredSession };
}

export async function updateRefreshToken(refreshToken: string): Promise<void> {
  await SecureStore.setItemAsync(K_REFRESH, refreshToken, OPTIONS);
}

export async function loadDeviceId(): Promise<string | null> {
  return SecureStore.getItemAsync(K_DEVICE, OPTIONS);
}

/** Logout / revocation: remove keys and tokens from this phone (spec §9.1). */
export async function wipeLocalSecrets(): Promise<void> {
  await Promise.all([
    SecureStore.deleteItemAsync(K_IDENTITY, OPTIONS),
    SecureStore.deleteItemAsync(K_REFRESH, OPTIONS),
    SecureStore.deleteItemAsync(K_SESSION, OPTIONS),
  ]);
}
