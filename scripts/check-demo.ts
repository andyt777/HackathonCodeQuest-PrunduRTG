/**
 * Checks the demo data the way a NEW phone sees it: log in with the demo password, recover the
 * keys from the encrypted backup, decrypt titles, read notifications. With --play it also runs
 * demo step 8 (Ana approves the last subtasks → the parent closes → Mihai is notified live).
 *   node scripts/check-demo.ts [--play]       (after scripts/demo-reset.sh; --play consumes the demo state)
 */
import { decryptTask, loginAccount, type TaskDto } from '../mobile/src/account/flows.ts';
import { createHttp } from '../mobile/src/api/http.ts';

const API = process.env.SEED_API_URL ?? 'http://localhost:8000';
const http = createHttp(API, 120_000);
const PASSWORD = 'Demo-Reteaua-2026';
let failed = 0;

function check(label: string, ok: boolean, extra = '') {
  if (!ok) failed++;
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${label}${extra ? `  [${extra}]` : ''}`);
}

async function phone(login: string) {
  const r = await loginAccount(http, { email: `${login}@reteaua.demo`, password: PASSWORD, device: { name: `Verificare ${login}`, model: 'check' } });
  return { ...r, id: r.tokens.user_id, token: r.tokens.access_token };
}

type Phone = Awaited<ReturnType<typeof phone>>;
const titles = async (p: Phone) =>
  new Map((await http<TaskDto[]>('/tasks', { token: p.token })).map((t) => [decryptTask(t, p.identity, p.id).plainTitle, t]));

async function main() {
  const ana = await phone('ana');
  const mihai = await phone('mihai');
  const anaTasks = await titles(ana);
  check('Ana: cheile recuperate din backup, titlurile se decriptează pe telefon', anaTasks.has('Analiza contractelor furnizor X'), [...anaTasks.keys()].join(' | '));
  const mihaiTasks = await titles(mihai);
  check('Mihai vede doar ce i s-a dat (nu taskul principal)', !mihaiTasks.has('Analiza contractelor furnizor X') && mihaiTasks.has('Verifică semnatarul contractului'));
  check('Mihai are notificări', (await http<unknown[]>('/notifications', { token: mihai.token })).length > 0);
  const audit = await http<{ status: string; events_checked: number }>('/audit/verify', { token: (await phone('maria')).token });
  check('lanțul de audit e intact', audit.status === 'ok', `${audit.events_checked} evenimente`);

  if (process.argv.includes('--play')) {
    const ws = new WebSocket(`${API.replace(/^http/, 'ws')}/ws`);
    const got: { type: string; notification?: { type: string; body: string } }[] = [];
    await new Promise<void>((res) => {
      ws.onopen = () => ws.send(JSON.stringify({ type: 'auth', token: mihai.token }));
      ws.onmessage = (e) => {
        const m = JSON.parse(String(e.data));
        got.push(m);
        if (m.type === 'ready') res();
      };
    });
    const main = anaTasks.get('Analiza contractelor furnizor X')!;
    const detail = await http<TaskDto & { subtasks: { id: string; status: string }[] }>(`/tasks/${main.id}`, { token: ana.token });
    for (const s of detail.subtasks.filter((x) => x.status === 'in_revizuire')) {
      await http(`/tasks/${s.id}/status`, { method: 'PATCH', token: ana.token, body: { status: 'finalizat' } });
    }
    const closed = await http<TaskDto>(`/tasks/${main.id}`, { token: ana.token });
    check('pasul 8: taskul principal s-a închis automat', closed.status === 'finalizat');
    await new Promise((r) => setTimeout(r, 500));
    const bodies = got.filter((m) => m.type === 'notification.new').map((m) => `${m.notification!.type}: ${m.notification!.body}`);
    check('Mihai primește pe fir „aprobat” și „taskul principal s-a închis”',
      bodies.some((b) => b.startsWith('task.approved')) && bodies.some((b) => b.startsWith('task.parent_completed')), bodies.join(' | '));
    ws.close();
  }
  console.log(failed ? `\n${failed} verificări eșuate` : '\nTOTUL OK');
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
