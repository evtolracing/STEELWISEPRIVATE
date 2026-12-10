#!/usr/bin/env node
// The master schedule and the autopilot, end to end on the QA server and checked in the QA database (owner, 2026-12-09:
// "schedule the jobs for the master schedule, run the shop floor, keep every job at the top of the machine's job list
// by due date with the ability to manager override job priority"). Decisions of the same night: lists go by "start by"
// time; managers set priority 1-5, mark hot and pin with a reason and an end date; placing work and re-planning on Auto.
//
//   node qa/sim/master-schedule.mjs [--base http://localhost:3011] [--out qa/results/master-schedule.json]
import { writeFileSync } from 'node:fs';
import { QA_USERS, QA_PASSWORD, prismaClient, assertSafeDatabase } from './lib.mjs';

assertSafeDatabase(); const prisma = prismaClient();
const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > -1 ? process.argv[i + 1] : d; };
const BASE = arg('base', 'http://localhost:3011');
const OUT = arg('out', null);
const TASKS_SECRET = process.env.QA_TASKS_SECRET || 'qa-tasks-secret-not-real';
let pass = 0; const failed = []; const checks = [];
const check = (name, ok, detail = '') => { checks.push({ name, ok: Boolean(ok), ...(ok ? {} : { detail: String(detail).slice(0, 500) }) }); if (ok) pass += 1; else failed.push(`${name}${detail === '' ? '' : `: ${String(detail).slice(0, 500)}`}`); };
const send = async (method, url, token, body, extra = {}) => {
  const r = await fetch(BASE + url, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}), ...extra }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: r.status, body: json };
};
const login = async (email) => { const r = await send('POST', '/api/auth/login', null, { email, password: QA_PASSWORD }); if (!r.body?.token) throw new Error(`login ${email} failed: ${r.status}`); return r.body.token; };

const T = Date.now().toString(36).toUpperCase();
const N = String(Date.now()).slice(-8);
const KIND = `QAMS-SAW-${T}`;
const H = 3600000;
const a = await prisma.location.findFirst({ where: { code: 'QA-L01' } });
const b = await prisma.location.findFirst({ where: { code: 'QA-L02' } });
if (!a || !b) throw new Error('The QA locations QA-L01 and QA-L02 are not on file');
const made = { jobs: [], wcs: [], users: [] };
const admin = await login(QA_USERS.admin);
const adminRow = await prisma.user.findFirst({ where: { email: QA_USERS.admin }, select: { id: true } });
const savedModes = await prisma.appSetting.findUnique({ where: { key: 'autopilot.modes' } });

async function person(role, locationId) {
  const email = `qa-ms-${role.toLowerCase().replace(/_/g, '-')}${locationId ? `-${locationId.slice(0, 4)}` : ''}-${T.toLowerCase()}@qa.test`;
  const r = await send('POST', '/api/users', admin, { email, password: QA_PASSWORD, firstName: 'Schedule', lastName: role, role, ...(locationId ? { homeLocationId: locationId } : {}) });
  if (![200, 201].includes(r.status)) throw new Error(`could not create ${role}: ${r.status} ${JSON.stringify(r.body)}`);
  const u = await prisma.user.findUnique({ where: { email } });
  made.users.push(u.id);
  if (locationId) {
    await prisma.user.update({ where: { id: u.id }, data: { homeLocationId: locationId } });
    await prisma.userLocation.create({ data: { userId: u.id, locationId, isPrimary: true } }).catch(() => {});
  }
  return { id: u.id, token: await login(email) };
}

const queueOf = async (token, wc) => {
  const r = await send('GET', `/api/v1/dispatch/queue?locationId=${a.id}&workCenterId=${wc.id}`, token);
  return { status: r.status, ops: r.body?.data?.operations || [] };
};
const numbers = (ops) => ops.map((o) => o.job?.jobNumber);

try {
  const manager = await person('PRODUCTION_MANAGER', a.id);
  const scheduler = await person('SCHEDULER', a.id);
  const schedulerB = await person('SCHEDULER', b.id);
  const operator = await person('OPERATOR_SAW', a.id);
  const csr = { token: await login(QA_USERS.csr) };
  // Start from the owner's defaults: both switches on Auto.
  await prisma.appSetting.deleteMany({ where: { key: 'autopilot.modes' } });

  // ── A small shop at QA-L01: two saws of a kind of their own, one of 480 working minutes a day ──────────────
  await prisma.workCenterType.create({ data: { id: KIND, label: `QA ${KIND}`, divisions: [], isActive: true } });
  const wc = async (code, perDay) => { const w = await prisma.workCenter.create({ data: { code: `QAMS${T}${code}`, name: `QA MS ${code}`, type: KIND, locationId: a.id, isActive: true, capacity: perDay ? { shiftCapacityMinutesPerDay: perDay } : {} } }); made.wcs.push(w.id); return w; };
  const saw1 = await wc('S1', 1440); const saw2 = await wc('S2', 1440);
  const mkJob = async (tag, { due, priority = 3, steps, status = 'SCHEDULED' }) => {
    const job = await prisma.job.create({ data: { jobNumber: `JS-8${N}${tag}`, status, operationType: KIND, priority, createdById: adminRow.id, scheduledEnd: due } });
    made.jobs.push(job.id);
    await prisma.dispatchJob.create({ data: { jobId: job.id, jobNumber: job.jobNumber, locationId: a.id, dueDate: due, operations: { create: steps.map((s, i) => ({ sequence: i + 1, name: s.name || `Cut ${i + 1}`, requiredWorkCenterType: KIND, status: s.at ? 'SCHEDULED' : 'PENDING', assignedWorkCenterId: s.at || null, estimatedMinutes: s.minutes, estimateSource: 'PLANNER' })) } } });
    return job;
  };
  const now = Date.now();
  // SOONER ships first but has one short step left; LATER ships after it but has 30 hours of work left after its saw cut.
  const sooner = await mkJob('01', { due: new Date(now + 20 * H), steps: [{ at: saw1.id, minutes: 30 }] });
  const later = await mkJob('02', { due: new Date(now + 26 * H), steps: [{ at: saw1.id, minutes: 60 }, { at: saw2.id, minutes: 900 }, { at: saw2.id, minutes: 900 }] });
  const low = await mkJob('03', { due: new Date(now + 200 * H), priority: 1, steps: [{ at: saw1.id, minutes: 20 }] });
  // A job that cannot make its date, a started job whose step waits for a machine, and a planned job not started yet.
  const doomed = await mkJob('04', { due: new Date(now + 1 * H), steps: [{ at: saw2.id, minutes: 600 }] });
  const waiting = await mkJob('05', { due: new Date(now + 100 * H), steps: [{ at: null, minutes: 15 }], status: 'IN_PROCESS' });
  const unstarted = await mkJob('08', { due: new Date(now + 100 * H), steps: [{ at: null, minutes: 15 }] });

  // ── 1. The machine's list is in plan order the moment anyone looks ───────────────────────────────────────
  const q1 = await queueOf(operator.token, saw1);
  check('an operator reads the saw\'s list', q1.status === 200, q1.status);
  const mine = (ops) => ops.filter((o) => [sooner, later, low].some((j) => j.jobNumber === o.job?.jobNumber));
  check('the job with the most work left goes ahead of the one due sooner (start by, not the plain ship date)', JSON.stringify(numbers(mine(q1.ops))) === JSON.stringify([later.jobNumber, sooner.jobNumber, low.jobNumber]), JSON.stringify(numbers(mine(q1.ops))));
  const laterRow = q1.ops.find((o) => o.job?.jobNumber === later.jobNumber);
  check('each step says when it must start, its estimate and its place', laterRow?.startBy && laterRow?.queueRank >= 1 && laterRow?.estimatedMinutes === 60, JSON.stringify(laterRow && { startBy: laterRow.startBy, queueRank: laterRow.queueRank, est: laterRow.estimatedMinutes }));
  const expectStartBy = now + 26 * H - (900 + 900 + 60) * 60000;
  check('start by is worked back from the ship date through every step left', laterRow && Math.abs(new Date(laterRow.startBy).getTime() - expectStartBy) < 5 * 60000, `${laterRow?.startBy} vs ${new Date(expectStartBy).toISOString()}`);
  const placed = await prisma.dispatchOperation.findFirst({ where: { dispatchJob: { jobId: waiting.id } } });
  const notYet = await prisma.dispatchOperation.findFirst({ where: { dispatchJob: { jobId: unstarted.id } }, include: { dispatchJob: true } });
  check('a planned job that is not started stays off the machines until it starts (D-046)', notYet.status === 'PENDING' && !notYet.assignedWorkCenterId && notYet.dispatchJob.scheduleStatus === 'NOT_STARTED', JSON.stringify({ status: notYet.status, at: notYet.assignedWorkCenterId, plan: notYet.dispatchJob.scheduleStatus }));
  check('a step of a started job waiting for a machine is put on one without anyone pressing Run Dispatch', placed.status === 'SCHEDULED' && [saw1.id, saw2.id].includes(placed.assignedWorkCenterId), JSON.stringify({ status: placed.status, at: placed.assignedWorkCenterId }));
  const doomedRow = await prisma.dispatchJob.findFirst({ where: { jobId: doomed.id } });
  check('a job that cannot make its ship date is marked as late', doomedRow.scheduleStatus === 'LATE', doomedRow.scheduleStatus);
  const laterPlan = await prisma.dispatchJob.findFirst({ where: { jobId: later.id } });
  check('every job gets a planned finish', laterPlan.plannedFinish && ['ON_TIME', 'AT_RISK', 'LATE'].includes(laterPlan.scheduleStatus), JSON.stringify(laterPlan));
  const lateAudit = await prisma.auditLog.findFirst({ where: { eventType: 'AUTOPILOT_REPLAN', resourceId: a.id, timestamp: { gte: new Date(now) } }, orderBy: { timestamp: 'desc' } });
  check('what the autopilot did is in the activity list (placed work, newly late jobs)', lateAudit && (lateAudit.details?.newlyLate || []).includes(doomed.jobNumber) && lateAudit.details?.placed >= 1, JSON.stringify(lateAudit?.details));

  // ── 2. The Master Schedule screen's data ─────────────────────────────────────────────────────────────────
  const ms = await send('GET', `/api/v1/dispatch/master-schedule?locationId=${a.id}`, manager.token);
  const msSaw1 = ms.body?.machines?.find((m) => m.id === saw1.id);
  check('the master schedule answers the production manager', ms.status === 200 && msSaw1, ms.status);
  check('the master schedule shows the same order as the shop floor', JSON.stringify(msSaw1?.steps.map((s) => s.jobNumber).filter((n) => [sooner, later, low].some((j) => j.jobNumber === n))) === JSON.stringify([later.jobNumber, sooner.jobNumber, low.jobNumber]), JSON.stringify(msSaw1?.steps.map((s) => s.jobNumber)));
  check('the master schedule lists the late job', (ms.body?.late || []).some((j) => j.jobNumber === doomed.jobNumber), JSON.stringify(ms.body?.late));
  check('planned times run forward from now on each machine', msSaw1?.steps.every((s, i, l) => s.plannedStart && (i === 0 || new Date(s.plannedStart) >= new Date(l[i - 1].plannedEnd))), JSON.stringify(msSaw1?.steps.map((s) => [s.plannedStart, s.plannedEnd])));
  const msB = await send('GET', `/api/v1/dispatch/master-schedule?locationId=${a.id}`, schedulerB.token);
  check('a scheduler of another location cannot read this location\'s schedule', msB.status === 403, msB.status);

  // ── 3. A manager's priority override ──────────────────────────────────────────────────────────────────
  for (const [who, p] of [['an operator', operator], ['a sales clerk', csr]]) {
    const r = await send('POST', `/api/v1/dispatch/jobs/${sooner.id}/priority`, p.token, { priority: 5, reason: 'Customer line down' });
    check(`${who} cannot change a job's priority`, r.status === 403, `${r.status} ${JSON.stringify(r.body)}`);
  }
  const noWhy = await send('POST', `/api/v1/dispatch/jobs/${sooner.id}/priority`, scheduler.token, { priority: 5 });
  check('a priority change needs a reason', noWhy.status === 400 && /why/i.test(noWhy.body?.error), JSON.stringify(noWhy));
  const bad = await send('POST', `/api/v1/dispatch/jobs/${sooner.id}/priority`, scheduler.token, { priority: 9, reason: 'Customer line down' });
  check('a priority is 1 to 5', bad.status === 400, bad.status);
  const hot = await send('POST', `/api/v1/dispatch/jobs/${sooner.id}/priority`, scheduler.token, { priority: 5, reason: 'Customer line down' });
  check('a scheduler marks a job hot', hot.status === 200, JSON.stringify(hot));
  const q2 = await queueOf(operator.token, saw1);
  check('the hot job is at the top of the saw\'s list at once', numbers(mine(q2.ops))[0] === sooner.jobNumber, JSON.stringify(numbers(mine(q2.ops))));
  const soonerRows = await prisma.dispatchJob.findFirst({ where: { jobId: sooner.id }, select: { priority: true, job: { select: { priority: true } } } });
  check('the job and its plan both say hot', soonerRows.job.priority === 5 && soonerRows.priority === 'HOT', JSON.stringify(soonerRows));
  const pAudit = await prisma.auditLog.findFirst({ where: { eventType: 'JOB_PRIORITY_SET', resourceId: sooner.id }, orderBy: { timestamp: 'desc' } });
  check('the override is recorded with who, from, to and why', pAudit && pAudit.userId === scheduler.id && pAudit.details?.from === 3 && pAudit.details?.to === 5 && pAudit.details?.reason === 'Customer line down', JSON.stringify(pAudit?.details));

  // ── 4. Pin to the top ───────────────────────────────────────────────────────────────────────────────────
  const past = await send('POST', `/api/v1/dispatch/jobs/${low.id}/pin`, scheduler.token, { reason: 'Truck at 2', until: '2020-01-01' });
  check('a pin cannot end in the past', past.status === 400, past.status);
  const tooLong = await send('POST', `/api/v1/dispatch/jobs/${low.id}/pin`, scheduler.token, { reason: 'Truck at 2', until: new Date(Date.now() + 120 * 86400000).toISOString() });
  check('a pin lasts at most 90 days', tooLong.status === 400, tooLong.status);
  const opPin = await send('POST', `/api/v1/dispatch/jobs/${low.id}/pin`, operator.token, { reason: 'Truck at 2' });
  check('an operator cannot pin a job', opPin.status === 403, opPin.status);
  const pin = await send('POST', `/api/v1/dispatch/jobs/${low.id}/pin`, scheduler.token, { reason: 'Truck at 2', until: new Date(Date.now() + 86400000).toISOString() });
  check('a scheduler pins a low-priority job to the top', pin.status === 200, JSON.stringify(pin));
  const q3 = await queueOf(operator.token, saw1);
  check('the pinned job goes ahead of even the hot job', numbers(mine(q3.ops))[0] === low.jobNumber && numbers(mine(q3.ops))[1] === sooner.jobNumber, JSON.stringify(numbers(mine(q3.ops))));
  check('the floor sees the pin and why', q3.ops.find((o) => o.job?.jobNumber === low.jobNumber)?.job?.pin?.reason === 'Truck at 2');
  const unpin = await send('DELETE', `/api/v1/dispatch/jobs/${low.id}/pin`, scheduler.token);
  const q4 = await queueOf(operator.token, saw1);
  check('taking the pin off puts it back by priority', unpin.status === 200 && numbers(mine(q4.ops))[mine(q4.ops).length - 1] === low.jobNumber, JSON.stringify(numbers(mine(q4.ops))));
  const twice = await send('DELETE', `/api/v1/dispatch/jobs/${low.id}/pin`, scheduler.token);
  check('a job that is not pinned says so', twice.status === 409, twice.status);

  // ── 5. The next-up step keeps its place when the plan is redone ─────────────────────────────────────────
  const top = mine(q4.ops)[0];
  const rival = await mkJob('06', { due: new Date(now + 2 * H), steps: [{ at: saw1.id, minutes: 5 }] });
  await send('POST', '/api/v1/dispatch/master-schedule/replan', manager.token, { locationId: a.id });
  const q5 = await queueOf(operator.token, saw1);
  const waitingOps = q5.ops.filter((o) => o.status !== 'IN_PROCESS');
  check('a new job of the same priority does not take the next-up place', waitingOps[0]?.job?.jobNumber === top.job.jobNumber && waitingOps.some((o) => o.job?.jobNumber === rival.jobNumber), JSON.stringify(numbers(waitingOps)));

  // ── 6. The Autopilot switches ───────────────────────────────────────────────────────────────────────────
  const sPut = await send('PUT', '/api/v1/dispatch/autopilot', scheduler.token, { schedule: 'MANUAL' });
  check('a scheduler cannot switch the autopilot', sPut.status === 403, sPut.status);
  const badPut = await send('PUT', '/api/v1/dispatch/autopilot', manager.token, { schedule: 'MAYBE' });
  check('the autopilot takes only Auto or Manual', badPut.status === 400, badPut.status);
  const off = await send('PUT', '/api/v1/dispatch/autopilot', manager.token, { schedule: 'MANUAL', placeWork: 'MANUAL' });
  check('the production manager switches the autopilot to Manual', off.status === 200 && off.body?.modes?.schedule === 'MANUAL', JSON.stringify(off));
  const before = numbers((await queueOf(operator.token, saw1)).ops);
  await send('POST', `/api/v1/dispatch/jobs/${low.id}/priority`, manager.token, { priority: 5, reason: 'Testing manual' });
  const mid = numbers((await queueOf(operator.token, saw1)).ops);
  check('on Manual the lists do not change by themselves', JSON.stringify(before) === JSON.stringify(mid), `${before} / ${mid}`);
  const stuck = await mkJob('07', { due: new Date(now + 50 * H), steps: [{ at: null, minutes: 5 }], status: 'IN_PROCESS' });
  await queueOf(operator.token, saw1);
  check('on Manual a waiting step waits for Run Dispatch', (await prisma.dispatchOperation.findFirst({ where: { dispatchJob: { jobId: stuck.id } } })).status === 'PENDING');
  const now2 = await send('POST', '/api/v1/dispatch/master-schedule/replan', manager.token, { locationId: a.id });
  const after = numbers(mine((await queueOf(operator.token, saw1)).ops));
  check('Re-plan now redoes the plan on Manual', now2.status === 200 && after.indexOf(low.jobNumber) < after.indexOf(later.jobNumber), `${now2.status} ${JSON.stringify(after)}`);
  const on = await send('PUT', '/api/v1/dispatch/autopilot', manager.token, { schedule: 'AUTO', placeWork: 'AUTO' });
  check('the autopilot goes back to Auto', on.status === 200 && on.body?.modes?.placeWork === 'AUTO');
  const setAudit = await prisma.auditLog.findFirst({ where: { eventType: 'AUTOPILOT_SETTINGS_CHANGED', userId: manager.id }, orderBy: { timestamp: 'desc' } });
  check('switching the autopilot is recorded', setAudit?.details?.after?.schedule === 'AUTO', JSON.stringify(setAudit?.details));

  // ── 7. The scheduled run re-plans every location; a plan run never looks like an edit ──────────────────────
  const stamp = await prisma.dispatchOperation.findFirst({ where: { dispatchJob: { jobId: later.id } }, select: { id: true, updatedAt: true } });
  const run = await send('POST', '/api/internal/tasks/run', null, {}, { authorization: `Bearer ${TASKS_SECRET}` });
  check('the scheduled run re-plans the locations with work', run.status === 200 && run.body?.schedule?.planned >= 1, JSON.stringify(run.body?.schedule || run));
  const stamp2 = await prisma.dispatchOperation.findUnique({ where: { id: stamp.id }, select: { updatedAt: true } });
  check('re-planning leaves updatedAt alone', stamp.updatedAt.getTime() === stamp2.updatedAt.getTime());

  // ── 8. The activity list ─────────────────────────────────────────────────────────────────
  const act = await send('GET', `/api/v1/dispatch/autopilot/activity?locationId=${a.id}`, manager.token);
  const kinds = new Set((act.body?.activity || []).map((x) => x.kind));
  check('the activity list shows the autopilot and the managers\' changes', act.status === 200 && ['AUTOPILOT_REPLAN', 'JOB_PRIORITY_SET', 'JOB_PINNED', 'JOB_UNPINNED', 'AUTOPILOT_SETTINGS_CHANGED'].every((k) => kinds.has(k)), JSON.stringify([...kinds]));
  const actB = await send('GET', `/api/v1/dispatch/autopilot/activity?locationId=${a.id}`, schedulerB.token);
  check('another location\'s scheduler cannot read this activity', actB.status === 403, actB.status);
} catch (e) {
  check('the scenario ran to the end', false, e.stack || e.message);
} finally {
  if (savedModes) await prisma.appSetting.upsert({ where: { key: 'autopilot.modes' }, update: { value: savedModes.value }, create: { key: 'autopilot.modes', value: savedModes.value } }).catch(() => {});
  else await prisma.appSetting.deleteMany({ where: { key: 'autopilot.modes' } }).catch(() => {});
  await prisma.job.deleteMany({ where: { id: { in: made.jobs } } }).catch((e) => console.log('cleanup jobs', e.message.slice(-160)));
  await prisma.workCenter.deleteMany({ where: { id: { in: made.wcs } } }).catch((e) => console.log('cleanup machines', e.message.slice(-160)));
  await prisma.workCenterType.deleteMany({ where: { id: KIND } }).catch(() => {});
  await prisma.userLocation.deleteMany({ where: { userId: { in: made.users } } }).catch(() => {});
  await prisma.user.updateMany({ where: { id: { in: made.users } }, data: { isActive: false } }).catch(() => {});
  await prisma.$disconnect();
}
for (const f of failed) console.log(`✗ ${f}`);
console.log(`Master schedule: ${pass} passed, ${failed.length} failed`);
if (OUT) writeFileSync(OUT, JSON.stringify({ suite: 'master-schedule', at: new Date().toISOString(), passed: pass, failed: failed.length, checks }, null, 2));
process.exit(failed.length ? 1 : 0);
