// AI audit, 2026-12-07: the rules behind the AI and automatic actions (the full run is qa/sim/ai-actions.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { apiRoleDenial } from '../src/lib/roleAccess.js';
import { permissionFor } from '../src/lib/permissionCatalog.js';
import { machineSwapError, stepsToMove } from '../src/lib/queueMoves.js';

const APPLY = '/api/v1/ai/work-order-optimize/apply';

test('applying the AI schedule is a scheduling change, not a question', () => {
  assert.equal(permissionFor(APPLY, 'POST'), 'dispatch:edit');
  for (const role of ['AUDITOR', 'DATA_ANALYST', 'CSR', 'OPERATOR_SAW', 'QC_INSPECTOR']) assert.ok(apiRoleDenial({ role }, APPLY, 'POST'), `${role} must not apply a schedule`);
  for (const role of ['SCHEDULER', 'PRODUCTION_MANAGER', 'WORKCENTER_LEAD', 'ADMIN']) assert.equal(apiRoleDenial({ role }, APPLY, 'POST'), null, role);
  // The preview and the analysis stay open questions.
  assert.equal(permissionFor('/api/v1/ai/work-order-optimize/preview', 'POST'), null);
  assert.equal(apiRoleDenial({ role: 'AUDITOR' }, '/api/v1/ai/work-order-optimize/preview', 'POST'), null);
});

test('resetting the AI usage figures is for a system administrator; reading them and asking the assistant are open', () => {
  assert.equal(permissionFor('/api/ai/usage', 'DELETE'), 'admin:create');
  for (const role of ['AUDITOR', 'CSR', 'OPS_MANAGER', 'EXECUTIVE']) assert.ok(apiRoleDenial({ role }, '/api/ai/usage', 'DELETE'), role);
  assert.equal(apiRoleDenial({ role: 'ADMIN' }, '/api/ai/usage', 'DELETE'), null);
  assert.equal(apiRoleDenial({ role: 'AUDITOR' }, '/api/ai/usage', 'GET'), null);
  assert.equal(apiRoleDenial({ role: 'AUDITOR' }, '/api/ai/assistant', 'POST'), null);
});

test('Ops Cockpit accept is for planners; explain is a question anyone may ask', () => {
  for (const role of ['CSR', 'AUDITOR', 'OPERATOR_SAW']) assert.ok(apiRoleDenial({ role }, '/api/ops-cockpit/recommendations/accept', 'POST'), role);
  assert.equal(apiRoleDenial({ role: 'SCHEDULER' }, '/api/ops-cockpit/recommendations/accept', 'POST'), null);
  assert.equal(apiRoleDenial({ role: 'AUDITOR' }, '/api/ops-cockpit/recommendations/explain', 'POST'), null);
});

const saw = (id, extra = {}) => ({ id, type: 'SAW', locationId: 'L1', isActive: true, capacity: {}, capabilities: [], ...extra });

test('work moves only to an online machine of the same kind at the same branch', () => {
  assert.equal(machineSwapError(saw('a'), saw('b')), null);
  assert.match(machineSwapError(saw('a'), null), /not at your branch|not on file/);
  assert.match(machineSwapError(saw('a'), saw('b', { isActive: false })), /offline/);
  assert.match(machineSwapError(saw('a'), saw('b', { type: 'SHEAR' })), /different kind/);
  assert.match(machineSwapError(saw('a'), saw('b', { locationId: 'L2' })), /another location/);
  assert.match(machineSwapError(saw('a'), saw('b'), 'Saw B is locked out for maintenance'), /locked out/);
});

test('only steps that have not started move, and only to a machine that can do them', () => {
  const steps = [
    { id: 1, status: 'SCHEDULED', assignedWorkCenterId: 'a', requiredWorkCenterType: 'SAW', thickness: 0.5 },
    { id: 2, status: 'IN_PROCESS', assignedWorkCenterId: 'a', requiredWorkCenterType: 'SAW', thickness: 0.5 },
    { id: 3, status: 'COMPLETE', assignedWorkCenterId: 'a', requiredWorkCenterType: 'SAW', thickness: 0.5 },
    { id: 4, status: 'PENDING', assignedWorkCenterId: null, requiredWorkCenterType: 'SAW', thickness: 0.5 },
    { id: 5, status: 'PENDING', assignedWorkCenterId: null, requiredWorkCenterType: 'DEBURR', thickness: 0.5 },
    { id: 6, status: 'SCHEDULED', assignedWorkCenterId: 'a', requiredWorkCenterType: 'SAW', thickness: 3 },
  ];
  // A rebalance takes what is queued at the busy machine.
  assert.deepEqual(stepsToMove(steps, saw('b'), { fromId: 'a' }).map((s) => s.id), [1, 6]);
  // A thick step does not go to a machine whose limit is thinner.
  assert.deepEqual(stepsToMove(steps, saw('b', { capacity: { maxThicknessInches: 1 } }), { fromId: 'a' }).map((s) => s.id), [1]);
  // An applied schedule takes every waiting step of the machine's kind, queued or not yet placed.
  assert.deepEqual(stepsToMove(steps, saw('b')).map((s) => s.id), [1, 4, 6]);
  // A step already at the target does not count as moved.
  assert.deepEqual(stepsToMove(steps, saw('a')).map((s) => s.id), [4]);
});
