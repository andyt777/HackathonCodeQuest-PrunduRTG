import { create } from 'zustand';

import type { Tokens } from '@/account/flows.ts';
import { setMockPersona } from '@/api/mock/client';
import { fingerprint, wipeIdentity, type Identity } from '@/crypto/index.ts';
import * as secure from '@/store/secure';
import { wipeLocalLog } from '@/log/localLog';

export type Profile = {
  id: string;
  name: string;
  email: string;
  role: 'manager' | 'leader' | 'member' | 'agent';
  clearance: 'nesecret' | 'confidential' | 'secret';
};

type Status = 'booting' | 'signedOut' | 'signedIn';

/**
 * Session state for both API modes (see src/config.ts):
 *  - real: tokens + the decrypted private keys (in memory only), restored from the OS keystore;
 *  - mock: a demo persona (Ana / Mihai / Maria) for UI work without a backend.
 */
type SessionState = {
  status: Status;
  /** Same as status === 'signedIn' (kept for the screens' navigation guard). */
  isAuthenticated: boolean;
  /** Short-lived JWT, kept in memory only. */
  accessToken: string | null;
  userId: string | null;
  deviceId: string | null;
  profile: Profile | null;
  /** Decrypted private keys, in memory only while the app runs. */
  identity: Identity | null;
  fingerprint: string | null;
  /** Shown on the welcome screen after a forced sign-out (e.g. device revoked). */
  notice: string | null;

  signIn: (tokens: Tokens, identity: Identity) => Promise<void>;
  restore: (accessToken: string, refreshToken: string, identity: Identity, session: secure.StoredSession) => Promise<void>;
  setAccessToken: (token: string) => void;
  setProfile: (profile: Profile) => void;
  signOut: (notice?: string | null) => Promise<void>;
  markSignedOut: () => void;

  // --- mock mode only ---
  personaId: string;
  signInDemo: (personaId?: string) => void;
  switchPersona: (personaId: string) => void;
};

const signedOut = {
  status: 'signedOut' as const,
  isAuthenticated: false,
  accessToken: null,
  userId: null,
  profile: null,
  identity: null,
  fingerprint: null,
};

export const useSession = create<SessionState>((set, get) => ({
  status: 'booting',
  isAuthenticated: false,
  accessToken: null,
  userId: null,
  deviceId: null,
  profile: null,
  identity: null,
  fingerprint: null,
  notice: null,

  async signIn(tokens, identity) {
    await secure.saveIdentity(identity);
    await secure.saveSession(tokens.refresh_token, { userId: tokens.user_id, deviceId: tokens.device_id });
    set({
      status: 'signedIn',
      isAuthenticated: true,
      accessToken: tokens.access_token,
      userId: tokens.user_id,
      deviceId: tokens.device_id,
      identity,
      fingerprint: fingerprint(identity),
      notice: null,
    });
  },

  async restore(accessToken, refreshToken, identity, session) {
    await secure.updateRefreshToken(refreshToken);
    set({
      status: 'signedIn',
      isAuthenticated: true,
      accessToken,
      userId: session.userId,
      deviceId: session.deviceId,
      identity,
      fingerprint: fingerprint(identity),
    });
  },

  setAccessToken: (token) => set({ accessToken: token }),
  setProfile: (profile) => set({ profile }),

  async signOut(notice = null) {
    const id = get().identity;
    if (id) wipeIdentity(id);
    await secure.wipeLocalSecrets();
    // §9.1: on logout / revocation the encrypted local log and its key go too.
    await wipeLocalLog();
    set({ ...signedOut, notice });
  },

  markSignedOut: () => set({ status: 'signedOut', isAuthenticated: false }),

  personaId: 'u-an',
  signInDemo: (personaId = 'u-an') => {
    setMockPersona(personaId);
    set({ status: 'signedIn', isAuthenticated: true, personaId, notice: null });
  },
  switchPersona: (personaId) => {
    setMockPersona(personaId);
    set({ personaId });
  },
}));
