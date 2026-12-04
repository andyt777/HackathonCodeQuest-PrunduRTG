/**
 * REȚEAUA visual identity – "Mătase" (spider silk), warm night: silk in lamplight. Dark only.
 *
 * Every colour has ONE meaning:
 *   accent (honey) → the key, encryption, the circle of people who know. Nothing else.
 *   action        → primary buttons (near-white, like silk catching light).
 *   gold (sage)   → approved / achieved.
 *   warning       → needs attention (deadline, about to reject).
 *   danger        → security alerts only (Santinela, revoked, quarantine).
 *   classification.* → Nesecret / Confidențial / Secret, the same everywhere.
 */
import type { Classification } from '@/api/types';

const palette = {
  ink: '#14110E',
  haze: '#241D16',
  surface: '#1E1A16',
  raised: '#26211C',
  high: '#322A22',
  silk: '#D9CDBB',
  pearl: '#F3EDE4',
  dew: '#F2B84B',
  gold: '#9CCB7A',
  amber: '#E8894A',
  red: '#E5484D',
  green: '#9CCB7A',
  slate: '#8A7F72',
  orchid: '#E07A5F',
} as const;

export const colors = {
  background: palette.ink,
  backgroundGlow: palette.haze,
  surface: palette.surface,
  surfaceRaised: palette.raised,
  surfaceHigh: palette.high,
  border: 'rgba(217,205,187,0.09)',
  borderStrong: 'rgba(217,205,187,0.18)',
  /** 1px highlight on the top edge of raised surfaces. */
  edge: 'rgba(255,255,255,0.07)',
  silk: palette.silk,

  text: palette.pearl,
  textMuted: '#A89A88',
  textFaint: '#73685B',

  accent: palette.dew,
  accentSoft: 'rgba(242,184,75,0.13)',
  action: palette.pearl,
  onAction: palette.ink,
  gold: palette.gold,
  goldSoft: 'rgba(156,203,122,0.14)',
  /** Dark ink for text on gold / on light pills. */
  ink: '#1A1406',
  warning: palette.amber,
  warningSoft: 'rgba(232,137,74,0.14)',
  danger: palette.red,
  success: palette.green,
  /** Light "paper" objects: pills, slips, envelope. */
  paper: '#F1E9DC',
  paperInk: '#1E1A16',
  redaction: '#000000',

  // Legacy names kept so older screens keep working while they move to the roles above.
  card: palette.surface,
  cardElevated: palette.raised,
} as const;

export const classificationColor: Record<Classification, string> = {
  nesecret: palette.slate,
  confidential: palette.dew,
  secret: palette.orchid,
};

/** Manrope families by weight (custom fonts ignore fontWeight on Android). */
export const fonts = {
  regular: 'Manrope_400Regular',
  medium: 'Manrope_500Medium',
  semibold: 'Manrope_600SemiBold',
  bold: 'Manrope_700Bold',
  extrabold: 'Manrope_800ExtraBold',
} as const;

export const typography = {
  display: 28,
  title: 18,
  subtitle: 16,
  body: 14,
  bodySmall: 13,
  label: 11,
} as const;

/** One radius scale for the whole app. */
export const radius = {
  xs: 6,
  sm: 10,
  md: 14,
  lg: 20,
  xl: 28,
  pill: 999,
  card: 20,
  button: 14,
} as const;

export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  screen: 22,
} as const;

/** Stable hue per person: a gradient chosen from the user id (avatars, web nodes). */
const PERSON_GRADIENTS: [string, string][] = [
  ['#7FF5DF', '#2BB8A3'],
  ['#F5B8FF', '#C04FE0'],
  ['#FFD99A', '#E59A2E'],
  ['#A9D4FF', '#4F7FE8'],
  ['#C7F0A4', '#62B84A'],
  ['#FFB3C7', '#E0587F'],
  ['#D6C8FF', '#8165E8'],
  ['#9FF0F5', '#2C9FC2'],
];

export function personGradient(id: string): [string, string] {
  let h = 0;
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return PERSON_GRADIENTS[h % PERSON_GRADIENTS.length];
}
