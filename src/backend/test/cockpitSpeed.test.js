import test from 'node:test';
import assert from 'node:assert/strict';
import { getCockpitData, useCockpitDb, costedByShipment } from '../src/services/cockpitService.js';

// A store that answers every read with nothing, counts the reads, and can be given rows for one model.
function countingStore(rows = {}) {
  const calls = {};
  const answer = (model, method, args) => {
    calls[`${model}.${method}`] = (calls[`${model}.${method}`] || 0) + 1;
    const given = rows[`${model}.${method}`];
    if (given) return Promise.resolve(typeof given === 'function' ? given(args) : given);
    if (method === 'count') return Promise.resolve(0);
    if (method === 'aggregate') return Promise.resolve({ _sum: {}, _count: {}, _avg: {} });
    if (method === 'findFirst' || method === 'findUnique') return Promise.resolve(null);
    return Promise.resolve([]);
  };
  const store = new Proxy({}, { get: (_, model) => new Proxy({}, { get: (__, method) => (args) => answer(model, method, args) }) });
  return { store, calls };
}

// D-063: the executive cockpit missed its response-time limit when several people opened it together.
test('D-063: requests that arrive together share one reading of the records, and nothing is kept afterwards', async () => {
  const { store, calls } = countingStore();
  useCockpitDb(store);
  try {
    const four = await Promise.all([getCockpitData(), getCockpitData(), getCockpitData(), getCockpitData()]);
    assert.equal(calls['inventory.findMany'], 1, 'stock was read once for the four requests');
    assert.equal(calls['invoice.findMany'] >= 1, true);
    assert.equal(four.every((c) => c === four[0]), true, 'the four got the same answer');
    await getCockpitData();
    assert.equal(calls['inventory.findMany'], 2, 'a later request is worked out afresh: nothing is cached');
    await Promise.all([getCockpitData(new Date()), getCockpitData(new Date())]);
    assert.equal(calls['inventory.findMany'], 4, 'a caller that names its own moment is worked out alone');
  } finally { useCockpitDb(null); }
});

test('D-063: invoice lines are read only for invoices the shipment cannot cost', async () => {
  const now = new Date();
  const invoices = [
    { id: 'i1', kind: 'INVOICE', subtotal: 100, shipmentId: 's1', orderId: 'o1', invoiceDate: now }, // costed by its shipment
    { id: 'i2', kind: 'INVOICE', subtotal: 50, shipmentId: null, orderId: 'o2', invoiceDate: now },  // no shipment: by its lines
    { id: 'i3', kind: 'INVOICE', subtotal: 70, shipmentId: 's3', orderId: 'o3', invoiceDate: now },  // a movement with no cost: by its lines
  ];
  let asked = null;
  const { store, calls } = countingStore({
    'invoice.findMany': (args) => (args?.select?.shipmentId ? invoices : []),
    'materialMovement.findMany': [{ shipmentId: 's1', qtyMoved: 10, unitCost: 4 }, { shipmentId: 's3', qtyMoved: 5, unitCost: null }],
    'invoiceLine.findMany': (args) => { asked = args.where.invoiceId.in; return []; },
  });
  useCockpitDb(store);
  try {
    const data = await getCockpitData(now);
    assert.deepEqual([...asked].sort(), ['i2', 'i3']);
    assert.equal(calls['invoiceLine.findMany'], 1);
    assert.equal(data.tiles.margin.cost, 40, 'the shipment-costed invoice keeps its cost');
    assert.equal(data.tiles.margin.revenue, 220);
  } finally { useCockpitDb(null); }
  assert.equal(costedByShipment({ kind: 'CREDIT', shipmentId: 's1' }, new Map([['s1', 1]]), new Set()), false, 'a credit memo is never costed by a shipment');
});
