/**
 * The screens the assistant can open for the person (owner, 2026-12-01: "pulling up orders and other
 * module function"). Opening a screen changes nothing: the app moves to that page, and the page's own
 * role checks still apply. A record page is only offered after the server has checked, as the person,
 * that they can read that record.
 *
 * Every path here must be a route in src/frontend/src/router/AppRouter.jsx (test/aiAssistantScreens.test.js checks).
 */

/** Pages for one record: {id} is the record id from a lookup. `api` is the read the person must be allowed. */
export const RECORD_SCREENS = {
  order: { path: '/orders/{id}', api: '/api/orders/{id}', label: 'the order' },
  job: { path: '/jobs/{id}', api: '/api/jobs/{id}', label: 'the job' },
  shipment: { path: '/shipping/{id}', api: '/api/shipments/{id}', label: 'the shipment' },
  heat: { path: '/heats/{id}', api: '/api/heats/{id}', label: 'the heat' },
};

/** Module screens, by the name the model uses. */
export const SCREENS = {
  dashboard: { path: '/', label: 'Dashboard' },
  ops_cockpit: { path: '/ops-cockpit', label: 'Ops Cockpit' },
  orders: { path: '/orders', label: 'Orders' },
  order_board: { path: '/order-board', label: 'Order Board' },
  order_intake: { path: '/orders/intake', label: 'Order Intake' },
  online_inbox: { path: '/orders/online-inbox', label: 'Online Orders Inbox' },
  credit_holds: { path: '/orders/credit-holds', label: 'Credit Holds' },
  invoices: { path: '/orders/invoices', label: 'Invoices' },
  returns: { path: '/orders/returns', label: 'Returns' },
  order_closeout: { path: '/orders/closeout', label: 'Order Closeout' },
  customers: { path: '/customers', label: 'Customers' },
  rfq_inbox: { path: '/sales/rfq-inbox', label: 'RFQ Inbox' },
  new_quote: { path: '/sales/quote/new', label: 'New Quote' },
  sales_dashboard: { path: '/sales/dashboard', label: 'Sales Dashboard' },
  pricing: { path: '/pricing', label: 'Pricing' },
  pos: { path: '/pos/retail', label: 'Point of Sale' },
  inventory: { path: '/inventory', label: 'Inventory' },
  purchase_orders: { path: '/purchase-orders', label: 'Purchase Orders' },
  receiving: { path: '/receiving', label: 'Receiving' },
  transfers: { path: '/transfers', label: 'Transfers' },
  heats: { path: '/heats', label: 'Heats and Mill Certs' },
  material_tracking: { path: '/material-tracking', label: 'Material Tracking' },
  production: { path: '/production', label: 'Production' },
  shop_floor: { path: '/production/shop-floor', label: 'Shop Floor' },
  schedule: { path: '/schedule', label: 'Schedule' },
  work_orders: { path: '/work-orders', label: 'Work Orders' },
  time_tracking: { path: '/time-tracking', label: 'Time Tracking' },
  shipping: { path: '/shipping', label: 'Shipping' },
  freight_planner: { path: '/freight/planner', label: 'Freight Planner' },
  freight_tracking: { path: '/freight/tracking', label: 'Freight Tracking' },
  dispatch: { path: '/logistics/dispatch', label: 'Dispatch' },
  quality: { path: '/production-quality/dashboard', label: 'Production Quality' },
  ncr: { path: '/production-quality/ncr', label: 'Nonconformance Reports' },
  customer_claims: { path: '/customer-quality/claims', label: 'Customer Claims' },
  supplier_quality: { path: '/sqm/scorecards', label: 'Supplier Scorecards' },
  maintenance: { path: '/maintenance/dashboard', label: 'Maintenance' },
  maintenance_work_orders: { path: '/maintenance/work-orders', label: 'Maintenance Work Orders' },
  assets: { path: '/maintenance/assets', label: 'Assets' },
  safety: { path: '/safety', label: 'Safety' },
  training: { path: '/training/dashboard', label: 'Training' },
  finance: { path: '/finance', label: 'Finance' },
  executive: { path: '/executive/cockpit', label: 'Executive Cockpit' },
  users: { path: '/admin/users', label: 'Users' },
  locations: { path: '/admin/locations', label: 'Locations' },
  audit_log: { path: '/admin/audit-log', label: 'Audit Log' },
  help: { path: '/help/manual', label: 'Help Manual' },
};

export const OPEN_SCREEN_TOOL = {
  type: 'function',
  function: {
    name: 'open_screen',
    description: 'Open a screen in SteelWise for the person, when they ask to open, pull up, show, go to or bring up a record or a module. Changes nothing. For one record (order, job, shipment, heat), give record and its id from a look_up first. For a module, give screen.',
    parameters: {
      type: 'object',
      properties: {
        record: { type: 'string', enum: Object.keys(RECORD_SCREENS), description: 'The kind of record to open.' },
        id: { type: 'string', description: 'The record id (not its number) from a look_up.' },
        screen: { type: 'string', enum: Object.keys(SCREENS), description: 'A module screen to open, when no single record is asked for.' },
      },
    },
  },
};

const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * Checks an open_screen call. `canRead(apiPath)` returns the HTTP status of reading that address as the
 * person. Returns { text (for the model), action? ({ type:'navigate', path, label }), refused? }.
 */
export async function openScreen(args, { canRead }) {
  if (args?.record) {
    const rec = Object.hasOwn(RECORD_SCREENS, args.record) ? RECORD_SCREENS[args.record] : null;
    if (!rec) return { text: JSON.stringify({ error: `There is no record screen called ${args.record}.` }) };
    const id = typeof args.id === 'string' ? args.id.trim() : '';
    if (!SAFE_ID.test(id)) return { text: JSON.stringify({ error: 'Give the record id from a look_up (not its number).' }) };
    const status = await canRead(rec.api.replace('{id}', encodeURIComponent(id)));
    if (status === 403) return { text: JSON.stringify({ notAllowed: true, reason: 'This person may not open that record.' }), refused: true };
    if (status !== 200) return { text: JSON.stringify({ error: 'No such record. Look it up first and use its id.' }) };
    const path = rec.path.replace('{id}', encodeURIComponent(id));
    return { text: JSON.stringify({ opened: true, what: rec.label, note: 'The screen is opening for the person now. Say in a few words what you opened.' }), action: { type: 'navigate', path, label: `Open ${rec.label.replace(/^the /, '')}` } };
  }
  const s = typeof args?.screen === 'string' && Object.hasOwn(SCREENS, args.screen) ? SCREENS[args.screen] : null;
  if (!s) return { text: JSON.stringify({ error: 'Name a record with its id, or a screen from the list.' }) };
  return { text: JSON.stringify({ opened: true, what: s.label, note: 'The screen is opening for the person now. Say in a few words what you opened.' }), action: { type: 'navigate', path: s.path, label: s.label } };
}
