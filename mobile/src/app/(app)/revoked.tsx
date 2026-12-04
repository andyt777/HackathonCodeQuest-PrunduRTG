import { RevokedNotice } from '@/components/RevokedNotice';
import { useSession } from '@/store/session';

/** Reached when the app learns of the revocation while open; signing out wipes the phone. */
export default function RevokedScreen() {
  const signOut = useSession((s) => s.signOut);
  return (
    <RevokedNotice
      message="Acces revocat de liderul grupului"
      onContinue={() => void signOut(null)}
    />
  );
}
