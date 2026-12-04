import { router } from 'expo-router';

import { Button } from '@/components/Button';
import { PlaceholderScreen } from '@/components/PlaceholderScreen';

export default function HomeScreen() {
  return (
    <PlaceholderScreen
      stage="E6"
      title="Acasă"
      description="Conținut după rol: managerul vede indicatorii și grupurile, liderul „Ai N decizii de luat”, membrul taskurile primite azi și cele în lucru.">
      <Button label="Task nou" onPress={() => router.push('/task/new')} />
      <Button label="Setări" variant="secondary" onPress={() => router.push('/settings')} />
    </PlaceholderScreen>
  );
}
