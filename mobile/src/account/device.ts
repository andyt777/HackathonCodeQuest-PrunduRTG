import * as Device from 'expo-device';

import type { DeviceInfo } from '@/account/flows.ts';
import { loadDeviceId } from '@/store/secure';

/** Describes this phone for the server's device list (shown on the „Dispozitive” screen). */
export async function currentDevice(): Promise<DeviceInfo> {
  return {
    id: await loadDeviceId(),
    name: (Device.deviceName ?? Device.modelName ?? 'Telefon').slice(0, 100),
    model: `${Device.modelName ?? 'necunoscut'} · ${Device.osName ?? ''} ${Device.osVersion ?? ''}`.trim().slice(0, 100),
  };
}

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/;

export function validateEmail(email: string): string | null {
  return EMAIL_RE.test(email.trim()) ? null : 'Adresă de email invalidă.';
}

/** Checked on the phone: the server never sees the password, only the derived key. */
export function validatePassword(password: string): string | null {
  if (password.length < 12) return 'Parola trebuie să aibă cel puțin 12 caractere.';
  if (password.length > 128) return 'Parola este prea lungă.';
  return null;
}
