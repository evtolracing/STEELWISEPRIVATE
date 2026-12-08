/**
 * The customer a job is for, as the boards show it.
 *
 * A job made from an order has the order's customer. A job with no order (stock work, a demonstration job)
 * has none, and the boards used to print "Unknown" for it, which reads as a fault in the data. They now say
 * what is true: the name kept on the job when it was made, else that the job has no order.
 */
export const NO_ORDER = 'No order (stock job)';
export const NO_CUSTOMER = 'No customer on the order';

export function jobCustomerName(job) {
  const fromOrder = job?.order?.buyer?.name;
  if (fromOrder) return fromOrder;
  let kept = null;
  try { kept = JSON.parse(job?.notes || 'null')?.customerName; } catch { kept = null; }
  if (typeof kept === 'string' && kept.trim()) return kept.trim();
  return job?.orderId ? NO_CUSTOMER : NO_ORDER;
}
