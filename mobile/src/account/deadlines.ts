/** Simple deadline presets (no native date picker needed in Expo Go). */
export type DeadlinePreset = 'none' | '1d' | '3d' | '7d' | '14d' | '30d';

export const DEADLINE_OPTIONS: { value: DeadlinePreset; label: string }[] = [
  { value: 'none', label: 'Fără termen' },
  { value: '1d', label: 'Mâine' },
  { value: '3d', label: '3 zile' },
  { value: '7d', label: 'O săptămână' },
  { value: '14d', label: '2 săptămâni' },
  { value: '30d', label: 'O lună' },
];

const DAYS: Record<Exclude<DeadlinePreset, 'none'>, number> = { '1d': 1, '3d': 3, '7d': 7, '14d': 14, '30d': 30 };

export function presetToDate(preset: DeadlinePreset): string | null {
  if (preset === 'none') return null;
  const d = new Date();
  d.setDate(d.getDate() + DAYS[preset]);
  d.setHours(18, 0, 0, 0);
  return d.toISOString();
}

export function formatDeadline(iso: string | null): string {
  if (!iso) return 'fără termen';
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()}`;
}

export function isOverdue(iso: string | null, status: string): boolean {
  return !!iso && new Date(iso) < new Date() && !['finalizat', 'anulat'].includes(status);
}
