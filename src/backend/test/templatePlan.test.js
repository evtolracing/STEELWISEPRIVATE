// Standard process templates on order lines (owner, 2026-12-10): how each template step finds its kind of work and its
// location, and when a templated job must go to planning instead. Pure parts of lib/templatePlan.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { kindForStep, templateSteps } from '../src/lib/templatePlan.js';

const A = 'loc-a'; const B = 'loc-b';
const kinds = [{ id: 'SHEAR', label: 'Shear' }, { id: 'PRESS_BRAKE', label: 'Press brake' }, { id: 'DEBURR', label: 'Deburr' }, { id: 'SAW', label: 'Band saw' }, { id: 'OLD', label: 'Old', isActive: false }];
const shear = { id: 'p1', code: 'SHEAR', name: 'Shear to Size', machines: ['SHEAR-1'] };
const brake = { id: 'p2', code: 'BRAKE-BEND', name: 'Press Brake Bend', machines: ['BRAKE-1'] };
const deburr = { id: 'p3', code: 'DEBURR', name: 'Deburr / Edge Finish', machines: [] };
const odd = { id: 'p4', code: 'ROLL', name: 'Plate Roll', machines: [] };
const machines = [
  { code: 'SHEAR-1', type: 'SHEAR', locationId: A }, { code: 'BRAKE-1', type: 'PRESS_BRAKE', locationId: B }, { code: 'DEB-A', type: 'DEBURR', locationId: A },
  { code: 'DEB-B', type: 'DEBURR', locationId: B }, { code: 'BRAKE-A-OFF', type: 'PRESS_BRAKE', locationId: A, isActive: false },
];
const locations = [{ id: A }, { id: B }, { id: 'gone', isActive: false }];

test('a step\'s kind of work: the template step, then the process, then its machines, then its name', () => {
  assert.deepEqual(kindForStep({ workCenterType: 'SAW' }, shear, kinds, machines), { kind: 'SAW', how: 'template step' });
  assert.deepEqual(kindForStep({}, { ...shear, workCenterTypeId: 'DEBURR' }, kinds, machines), { kind: 'DEBURR', how: 'process' });
  assert.deepEqual(kindForStep({}, brake, kinds, machines), { kind: 'PRESS_BRAKE', how: 'machine BRAKE-1' });
  assert.deepEqual(kindForStep({}, deburr, kinds, machines), { kind: 'DEBURR', how: 'name' });
  assert.match(kindForStep({}, odd, kinds, machines).error, /no kind of work is set for this process/);
  assert.match(kindForStep({ workCenterType: 'OLD' }, shear, kinds, machines).error, /not in use/);
  assert.match(kindForStep({}, null, kinds, machines).error, /not on file/);
});

test('a template\'s steps are done at the order\'s location unless a step names its own', () => {
  const template = { name: 'Cut + bend at B', steps: [{ processId: 'p1', seq: 1 }, { processId: 'p2', seq: 2, locationId: B }, { processId: 'p3', seq: 3, locationId: B }] };
  const out = templateSteps({ template, processes: [shear, brake, deburr], homeLocationId: A, kinds, machines, locations });
  assert.deepEqual(out.steps.map((s) => [s.sequence, s.workCenterType, s.locationId]), [[1, 'SHEAR', A], [2, 'PRESS_BRAKE', B], [3, 'DEBURR', B]]);
});

test('a templated job stays in New Orders, with the reason, only when the template cannot make a plan at all', () => {
  const base = { processes: [shear, brake, deburr, odd], kinds, machines, locations };
  assert.match(templateSteps({ ...base, template: { name: 'T', steps: [{ processId: 'p1', seq: 1 }] }, homeLocationId: null }).error, /the order has no location/);
  assert.match(templateSteps({ ...base, template: { name: 'T', steps: [{ processId: 'p1', seq: 1, locationId: 'gone' }] }, homeLocationId: A }).error, /not on file or not in use/);
  assert.match(templateSteps({ ...base, template: { name: 'Empty', steps: [] }, homeLocationId: A }).error, /has no steps/);
  assert.match(templateSteps({ ...base, template: { name: 'T', steps: [{ processId: 'missing', seq: 1 }] }, homeLocationId: A }).error, /process is not on file/);
});

// Owner, 2026-12-10, on JOB-04298-1 (Shear, Press Brake Bend, Deburr; no kind of work set for the brake process): "jobs
// with plan selected by sales should land in planned jobs to review then push the button to go to production".
test('a step with no kind of work or no machine keeps the plan: the job lands in Planned Jobs with the step to review', () => {
  const base = { processes: [shear, brake, deburr, odd], kinds, machines, locations };
  const noKind = templateSteps({ ...base, template: { name: 'Plate cut + roll', steps: [{ processId: 'p1', seq: 1 }, { processId: 'p4', seq: 2 }, { processId: 'p3', seq: 3 }] }, homeLocationId: A });
  assert.equal(noKind.error, undefined);
  assert.deepEqual(noKind.steps.map((s) => [s.name, s.workCenterType, Boolean(s.needsKind)]), [['Shear to Size', 'SHEAR', false], ['Plate Roll', 'ROLL', true], ['Deburr / Edge Finish', 'DEBURR', false]]);
  assert.equal(noKind.review.length, 1);
  assert.match(noKind.review[0], /Step 2: Plate Roll: no kind of work is set/);
  // No brake in use at A (the only one there is offline): the step is kept, marked to pick a machine.
  const noMachine = templateSteps({ ...base, template: { name: 'T', steps: [{ processId: 'p2', seq: 1 }] }, homeLocationId: A });
  assert.equal(noMachine.error, undefined);
  assert.deepEqual(noMachine.steps.map((s) => s.workCenterType), ['PRESS_BRAKE']);
  assert.match(noMachine.review[0], /Step 1 \(Press Brake Bend\): there is no PRESS_BRAKE machine in use at its location/);
  // Everything found: nothing to review.
  assert.deepEqual(templateSteps({ ...base, template: { name: 'T', steps: [{ processId: 'p1', seq: 1 }] }, homeLocationId: A }).review, []);
});

test('template steps are taken in their own order', () => {
  const template = { name: 'T', steps: [{ processId: 'p3', seq: 2 }, { processId: 'p1', seq: 1 }] };
  assert.deepEqual(templateSteps({ template, processes: [shear, deburr], homeLocationId: A, kinds, machines, locations }).steps.map((s) => s.name), ['Shear to Size', 'Deburr / Edge Finish']);
});
