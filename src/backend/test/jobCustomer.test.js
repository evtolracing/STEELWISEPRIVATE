import test from 'node:test';
import assert from 'node:assert/strict';
import { jobCustomerName, NO_ORDER, NO_CUSTOMER } from '../src/lib/jobCustomer.js';

// D-062: the boards printed "Unknown" as the customer of a job that has no order.
test('D-062: a job is shown with its real customer, or with what is true when it has none', () => {
  assert.equal(jobCustomerName({ orderId: 'o1', order: { buyer: { name: 'Maumee Valley Fabricators' } } }), 'Maumee Valley Fabricators');
  assert.equal(jobCustomerName({ orderId: null, order: null, notes: JSON.stringify({ customerName: 'Walk-in' }) }), 'Walk-in', 'the name kept on the job when it was made');
  assert.equal(jobCustomerName({ orderId: null, order: null, notes: 'plain text note' }), NO_ORDER);
  assert.equal(jobCustomerName({ orderId: null, order: null }), NO_ORDER);
  assert.equal(jobCustomerName({ orderId: 'o1', order: { buyer: null } }), NO_CUSTOMER);
  assert.equal(jobCustomerName(null), NO_ORDER);
  for (const j of [{}, { notes: '{"customerName":""}' }, { orderId: 'x', order: {} }]) assert.doesNotMatch(jobCustomerName(j), /Unknown/);
});
