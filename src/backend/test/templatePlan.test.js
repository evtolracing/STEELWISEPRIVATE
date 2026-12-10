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

test('a templated job goes to planning, with the reason, when a step cannot be scheduled', () => {
  const base = { processes: [shear, brake, deburr, odd], kinds, machines, locations };
  // No machine of the kind at the step's location (the only brake at A is offline).
  assert.match(templateSteps({ ...base, template: { name: 'T', steps: [{ processId: 'p2', seq: 1 }] }, homeLocationId: A }).error, /Step 1 \(Press Brake Bend\): there is no PRESS_BRAKE machine at its location/);
  assert.match(templateSteps({ ...base, template: { name: 'T', steps: [{ processId: 'p4', seq: 1 }] }, homeLocationId: A }).error, /no kind of work is set/);
  assert.match(templateSteps({ ...base, template: { name: 'T', steps: [{ processId: 'p1', seq: 1 }] }, homeLocationId: null }).error, /the order has no location/);
  assert.match(templateSteps({ ...base, template: { name: 'T', steps: [{ processId: 'p1', seq: 1, locationId: 'gone' }] }, homeLocationId: A }).error, /not on file or not in use/);
  assert.match(templateSteps({ ...base, template: { name: 'Empty', steps: [] }, homeLocationId: A }).error, /has no steps/);
});

test('template steps are taken in their own order', () => {
  const template = { name: 'T', steps: [{ processId: 'p3', seq: 2 }, { processId: 'p1', seq: 1 }] };
  assert.deepEqual(templateSteps({ template, processes: [shear, deburr], homeLocationId: A, kinds, machines, locations }).steps.map((s) => s.name), ['Shear to Size', 'Deburr / Edge Finish']);
});
