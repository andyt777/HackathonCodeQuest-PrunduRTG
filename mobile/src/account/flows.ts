/**
 * Account and task flows that involve cryptography. Pure TypeScript (no React Native
 * imports), shared by the app and by the end-to-end integration test.
 */
import type { Http } from '../api/http.ts';
import {
  decryptKeyBackup,
  deriveAccountKeys,
  encryptKeyBackup,
  fromBase64,
  generateIdentity,
  newTaskKey,
  openText,
  PBKDF2_ITERATIONS,
  randomBytes,
  sealText,
  taskFieldAad,
  toBase64,
  toHex,
  unwrapTaskKey,
  wipe,
  wrapTaskKey,
  type Identity,
} from '../crypto/index.ts';

export type DeviceInfo = { id?: string | null; name: string; model: string };

export type Tokens = {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  device_id: string;
  user_id: string;
};

export type AuthStage = 'keys' | 'kdf' | 'server' | 'restore';
export type ProgressFn = (stage: AuthStage, fraction?: number) => void;

export type AuthResult = { tokens: Tokens; identity: Identity };

/**
 * Registration: generate the three key pairs, derive authKey/backupKey from the password,
 * encrypt the private keys with backupKey, send ONLY public keys + encrypted backup + authKey.
 */
export async function registerAccount(
  http: Http,
  input: { name: string; email: string; password: string; device: DeviceInfo },
  onProgress: ProgressFn = () => {},
): Promise<AuthResult> {
  onProgress('keys');
  const identity = generateIdentity();
  const salt = randomBytes(16);
  const { authKey, backupKey } = await deriveAccountKeys(input.password, salt, (f) => onProgress('kdf', f));
  try {
    const backup = encryptKeyBackup(identity, backupKey);
    onProgress('server');
    const tokens = await http<Tokens>('/auth/register', {
      method: 'POST',
      body: {
        name: input.name,
        email: input.email,
        auth_key: toBase64(authKey),
        device: { name: input.device.name, model: input.device.model },
        public_keys: {
          ecdh: toBase64(identity.ecdhPublic),
          mlkem: toBase64(identity.mlkemPublic),
          sign: toBase64(identity.signPublic),
        },
        key_backup: { ciphertext: toBase64(backup), salt: toBase64(salt) },
      },
    });
    return { tokens, identity };
  } finally {
    wipe(authKey, backupKey);
  }
}

type Prelogin = { kdf: string; iterations: number; salt: string };

/**
 * Login on a (possibly new) phone: get the salt, derive keys from the password, authenticate
 * with authKey, download the encrypted key backup and open it locally with backupKey.
 */
export async function loginAccount(
  http: Http,
  input: { email: string; password: string; device: DeviceInfo },
  onProgress: ProgressFn = () => {},
): Promise<AuthResult> {
  const pre = await http<Prelogin>('/auth/prelogin', { method: 'POST', body: { email: input.email } });
  // The client enforces its own KDF parameters: a malicious server cannot weaken them.
  if (pre.kdf !== 'PBKDF2-HMAC-SHA256' || pre.iterations !== PBKDF2_ITERATIONS) {
    throw new Error('Parametri de derivare a cheii neașteptați de la server.');
  }
  const salt = fromBase64(pre.salt);
  if (salt.length !== 16) throw new Error('Salt invalid primit de la server.');
  const { authKey, backupKey } = await deriveAccountKeys(input.password, salt, (f) => onProgress('kdf', f));
  try {
    onProgress('server');
    const tokens = await http<Tokens>('/auth/login', {
      method: 'POST',
      body: { email: input.email, auth_key: toBase64(authKey), device: input.device },
    });
    onProgress('restore');
    const backup = await http<{ ciphertext: string | null }>('/users/me/key-backup', { token: tokens.access_token });
    if (!backup.ciphertext) throw new Error('Contul nu are un backup al cheilor.');
    const identity = decryptKeyBackup(fromBase64(backup.ciphertext), backupKey);
    return { tokens, identity };
  } finally {
    wipe(authKey, backupKey);
  }
}

/** RFC 4122 version 4 UUID from the CSPRNG (no platform-specific API needed). */
export function uuidv4(): string {
  const b = randomBytes(16);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = toHex(b);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export type Classification = 'nesecret' | 'confidential' | 'secret';
export type Priority = 'scazuta' | 'normala' | 'ridicata' | 'urgenta';

export type NewTaskInput = {
  title: string;
  description: string;
  classification: Classification;
  priority: Priority;
  deadline?: string | null;
};

/** Encrypts a new task on the phone and wraps its key for the creator. */
export function encryptNewTask(identity: Identity, userId: string, input: NewTaskInput) {
  const id = uuidv4();
  const keyVersion = 1;
  const taskKey = newTaskKey();
  const aad = { taskId: id, keyVersion, classification: input.classification, creatorId: userId };
  try {
    const env = wrapTaskKey(taskKey, identity, { taskId: id, userId, keyVersion });
    return {
      id,
      classification: input.classification,
      priority: input.priority,
      deadline: input.deadline ?? null,
      title: toBase64(sealText(taskKey, input.title, taskFieldAad(aad, 'title'))),
      description: toBase64(sealText(taskKey, input.description, taskFieldAad(aad, 'description'))),
      envelopes: [
        {
          user_id: userId,
          key_version: keyVersion,
          ephemeral_pub: toBase64(env.ephemeralPub),
          mlkem_ciphertext: toBase64(env.mlkemCiphertext),
          nonce: toBase64(env.nonce),
          ciphertext: toBase64(env.ciphertext),
        },
      ],
    };
  } finally {
    wipe(taskKey);
  }
}

export type EnvelopeDto = {
  user_id: string;
  key_version: number;
  ephemeral_pub: string;
  mlkem_ciphertext: string;
  nonce: string;
  ciphertext: string;
};

export type TaskDto = {
  id: string;
  parent_id: string | null;
  creator_id: string;
  status: string;
  priority: Priority;
  classification: Classification;
  deadline: string | null;
  delegation_count: number;
  key_version: number;
  created_at: string;
  title: string;
  description: string;
  result: string | null;
  my_envelope: EnvelopeDto | null;
};

export type DecryptedTask = TaskDto & { plainTitle: string; plainDescription: string };

/** Unwraps the caller's envelope and decrypts the task content – in memory only. */
export function decryptTask(task: TaskDto, identity: Identity, userId: string): DecryptedTask {
  const env = task.my_envelope;
  if (!env) throw new Error('Nu ai cheia acestui task.');
  const taskKey = unwrapTaskKey(
    {
      ephemeralPub: fromBase64(env.ephemeral_pub),
      mlkemCiphertext: fromBase64(env.mlkem_ciphertext),
      nonce: fromBase64(env.nonce),
      ciphertext: fromBase64(env.ciphertext),
    },
    identity,
    { taskId: task.id, userId, keyVersion: env.key_version },
  );
  const aad = {
    taskId: task.id,
    keyVersion: env.key_version,
    classification: task.classification,
    creatorId: task.creator_id,
  };
  try {
    return {
      ...task,
      plainTitle: openText(taskKey, fromBase64(task.title), taskFieldAad(aad, 'title')),
      plainDescription: openText(taskKey, fromBase64(task.description), taskFieldAad(aad, 'description')),
    };
  } finally {
    wipe(taskKey);
  }
}
