/**
 * End-to-end tests against a RUNNING backend, using exactly the code the app uses.
 *   E2E_API_URL=http://localhost:8000 \
 *   E2E_PROMOTE='bash ../scripts/promote.sh {email} {role} secret' npm run test:crypto
 * Skipped when E2E_API_URL is not set. E2E_PROMOTE sets a user's role/clearance (admin action).
 * One run performs ~8 register/login calls: start the API with e.g. RATE_LIMIT_AUTH=100/minute.
 */
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { test } from 'node:test';

import {
  buildRekey,
  createFields,
  decryptTask,
  delegateFields,
  rekeyFields,
  statusFields,
  verifyContentSignature,
  encryptNewTask,
  encryptTaskNote,
  loginAccount,
  recipientFromDto,
  registerAccount,
  selfRecipient,
  type AuthResult,
  type PublicKeysDto,
  type TaskDto,
  wrapForRecipients,
} from '../src/account/flows.ts';
import { ApiError, createHttp } from '../src/api/http.ts';
import { fingerprint, fromBase64, signAction, toBase64 } from '../src/crypto/index.ts';

const API = process.env.E2E_API_URL;
const PASSWORD = 'o-parola-lunga-de-test-123';
const http = API ? createHttp(API) : (null as never);

function promote(email: string, role: string) {
  execSync(process.env.E2E_PROMOTE!.replace('{email}', email).replace('{role}', role), { stdio: 'ignore' });
}

async function newUser(name: string, role: 'manager' | 'leader' | 'member' = 'member') {
  const email = `e2e-${name.toLowerCase()}-${Date.now()}@test.ro`;
  const res = await registerAccount(http, { name, email, password: PASSWORD, device: { name, model: 'test' } });
  if (role !== 'member') promote(email, role);
  else promote(email, 'member'); // sets clearance to 'secret' for the test
  return { ...res, email, token: res.tokens.access_token, id: res.tokens.user_id };
}

const keysOf = async (me: { token: string }, userId: string) =>
  recipientFromDto(await http<PublicKeysDto>(`/users/${userId}/public-keys`, { token: me.token }));

test('phone A creates a task; phone B logs in, recovers keys and decrypts it', { skip: !API }, async () => {
  const a = await newUser('Ana', 'leader');
  const payload = encryptNewTask(a.id, [selfRecipient(a.identity, a.id)], {
    title: 'Analiza contractelor furnizor X',
    description: 'Verifică valoarea din anexa 2 – contradicție (1.200.000 vs 1.800.000 lei).',
    classification: 'confidential',
    priority: 'ridicata',
  });
  const created = await http<TaskDto>('/tasks', { method: 'POST', body: payload, token: a.token });
  assert.ok(!created.title.includes('Analiza'), 'server echoes ciphertext only');

  await assert.rejects(
    loginAccount(http, { email: a.email, password: 'parola-gresita-123', device: { name: 'B', model: 'Tab' } }),
    (e: unknown) => e instanceof ApiError && e.code === 'invalid_credentials',
  );

  const b: AuthResult = await loginAccount(http, { email: a.email, password: PASSWORD, device: { name: 'B', model: 'Tab' } });
  assert.equal(fingerprint(b.identity), fingerprint(a.identity), 'same identity recovered from the backup');
  const mine = (await http<TaskDto[]>('/tasks', { token: b.tokens.access_token })).find((t) => t.id === payload.id)!;
  const plain = decryptTask(mine, b.identity, b.tokens.user_id);
  assert.equal(plain.plainTitle, 'Analiza contractelor furnizor X');
});

test('manager → leader → member: group task, subtask, encrypted result, parent closes itself', { skip: !API }, async () => {
  const maria = await newUser('Maria', 'manager');
  const ana = await newUser('Ana');
  const mihai = await newUser('Mihai');

  const group = await http<{ id: string }>('/groups', {
    method: 'POST',
    token: maria.token,
    body: { name: `Juridic ${Date.now()}`, leader_id: ana.id, member_ids: [mihai.id] },
  });

  // Maria creates a group task: key wrapped for herself + the leader (fetched from the server).
  const deadline = new Date(Date.now() + 7 * 86400_000).toISOString();
  const parentPayload = encryptNewTask(
    maria.id,
    [selfRecipient(maria.identity, maria.id), await keysOf(maria, ana.id)],
    { title: 'Analiza contractelor furnizor X', description: 'Împarte pe echipă.', classification: 'confidential', priority: 'ridicata', deadline },
  );
  const parent = await http<TaskDto>('/tasks', {
    method: 'POST', token: maria.token, body: { ...parentPayload, group_id: group.id },
  });

  // Ana (leader) decrypts it and splits it: the subtask key goes only to Ana + Mihai.
  const anaView = await http<TaskDto>(`/tasks/${parent.id}`, { token: ana.token });
  assert.equal(decryptTask(anaView, ana.identity, ana.id).plainTitle, 'Analiza contractelor furnizor X');
  assert.ok(anaView.allowed_actions.includes('split'));
  const subPayload = encryptNewTask(ana.id, [selfRecipient(ana.identity, ana.id), await keysOf(ana, mihai.id)], {
    title: 'Verifică valoarea din anexa 2', description: 'Compară cu contractul.', classification: 'confidential', priority: 'normala', deadline,
  });
  const sub = await http<TaskDto>(`/tasks/${parent.id}/subtasks`, {
    method: 'POST', token: ana.token, body: { ...subPayload, assignee_id: mihai.id },
  });

  // Mihai cannot read the parent (not in its circle) but can read and work on his subtask.
  await assert.rejects(http(`/tasks/${parent.id}`, { token: mihai.token }), (e: unknown) => e instanceof ApiError && e.status === 403);
  let mihaiSub = await http<TaskDto>(`/tasks/${sub.id}`, { token: mihai.token });
  assert.equal(decryptTask(mihaiSub, mihai.identity, mihai.id).plainTitle, 'Verifică valoarea din anexa 2');
  for (const status of ['acceptat', 'in_lucru']) {
    mihaiSub = await http<TaskDto>(`/tasks/${sub.id}/status`, { method: 'PATCH', token: mihai.token, body: { status } });
  }
  const result = encryptTaskNote(mihaiSub, mihai.identity, mihai.id, 'result', 'Anexa 2 spune 1.800.000 lei – contradicție confirmată.');
  await http(`/tasks/${sub.id}/status`, { method: 'PATCH', token: mihai.token, body: { status: 'in_revizuire', result } });

  // Ana reads the encrypted result and approves → the parent closes automatically.
  const review = await http<TaskDto>(`/tasks/${sub.id}`, { token: ana.token });
  assert.match(decryptTask(review, ana.identity, ana.id).plainResult!, /contradicție confirmată/);
  assert.ok(review.allowed_actions.includes('finalizat'), 'the leader may approve');
  assert.ok(review.allowed_actions.includes('in_lucru'), 'the leader may send it back for rework');
  await http(`/tasks/${sub.id}/status`, { method: 'PATCH', token: ana.token, body: { status: 'finalizat' } });

  const closed = await http<TaskDto>(`/tasks/${parent.id}`, { token: maria.token });
  assert.equal(closed.status, 'finalizat');
  assert.deepEqual(closed.progress, { done: 1, total: 1 });
});

test('delegation chain with real keys, handoff note, then the circle closes (rekey)', { skip: !API }, async () => {
  const maria = await newUser('Maria', 'manager');
  const ana = await newUser('Ana');
  const mihai = await newUser('Mihai');
  const ioana = await newUser('Ioana');
  const group = await http<{ id: string }>('/groups', {
    method: 'POST', token: maria.token,
    body: { name: `Juridic ${Date.now()}`, leader_id: ana.id, member_ids: [mihai.id, ioana.id] },
  });
  const created = encryptNewTask(maria.id, [selfRecipient(maria.identity, maria.id), await keysOf(maria, ana.id)], {
    title: 'Notificare către furnizor', description: 'Termen 15.01.2027', classification: 'confidential', priority: 'normala',
  });
  let task = await http<TaskDto>('/tasks', { method: 'POST', token: maria.token, body: { ...created, group_id: group.id } });

  // Ana → Mihai: Ana wraps the EXISTING task key for Mihai on her phone.
  task = await http<TaskDto>(`/tasks/${task.id}`, { token: ana.token });
  await http(`/tasks/${task.id}/delegate`, {
    method: 'POST', token: ana.token,
    body: { to_user_id: mihai.id, envelopes: wrapForRecipients(task, ana.identity, ana.id, [await keysOf(ana, mihai.id)]) },
  });
  // Mihai accepts and passes it on to Ioana with an encrypted handoff note.
  let mv = await http<TaskDto>(`/tasks/${task.id}/status`, { method: 'PATCH', token: mihai.token, body: { status: 'acceptat' } });
  const note = encryptTaskNote(mv, mihai.identity, mihai.id, 'handoff_note', 'Verifică anexa 2, pagina 3.');
  await http(`/tasks/${task.id}/delegate`, {
    method: 'POST', token: mihai.token,
    body: { to_user_id: ioana.id, envelopes: wrapForRecipients(mv, mihai.identity, mihai.id, [await keysOf(mihai, ioana.id)]), handoff_note: note },
  });

  let iv = await http<TaskDto>(`/tasks/${task.id}`, { token: ioana.token });
  const plain = decryptTask(iv, ioana.identity, ioana.id);
  assert.equal(plain.plainTitle, 'Notificare către furnizor');
  assert.ok(Object.values(plain.plainHandoffs).includes('Verifică anexa 2, pagina 3.'));
  assert.equal(iv.delegation_count, 2);

  for (const status of ['acceptat', 'in_lucru', 'in_revizuire']) {
    iv = await http<TaskDto>(`/tasks/${task.id}/status`, { method: 'PATCH', token: ioana.token, body: { status } });
  }
  await http(`/tasks/${task.id}/status`, { method: 'PATCH', token: mihai.token, body: { status: 'finalizat' } });

  // Ana closes the circle: new key only for Maria, Ana and Ioana. Mihai (intermediary) is cut off.
  const av = await http<TaskDto>(`/tasks/${task.id}`, { token: ana.token });
  assert.ok(av.allowed_actions.includes('rekey'));
  const keep = await Promise.all(av.rekey_recipients!.map((u) => (u === ana.id ? selfRecipient(ana.identity, ana.id) : keysOf(ana, u))));
  const closed = await http<TaskDto>(`/tasks/${task.id}/rekey`, { method: 'POST', token: ana.token, body: buildRekey(av, ana.identity, ana.id, keep) });
  assert.equal(closed.key_version, 2);
  assert.ok(closed.former_holders.includes(mihai.id));

  await assert.rejects(http(`/tasks/${task.id}`, { token: mihai.token }), (e: unknown) => e instanceof ApiError && e.status === 403);
  const after = await http<TaskDto>(`/tasks/${task.id}`, { token: ioana.token });
  assert.equal(decryptTask(after, ioana.identity, ioana.id).plainTitle, 'Notificare către furnizor', 'readable with the NEW key');
  assert.equal(after.my_envelope!.key_version, 2);
});

test('every action signed in TypeScript is accepted by the Python server; content seal verified on the phone', { skip: !API }, async () => {
  const ana = await newUser('Ana', 'leader');
  const mihai = await newUser('Mihai');

  // Signed creation of Ana's own task.
  const payload = encryptNewTask(ana.id, [selfRecipient(ana.identity, ana.id)], {
    title: 'Raport semnat', description: 'Conținut autentic', classification: 'confidential', priority: 'normala',
  });
  const createSig = signAction(ana.identity, createFields(payload, { groupId: null, parentId: null, assigneeId: ana.id }));
  let task = await http<TaskDto>('/tasks', { method: 'POST', token: ana.token, body: { ...payload, signature: createSig } });
  assert.equal(task.content_signature, createSig);
  assert.equal(verifyContentSignature(task, ana.identity.signPublic), true, 'creator signature verified on the phone');

  // A server that swapped the ciphertext would be caught by the phone.
  const forged = { ...task, title: toBase64(fromBase64(task.title).map((b, i) => (i === 20 ? b ^ 1 : b))) };
  assert.equal(verifyContentSignature(forged, ana.identity.signPublic), false);

  // Signed delegation: the signature covers the exact envelope.
  const envelopes = wrapForRecipients(task, ana.identity, ana.id, [await keysOf(ana, mihai.id)]);
  await http(`/tasks/${task.id}/delegate`, {
    method: 'POST', token: ana.token,
    body: { to_user_id: mihai.id, envelopes, signature: signAction(ana.identity, delegateFields(task, mihai.id, envelopes)) },
  });

  // Signed state changes, including an encrypted result.
  task = await http<TaskDto>(`/tasks/${task.id}`, { token: mihai.token });
  for (const st of ['acceptat', 'in_lucru']) {
    task = await http<TaskDto>(`/tasks/${task.id}/status`, {
      method: 'PATCH', token: mihai.token, body: { status: st, signature: signAction(mihai.identity, statusFields(task, st, null)) },
    });
  }
  const result = encryptTaskNote(task, mihai.identity, mihai.id, 'result', 'Gata, verificat.');
  task = await http<TaskDto>(`/tasks/${task.id}/status`, {
    method: 'PATCH', token: mihai.token,
    body: { status: 'in_revizuire', result, signature: signAction(mihai.identity, statusFields(task, 'in_revizuire', result)) },
  });
  task = await http<TaskDto>(`/tasks/${task.id}`, { token: ana.token });
  task = await http<TaskDto>(`/tasks/${task.id}/status`, {
    method: 'PATCH', token: ana.token, body: { status: 'finalizat', signature: signAction(ana.identity, statusFields(task, 'finalizat', null)) },
  });

  // Signed rekey; the new content is vouched for by Ana.
  const keep = await Promise.all(task.rekey_recipients!.map((u) => (u === ana.id ? selfRecipient(ana.identity, ana.id) : keysOf(ana, u))));
  const rekey = buildRekey(task, ana.identity, ana.id, keep);
  const closed = await http<TaskDto>(`/tasks/${task.id}/rekey`, {
    method: 'POST', token: ana.token, body: { ...rekey, signature: signAction(ana.identity, rekeyFields(task.id, rekey)) },
  });
  assert.equal(closed.content_signed_action, 'task.rekey');
  assert.equal(verifyContentSignature(closed, ana.identity.signPublic), true);
  assert.equal(verifyContentSignature(closed, mihai.identity.signPublic), false, 'only the real signer verifies');

  // A forged signature is refused by the server.
  await assert.rejects(
    http(`/tasks/${task.id}/status`, { method: 'PATCH', token: ana.token, body: { status: 'anulat', signature: signAction(mihai.identity, statusFields(closed, 'anulat', null)) } }),
    (e: unknown) => e instanceof ApiError && (e.code === 'invalid_signature' || e.code === 'invalid_transition'),
  );
});
