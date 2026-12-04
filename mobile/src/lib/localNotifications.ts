import { AppState, Platform } from 'react-native';
import * as Notifications from 'expo-notifications';

/**
 * Local phone notification for a live event (spec §8, delivery 2). Server push (FCM) is not used:
 * the app receives the event over the WebSocket and shows a LOCAL notification itself, but only
 * when it is in the background (in the foreground the on-thread notice is shown instead).
 * Bodies are generic: never task content in clear.
 */
let asked = false;

export async function localNotify(body: string) {
  if (Platform.OS === 'web' || AppState.currentState === 'active') return;
  try {
    if (!asked) {
      asked = true;
      const { status } = await Notifications.requestPermissionsAsync();
      if (status !== 'granted') return;
    }
    await Notifications.scheduleNotificationAsync({ content: { title: 'REȚEAUA', body }, trigger: null });
  } catch {
    // Notifications unavailable (e.g. denied or unsupported): the notification centre still has it.
  }
}
