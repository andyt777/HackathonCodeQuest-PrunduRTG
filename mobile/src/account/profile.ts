import { useEffect } from 'react';

import { apiFetch } from '@/api/authClient';
import { useSession, type Profile } from '@/store/session';

/** Loads /users/me once per session and keeps it in the session store. */
export function useProfile(): Profile | null {
  const profile = useSession((s) => s.profile);
  const setProfile = useSession((s) => s.setProfile);

  useEffect(() => {
    if (profile) return;
    apiFetch<Profile>('/users/me').then(setProfile).catch(() => {});
  }, [profile, setProfile]);

  return profile;
}

export const ROLE_LABEL: Record<Profile['role'], string> = {
  manager: 'Manager',
  leader: 'Lider de grup',
  member: 'Membru',
  agent: 'Agent AI',
};

export const CLASSIFICATION_LABEL = {
  nesecret: 'Nesecret',
  confidential: 'Confidențial',
  secret: 'Secret',
} as const;

export const PRIORITY_LABEL = {
  scazuta: 'Scăzută',
  normala: 'Normală',
  ridicata: 'Ridicată',
  urgenta: 'Urgentă',
} as const;

export const STATUS_LABEL: Record<string, string> = {
  nou: 'Nou',
  acceptat: 'Acceptat',
  in_lucru: 'În lucru',
  in_revizuire: 'În revizuire',
  finalizat: 'Finalizat',
  refuzat: 'Refuzat',
  anulat: 'Anulat',
};
