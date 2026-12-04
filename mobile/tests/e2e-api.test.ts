/**
 * End-to-end test against a RUNNING backend, using exactly the code the app uses.
 *   E2E_API_URL=http://localhost:8000 npm run test:crypto
 * Skipped when E2E_API_URL is not set. The account is promoted to leader through
 * E2E_PROMOTE (a shell command) because only leaders/managers may create tasks.
 */
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { test } from 'node:test';

import { decryptTask, encryptNewTask, loginAccount, registerAccount, type TaskDto } from '../src/account/flows.ts';
import { ApiError, createHttp } from '../src/api/http.ts';
import { fingerprint } from '../src/crypto/index.ts';

const API = process.env.E2E_API_URL;

test('phone A registers and creates a task; phone B logs in, recovers keys and decrypts it', { skip: !API }, async () => {
  const http = createHttp(API!);
  const email = `e2e-${Date.now()}@test.ro`;
  const password = 'o-parola-lunga-de-test-123';

  // Phone A
  const stages = new Set<string>();
  const a = await registerAccount(
    http,
    { name: 'Ana Popescu', email, password, device: { name: 'Telefon A', model: 'Pixel 8' } },
    (s) => stages.add(s),
  );
  assert.deepEqual([...stages], ['keys', 'kdf', 'server']);
  execSync(process.env.E2E_PROMOTE!.replace('{email}', email), { stdio: 'ignore' });

  const payload = encryptNewTask(a.identity, a.tokens.user_id, {
    title: 'Analiza contractelor furnizor X',
    description: 'Verifică valoarea din anexa 2 – contradicție cu contractul (1.200.000 vs 1.800.000 lei).',
    classification: 'confidential',
    priority: 'ridicata',
  });
  const created = await http<TaskDto>('/tasks', { method: 'POST', body: payload, token: a.tokens.access_token });
  assert.equal(created.id, payload.id);
  assert.ok(!created.title.includes('Analiza'), 'server echoes ciphertext only');

  // Wrong password on phone B: authentication fails, nothing is decrypted.
  await assert.rejects(
    loginAccount(http, { email, password: 'parola-gresita-123', device: { name: 'B', model: 'Tab' } }),
    (e: unknown) => e instanceof ApiError && e.code === 'invalid_credentials',
  );

  // Phone B: same user, brand-new device, nothing stored locally.
  const b = await loginAccount(http, { email, password, device: { name: 'Telefon B', model: 'Galaxy Tab' } });
  assert.notEqual(b.tokens.device_id, a.tokens.device_id);
  assert.equal(fingerprint(b.identity), fingerprint(a.identity), 'same identity recovered from the backup');

  const tasks = await http<TaskDto[]>('/tasks', { token: b.tokens.access_token });
  const mine = tasks.find((t) => t.id === payload.id)!;
  const plain = decryptTask(mine, b.identity, b.tokens.user_id);
  assert.equal(plain.plainTitle, 'Analiza contractelor furnizor X');
  assert.match(plain.plainDescription, /1\.800\.000 lei/);
});
