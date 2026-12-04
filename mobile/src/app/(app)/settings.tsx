import { Button } from '@/components/Button';
import { PlaceholderScreen } from '@/components/PlaceholderScreen';
import { useSession } from '@/store/session';

export default function SettingsScreen() {
  const signOut = useSession((s) => s.signOut);

  return (
    <PlaceholderScreen
      stage="E2 · E7"
      title="Setări"
      description="Amprenta cheii + cod QR, biometrie pornită/oprită, jurnalul local, ultima sincronizare.">
      <Button label="Deconectare" variant="secondary" onPress={signOut} />
    </PlaceholderScreen>
  );
}
