import { create } from 'zustand';

/**
 * Session state. In E0 it is an in-memory flag only, used to exercise the
 * protected navigation; E1/E2 replace it with real tokens (expo-secure-store).
 */
type SessionState = {
  isAuthenticated: boolean;
  signInDemo: () => void;
  signOut: () => void;
};

export const useSession = create<SessionState>((set) => ({
  isAuthenticated: false,
  signInDemo: () => set({ isAuthenticated: true }),
  signOut: () => set({ isAuthenticated: false }),
}));
