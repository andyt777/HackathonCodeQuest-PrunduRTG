import { create } from 'zustand';

import { setMockPersona } from '@/api/mock/client';

/**
 * Session state. Until E1 it is an in-memory flag plus the demo persona (Ana / Mihai / Maria),
 * so role-based screens can be shown without a backend. E1/E2 replace it with real tokens
 * (expo-secure-store).
 */
type SessionState = {
  isAuthenticated: boolean;
  personaId: string;
  signInDemo: (personaId?: string) => void;
  switchPersona: (personaId: string) => void;
  signOut: () => void;
};

export const useSession = create<SessionState>((set) => ({
  isAuthenticated: false,
  personaId: 'u-an',
  signInDemo: (personaId = 'u-an') => {
    setMockPersona(personaId);
    set({ isAuthenticated: true, personaId });
  },
  switchPersona: (personaId) => {
    setMockPersona(personaId);
    set({ personaId });
  },
  signOut: () => set({ isAuthenticated: false }),
}));
