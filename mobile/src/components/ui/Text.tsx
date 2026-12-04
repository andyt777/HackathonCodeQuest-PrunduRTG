import { StyleSheet, Text as RNText, type TextProps, type TextStyle } from 'react-native';

import { fonts } from '@/theme';

const FAMILY: Record<string, string> = {
  '100': fonts.regular,
  '200': fonts.regular,
  '300': fonts.regular,
  '400': fonts.regular,
  normal: fonts.regular,
  '500': fonts.medium,
  '600': fonts.semibold,
  '700': fonts.bold,
  bold: fonts.bold,
  '800': fonts.extrabold,
  '900': fonts.extrabold,
};

/**
 * App-wide Text: Manrope in the weight the style asks for, tabular figures by default.
 * Custom fonts ignore `fontWeight` on Android, so the weight picks the font file instead.
 * An explicit fontFamily (e.g. monospace for key fingerprints) is left alone.
 */
export function Text({ style, ...rest }: TextProps) {
  const flat: TextStyle = StyleSheet.flatten(style) ?? {};
  if (flat.fontFamily) return <RNText {...rest} style={style} />;
  const family = FAMILY[String(flat.fontWeight ?? '400')] ?? fonts.regular;
  return <RNText {...rest} style={[styles.base, style, { fontFamily: family, fontWeight: 'normal' }]} />;
}

export type { TextProps };

const styles = StyleSheet.create({ base: { fontVariant: ['tabular-nums'] } });
