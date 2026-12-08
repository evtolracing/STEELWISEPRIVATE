/**
 * Who may approve a credit memo request, by its amount.
 *
 * Every approver needs the right to issue credits (billing:credit); the server checks that before the
 * request reaches the route. On top of it, the amount decides the level:
 *
 *   Level 1   up to $1,000         anyone who may issue credits
 *   Level 2   up to $10,000        the credit manager, branch and operations managers, division directors and leadership
 *   Level 3   more than $10,000    the CFO, the executive, the tenant owner or the super admin
 *
 * Nobody approves a request they raised themselves.
 */
export const CREDIT_TIERS = [
  { tier: 1, upTo: 1000, label: 'Up to $1,000', who: 'anyone who may issue credits', roles: null },
  { tier: 2, upTo: 10000, label: '$1,000.01 to $10,000', who: 'the credit manager, a location or operations manager, a division director or leadership', roles: ['CREDIT_MANAGER', 'BRANCH_MANAGER', 'OPS_MANAGER', 'DIVISION_DIRECTOR', 'COO', 'CFO', 'EXECUTIVE', 'TENANT_OWNER', 'SUPER_ADMIN'] },
  { tier: 3, upTo: Infinity, label: 'More than $10,000', who: 'the CFO, the executive, the tenant owner or the super admin', roles: ['CFO', 'EXECUTIVE', 'TENANT_OWNER', 'SUPER_ADMIN'] },
];

export const CREDIT_REASONS = {
  PRICING_ERROR: 'Pricing error on the invoice',
  FREIGHT_ADJUSTMENT: 'Freight adjustment',
  QUALITY_CLAIM: 'Quality claim',
  SHORT_SHIPMENT: 'Short shipment',
  DAMAGED_IN_TRANSIT: 'Damaged in transit',
  LATE_DELIVERY: 'Late delivery allowance',
  GOODWILL: 'Goodwill',
  OTHER: 'Other',
};

export function tierFor(amount) {
  const a = Number(amount);
  return CREDIT_TIERS.find((t) => a <= t.upTo) || CREDIT_TIERS[CREDIT_TIERS.length - 1];
}

/** null when this person may approve this request, else the reason. */
export function approvalDenial({ amount, requesterId }, user) {
  if (!user) return 'Sign in to decide a credit request';
  if (requesterId && requesterId === user.id) return 'You raised this credit request. Someone else has to approve it.';
  const t = tierFor(amount);
  if (t.roles && !t.roles.includes(user.role)) return `A credit of this size (${t.label}) is approved by ${t.who}.`;
  return null;
}
