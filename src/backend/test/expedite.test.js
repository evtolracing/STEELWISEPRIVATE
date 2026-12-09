// Expediting a job raises its priority and keeps it in production (owner, 2026-12-07: "WHEN I USE AI ACTIONS FROM THE
// OPS COCKPIT THE JOB THAT I EXPEDITED SKIPPED TO WAITING QC AND NEVER WENT TO THE SHOP FLOOR").
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import express from 'express';
import { handMoveError, jobMoveError } from '../src/lib/workflowRules.js';
import { expediteJobTx, expeditedPriority, dispatchPriorityFor, HOT } from '../src/lib/jobPriority.js';
import { PRIORITY_ORDER } from '../src/lib/dispatchPlan.js';
import { CHANGES, readProposal } from '../src/services/ai/assistantActions.js';
import { runTool } from '../src/services/ai/assistantTools.js';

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
  assert.equal(expeditedPriority(1), 2);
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
  const cockpit = src('routes/opsCockpit.js');
  assert.match(cockpit, /EXPEDITE_SUGGESTED_FOR = \['ORDERED', 'SCHEDULED', 'IN_PROCESS'\]/);
  assert.match(cockpit, /hotJobs\.filter\(\(hj\) => EXPEDITE_SUGGESTED_FOR\.includes\(hj\.status\)\)\.slice\(0, 2\)\.forEach/);
});
