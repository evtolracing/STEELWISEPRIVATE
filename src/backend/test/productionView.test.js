// Production screens: where a job is, how far it has got, and the counts (owner's audit, 2026-11-21).
import test from 'node:test';
import assert from 'node:assert/strict';
import { workOrderLines, currentStep, jobStage, orderDivision, productionRow, filterRows, stageCounts, machineCounts, bookedMachineId, planLights, STAGES } from '../src/lib/productionView.js';
import { byStage, startingBranch, stepText, startOfLocalDay, scheduleMachineId, bookedShare, boardCounts, isOverdue, stepLight, lightsSummary, workOrderText, jobForText } from '../../frontend/src/components/production/productionView.js';
import { jobAtBranch } from '../src/routes/jobs.js';

const step = (sequence, status, wc = null) => ({ sequence, status, name: `Step ${sequence}`, assignedWorkCenterId: wc?.id || null, assignedWorkCenter: wc });
const BAY = { id: 'L1', name: 'Detroit Bay A' };
const JAX = { id: 'L2', name: 'Jackson' };
const SAW = { id: 'w1', name: 'KASTO 2', locationId: 'L1', location: BAY, capabilities: { division: 'METALS' } };
const ROUTER = { id: 'w2', name: 'Router #1', locationId: 'L2', location: JAX, capabilities: { division: 'PLASTICS' } };

test('the current step is the running one, else the first not finished', () => {
  assert.equal(currentStep([step(2, 'PENDING'), step(1, 'COMPLETE'), step(3, 'IN_PROCESS')]).sequence, 3);
  assert.equal(currentStep([step(2, 'PENDING'), step(1, 'COMPLETE'), step(3, 'PENDING')]).sequence, 2);
  assert.equal(currentStep([step(1, 'COMPLETE')]), null);
  assert.equal(currentStep([]), null);
});

test('the stage follows the job status and its steps', () => {
  assert.equal(jobStage({ status: 'SCHEDULED' }, []), 'NOT_PLANNED');
  assert.equal(jobStage({ status: 'ORDERED' }, [step(1, 'PENDING')]), 'NO_MACHINE');
  assert.equal(jobStage({ status: 'SCHEDULED' }, [step(1, 'SCHEDULED', SAW)]), 'QUEUED');
  assert.equal(jobStage({ status: 'IN_PROCESS' }, [step(1, 'COMPLETE', SAW), step(2, 'PENDING')]), 'NO_MACHINE');
  assert.equal(jobStage({ status: 'IN_PROCESS' }, [step(1, 'IN_PROCESS', SAW)]), 'RUNNING');
  assert.equal(jobStage({ status: 'IN_PROCESS' }, [step(1, 'COMPLETE', SAW)]), 'STEPS_DONE');
  assert.equal(jobStage({ status: 'WAITING_QC' }, [step(1, 'COMPLETE', SAW)]), 'WAITING_QC');
  assert.equal(jobStage({ status: 'ON_HOLD' }, []), 'ON_HOLD');
  for (const s of ['SHIPPED', 'COMPLETED', 'CANCELLED']) assert.equal(jobStage({ status: s }, []), null);
});

test('the division of an intake order comes from its notes', () => {
  assert.equal(orderDivision(JSON.stringify({ __intakeMeta__: { division: 'PLASTICS' } })), 'PLASTICS');
  assert.equal(orderDivision('plain text'), null);
  assert.equal(orderDivision(null), null);
});

const order = { orderNumber: 'SO-00078', locationId: 'L2', location: JAX, notes: JSON.stringify({ __intakeMeta__: { division: 'METALS' } }), buyer: { name: 'Acme' } };

test('a planned job is at the branch of its plan, on the machine of its current step', () => {
  const row = productionRow({ id: 'j1', jobNumber: 'JOB-00078-1', status: 'IN_PROCESS', orderId: 'o1', order,
    dispatchJob: { locationId: 'L1', location: BAY, division: 'METALS', operations: [step(1, 'COMPLETE', ROUTER), step(2, 'SCHEDULED', SAW)] } });
  assert.equal(row.locationId, 'L1');
  assert.equal(row.locationName, 'Detroit Bay A');
  assert.equal(row.workCenterName, 'KASTO 2');
  assert.equal(row.stage, 'QUEUED');
  assert.equal(row.division, 'METALS');
  assert.equal(row.customerName, 'Acme');
  assert.equal(row.orderNumber, 'SO-00078');
  assert.equal(row.stepsDone, 1);
  assert.equal(row.stepCount, 2);
});

test('an unplanned job is at the branch that sold the order, with the order\'s division', () => {
  const row = productionRow({ id: 'j2', jobNumber: 'JOB-00079-1', status: 'ORDERED', order, workCenter: null, dispatchJob: null });
  assert.equal(row.locationId, 'L2');
  assert.equal(row.division, 'METALS');
  assert.equal(row.stage, 'NOT_PLANNED');
  assert.equal(row.workCenterId, null);
  // With an old machine field set and no plan, the machine's branch and division count.
  const old = productionRow({ id: 'j3', jobNumber: 'JOB-00010', status: 'IN_PROCESS', order, workCenter: ROUTER, dispatchJob: null });
  assert.equal(old.locationId, 'L2');
  assert.equal(old.division, 'PLASTICS');
  assert.equal(old.workCenterName, 'Router #1');
  // A job with no order, plan or machine has no branch: it is not put at one.
  const none = productionRow({ id: 'j4', jobNumber: 'J-24110', status: 'SCHEDULED' });
  assert.equal(none.locationId, null);
  assert.equal(none.division, null);
});

const rows = [
  { id: 'a', stage: 'NOT_PLANNED', locationId: 'L1', division: 'METALS', workCenterId: null },
  { id: 'b', stage: 'QUEUED', locationId: 'L1', division: 'METALS', workCenterId: 'w1' },
  { id: 'c', stage: 'RUNNING', locationId: 'L2', division: 'PLASTICS', workCenterId: 'w2' },
  { id: 'd', stage: 'WAITING_QC', locationId: 'L1', division: 'METALS', workCenterId: null },
  { id: 'e', stage: null, locationId: 'L1', division: 'METALS', workCenterId: null },
];

test('branch, division and machine filters narrow the jobs', () => {
  assert.deepEqual(filterRows(rows, { locationId: 'L1' }).map((r) => r.id), ['a', 'b', 'd', 'e']);
  assert.deepEqual(filterRows(rows, { division: 'PLASTICS' }).map((r) => r.id), ['c']);
  assert.deepEqual(filterRows(rows, { locationId: 'L1', workCenterId: 'w1' }).map((r) => r.id), ['b']);
  assert.equal(filterRows(rows, {}).length, 5);
});

test('counts by stage: every stage present, jobs in production, open jobs', () => {
  const c = stageCounts(filterRows(rows, { locationId: 'L1' }));
  assert.equal(c.NOT_PLANNED, 1);
  assert.equal(c.QUEUED, 1);
  assert.equal(c.RUNNING, 0);
  assert.equal(c.WAITING_QC, 1);
  assert.equal(c.inProduction, 2);
  assert.equal(c.open, 3);
  for (const s of STAGES) assert.equal(typeof c[s.key], 'number');
});

test('per machine: queued and running only for jobs in production; done counts only since the start of the day', () => {
  const since = '2026-11-21T08:00:00.000Z';
  const m = machineCounts([{ id: 'w1' }, { id: 'w2' }], [
    { assignedWorkCenterId: 'w1', status: 'SCHEDULED', jobStatus: 'SCHEDULED' },
    { assignedWorkCenterId: 'w1', status: 'SCHEDULED', jobStatus: 'ON_HOLD' },
    { assignedWorkCenterId: 'w1', status: 'IN_PROCESS', jobStatus: 'IN_PROCESS' },
    { assignedWorkCenterId: 'w1', status: 'IN_PROCESS', jobStatus: 'CANCELLED' },
    { assignedWorkCenterId: 'w1', status: 'COMPLETE', actualEnd: '2026-11-21T09:00:00.000Z', jobStatus: 'SHIPPED' },
    { assignedWorkCenterId: 'w1', status: 'COMPLETE', actualEnd: '2026-11-20T09:00:00.000Z', jobStatus: 'SHIPPED' },
    { assignedWorkCenterId: 'w9', status: 'SCHEDULED', jobStatus: 'SCHEDULED' },
  ], since);
  assert.deepEqual(m.w1, { queued: 1, running: 1, doneToday: 1 });
  assert.deepEqual(m.w2, { queued: 0, running: 0, doneToday: 0 });
  assert.equal(m.w9, undefined);
});

test('a job is found at a branch by its plan, else its machine, else its order', () => {
  assert.deepEqual(jobAtBranch('L1').OR.slice(0, 3), [
    { dispatchJob: { locationId: 'L1' } },
    { dispatchJob: { is: null }, workCenter: { locationId: 'L1' } },
    { dispatchJob: { is: null }, workCenterId: null, order: { locationId: 'L1' } },
  ]);
});

test('screen helpers: columns by stage, the starting branch, the step text, the start of the day', () => {
  const cols = byStage(rows, STAGES);
  assert.deepEqual(cols.NOT_PLANNED.map((r) => r.id), ['a']);
  assert.deepEqual(cols.ON_HOLD, []);
  assert.equal(Object.keys(cols).length, STAGES.length);
  const locs = [{ id: 'L1' }, { id: 'L2' }];
  assert.equal(startingBranch(locs, { topBarBranchId: 'L2', homeLocationId: 'L1' }), 'L2');
  assert.equal(startingBranch(locs, { topBarBranchId: 'GONE', homeLocationId: 'L1' }), 'L1');
  assert.equal(startingBranch(locs, {}), 'L1');
  assert.equal(startingBranch([], { homeLocationId: 'L1' }), '');
  assert.equal(stepText({ stepCount: 0 }), 'No route yet');
  assert.equal(stepText({ stepCount: 2, stepName: 'Saw', stepSequence: 2 }), 'Saw, step 2 of 2');
  assert.equal(stepText({ stepCount: 2, stepName: null }), 'All 2 steps done');
  const start = new Date(startOfLocalDay(new Date(2026, 10, 21, 15, 30)));
  assert.equal(start.getTime(), new Date(2026, 10, 21).getTime());
});

test('the Schedule books a job on the machine of its current step, not the old field on the job', () => {
  const job = { workCenterId: 'OLD' };
  assert.equal(bookedMachineId(job, []), 'OLD', 'no plan yet: the old field');
  assert.equal(bookedMachineId(job, [step(1, 'COMPLETE', SAW), step(2, 'SCHEDULED', ROUTER)]), 'w2');
  assert.equal(bookedMachineId(job, [step(1, 'IN_PROCESS', SAW), step(2, 'PENDING')]), 'w1');
  assert.equal(bookedMachineId(job, [step(1, 'COMPLETE', SAW), step(2, 'PENDING')]), null, 'next step on no machine');
  assert.equal(bookedMachineId(job, [step(1, 'COMPLETE', SAW), step(2, 'COMPLETE', ROUTER)]), 'w2', 'all done: the last machine');
  assert.equal(scheduleMachineId({ workCenterId: 'OLD', bookedWorkCenterId: 'w2' }), 'w2');
  assert.equal(scheduleMachineId({ workCenterId: 'OLD', bookedWorkCenterId: null }), null);
  assert.equal(scheduleMachineId({ workCenterId: 'OLD' }), 'OLD');
});

test('booked share counts only the part of a job inside the day grid (6 AM to 4 PM)', () => {
  const day = new Date(2026, 10, 21);
  const at = (h, d = 21) => new Date(2026, 10, d, h).toISOString();
  assert.equal(bookedShare([{ scheduledStart: at(8), scheduledEnd: at(13) }], day), 50);
  assert.equal(bookedShare([{ scheduledStart: at(8) }], day), 20, 'no end: two hours');
  assert.equal(bookedShare([{ scheduledStart: at(0, 20), scheduledEnd: at(0, 25) }], day), 100, 'a long job fills the grid, no more');
  assert.equal(bookedShare([{ scheduledStart: at(17), scheduledEnd: at(20) }], day), 0, 'after the grid');
  assert.equal(bookedShare([{ scheduledStart: at(5), scheduledEnd: at(7) }], day), 10, 'only the hour inside');
  assert.equal(bookedShare([{}], day), 0);
});

test('the Order Board counts open jobs apart from the recently finished ones it shows', () => {
  const now = new Date('2026-11-21T12:00:00Z');
  const late = '2026-11-01T00:00:00Z';
  const jobs = [
    { status: 'ORDERED', priority: 'HOT', dueDate: late },
    { status: 'SCHEDULED' },
    { status: 'IN_PROCESS', dueDate: '2026-12-01T00:00:00Z' },
    { status: 'SHIPPED', priority: 'HOT', dueDate: late },
    { status: 'COMPLETED', dueDate: late },
    { status: 'CANCELLED' },
    { status: 'ON_HOLD', dueDate: late },
  ];
  assert.deepEqual(boardCounts(jobs, now), { open: 4, finished: 3, hot: 1, overdue: 2, inProgress: 1 });
  assert.deepEqual(boardCounts([], now), { open: 0, finished: 0, hot: 0, overdue: 0, inProgress: 0 });
  assert.equal(isOverdue({ status: 'SHIPPED', dueDate: late }, now), false, 'a shipped job is never late');
  assert.equal(isOverdue({ status: 'ORDERED', dueDate: late }, now), true);
});

// The lights on a job's card: one per plan step, in order, lit by status (owner, 2026-11-22).
test('the card lights are the plan steps in order, each with its name, status and machine', () => {
  const lights = planLights([step(3, 'PENDING'), step(1, 'COMPLETE', SAW), step(2, 'IN_PROCESS', ROUTER)]);
  assert.deepEqual(lights, [
    { sequence: 1, detail: null, name: 'Step 1', status: 'COMPLETE', machine: 'KASTO 2', machineId: 'w1' },
    { sequence: 2, detail: null, name: 'Step 2', status: 'IN_PROCESS', machine: 'Router #1', machineId: 'w2' },
    { sequence: 3, detail: null, name: 'Step 3', status: 'PENDING', machine: null, machineId: null },
  ]);
  assert.deepEqual(planLights([]), []);
  assert.deepEqual(productionRow({ id: 'j', status: 'IN_PROCESS', dispatchJob: { operations: [step(1, 'IN_PROCESS', SAW)] } }).planSteps, [{ sequence: 1, detail: null, name: 'Step 1', status: 'IN_PROCESS', machine: 'KASTO 2', machineId: 'w1' }]);
});

test('each light is lit by its status, and the row says in words where the job is', () => {
  assert.equal(stepLight({ status: 'COMPLETE' }).tone, 'done');
  assert.equal(stepLight({ status: 'IN_PROCESS' }).tone, 'running');
  assert.equal(stepLight({ status: 'SCHEDULED' }).tone, 'queued');
  assert.equal(stepLight({ status: 'PENDING' }).tone, 'waiting');
  assert.equal(stepLight({ status: 'SOMETHING_NEW' }).tone, 'waiting');
  const steps = [{ name: 'First cut', status: 'COMPLETE' }, { name: 'Second cut', status: 'IN_PROCESS' }, { name: 'Deburr', status: 'PENDING' }];
  assert.equal(lightsSummary(steps), 'Step 2 of 3 running: Second cut');
  assert.equal(lightsSummary([steps[0], { name: 'Deburr', status: 'SCHEDULED' }]), 'Step 2 of 2 queued at its machine: Deburr');
  assert.equal(lightsSummary([steps[0]]), 'All 1 step finished');
  assert.equal(lightsSummary([]), 'No plan yet');
});

test('stock work with no order is at the branch that holds the stock its work order cuts', () => {
  const stock = { coilNumber: 'C-12', locationId: 'L1', location: { id: 'L1', name: 'Jackson' } };
  const row = productionRow({ id: 'j', jobNumber: 'JS-00001', status: 'ORDERED', coilWorkOrders: [{ id: 'w', woNumber: 'WO-00007', woType: 'SLIT', status: 'READY', sourceCoil: stock }] });
  assert.equal(row.locationId, 'L1');
  assert.equal(row.locationName, 'Jackson');
  assert.equal(row.stage, 'NOT_PLANNED');
  assert.deepEqual(row.workOrders, [{ id: 'w', woNumber: 'WO-00007', status: 'READY', work: 'Slit', stockNumber: 'C-12' }]);
  assert.deepEqual(filterRows([row], { locationId: 'L1' }).length, 1);
  assert.deepEqual(filterRows([row], { locationId: 'L2' }).length, 0);
});

test('the order, the machine and the plan still come before the stock for a job\'s branch', () => {
  const stock = { coilNumber: 'C-12', locationId: 'L1', location: { id: 'L1', name: 'Jackson' } };
  const wos = [{ id: 'w', woNumber: 'WO-1', woType: 'CTL', status: 'READY', sourceCoil: stock }];
  assert.equal(productionRow({ id: 'j', status: 'ORDERED', order: { locationId: 'L9', location: { id: 'L9', name: 'Lansing' } }, coilWorkOrders: wos }).locationId, 'L9');
  assert.equal(productionRow({ id: 'j', status: 'SCHEDULED', dispatchJob: { locationId: 'L8', location: { id: 'L8', name: 'Charlotte' }, operations: [] }, coilWorkOrders: wos }).locationId, 'L8');
  assert.equal(productionRow({ id: 'j', status: 'ORDERED' }).locationId, null);
  assert.deepEqual(productionRow({ id: 'j', status: 'ORDERED' }).workOrders, []);
});

test('a cancelled work order is not named on a card, and an unknown kind of work is written plainly', () => {
  assert.deepEqual(workOrderLines([{ id: 'a', woNumber: 'WO-1', woType: 'SLIT', status: 'CANCELLED' }, { id: 'b', woNumber: 'WO-2', woType: 'EDGE_TRIM', status: 'DRAFT', sourceCoil: null }]),
    [{ id: 'b', woNumber: 'WO-2', status: 'DRAFT', work: 'edge trim', stockNumber: null }]);
  assert.deepEqual(workOrderLines(null), []);
});

test('a job list for a branch finds stock work by where its stock is', () => {
  const where = jobAtBranch('L1');
  assert.deepEqual(where.OR[3], { dispatchJob: { is: null }, workCenterId: null, orderId: null, coilWorkOrders: { some: { sourceCoil: { locationId: 'L1' } } } });
  assert.equal(where.OR.length, 4);
});

test('a card names its work order and says stock work instead of no order', () => {
  const job = { workOrders: [{ woNumber: 'WO-00007', work: 'Slit', stockNumber: 'C-12' }, { woNumber: 'WO-00008' }] };
  assert.equal(workOrderText(job), 'WO-00007 · Slit C-12 · +1 more');
  assert.equal(workOrderText({ workOrders: [{ woNumber: 'WO-00009' }] }), 'WO-00009');
  assert.equal(workOrderText({}), '');
  assert.equal(jobForText(job), 'Stock work');
  assert.equal(jobForText({ orderNumber: 'SO-1', workOrders: job.workOrders }), 'SO-1');
  assert.equal(jobForText({}), 'No order');
});

// Owner, 2026-12-01: the Overdue figure on the Order Board did nothing when pressed. The figures are now quick views.
test('the board quick views keep only the jobs their figure counts', async () => {
  const { inBoardView, boardViewFrom, BOARD_VIEWS } = await import('../../frontend/src/components/production/productionView.js');
  const now = new Date('2026-12-01T12:00:00Z');
  const jobs = [
    { id: 'late', status: 'SCHEDULED', priority: 'NORMAL', dueDate: '2026-11-28T00:00:00Z' },
    { id: 'hotLate', status: 'IN_PROCESS', priority: 'HOT', dueDate: '2026-11-30T00:00:00Z' },
    { id: 'onTime', status: 'ORDERED', priority: 'NORMAL', dueDate: '2026-12-05T00:00:00Z' },
    { id: 'noDate', status: 'IN_PROCESS', priority: 'NORMAL' },
    { id: 'shippedLate', status: 'SHIPPED', priority: 'HOT', dueDate: '2026-11-01T00:00:00Z' },
  ];
  const ids = (view) => inBoardView(jobs, view, now).map((j) => j.id);
  assert.deepEqual(ids('overdue'), ['late', 'hotLate']);
  assert.deepEqual(ids('hot'), ['hotLate']);
  assert.deepEqual(ids('inProgress'), ['hotLate', 'noDate']);
  assert.equal(ids(null).length, 5);
  assert.equal(ids('nonsense').length, 5);
  // Each view shows exactly as many jobs as its figure says.
  const counts = boardCounts(jobs, now);
  assert.equal(ids('overdue').length, counts.overdue);
  assert.equal(ids('hot').length, counts.hot);
  assert.equal(ids('inProgress').length, counts.inProgress);
  assert.deepEqual(Object.keys(BOARD_VIEWS).sort(), ['finished', 'hot', 'inProgress', 'open', 'overdue']);
  // Owner, 2026-12-01: Open jobs and Recently finished are buttons too.
  assert.deepEqual(ids('open'), ['late', 'hotLate', 'onTime', 'noDate']);
  assert.equal(ids('open').length, counts.open);
  assert.deepEqual(ids('finished'), ['shippedLate']);
  assert.equal(ids('finished').length, counts.finished);
  assert.equal(boardViewFrom('?view=overdue'), 'overdue');
  assert.equal(boardViewFrom('?search=SO-1&view=hot'), 'hot');
  assert.equal(boardViewFrom('?view=drop-table'), null);
  assert.equal(boardViewFrom(''), null);
});

test('the Order Board wires its Overdue, Hot and In Progress figures to the quick view', async () => {
  const fs = await import('node:fs');
  const board = fs.readFileSync(new URL('../../frontend/src/components/jobs/ModernKanbanBoard.jsx', import.meta.url), 'utf8');
  const page = fs.readFileSync(new URL('../../frontend/src/pages/ModernOrderBoardPage.jsx', import.meta.url), 'utf8');
  for (const name of ['open', 'hot', 'overdue', 'inProgress']) {
    assert.match(board, new RegExp(`viewChip\\('${name}'\\)`), `board chip ${name} is a button`);
    assert.match(page, new RegExp(`tileButton\\('${name}'\\)`), `header figure ${name} is a button`);
  }
  assert.match(board, /jobs=\{shownJobs\}/, 'the columns show the quick view');
  assert.match(page, /view=\{view\}\s+onViewChange=\{setView\}/, 'the page and the board share one view');
});

// Owner, 2026-12-01: every control on the Order Board works. The browser run is qa/sim/ui-order-board-controls.cjs.
test('the board\'s priorities are the ones the server sends, so each filter finds its jobs', async () => {
  const { BOARD_PRIORITIES, boardPriority } = await import('../../frontend/src/components/production/productionView.js');
  assert.deepEqual(BOARD_PRIORITIES, ['HOT', 'HIGH', 'NORMAL', 'LOW']);
  assert.equal(boardPriority('URGENT'), 'HIGH');
  assert.equal(boardPriority('rush'), 'HIGH');
  assert.equal(boardPriority('HOT'), 'HOT');
  assert.equal(boardPriority(undefined), 'NORMAL');
  // What the server sends for each stored priority is one the board offers.
  const fs = await import('node:fs');
  const jobs = fs.readFileSync(new URL('../src/routes/jobs.js', import.meta.url), 'utf8');
  const sent = jobs.match(/PRIORITY_INT_TO_STRING = \{([^}]*)\}/)[1].match(/'([A-Z]+)'/g).map((x) => x.replace(/'/g, ''));
  for (const p of sent) assert.ok(BOARD_PRIORITIES.includes(p), `${p} is offered on the board`);
});

test('New Job keeps everything typed in the job\'s instructions', async () => {
  const { newJobInstructions } = await import('../../frontend/src/components/production/productionView.js');
  assert.equal(newJobInstructions({ customerName: 'Acme ', material: 'HR plate', targetPieces: '12', notes: ' Deburr ' }), 'Acme - HR plate · 12 pieces · Notes: Deburr');
  assert.equal(newJobInstructions({ customerName: 'Acme' }), 'Acme - No material specified');
  assert.equal(newJobInstructions({ customerName: 'Acme', targetPieces: '0' }), 'Acme - No material specified');
});

test('the card buttons only ask for moves the board allows', async () => {
  const fs = await import('node:fs');
  const page = fs.readFileSync(new URL('../../frontend/src/pages/ModernOrderBoardPage.jsx', import.meta.url), 'utf8');
  assert.match(page, /handlePauseJob = async \(job\) => \{\s*await handleStatusChange\(job\.id, JOB_STATUSES\.ON_HOLD\)/);
  assert.match(page, /WAITING_QC\) \{ navigate\('\/qc'\)/);
});

// Owner, 2026-12-02: the shop floor's Not planned missed jobs the Order Board shows. A job whose order was saved
// without a branch, or made straight on the board, was counted at no branch.
test('a job with nothing else to place it is at the home branch of whoever entered it', async () => {
  const { unplacedRows } = await import('../src/lib/productionView.js');
  const HOME = { id: 'L9', name: 'Charlotte' };
  const viaOrder = productionRow({ id: 'a', jobNumber: 'J-1', status: 'ORDERED', order: { orderNumber: 'SO-1', createdBy: { homeLocation: HOME } } });
  assert.equal(viaOrder.locationId, 'L9');
  assert.equal(viaOrder.locationName, 'Charlotte');
  const viaJob = productionRow({ id: 'b', jobNumber: 'J-2', status: 'ORDERED', createdBy: { homeLocation: HOME } });
  assert.equal(viaJob.locationId, 'L9');
  // The order's own branch still wins over the person's.
  const own = productionRow({ id: 'c', jobNumber: 'J-3', status: 'ORDERED', order: { locationId: 'L2', location: JAX, createdBy: { homeLocation: HOME } } });
  assert.equal(own.locationId, 'L2');
  const none = productionRow({ id: 'd', jobNumber: 'J-4', status: 'ORDERED' });
  assert.equal(none.locationId, null);
  const rows = [viaOrder, viaJob, own, none];
  assert.deepEqual(unplacedRows(rows).map((r) => r.jobNumber), ['J-4']);
  // The branches plus the unplaced add up to all of them.
  const atBranches = ['L9', 'L2'].reduce((n, b) => n + filterRows(rows, { locationId: b }).length, 0);
  assert.equal(atBranches + unplacedRows(rows).length, rows.length);
});
