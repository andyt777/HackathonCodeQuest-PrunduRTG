import type { ComponentRef, ReactNode, Ref } from 'react';
import { StyleSheet, View, type ViewProps } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Defs, RadialGradient, Rect, Stop } from 'react-native-svg';

import { colors } from '@/theme';

type Props = ViewProps & {
  children: ReactNode;
  /** Skip the top safe-area padding (screens under a stack header). */
  noTopInset?: boolean;
  ref?: Ref<ComponentRef<typeof View>>;
};

/** Ink background with a soft haze of light from the top: gives every screen depth. */
export function Screen({ children, style, noTopInset, ref, ...rest }: Props) {
  const insets = useSafeAreaInsets();
  return (
    <View ref={ref} style={[styles.root, { paddingTop: noTopInset ? 0 : insets.top }, style]} {...rest}>
      <View style={styles.glow} pointerEvents="none">
        <Svg width="100%" height="100%">
          <Defs>
            <RadialGradient id="haze" cx="50%" cy="0%" rx="85%" ry="100%">
              <Stop offset="0" stopColor="#1C2740" stopOpacity="1" />
              <Stop offset="0.55" stopColor={colors.backgroundGlow} stopOpacity="0.55" />
              <Stop offset="1" stopColor={colors.background} stopOpacity="0" />
            </RadialGradient>
          </Defs>
          <Rect x="0" y="0" width="100%" height="100%" fill="url(#haze)" />
        </Svg>
      </View>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  glow: { position: 'absolute', top: 0, left: 0, right: 0, height: 380 },
});
