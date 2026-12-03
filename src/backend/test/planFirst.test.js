// Owner, 2026-12-03: "planned jobs put into process on the Order Board aren't showing up on the Shop Floor waiting
// for a machine". They had been dragged to Planned with no steps, so started they could only count as not planned.
import test from 'node:test';
import assert from 'node:assert/strict';
import { planFirstError } from '../src/lib/productionRules.js';
import { jobStage } from '../src/lib/productionView.js';

const step = { id: 's1', sequence: 1, status: 'PENDING', assignedWorkCenterId: null };

test('a job with no steps does not move to Planned', () => {
  for (const from of ['ORDERED', 'ON_HOLD', 'IN_PROCESS', 'WAITING_QC']) {
    assert.match(planFirstError({ from, to: 'SCHEDULED', operations: [] }) || '', /no steps yet/, from);
  }
});

test('a job with steps moves to Planned, and once started it is under Waiting for a machine', () => {
  assert.equal(planFirstError({ from: 'ORDERED', to: 'SCHEDULED', operations: [step] }), null);
  assert.equal(jobStage({ status: 'IN_PROCESS' }, [step]), 'NO_MACHINE');
});

test('other moves are not asked for a plan here (owner decision 9: a job with no steps may run and be inspected)', () => {
  assert.equal(planFirstError({ from: 'ORDERED', to: 'IN_PROCESS', operations: [] }), null);
  assert.equal(planFirstError({ from: 'IN_PROCESS', to: 'ON_HOLD', operations: [] }), null);
  assert.equal(planFirstError({ from: 'SCHEDULED', to: 'SCHEDULED', operations: [] }), null);
});
