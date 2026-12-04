/** Fixed parameters of the REȚEAUA crypto suite (spec §5). Changing any of them breaks compatibility. */

export const KEY_BYTES = 32; // AES-256
export const NONCE_BYTES = 12; // AES-GCM recommended nonce size (SP 800-38D)
export const TAG_BYTES = 16;

export const KDF_SALT_BYTES = 16;
export const PBKDF2_ITERATIONS = 600_000; // OWASP 2023 recommendation for PBKDF2-HMAC-SHA256

export const INFO_TASK_KEY = 'RETEAUA-task-key-v1';
export const INFO_AUTH_KEY = 'RETEAUA-auth-v1';
export const INFO_BACKUP_KEY = 'RETEAUA-backup-v1';
export const AAD_KEY_BACKUP = 'RETEAUA-key-backup-v1';

export const P256_PUBLIC_BYTES = 65; // uncompressed point
export const MLKEM768_PUBLIC_BYTES = 1184;
export const MLKEM768_CIPHERTEXT_BYTES = 1088;
export const ED25519_PUBLIC_BYTES = 32;
