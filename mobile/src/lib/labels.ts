/** Romanian UI labels and formatting helpers. */
import type { Classification, Priority, TaskStatus } from '@/api/types';
import { colors } from '@/theme';

export const statusLabel: Record<TaskStatus, string> = {
  nou: 'Nou',
  acceptat: 'Acceptat',
  in_lucru: 'În lucru',
  in_revizuire: 'În revizuire',
  finalizat: 'Finalizat',
  refuzat: 'Refuzat',
  anulat: 'Anulat',
};

export const statusColor: Record<TaskStatus, string> = {
  nou: colors.accent,
  acceptat: colors.accent,
  in_lucru: colors.accent,
  in_revizuire: colors.gold,
  finalizat: colors.success,
  refuzat: colors.textMuted,
  anulat: colors.textMuted,
};

export const priorityLabel: Record<Priority, string> = {
  scazuta: 'Scăzută',
  normala: 'Normală',
  ridicata: 'Ridicată',
  urgenta: 'Urgentă',
};

export const classificationLabel: Record<Classification, string> = {
  nesecret: 'Nesecret',
  confidential: 'Confidențial',
  secret: 'Secret',
};

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** "în 2 zile", "în 5 h", "întârziat 3 h", "întârziat 2 zile". */
export function formatDeadline(isoDate: string, now = Date.now()) {
  const diff = new Date(isoDate).getTime() - now;
  const abs = Math.abs(diff);
  const amount =
    abs >= DAY
      ? `${Math.round(abs / DAY)} ${Math.round(abs / DAY) === 1 ? 'zi' : 'zile'}`
      : `${Math.max(1, Math.round(abs / HOUR))} h`;
  return diff >= 0 ? { text: `în ${amount}`, overdue: false } : { text: `întârziat ${amount}`, overdue: true };
}
