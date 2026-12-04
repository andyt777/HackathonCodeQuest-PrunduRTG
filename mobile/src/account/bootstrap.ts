import { refreshAccessToken } from '@/api/authClient';
import { ApiError } from '@/api/http.ts';
import * as secure from '@/store/secure';
import { useSession } from '@/store/session';

/**
 * App start: if this phone holds keys and a refresh token, resume the session without asking
 * for the password again (biometric unlock is added in E7). Otherwise show the welcome screen.
 */
export async function bootstrapSession(): Promise<void> {
  const state = useSession.getState();
  try {
    const [identity, stored] = await Promise.all([secure.loadIdentity(), secure.loadSession()]);
    if (!identity || !stored) {
      state.markSignedOut();
      return;
    }
    const accessToken = await refreshAccessToken();
    const refreshed = await secure.loadSession();
    await state.restore(accessToken, refreshed!.refreshToken, identity, stored.session);
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) {
      await state.signOut('Sesiunea a expirat. Autentifică-te din nou.');
    } else {
      // Server unreachable: keep the keys, the user can retry later.
      useSession.setState({ status: 'signedOut', notice: 'Serverul nu poate fi contactat. Reîncearcă mai târziu.' });
    }
  }
}
