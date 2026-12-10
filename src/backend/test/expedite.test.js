// Expediting a job raises its priority and keeps it in production (owner, 2026-12-07: "WHEN I USE AI ACTIONS FROM THE
// OPS COCKPIT THE JOB THAT I EXPEDITED SKIPPED TO WAITING QC AND NEVER WENT TO THE SHOP FLOOR").
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import express from 'express';
import { handMoveError, jobMoveError } from '../src/lib/workflowRules.js';
import { expediteJobTx, expeditedPriority, dispatchPriorityFor, HOT, RUSH, promiseRisk, atRiskPriority, expediteAtRiskJobs, EXPEDITE_SUGGESTED_FOR } from '../src/lib/jobPriority.js';
import { PRIORITY_ORDER } from '../src/lib/dispatchPlan.js';
import { CHANGES, readProposal } from '../src/services/ai/assistantActions.js';
import { runTool } from '../src/services/ai/assistantTools.js';
import { autoExpediteAtRisk } from '../src/lib/masterScheduleRun.js';

const src = (f) => readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8');

test('a job that has not started cannot be sent by hand to inspection, packaging or the dock', () => {
  for (const from of ['ORDERED', 'SCHEDULED']) {
    for (const to of ['WAITING_QC', 'PACKAGING', 'READY_TO_SHIP']) assert.match(handMoveError(from, to) || '', /has not started/, `${from} → ${to}`);
    assert.equal(handMoveError(from, 'IN_PROCESS'), null, `${from} can be started`);
    assert.equal(handMoveError(from, 'ON_HOLD'), null);
    assert.equal(handMoveError(from, 'CANCELLED'), null);
  }
  // Work that has run still goes on to inspection, and the plain move rules still hold.
  assert.equal(handMoveError('IN_PROCESS', 'WAITING_QC'), null);
  assert.equal(handMoveError('WAITING_QC', 'PACKAGING'), null);
  assert.equal(handMoveError('ORDERED', 'SHIPPED'), jobMoveError('ORDERED', 'SHIPPED'));
});

test('every route that moves a job by hand uses the hand-move rule', () => {
  const jobs = src('routes/jobs.js');
  assert.doesNotMatch(jobs, /jobMoveError\(/, 'routes/jobs.js checks hand moves with handMoveError');
  assert.equal((jobs.match(/handMoveError\(/g) || []).length, 3, 'POST and PATCH /:id/status and the job edit');
});

// A stand-in database transaction that records what is written.
function fakeTx(job, plan) {
  const writes = [];
  return {
    writes,
    $queryRaw: async () => [{ id: job.id }],
    job: {
      findUnique: async () => ({ ...job }),
      update: async ({ where, data }) => { writes.push({ table: 'job', where, data }); Object.assign(job, data); return job; },
    },
    dispatchJob: {
      updateMany: async ({ where, data }) => { writes.push({ table: 'dispatchJob', where, data }); if (plan) Object.assign(plan, data); return { count: plan ? 1 : 0 }; },
    },
  };
}

test('expediting raises the priority on the job and on its plan, and never changes the stage', async () => {
  for (const status of ['ORDERED', 'SCHEDULED', 'IN_PROCESS', 'ON_HOLD']) {
    const job = { id: 'j1', jobNumber: 'JOB-1001', status, priority: 3 };
    const plan = { priority: 'NORMAL' };
    const tx = fakeTx(job, plan);
    const r = await expediteJobTx(tx, 'j1');
    assert.equal(r.action, 'expedited');
    assert.equal(job.status, status, 'stage unchanged');
    assert.ok(tx.writes.every((w) => !('status' in w.data)), 'no status written');
    assert.equal(job.priority, 4);
    assert.equal(plan.priority, 'RUSH', 'the Shop Floor queues by the plan, so the plan carries it');
  }
  const job = { id: 'j2', jobNumber: 'JOB-1002', status: 'SCHEDULED', priority: 4 };
  const plan = { priority: 'RUSH' };
  await expediteJobTx(fakeTx(job, plan), 'j2');
  assert.deepEqual([job.priority, plan.priority], [HOT, 'HOT']);
});

test('a finished or cancelled job is not expedited, and hot stays hot', async () => {
  for (const status of ['READY_TO_SHIP', 'SHIPPED', 'COMPLETED', 'CANCELLED']) {
    const tx = fakeTx({ id: 'j', jobNumber: 'JOB-9', status, priority: 3 }, null);
    const r = await expediteJobTx(tx, 'j');
    assert.equal(r.action, 'not expedited');
    assert.equal(tx.writes.length, 0);
  }
  assert.equal(expeditedPriority(5), 5);
  assert.equal(expeditedPriority(undefined), 4);
  // Priorities 1 to 3 all show on the Shop Floor as NORMAL, so an expedite goes at least to RUSH.
  assert.equal(expeditedPriority(1), RUSH);
  assert.equal(expeditedPriority(2), RUSH);
  assert.equal(dispatchPriorityFor(expeditedPriority(1)), 'RUSH');
});

test('hot work is placed before rush work on the Shop Floor', () => {
  assert.equal(dispatchPriorityFor(5), 'HOT');
  assert.equal(dispatchPriorityFor(4), 'RUSH');
  assert.equal(dispatchPriorityFor(3), 'NORMAL');
  assert.ok(PRIORITY_ORDER.HOT < PRIORITY_ORDER.RUSH);
  assert.ok(PRIORITY_ORDER.RUSH < PRIORITY_ORDER.NORMAL);
});

test('the Ops Cockpit expedite changes only the priority, through the shared expedite', () => {
  const cockpit = src('routes/opsCockpit.js');
  const block = cockpit.slice(cockpit.indexOf("recommendation.title?.includes('Expedite')"), cockpit.indexOf("recommendation.title?.includes('allocated material')"));
  assert.match(block, /expediteJobTx\(/);
  assert.doesNotMatch(block, /status:/, 'no status is written by an expedite');
  assert.doesNotMatch(block, /job\.update\(/);
});

test('a job edit that changes the priority carries it to the plan', () => {
  assert.match(src('routes/jobs.js'), /data\.priority !== undefined[^\n]*setJobPriority\(tx, job\.id, data\.priority\)/);
});

// The assistant: "expedite" is its own change, not a stage move.
function jobApp(job) {
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => { req.user = { id: 'u-boss' }; next(); });
  app.get('/api/jobs/:id', (req, res) => res.json(job));
  return app;
}
const fakeReq = { headers: { authorization: 'Bearer boss' }, ip: '10.1.2.3', id: 'r1', user: { id: 'u-boss' } };
const call = (args) => ({ id: 'c1', name: 'propose_change', arguments: JSON.stringify(args) });

test('the assistant proposes an expedite as a priority change that keeps the stage', async () => {
  assert.ok(CHANGES.job_expedite, 'the assistant can expedite');
  assert.match(CHANGES.job_status.about, /Not for expediting/);
  const job = { id: 'j1', jobNumber: 'JOB-1001', status: 'SCHEDULED', priority: 'NORMAL' };
  const r = await runTool(call({ change: 'job_expedite', id: 'j1' }), { app: jobApp(job), req: fakeReq });
  assert.equal(r.action.type, 'confirm');
  assert.match(r.action.summary, /Expedite job JOB-1001.*It stays scheduled/);
  const p = readProposal(r.action.token);
  assert.deepEqual([p.m, p.p, p.b], ['POST', '/api/jobs/j1/expedite', {}]);
});

test('the assistant does not propose expediting a hot or finished job', async () => {
  const hot = await runTool(call({ change: 'job_expedite', id: 'j1' }), { app: jobApp({ id: 'j1', jobNumber: 'JOB-1', status: 'IN_PROCESS', priority: 'HOT' }), req: fakeReq });
  assert.ok(!hot.action);
  assert.match(JSON.parse(hot.text).error, /already hot/);
  const done = await runTool(call({ change: 'job_expedite', id: 'j1' }), { app: jobApp({ id: 'j1', jobNumber: 'JOB-1', status: 'COMPLETED', priority: 'NORMAL' }), req: fakeReq });
  assert.ok(!done.action);
  assert.match(JSON.parse(done.text).error, /cannot be expedited/);
});

test('the Ops Cockpit suggests expediting only jobs still in production (owner, 2026-12-08)', () => {
  assert.deepEqual(EXPEDITE_SUGGESTED_FOR, ['ORDERED', 'SCHEDULED', 'IN_PROCESS']);
  const cockpit = src('routes/opsCockpit.js');
  assert.match(cockpit, /\[\.\.\.hotJobs, \.\.\.atRiskJobs\]\.filter\(\(j\) => EXPEDITE_SUGGESTED_FOR\.includes\(j\.status\) && belowTarget\.has\(j\.id\)\)/);
});

// Owner, 2026-12-10: "WE NEED TO MAKE SURE ALL AT RISK JOBS ARE EXPEDIDTED". The cockpit offered two hot jobs, one at a time.
test('the Ops Cockpit offers every at-risk job, not the first two', () => {
  const cockpit = src('routes/opsCockpit.js');
  assert.doesNotMatch(cockpit, /\.slice\(0, 2\)\.forEach/, 'no cut to two');
  assert.match(cockpit, /title: `Expedite all \$\{toExpedite\.length\}/);
  assert.match(cockpit, /\/\^Expedite all\\b\/\.test\(recommendation\.title[^)]*\)\) \{\s*\/\/[^\n]*\n\s*results\.push\(\.\.\.await expediteAtRiskJobs\(prisma, /, 'accepting it expedites from the database, before the one-job branch');
  assert.ok(cockpit.indexOf('/^Expedite all') < cockpit.indexOf("recommendation.title?.includes('Expedite')"));
  assert.match(cockpit, /const risk = promiseRisk\(job, now\)/, 'the page and the accept use one at-risk rule');
});

test('at risk: overdue or due within 3 hours is hot, within 8 hours at risk', () => {
  const now = new Date('2026-12-10T12:00:00Z');
  const at = (h) => ({ scheduledEnd: new Date(now.getTime() + h * 3600000) });
  assert.equal(promiseRisk(at(-48), now), 'hot');
  assert.equal(promiseRisk(at(2.9), now), 'hot');
  assert.equal(promiseRisk(at(3), now), 'hot');
  assert.equal(promiseRisk(at(5), now), 'atRisk');
  assert.equal(promiseRisk(at(8), now), 'atRisk');
  assert.equal(promiseRisk(at(8.5), now), null);
  assert.equal(promiseRisk({ scheduledEnd: null }, now), null, 'a job with no end is not rated');
  assert.deepEqual([atRiskPriority('hot'), atRiskPriority('atRisk'), atRiskPriority(null)], [HOT, RUSH, null]);
});

test('bringing a job up to a priority never lowers it, and twice changes nothing more', async () => {
  const job = { id: 'j', jobNumber: 'JOB-7', status: 'SCHEDULED', priority: 2 };
  const plan = { priority: 'NORMAL' };
  let r = await expediteJobTx(fakeTx(job, plan), 'j', { atLeast: RUSH });
  assert.deepEqual([r.newPriority, job.priority, plan.priority, job.status], [RUSH, RUSH, 'RUSH', 'SCHEDULED']);
  r = await expediteJobTx(fakeTx(job, plan), 'j', { atLeast: RUSH });
  assert.deepEqual([r.newPriority, r.alreadyAt, job.priority], [RUSH, true, RUSH], 'a second time leaves it at rush');
  const hot = { id: 'h', jobNumber: 'JOB-8', status: 'IN_PROCESS', priority: 5 };
  await expediteJobTx(fakeTx(hot, { priority: 'HOT' }), 'h', { atLeast: RUSH });
  assert.equal(hot.priority, HOT, 'hot is not lowered to rush');
});

test('expediting all at-risk jobs reads them from the database and raises each one', async () => {
  const now = new Date('2026-12-10T12:00:00Z');
  const h = (n) => new Date(now.getTime() + n * 3600000);
  const jobs = {
    late: { id: 'late', jobNumber: 'JOB-1', status: 'ORDERED', priority: 3, scheduledEnd: h(-5) },
    soon: { id: 'soon', jobNumber: 'JOB-2', status: 'IN_PROCESS', priority: 1, scheduledEnd: h(6) },
    due: { id: 'due', jobNumber: 'JOB-3', status: 'SCHEDULED', priority: 4, scheduledEnd: h(2) },
    there: { id: 'there', jobNumber: 'JOB-4', status: 'SCHEDULED', priority: 4, scheduledEnd: h(7) },
  };
  const plans = { late: { priority: 'NORMAL' }, soon: { priority: 'NORMAL' }, due: { priority: 'RUSH' }, there: { priority: 'RUSH' } };
  let asked;
  const audits = [];
  const prisma = {
    job: { findMany: async (q) => { asked = q; return Object.values(jobs).map(({ id, scheduledEnd, priority }) => ({ id, scheduledEnd, priority, dispatchJob: { locationId: 'L1' } })); } },
    auditLog: { create: async ({ data }) => { audits.push(data); return data; } },
    $transaction: async (fn) => {
      // One transaction per job; route each call to that job's stand-in.
      let current;
      const tx = {
        $queryRaw: async (_s, id) => { current = id; return [{ id }]; },
        job: {
          findUnique: async () => ({ ...jobs[current] }),
          update: async ({ where, data }) => Object.assign(jobs[where.id], data),
        },
        dispatchJob: { updateMany: async ({ where, data }) => { Object.assign(plans[where.jobId], data); return { count: 1 }; } },
      };
      return fn(tx);
    },
  };
  const results = await expediteAtRiskJobs(prisma, now, { by: 'autopilot' });
  assert.deepEqual(asked.where.status, { in: ['ORDERED', 'SCHEDULED', 'IN_PROCESS'] }, 'only work still in production');
  assert.deepEqual(asked.where.priority, { lt: HOT }, 'hot jobs are not read');
  assert.equal(jobs.there.priority, 4, 'a job already at rush, due in 7 hours, is left alone');
  assert.deepEqual(audits.map((a) => [a.eventType, a.details.jobNumber, a.details.by, a.details.locationId]), [['JOB_EXPEDITED', 'JOB-1', 'autopilot', 'L1'], ['JOB_EXPEDITED', 'JOB-2', 'autopilot', 'L1'], ['JOB_EXPEDITED', 'JOB-3', 'autopilot', 'L1']], 'each raise is in the activity list');
  assert.equal(asked.where.scheduledEnd.lte.toISOString(), h(8).toISOString(), 'everything due within 8 hours');
  assert.equal(results.length, 3);
  assert.deepEqual([jobs.late.priority, plans.late.priority], [HOT, 'HOT'], 'overdue becomes hot');
  assert.deepEqual([jobs.soon.priority, plans.soon.priority], [RUSH, 'RUSH'], 'due within 8 hours becomes at least rush');
  assert.deepEqual([jobs.due.priority, plans.due.priority], [HOT, 'HOT'], 'due within 3 hours becomes hot');
  assert.ok(Object.values(jobs).every((j) => ['ORDERED', 'IN_PROCESS', 'SCHEDULED'].includes(j.status)), 'no stage changes');
});

// Owner, 2026-12-10: "yes do that run them": at-risk jobs are expedited by themselves, behind an Autopilot switch.
test('the autopilot expedites at-risk jobs only when its expedite switch is on Auto', async () => {
  const now = new Date('2026-12-10T12:00:00Z');
  const fakeDb = (mode) => {
    const db = { reads: 0 };
    db.appSetting = { findUnique: async () => (mode ? { value: { expedite: mode } } : null) };
    db.job = { findMany: async () => { db.reads += 1; return []; } };
    return db;
  };
  const off = fakeDb('MANUAL');
  assert.equal(await autoExpediteAtRisk({ db: off, now, force: true }), null);
  assert.equal(off.reads, 0, 'switched to Manual: nothing is read or raised');
  const on = fakeDb(null);
  assert.deepEqual(await autoExpediteAtRisk({ db: on, now, force: true }), [], 'the switch starts on Auto');
  assert.equal(on.reads, 1);
  assert.equal(await autoExpediteAtRisk({ db: on, now }), null, 'at most once per half minute unless forced');
  assert.equal(on.reads, 1);
});

test('the autopilot expedite runs from the scheduled run, before each machine list and schedule is planned, and before the Ops Cockpit is read', () => {
  assert.match(src('lib/integrationReport.js'), /autoExpediteAtRisk\(\{ force: true \}\)/);
  const run = src('lib/masterScheduleRun.js');
  const fresh = run.slice(run.indexOf('export async function ensureFresh'));
  assert.ok(fresh.indexOf('await autoExpediteAtRisk(') > -1 && fresh.indexOf('await autoExpediteAtRisk(') < fresh.indexOf('replanSoon('), 'raised before the plan is redone');
  const cockpit = src('routes/opsCockpit.js');
  assert.ok(cockpit.indexOf('await autoExpediteAtRisk(') > -1 && cockpit.indexOf('await autoExpediteAtRisk(') < cockpit.indexOf('prisma.job.findMany('), 'raised before the page reads the jobs');
});
