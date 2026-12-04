import { StyleSheet, View, type ViewProps } from 'react-native';

import { colors, radius } from '@/theme';

type Props = ViewProps & { level?: 'base' | 'raised'; rounded?: number };

/** A card surface: one step above the ink, hairline border and a faint highlight on the top edge. */
export function Surface({ style, level = 'base', rounded = radius.card, ...rest }: Props) {
  return (
    <View
      style={[
        styles.root,
        { borderRadius: rounded, backgroundColor: level === 'raised' ? colors.surfaceRaised : colors.surface },
        style,
      ]}
      {...rest}
    />
  );
}

const styles = StyleSheet.create({
  root: {
    borderWidth: 1,
    borderColor: colors.border,
    borderTopColor: colors.edge,
  },
});
