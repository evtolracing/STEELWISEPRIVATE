// A job whose plan crosses locations (owner, 2026-12-10): where it goes next, what stops a step or a shipment, and
// how a plan's step locations are read. Pure parts of lib/jobRouting.js and lib/dispatchPlan.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nextMove, shipFromMove, stepLocationError, readStepLocations, routeOf, jobsNotAtDock, stepLocationId } from '../src/lib/jobRouting.js';
import { planAssignments } from '../src/lib/dispatchPlan.js';

const A = 'loc-a'; const B = 'loc-b'; const C = 'loc-c';
const names = { [A]: 'Phoenix (A)', [B]: 'Tucson (B)', [C]: 'Mesa (C)' };

test('a step with no location of its own is done wherever the job is', () => {
  assert.equal(stepLocationId({ locationId: null }, { locationId: A }), A);
  assert.equal(stepLocationId({ locationId: B }, { locationId: A }), B);
});

test('the job moves when its next open step is at another location, and not before', () => {
  const steps = [{ sequence: 1, status: 'COMPLETE', locationId: A }, { sequence: 2, status: 'PENDING', locationId: B }, { sequence: 3, status: 'PENDING', locationId: A }];
  assert.deepEqual(nextMove({ steps, atLocationId: A })?.toLocationId, B);
  // Still a step to do here: no move.
  assert.equal(nextMove({ steps: [{ sequence: 1, status: 'IN_PROCESS', locationId: A }, { sequence: 2, status: 'PENDING', locationId: B }], atLocationId: A }), null);
  // Back again after B: A -> B -> A.
  assert.equal(nextMove({ steps: steps.map((s) => (s.sequence === 2 ? { ...s, status: 'COMPLETE' } : s)), atLocationId: B })?.toLocationId, A);
  // All done: no move (it ships from where it is, unless the plan says otherwise).
  assert.equal(nextMove({ steps: steps.map((s) => ({ ...s, status: 'COMPLETE' })), atLocationId: A }), null);
  // A step with no location follows the job.
  assert.equal(nextMove({ steps: [{ sequence: 1, status: 'COMPLETE' }, { sequence: 2, status: 'PENDING', locationId: null }], atLocationId: A }), null);
});

test('a finished job goes to its ship-from location only when the plan names another one', () => {
  assert.deepEqual(shipFromMove({ atLocationId: B, shipFromLocationId: A }), { toLocationId: A });
  assert.equal(shipFromMove({ atLocationId: A, shipFromLocationId: A }), null);
  assert.equal(shipFromMove({ atLocationId: A, shipFromLocationId: null }), null);
});

test('a step cannot start before its job is at the step\'s location', () => {
  const plan = { locationId: A };
  assert.equal(stepLocationError({ step: { locationId: A }, plan, names }), null);
  assert.match(stepLocationError({ step: { locationId: B }, plan, names }), /done at Tucson \(B\), but the job is at Phoenix \(A\)/);
  assert.match(stepLocationError({ step: { locationId: B }, plan, transfer: { status: 'READY', toLocationId: B, transferNumber: 'TRF-1' }, names }), /waiting to be shipped there on transfer TRF-1/);
  assert.match(stepLocationError({ step: { locationId: B }, plan, transfer: { status: 'SHIPPED', fromLocationId: A, toLocationId: B }, names }), /on its way from Phoenix \(A\) to Tucson \(B\)/);
});

test('step locations on a plan: own location, else the plan\'s; an unknown location is refused', () => {
  const locs = [{ id: A }, { id: B }];
  assert.deepEqual(readStepLocations([{}, { locationId: B }, { locationId: '' }], A, locs), { stepLocations: [A, B, A], firstLocationId: A });
  assert.deepEqual(readStepLocations([{ locationId: B }, {}], A, locs).firstLocationId, B, 'the job starts at its first step\'s location');
  assert.match(readStepLocations([{ locationId: C }], A, locs).error, /Step 1: that location is not on file/);
});

test('the route a plan takes lists each stop once in order', () => {
  assert.deepEqual(routeOf([{ sequence: 2, locationId: B }, { sequence: 1, locationId: A }, { sequence: 3, locationId: B }, { sequence: 4, locationId: A }]), [A, B, A]);
  assert.deepEqual(routeOf([{ sequence: 1 }, { sequence: 2 }], { locationId: C }), [C]);
});

test('a shipment carries only jobs that are at its dock and not on the road', () => {
  assert.equal(jobsNotAtDock([{ jobNumber: 'J1', locationId: A }], A, names), null);
  assert.match(jobsNotAtDock([{ jobNumber: 'J1', locationId: B }], A, names), /Job J1 is at Tucson \(B\), not at the location this shipment leaves from/);
  assert.match(jobsNotAtDock([{ jobNumber: 'J1', locationId: A, transfer: { status: 'SHIPPED', fromLocationId: B, toLocationId: A } }], A, names), /on its way from Tucson \(B\) to Phoenix \(A\)/);
  assert.match(jobsNotAtDock([{ jobNumber: 'J1', locationId: B, transfer: { status: 'READY', fromLocationId: B, toLocationId: A, transferNumber: 'TRF-9' } }], A, names), /waiting at Tucson \(B\) to be transferred/);
});

test('Run Dispatch at a location places only that location\'s steps; a later step here waits behind one done elsewhere', () => {
  const wc = (id, type) => ({ id, code: id, type, isActive: true, capacity: { maxThicknessInches: 10 } });
  // As placeWaitingSteps hands them over: a step at another location reads ELSEWHERE.
  const jobs = [{ id: 'dj1', jobNumber: 'J1', priority: 'NORMAL', jobStatus: 'IN_PROCESS', operations: [
    { id: 'o1', sequence: 1, status: 'PENDING', requiredWorkCenterType: 'SAW', thickness: 0.5 },
    { id: 'o2', sequence: 2, status: 'ELSEWHERE', requiredWorkCenterType: 'BRAKE', thickness: 0.5 },
    { id: 'o3', sequence: 3, status: 'PENDING', requiredWorkCenterType: 'SAW', thickness: 0.5 },
  ] }];
  const plan = planAssignments({ jobs, workCenters: [wc('SAW-1', 'SAW'), wc('BRAKE-1', 'BRAKE')], operators: [], branchId: A });
  assert.deepEqual(plan.assignments.map((a) => a.operationId), ['o1']);
  assert.deepEqual(plan.unassigned.map((u) => [u.operationId, u.reason]), [['o3', 'Step 2 of this job is done at another location first']]);
});
