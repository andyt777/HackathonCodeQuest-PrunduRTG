/**
 * SYNTHETIC demo data (spec §18). No real people, companies or contracts.
 * Dates are relative to "now" so overdue / at-risk states stay visible in any demo.
 */
import type { ChainNode, FolderTask, TaskSummary, UserSummary } from '../types';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const iso = (offsetMs: number) => new Date(Date.now() + offsetMs).toISOString();

export const users = {
  maria: { id: 'u-mg', type: 'human', name: 'Maria Georgescu', initials: 'MG', role: 'manager', clearance: 'secret' },
  ana: { id: 'u-an', type: 'human', name: 'Ana Popescu', initials: 'AN', role: 'leader', clearance: 'secret' },
  mihai: { id: 'u-mi', type: 'human', name: 'Mihai Ionescu', initials: 'MI', role: 'member', clearance: 'secret' },
  ioana: { id: 'u-io', type: 'human', name: 'Ioana Dumitru', initials: 'IO', role: 'member', clearance: 'confidential' },
  radu: { id: 'u-rs', type: 'human', name: 'Radu Stan', initials: 'RS', role: 'member', clearance: 'nesecret' },
  spider: { id: 'a-spider', type: 'agent', name: 'Spider', initials: 'SP', role: 'agent', clearance: 'confidential' },
  scrib: { id: 'a-scrib', type: 'agent', name: 'Scrib', initials: 'SC', role: 'agent', clearance: 'confidential' },
  redactor: { id: 'a-redactor', type: 'agent', name: 'Redactor', initials: 'RD', role: 'agent', clearance: 'confidential' },
} satisfies Record<string, UserSummary>;

const creator = (user: UserSummary, offsetMs: number): ChainNode => ({
  user,
  delegatedById: null,
  status: 'creator',
  at: iso(offsetMs),
});

const delegated = (
  user: UserSummary,
  by: UserSummary,
  status: ChainNode['status'],
  offsetMs: number,
  viaGroupName?: string,
): ChainNode => ({ user, delegatedById: by.id, status, at: iso(offsetMs), viaGroupName });

const { maria, ana, mihai, ioana, spider, redactor } = users;

const base = {
  groupId: 'g-juridic',
  groupName: 'Juridic',
  creatorId: maria.id,
  delegationLimit: 3,
  keyVersion: 1,
  source: 'manual',
  isSynthetic: true,
  subtasks: { total: 0, done: 0 },
} as const;

export const tasks: TaskSummary[] = [
  {
    ...base,
    id: 't-main',
    parentId: null,
    title: 'Analiza contractelor furnizor X',
    status: 'in_lucru',
    priority: 'ridicata',
    classification: 'confidential',
    deadline: iso(6 * DAY),
    delegationCount: 1,
    circleSize: 6,
    chain: [creator(maria, -3 * DAY), delegated(ana, maria, 'accepted', -3 * DAY + HOUR, 'Juridic')],
    subtasks: { total: 4, done: 1 },
  },
  {
    ...base,
    id: 't-sub-1',
    parentId: 't-main',
    creatorId: ana.id,
    title: 'Verificarea valorii din contract și anexa 2',
    status: 'in_revizuire',
    priority: 'ridicata',
    classification: 'confidential',
    deadline: iso(2 * DAY),
    delegationCount: 2,
    circleSize: 4,
    // X → Y → Z
    chain: [
      creator(ana, -2 * DAY),
      delegated(mihai, ana, 'accepted', -2 * DAY + HOUR),
      delegated(spider, mihai, 'accepted', -DAY),
    ],
    source: 'spider',
  },
  {
    ...base,
    id: 't-sub-2',
    parentId: 't-main',
    creatorId: ana.id,
    title: 'Notificare către furnizor privind termenul',
    status: 'acceptat',
    priority: 'normala',
    classification: 'confidential',
    deadline: iso(4 * DAY),
    delegationCount: 3,
    circleSize: 5,
    // X → Y → Z și T  (exemplul din grilă, criteriul 8)
    chain: [
      creator(ana, -DAY),
      delegated(mihai, ana, 'accepted', -DAY + HOUR),
      delegated(ioana, mihai, 'accepted', -20 * HOUR),
      delegated(redactor, mihai, 'pending', -2 * HOUR),
    ],
  },
  {
    ...base,
    id: 't-sub-3',
    parentId: 't-main',
    creatorId: ana.id,
    title: 'Migrarea bazei de date a contractelor',
    status: 'nou',
    priority: 'urgenta',
    classification: 'confidential',
    deadline: iso(-5 * HOUR), // întârziat
    delegationCount: 1,
    circleSize: 3,
    chain: [creator(ana, -6 * HOUR), delegated(mihai, ana, 'pending', -5 * HOUR)],
    source: 'scrib',
  },
  {
    ...base,
    id: 't-sub-4',
    parentId: 't-main',
    creatorId: ana.id,
    title: 'Inventarul semnatarilor',
    status: 'finalizat',
    priority: 'scazuta',
    classification: 'nesecret',
    deadline: iso(-DAY),
    delegationCount: 2,
    circleSize: 2,
    keyVersion: 2, // cercul s-a închis la finalizare: Mihai (intermediar) a pierdut cheia
    chain: [
      creator(ana, -3 * DAY),
      delegated(mihai, ana, 'accepted', -3 * DAY + HOUR),
      delegated(ioana, mihai, 'accepted', -2 * DAY),
    ],
  },
  {
    ...base,
    id: 't-memo',
    parentId: null,
    title: 'Revizuirea memo-ului intern',
    status: 'nou',
    priority: 'normala',
    classification: 'secret',
    deadline: iso(9 * DAY),
    delegationCount: 0,
    circleSize: 1,
    chain: [creator(maria, -HOUR)],
  },
];

/** Dispatcher proposals waiting in Aprobări (built by the deterministic mock Dispatcher). */
export const proposalInputs = [
  {
    id: 'p-1',
    task: {
      id: 't-sub-1',
      title: 'Verificarea valorii din contract și anexa 2',
      category: 'Contracte',
      estimateHours: 4,
      priority: 'ridicata',
      classification: 'confidential',
      deadline: iso(2 * DAY),
      delegationCount: 1,
      delegationLimit: 3,
      keyHolders: [ana.id, mihai.id],
      alreadyAssigned: [ana.id],
    },
  },
  {
    id: 'p-2',
    task: {
      id: 't-sub-2',
      title: 'Notificare către furnizor privind termenul',
      category: 'Redactare',
      estimateHours: 2,
      priority: 'normala',
      classification: 'confidential',
      deadline: iso(4 * DAY),
      delegationCount: 1,
      delegationLimit: 3,
      keyHolders: [ana.id, ioana.id],
      alreadyAssigned: [ana.id],
    },
  },
  {
    id: 'p-3',
    task: {
      id: 't-memo',
      title: 'Revizuirea memo-ului intern',
      category: 'Contracte',
      estimateHours: 3,
      priority: 'normala',
      classification: 'secret',
      deadline: iso(9 * DAY),
      delegationCount: 0,
      delegationLimit: 3,
      keyHolders: [maria.id, ana.id],
      alreadyAssigned: [ana.id],
    },
  },
  {
    id: 'p-4',
    task: {
      id: 't-sub-3',
      title: 'Migrarea bazei de date a contractelor',
      category: 'Baze de date',
      estimateHours: 8,
      priority: 'urgenta',
      classification: 'confidential',
      deadline: iso(-5 * HOUR),
      delegationCount: 2,
      delegationLimit: 3,
      keyHolders: [ana.id, ioana.id],
      alreadyAssigned: [ana.id, ioana.id],
    },
  },
] as const;

/** Initial Dosar of the leader (Ana): synthetic subtasks of the main task, not yet delegated. */
export const folderSeed: FolderTask[] = [
  {
    id: 't-f1',
    parentId: 't-main',
    title: 'Calculul penalităților de întârziere',
    description: 'Penalitățile din contract pentru livrările întârziate în T4.',
    category: 'Analiză financiară',
    classification: 'confidential',
    priority: 'ridicata',
    deadline: iso(3 * DAY),
    estimateHours: 3,
    returned: false,
  },
  {
    id: 't-f2',
    parentId: 't-main',
    title: 'Verificarea semnăturii lui Ion Marin',
    description: 'Confirmă că semnatarul avea mandat la data semnării.',
    category: 'Contracte',
    classification: 'confidential',
    priority: 'normala',
    deadline: iso(4 * DAY),
    estimateHours: 2,
    returned: false,
  },
  {
    id: 't-f3',
    parentId: 't-main',
    title: 'Lista furnizorilor alternativi',
    description: 'Trei furnizori care pot prelua contractul în 30 de zile.',
    category: 'Achiziții',
    classification: 'nesecret',
    priority: 'normala',
    deadline: iso(5 * DAY),
    estimateHours: 4,
    returned: false,
  },
  {
    id: 't-f4',
    parentId: 't-main',
    title: 'Draft notificare de reziliere',
    description: 'Varianta de rezervă, dacă furnizorul nu răspunde.',
    category: 'Redactare',
    classification: 'confidential',
    priority: 'urgenta',
    deadline: iso(2 * DAY),
    estimateHours: 2,
    returned: false,
  },
  {
    id: 't-f5',
    parentId: null,
    title: 'Audit acces la memo-ul intern',
    description: 'Cine a deschis memo-ul în ultimele 30 de zile.',
    category: 'Securitate IT',
    classification: 'secret',
    priority: 'ridicata',
    deadline: iso(6 * DAY),
    estimateHours: 3,
    returned: false,
  },
];
