import test from 'node:test';
import assert from 'node:assert/strict';
import { bodyHashOf, validKey } from '../src/middleware/requestKeys.js';
import { roundedArgs } from '../src/lib/moneyColumns.js';

test('a request key is 8 to 200 printable characters with no spaces', () => {
  assert.ok(validKey('abcdefgh'));
  assert.ok(validKey('b3c1e6c2-7d0a-4f1e-9a55-2f6d7c1a9e10'));
  assert.ok(validKey('x'.repeat(200)));
  for (const bad of ['abc', '', 'has a space in it', 'x'.repeat(201), 'tab\tinside-key', 'line\nbreak-key', null, undefined, 12345678, {}]) assert.equal(validKey(bad), false, String(bad).slice(0, 20));
});

test('the same body always gives the same fingerprint, and any change gives another', () => {
  const body = { orderType: 'SO', lines: [{ qtyOrdered: 100, unitPrice: 0.65 }] };
  assert.equal(bodyHashOf(body), bodyHashOf(JSON.parse(JSON.stringify(body))));
  assert.notEqual(bodyHashOf(body), bodyHashOf({ ...body, orderType: 'PO' }));
  assert.notEqual(bodyHashOf(body), bodyHashOf({ ...body, lines: [{ qtyOrdered: 100, unitPrice: 0.66 }] }));
  assert.equal(bodyHashOf(undefined), bodyHashOf(null), 'no body and an empty body are the same request');
  assert.match(bodyHashOf(body), /^[0-9a-f]{64}$/);
});

test('a stored request key is not itself rewritten by the amount rounding', () => {
  const args = { data: { scope: 'u POST /api/orders', key: 'abcdefgh', bodyHash: 'x', status: 'IN_PROGRESS' } };
  assert.equal(roundedArgs('RequestKey', 'create', args), args);
});

// ── D-059: an answer that could not be saved at first is saved on a later try ───────────────────────
// Before the fix the save was tried once. When it failed (the database connection had just dropped) the key
// stayed "in progress", ran out after a minute, and the caller's retry took the payment a second time.
test('D-059: a failed save of the answer is tried again, so the repeat gets the first answer and the work runs once', async () => {
  const { requestKeys, useKeyStore } = await import('../src/middleware/requestKeys.js');
  const rows = new Map();
  let failSaves = 2; let saveTries = 0; let ran = 0;
  const store = { requestKey: {
    create: async ({ data }) => { const id = `${data.scope} ${data.key}`; if (rows.has(id)) throw Object.assign(new Error('unique'), { code: 'P2002' }); const row = { id, ...data, status: 'IN_PROGRESS', createdAt: new Date() }; rows.set(id, row); return row; },
    findUnique: async ({ where }) => rows.get(`${where.scope_key.scope} ${where.scope_key.key}`) || null,
    update: async ({ where, data }) => { saveTries++; if (failSaves-- > 0) throw new Error('Server has closed the connection.'); Object.assign(rows.get(where.id), data); return rows.get(where.id); },
    updateMany: async () => ({ count: 0 }),
    deleteMany: async ({ where }) => { if (where.id) rows.delete(where.id); return {}; },
  } };
  const call = () => new Promise((resolve) => {
    const out = { headers: {} };
    const res = { statusCode: 200, set(k, v) { out.headers[k] = v; return res; }, status(c) { res.statusCode = c; out.status = c; return res; }, json(b) { out.body = b; resolve(out); return res; }, on() {} };
    const req = { method: 'POST', originalUrl: '/api/invoices/1/payments', body: { amount: 12 }, user: { id: 'u1' }, id: 'r1', get: (h) => (h === 'Idempotency-Key' ? 'key-12345678' : undefined) };
    requestKeys(req, res, () => { ran++; res.status(201).json({ id: 'payment-1' }); });
  });
  useKeyStore(store, { saveWait: 1 });
  try {
    const first = await call();
    assert.deepEqual({ status: first.status, body: first.body }, { status: 201, body: { id: 'payment-1' } });
    assert.equal(saveTries, 3, 'two failed saves, then one that held');
    assert.equal([...rows.values()][0].status, 'DONE', 'the answer is kept');
    const again = await call();
    assert.equal(ran, 1, 'the payment was taken once');
    assert.deepEqual({ status: again.status, body: again.body, replayed: again.headers['Idempotency-Replayed'] }, { status: 201, body: { id: 'payment-1' }, replayed: 'true' });
  } finally { useKeyStore(null); }
});
