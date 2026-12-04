import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';

import { useUnreadCount } from '@/api/hooks';
import { Text } from '@/components/ui/Text';
import { colors } from '@/theme';

/** Bell with the unread count (§14.2 shared header). */
export function NotificationBell({ framed = true }: { framed?: boolean }) {
  const unread = useUnreadCount();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={unread ? `Notificări, ${unread} necitite` : 'Notificări'}
      hitSlop={8}
      onPress={() => router.push('/notifications')}
      style={framed ? styles.frame : undefined}>
      <Ionicons name={unread ? 'notifications' : 'notifications-outline'} size={19} color={colors.text} />
      {unread > 0 && (
        <View style={styles.badge}>
          <Text style={styles.badgeText}>{unread > 9 ? '9+' : unread}</Text>
        </View>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  frame: {
    width: 42,
    height: 42,
    borderRadius: 21,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surfaceRaised,
    borderWidth: 1,
    borderColor: colors.border,
  },
  badge: {
    position: 'absolute',
    top: -3,
    right: -3,
    minWidth: 18,
    height: 18,
    paddingHorizontal: 4,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.action,
    borderWidth: 2,
    borderColor: colors.background,
  },
  badgeText: { color: colors.onAction, fontSize: 9.5, fontWeight: '800' },
});
