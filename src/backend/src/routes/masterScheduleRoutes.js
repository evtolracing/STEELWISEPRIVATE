/**
 * The master schedule, the manager's overrides and the Autopilot switches (owner, 2026-12-09).
 * Mounted under /api/v1/dispatch, so changing requests need the dispatch permission (the production manager, a
 * scheduler or a work center lead, and managers and leadership), as a dispatch run does.
 *
 *   GET  /master-schedule?locationId=   every machine of the location with its list in order, planned times,
 *                                       the jobs that will miss or may miss their ship date, and the plan's notes
 *   POST /master-schedule/replan        redo the plan now { locationId }
 *   POST /jobs/:jobId/priority          set a job's priority 1 (low) to 5 (hot) { priority, reason }
 *   POST /jobs/:jobId/pin               pin a job to the top of its machines' lists { reason, until? }
 *   DELETE /jobs/:jobId/pin             take the pin off
 *   GET  /autopilot                     the switches;  PUT /autopilot { placeWork, schedule } (production manager and up)
 *   GET  /autopilot/activity?locationId what the autopilot and the managers changed, newest first
 * :jobId is the production job's id (the one the Jobs screens use).
 */
import express from 'express';
import prisma from '../lib/db.js';
import { currentScope, mayWorkAt } from '../lib/branchScope.js';
import { STAFF_GROUPS } from '../lib/roleAccess.js';
import { setJobPriority, EXPEDITABLE_STATUSES } from '../lib/jobPriority.js';
import { minutesPerDay } from '../lib/capacityPlan.js';
import { SCHEDULABLE_JOB_STATUSES } from '../lib/dispatchPlan.js';
import { pinHolds, priorityNumber, OPEN_STEP } from '../lib/masterSchedule.js';
import {
  autopilotModes, readAutopilotModes, AUTOPILOT_KEY, AUTOPILOT_CHOICES, ensureFresh, replanNow, replanSoon, lastPlanned,
} from '../lib/masterScheduleRun.js';
import { putSetting } from '../lib/settings.js';

const router = express.Router();

/** Who may switch the autopilot: the production manager, managers and leadership (not a scheduler or lead). */
export const AUTOPILOT_OWNERS = new Set(['PRODUCTION_MANAGER', ...STAFF_GROUPS.admin, ...STAFF_GROUPS.leadership]);
const ACTIVITY_EVENTS = ['AUTOPILOT_REPLAN', 'AUTOPILOT_SETTINGS_CHANGED', 'JOB_PRIORITY_SET', 'JOB_PINNED', 'JOB_UNPINNED', 'JOB_EXPEDITED'];
const MAX_PIN_DAYS = 90;
const words = (s) => String(s || '').toLowerCase().replace(/_/g, ' ');

/** A reason a manager types: 3 to 300 characters, control characters taken out. null when there is none. */
export function readReason(v) {
  if (typeof v !== 'string') return null;
  const text = [...v].map((c) => (c.charCodeAt(0) < 32 ? ' ' : c)).join('').trim().slice(0, 300);
  return text.length >= 3 ? text : null;
}

/** A pin's end date: null (until taken off) or a time ahead, at most 90 days away. { until } or { error }. */
export function readPinUntil(v, now = Date.now()) {
  if (v === undefined || v === null || v === '') return { until: null };
  const t = new Date(v).getTime();
  if (Number.isNaN(t)) return { error: 'The end date is not a date' };
  if (t <= now) return { error: 'The end date must be in the future' };
  if (t - now > MAX_PIN_DAYS * 86400000) return { error: `A pin can last at most ${MAX_PIN_DAYS} days` };
  return { until: new Date(t) };
}

/** The location a request is about, when this person may see it; otherwise an answer has been sent and null comes back. */
async function locationFor(req, res, raw) {
  const id = typeof raw === 'string' ? raw.trim() : '';
  if (!id) { res.status(400).json({ error: 'Choose a location' }); return null; }
  const loc = await prisma.location.findUnique({ where: { id }, select: { id: true, name: true } }).catch(() => null);
  if (!loc) { res.status(404).json({ error: 'That location is not on file' }); return null; }
  const mine = currentScope()?.branches;
  if ((mine && !mine.includes(loc.id)) || !mayWorkAt(req.user, loc.id)) { res.status(403).json({ error: 'You can see the schedule of your own location only' }); return null; }
  return loc;
}

/** The production job and its plan, for an override. Sends the refusal and returns null when it cannot be changed. */
async function plannedJob(req, res) {
  const job = await prisma.job.findUnique({ where: { id: String(req.params.jobId) }, select: { id: true, jobNumber: true, status: true, priority: true, dispatchJob: { select: { id: true, locationId: true, pinnedAt: true, pinUntil: true, pinReason: true } } } });
  if (!job) { res.status(404).json({ error: 'Job not found' }); return null; }
  const loc = job.dispatchJob?.locationId;
  if (loc && !mayWorkAt(req.user, loc)) { res.status(403).json({ error: 'That job is planned at another location' }); return null; }
  return job;
}

const audit = (req, eventType, job, details) => prisma.auditLog.create({
  data: { category: 'WORKFLOW', eventType, severity: 'INFO', action: 'UPDATE', userId: req.user?.id || null, resourceType: 'Job', resourceId: job.id, details: { jobNumber: job.jobNumber, locationId: job.dispatchJob?.locationId || null, ...details } },
});

router.get('/master-schedule', async (req, res) => {
  try {
    const loc = await locationFor(req, res, req.query.locationId);
    if (!loc) return;
    await ensureFresh(loc.id);
    const [modes, last, machines, jobs] = await Promise.all([
      autopilotModes(),
      lastPlanned(loc.id),
      prisma.workCenter.findMany({ where: { locationId: loc.id }, select: { id: true, code: true, name: true, type: true, capacity: true, isActive: true }, orderBy: [{ type: 'asc' }, { name: 'asc' }] }),
      prisma.dispatchJob.findMany({
        where: { locationId: loc.id, job: { status: { in: SCHEDULABLE_JOB_STATUSES } } },
        select: {
          id: true, jobId: true, jobNumber: true, customerName: true, dueDate: true, plannedFinish: true, scheduleStatus: true,
          pinnedAt: true, pinUntil: true, pinReason: true,
          job: { select: { status: true, priority: true } }, order: { select: { orderNumber: true } },
          operations: { select: { id: true, sequence: true, name: true, status: true, assignedWorkCenterId: true, requiredWorkCenterType: true, estimatedMinutes: true, estimateSource: true, startBy: true, scheduledStart: true, scheduledEnd: true, queueRank: true } },
        },
      }),
    ]);
    const now = Date.now();
    const byMachine = new Map(machines.map((m) => [m.id, []]));
    let waiting = 0;
    for (const dj of jobs) {
      for (const op of dj.operations) {
        if (!OPEN_STEP.has(op.status)) continue;
        const row = {
          operationId: op.id, sequence: op.sequence, steps: dj.operations.length, name: op.name, status: op.status,
          jobId: dj.jobId, jobNumber: dj.jobNumber, jobStatus: dj.job?.status, customerName: dj.customerName, orderNumber: dj.order?.orderNumber || null,
          priority: priorityNumber(dj.job?.priority), pin: pinHolds(dj, now) ? { at: dj.pinnedAt, reason: dj.pinReason, until: dj.pinUntil } : null,
          dueDate: dj.dueDate, scheduleStatus: dj.scheduleStatus, startBy: op.startBy, plannedStart: op.scheduledStart, plannedEnd: op.scheduledEnd,
          estimatedMinutes: op.estimatedMinutes, estimateSource: op.estimateSource, queueRank: op.queueRank,
        };
        if (op.status === 'PENDING' || !op.assignedWorkCenterId || !byMachine.has(op.assignedWorkCenterId)) { waiting += 1; continue; }
        byMachine.get(op.assignedWorkCenterId).push(row);
      }
    }
    const rank = (r) => (Number.isInteger(r.queueRank) ? r.queueRank : Number.MAX_SAFE_INTEGER);
    const out = machines.map((m) => {
      const steps = byMachine.get(m.id).sort((a, b) => rank(a) - rank(b) || String(a.jobNumber).localeCompare(String(b.jobNumber)));
      const perDay = minutesPerDay(m.capacity);
      return {
        id: m.id, code: m.code, name: m.name, type: m.type, isActive: m.isActive, minutesPerDay: perDay,
        loadMinutes: steps.reduce((sum, s) => sum + (s.estimatedMinutes || 0), 0),
        clearsAt: steps.reduce((t, s) => (s.plannedEnd && (!t || new Date(s.plannedEnd) > new Date(t)) ? s.plannedEnd : t), null),
        steps,
      };
    });
    const jobRow = (dj) => ({ jobId: dj.jobId, jobNumber: dj.jobNumber, customerName: dj.customerName, dueDate: dj.dueDate, plannedFinish: dj.plannedFinish, scheduleStatus: dj.scheduleStatus, priority: priorityNumber(dj.job?.priority), pinned: pinHolds(dj, now) });
    const byFinish = (a, b) => new Date(a.dueDate || 0) - new Date(b.dueDate || 0);
    const notes = [];
    const noDay = out.filter((m) => m.steps.length && !m.minutesPerDay).length;
    if (noDay) notes.push(`${noDay} machine${noDay === 1 ? ' has' : 's have'} no working minutes a day on file, so ${noDay === 1 ? 'it is' : 'they are'} planned as running around the clock. Set them on the machine's record.`);
    const typical = jobs.reduce((n, dj) => n + dj.operations.filter((o) => OPEN_STEP.has(o.status) && o.estimateSource === 'TYPICAL').length, 0);
    if (typical) notes.push(`${typical} step${typical === 1 ? ' is' : 's are'} timed with the shop's typical minutes because no processing recipe covers ${typical === 1 ? 'its' : 'their'} kind of machine.`);
    if (waiting) notes.push(`${waiting} step${waiting === 1 ? ' is' : 's are'} not on a machine yet${modes.placeWork === 'AUTO' ? ': no machine at this location can take them now (see Run Dispatch for the reason)' : ': press Run Dispatch, or switch placing work to Auto'}.`);
    res.json({
      location: loc, modes, lastPlanned: last, now: new Date(now).toISOString(),
      machines: out,
      late: jobs.filter((dj) => dj.scheduleStatus === 'LATE').map(jobRow).sort(byFinish),
      atRisk: jobs.filter((dj) => dj.scheduleStatus === 'AT_RISK').map(jobRow).sort(byFinish),
      counts: {
        jobs: jobs.length, late: jobs.filter((dj) => dj.scheduleStatus === 'LATE').length, atRisk: jobs.filter((dj) => dj.scheduleStatus === 'AT_RISK').length,
        noDate: jobs.filter((dj) => dj.scheduleStatus === 'NO_DATE').length, waiting,
      },
      notes,
    });
  } catch (error) {
    console.error(JSON.stringify({ level: 'error', msg: 'master_schedule_read_failed', kind: error?.name || 'Error' }));
    res.status(500).json({ error: 'The master schedule could not be read' });
  }
});

router.post('/master-schedule/replan', async (req, res) => {
  try {
    const loc = await locationFor(req, res, req.body?.locationId);
    if (!loc) return;
    const r = await replanNow(loc.id, { userId: req.user?.id || null });
    if (!r?.ran) return res.status(409).json({ error: 'The schedule is being changed by other work right now. Nothing was changed; try again in a moment.' });
    const parts = [`The schedule of ${loc.name} was redone`];
    if (r.placed) parts.push(`${r.placed} step${r.placed === 1 ? '' : 's'} put on machines`);
    if (r.late != null) parts.push(r.late ? `${r.late} job${r.late === 1 ? '' : 's'} will miss the ship date` : 'every dated job makes its ship date');
    res.json({ ...r, message: `${parts.join('; ')}.` });
  } catch (error) {
    console.error(JSON.stringify({ level: 'error', msg: 'master_schedule_replan_failed', kind: error?.name || 'Error' }));
    res.status(500).json({ error: 'The schedule could not be redone. Nothing was changed.' });
  }
});

router.post('/jobs/:jobId/priority', async (req, res) => {
  try {
    const priority = Number(req.body?.priority);
    if (!Number.isInteger(priority) || priority < 1 || priority > 5) return res.status(400).json({ error: 'Priority must be a whole number from 1 (low) to 5 (hot)' });
    const reason = readReason(req.body?.reason);
    if (!reason) return res.status(400).json({ error: 'Say why (at least 3 characters), so the floor knows' });
    const job = await plannedJob(req, res);
    if (!job) return;
    if (!EXPEDITABLE_STATUSES.includes(job.status)) return res.status(409).json({ error: `Job ${job.jobNumber} is ${words(job.status)}, so its priority no longer changes anything` });
    const from = priorityNumber(job.priority);
    await prisma.$transaction((tx) => setJobPriority(tx, job.id, priority));
    await audit(req, 'JOB_PRIORITY_SET', job, { from, to: priority, reason });
    if (job.dispatchJob?.locationId) await replanSoon(job.dispatchJob.locationId, { userId: req.user?.id || null });
    res.json({ jobId: job.id, jobNumber: job.jobNumber, priority, message: `Job ${job.jobNumber} is now priority ${priority}${priority === 5 ? ' (hot)' : ''}. Its place on every machine follows.` });
  } catch (error) {
    console.error(JSON.stringify({ level: 'error', msg: 'job_priority_failed', kind: error?.name || 'Error' }));
    res.status(500).json({ error: 'The priority could not be changed' });
  }
});

router.post('/jobs/:jobId/pin', async (req, res) => {
  try {
    const reason = readReason(req.body?.reason);
    if (!reason) return res.status(400).json({ error: 'Say why it goes to the top (at least 3 characters)' });
    const { until, error } = readPinUntil(req.body?.until);
    if (error) return res.status(400).json({ error });
    const job = await plannedJob(req, res);
    if (!job) return;
    if (!job.dispatchJob) return res.status(409).json({ error: `Job ${job.jobNumber} has no plan yet. Plan it first, then pin it.` });
    if (!SCHEDULABLE_JOB_STATUSES.includes(job.status)) return res.status(409).json({ error: `Job ${job.jobNumber} is ${words(job.status)}, so it is on no machine's list` });
    const pinnedAt = new Date();
    await prisma.dispatchJob.update({ where: { id: job.dispatchJob.id }, data: { pinnedAt, pinReason: reason, pinnedById: req.user?.id || null, pinUntil: until } });
    await audit(req, 'JOB_PINNED', job, { reason, until: until ? until.toISOString() : null });
    await replanSoon(job.dispatchJob.locationId, { userId: req.user?.id || null });
    res.json({ jobId: job.id, jobNumber: job.jobNumber, pin: { at: pinnedAt, reason, until }, message: `Job ${job.jobNumber} is pinned to the top of its machines' lists${until ? ` until ${until.toISOString().slice(0, 10)}` : ' until someone takes the pin off'}.` });
  } catch (error) {
    console.error(JSON.stringify({ level: 'error', msg: 'job_pin_failed', kind: error?.name || 'Error' }));
    res.status(500).json({ error: 'The job could not be pinned' });
  }
});

router.delete('/jobs/:jobId/pin', async (req, res) => {
  try {
    const job = await plannedJob(req, res);
    if (!job) return;
    if (!job.dispatchJob?.pinnedAt) return res.status(409).json({ error: `Job ${job.jobNumber} is not pinned` });
    await prisma.dispatchJob.update({ where: { id: job.dispatchJob.id }, data: { pinnedAt: null, pinReason: null, pinnedById: null, pinUntil: null } });
    await audit(req, 'JOB_UNPINNED', job, { reason: job.dispatchJob.pinReason });
    await replanSoon(job.dispatchJob.locationId, { userId: req.user?.id || null });
    res.json({ jobId: job.id, jobNumber: job.jobNumber, message: `Job ${job.jobNumber} is no longer pinned. It takes its place by priority and start by time.` });
  } catch (error) {
    console.error(JSON.stringify({ level: 'error', msg: 'job_unpin_failed', kind: error?.name || 'Error' }));
    res.status(500).json({ error: 'The pin could not be taken off' });
  }
});

router.get('/autopilot', async (req, res) => {
  try {
    res.json({ modes: await autopilotModes(), choices: AUTOPILOT_CHOICES, mayChange: AUTOPILOT_OWNERS.has(req.user?.role) });
  } catch {
    res.status(500).json({ error: 'The autopilot switches could not be read' });
  }
});

router.put('/autopilot', async (req, res) => {
  try {
    if (!AUTOPILOT_OWNERS.has(req.user?.role)) return res.status(403).json({ error: 'The autopilot is switched by the production manager or a manager' });
    const before = await autopilotModes();
    const { data, error } = readAutopilotModes(req.body, before);
    if (error) return res.status(400).json({ error });
    await putSetting(AUTOPILOT_KEY, data);
    await prisma.auditLog.create({ data: { category: 'WORKFLOW', eventType: 'AUTOPILOT_SETTINGS_CHANGED', severity: 'INFO', action: 'UPDATE', userId: req.user?.id || null, resourceType: 'AppSetting', resourceId: AUTOPILOT_KEY, details: { before, after: data } } });
    res.json({ modes: data, message: 'Saved.' });
  } catch {
    res.status(500).json({ error: 'The autopilot switches could not be saved' });
  }
});

router.get('/autopilot/activity', async (req, res) => {
  try {
    const loc = await locationFor(req, res, req.query.locationId);
    if (!loc) return;
    const take = Math.min(Math.max(Number(req.query.limit) || 50, 1), 200);
    const rows = await prisma.auditLog.findMany({
      where: {
        eventType: { in: ACTIVITY_EVENTS },
        OR: [
          { resourceType: 'Location', resourceId: loc.id },
          { details: { path: ['locationId'], equals: loc.id } },
          { eventType: 'AUTOPILOT_SETTINGS_CHANGED' },
        ],
      },
      orderBy: { timestamp: 'desc' }, take,
      select: { id: true, eventType: true, severity: true, timestamp: true, details: true, resourceId: true, user: { select: { firstName: true, lastName: true } } },
    });
    res.json({
      location: loc,
      activity: rows.map((r) => ({
        id: r.id, at: r.timestamp, kind: r.eventType, severity: r.severity,
        who: r.user ? [r.user.firstName, r.user.lastName].filter(Boolean).join(' ') : 'Autopilot',
        details: r.details || {},
      })),
    });
  } catch {
    res.status(500).json({ error: 'The activity could not be read' });
  }
});

export default router;
