/**
 * REȚEAUA visual identity (spec §14.1). Dark-only theme: navy/graphite background,
 * cyan accent, discreet gold for highlights, red ONLY for alerts, green for success.
 */
export const colors = {
  background: '#0E1626',
  card: '#16223A',
  cardElevated: '#1D2B47',
  border: '#24324F',
  accent: '#4FC3F7',
  gold: '#D4B062',
  danger: '#E5484D',
  success: '#5DCAA5',
  text: '#E8EEF8',
  textMuted: '#8C9AB5',
  redaction: '#000000',
} as const;

export const typography = {
  title: 18,
  subtitle: 16,
  body: 14,
  bodySmall: 13,
  label: 11,
} as const;

export const radius = {
  card: 12,
  button: 10,
} as const;

export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
} as const;
