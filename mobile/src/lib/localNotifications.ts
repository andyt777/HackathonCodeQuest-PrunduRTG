import { AppState, Platform } from 'react-native';
import * as Notifications from 'expo-notifications';

/**
 * Local phone notification for a live event (spec §8, delivery 2). Server push (FCM) is not used:
 * the app receives the event over the WebSocket and shows a LOCAL notification itself, but only
 * when it is in the background (in the foreground the on-thread notice is shown instead).
 * Bodies are generic: never task content in clear.
 */
const CHANNEL = 'reteaua';
let granted = false;
let prepared: Promise<void> | null = null;

// The OS shows background notifications itself; this decides how one looks if it lands in the foreground.
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

/**
 * Asks for permission while the app is on screen (Android 13+ cannot show the dialog from the
 * background) and creates a high-importance channel, so the notice drops from the status bar.
 */
export function prepareNotifications(): Promise<void> {
  if (Platform.OS === 'web') return Promise.resolve();
  prepared ??= (async () => {
    try {
      if (Platform.OS === 'android') {
        await Notifications.setNotificationChannelAsync(CHANNEL, {
          name: 'Taskuri și aprobări',
          // eslint-disable-next-line import/namespace -- re-exported enum the import plugin cannot resolve
          importance: Notifications.AndroidImportance.MAX,
          vibrationPattern: [0, 200, 120, 200],
          // eslint-disable-next-line import/namespace -- re-exported enum the import plugin cannot resolve
          lockscreenVisibility: Notifications.AndroidNotificationVisibility.PRIVATE,
        });
      }
      const current = await Notifications.getPermissionsAsync();
      granted = current.granted || (await Notifications.requestPermissionsAsync()).granted;
    } catch {
      granted = false;
    }
  })();
  return prepared;
}

export async function localNotify(body: string) {
  if (Platform.OS === 'web' || AppState.currentState === 'active') return;
  try {
    await prepareNotifications();
    if (!granted) return;
    await Notifications.scheduleNotificationAsync({
      content: { title: 'REȚEAUA', body, sound: true },
      trigger: Platform.OS === 'android' ? { channelId: CHANNEL } : null,
    });
  } catch {
    // Notifications unavailable (e.g. denied or unsupported): the notification centre still has it.
  }
}
