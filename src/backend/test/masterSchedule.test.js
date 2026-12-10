// The master schedule (owner, 2026-12-09: "schedule the jobs for the master schedule, run the shop floor, keep every job at
// the top of the machine's job list by due date with the ability to manager override job priority"). Decisions of the
// same night: lists go by "start by" time, managers set priority 1-5, mark hot and pin with a reason and an end date,
// placing work and re-planning start on Auto.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  clockMinutes, pinHolds, priorityNumber, minutesLeft, startByTimes, compareSteps, planLocation, planChanges, mayPass,
} from '../src/lib/masterSchedule.js';
import { estimateStep, recipeFor, combinedFactor } from '../src/lib/stepEstimate.js';
import { readAutopilotModes, workedMinutes, AUTOPILOT_DEFAULTS, replanAfterChanges, isBusyError, replanSoon } from '../src/lib/masterScheduleRun.js';
import { readReason, readPinUntil, AUTOPILOT_OWNERS } from '../src/routes/masterScheduleRoutes.js';

const src = (f) => readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8');
const NOW = Date.parse('2026-12-09T08:00:00Z');
const H = 3600000;
const at = (hours) => new Date(NOW + hours * H).toISOString();
const SAW = { id: 'saw', name: 'Saw 1', type: 'SAW', minutesPerDay: 1440 };
const SHEAR = { id: 'shear', name: 'Shear 1', type: 'SHEAR', minutesPerDay: 1440 };
const step = (id, seq, wc, minutes, extra = {}) => ({ id, sequence: seq, status: wc ? 'SCHEDULED' : 'PENDING', assignedWorkCenterId: wc, requiredWorkCenterType: wc === 'shear' ? 'SHEAR' : 'SAW', estimatedMinutes: minutes, ...extra });
const job = (id, dueHours, operations, extra = {}) => ({ id, jobId: `p-${id}`, jobNumber: id, jobStatus: 'SCHEDULED', priority: 3, dueDate: dueHours == null ? null : at(dueHours), operations, ...extra });
const order = (plan, wc) => plan.machines.find((m) => m.id === wc).steps;

test('a machine of 480 minutes a day takes three clock minutes for each working minute; none on file runs around the clock', () => {
  assert.equal(clockMinutes(60, 480), 180);
  assert.equal(clockMinutes(60, 1440), 60);
  assert.equal(clockMinutes(60, null), 60);
  assert.equal(clockMinutes(-5, 480), 0);
});

test('priority is a number from 1 to 5, and 3 when none is on file', () => {
  assert.equal(priorityNumber(5), 5);
  assert.equal(priorityNumber('2'), 2);
  assert.equal(priorityNumber(9), 3);
  assert.equal(priorityNumber(null), 3);
});

test('a pin holds until its end date, and for good when it has none', () => {
  assert.equal(pinHolds({ pinnedAt: at(-1) }, NOW), true);
  assert.equal(pinHolds({ pinnedAt: at(-1), pinUntil: at(2) }, NOW), true);
  assert.equal(pinHolds({ pinnedAt: at(-5), pinUntil: at(-1) }, NOW), false, 'an ended pin no longer counts');
  assert.equal(pinHolds({}, NOW), false);
});

test('a started step counts only the minutes still to do, and never less than one', () => {
  assert.equal(minutesLeft({ status: 'SCHEDULED', estimatedMinutes: 60 }), 60);
  assert.equal(minutesLeft({ status: 'IN_PROCESS', estimatedMinutes: 60, workedMinutes: 45 }), 15);
  assert.equal(minutesLeft({ status: 'IN_PROCESS', estimatedMinutes: 60, workedMinutes: 90 }), 1);
  assert.equal(minutesLeft({ status: 'SCHEDULED', estimatedMinutes: null }), null);
});

test('start by is worked back from the ship date through every step still to do', () => {
  const j = job('J1', 10, [step('a', 1, 'saw', 120), step('b', 2, 'shear', 60), step('c', 3, 'saw', 30, { status: 'COMPLETE' })]);
  const sb = startByTimes(j, (op) => (op.assignedWorkCenterId === 'saw' ? 1440 : 480));
  assert.equal(sb.b, NOW + 10 * H - 180 * 60000, 'the last open step: ship date less its time on a 480-minute machine');
  assert.equal(sb.a, sb.b - 120 * 60000, 'the step before it: less its own time');
  assert.equal(sb.c, undefined, 'a finished step has no start by');
  assert.deepEqual(startByTimes(job('J2', null, [step('x', 1, 'saw', 10)]), () => 1440), {}, 'no ship date, no start by');
});

test('the owner\'s example: a job with lots of work left goes ahead of one due sooner that is almost done', () => {
  const plan = planLocation({
    now: NOW, workCenters: [SAW, SHEAR],
    jobs: [
      job('SOONER', 20, [step('s1', 1, 'saw', 30)]),
      job('LATER', 26, [step('l1', 1, 'saw', 60), step('l2', 2, 'shear', 600), step('l3', 3, 'shear', 600)]),
    ],
  });
  assert.deepEqual(order(plan, 'saw'), ['l1', 's1'], 'start by, not the plain ship date');
});

test('the list goes: step being worked, pinned jobs (earliest pin first), priority 5 down to 1, then start by', () => {
  const plan = planLocation({
    now: NOW, workCenters: [SAW],
    jobs: [
      job('URGENT', 2, [step('u', 1, 'saw', 30)]),
      job('HOT', 100, [step('h', 1, 'saw', 30)], { priority: 5 }),
      job('LOW', 1, [step('lo', 1, 'saw', 30)], { priority: 1 }),
      job('PIN2', 200, [step('p2', 1, 'saw', 30)], { pinnedAt: at(-1) }),
      job('PIN1', 300, [step('p1', 1, 'saw', 30)], { pinnedAt: at(-2), priority: 1 }),
      job('RUN', 400, [step('r', 1, 'saw', 30, { status: 'IN_PROCESS', actualStart: at(-0.5) })]),
      job('ENDEDPIN', 50, [step('e', 1, 'saw', 30)], { pinnedAt: at(-9), pinUntil: at(-1) }),
    ],
  });
  assert.deepEqual(order(plan, 'saw'), ['r', 'p1', 'p2', 'h', 'u', 'e', 'lo']);
  assert.deepEqual(order(plan, 'saw').map((id) => plan.steps[id].queueRank), [1, 2, 3, 4, 5, 6, 7]);
});

test('the step that is next up keeps its place when the plan is redone, unless a pin or a higher priority comes', () => {
  const base = (extra) => [
    job('A', 30, [step('a', 1, 'saw', 30, { queueRank: 1 })]),
    job('B', 5, [step('b', 1, 'saw', 30, { queueRank: 2 })], extra),
  ];
  assert.deepEqual(order(planLocation({ now: NOW, workCenters: [SAW], jobs: base() }), 'saw'), ['a', 'b'], 'B now starts sooner, but A was already next up');
  assert.deepEqual(order(planLocation({ now: NOW, workCenters: [SAW], jobs: base({ priority: 4 }) }), 'saw'), ['b', 'a'], 'a higher priority passes');
  assert.deepEqual(order(planLocation({ now: NOW, workCenters: [SAW], jobs: base({ pinnedAt: at(-1) }) }), 'saw'), ['b', 'a'], 'a pin passes');
  assert.equal(mayPass({ job: { priority: 3 } }, { job: { priority: 3 } }, NOW), false);
});

test('planned times follow the machine and the job: a step waits for its job\'s step before it', () => {
  const plan = planLocation({
    now: NOW, workCenters: [SAW, SHEAR],
    jobs: [job('J', 48, [step('cut', 1, 'saw', 60), step('shear', 2, 'shear', 30)])],
  });
  assert.equal(plan.steps.cut.plannedStart, at(0));
  assert.equal(plan.steps.cut.plannedEnd, at(1));
  assert.equal(plan.steps.shear.plannedStart, at(1), 'the shear step starts when the saw step is planned to finish');
  assert.equal(plan.steps.shear.plannedEnd, at(1.5));
  assert.equal(plan.jobs.J.plannedFinish, at(1.5));
  assert.equal(plan.jobs.J.scheduleStatus, 'ON_TIME');
});

test('a job is late when its plan finishes after the ship date, at risk with under four hours to spare', () => {
  const plan = planLocation({
    now: NOW, workCenters: [SAW],
    jobs: [
      job('FIRST', 1, [step('f', 1, 'saw', 120)]),
      job('TIGHT', 5, [step('t', 1, 'saw', 60)]),
      job('EASY', 100, [step('e', 1, 'saw', 60)]),
      job('UNDATED', null, [step('u', 1, 'saw', 60)]),
      job('UNPLACED', 100, [step('x', 1, null, 60)], { jobStatus: 'IN_PROCESS' }),
      job('UNSTARTED', 100, [step('y', 1, null, 60)]),
    ],
  });
  assert.equal(plan.jobs.FIRST.scheduleStatus, 'LATE');
  assert.equal(plan.jobs.TIGHT.scheduleStatus, 'AT_RISK');
  assert.equal(plan.jobs.EASY.scheduleStatus, 'ON_TIME');
  assert.equal(plan.jobs.UNDATED.scheduleStatus, 'NO_DATE');
  assert.equal(plan.jobs.UNPLACED.scheduleStatus, 'NOT_ON_MACHINES');
  assert.equal(plan.jobs.UNSTARTED.scheduleStatus, 'NOT_STARTED', 'a planned job waits for its start before it goes on machines (D-046)');
  assert.equal(plan.summary.late, 1);
  assert.ok(plan.notes.some((n) => /no ship date/.test(n)));
});

test('nothing is invented: steps with no estimate and machines with no day are said so', () => {
  const plan = planLocation({ now: NOW, workCenters: [{ ...SAW, minutesPerDay: null }], jobs: [job('J', 10, [step('a', 1, 'saw', null)])] });
  assert.ok(plan.notes.some((n) => /no time estimate/.test(n)));
  assert.ok(plan.notes.some((n) => /around the clock/.test(n)));
  assert.equal(plan.steps.a.plannedStart, plan.steps.a.plannedEnd, 'an untimed step takes no time');
});

test('the plan always ends, even when two jobs wait on each other across machines', () => {
  const plan = planLocation({
    now: NOW, workCenters: [SAW, SHEAR],
    jobs: [
      job('X', 10, [step('x1', 1, 'saw', 30), step('x2', 2, 'shear', 30)], { priority: 1 }),
      job('Y', 10, [step('y1', 1, 'shear', 30), step('y2', 2, 'saw', 30)], { priority: 1 }),
      job('Z', 10, [step('z2', 2, 'saw', 30, { queueRank: 1 }), step('z1', 1, 'shear', 30, { queueRank: 5 })], { priority: 5 }),
    ],
  });
  for (const id of ['x1', 'x2', 'y1', 'y2', 'z1', 'z2']) assert.ok(plan.steps[id].plannedEnd, `${id} is timed`);
});

test('only what changed is written, and a job turning late is reported once', () => {
  const plan = planLocation({ now: NOW, workCenters: [SAW], jobs: [job('A', 1, [step('a', 1, 'saw', 120)]), job('B', 100, [step('b', 1, 'saw', 10)])] });
  const first = planChanges(plan, {}, {});
  assert.equal(first.steps.length, 2);
  assert.deepEqual(first.newlyLate, ['A']);
  const savedSteps = Object.fromEntries(Object.entries(plan.steps).map(([id, s]) => [id, { queueRank: s.queueRank, startBy: s.startBy, scheduledStart: s.plannedStart, scheduledEnd: s.plannedEnd }]));
  const again = planChanges(plan, savedSteps, plan.jobs);
  assert.equal(again.steps.length, 0, 'the same plan writes nothing');
  assert.equal(again.jobs.length, 0);
  assert.deepEqual(again.newlyLate, []);
});

test('step estimates: the recipe for the kind of machine, scaled by pieces and material; else the shop\'s typical minutes', () => {
  const recipes = [{ workCenter: 'SAW', division: 'METALS', setupMinutes: 5, runMinutesPerUnit: 2.5, minRunMinutes: 0, status: 'ACTIVE', version: 1 }];
  assert.equal(recipeFor(recipes, 'saw', 'METALS')?.workCenter, 'SAW');
  assert.equal(recipeFor(recipes, 'SHEAR', 'METALS'), null);
  const a36 = estimateStep({ requiredWorkCenterType: 'SAW', requiredDivision: 'METALS', details: { qty: 10 } }, { grade: 'A36', thickness: 0.75 }, { recipes });
  assert.deepEqual({ minutes: a36.minutes, source: a36.source, piecesKnown: a36.piecesKnown }, { minutes: 30, source: 'RECIPE', piecesKnown: true }, '5 set-up + 2.5 x 10 pieces x 1.0');
  const ss = estimateStep({ requiredWorkCenterType: 'SAW', details: { qty: 10 } }, { grade: '304/304L', thickness: 0.75 }, { recipes });
  assert.equal(ss.minutes, Math.round(5 + 25 * 1.35), 'stainless runs slower');
  const none = estimateStep({ requiredWorkCenterType: 'SHEAR', details: {} }, { grade: 'A36' }, { recipes });
  assert.deepEqual({ minutes: none.minutes, source: none.source, piecesKnown: none.piecesKnown }, { minutes: 2, source: 'TYPICAL', piecesKnown: false }, 'no recipe: two minutes a piece, one piece');
  assert.ok(combinedFactor({ grade: 'AR500', thickness: 5, tolerance: 'tight' }) <= 2, 'the factors together are capped');
});

test('the autopilot switches start on Auto and accept only their own values', () => {
  assert.deepEqual(AUTOPILOT_DEFAULTS, { placeWork: 'AUTO', schedule: 'AUTO', expedite: 'AUTO' });
  assert.deepEqual(readAutopilotModes({ schedule: 'manual' }).data, { placeWork: 'AUTO', schedule: 'MANUAL', expedite: 'AUTO' });
  assert.deepEqual(readAutopilotModes({ expedite: 'manual' }).data, { placeWork: 'AUTO', schedule: 'AUTO', expedite: 'MANUAL' });
  assert.match(readAutopilotModes({ schedule: 'SOMETIMES' }).error, /AUTO or MANUAL/);
  assert.match(readAutopilotModes({ launch: 'AUTO' }).error, /no switch/);
  assert.ok(AUTOPILOT_OWNERS.has('PRODUCTION_MANAGER') && !AUTOPILOT_OWNERS.has('SCHEDULER') && !AUTOPILOT_OWNERS.has('OPERATOR_SAW'));
});

test('an override needs a reason, and a pin ends within 90 days', () => {
  assert.equal(readReason('  '), null);
  assert.equal(readReason('ok'), null);
  assert.equal(readReason('Customer line down'), 'Customer line down');
  assert.deepEqual(readPinUntil(''), { until: null });
  assert.match(readPinUntil('2020-01-01').error, /future/);
  assert.match(readPinUntil(new Date(Date.now() + 200 * 86400000).toISOString()).error, /90 days/);
  assert.ok(readPinUntil(new Date(Date.now() + 86400000).toISOString()).until instanceof Date);
});

test('minutes clocked on a step count the open entry up to now', () => {
  assert.equal(workedMinutes([{ startAt: at(-2), endAt: at(-1) }, { startAt: at(-0.5), endAt: null }], NOW), 90);
});

test('every change to a job or step re-plans its location just after the answer goes out', async () => {
  assert.match(src('routes/jobs.js'), /router\.use\(replanAfterChanges\('job'\)\)/);
  assert.match(src('routes/operationsRoutes.js'), /router\.use\(replanAfterChanges\('step'\)\)/);
  assert.match(src('routes/dispatchRoutes.js'), /await ensureFresh\(/, 'a machine list is fresh when read');
  assert.match(src('routes/dispatchRoutes.js'), /replanSoon\(branch\.id/, 'Run Dispatch re-plans');
  assert.match(src('lib/integrationReport.js'), /replanAll\(/, 'the scheduled run re-plans every location');
  // The middleware never holds the answer for the re-plan (step starts missed their speed limit under load when it
  // did, gate of 2026-12-09), and leaves refusals and reads alone.
  const mw = replanAfterChanges('job');
  const run = (method, path, status) => {
    let sent = null;
    const res = { statusCode: status, json: (b) => { sent = b; return res; } };
    mw({ method, path, user: null }, res, () => res.json({ ok: method }));
    return sent;
  };
  assert.deepEqual(run('GET', '/abc', 200), { ok: 'GET' });
  assert.deepEqual(run('POST', '/abc/start', 400), { ok: 'POST' });
  assert.deepEqual(run('POST', '/no-such-job/start', 200), { ok: 'POST' }, 'the answer goes out at once, before any re-plan');
  assert.match(src('lib/masterScheduleRun.js'), /setImmediate\(\(\) => \{ replanAfterJob\(/);
  assert.equal(await replanSoon(null), null);
});

test('a plan run gives way to people\'s saves, and the autopilot places only started jobs', () => {
  const run = src('lib/masterScheduleRun.js');
  assert.match(run, /SET LOCAL lock_timeout/, 'the run waits only briefly for a busy row');
  assert.match(run, /pg_try_advisory_xact_lock/, 'a second run of the same location does not queue behind the first');
  assert.doesNotMatch(run, /SELECT pg_advisory_xact_lock\(hashtext\(\$\{'master-schedule:/, 'the waiting lock is gone');
  assert.match(run, /placeWaitingSteps\(tx, locationId, \{ startedOnly: true \}\)/, 'planned jobs wait for their start (D-046)');
  assert.match(src('lib/dispatchRun.js'), /startedOnly \? \['IN_PROCESS'\]/);
  for (const e of [{ code: '55P03' }, { code: 'P2010', meta: { code: '40P01' } }, { code: 'P2034' }, { message: 'canceling statement due to lock timeout' }]) assert.ok(isBusyError(e), JSON.stringify(e));
  for (const e of [{ code: 'P2002' }, { message: 'relation does not exist' }, null]) assert.ok(!isBusyError(e), JSON.stringify(e));
});

test('the machine list follows the plan\'s order', () => {
  const route = src('routes/dispatchRoutes.js');
  assert.match(route, /queueRank/);
  assert.doesNotMatch(route, /PRIORITY_ORDER\[a\.dispatchJob/, 'the old priority-word sort is gone');
  // compareSteps gives the same order the plan does, for steps the plan has not placed yet.
  const a = { op: { id: 'a', status: 'SCHEDULED', sequence: 1 }, job: { priority: 3, dueDate: at(5) }, startBy: NOW + H };
  const b = { op: { id: 'b', status: 'SCHEDULED', sequence: 1 }, job: { priority: 3, dueDate: at(2) }, startBy: NOW + 2 * H };
  assert.ok(compareSteps(a, b, NOW) < 0);
});
