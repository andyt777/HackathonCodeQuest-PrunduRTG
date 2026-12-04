import { Redirect } from 'expo-router';

import { useSession } from '@/store/session';

/** Entry route: send the user to the right area depending on the session. */
export default function Index() {
  const isAuthenticated = useSession((s) => s.isAuthenticated);
  return <Redirect href={isAuthenticated ? '/home' : '/welcome'} />;
}
