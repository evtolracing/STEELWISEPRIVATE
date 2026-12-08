// A started job goes on the Shop Floor (owner, 2026-12-05): the rules for a machine picked in Plan Job, the status a new
// step is saved with, and what the screen is told about where the job's next step is. The database half is
// qa/sim/start-to-floor.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chosenMachineError, newStepPlacement, placementOf } from '../src/lib/dispatchPlan.js';

const saw = { id: 'wc-saw', name: 'Saw 1', type: 'SAW', isActive: true };

test('a picked machine must be at the branch, online, of the step\'s kind and not locked out', () => {
  assert.equal(chosenMachineError({ machine: saw, kind: 'SAW', at: 'Step 1' }), null);
  assert.match(chosenMachineError({ machine: null, kind: 'SAW', at: 'Step 1' }), /^Step 1: that machine is not at the location/);
  assert.match(chosenMachineError({ machine: { ...saw, isActive: false }, kind: 'SAW', at: 'Step 2' }), /^Step 2: Saw 1 is offline/);
  assert.match(chosenMachineError({ machine: saw, kind: 'DEBURR', at: 'Step 1' }), /Saw 1 does not do DEBURR/);
  assert.match(chosenMachineError({ machine: saw, kind: 'SAW', at: 'Step 1', lockedReason: 'Saw 1 is locked out for maintenance (MO-1)' }), /locked out/);
});

test('a step on a picked machine is in its queue; one on Auto-assign waits for a machine', () => {
  assert.deepEqual(newStepPlacement('wc-saw'), { assignedWorkCenterId: 'wc-saw', status: 'SCHEDULED' });
  assert.deepEqual(newStepPlacement(null), { status: 'PENDING' });
  assert.deepEqual(newStepPlacement(''), { status: 'PENDING' });
});

test('nothing is said when the job was not started', () => {
  assert.deepEqual(placementOf(null), {});
});

test('a started job is told which machine its next step is queued at', () => {
  const out = placementOf({
    assigned: [{ sequence: 1, name: 'Cut', assignedWorkCenterId: 'wc-saw', workCenterName: 'Saw 1' }],
    plan: { unassigned: [], notChecked: [] },
    steps: [{ sequence: 1, name: 'Cut', status: 'SCHEDULED', assignedWorkCenterId: 'wc-saw', workCenterName: 'Saw 1' }, { sequence: 2, name: 'Deburr', status: 'PENDING', assignedWorkCenterId: null }],
  });
  assert.equal(out.placement.message, 'On the Shop Floor: step 1, Cut, is in the queue at Saw 1.');
  assert.deepEqual(out.placement.placed, [{ sequence: 1, name: 'Cut', workCenterId: 'wc-saw', workCenterName: 'Saw 1' }]);
  assert.equal(out.placement.nextStep.workCenterId, 'wc-saw');
});

test('a finished step is skipped: the next step is the first one not finished', () => {
  const out = placementOf({ assigned: [], plan: { unassigned: [] }, steps: [
    { sequence: 1, name: 'Cut', status: 'COMPLETE', assignedWorkCenterId: 'wc-saw', workCenterName: 'Saw 1' },
    { sequence: 2, name: 'Deburr', status: 'SCHEDULED', assignedWorkCenterId: 'wc-deb', workCenterName: 'Deburr 1' },
  ] });
  assert.match(out.placement.message, /step 2, Deburr, is in the queue at Deburr 1/);
});

test('a step no machine can take is said to wait, with the reason', () => {
  const out = placementOf({ assigned: [], plan: { unassigned: [{ sequence: 1, name: 'Polish', reason: 'This branch has no POLISH work center' }], notChecked: [] }, steps: [{ sequence: 1, name: 'Polish', status: 'PENDING', assignedWorkCenterId: null }] });
  assert.equal(out.placement.message, 'Step 1, Polish, is waiting for a machine: This branch has no POLISH work center. The Shop Floor lists it under Waiting for a machine.');
  assert.equal(out.placement.nextStep.workCenterId, null);
  assert.equal(out.placement.waiting.length, 1);
});
