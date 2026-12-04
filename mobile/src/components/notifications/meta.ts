import type Ionicons from '@expo/vector-icons/Ionicons';

import type { NotificationType } from '@/api/types';
import { colors } from '@/theme';

type Meta = { icon: keyof typeof Ionicons.glyphMap; color: string; label: string };

/** Icon, colour and short label per notification type (colours keep their single meaning). */
export const NOTIFICATION_META: Record<NotificationType, Meta> = {
  'task.assigned': { icon: 'mail-unread-outline', color: colors.text, label: 'Task primit' },
  'task.accepted': { icon: 'checkmark-done-outline', color: colors.silk, label: 'Acceptat' },
  'task.refused': { icon: 'arrow-undo-outline', color: colors.warning, label: 'Refuzat' },
  'task.submitted': { icon: 'hourglass-outline', color: colors.warning, label: 'De aprobat' },
  'task.approved': { icon: 'ribbon-outline', color: colors.gold, label: 'Aprobat' },
  'task.completed': { icon: 'checkmark-circle-outline', color: colors.success, label: 'Finalizat' },
  'task.parent_completed': { icon: 'sparkles-outline', color: colors.gold, label: 'Task principal închis' },
  'task.deadline_warning': { icon: 'alarm-outline', color: colors.warning, label: 'Termen în pericol' },
  'device.revoked': { icon: 'phone-portrait-outline', color: colors.danger, label: 'Dispozitiv revocat' },
  'sentinel.alert': { icon: 'warning-outline', color: colors.danger, label: 'Alertă Santinela' },
};
