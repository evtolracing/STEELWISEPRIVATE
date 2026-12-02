// Owner, 2026-12-02: the Shop Floor figures (In production, Not planned, Waiting for a machine, Queued, Running,
// Steps done today) did not match the Order Board. This checks every figure, for every branch, against the job
// records read straight from the database, and checks that the branches plus the jobs of no branch add up to the
// Order Board's open jobs.
//   node qa/sim/shopfloor-counts.mjs [--base http://localhost:3001]
// Local QA database only (lib.mjs refuses anything else).
import { prismaClient, api, assertSafeDatabase } from './lib.mjs';

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > -1 ? process.argv[i + 1] : d; };
const BASE = arg('base', 'http://localhost:3001');
assertSafeDatabase();
const prisma = prismaClient();
const A = api(BASE);
await A.login('admin');
const checks = [];
const check = (name, ok, detail = '') => { checks.push({ name, ok: Boolean(ok) }); console.log(`${ok ? '✓' : '✗'} ${name}${ok ? '' : `  — ${detail}`}`); };

// Every open job, with what places it and how far it has got, read without the server's code.
const jobs = await prisma.job.findMany({
  where: { status: { notIn: ['SHIPPED', 'COMPLETED', 'CANCELLED'] } },
  select: {
    id: true, jobNumber: true, status: true,
    workCenter: { select: { locationId: true } },
    createdBy: { select: { homeLocationId: true } },
    order: { select: { locationId: true, createdBy: { select: { homeLocationId: true } } } },
    coilWorkOrders: { select: { status: true, sourceCoil: { select: { locationId: true } } } },
    dispatchJob: { select: { locationId: true, operations: { select: { sequence: true, status: true, assignedWorkCenterId: true, assignedWorkCenter: { select: { locationId: true } } } } } },
  },
});
const stageOf = (j) => {
  if (!['ORDERED', 'SCHEDULED', 'IN_PROCESS'].includes(j.status)) return j.status;
  const steps = [...(j.dispatchJob?.operations || [])].sort((a, b) => a.sequence - b.sequence);
  if (!steps.length) return 'NOT_PLANNED';
  const now = steps.find((s) => s.status === 'IN_PROCESS') || steps.find((s) => s.status !== 'COMPLETE');
  if (!now) return 'STEPS_DONE';
  if (now.status === 'IN_PROCESS') return 'RUNNING';
  return now.assignedWorkCenterId ? 'QUEUED' : 'NO_MACHINE';
};
const branchOf = (j) => {
  const steps = [...(j.dispatchJob?.operations || [])].sort((a, b) => a.sequence - b.sequence);
  const now = steps.find((s) => s.status === 'IN_PROCESS') || steps.find((s) => s.status !== 'COMPLETE');
  const machine = now?.assignedWorkCenter || (steps.length ? null : j.workCenter);
  const stock = (j.coilWorkOrders || []).map((w) => w.sourceCoil).find((c) => c?.locationId);
  return j.dispatchJob?.locationId || machine?.locationId || j.workCenter?.locationId || j.order?.locationId || stock?.locationId
    || j.order?.createdBy?.homeLocationId || j.createdBy?.homeLocationId || null;
};
const FLOOR = ['NOT_PLANNED', 'NO_MACHINE', 'QUEUED', 'RUNNING', 'STEPS_DONE'];
const tally = (list) => {
  const c = { NOT_PLANNED: 0, NO_MACHINE: 0, QUEUED: 0, RUNNING: 0, STEPS_DONE: 0 };
  for (const j of list) if (c[stageOf(j)] !== undefined) c[stageOf(j)] += 1;
  c.inProduction = FLOOR.reduce((s, k) => s + c[k], 0);
  return c;
};

const all = (await A.get('/api/jobs/overview')).body;
const want = tally(jobs);
for (const k of ['inProduction', 'NOT_PLANNED', 'NO_MACHINE', 'QUEUED', 'RUNNING']) check(`every branch: ${k} matches the job records`, all.counts[k] === want[k], `${all.counts[k]} vs ${want[k]}`);
check('every branch: open jobs match the Order Board\'s open jobs', all.counts.open === jobs.length, `${all.counts.open} vs ${jobs.length}`);

const branches = [...new Set(jobs.map(branchOf).filter(Boolean))];
const since = new Date(); since.setHours(0, 0, 0, 0);
let summed = 0; let lastNoBranch = null;
for (const b of branches) {
  const r = (await A.get(`/api/jobs/overview?locationId=${b}&since=${encodeURIComponent(since.toISOString())}`)).body;
  const mine = tally(jobs.filter((j) => branchOf(j) === b));
  const bad = ['inProduction', 'NOT_PLANNED', 'NO_MACHINE', 'QUEUED', 'RUNNING'].filter((k) => r.counts[k] !== mine[k]);
  check(`branch ${b.slice(0, 8)}: every figure matches its job records`, !bad.length, bad.map((k) => `${k} ${r.counts[k]} vs ${mine[k]}`).join(', '));
  const done = await prisma.dispatchOperation.count({ where: { status: 'COMPLETE', actualEnd: { gte: since }, assignedWorkCenter: { locationId: b, isActive: true } } });
  check(`branch ${b.slice(0, 8)}: steps done today matches the step records`, r.stepsDoneToday === done, `${r.stepsDoneToday} vs ${done}`);
  summed += r.counts.open; lastNoBranch = r.noBranch;
}
const none = jobs.filter((j) => !branchOf(j));
check('a branch\'s screen says how many open jobs belong to no branch', !branches.length || lastNoBranch?.count === none.length, `${lastNoBranch?.count} vs ${none.length}`);
check('the branches plus the jobs of no branch add up to every open job', summed + none.length === jobs.length, `${summed} + ${none.length} vs ${jobs.length}`);

await prisma.$disconnect();
const failed = checks.filter((c) => !c.ok).length;
console.log(`${failed ? '✗' : '✓'} Shop floor figures: ${checks.length - failed} of ${checks.length} checks pass`);
process.exit(failed ? 1 : 0);
