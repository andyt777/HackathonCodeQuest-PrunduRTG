/**
 * Demo data (spec §18), created THROUGH THE API with the app's own crypto – exactly as phones
 * would: keys are generated here (client side), task content is encrypted here, the server only
 * ever receives ciphertext. Every action lands in the audit chain and sends its notifications.
 *
 * Run by scripts/demo-reset.sh (empty database, registration rate limit lifted):
 *   node scripts/seed-demo.ts            [SEED_API_URL=http://localhost:8000]
 * All accounts and the shared password: docs/DEMO.md. Synthetic data only.
 */
import { execFileSync } from 'node:child_process';

import {
  encryptNewTask,
  encryptTaskNote,
  recipientFromDto,
  registerAccount,
  selfRecipient,
  wrapForRecipients,
  type AuthResult,
  type PublicKeysDto,
  type Recipient,
  type TaskDto,
} from '../mobile/src/account/flows.ts';
import { createHttp } from '../mobile/src/api/http.ts';

const API = process.env.SEED_API_URL ?? 'http://localhost:8000';
const PASSWORD = 'Demo-Reteaua-2026';
const DOMAIN = 'reteaua.demo';
const http = createHttp(API, 120_000);
const DAY = 86_400_000;
const inDays = (d: number) => new Date(Date.now() + d * DAY).toISOString();

type Person = AuthResult & { id: string; token: string; name: string; email: string };

function psql(sql: string) {
  execFileSync('docker', ['compose', 'exec', '-T', 'db', 'sh', '-c', 'psql -q -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"'], {
    input: sql,
    stdio: ['pipe', 'ignore', 'inherit'],
  });
}

async function person(name: string, login: string): Promise<Person> {
  const email = `${login}@${DOMAIN}`;
  const res = await registerAccount(http, { name, email, password: PASSWORD, device: { name: 'Configurare demo', model: 'seed' } });
  console.log(`  cont: ${name} <${email}>`);
  return { ...res, id: res.tokens.user_id, token: res.tokens.access_token, name, email };
}

const keysOf = async (me: Person, other: Person): Promise<Recipient> =>
  other.id === me.id
    ? selfRecipient(me.identity, me.id)
    : recipientFromDto(await http<PublicKeysDto>(`/users/${other.id}/public-keys`, { token: me.token }));

async function groupTask(
  creator: Person, leader: Person, groupId: string,
  input: { title: string; description: string; classification: 'nesecret' | 'confidential' | 'secret'; priority: 'scazuta' | 'normala' | 'ridicata' | 'urgenta'; days: number; category?: string },
): Promise<TaskDto> {
  const payload = encryptNewTask(creator.id, [await keysOf(creator, creator), await keysOf(creator, leader)], {
    ...input, deadline: inDays(input.days),
  });
  return http<TaskDto>('/tasks', {
    method: 'POST', token: creator.token, body: { ...payload, group_id: groupId, category: input.category ?? null },
  });
}

async function subtask(
  leader: Person, parent: TaskDto, assignee: Person,
  input: { title: string; description: string; days: number; category?: string },
): Promise<TaskDto> {
  const payload = encryptNewTask(leader.id, [await keysOf(leader, leader), await keysOf(leader, assignee)], {
    title: input.title, description: input.description, classification: parent.classification,
    priority: 'normala', deadline: inDays(input.days),
  });
  return http<TaskDto>(`/tasks/${parent.id}/subtasks`, {
    method: 'POST', token: leader.token,
    body: { ...payload, assignee_id: assignee.id, category: input.category ?? null },
  });
}

async function status(who: Person, task: TaskDto, to: string, body: Record<string, unknown> = {}): Promise<TaskDto> {
  return http<TaskDto>(`/tasks/${task.id}/status`, { method: 'PATCH', token: who.token, body: { status: to, ...body } });
}

/** Accept → work → submit an encrypted result (what the executor does on their phone). */
async function workAndSubmit(worker: Person, task: TaskDto, result: string): Promise<TaskDto> {
  await status(worker, task, 'acceptat');
  const working = await status(worker, task, 'in_lucru');
  return status(worker, task, 'in_revizuire', { result: encryptTaskNote(working, worker.identity, worker.id, 'result', result) });
}

async function delegate(from: Person, task: TaskDto, to: Person, note?: string) {
  const mine = await http<TaskDto>(`/tasks/${task.id}`, { token: from.token });
  await http(`/tasks/${task.id}/delegate`, {
    method: 'POST', token: from.token,
    body: {
      to_user_id: to.id,
      envelopes: wrapForRecipients(mine, from.identity, from.id, [await keysOf(from, to)]),
      ...(note ? { handoff_note: encryptTaskNote(mine, from.identity, from.id, 'handoff_note', note) } : {}),
    },
  });
}

async function main() {
  console.log(`Date demo pe ${API}`);
  const health = await http<{ status: string }>('/health').catch(() => null);
  if (health?.status !== 'ok') throw new Error(`Serverul nu răspunde la ${API}/health`);

  console.log('1. Conturi (cheile se generează aici, ca pe telefon)…');
  const maria = await person('Maria Georgescu', 'maria');
  const ana = await person('Ana Popescu', 'ana');
  const mihai = await person('Mihai Ionescu', 'mihai');
  const ioana = await person('Ioana Dumitru', 'ioana');
  const radu = await person('Radu Stan', 'radu');
  const elena = await person('Elena Marin', 'elena');
  const andrei = await person('Andrei Pavel', 'andrei');

  // Bootstrap: the first manager cannot be appointed through the API (no one above her).
  psql(`UPDATE users SET role = 'manager', clearance = 'secret' WHERE email = '${maria.email}';`);
  // AI agents (spec §11): accounts without passwords; they never log in.
  psql(['Spider', 'Scrib', 'Redactor'].map((n) =>
    `INSERT INTO users (id, type, name, email, role, clearance, status, created_at)
     VALUES (gen_random_uuid(), 'agent', '${n}', '${n.toLowerCase()}@agent.${DOMAIN}', 'agent', 'confidential', 'active', now());`,
  ).join('\n'));
  console.log('  manager: Maria · agenți: Spider, Scrib, Redactor');

  console.log('2. Clearance și competențe (setate de manager, cu audit)…');
  const clearance: [Person, string][] = [
    [ana, 'secret'], [mihai, 'secret'], [ioana, 'confidential'], [radu, 'confidential'], [elena, 'confidential'], [andrei, 'confidential'],
  ];
  for (const [p, c] of clearance) {
    await http(`/users/${p.id}/clearance`, { method: 'PATCH', token: maria.token, body: { clearance: c } });
  }
  const skills: [Person, [string, number][]][] = [
    [ana, [['Contracte', 3], ['Litigii', 2], ['Ședințe', 2]]],
    [mihai, [['Contracte', 2], ['Litigii', 1], ['Baze de date', 2]]],
    [ioana, [['Redactare', 2], ['Achiziții', 1]]],
    [radu, [['Analiză financiară', 3]]],
    [elena, [['Analiză financiară', 2], ['Analiză documente', 1]]],
    [andrei, [['Achiziții', 2]]],
  ];
  for (const [p, list] of skills) {
    await http(`/users/${p.id}/skills`, { method: 'PUT', token: maria.token, body: list.map(([skill, level]) => ({ skill, level })) });
  }

  console.log('3. Grupuri…');
  const juridic = await http<{ id: string }>('/groups', {
    method: 'POST', token: maria.token, body: { name: 'Juridic', leader_id: ana.id, member_ids: [mihai.id, ioana.id] },
  });
  const financiar = await http<{ id: string }>('/groups', {
    method: 'POST', token: maria.token, body: { name: 'Financiar', leader_id: radu.id, member_ids: [elena.id, andrei.id] },
  });

  console.log('4. Taskul principal „Analiza contractelor furnizor X” cu 4 subtaskuri…');
  const main = await groupTask(maria, ana, juridic.id, {
    title: 'Analiza contractelor furnizor X',
    description: 'Verificați contractul și anexele furnizorului X înainte de reînnoire (termen contract: 15.01.2027).',
    classification: 'confidential', priority: 'ridicata', days: 10, category: 'Contracte',
  });
  const valoare = await subtask(ana, main, mihai, {
    title: 'Verifică valoarea din anexa 2', description: 'Compară valoarea din anexa 2 cu cea din contract.', days: 5, category: 'Contracte',
  });
  const semnatar = await subtask(ana, main, mihai, {
    title: 'Verifică semnatarul contractului', description: 'Confirmă că Ion Marin are drept de semnătură.', days: 6, category: 'Litigii',
  });
  const notificare = await subtask(ana, main, ioana, {
    title: 'Redactează notificarea către furnizor', description: 'Notificare privind diferența de valoare din anexa 2.', days: 7, category: 'Redactare',
  });
  const plati = await subtask(ana, main, ioana, {
    title: 'Compară termenele de plată', description: 'Termenele din contract vs. ofertă.', days: 7, category: 'Achiziții',
  });
  await workAndSubmit(mihai, valoare, 'Anexa 2 spune 1.800.000 lei, contractul 1.200.000 lei – contradicție confirmată.');
  await status(ana, valoare, 'finalizat');
  await workAndSubmit(mihai, semnatar, 'Ion Marin are procură valabilă până în 2027.');
  await workAndSubmit(ioana, notificare, 'Draft: „Vă notificăm că valoarea din anexa 2 diferă de cea din contract…”');
  await status(ana, plati, 'anulat');
  console.log('  finalizat · în revizuire · în revizuire · anulat → Ana aprobă cele 2 pe scenă și taskul se închide singur');

  console.log('5. Lanț de delegare pentru Pânză: Maria → Ana → Mihai…');
  const garantii = await groupTask(maria, ana, juridic.id, {
    title: 'Verificarea garanțiilor din contract', description: 'Garanția de bună execuție și penalitățile.',
    classification: 'confidential', priority: 'normala', days: 8, category: 'Contracte',
  });
  await status(ana, garantii, 'acceptat');
  await delegate(ana, garantii, mihai, 'Uită-te mai ales la clauza 7.2 – penalități.');
  await status(mihai, garantii, 'acceptat');
  console.log('  Mihai poate delega mai departe pe scenă (lui Ioana); înapoi la Ana → refuz cu mesaj');

  console.log('6. În dosarul Anei (pentru Dispecer și Delegare)…');
  await groupTask(maria, ana, juridic.id, {
    title: 'Notificare către furnizor X', description: 'Notificarea oficială privind neconcordanțele din anexe.',
    classification: 'confidential', priority: 'ridicata', days: 4, category: 'Redactare',
  });
  await groupTask(maria, ana, juridic.id, {
    title: 'Memo intern – strategia de negociere', description: 'Marja de negociere și pozițiile de rezervă.',
    classification: 'secret', priority: 'urgenta', days: 3, category: 'Contracte',
  });
  console.log('  secret: Ioana (confidențial) apare la Dispecer ca neeligibilă, cu motivul');

  console.log('7. Grupul Financiar…');
  const buget = await groupTask(maria, radu, financiar.id, {
    title: 'Raport buget T4', description: 'Execuția bugetară pe trimestrul 4.', classification: 'confidential',
    priority: 'normala', days: 12, category: 'Analiză financiară',
  });
  const cheltuieli = await subtask(radu, buget, elena, {
    title: 'Centralizează cheltuielile', description: 'Din toate centrele de cost.', days: 6, category: 'Analiză financiară',
  });
  const achizitii = await subtask(radu, buget, andrei, {
    title: 'Lista achizițiilor din T4', description: 'Achiziții peste 10.000 lei.', days: 6, category: 'Achiziții',
  });
  await workAndSubmit(andrei, achizitii, '14 achiziții, total 382.000 lei.');
  await status(radu, achizitii, 'finalizat');
  await status(elena, cheltuieli, 'acceptat');
  await status(elena, cheltuieli, 'in_lucru');

  console.log(`\nGata. Parola tuturor conturilor: ${PASSWORD} (vezi docs/DEMO.md).`);
}

main().catch((e: unknown) => {
  console.error('\nSeed eșuat:', e instanceof Error ? `${e.message}${'code' in e ? ` (${(e as { code: string }).code})` : ''}` : e);
  process.exit(1);
});
