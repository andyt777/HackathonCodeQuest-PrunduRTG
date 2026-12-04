/**
 * Authenticated HTTP access to the REAL server (used by the real ApiClient and the auth screens): attaches the access token, refreshes it once when
 * it expires (single-flight, so two parallel requests never rotate the refresh token twice),
 * and wipes the phone when the server says the device was revoked.
 */
import type { Tokens } from '@/account/flows.ts';
import { ApiError, createHttp, type RequestOptions } from '@/api/http.ts';
import { API_URL } from '@/config';
import * as secure from '@/store/secure';
import { useSession } from '@/store/session';

export const http = createHttp(API_URL);

const SESSION_ENDED: Record<string, string> = {
  device_revoked: 'Acces revocat de liderul grupului.',
  token_reused: 'Sesiunea a fost închisă din motive de securitate.',
  user_inactive: 'Contul este suspendat.',
  signed_out: 'Te-ai deconectat de pe acest dispozitiv.',
};

let refreshing: Promise<string> | null = null;

/** Exchanges the stored refresh token for a new pair. Concurrent callers share one request. */
export function refreshAccessToken(): Promise<string> {
  refreshing ??= (async () => {
    try {
      const stored = await secure.loadSession();
      if (!stored) throw new ApiError(401, 'token_missing', 'Autentificare necesară.');
      const tokens = await http<Tokens>('/auth/refresh', {
        method: 'POST',
        body: { refresh_token: stored.refreshToken },
      });
      await secure.updateRefreshToken(tokens.refresh_token);
      useSession.getState().setAccessToken(tokens.access_token);
      return tokens.access_token;
    } finally {
      refreshing = null;
    }
  })();
  return refreshing;
}

async function endSession(err: ApiError): Promise<never> {
  await useSession.getState().signOut(SESSION_ENDED[err.code] ?? err.message);
  throw err;
}

export async function apiFetch<T>(path: string, options: Omit<RequestOptions, 'token'> = {}): Promise<T> {
  const token = useSession.getState().accessToken;
  try {
    return await http<T>(path, { ...options, token });
  } catch (e) {
    if (!(e instanceof ApiError) || e.status !== 401) throw e;
    if (e.code in SESSION_ENDED) return endSession(e);
    // Expired/invalid access token: refresh once and retry.
    let fresh: string;
    try {
      fresh = await refreshAccessToken();
    } catch (refreshError) {
      if (refreshError instanceof ApiError && refreshError.status === 401) return endSession(refreshError);
      throw refreshError;
    }
    return http<T>(path, { ...options, token: fresh });
  }
}

export function errorMessage(e: unknown): string {
  if (e instanceof ApiError) return e.message;
  if (e instanceof Error && e.message) return e.message;
  return 'A apărut o eroare neașteptată.';
}
