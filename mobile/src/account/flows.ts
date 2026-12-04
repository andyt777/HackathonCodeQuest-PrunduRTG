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
  envelopesHash,
  sha256Hex,
  unwrapTaskKey,
  verifyAction,
  wipe,
  wrapTaskKey,
  type Identity,
  type SigFields,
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

/** Public keys of someone the task key is wrapped for. */
export type Recipient = { userId: string; ecdhPublic: Uint8Array; mlkemPublic: Uint8Array };

export type PublicKeysDto = { user_id: string; name: string; ecdh: string | null; mlkem: string | null; sign: string | null };

export function recipientFromDto(dto: PublicKeysDto): Recipient {
  if (!dto.ecdh || !dto.mlkem) throw new Error(`${dto.name} nu are încă chei de criptare.`);
  return { userId: dto.user_id, ecdhPublic: fromBase64(dto.ecdh), mlkemPublic: fromBase64(dto.mlkem) };
}

export function selfRecipient(identity: Identity, userId: string): Recipient {
  return { userId, ecdhPublic: identity.ecdhPublic, mlkemPublic: identity.mlkemPublic };
}

export type NewTaskInput = {
  title: string;
  description: string;
  classification: Classification;
  priority: Priority;
  deadline?: string | null;
};

function envelopeDto(taskKey: Uint8Array, r: Recipient, taskId: string, keyVersion: number) {
  const env = wrapTaskKey(taskKey, r, { taskId, userId: r.userId, keyVersion });
  return {
    user_id: r.userId,
    key_version: keyVersion,
    ephemeral_pub: toBase64(env.ephemeralPub),
    mlkem_ciphertext: toBase64(env.mlkemCiphertext),
    nonce: toBase64(env.nonce),
    ciphertext: toBase64(env.ciphertext),
  };
}

/**
 * Encrypts a new task (or subtask) on the phone with a fresh task key and wraps that key
 * for exactly the given recipients – the initial "circle of those who know".
 */
export function encryptNewTask(creatorId: string, recipients: Recipient[], input: NewTaskInput) {
  const id = uuidv4();
  const keyVersion = 1;
  const taskKey = newTaskKey();
  const aad = { taskId: id, keyVersion, classification: input.classification, creatorId };
  try {
    const unique = [...new Map(recipients.map((r) => [r.userId, r])).values()];
    return {
      id,
      classification: input.classification,
      priority: input.priority,
      deadline: input.deadline ?? null,
      title: toBase64(sealText(taskKey, input.title, taskFieldAad(aad, 'title'))),
      description: toBase64(sealText(taskKey, input.description, taskFieldAad(aad, 'description'))),
      envelopes: unique.map((r) => envelopeDto(taskKey, r, id, keyVersion)),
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

export type AssignmentDto = {
  id: string;
  assignee_id: string;
  assignee_name: string;
  assignee_type: string;
  group_id: string | null;
  delegated_by: string;
  status: 'pending' | 'accepted' | 'refused' | 'withdrawn' | 'delegated';
  created_at: string;
  refusal_reason: string | null;
  handoff_note: string | null;
};

export type SubtaskSummaryDto = {
  id: string;
  status: string;
  classification: Classification;
  deadline: string | null;
  assignee_name: string | null;
  i_have_key: boolean;
};

export type TaskDto = {
  id: string;
  parent_id: string | null;
  group_id: string | null;
  creator_id: string;
  status: string;
  priority: Priority;
  classification: Classification;
  deadline: string | null;
  delegation_count: number;
  key_version: number;
  created_at: string;
  accepted_at: string | null;
  completed_at: string | null;
  title: string;
  description: string;
  result: string | null;
  my_envelope: EnvelopeDto | null;
  assignments: AssignmentDto[];
  progress: { done: number; total: number };
  key_holders: string[];
  former_holders: string[];
  circle_closed: boolean;
  rekey_recipients: string[] | null;
  category: string | null;
  delegation_limit: number;
  returned: boolean;
  content_signature: string | null;
  content_signed_by: string | null;
  content_signed_action: string | null;
  allowed_actions: string[];
  subtasks: SubtaskSummaryDto[] | null;
};

export type DecryptedTask = TaskDto & {
  plainTitle: string;
  plainDescription: string;
  plainResult: string | null;
  /** assignment id -> decrypted refusal reason */
  plainRefusals: Record<string, string>;
  /** assignment id -> decrypted handoff note */
  plainHandoffs: Record<string, string>;
};

type NoteField = 'title' | 'description' | 'result' | 'refusal_reason' | 'handoff_note';

function aadFor(task: TaskDto, keyVersion: number) {
  return { taskId: task.id, keyVersion, classification: task.classification, creatorId: task.creator_id };
}

/** Recovers the task key from the caller's own envelope. The caller must wipe it after use. */
export function unwrapMyTaskKey(task: TaskDto, identity: Identity, userId: string): Uint8Array {
  const env = task.my_envelope;
  if (!env) throw new Error('Nu ai cheia acestui task.');
  return unwrapTaskKey(
    {
      ephemeralPub: fromBase64(env.ephemeral_pub),
      mlkemCiphertext: fromBase64(env.mlkem_ciphertext),
      nonce: fromBase64(env.nonce),
      ciphertext: fromBase64(env.ciphertext),
    },
    identity,
    { taskId: task.id, userId, keyVersion: env.key_version },
  );
}

/** Encrypts a note attached to a task (result, refusal reason) with that task's key. */
export function encryptTaskNote(task: TaskDto, identity: Identity, userId: string, field: NoteField, text: string): string {
  const taskKey = unwrapMyTaskKey(task, identity, userId);
  try {
    return toBase64(sealText(taskKey, text, taskFieldAad(aadFor(task, task.key_version), field)));
  } finally {
    wipe(taskKey);
  }
}

/** Unwraps the caller's envelope and decrypts the task content – in memory only. */
export function decryptTask(task: TaskDto, identity: Identity, userId: string): DecryptedTask {
  const taskKey = unwrapMyTaskKey(task, identity, userId);
  const aad = aadFor(task, task.my_envelope!.key_version);
  const open = (field: NoteField, sealed: string) => openText(taskKey, fromBase64(sealed), taskFieldAad(aad, field));
  try {
    const plainRefusals: Record<string, string> = {};
    const plainHandoffs: Record<string, string> = {};
    for (const a of task.assignments ?? []) {
      if (a.refusal_reason) {
        try {
          plainRefusals[a.id] = open('refusal_reason', a.refusal_reason);
        } catch {
          plainRefusals[a.id] = '(motiv indescifrabil)';
        }
      }
      if (a.handoff_note) {
        try {
          plainHandoffs[a.id] = open('handoff_note', a.handoff_note);
        } catch {
          plainHandoffs[a.id] = '(notă indescifrabilă)';
        }
      }
    }
    return {
      ...task,
      plainTitle: open('title', task.title),
      plainDescription: open('description', task.description),
      plainResult: task.result ? open('result', task.result) : null,
      plainRefusals,
      plainHandoffs,
    };
  } finally {
    wipe(taskKey);
  }
}

/**
 * Delegation: the delegator unwraps the task key from their own envelope and wraps it for the
 * new recipients (current key version). Nothing in clear leaves the phone.
 */
export function wrapForRecipients(task: TaskDto, identity: Identity, userId: string, recipients: Recipient[]) {
  const taskKey = unwrapMyTaskKey(task, identity, userId);
  try {
    return recipients.map((r) => envelopeDto(taskKey, r, task.id, task.key_version));
  } finally {
    wipe(taskKey);
  }
}

/**
 * Closing the circle (spec §5): decrypt with the current key, re-encrypt everything with a NEW
 * key (version + 1) and wrap it only for the people who keep access. Former holders still have
 * the old key, but the server now stores only content encrypted with the new one.
 */
export function buildRekey(task: TaskDto, identity: Identity, userId: string, keep: Recipient[]) {
  const plain = decryptTask(task, identity, userId);
  const keyVersion = task.key_version + 1;
  const taskKey = newTaskKey();
  const aad = { taskId: task.id, keyVersion, classification: task.classification, creatorId: task.creator_id };
  try {
    return {
      key_version: keyVersion,
      title: toBase64(sealText(taskKey, plain.plainTitle, taskFieldAad(aad, 'title'))),
      description: toBase64(sealText(taskKey, plain.plainDescription, taskFieldAad(aad, 'description'))),
      result: plain.plainResult === null ? null : toBase64(sealText(taskKey, plain.plainResult, taskFieldAad(aad, 'result'))),
      envelopes: keep.map((r) => envelopeDto(taskKey, r, task.id, keyVersion)),
    };
  } finally {
    wipe(taskKey);
  }
}

// --- Signed actions (spec §10) – the server verifies them with the user's Ed25519 key ---------

/** Fields of a signed task creation (subtask: group + parent + assignee; own task: assignee = creator). */
export function createFields(
  payload: { id: string; classification: Classification; title: string; description: string },
  ctx: { groupId: string | null; parentId: string | null; assigneeId: string },
): SigFields {
  return {
    a: 'task.create',
    cls: payload.classification,
    grp: ctx.groupId ?? '',
    h: sha256Hex(fromBase64(payload.title), fromBase64(payload.description)),
    par: ctx.parentId ?? '',
    task: payload.id,
    to: ctx.assigneeId,
    v: 1,
  };
}

export function statusFields(task: TaskDto, status: string, note: string | null): SigFields {
  return {
    a: 'task.status',
    h: sha256Hex(note ? fromBase64(note) : new Uint8Array()),
    st: status,
    task: task.id,
    v: task.key_version,
  };
}

export function delegateFields(task: TaskDto, to: string, envelopes: EnvelopeDto[]): SigFields {
  return { a: 'task.delegate', env: envelopesHash(envelopes), task: task.id, to, v: task.key_version };
}

export function rekeyFields(
  taskId: string,
  rekey: { key_version: number; title: string; description: string; result: string | null },
): SigFields {
  return {
    a: 'task.rekey',
    h: sha256Hex(
      fromBase64(rekey.title),
      fromBase64(rekey.description),
      rekey.result ? fromBase64(rekey.result) : new Uint8Array(),
    ),
    task: taskId,
    v: rekey.key_version,
  };
}

/**
 * Who vouches for the content now shown (the creator at creation, or whoever closed the circle).
 * true/false when the task is signed; null when it carries no signature.
 */
export function verifyContentSignature(task: TaskDto, signerPublic: Uint8Array): boolean | null {
  if (!task.content_signature || !task.content_signed_by) return null;
  let fields: SigFields;
  if (task.content_signed_action === 'task.rekey') {
    fields = rekeyFields(task.id, {
      key_version: task.key_version,
      title: task.title,
      description: task.description,
      result: task.result,
    });
  } else {
    const first = [...task.assignments].sort((a, b) => a.created_at.localeCompare(b.created_at))[0];
    fields = createFields(task, {
      groupId: task.group_id,
      parentId: task.parent_id,
      assigneeId: first?.assignee_id ?? task.creator_id,
    });
  }
  return verifyAction(signerPublic, fields, task.content_signature);
}
