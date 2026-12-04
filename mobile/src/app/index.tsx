import { Redirect } from 'expo-router';

import { useSession } from '@/store/session';

/** Entry route: send the user to the right area depending on the session. */
export default function Index() {
  const signedIn = useSession((s) => s.status === 'signedIn');
  return <Redirect href={signedIn ? '/home' : '/welcome'} />;
}
