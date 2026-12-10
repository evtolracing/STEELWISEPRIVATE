/**
 * The branch boundary (owner's decision 2 of 2026-11-13, finding B-003).
 *
 *   Staff see and change only the records of their own branches.
 *   Super admin and high-level management see every branch.
 *
 * A user's branches are the home branch plus any branches assigned in UserLocation
 * (that is how a regional manager gets a group of branches). The roles in
 * ALL_BRANCH_ROLES are not limited. Customer and partner logins are held to their
 * own account by lib/customerScope.js and are not limited by branch.
 *
 * The rule is enforced in one place, underneath every route: the database client
 * (lib/db.js) adds the branch to each read of a branch-owned record and refuses a
 * change to one outside the user's branches. A route does not have to remember it.
 *
 * Branch-owned records and where their branch comes from:
 *   Order            its selling branch (Order.locationId, filled from the user's home branch)
 *   OrderLine        its order
 *   Invoice, InvoiceLine, Payment   the order invoiced
 *   Inventory, Coil  the branch the stock is at
 *   Shipment, ShipmentItem          the branch it ships from
 *   Job              the branch of its order, of its plan, or of the work center it runs on
 *   WorkCenter       the branch of the work center
 *   DispatchJob, DispatchOperation   where the job is now, and every branch with a step of it or that it ships from
 *   WorkOrder        the branch its source stock item is at
 *   MaterialMovement the branch it left or the branch it arrived at
 *   StockTransfer    both branches see it; only the sending branch creates it, only the receiving branch receives it
 *   StockTransferLine its transfer
 *   RFQ, Quote       the branch of the person who entered it (locationId). One with no branch
 *                    (a request that came from the web store or a partner) is seen by every branch
 *   RFQLine, QuoteLine              its request or quote
 *   DropTag          its order
 *   Package          its order, or the branch it is standing at; one with neither is seen by every branch
 * Shared across branches: customers, products, grades, heats, prices, tax rates, users, documents
 * (a mill certificate follows the material from branch to branch).
 */
import { requestContext } from './requestContext.js';
import { EXTERNAL_ROLES } from './roleAccess.js';

export const ALL_BRANCH_ROLES = new Set([
  'SUPER_ADMIN', 'TENANT_OWNER', 'ADMIN',
  'EXECUTIVE', 'CFO', 'COO', 'CIO', 'DIVISION_DIRECTOR', 'OPS_MANAGER', 'SALES_DIRECTOR', 'CREDIT_MANAGER',
  'DATA_ANALYST', 'AUDITOR', 'INTEGRATION_ADMIN',
]);

/** null = every branch. Otherwise the list of branch ids this user is held to (possibly empty). */
export function branchesOf(user) {
  if (!user || EXTERNAL_ROLES.has(user.role)) return null;
  // Since the role matrix switchover the login carries its role's branch reach (middleware/auth.js);
  // ALL_BRANCH_ROLES is the built-in default and decides only where no reach was attached.
  if (user.branchScope ? user.branchScope === 'ALL' : ALL_BRANCH_ROLES.has(user.role)) return null;
  if (user.branchScope === 'OWN') return user.homeLocationId ? [user.homeLocationId] : [];
  const ids = new Set((user.userLocations || []).map((l) => l.locationId));
  if (user.homeLocationId) ids.add(user.homeLocationId);
  return [...ids];
}

/**
 * Whether this login may work at a branch, whichever branch is picked in the top bar. The top bar narrows
 * what a screen lists; a screen that names a branch the person works at (the branch a job is planned at)
 * is answered for that branch. A login held to other branches is not.
 */
export function mayWorkAt(user, locationId) {
  if (!user || !locationId || EXTERNAL_ROLES.has(user.role)) return false;
  const ids = branchesOf(user);
  return ids === null || ids.includes(String(locationId));
}

const direct = (field, moves = false) => ({ field, moves, where: (ids) => ({ [field]: { in: ids } }) });
const through = (where) => ({ where });
const orderIn = (ids) => ({ locationId: { in: ids } });
// Owned by a branch once someone has taken it; until then every branch sees it.
// The branch that makes a job (its plan's branch) sees it too, as well as the branch that sold it:
// an order sold at one branch and planned at another is real work for both.
const jobIn = (ids) => ({ OR: [
  { order: orderIn(ids) },
  { dispatchJob: { locationId: { in: ids } } },
  // A plan that crosses locations: every location with a step of the job, or where it ships from, sees it (lib/jobRouting.js).
  { dispatchJob: { operations: { some: { locationId: { in: ids } } } } },
  { dispatchJob: { shipFromLocationId: { in: ids } } },
  { workCenter: { locationId: { in: ids } } },
  { orderId: null, workCenterId: null, createdBy: { homeLocationId: { in: ids } } },
  // A job is also seen where its stock is cut: a work order's job belongs to the branch that holds the item.
  { coilWorkOrders: { some: { sourceCoil: { locationId: { in: ids } } } } },
] });
const ownOrUnassigned = (ids) => ({ OR: [{ locationId: { in: ids } }, { locationId: null }] });

export const BRANCH_OWNED = {
  Order: direct('locationId'),
  OrderLine: through((ids) => ({ order: orderIn(ids) })),
  Invoice: through((ids) => ({ order: orderIn(ids) })),
  InvoiceLine: through((ids) => ({ invoice: { order: orderIn(ids) } })),
  Payment: through((ids) => ({ invoice: { order: orderIn(ids) } })),
  // Stock moves to another branch by transfer, so a change of branch is not refused here.
  Inventory: direct('locationId', true),
  Coil: direct('locationId', true),
  // A shipment is seen by the branch it leaves from and by the branch that sold the order (Phase 8, N-002).
  // Only the branch it leaves from changes it: that is checked where shipments are changed (routes/shipments.js).
  Shipment: { field: 'fromLocationId', moves: false, where: (ids) => ({ OR: [{ fromLocationId: { in: ids } }, { order: { locationId: { in: ids } } }] }) },
  ShipmentItem: through((ids) => ({ shipment: { OR: [{ fromLocationId: { in: ids } }, { order: { locationId: { in: ids } } }] } })),
  // A print job is for one branch's printer; one with no branch on file is seen by every branch (Phase 8, N-015).
  PrintQueueJob: { field: 'locationId', moves: false, where: ownOrUnassigned },
  Job: through(jobIn),
  // An inspection belongs to its job's branch; recorded shop-floor time to its plan's branch (Phase 7).
  JobInspection: through((ids) => ({ job: jobIn(ids) })),
  // Shop-floor staff belong to their home branch; one with no branch on file is seen by every branch.
  Operator: through((ids) => ({ OR: [{ homeLocationId: { in: ids } }, { homeLocationId: null }] })),
  DispatchTimeLog: through((ids) => ({ dispatchOperation: { dispatchJob: { locationId: { in: ids } } } })),
  WorkOrder: through((ids) => ({ sourceCoil: { locationId: { in: ids } } })),
  // Production quality: an inspection or an NCR belongs to the branch of its machine, job or material;
  // one with no branch on file is seen by every branch.
  InspectionRecord: { field: 'locationId', moves: false, where: ownOrUnassigned },
  InspectionMeasurement: through((ids) => ({ record: ownOrUnassigned(ids) })),
  Nonconformance: { field: 'locationId', moves: false, where: ownOrUnassigned },
  // An SPC violation belongs to the branch of the inspection that broke the rule (2026-12-07).
  SpcViolation: through((ids) => ({ record: ownOrUnassigned(ids) })),
  WorkCenter: direct('locationId'),
  // A plan is seen where the job is, and by every location with a step of it or that it ships from (lib/jobRouting.js).
  DispatchJob: { field: 'locationId', moves: false, where: (ids) => ({ OR: [{ locationId: { in: ids } }, { operations: { some: { locationId: { in: ids } } } }, { shipFromLocationId: { in: ids } }] }) },
  DispatchOperation: through((ids) => ({ OR: [{ dispatchJob: { locationId: { in: ids } } }, { locationId: { in: ids } }] })),
  RFQ: { field: 'locationId', moves: false, where: ownOrUnassigned },
  RFQLine: through((ids) => ({ rfq: ownOrUnassigned(ids) })),
  Quote: { field: 'locationId', moves: false, where: ownOrUnassigned },
  QuoteLine: through((ids) => ({ quote: ownOrUnassigned(ids) })),
  DropTag: through((ids) => ({ order: orderIn(ids) })),
  Package: through((ids) => ({ OR: [
    { order: orderIn(ids) },
    { currentLocationId: { in: ids } },
    { orderId: null, currentLocationId: null },
  ] })),
  MaterialMovement: through((ids) => ({ OR: [{ fromLocationId: { in: ids } }, { toLocationId: { in: ids } }] })),
  // A transfer is seen by both branches. Only the sending branch may create one (Phase 6, G-007).
  StockTransfer: { field: 'fromLocationId', moves: false, where: (ids) => ({ OR: [{ fromLocationId: { in: ids } }, { toLocationId: { in: ids } }] }) },
  StockTransferLine: through((ids) => ({ transfer: { OR: [{ fromLocationId: { in: ids } }, { toLocationId: { in: ids } }] } })),
  // Safety records belong to the branch where they happened (safety module, 2026-12-01). A corrective
  // action with no branch (a company-wide management review action) is seen by every branch.
  SafetyIncident: direct('locationId'),
  SafetyInspection: direct('locationId'),
  SafetyPermit: direct('locationId'),
  SafetyObservation: direct('locationId'),
  SafetyWorkHours: direct('locationId'),
  SafetyCorrectiveAction: { field: 'locationId', moves: false, where: ownOrUnassigned },
};

const HOME_BRANCH_ON_CREATE = new Set(['Order', 'Quote', 'RFQ']);
const FILTERED = new Set(['findMany', 'findFirst', 'findFirstOrThrow', 'findUnique', 'findUniqueOrThrow', 'count', 'aggregate', 'groupBy', 'update', 'updateMany', 'delete', 'deleteMany', 'upsert']);

export class OutsideBranch extends Error {
  constructor(message) { super(message); this.name = 'OutsideBranch'; this.status = 403; }
}

/**
 * Returns the arguments to run the query with. Pure: the same inputs give the same output.
 *   scope: { branches: string[] | null, home: string | null, bypass: number } or undefined (no request).
 */
export function scopedArgs(model, operation, args, scope) {
  const rule = BRANCH_OWNED[model];
  if (!rule || !scope) return args;
  // A new order, quote or request belongs to the branch of the person entering it unless the route named one.
  if (HOME_BRANCH_ON_CREATE.has(model) && operation === 'create' && scope.home && args?.data && args.data.locationId === undefined && args.data.location === undefined) {
    args = { ...args, data: { ...args.data, locationId: scope.home } };
  }
  if (scope.branches === null || scope.bypass > 0) return args;
  const ids = scope.branches;
  if (operation === 'create' || operation === 'createMany' || operation === 'upsert') {
    if (rule.field) {
      const rows = operation === 'upsert' ? [args.create] : [].concat(args?.data || []);
      for (const row of rows) {
        const to = row?.[rule.field];
        if (to !== undefined && to !== null && !ids.includes(to)) throw new OutsideBranch('That record belongs to another location.');
      }
    }
    if (operation !== 'upsert') return args;
  }
  // An order or shipment cannot be handed to a branch the user is not in.
  if ((operation === 'update' || operation === 'updateMany') && rule.field && !rule.moves) {
    const to = args?.data?.[rule.field];
    const value = to && typeof to === 'object' ? to.set : to;
    if (value !== undefined && value !== null && !ids.includes(value)) throw new OutsideBranch('That record belongs to another location.');
  }
  if (!FILTERED.has(operation)) return args;
  return { ...args, where: { ...(args?.where || {}), AND: [].concat(args?.where?.AND || [], rule.where(ids)) } };
}

export const currentScope = () => requestContext.getStore()?.branchScope;

/**
 * Called once per request, after sign-in. `view` (lib/viewScope.js) narrows the user's branches to
 * the branch picked in the top bar; without it the user's own branches apply.
 */
export function setBranchScope(user, view) {
  const store = requestContext.getStore();
  if (!store) return;
  store.branchScope = view
    ? { branches: view.branches, home: view.home, bypass: 0 }
    : { branches: branchesOf(user), home: user?.homeLocationId || null, bypass: 0 };
}

/**
 * Runs one deliberate step across branches: the receiving side of a transfer, where the
 * sender has already been checked against their own branch, and the few other steps that are the
 * company's and not one branch's (numbering, the ledger, closing an order out). Counting available
 * stock per branch to suggest where an order is best filled (routes/ecom.js) is one of them: counts
 * only, no stock record of another branch leaves the server. Use it for nothing a person could browse.
 */
export async function acrossBranches(work) {
  const scope = currentScope();
  if (!scope) return work();
  scope.bypass += 1;
  try { return await work(); } finally { scope.bypass -= 1; }
}
