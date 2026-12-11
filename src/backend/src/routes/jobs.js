import { Router } from 'express';
import prisma from '../lib/db.js';
import { onJobStatusChange } from '../services/printAutomationService.js';
import { createJobNumbered } from '../lib/jobNumbers.js';
import { readStepDetails, stepDetailText, planDefaults } from '../lib/planDetails.js';
import { JOB_STATUSES, UNFINISHED_JOB_STATUSES, handMoveError } from '../lib/workflowRules.js';
import { setJobPriority, dispatchPriorityFor, expediteJobTx } from '../lib/jobPriority.js';
import { shipForJob } from './shipments.js';
import { recordJobAssignment, jobHistory } from '../lib/jobHistory.js';
import { changeJobStatusTx, sendRefusal, afterProduction } from '../lib/jobGates.js';
import { jobMaterial, jobCost, publicMaterial } from '../lib/costing.js';
import { can } from '../lib/roleStore.js';
import { placementOf, chosenMachineError, newStepPlacement } from '../lib/dispatchPlan.js';
import { lockedOut } from '../lib/workCenterGuard.js';
import { placeStartedJob } from '../lib/dispatchRun.js';
import { planChange, mayChangePlan, hasWork, PLAN_CHANGED, PLAN_OPEN_JOB_STATUSES } from '../lib/planChange.js';
import { arrangeRows, boardOrderError, positionsFor } from '../lib/boardOrder.js';
import { workOrderLines, jobFacility, productionRow, filterRows, unplacedRows, stageCounts, machineCounts, bookedMachineId, planLights, STAGES, CLOSED as PRODUCTION_CLOSED } from '../lib/productionView.js';
import { jobCustomerName } from '../lib/jobCustomer.js';
import { replanAfterChanges } from '../lib/masterScheduleRun.js';
import { readStepLocations, openJobTransfer, locationNames, routeOf, stepLocationId, OPEN_JOB_TRANSFER } from '../lib/jobRouting.js';
// The job's transfer under way, for the facility line on its card (lib/productionView.js jobFacility).
const OPEN_TRANSFER = { where: { status: { in: OPEN_JOB_TRANSFER } }, take: 1, select: { status: true, transferNumber: true, toLocationId: true, toLocation: { select: { name: true } } } };
import { acrossBranches } from '../lib/branchScope.js';
import { planFromTemplate } from '../lib/templatePlan.js';
import { estimatePlan, loadEstimateInputs } from '../lib/planEstimate.js';

const router = Router();
// After a change to a job, its location's master schedule is redone before the answer goes out (lib/masterScheduleRun.js).
router.use(replanAfterChanges('job'));
const STALE = 'This job was changed by someone else a moment ago. Reload it and try again.';

/** A job tied to an order is shipped by its shipment. null when marking it SHIPPED by hand is fine. */
async function shippedByHandError(job, to) {
  if (to !== 'SHIPPED' || !job.orderId) return null;
  const left = await prisma.shipment.count({
    where: { orderId: job.orderId, status: { notIn: ['PENDING', 'LOADING', 'CANCELLED'] }, ...(job.orderLineId && { items: { some: { orderLineId: job.orderLineId } } }) },
  });
  return left ? null : 'This job is for a customer order, so it is marked shipped when its shipment is dispatched. Nothing has shipped for it yet.';
}

// Priority mapping: DB stores Int, frontend expects string labels
const PRIORITY_INT_TO_STRING = { 1: 'LOW', 2: 'LOW', 3: 'NORMAL', 4: 'HIGH', 5: 'HOT' }
const PRIORITY_STRING_TO_INT = { LOW: 1, NORMAL: 3, HIGH: 4, RUSH: 4, URGENT: 4, HOT: 5 }

function mapJobForFrontend(job) {
  return {
    ...job,
    // Map numeric priority → string for frontend cards/board
    priority: PRIORITY_INT_TO_STRING[job.priority] || 'NORMAL',
    // Alias operationType → processingType for card display
    processingType: job.operationType || null,
    // Alias scheduledEnd → dueDate for card display
    dueDate: job.scheduledEnd || job.scheduledStart || null,
    // Customer name from related order's buyer
    customerName: job.order?.buyer?.name || (job.instructions ? job.instructions.split(' - ')[0] : null) || 'Unassigned',
    // Material hint from instructions
    material: job.instructions || null,
    // The sales order the job was made for, so a card can show it and the board can be searched by it
    orderNumber: job.order?.orderNumber || null,
    // The branch the order was taken for: the Plan Job box starts there
    orderLocationId: job.order?.locationId || null,
  }
}

// Fields a person may change on a job. Anything else in the request is ignored,
// so the job number, timestamps and who created it can't be overwritten.
const JOB_EDIT_FIELDS = [
  'orderId', 'orderLineId', 'workCenterId', 'workOrderId', 'assignedToId', 'operatorId', 'operationType', 'priority',
  'scheduledStart', 'scheduledEnd', 'inputWeightLb', 'outputWeightLb', 'scrapWeightLb', 'instructions', 'notes',
  'shippingCarrier', 'trackingNumber', 'hasCustomRouting', 'recipeId', 'recipeVersion', 'thicknessIn', 'widthIn',
  'lengthIn', 'gradeOverride', 'surfaceFinish', 'tolerancePreset', 'thkTolerancePlus', 'thkToleranceMinus',
  'lenTolerancePlus', 'lenToleranceMinus', 'widTolerancePlus', 'widToleranceMinus', 'certRequirements', 'specNotes',
  'specsInherited',
];
const JOB_WEIGHTS = ['inputWeightLb', 'outputWeightLb', 'scrapWeightLb'];
const JOB_INCLUDE = {
  order: { select: { id: true, orderNumber: true } },
  workCenter: { select: { id: true, code: true, name: true } },
  assignedTo: { select: { id: true, firstName: true, lastName: true } },
};

/** Shared by PATCH and PUT /jobs/:id. */
async function editJob(req, res) {
  try {
    const job = await prisma.job.findUnique({ where: { id: req.params.id } });
    if (!job) return res.status(404).json({ error: 'Job not found' });
    const body = req.body || {};
    const data = {};
    for (const f of JOB_EDIT_FIELDS) if (body[f] !== undefined) data[f] = body[f];
    if (typeof data.priority === 'string') data.priority = PRIORITY_STRING_TO_INT[data.priority] || 3;
    for (const f of ['scheduledStart', 'scheduledEnd']) {
      if (data[f]) {
        data[f] = new Date(data[f]);
        if (Number.isNaN(data[f].getTime())) return res.status(400).json({ error: `${f} is not a valid date` });
      }
    }
    for (const f of JOB_WEIGHTS) {
      if (data[f] != null && !(Number(data[f]) >= 0)) return res.status(400).json({ error: `${f} must be zero or more` });
    }
    // A job runs a routing that is in use, on a work center that is on file and online.
    if (data.recipeId && data.recipeId !== job.recipeId) {
      const recipe = typeof data.recipeId === 'string' ? await prisma.bomRecipe.findUnique({ where: { id: data.recipeId }, select: { status: true, version: true, code: true } }).catch(() => null) : null;
      if (!recipe) return res.status(400).json({ error: 'That routing is not on file' });
      if (recipe.status !== 'ACTIVE') return res.status(409).json({ error: `Routing ${recipe.code} is ${recipe.status.toLowerCase()}. Only a routing that is in use can be put on a job.` });
      if (body.recipeVersion === undefined) data.recipeVersion = recipe.version;
    }
    if (data.workCenterId && data.workCenterId !== job.workCenterId) {
      const place = typeof data.workCenterId === 'string' ? await prisma.workCenter.findUnique({ where: { id: data.workCenterId }, select: { isActive: true, name: true } }).catch(() => null) : null;
      if (!place) return res.status(400).json({ error: 'That work center is not on file' });
      if (!place.isActive) return res.status(409).json({ error: `${place.name} is offline, so work cannot be put on it` });
      // A job with steps planned at one branch is not moved to a work center at another.
      const plan = await prisma.dispatchJob.findUnique({ where: { jobId: job.id }, select: { locationId: true } });
      const at = await prisma.workCenter.findUnique({ where: { id: data.workCenterId }, select: { locationId: true } });
      if (plan && at && plan.locationId !== at.locationId) return res.status(409).json({ error: 'This job has steps planned at another location. Re-plan it there before moving it.' });
    }
    // Once work has started, the job stays tied to the order it was cut for.
    const relinking = ['orderId', 'orderLineId'].some((f) => data[f] !== undefined && data[f] !== job[f]);
    if (relinking && !['ORDERED', 'SCHEDULED', 'ON_HOLD'].includes(job.status)) {
      return res.status(409).json({ error: 'This job has started, so it cannot be moved to a different order' });
    }
    const moving = body.status !== undefined && body.status !== job.status;
    if (moving) {
      const why = handMoveError(job.status, body.status) || await shippedByHandError(job, body.status);
      if (why) return res.status(JOB_STATUSES.includes(body.status) ? 409 : 400).json({ error: why });
    } else if (['COMPLETED', 'CANCELLED'].includes(job.status) && Object.keys(data).length) {
      return res.status(409).json({ error: `A ${job.status.toLowerCase()} job cannot be changed` });
    }
    if (!moving && !Object.keys(data).length) return res.status(400).json({ error: 'Nothing to update' });

    // One step, with the job locked: the edit applies to the job as it is now, not as it was read above.
    // A status change goes through the same gates as every other route (lib/jobGates.js).
    const updated = await prisma.$transaction(async (tx) => {
      const { before } = await changeJobStatusTx(tx, job.id, moving ? body.status : job.status, {
        from: [job.status], fromError: () => 'This job was changed by someone else a moment ago. Reload it and try again.',
        data, via: 'edit', userId: req.user?.id,
      });
      // The Shop Floor queues by the plan's priority, so a new priority goes on the plan too (lib/jobPriority.js).
      if (data.priority !== undefined && data.priority !== before.priority) await setJobPriority(tx, job.id, data.priority);
      if (data.assignedToId !== undefined) await recordJobAssignment(tx, { job: before, fromUserId: before.assignedToId, toUserId: data.assignedToId, userId: req.user?.id });
      return tx.job.findUnique({ where: { id: job.id }, include: JOB_INCLUDE });
    });
    if (moving) onJobStatusChange(updated, body.status, job.status).catch((e) => console.error('[PrintAutomation] status hook error:', e.message));
    res.json(mapJobForFrontend(updated));
  } catch (error) {
    if (error?.refused) return res.status(error.status === 400 ? 409 : error.status).json({ error: error.message });
    if (error?.code === 'P2003' || error?.name === 'PrismaClientValidationError') return res.status(400).json({ error: 'Job has a field that is not valid' });
    console.error('Error updating job:', error);
    res.status(500).json({ error: 'Failed to update job' });
  }
}

// GET /jobs - List jobs with optional filters
// List limits. With no status filter the list is every open job plus the most
// recently finished ones; ask for a status (or an order) to page through history.
/** A job is at a branch by its plan; with no plan, by its machine; with neither, by the order that sold it. */
export const jobAtBranch = (locationId) => ({ OR: [
  { dispatchJob: { locationId } },
  { dispatchJob: { is: null }, workCenter: { locationId } },
  { dispatchJob: { is: null }, workCenterId: null, order: { locationId } },
  // Stock work with no order: the branch that holds the stock its work order cuts.
  { dispatchJob: { is: null }, workCenterId: null, orderId: null, coilWorkOrders: { some: { sourceCoil: { locationId } } } },
] });
// The work orders cutting for a job, so its card can name them and its branch can follow the stock.
const JOB_WORK_ORDERS = { select: { id: true, woNumber: true, woType: true, status: true, sourceCoil: { select: { coilNumber: true, locationId: true, location: { select: { id: true, name: true } } } } }, orderBy: { createdAt: 'asc' } };
const JOB_LIST_DEFAULT = 1000;
const JOB_LIST_MAX = 5000;
const JOB_LIST_RECENT_FINISHED = 200;
const FINISHED_JOB_STATUSES = ['SHIPPED', 'COMPLETED', 'CANCELLED'];

router.get('/', async (req, res) => {
  try {
    // No database configured: say so. Sample jobs are never sent as if they were real.
    if (!prisma) return res.status(503).json({ error: 'The database is not configured' });

    const { status, locationId, workCenterId, orderId } = req.query;
    
    const where = {};
    // Handle comma-separated status values
    if (status) {
      if (status.includes(',')) {
        where.status = { in: status.split(',') };
      } else {
        where.status = status;
      }
    }
    // By branch: the branch of the job's plan; before it is planned, its machine's; before that, the order's.
    // (It used to match only jobs with the old machine field set, so most jobs fell out of every branch.)
    if (locationId) where.AND = [...(where.AND || []), jobAtBranch(String(locationId))];
    if (workCenterId) where.workCenterId = workCenterId;
    if (orderId) where.orderId = orderId;
    // Jobs scheduled to start inside a window (the Schedule screen asks for one day).
    const window = {};
    for (const [name, op] of [['scheduledFrom', 'gte'], ['scheduledTo', 'lt']]) {
      const value = req.query[name];
      if (value === undefined || value === '') continue;
      const d = new Date(value);
      if (typeof value !== 'string' || Number.isNaN(d.getTime())) return res.status(400).json({ error: `${name} is not a valid date` });
      window[op] = d;
    }
    const scheduled = Object.keys(window).length > 0;
    if (scheduled) where.scheduledStart = window;

    // Every card shows the job's facility under its number, worked out as the production screens do (jobFacility).
    const place = { select: { id: true, name: true } };
    const include = {
      order: {
        select: { id: true, orderNumber: true, locationId: true, buyerId: true, buyer: { select: { name: true } }, location: place, createdBy: { select: { homeLocation: place } } },
      },
      createdBy: { select: { homeLocation: place } },
      workCenter: {
        select: { id: true, code: true, name: true, locationId: true, location: place },
      },
      assignedTo: {
        select: { id: true, firstName: true, lastName: true },
      },
    };
    // A job's card lights one light per plan step, and the Schedule books a job on the machine of the step it is on,
    // so every list carries the steps.
    include.coilWorkOrders = JOB_WORK_ORDERS;
    include.transfers = OPEN_TRANSFER;
    include.dispatchJob = { select: { locationId: true, location: place, operations: { select: { sequence: true, status: true, name: true, details: true, estimatedMinutes: true, estimateSource: true, assignedWorkCenterId: true, assignedWorkCenter: { select: { name: true, locationId: true, location: place } } } } } };
    const orderBy = [{ priority: 'desc' }, { scheduledStart: 'asc' }, { id: 'asc' }];
    // The reply is capped so a board never downloads the whole job history.
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || JOB_LIST_DEFAULT, 1), JOB_LIST_MAX);
    const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);

    let jobs;
    let total;
    if (status || orderId || scheduled) {
      [jobs, total] = await Promise.all([
        prisma.job.findMany({ where, orderBy, include, take: limit, skip: offset }),
        prisma.job.count({ where }),
      ]);
    } else {
      // No status asked for: every open job first, then the most recently finished ones.
      const open = { ...where, status: { notIn: FINISHED_JOB_STATUSES } };
      const finished = { ...where, status: { in: FINISHED_JOB_STATUSES } };
      const [openJobs, openCount, finishedCount] = await Promise.all([
        prisma.job.findMany({ where: open, orderBy, include, take: limit, skip: offset }),
        prisma.job.count({ where: open }),
        prisma.job.count({ where: finished }),
      ]);
      const room = Math.min(limit - openJobs.length, JOB_LIST_RECENT_FINISHED);
      const recent = room > 0 && offset === 0
        ? await prisma.job.findMany({ where: finished, orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }], include, take: room })
        : [];
      jobs = [...openJobs, ...recent];
      total = openCount + finishedCount;
    }
    res.setHeader('X-Total-Count', String(total));
    if (jobs.length < total) res.setHeader('X-Result-Limited', 'true');

    const mapped = jobs.map((job) => {
      const { dispatchJob, coilWorkOrders, createdBy: _createdBy, transfers: _transfers, ...rest } = job;
      const planSteps = planLights(dispatchJob?.operations || []);
      const workOrders = workOrderLines(coilWorkOrders);
      const facility = jobFacility(job);
      if (!scheduled) return { ...mapJobForFrontend(rest), ...facility, planSteps, workOrders };
      return { ...mapJobForFrontend(rest), ...facility, planSteps, workOrders, bookedWorkCenterId: bookedMachineId(job, dispatchJob?.operations || []) };
    });
    res.json(mapped);
  } catch (error) {
    console.error('Error fetching jobs:', error);
    res.status(500).json({ error: 'Failed to fetch jobs' });
  }
});

// GET /jobs/overview?locationId=&division=&workCenterId=&since=
// Every open job with where it is (branch, division, machine of its current step) and how far it has got, the
// counts by stage, and per machine the steps queued, running and finished since `since` (the start of the
// viewer's day). The shop floor, planning page and workflow board all read this, so they count the same way.
const OVERVIEW_MAX = 5000;
router.get('/overview', async (req, res) => {
  try {
    const { locationId, division, workCenterId } = req.query;
    let since = null;
    if (req.query.since !== undefined && req.query.since !== '') {
      since = new Date(String(req.query.since));
      if (Number.isNaN(since.getTime())) return res.status(400).json({ error: 'since is not a valid date' });
    }
    const place = { select: { id: true, name: true } };
    const machine = { select: { id: true, name: true, locationId: true, capabilities: true, location: place } };
    const [jobs, openTotal] = await Promise.all([
      prisma.job.findMany({
        where: { status: { notIn: PRODUCTION_CLOSED } },
        orderBy: [{ priority: 'desc' }, { scheduledEnd: 'asc' }, { id: 'asc' }],
        take: OVERVIEW_MAX,
        select: {
          id: true, jobNumber: true, status: true, priority: true, scheduledStart: true, scheduledEnd: true, operationType: true, orderId: true,
          order: { select: { orderNumber: true, locationId: true, notes: true, location: place, buyer: { select: { name: true } }, createdBy: { select: { homeLocation: place } } } },
          createdBy: { select: { homeLocation: place } },
          workCenter: machine,
          coilWorkOrders: JOB_WORK_ORDERS,
          transfers: OPEN_TRANSFER,
          dispatchJob: { select: { locationId: true, division: true, customerName: true, location: place, operations: { select: { name: true, sequence: true, status: true, details: true, estimatedMinutes: true, estimateSource: true, assignedWorkCenterId: true, assignedWorkCenter: machine } } } },
        },
      }),
      prisma.job.count({ where: { status: { notIn: PRODUCTION_CLOSED } } }),
    ]);
    const all = jobs.map(productionRow);
    // Where planners have put the cards. The board still loads when the table is not there yet (the database file
    // not run): cards then keep the order of priority and due date, and `canArrange` tells the board so.
    let places = []; let canArrange = true;
    try { places = await prisma.jobBoardPosition.findMany({ select: { jobId: true, stage: true, position: true } }); }
    catch (e) { canArrange = false; console.error('Board positions could not be read:', e.message); }
    const rows = arrangeRows(filterRows(all, { locationId, division, workCenterId }), places);
    // Shown for one branch: how many open jobs belong to no branch at all, so the screen can say they are not counted.
    const unplaced = locationId ? unplacedRows(all, { division, workCenterId }) : [];

    const machines = await prisma.workCenter.findMany({
      where: { isActive: true, ...(locationId ? { locationId: String(locationId) } : {}) },
      orderBy: { name: 'asc' },
      select: { id: true, name: true, code: true, type: true, locationId: true, capabilities: true, location: place },
    });
    const shown = machines
      .map((m) => ({ id: m.id, name: m.name, code: m.code, type: m.type, locationId: m.locationId, locationName: m.location?.name || null, division: (m.capabilities && !Array.isArray(m.capabilities) && m.capabilities.division) || null }))
      .filter((m) => !division || m.division === division);
    const steps = shown.length ? await prisma.dispatchOperation.findMany({
      where: {
        assignedWorkCenterId: { in: shown.map((m) => m.id) },
        OR: [{ status: { in: ['SCHEDULED', 'IN_PROCESS'] } }, ...(since ? [{ status: 'COMPLETE', actualEnd: { gte: since } }] : [])],
      },
      select: { assignedWorkCenterId: true, status: true, actualEnd: true, dispatchJob: { select: { job: { select: { status: true } } } } },
    }) : [];
    const perMachine = machineCounts(shown, steps.map((s) => ({ ...s, jobStatus: s.dispatchJob?.job?.status })), since);
    const stepsDoneToday = Object.values(perMachine).reduce((sum, m) => sum + m.doneToday, 0);

    res.json({
      asOf: new Date(),
      since,
      limited: jobs.length < openTotal,
      counts: stageCounts(rows),
      stages: STAGES,
      canArrange,
      mayArrange: mayChangePlan(req.user?.role),
      stepsDoneToday,
      ...(locationId && { noBranch: { count: unplaced.length, notPlanned: unplaced.filter((r) => r.stage === 'NOT_PLANNED').length, jobNumbers: unplaced.slice(0, 20).map((r) => r.jobNumber) } }),
      jobs: rows,
      workCenters: shown.map((m) => ({ ...m, ...perMachine[m.id] })),
    });
  } catch (error) {
    console.error('Error building the production overview:', error);
    res.status(500).json({ error: 'The production overview could not be loaded' });
  }
});

// PUT /jobs/board-order: the cards of one column of the Production Workflow board in a new order.
// Body: { stage, jobIds: [...] } with every card shown in that column, top to bottom. Only jobs the person can see
// and that are in that stage now are placed; the rules are in lib/boardOrder.js.
router.put('/board-order', async (req, res) => {
  try {
    if (!mayChangePlan(req.user?.role)) return res.status(403).json({ error: 'A work center lead, production manager, scheduler, location manager or administrator can arrange the board.' });
    const { stage, jobIds } = req.body || {};
    const why = boardOrderError(stage, jobIds, STAGES.map((s) => s.key));
    if (why) return res.status(400).json({ error: why });
    const jobs = await prisma.job.findMany({
      where: { id: { in: jobIds }, status: { notIn: PRODUCTION_CLOSED } },
      select: { id: true, status: true, dispatchJob: { select: { operations: { select: { sequence: true, status: true, assignedWorkCenterId: true } } } } },
    });
    const stageOf = new Map(jobs.map((j) => [j.id, productionRow(j).stage]));
    const moved = jobIds.filter((id) => stageOf.get(id) !== stage);
    if (moved.length) return res.status(409).json({ error: `${moved.length === 1 ? 'A job has' : `${moved.length} jobs have`} left this column since the board was loaded. Nothing was arranged. Refresh and try again.` });
    let saved;
    try {
      saved = await prisma.$transaction(async (tx) => {
        const existing = await tx.jobBoardPosition.findMany({ where: { jobId: { in: jobIds } }, select: { jobId: true, stage: true, position: true } });
        const places = positionsFor(stage, jobIds, existing);
        for (const p of places) {
          await tx.jobBoardPosition.upsert({ where: { jobId: p.jobId }, create: { ...p, updatedById: req.user?.id || null }, update: { stage: p.stage, position: p.position, updatedById: req.user?.id || null } });
        }
        return places;
      });
    } catch (e) {
      if (e?.code === 'P2021' || /JobBoardPosition/.test(e?.message || '')) return res.status(503).json({ error: 'The board cannot be arranged yet: the database update for it has not been run.' });
      throw e;
    }
    res.json({ success: true, stage, positions: saved });
  } catch (error) {
    console.error('Error arranging the board:', error);
    res.status(500).json({ error: 'The board could not be arranged' });
  }
});

// GET /jobs/sla-risk - Get jobs at risk of missing SLA
const SLA_LIST_MAX = 500;
router.get('/sla-risk', async (req, res) => {
  try {
    const { locationId, hoursAhead = 24 } = req.query;

    const hours = Number(hoursAhead);
    if (!Number.isFinite(hours) || hours < 0 || hours > 24 * 90) return res.status(400).json({ error: 'hoursAhead must be a number of hours from 0 to 2160' });
    // Every job that is not finished can be late: one waiting for inspection, in packaging or on hold as much as one on the floor.
    const where = {
      status: { in: UNFINISHED_JOB_STATUSES },
      scheduledEnd: { not: null },
    };
    if (locationId) where.AND = [jobAtBranch(String(locationId))];

    // Only jobs due inside the window are read, and only the columns the list shows:
    // a branch with thousands of open jobs is not loaded whole to find the late ones.
    const now = new Date();
    const riskThreshold = new Date(now.getTime() + hours * 60 * 60 * 1000);
    where.scheduledEnd = { not: null, lte: riskThreshold };
    const jobs = await prisma.job.findMany({
      where,
      orderBy: { scheduledEnd: 'asc' },
      select: {
        id: true, jobNumber: true, operationType: true, status: true, priority: true, scheduledEnd: true,
        order: { select: { orderNumber: true, buyer: { select: { name: true } } } },
        workCenter: { select: { name: true } },
      },
    });

    const atRiskJobs = jobs.map(job => {
      const due = new Date(job.scheduledEnd);
      const hoursRemaining = Math.round((due - now) / (1000 * 60 * 60));
      
      let riskLevel = 'LOW';
      if (hoursRemaining < 0) riskLevel = 'OVERDUE';
      else if (hoursRemaining < 4) riskLevel = 'CRITICAL';
      else if (hoursRemaining < 12) riskLevel = 'HIGH';
      else if (hoursRemaining < 24) riskLevel = 'MEDIUM';

      return {
        id: job.id,
        jobNumber: job.jobNumber,
        operationType: job.operationType,
        status: job.status,
        priority: job.priority,
        dueDate: job.scheduledEnd,
        hoursRemaining,
        riskLevel,
        customerName: jobCustomerName(job),
        orderNumber: job.order?.orderNumber || 'N/A',
        workCenter: job.workCenter?.name || 'Unassigned',
      };
    });

    // Sort by risk (overdue first, then by hours remaining)
    atRiskJobs.sort((a, b) => {
      const riskOrder = { OVERDUE: 0, CRITICAL: 1, HIGH: 2, MEDIUM: 3, LOW: 4 };
      // ?? not ||: OVERDUE is 0, and || sent every overdue job to the bottom of the list.
      return (riskOrder[a.riskLevel] ?? 5) - (riskOrder[b.riskLevel] ?? 5) || a.hoursRemaining - b.hoursRemaining;
    });

    res.json({
      total: atRiskJobs.length,
      overdue: atRiskJobs.filter(j => j.riskLevel === 'OVERDUE').length,
      critical: atRiskJobs.filter(j => j.riskLevel === 'CRITICAL').length,
      high: atRiskJobs.filter(j => j.riskLevel === 'HIGH').length,
      medium: atRiskJobs.filter(j => j.riskLevel === 'MEDIUM').length,
      // The counts above are of every job in the window. The list is the most urgent ones.
      jobs: atRiskJobs.slice(0, SLA_LIST_MAX),
      listLimited: atRiskJobs.length > SLA_LIST_MAX,
    });
  } catch (error) {
    console.error('Error fetching SLA risk jobs:', error);
    res.status(500).json({ error: 'Failed to fetch SLA risk jobs' });
  }
});

// GET /jobs/:id - Get job details
router.get('/:id', async (req, res) => {
  try {
    const { id } = req.params;
    
    const job = await prisma.job.findUnique({
      where: { id },
      include: {
        order: {
          include: {
            buyer: true,
            lines: true,
            location: { select: { id: true, name: true } },
            createdBy: { select: { homeLocation: { select: { id: true, name: true } } } },
          },
        },
        workCenter: { include: { location: { select: { id: true, name: true } } } },
        assignedTo: {
          select: { id: true, firstName: true, lastName: true, email: true },
        },
        createdBy: {
          select: { id: true, firstName: true, lastName: true, homeLocation: { select: { id: true, name: true } } },
        },
        // Where the job is, for the facility under its number (jobFacility).
        dispatchJob: { select: { locationId: true, location: { select: { id: true, name: true } }, operations: { select: { sequence: true, status: true, assignedWorkCenter: { select: { locationId: true, location: { select: { id: true, name: true } } } } } } } },
        coilWorkOrders: JOB_WORK_ORDERS,
        transfers: OPEN_TRANSFER,
      },
    });
    
    if (!job) {
      return res.status(404).json({ error: 'Job not found' });
    }
    
    const { dispatchJob: _plan, coilWorkOrders: _wos, transfers: _transfers, ...rest } = job;
    res.json({ ...mapJobForFrontend(rest), ...jobFacility(job) });
  } catch (error) {
    console.error('Error fetching job:', error);
    res.status(500).json({ error: 'Failed to fetch job' });
  }
});

// POST /jobs - Create a new job
router.post('/', async (req, res) => {
  try {
    const {
      orderId,
      workCenterId,
      operationType,
      scheduledStart,
      scheduledEnd,
      priority,
      instructions,
      assignedToId,
      status,
    } = req.body || {};
    
    if (status && !JOB_STATUSES.includes(status)) {
      return res.status(400).json({ error: `Invalid status. Must be one of: ${JOB_STATUSES.join(', ')}` });
    }
    if (status && !['ORDERED', 'SCHEDULED', 'ON_HOLD'].includes(status)) {
      return res.status(400).json({ error: 'A new job starts as ORDERED, SCHEDULED or ON_HOLD' });
    }
    for (const [name, value] of [['scheduledStart', scheduledStart], ['scheduledEnd', scheduledEnd]]) {
      if (value && Number.isNaN(new Date(value).getTime())) return res.status(400).json({ error: `${name} is not a valid date` });
    }

    // A job has to say what it is: the order it is for, where it runs, or what to do (B-008).
    if (!orderId && !req.body.orderLineId && !workCenterId && !(typeof instructions === 'string' && instructions.trim())) {
      return res.status(400).json({ error: 'A job needs an order, a work center or instructions' });
    }

    // Build data object with only defined fields
    const data = {
      priority: typeof priority === 'string' ? (PRIORITY_STRING_TO_INT[priority] || 3) : (priority || 3),
      status: status || 'SCHEDULED',
    };
    
    // Add optional fields only if provided
    if (orderId) data.orderId = orderId;
    // The order line this job makes. It ties the job to what ships.
    const orderLineId = req.body.orderLineId;
    if (orderLineId) {
      const line = typeof orderLineId === 'string' ? await prisma.orderLine.findUnique({ where: { id: orderLineId }, select: { orderId: true } }).catch(() => null) : null;
      if (!line || (orderId && line.orderId !== orderId)) return res.status(400).json({ error: 'orderLineId is not a line on this order' });
      data.orderLineId = orderLineId;
      data.orderId = line.orderId;
    }
    // Work is not opened for an order that is cancelled or finished, on a cancelled line, or at a work center that is offline.
    let order = null;
    if (data.orderId) {
      order = typeof data.orderId === 'string' ? await prisma.order.findUnique({ where: { id: data.orderId }, select: { status: true, orderNumber: true, locationId: true } }).catch(() => null) : null;
      if (!order) return res.status(400).json({ error: 'That order is not on file' });
      if (['CANCELLED', 'COMPLETE'].includes(order.status)) return res.status(409).json({ error: `Order ${order.orderNumber} is ${order.status.toLowerCase()}, so no new work can be opened for it` });
    }
    if (data.orderLineId) {
      const line = await prisma.orderLine.findUnique({ where: { id: data.orderLineId }, select: { lineStatus: true } });
      if (line?.lineStatus === 'CANCELLED') return res.status(409).json({ error: 'That order line is cancelled' });
    }
    if (workCenterId) {
      const place = typeof workCenterId === 'string' ? await prisma.workCenter.findUnique({ where: { id: workCenterId }, select: { isActive: true, name: true, locationId: true } }).catch(() => null) : null;
      if (!place) return res.status(400).json({ error: 'That work center is not on file' });
      if (!place.isActive) return res.status(409).json({ error: `${place.name} is offline, so work cannot be put on it` });
      // The job follows its work center: an order sold at one branch may be worked at another (the plan and its
      // steps are saved at the work center's branch). A branch login cannot reach another branch's work center at
      // all, because the look-up above is held to its own branches.
    }
    if (workCenterId) data.workCenterId = workCenterId;
    if (operationType) data.operationType = operationType;
    if (instructions) data.instructions = instructions;
    if (assignedToId) data.assignedToId = assignedToId;
    data.createdById = req.user.id; // the signed-in person, never an id sent in the request
    if (scheduledStart) data.scheduledStart = new Date(scheduledStart);
    if (scheduledEnd) data.scheduledEnd = new Date(scheduledEnd);
    
    // The job number follows the order and its line (JOB-00078-1); a job with no order is numbered JS-00012.
    const lineNumber = data.orderLineId ? (await prisma.orderLine.findUnique({ where: { id: data.orderLineId }, select: { lineNumber: true } }))?.lineNumber : null;
    const job = await createJobNumbered({
      client: prisma,
      order: order ? { id: data.orderId, orderNumber: order.orderNumber } : null,
      lineNumber,
      create: (jobNumber) => prisma.job.create({ data: { ...data, jobNumber } }),
    });

    // Fetch with includes only if relations exist
    const jobWithRelations = await prisma.job.findUnique({
      where: { id: job.id },
      include: {
        order: orderId ? {
          select: { id: true, orderNumber: true },
        } : false,
        workCenter: workCenterId ? {
          select: { id: true, code: true, name: true },
        } : false,
        assignedTo: assignedToId ? {
          select: { id: true, firstName: true, lastName: true },
        } : false,
      },
    });
    
    res.status(201).json(mapJobForFrontend(jobWithRelations || job));
  } catch (error) {
    if (error?.code === 'P2003' || error?.name === 'PrismaClientValidationError') {
      return res.status(400).json({ error: 'Job has a field that is not valid (check the order, work center and assignee)' });
    }
    console.error('Error creating job:', error);
    res.status(500).json({ error: 'Failed to create job' });
  }
});

// GET /jobs/:id/plan - Retrieve existing dispatch plan for a job
// GET /api/jobs/:id/material: the coil work orders raised for this job, with what they used, made and scrapped (L-024).
router.get('/:id/material', async (req, res) => {
  try {
    const job = await prisma.job.findUnique({ where: { id: req.params.id }, select: { id: true, workOrderId: true } }).catch(() => null);
    if (!job) return res.status(404).json({ error: 'Job not found' });
    res.json(publicMaterial(await jobMaterial(prisma, job)));
  } catch (error) {
    console.error('Error reading job material:', error);
    res.status(500).json({ error: 'The material for this job could not be loaded' });
  }
});

// GET /api/jobs/:id/cost: material at actual cost plus labor at the rate on file (L-026). Cost goes only to the roles that manage it.
router.get('/:id/cost', async (req, res) => {
  try {
    if (!can(req, 'inventory:viewCost')) return res.status(403).json({ error: 'Job cost is shown to managers, the inventory manager and buyers.' });
    const job = await prisma.job.findUnique({ where: { id: req.params.id }, select: { id: true, workOrderId: true } }).catch(() => null);
    if (!job) return res.status(404).json({ error: 'Job not found' });
    const material = await jobMaterial(prisma, job);
    res.json({ jobId: job.id, ...(await jobCost(prisma, job, material)), material: publicMaterial(material).totals });
  } catch (error) {
    console.error('Error reading job cost:', error);
    res.status(500).json({ error: 'The cost of this job could not be worked out' });
  }
});

// What a job's material is, from what is already on file, so the Plan Job box starts filled in.
async function materialOnFile(db, job) {
  const line = job.orderLineId ? await db.orderLine.findUnique({
    where: { id: job.orderLineId },
    select: { lineNumber: true, description: true, thicknessIn: true, widthIn: true, lengthIn: true, gradeOverride: true, qtyOrdered: true, unit: true,
      tolerancePreset: true, grade: { select: { code: true } }, product: { select: { name: true, form: true } } },
  }) : null;
  // The stock a work order cuts for this job: the newest one that is not cancelled.
  const wo = await db.workOrder.findFirst({
    where: { jobId: job.id, status: { not: 'CANCELLED' } },
    orderBy: { createdAt: 'desc' },
    select: { woNumber: true, sourceCoil: { select: { coilNumber: true, form: true, thicknessIn: true, widthIn: true, lengthIn: true, grade: { select: { code: true } }, product: { select: { name: true } } } } },
  });
  return { line, item: wo?.sourceCoil || null, woNumber: wo?.woNumber || null };
}

// GET /api/jobs/:id/plan/defaults: the material facts a new plan starts from, and where each came from.
router.get('/:id/plan/defaults', async (req, res) => {
  try {
    const job = await prisma.job.findUnique({ where: { id: req.params.id }, select: { id: true, orderLineId: true, thicknessIn: true, widthIn: true, lengthIn: true, gradeOverride: true, instructions: true } });
    if (!job) return res.status(404).json({ error: 'Job not found' });
    const { line, item, woNumber } = await materialOnFile(prisma, job);
    res.json({ ...planDefaults({ job, line, item }), workOrder: woNumber });
  } catch (error) {
    console.error('Error reading plan defaults:', error);
    res.status(500).json({ error: 'Failed to read the job\'s material' });
  }
});

// POST /api/jobs/:id/plan/estimate: the time each step of a plan being made would take, and the job's total, for the
// Plan Job box. Changes nothing (it is a POST because it carries the steps). The material is the one typed in the box,
// else the job's own. Each step: the standard from its recipe or the shop's typical minutes, and the planner's own
// minutes when typed. The same arithmetic the master schedule plans with (lib/stepEstimate.js).
router.post('/:id/plan/estimate', async (req, res) => {
  try {
    const { operations, grade, thickness, division, widthIn, lengthIn } = req.body || {};
    if (!Array.isArray(operations) || operations.length > 50) return res.status(400).json({ error: 'Send the plan\'s steps, at most 50' });
    const job = await prisma.job.findUnique({ where: { id: req.params.id }, select: { id: true, orderLineId: true, thicknessIn: true, widthIn: true, lengthIn: true, gradeOverride: true, instructions: true } });
    if (!job) return res.status(404).json({ error: 'Job not found' });
    const details = [];
    for (const [i, op] of operations.entries()) {
      const read = readStepDetails(op?.details);
      if (read.error) return res.status(400).json({ error: `Step ${i + 1}: ${read.error}` });
      details.push(read.details || {});
    }
    const { line, item } = await materialOnFile(prisma, job);
    const onFile = planDefaults({ job, line, item });
    // The size typed in the box, else the job's own: a step with no length or width of its own is timed on it.
    const size = (typed, known) => (Number(typed) > 0 ? Number(typed) : Number(known) > 0 ? Number(known) : null);
    const material = {
      grade: grade || onFile.grade || null, thickness: Number(thickness) > 0 ? Number(thickness) : Number(onFile.thicknessIn) || 0, division: division || 'METALS',
      lengthIn: size(lengthIn, onFile.lengthIn), widthIn: size(widthIn, onFile.widthIn),
    };
    const timed = estimatePlan(operations.map((op, i) => ({ workCenterType: op?.workCenterType, details: details[i], estimatedMinutes: op?.estimatedMinutes })), material, await loadEstimateInputs(prisma));
    if (timed.error) return res.status(400).json({ error: timed.error });
    res.json({ data: { ...timed, material } });
  } catch (error) {
    console.error('Error estimating a plan:', error);
    res.status(500).json({ error: 'Failed to estimate the plan' });
  }
});

// POST /api/jobs/:id/plan/from-template: plans a job still in New Orders from the standard process sales picked on its
// line, so it lands in Planned Jobs for review (owner, 2026-12-10: "jobs with plan selected by sales should land in
// planned jobs to review then push the button to go to production"). For a job made before that rule, or one whose
// template could not make a plan then. Refused when the job is not in New Orders or its line has no standard process.
router.post('/:id/plan/from-template', async (req, res) => {
  try {
    const job = await prisma.job.findUnique({ where: { id: req.params.id } });
    if (!job) return res.status(404).json({ error: 'Job not found' });
    if (job.status !== 'ORDERED') return res.status(409).json({ error: `Job ${job.jobNumber} is not in New Orders, so it is planned already` });
    const line = job.orderLineId ? await acrossBranches(() => prisma.orderLine.findUnique({ where: { id: job.orderLineId }, include: { processTemplate: true, grade: { select: { code: true } }, product: { select: { name: true, form: true } } } })) : null;
    if (!line?.processTemplateId) return res.status(409).json({ error: `No standard process was picked on the order line of ${job.jobNumber}. Plan it in Plan Job.` });
    const order = await acrossBranches(() => prisma.order.findUnique({ where: { id: job.orderId }, include: { buyer: true } }));
    const plan = await prisma.$transaction((tx) => planFromTemplate(tx, { job, order, line, template: line.processTemplate, userId: req.user?.id }), { timeout: 20000 });
    if (!plan.planned) return res.status(409).json({ error: plan.why });
    res.json({ data: { jobNumber: job.jobNumber, status: 'SCHEDULED', steps: plan.steps.length, review: plan.review } });
  } catch (error) {
    if (sendRefusal(res, error)) return;
    console.error('Error planning a job from its standard process:', error);
    res.status(500).json({ error: 'Failed to plan the job from its standard process' });
  }
});

router.get('/:id/plan', async (req, res) => {
  try {
    const { id } = req.params;
    // A job that is not on file, or belongs to a branch this person does not work at, has no plan to show.
    if (!(await prisma.job.findUnique({ where: { id }, select: { id: true } }))) return res.status(404).json({ error: 'Job not found' });
    const dispatchJob = await prisma.dispatchJob.findUnique({
      where: { jobId: id },
      include: {
        operations: { orderBy: { sequence: 'asc' } },
      },
    });

    if (!dispatchJob || dispatchJob.operations.length === 0) {
      return res.json({ exists: false, dispatchJob: null, operations: [] });
    }

    // Map to the shape the frontend expects
    const sizes = await prisma.job.findUnique({ where: { id }, select: { widthIn: true, lengthIn: true } });
    const mappedJob = {
      ...dispatchJob,
      thickness: Number(dispatchJob.thickness),
      widthIn: sizes?.widthIn == null ? null : Number(sizes.widthIn),
      lengthIn: sizes?.lengthIn == null ? null : Number(sizes.lengthIn),
    };
    const mappedOps = dispatchJob.operations.map((op) => ({
      id: op.id,
      jobId: op.dispatchJobId,
      sequence: op.sequence,
      name: op.name,
      requiredWorkCenterType: op.requiredWorkCenterType,
      requiredDivision: op.requiredDivision,
      requiredSkillLevel: op.requiredSkillLevel,
      specialization: op.specialization,
      thickness: Number(op.thickness),
      materialCode: op.materialCode,
      status: op.status,
      assignedWorkCenterId: op.assignedWorkCenterId,
      assignedOperatorId: op.assignedOperatorId,
      scheduledStart: op.scheduledStart,
      scheduledEnd: op.scheduledEnd,
      details: op.details || null,
      detail: stepDetailText(op.details) || null,
      locationId: stepLocationId(op, dispatchJob),
      estimatedMinutes: op.estimatedMinutes ?? null,
      estimateSource: op.estimateSource || null,
    }));
    // Where the job is, the locations its plan visits, and its transfer that is under way (lib/jobRouting.js).
    const transfer = await openJobTransfer(prisma, id);
    const route = routeOf(dispatchJob.operations, dispatchJob);
    const names = await locationNames(prisma, [...route, dispatchJob.locationId, dispatchJob.shipFromLocationId, transfer?.toLocationId]);

    res.json({
      exists: true,
      dispatchJob: mappedJob,
      operations: mappedOps.map((op) => ({ ...op, locationName: names[op.locationId] || null })),
      atLocation: { id: dispatchJob.locationId, name: names[dispatchJob.locationId] || null },
      route: route.map((lid) => ({ id: lid, name: names[lid] || null })),
      shipFrom: dispatchJob.shipFromLocationId ? { id: dispatchJob.shipFromLocationId, name: names[dispatchJob.shipFromLocationId] || null } : null,
      transfer: transfer && { id: transfer.id, transferNumber: transfer.transferNumber, status: transfer.status, toLocationId: transfer.toLocationId, toName: names[transfer.toLocationId] || null },
    });
  } catch (error) {
    console.error('Error fetching job plan:', error);
    res.status(500).json({ error: 'Failed to fetch job plan', details: error.message });
  }
});

/** A job's plan with what the change screen needs: each step's machine, whether work is recorded, and the machines to choose from. */
async function planForChange(db, jobId) {
  const plan = await db.dispatchJob.findUnique({
    where: { jobId },
    include: { operations: { orderBy: { sequence: 'asc' }, include: { assignedWorkCenter: { select: { id: true, name: true, code: true } }, _count: { select: { timeLogs: true } } } } },
  });
  if (!plan) return null;
  const steps = plan.operations.map((op) => ({
    id: op.id, sequence: op.sequence, name: op.name, status: op.status, requiredWorkCenterType: op.requiredWorkCenterType,
    assignedWorkCenterId: op.assignedWorkCenterId, machineName: op.assignedWorkCenter?.name || null, timeLogCount: op._count.timeLogs,
    details: op.details || null, detail: stepDetailText(op.details) || null,
    estimatedMinutes: op.estimatedMinutes ?? null, estimateSource: op.estimateSource || null,
  }));
  return { plan, steps };
}

// GET /api/jobs/:id/plan/change: the plan as it stands, with the machines and kinds of work it may be changed to.
router.get('/:id/plan/change', async (req, res) => {
  try {
    const job = await prisma.job.findUnique({ where: { id: req.params.id }, select: { id: true, jobNumber: true, status: true } }).catch(() => null);
    if (!job) return res.status(404).json({ error: 'Job not found' });
    const found = await planForChange(prisma, job.id);
    if (!found) return res.json({ exists: false, jobNumber: job.jobNumber, status: job.status, steps: [], machines: [], kinds: [], mayChange: false, whyNot: 'This job has no plan yet. Plan it from the order board first.' });
    const [machines, kinds, load] = await Promise.all([
      prisma.workCenter.findMany({ where: { locationId: found.plan.locationId }, select: { id: true, name: true, code: true, type: true, isActive: true }, orderBy: { name: 'asc' } }),
      prisma.workCenterType.findMany({ where: { isActive: true }, select: { id: true, label: true }, orderBy: { label: 'asc' } }),
      // How much is waiting at each machine: steps not finished, of jobs still in production.
      prisma.dispatchOperation.groupBy({ by: ['assignedWorkCenterId'], where: { assignedWorkCenterId: { not: null }, status: { not: 'COMPLETE' }, dispatchJob: { locationId: found.plan.locationId, job: { status: { in: PLAN_OPEN_JOB_STATUSES } } } }, _count: { _all: true } }),
    ]);
    const waiting = Object.fromEntries(load.map((l) => [l.assignedWorkCenterId, l._count._all]));
    const open = PLAN_OPEN_JOB_STATUSES.includes(job.status);
    const allowed = mayChangePlan(req.user?.role);
    res.json({
      exists: true, jobNumber: job.jobNumber, status: job.status, locationId: found.plan.locationId,
      steps: found.steps.map((s) => ({ ...s, finished: s.status === 'COMPLETE', worked: hasWork(s) })),
      machines: machines.map((m) => ({ ...m, stepsWaiting: waiting[m.id] || 0 })),
      kinds,
      mayChange: open && allowed,
      whyNot: !open ? 'This job is through production, so its plan is closed.' : !allowed ? 'A work center lead, production manager, scheduler, location manager or administrator can change a plan in production.' : null,
    });
  } catch (error) {
    console.error('Error reading the plan to change:', error);
    res.status(500).json({ error: 'The plan could not be loaded' });
  }
});

// PUT /api/jobs/:id/plan/change: change the plan of a job in production. Body: { reason, steps: [{ id?, name?, workCenterType, workCenterId? }] }
// with the steps still to do, in order. The rules are in lib/planChange.js.
router.put('/:id/plan/change', async (req, res) => {
  try {
    if (!mayChangePlan(req.user?.role)) return res.status(403).json({ error: 'A work center lead, production manager, scheduler, location manager or administrator can change a plan in production.' });
    const { reason, steps: wanted } = req.body || {};
    const out = await prisma.$transaction(async (tx) => {
      // The job is locked for the change, so two people changing one plan take turns, and the second works from what the first left.
      const locked = await tx.$queryRaw`SELECT id, "jobNumber", status::text AS status FROM "Job" WHERE id = ${req.params.id} FOR UPDATE`.catch(() => []);
      const job = locked[0];
      if (!job) return { status: 404, error: 'Job not found' };
      if (!(await tx.job.findUnique({ where: { id: job.id }, select: { id: true } }))) return { status: 404, error: 'Job not found' }; // not at a branch this person works at
      if (!PLAN_OPEN_JOB_STATUSES.includes(job.status)) return { status: 409, error: 'This job is through production, so its plan is closed.' };
      const found = await planForChange(tx, job.id);
      if (!found) return { status: 409, error: 'This job has no plan yet. Plan it from the order board first.' };
      const [machines, kinds] = await Promise.all([
        tx.workCenter.findMany({ where: { locationId: found.plan.locationId }, select: { id: true, name: true, type: true, isActive: true } }),
        tx.workCenterType.findMany({ select: { id: true, label: true, isActive: true } }),
      ]);
      const change = planChange({ steps: found.steps, wanted, reason, machines, kinds });
      if (change.error) return { status: /Nothing was changed/.test(change.error) ? 409 : 400, error: change.error };

      if (change.remove.length) await tx.dispatchOperation.deleteMany({ where: { id: { in: change.remove }, dispatchJobId: found.plan.id } });
      // The step numbers are unique within a plan, so the steps being kept step aside first and are then numbered in the new order.
      for (const k of change.keep) await tx.dispatchOperation.update({ where: { id: k.id }, data: { sequence: 100000 + k.order } });
      const now = new Date();
      for (const k of change.keep) {
        // A step not yet started that a person puts on a machine is scheduled there, so it shows in that machine's
        // queue; taken off its machine, it waits to be dispatched again. The operator named for the old machine is dropped.
        const before = found.plan.operations.find((o) => o.id === k.id);
        const waiting = before && ['PENDING', 'SCHEDULED'].includes(before.status);
        const movedWaiting = waiting && (k.workCenterId || null) !== (before.assignedWorkCenterId || null);
        await tx.dispatchOperation.update({ where: { id: k.id }, data: {
          sequence: change.firstSequence + k.order, name: k.name, requiredWorkCenterType: k.kind, assignedWorkCenterId: k.workCenterId,
          ...(waiting ? { status: k.workCenterId ? 'SCHEDULED' : 'PENDING' } : {}), ...(movedWaiting ? { assignedOperatorId: null, scheduledStart: null } : {}),
          // A step that becomes another kind of work is timed again from that kind's recipe: minutes a planner typed
          // were for the old kind of work.
          ...(before && k.kind !== before.requiredWorkCenterType ? { estimatedMinutes: null, estimateSource: null } : {}),
        } });
        if (k.movedWhileWorked) {
          // Time already recorded stays with the machine it was worked on. A clock still running is closed there and
          // carried on at the new machine for the same operator, so no time is lost and none is counted twice.
          const running = await tx.dispatchTimeLog.findMany({ where: { dispatchOperationId: k.id, endAt: null } });
          for (const log of running) {
            await tx.dispatchTimeLog.update({ where: { id: log.id }, data: { endAt: now, status: 'COMPLETE' } });
            await tx.dispatchTimeLog.create({ data: { dispatchOperationId: k.id, jobId: log.jobId, operatorId: log.operatorId, workCenterId: k.workCenterId, status: log.status, startAt: now } });
          }
        }
      }
      const model = found.plan.operations[0];
      for (const c of change.create) {
        await tx.dispatchOperation.create({ data: {
          dispatchJobId: found.plan.id, sequence: change.firstSequence + c.order, name: c.name, requiredWorkCenterType: c.kind, assignedWorkCenterId: c.workCenterId,
          requiredDivision: model?.requiredDivision || found.plan.division || 'METALS', requiredSkillLevel: 'STANDARD', thickness: found.plan.thickness, materialCode: found.plan.materialCode, status: c.workCenterId ? 'SCHEDULED' : 'PENDING',
        } });
      }
      await tx.auditLog.create({ data: {
        category: 'WORKFLOW', eventType: PLAN_CHANGED, severity: 'INFO', action: 'UPDATE', userId: req.user?.id || null, resourceType: 'Job', resourceId: job.id,
        details: { jobNumber: job.jobNumber, reason: change.reason, changes: change.lines },
      } });
      return { status: 200, body: { success: true, changes: change.lines, ...(await planForChange(tx, job.id).then((p) => ({ steps: p.steps }))) } };
    });
    if (out.error) return res.status(out.status).json({ error: out.error });
    res.json(out.body);
  } catch (error) {
    if (sendRefusal(res, error)) return;
    console.error('Error changing the plan:', error);
    res.status(500).json({ error: 'The plan could not be changed' });
  }
});

// POST /jobs/:id/plan - Plan a job and create dispatch operations
// Persists dispatch job + operations to Supabase via Prisma
router.post('/:id/plan', async (req, res) => {
  try {
    const { id } = req.params;
    const {
      operations,  // Array of { workCenterType, name, skillLevel }
      division,
      dueDate,
      materialCode,
      commodity,
      thickness,
      form,
      grade,
      locationId,
      widthIn,
      lengthIn,
      shipFromLocationId,
    } = req.body;

    // Validate operations array
    if (!operations || !Array.isArray(operations) || operations.length === 0) {
      return res.status(400).json({
        error: 'operations array is required with at least one routing step',
      });
    }

    // Validate each operation's work center type exists (from Supabase)
    for (const op of operations) {
      if (!op.workCenterType) {
        return res.status(400).json({ error: 'Each operation must have a workCenterType' });
      }
      const typeExists = await prisma.workCenterType.findUnique({ where: { id: op.workCenterType } });
      if (!typeExists || !typeExists.isActive) {
        const allActive = await prisma.workCenterType.findMany({ where: { isActive: true }, select: { id: true } });
        return res.status(400).json({
          error: `Unknown or inactive work center type: ${op.workCenterType}`,
          availableTypes: allActive.map((t) => t.id),
        });
      }
    }

    // What to do at each step (pieces, cut length, width, tolerance, instructions). None of it is required.
    const stepDetails = [];
    for (const [i, op] of operations.entries()) {
      const read = readStepDetails(op.details);
      if (read.error) return res.status(400).json({ error: `Step ${i + 1}: ${read.error}` });
      stepDetails.push(read.details);
    }
    for (const [name, value] of [['widthIn', widthIn], ['lengthIn', lengthIn]]) {
      if (value != null && value !== '' && !(Number(value) > 0 && Number(value) <= 100000)) return res.status(400).json({ error: `${name} must be more than zero` });
    }

    // Find the Prisma job
    const job = await prisma.job.findUnique({
      where: { id },
      include: {
        order: {
          select: { id: true, orderNumber: true, buyerId: true, buyer: { select: { name: true } } },
        },
      },
    });

    if (!job) {
      return res.status(404).json({ error: 'Job not found' });
    }

    // A job that was started or held before it had steps (it could be, until 2026-12-03) is planned where it is,
    // so the shop floor can show it; once it has steps, its plan changes through Change plan.
    const unplannedStarted = ['IN_PROCESS', 'ON_HOLD'].includes(job.status)
      && !(await prisma.dispatchOperation.count({ where: { dispatchJob: { jobId: id } } }));
    if (job.status !== 'ORDERED' && job.status !== 'SCHEDULED' && !unplannedStarted) {
      return res.status(400).json({
        error: `Job must be in ORDERED or SCHEDULED status to plan. Current status: ${job.status}`,
      });
    }

    // 1. Update Prisma job status to SCHEDULED
    const updateData = {
      status: 'SCHEDULED',
    };
    if (dueDate) {
      updateData.scheduledEnd = new Date(dueDate);
    }
    // The size typed on the plan is the job's size from now on, so the card and the traveler show it.
    if (Number(thickness) > 0) updateData.thicknessIn = Number(thickness);
    if (Number(widthIn) > 0) updateData.widthIn = Number(widthIn);
    if (Number(lengthIn) > 0) updateData.lengthIn = Number(lengthIn);

    // A dispatch job belongs to the branch the work is done at: the job's work center, else the order's
    // branch, else the planner's home branch. (It used to default to the text 'FWA', which is not a branch.)
    const planned = await prisma.job.findUnique({ where: { id }, select: { workCenter: { select: { locationId: true } }, order: { select: { locationId: true } } } });
    // What the material is comes from the request, else the job's own specification, else its order line.
    // Nothing is assumed: a grade that is not known is left empty (it used to be written as A36), and a
    // thickness that is not known is saved as 0, which the schedule reads as "not stated" (it used to be 0.5).
    // The stock item a work order cuts for the job is the last place looked.
    const { line, item } = await materialOnFile(prisma, job);
    const onFile = planDefaults({ job, line, item });
    const known = {
      grade: grade || onFile.grade || null,
      thickness: Number(thickness) > 0 ? Number(thickness) : Number(onFile.thicknessIn) > 0 ? Number(onFile.thicknessIn) : 0,
      form: form || onFile.form || 'PLATE',
      material: materialCode || onFile.material || job.instructions || 'N/A',
    };
    if (thickness != null && thickness !== '' && !(Number(thickness) > 0)) return res.status(400).json({ error: 'thickness must be more than zero' });
    if (planned?.workCenter?.locationId && locationId && locationId !== planned.workCenter.locationId) {
      return res.status(400).json({ error: "This job is assigned to a work center at another location. Plan it at that location, or change the job's work center first." });
    }
    // A plan is replaced only while none of its steps has been worked: recorded time is never deleted.
    const worked = await prisma.dispatchOperation.count({ where: { dispatchJob: { jobId: id }, OR: [{ status: { in: ['IN_PROCESS', 'COMPLETE'] } }, { timeLogs: { some: {} } }] } });
    if (worked) return res.status(409).json({ error: 'Work has been recorded against this plan, so it cannot be replaced. Finish the open steps instead.' });
    // Each step is saved with its time estimate: the planner's own minutes when typed (kept as they are), else the
    // standard from its recipe or the shop's typical minutes, the same figures the Plan Job box showed.
    const timed = estimatePlan(operations.map((op, i) => ({ workCenterType: op.workCenterType, details: stepDetails[i] || {}, estimatedMinutes: op.estimatedMinutes })),
      {
        grade: known.grade, thickness: known.thickness, division: division || 'METALS',
        lengthIn: Number(lengthIn) > 0 ? Number(lengthIn) : Number(onFile.lengthIn) > 0 ? Number(onFile.lengthIn) : null,
        widthIn: Number(widthIn) > 0 ? Number(widthIn) : Number(onFile.widthIn) > 0 ? Number(onFile.widthIn) : null,
      }, await loadEstimateInputs(prisma));
    if (timed.error) return res.status(400).json({ error: timed.error });
    const homeId = locationId || planned?.workCenter?.locationId || planned?.order?.locationId || req.user?.homeLocationId;
    if (!homeId) return res.status(400).json({ error: 'Choose the location this job will be worked at' });
    // Each step may be done at a location of its own (lib/jobRouting.js); the job starts at its first step's location
    // and is transferred to the next one when the work there is done.
    const activeLocations = await acrossBranches(() => prisma.location.findMany({ where: { isActive: true }, select: { id: true } }));
    const routed = readStepLocations(operations, String(homeId), activeLocations);
    if (routed.error) return res.status(400).json({ error: routed.error });
    if (shipFromLocationId && !activeLocations.some((l) => l.id === String(shipFromLocationId))) return res.status(400).json({ error: 'The ship-from location is not on file or not in use' });
    const branchId = routed.firstLocationId;
    // A machine the planner picked for a step is kept: the step goes into that machine's queue. Until 2026-12-05
    // the pick was thrown away and every step waited for Run Dispatch, so a started job never reached the floor.
    const chosenIds = [...new Set(operations.map((op) => (op.workCenterId ? String(op.workCenterId) : null)).filter(Boolean))];
    if (chosenIds.length) {
      const machines = await acrossBranches(() => prisma.workCenter.findMany({ where: { id: { in: chosenIds }, locationId: { in: [...new Set(routed.stepLocations)] } }, select: { id: true, name: true, type: true, isActive: true, locationId: true } }));
      const byId = new Map(machines.map((m) => [m.id, m]));
      const locked = await lockedOut(prisma, machines.map((m) => m.id));
      for (const [i, op] of operations.entries()) {
        if (!op.workCenterId) continue;
        const m = byId.get(String(op.workCenterId));
        // A machine must be at the step's own location.
        const why = chosenMachineError({ machine: m && m.locationId === routed.stepLocations[i] ? m : null, kind: op.workCenterType, at: `Step ${i + 1}`, lockedReason: locked[String(op.workCenterId)] });
        if (why) return res.status(400).json({ error: why });
      }
    }

    // One step (B-010): the job, the old plan and the new plan change together or not at all.
    const { updatedJob, newDispatchJob, placed } = await prisma.$transaction(async (tx) => {
    // The job is locked and must still be waiting to start: a plan cannot land on a job that started or was cancelled a moment ago.
    // The plan is written below in this same step, so the planned-steps gate is not asked here.
    const stays = unplannedStarted ? job.status : 'SCHEDULED';
    await changeJobStatusTx(tx, id, stays, { from: unplannedStarted ? [job.status] : ['ORDERED', 'SCHEDULED'], fromError: (j) => `Job must be in ORDERED or SCHEDULED status to plan. Current status: ${j.status}`, note: 'Planned', via: 'plan', userId: req.user?.id, skipGates: true });
    const updatedJob = await tx.job.update({
      where: { id },
      data: { ...updateData, status: stays },
      include: {
        order: {
          select: { id: true, orderNumber: true, buyerId: true, buyer: { select: { name: true } } },
        },
        workCenter: {
          select: { id: true, code: true, name: true, locationId: true },
        },
        assignedTo: {
          select: { id: true, firstName: true, lastName: true },
        },
      },
    });


    // 2. Upsert dispatch job in database (delete old one if re-planning)
    await tx.dispatchJob.deleteMany({ where: { jobId: id } });

    const newDispatchJob = await tx.dispatchJob.create({
      data: {
        jobId: id,
        jobNumber: job.jobNumber,
        orderId: job.orderId || null,
        materialCode: known.material,
        commodity: commodity || 'METALS',
        form: known.form,
        grade: known.grade,
        thickness: known.thickness,
        division: division || 'METALS',
        locationId: branchId,
        shipFromLocationId: shipFromLocationId ? String(shipFromLocationId) : null,
        dueDate: dueDate ? new Date(dueDate) : new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
        priority: dispatchPriorityFor(job.priority),
        customerName: job.order?.buyer?.name || (job.instructions ? job.instructions.split(' - ')[0] : 'Customer'),
        operations: {
          create: operations.map((op, idx) => ({
            sequence: idx + 1,
            name: op.name || `Step ${idx + 1}: ${op.workCenterType}`,
            requiredWorkCenterType: op.workCenterType,
            requiredDivision: division || 'METALS',
            requiredSkillLevel: op.skillLevel || 'STANDARD',
            specialization: op.specialization || null,
            thickness: known.thickness,
            materialCode: known.material,
            details: stepDetails[idx] || undefined,
            estimatedMinutes: timed.steps[idx].minutes,
            estimateSource: timed.steps[idx].source,
            locationId: routed.stepLocations[idx],
            ...newStepPlacement(op.workCenterId ? String(op.workCenterId) : null),
          })),
        },
      },
      include: {
        operations: { orderBy: { sequence: 'asc' } },
      },
    });
    // A job already in process that is planned now goes on the floor at once, as a job that is started does.
    const placed = stays === 'IN_PROCESS' ? await placeStartedJob(tx, id) : null;
    if (placed) newDispatchJob.operations = await tx.dispatchOperation.findMany({ where: { dispatchJobId: newDispatchJob.id }, orderBy: { sequence: 'asc' } });
    return { updatedJob, newDispatchJob, placed };
    });

    console.log(`Job ${job.jobNumber} planned: ${newDispatchJob.operations.length} operations persisted to database`);

    res.json({
      success: true,
      job: mapJobForFrontend(updatedJob),
      dispatchJob: { ...newDispatchJob, thickness: Number(newDispatchJob.thickness) },
      operations: newDispatchJob.operations.map((op) => ({
        id: op.id,
        jobId: op.dispatchJobId,
        sequence: op.sequence,
        name: op.name,
        requiredWorkCenterType: op.requiredWorkCenterType,
        requiredDivision: op.requiredDivision,
        requiredSkillLevel: op.requiredSkillLevel,
        specialization: op.specialization,
        thickness: Number(op.thickness),
        materialCode: op.materialCode,
        status: op.status,
        assignedWorkCenterId: op.assignedWorkCenterId,
        assignedOperatorId: op.assignedOperatorId,
        scheduledStart: op.scheduledStart,
        scheduledEnd: op.scheduledEnd,
        locationId: op.locationId,
        estimatedMinutes: op.estimatedMinutes,
        estimateSource: op.estimateSource,
      })),
      estimatedMinutes: timed.totalMinutes,
      ...placementOf(placed),
    });
  } catch (error) {
    if (sendRefusal(res, error)) return;
    console.error('Error planning job:', error);
    res.status(500).json({ error: 'Failed to plan job', details: error.message });
  }
});

// POST /jobs/:id/status - Update job status
router.post('/:id/status', async (req, res) => {
  try {
    const { id } = req.params;
    const { status, scrapWeight, note } = req.body || {};
    if (!status) return res.status(400).json({ error: 'Status is required' });

    const job = await prisma.job.findUnique({ where: { id } });
    if (!job) return res.status(404).json({ error: 'Job not found' });
    const why = handMoveError(job.status, status) || await shippedByHandError(job, status);
    if (why) return res.status(JOB_STATUSES.includes(status) ? 409 : 400).json({ error: why });

    const updateData = {};
    if (scrapWeight != null) {
      if (typeof scrapWeight !== 'number' || !Number.isFinite(scrapWeight) || scrapWeight < 0) {
        return res.status(400).json({ error: 'scrapWeight must be zero or more' });
      }
      updateData.scrapWeightLb = Number(job.scrapWeightLb || 0) + scrapWeight;
    }
    // The note says why the job moved. It belongs to the move, so it goes in the
    // job's history; the job's own notes are left as they were.
    // The move applies only if the job is still in the status it was checked in, and it is saved
    // together with its history line. Two people moving the same job cannot both succeed (C-005).
    // Quality and planned-step gates are checked on the locked job (lib/jobGates.js).
    delete updateData.status;
    let placed = null;
    const updatedJob = await prisma.$transaction(async (tx) => {
      ({ placed } = await changeJobStatusTx(tx, id, status, { from: [job.status], fromError: () => STALE, data: updateData, note, userId: req.user?.id }));
      return tx.job.findUnique({
        where: { id },
        include: {
          order: { select: { id: true, orderNumber: true, buyerId: true } },
          workCenter: { select: { id: true, code: true, name: true, locationId: true } },
          assignedTo: { select: { id: true, firstName: true, lastName: true } },
        },
      });
    });
    if (!updatedJob) return res.status(409).json({ error: 'This job was changed by someone else a moment ago. Reload it and try again.' });
    // The tag the new status needs is queued here too, as on the boards (PATCH): the assistant and the job screens move
    // jobs through this route, and their moves queued no tag (AI audit, 2026-12-07). One waiting tag per kind per job.
    if (updatedJob.status !== job.status) onJobStatusChange(updatedJob, updatedJob.status, job.status).catch((e) => console.error('[PrintAutomation] status hook error:', e.message));
    res.json({ ...mapJobForFrontend(updatedJob), ...placementOf(placed) });
  } catch (error) {
    if (error?.refused) return res.status(error.status === 400 ? 409 : error.status).json({ error: error.message });
    console.error('Error updating job status:', error);
    res.status(500).json({ error: 'Failed to update job status' });
  }
});

// PATCH /jobs/:id - Update job details
router.patch('/:id', editJob);

// PATCH /jobs/:id/status - Update job status (used by PackagingQueue, Material Tracking)
router.patch('/:id/status', async (req, res) => {
  try {
    const { id } = req.params;
    const { status } = req.body || {};
    if (!status) return res.status(400).json({ error: 'Status is required' });

    const prevJob = await prisma.job.findUnique({ where: { id } });
    if (!prevJob) return res.status(404).json({ error: 'Job not found' });
    const why = handMoveError(prevJob.status, status) || await shippedByHandError(prevJob, status);
    if (why) return res.status(JOB_STATUSES.includes(status) ? 409 : 400).json({ error: why });
    const oldStatus = prevJob.status;

    // Same rule as POST /:id/status: only if the job is still where it was checked, with its history line and gates.
    let placed = null;
    const job = await prisma.$transaction(async (tx) => {
      ({ placed } = await changeJobStatusTx(tx, id, status, { from: [oldStatus], fromError: () => STALE, note: req.body?.note, userId: req.user?.id }));
      return tx.job.findUnique({
        where: { id },
        include: {
          order: { include: { buyer: true } },
          workCenter: { select: { id: true, code: true, name: true } },
          assignedTo: { select: { id: true, firstName: true, lastName: true } },
        },
      });
    });

    // Auto-queue print jobs based on status transition
    if (oldStatus !== status) {
      onJobStatusChange(job, status, oldStatus).catch((e) =>
        console.error('[PrintAutomation] status hook error:', e.message)
      );
    }

    res.json({ ...mapJobForFrontend(job), ...placementOf(placed) });
  } catch (error) {
    if (error?.refused) return res.status(error.status === 400 ? 409 : error.status).json({ error: error.message });
    console.error('Error updating job status:', error);
    res.status(500).json({ error: 'Failed to update job status' });
  }
});

// PUT /jobs/:id - Update job (alias for PATCH, used by frontend jobsApi)
router.put('/:id', editJob);

// POST /jobs/:id/assign - Assign job to operator
router.post('/:id/assign', async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.body?.userId ?? null;
    if (userId !== null && typeof userId !== 'string') return res.status(400).json({ error: 'userId must be a user id, or null to remove the assignment' });

    const before = await prisma.job.findUnique({ where: { id } });
    if (!before) return res.status(404).json({ error: 'Job not found' });
    if (['SHIPPED', 'COMPLETED', 'CANCELLED'].includes(before.status)) {
      return res.status(409).json({ error: `A ${before.status.toLowerCase()} job cannot be assigned` });
    }
    if (userId) {
      const person = await prisma.user.findUnique({ where: { id: userId }, select: { isActive: true } }).catch(() => null);
      if (!person) return res.status(400).json({ error: 'That user is not on file' });
      if (!person.isActive) return res.status(400).json({ error: 'That user is not active, so work cannot be assigned to them' });
    }

    // Applies only while the job is still open: an assignment cannot land on a job that closed a moment ago.
    const job = await prisma.$transaction(async (tx) => {
      const { before: locked } = await changeJobStatusTx(tx, id, before.status, {
        from: [before.status], fromError: () => STALE, data: { assignedToId: userId },
      });
      await recordJobAssignment(tx, { job: locked, fromUserId: locked.assignedToId, toUserId: userId, userId: req.user?.id });
      return tx.job.findUnique({ where: { id }, include: { assignedTo: { select: { id: true, firstName: true, lastName: true, email: true } } } });
    });

    res.json({
      message: userId ? 'Job assigned successfully' : 'Assignment removed',
      job,
    });
  } catch (error) {
    if (error?.refused) return res.status(error.status === 400 ? 409 : error.status).json({ error: error.message });
    console.error('Error assigning job:', error);
    res.status(500).json({ error: 'Failed to assign job' });
  }
});

// POST /jobs/:id/start - Start a job (change from SCHEDULED to IN_PROCESS)
router.post('/:id/start', async (req, res) => {
  try {
    const { id } = req.params;
    const { note } = req.body;
    
    // Decided on the locked job: two people pressing Start get one start, and a job that was cancelled a moment ago stays cancelled.
    let placed = null;
    const updatedJob = await prisma.$transaction(async (tx) => {
      ({ placed } = await changeJobStatusTx(tx, id, 'IN_PROCESS', {
        from: ['SCHEDULED', 'ORDERED'], fromError: (j) => `Cannot start job with status ${j.status}`, note, via: 'start', userId: req.user?.id,
      }));
      return tx.job.findUnique({
        where: { id },
        include: {
          order: { select: { id: true, orderNumber: true, buyerId: true } },
          workCenter: { select: { id: true, code: true, name: true, locationId: true } },
          assignedTo: { select: { id: true, firstName: true, lastName: true } },
        },
      });
    });

    res.json({ ...updatedJob, ...placementOf(placed) });
  } catch (error) {
    if (sendRefusal(res, error)) return;
    console.error('Error starting job:', error);
    res.status(500).json({ error: 'Failed to start job' });
  }
});

// POST /jobs/:id/expedite - Raise a job's priority one step (at most hot), on the job and on its plan, so the Shop
// Floor works it sooner. Its stage never changes (owner, 2026-12-07: an expedited job skipped to Waiting QC).
router.post('/:id/expedite', async (req, res) => {
  try {
    const result = await prisma.$transaction((tx) => expediteJobTx(tx, req.params.id));
    if (result.action !== 'expedited') return res.status(result.jobNumber ? 409 : 404).json({ error: `Job ${result.jobNumber || ''} was not expedited: ${result.reason}.`.replace('Job  ', 'The job ') });
    await prisma.auditLog.create({
      data: {
        category: 'WORKFLOW', eventType: 'JOB_EXPEDITED', severity: 'INFO', action: 'UPDATE', userId: req.user?.id || null,
        resourceType: 'Job', resourceId: req.params.id, details: { jobNumber: result.jobNumber, priority: result.newPriority, status: result.status },
      },
    });
    res.json({ ...result, message: `Job ${result.jobNumber} is now ${dispatchPriorityFor(result.newPriority).toLowerCase()} priority. It stays ${result.status.toLowerCase().replace(/_/g, ' ')}.` });
  } catch (error) {
    console.error('Error expediting job:', error);
    res.status(500).json({ error: 'Failed to expedite job' });
  }
});

// POST /jobs/:id/complete - Complete a job (mark as READY_TO_SHIP)
router.post('/:id/complete', async (req, res) => {
  try {
    const { id } = req.params;
    const { note } = req.body;
    
    // Decided on the locked job. Work that owes an inspection (its last inspection failed and it was
    // sent back for rework) goes to the inspection queue, not to the dock. A job with planned steps
    // still open is refused (lib/jobGates.js).
    let from = null; let to = null;
    const updatedJob = await prisma.$transaction(async (tx) => {
      const moved = await changeJobStatusTx(tx, id, 'READY_TO_SHIP', {
        from: ['IN_PROCESS', 'PACKAGING'], fromError: (j) => `Cannot complete job with status ${j.status}`, note, via: 'complete', userId: req.user?.id,
        decide: async (j, db) => (j.status === 'IN_PROCESS' ? afterProduction(db, j, 'READY_TO_SHIP') : 'READY_TO_SHIP'),
      });
      from = moved.from; to = moved.to;
      return tx.job.findUnique({
        where: { id },
        include: {
          order: { include: { buyer: true } },
          workCenter: { select: { id: true, code: true, name: true, locationId: true } },
          assignedTo: { select: { id: true, firstName: true, lastName: true } },
        },
      });
    });

    // Auto-queue shipping label
    if (to === 'READY_TO_SHIP') onJobStatusChange(updatedJob, 'READY_TO_SHIP', from).catch((e) =>
      console.error('[PrintAutomation] complete hook error:', e.message)
    );
    if (to === 'WAITING_QC') return res.json({ ...updatedJob, message: 'This job has gone to inspection. It moves on when an inspection is passed.' });

    res.json(updatedJob);
  } catch (error) {
    if (sendRefusal(res, error)) return;
    console.error('Error completing job:', error);
    res.status(500).json({ error: 'Failed to complete job' });
  }
});

// POST /jobs/:id/ship - Ship a job
router.post('/:id/ship', async (req, res) => {
  try {
    const { id } = req.params;
    const { carrier, trackingNumber, note } = req.body;
    
    if (!carrier || !trackingNumber) {
      return res.status(400).json({ error: 'Carrier and tracking number are required' });
    }
    
    const job = await prisma.job.findUnique({ where: { id } });
    if (!job) {
      return res.status(404).json({ error: 'Job not found' });
    }
    
    if (job.status !== 'READY_TO_SHIP') {
      return res.status(400).json({ error: `Cannot ship job with status ${job.status}` });
    }
    
    // A job for a customer order leaves on its planned shipment, dispatched on the Shipping screen: refused here
    // with where to go. Only a job with no order, or one whose line has already gone out, is marked from here.
    let shipment = null;
    try {
      shipment = await shipForJob(job);
    } catch (error) {
      if (error?.status && error.status < 500) return res.status(error.status).json({ error: error.message });
      throw error;
    }
    if (!shipment) {
      const why = await shippedByHandError(job, 'SHIPPED');
      if (why) return res.status(409).json({ error: why });
    }

    // The shipment (above) may already have marked the job shipped; either way the carrier details are saved once,
    // on the locked job, and only a job that is ready or was just shipped by that shipment is accepted.
    const updatedJob = await prisma.$transaction(async (tx) => {
      await changeJobStatusTx(tx, id, 'SHIPPED', {
        from: ['READY_TO_SHIP', 'SHIPPED'], fromError: (j) => `Cannot ship job with status ${j.status}`,
        data: { shippedAt: new Date(), shippingCarrier: carrier, trackingNumber },
        note: note || `Shipped via ${carrier} - ${trackingNumber}`, via: 'ship', userId: req.user?.id,
      });
      return tx.job.findUnique({
        where: { id },
        include: {
          order: { select: { id: true, orderNumber: true, buyerId: true } },
          workCenter: { select: { id: true, code: true, name: true, locationId: true } },
          assignedTo: { select: { id: true, firstName: true, lastName: true } },
        },
      });
    });

    res.json({ ...updatedJob, shipment: shipment && { id: shipment.id, shipmentNumber: shipment.shipmentNumber, invoice: shipment.invoice } });
  } catch (error) {
    if (sendRefusal(res, error)) return;
    console.error('Error shipping job:', error);
    res.status(500).json({ error: 'Failed to ship job' });
  }
});

// GET /jobs/:id/history - Get job status history
router.get('/:id/history', async (req, res) => {
  try {
    const job = await prisma.job.findUnique({
      where: { id: req.params.id },
      include: { createdBy: { select: { firstName: true, lastName: true, email: true } } },
    });
    if (!job) return res.status(404).json({ error: 'Job not found' });
    res.json(await jobHistory(job));
  } catch (error) {
    console.error('Error fetching job history:', error);
    res.status(500).json({ error: 'Failed to fetch job history' });
  }
});

// GET /jobs/stats/summary - Get job statistics
router.get('/stats/summary', async (req, res) => {
  try {
    const { locationId, workCenterId, divisionId } = req.query;
    
    const where = {};
    // A job has no branch of its own: it is at its work center's branch, or its order's.
    if (locationId) where.OR = [{ workCenter: { locationId } }, { workCenterId: null, order: { locationId } }];
    if (workCenterId) where.workCenterId = workCenterId;
    // Note: divisionId would need to be joined through workCenter if needed
    
    const statusCounts = await prisma.job.groupBy({
      by: ['status'],
      where,
      _count: {
        id: true,
      },
    });
    
    const stats = {
      byStatus: statusCounts.reduce((acc, item) => {
        acc[item.status] = item._count.id;
        return acc;
      }, {}),
      total: statusCounts.reduce((sum, item) => sum + item._count.id, 0),
    };
    
    res.json(stats);
  } catch (error) {
    console.error('Error fetching job stats:', error);
    res.status(500).json({ error: 'Failed to fetch job statistics' });
  }
});

export default router;

