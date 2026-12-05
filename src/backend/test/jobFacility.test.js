// Every job card shows the job's facility under its number (owner, 2026-12-05). Where a job is, in order: its plan,
// the machine of its current step, its own machine, its order, the stock its work order cuts, the home branch of
// whoever entered the order or the job. The browser half is qa/sim/ui-job-facility.cjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { jobFacility, productionRow } from '../src/lib/productionView.js';

const at = (id) => ({ id, name: `Branch ${id}` });

test('the plan\'s branch comes first', () => {
  const job = { dispatchJob: { locationId: 'P', location: at('P'), operations: [] }, workCenter: { locationId: 'W', location: at('W') }, order: { locationId: 'O', location: at('O') } };
  assert.deepEqual(jobFacility(job), { locationId: 'P', locationName: 'Branch P' });
});

test('then the machine of the current step, then the job\'s machine, then the order', () => {
  const step = { sequence: 1, status: 'SCHEDULED', assignedWorkCenter: { locationId: 'M', location: at('M') } };
  assert.equal(jobFacility({ dispatchJob: { operations: [step] }, order: { locationId: 'O', location: at('O') } }).locationName, 'Branch M');
  assert.equal(jobFacility({ workCenter: { locationId: 'W', location: at('W') }, order: { locationId: 'O', location: at('O') } }).locationName, 'Branch W');
  assert.equal(jobFacility({ order: { locationId: 'O', location: at('O') } }).locationName, 'Branch O');
});

test('then the stock its work order cuts, then where whoever entered it works', () => {
  assert.equal(jobFacility({ coilWorkOrders: [{ sourceCoil: { locationId: 'S', location: at('S') } }] }).locationName, 'Branch S');
  assert.equal(jobFacility({ order: { createdBy: { homeLocation: at('E') } } }).locationName, 'Branch E');
  assert.equal(jobFacility({ createdBy: { homeLocation: at('J') } }).locationName, 'Branch J');
});

test('a job nothing places has no facility, and says so rather than guessing', () => {
  assert.deepEqual(jobFacility({}), { locationId: null, locationName: null });
  assert.deepEqual(jobFacility(null), { locationId: null, locationName: null });
});

test('the production screens and the cards agree', () => {
  const job = { id: 'j', jobNumber: 'J-1', status: 'SCHEDULED', order: { locationId: 'O', location: at('O') } };
  const row = productionRow(job);
  assert.equal(row.locationName, jobFacility(job).locationName);
  assert.equal(row.locationId, 'O');
});
