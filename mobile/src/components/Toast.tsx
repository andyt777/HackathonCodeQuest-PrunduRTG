import Ionicons from '@expo/vector-icons/Ionicons';
import { useCallback, useRef, useState } from 'react';
import { StyleSheet } from 'react-native';
import Animated, { FadeInUp, FadeOutUp } from 'react-native-reanimated';

import { Text } from '@/components/ui/Text';
import { colors } from '@/theme';

type ToastIcon = keyof typeof Ionicons.glyphMap;
type ToastState = { key: number; text: string; icon: ToastIcon } | null;

/**
 * Toast that drops in from the top (spec §14.1). Usage:
 *   const toast = useToast();  …  toast.show('Aprobat', 'checkmark');  …  {toast.element}
 */
export function useToast(durationMs = 2200) {
  const [state, setState] = useState<ToastState>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const show = useCallback(
    (text: string, icon: ToastIcon = 'information-circle-outline') => {
      const key = Date.now();
      setState({ key, text, icon });
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setState(null), durationMs);
    },
    [durationMs],
  );

  const element = state ? (
    <Animated.View key={state.key} entering={FadeInUp.springify()} exiting={FadeOutUp} style={styles.toast}>
      <Ionicons name={state.icon} size={15} color={colors.text} />
      <Text style={styles.text}>{state.text}</Text>
    </Animated.View>
  ) : null;

  return { show, element };
}

const styles = StyleSheet.create({
  toast: {
    position: 'absolute',
    top: 54,
    alignSelf: 'center',
    zIndex: 100,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 999,
    backgroundColor: colors.cardElevated,
    borderWidth: 1,
    borderColor: colors.border,
  },
  text: { color: colors.text, fontSize: 13, fontWeight: '500' },
});
