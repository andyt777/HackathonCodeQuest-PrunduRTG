import { useCallback, useEffect, useState } from 'react';

import { recipientFromDto, type PublicKeysDto, type Recipient } from '@/account/flows.ts';
import { apiFetch } from '@/api/authClient';

export type GroupMemberDto = {
  user_id: string;
  name: string;
  type: 'human' | 'agent';
  role: string;
  role_in_group: 'leader' | 'member';
  clearance: 'nesecret' | 'confidential' | 'secret';
  status: string;
};

export type GroupDto = {
  id: string;
  name: string;
  leader_id: string;
  auto_assign: boolean;
  created_at: string;
  members: GroupMemberDto[];
};

export type DirectoryEntry = {
  id: string;
  name: string;
  type: 'human' | 'agent';
  role: string;
  clearance: 'nesecret' | 'confidential' | 'secret';
  status: string;
  email: string | null;
};

export function useGroups() {
  const [groups, setGroups] = useState<GroupDto[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  const reload = useCallback(async () => {
    try {
      setGroups(await apiFetch<GroupDto[]>('/groups'));
      setError(null);
    } catch (e) {
      setError(e);
    }
  }, []);
  useEffect(() => {
    let cancelled = false;
    apiFetch<GroupDto[]>('/groups')
      .then((g) => !cancelled && setGroups(g))
      .catch((e) => !cancelled && setError(e));
    return () => {
      cancelled = true;
    };
  }, []);
  return { groups, error, reload };
}

/**
 * Public keys of a colleague, fetched from the server to wrap a task key for them.
 * Comparing fingerprints / key pinning (protection against a server substituting keys)
 * is added together with delegation (E4).
 */
export async function fetchRecipient(userId: string): Promise<Recipient> {
  return recipientFromDto(await apiFetch<PublicKeysDto>(`/users/${userId}/public-keys`));
}

export const CLEARANCE_RANK = { nesecret: 0, confidential: 1, secret: 2 } as const;
