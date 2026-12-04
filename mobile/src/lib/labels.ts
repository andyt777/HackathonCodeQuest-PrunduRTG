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
  nou: colors.silk,
  acceptat: colors.silk,
  in_lucru: colors.silk,
  in_revizuire: colors.warning,
  finalizat: colors.success,
  refuzat: colors.textFaint,
  anulat: colors.textFaint,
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
  // Real tasks may have no deadline (sent as an empty string by the real client).
  if (!isoDate) return { text: 'fără termen', overdue: false };
  const diff = new Date(isoDate).getTime() - now;
  const abs = Math.abs(diff);
  const amount =
    abs >= DAY
      ? `${Math.round(abs / DAY)} ${Math.round(abs / DAY) === 1 ? 'zi' : 'zile'}`
      : `${Math.max(1, Math.round(abs / HOUR))} h`;
  return diff >= 0 ? { text: `în ${amount}`, overdue: false } : { text: `întârziat ${amount}`, overdue: true };
}

/** "acum", "acum 5 min", "acum 3 h", "acum 2 zile". */
export function formatAgo(isoDate: string, now = Date.now()) {
  const diff = Math.max(0, now - new Date(isoDate).getTime());
  if (diff < 60_000) return 'acum';
  if (diff < HOUR) return `acum ${Math.round(diff / 60_000)} min`;
  if (diff < DAY) return `acum ${Math.round(diff / HOUR)} h`;
  const d = Math.round(diff / DAY);
  return `acum ${d} ${d === 1 ? 'zi' : 'zile'}`;
}
