/**
 * Mock of the deterministic Dispatcher (spec §7). Mirrors the backend formula so the
 * UI shows real-looking, explainable numbers. NOT an LLM: same input → same output.
 *
 *   score = 0.35*skill_match + 0.25*(1 - load) + 0.20*approval_rate + 0.20*(already_has_key ? 1 : 0)
 */
import type {
  DispatchCandidate,
  DispatchProposal,
  DispatchWeights,
  UserSummary,
} from '../types';
import { users } from './data';

export const WEIGHTS: DispatchWeights = { skills: 0.35, load: 0.25, approval: 0.2, hasKey: 0.2 };

type Profile = {
  user: UserSummary;
  /** skill name → level 1..3 */
  skills: Record<string, number>;
  activeTasks: number;
  approvalRate: number;
};

const PROFILES: Profile[] = [
  { user: users.mihai, skills: { Contracte: 2, Litigii: 1, 'Baze de date': 2, 'Securitate IT': 1 }, activeTasks: 4, approvalRate: 0.92 },
  { user: users.ioana, skills: { Redactare: 2, Achiziții: 1, 'Analiză financiară': 1 }, activeTasks: 2, approvalRate: 0.88 },
  { user: users.radu, skills: { Achiziții: 1, Redactare: 1 }, activeTasks: 1, approvalRate: 0.86 },
  { user: users.spider, skills: { 'Analiză documente': 3, Contracte: 2, 'Analiză financiară': 2 }, activeTasks: 1, approvalRate: 0.84 },
  { user: users.redactor, skills: { Redactare: 3 }, activeTasks: 0, approvalRate: 0.8 },
  { user: users.scrib, skills: { Ședințe: 3 }, activeTasks: 0, approvalRate: 0.9 },
];

const MAX_ACTIVE = Math.max(...PROFILES.map((p) => p.activeTasks), 1);
const LEVEL: Record<string, number> = { nesecret: 0, confidential: 1, secret: 2 };

type TaskInput = DispatchProposal['task'] & {
  keyHolders: readonly string[];
  alreadyAssigned: readonly string[];
};

function candidate(p: Profile, task: TaskInput): DispatchCandidate {
  const level = p.skills[task.category] ?? 0;
  const skillMatch = level / 3;
  const load = p.activeTasks / MAX_ACTIVE;
  const alreadyHasKey = task.keyHolders.includes(p.user.id);
  const score =
    WEIGHTS.skills * skillMatch +
    WEIGHTS.load * (1 - load) +
    WEIGHTS.approval * p.approvalRate +
    WEIGHTS.hasKey * (alreadyHasKey ? 1 : 0);
  const first = p.user.name.split(' ')[0];
  const skillText = level ? `${task.category} nivel ${level}` : `fără ${task.category}`;
  const keyText = alreadyHasKey ? 'are deja cheia (cerc +0)' : 'nu are cheia (cerc +1)';
  return {
    user: p.user,
    score: Math.round(score * 100) / 100,
    skillMatch,
    load,
    activeTasks: p.activeTasks,
    approvalRate: p.approvalRate,
    alreadyHasKey,
    circleDelta: alreadyHasKey ? 0 : 1,
    skills: Object.entries(p.skills).map(([name, lvl]) => `${name} ${lvl}`),
    explanation: `${first}: ${skillText}, ${keyText}, ${p.activeTasks} ${p.activeTasks === 1 ? 'task activ' : 'taskuri active'}`,
  };
}

export function propose(id: string, task: TaskInput): DispatchProposal {
  const ineligible: DispatchProposal['ineligible'] = [];
  const eligible: DispatchCandidate[] = [];
  for (const p of PROFILES) {
    if (task.alreadyAssigned.includes(p.user.id)) {
      ineligible.push({ user: p.user, reason: 'a primit deja taskul' });
    } else if (LEVEL[p.user.clearance] < LEVEL[task.classification]) {
      ineligible.push({ user: p.user, reason: 'clearance insuficient' });
    } else {
      eligible.push(candidate(p, task));
    }
  }
  eligible.sort((a, b) => b.score - a.score);
  const { keyHolders: _k, alreadyAssigned: _a, ...plainTask } = task;
  return {
    id,
    task: plainTask,
    best: eligible[0],
    alternatives: eligible.slice(1, 3),
    ineligible,
    weights: WEIGHTS,
    status: 'pending',
  };
}

/** Group members the Dispatcher can choose from (people and agents). */
export const teamMembers = () => PROFILES.map((p) => p.user);

/** Load/approval profile of a group member, for the team web. */
export function profileOf(userId: string) {
  const p = PROFILES.find((x) => x.user.id === userId);
  return p
    ? {
        load: p.activeTasks / MAX_ACTIVE,
        activeTasks: p.activeTasks,
        approvalRate: p.approvalRate,
        skills: Object.entries(p.skills).map(([name, lvl]) => `${name} ${lvl}`),
      }
    : undefined;
}

/** Ranked eligible candidates for a task shape (used by the split screen). */
export function rankCandidates(task: TaskInput) {
  return propose('rank', task);
}

/** Every eligible candidate (best first) + the ineligible ones with their reason. */
export function rankAll(task: TaskInput) {
  const ineligible: DispatchProposal['ineligible'] = [];
  const eligible: DispatchCandidate[] = [];
  for (const p of PROFILES) {
    if (task.alreadyAssigned.includes(p.user.id)) ineligible.push({ user: p.user, reason: 'a primit deja taskul' });
    else if (LEVEL[p.user.clearance] < LEVEL[task.classification]) ineligible.push({ user: p.user, reason: 'clearance insuficient' });
    else eligible.push(candidate(p, task));
  }
  eligible.sort((a, b) => b.score - a.score);
  return { eligible, ineligible };
}
