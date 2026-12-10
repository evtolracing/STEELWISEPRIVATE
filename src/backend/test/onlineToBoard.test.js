// Owner, 2026-12-01: accepted web orders did not reach the Order Board. Accepting now makes the work orders;
// an accepted order without them says so in the inbox, which offers the step it missed.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { boardState } from '../src/routes/onlineOrders.js';
import { acceptMessage, BOARD_STATE } from '../../frontend/src/pages/Orders/onlineInbox.js';

test('where an accepted web order stands on its way to the Order Board', () => {
  const acc = { status: 'ACCEPTED', internalOrderId: 'o1' };
  assert.equal(boardState(acc, { jobs: 2, orderStatus: 'CONFIRMED' }), 'on-board');
  assert.equal(boardState(acc, { jobs: 0, orderStatus: 'PENDING' }), 'needs-work-orders');
  assert.equal(boardState(acc, { jobs: 0, orderStatus: 'CONFIRMED' }), 'needs-work-orders');
  assert.equal(boardState(acc, { jobs: 0, orderStatus: 'HOLD' }), 'credit-hold');
  assert.equal(boardState(acc, { jobs: 0, orderStatus: 'SHIPPED' }), null);
  assert.equal(boardState(acc, { jobs: 0, orderStatus: 'CANCELLED' }), null);
  assert.equal(boardState({ status: 'NEEDS_REVIEW' }, { jobs: 0 }), null);
  assert.equal(boardState({ status: 'ACCEPTED' }, { jobs: 0, orderStatus: 'PENDING' }), null);
  for (const s of ['on-board', 'needs-work-orders', 'credit-hold']) assert.ok(BOARD_STATE[s]);
});

test('accepting says where the order went', () => {
  assert.match(acceptMessage({ internalOrderNumber: 'SO-00100', workOrders: [{}, {}] }).text, /SO-00100 was created\. 2 work orders are under New Orders on the Order Board/);
  assert.match(acceptMessage({ internalOrderNumber: 'SO-00100', workOrders: [{}] }).text, /1 work order is under New Orders/);
  const hold = acceptMessage({ internalOrderNumber: 'SO-00101', creditHold: {}, warning: 'Over the limit.' });
  assert.equal(hold.severity, 'warning');
  assert.match(hold.text, /credit hold\. Over the limit/);
  const failed = acceptMessage({ internalOrderNumber: 'SO-00102', workOrdersError: 'No lines' });
  assert.equal(failed.severity, 'warning');
  assert.match(failed.text, /Put on the Order Board/);
});

test('the accept route makes the work orders unless the order waits on credit hold', () => {
  const src = fs.readFileSync(new URL('../src/routes/onlineOrders.js', import.meta.url), 'utf8');
  // The accept button and the bulk accept share acceptOnline (OB-004); the bulk accept makes the work orders itself.
  const accept = src.slice(src.indexOf('export async function acceptOnline('), src.indexOf("router.post('/:id/work-orders'"));
  // The credit check has just passed in this request, so the work orders are made without running it again (D-064).
  assert.match(accept, /if \(!gate\.creditHold && workOrders\) \{\s*try \{ made = await workOrdersFor\(order\.id, user, \{ creditChecked: true \}\)/);
  assert.match(src, /router\.post\('\/:id\/accept', async \(req, res\) => \{\s*try \{\s*const out = await acceptOnline\(req\.params\.id, req\.body \|\| \{\}, req\.user\);/);
});

test('an accepted web order belongs to a branch: the one named, else the accepting person\'s', () => {
  const src = fs.readFileSync(new URL('../src/routes/onlineOrders.js', import.meta.url), 'utf8');
  // The accepting person's branch is read together with the other checks (D-064); it is still used only when no branch is named.
  assert.match(src, /locationId \? null : sellingBranch\(user, null\),/);
  assert.match(src, /const branchId = locationId \? String\(locationId\) : homeBranch\?\.id \|\| null;/);
  assert.match(src, /\.\.\.\(branchId && \{ locationId: branchId \}\)/);
});
