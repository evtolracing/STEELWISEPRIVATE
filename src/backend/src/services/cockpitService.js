/**
 * Executive cockpit: every figure is worked out from the company's own records at the moment it is asked for.
 *
 *  - Bookings: sales orders entered (not cancelled), by order date.
 *  - Sales: invoices issued less credit memos issued, by invoice date, before tax and freight.
 *  - Cash: customer payments received (credits applied to an invoice are not cash).
 *  - Margin: invoiced sales less the cost of what was sold. The cost of an invoice is what its shipment's
 *    stock cost when it left (the SHIP movements' unit cost); where a shipment carries no cost, the line is
 *    costed at the product's average stock cost today. Sales whose cost is unknown are left out of the
 *    margin percent and the share that could be costed is reported with it.
 *  - On-time delivery: shipments delivered in the last 30 days, on time when delivered by the end of the
 *    promised day (the order's promised date, else its required date, else the shipment's planned date).
 *  - Backlog and work in progress: open sales orders (what is still to ship, valued at the order price), jobs
 *    and coil work orders by status.
 *  - Inventory: stock on hand at its cost (average cost, else unit cost, else the item's cost). Turns are the
 *    cost of what was sold in the last 90 days (costed as for margin), annualised, over the stock value today.
 *  - Receivables: open invoices less what was paid or credited, aged by days past due.
 *  - Throughput: jobs finished in the last 7 days by work center, their output weight, and the time the
 *    shop floor logged on each work center.
 *  - Safety: days since the last OSHA-recordable incident when incidents are on file; open incidents,
 *    stop-work orders and stock on quality hold.
 *
 * Every query goes through the branch-scoped database client, so a manager held to some branches sees
 * those branches only, and the branch picked in the top bar narrows it further.
 */
import prisma from '../lib/db.js';

const DAY = 86_400_000;
const num = (v) => (v == null ? 0 : Number(v));
const round = (v, d = 0) => { const f = 10 ** d; return Math.round((Number(v) || 0) * f) / f; };
const pct = (part, whole, d = 1) => (whole ? round((part / whole) * 100, d) : null);
const change = (now, before) => (before ? round(((now - before) / Math.abs(before)) * 100, 1) : null);
const startOfDay = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
const endOfDay = (d) => { const x = new Date(d); x.setHours(23, 59, 59, 999); return x; };
const monthStart = (d) => new Date(d.getFullYear(), d.getMonth(), 1);
const weekStart = (d) => { const x = startOfDay(d); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; };
const LIVE_INVOICE = { notIn: ['DRAFT', 'CANCELLED'] };
const OPEN_SO = ['PENDING', 'CONFIRMED', 'PARTIAL', 'HOLD'];
const unitKey = (u) => String(u || 'LB').toUpperCase().replace(/S$/, '').replace(/^POUND$/, 'LB').replace(/^PIECE$|^PC$/, 'EA');

let testDb = null;
/** For tests: the cockpit reads the given store instead of the database (null puts the database back). */
export const useCockpitDb = (store) => { testDb = store || null; };

function requireDb() {
  if (testDb) return testDb;
  if (!prisma) throw new Error('Database is not configured');
  return prisma;
}

/** The value of what is still to ship on an order line, at its order price. */
export function openLineValue(line) {
  const ordered = num(line.qtyOrdered);
  const open = Math.max(ordered - num(line.qtyShipped), 0);
  if (!ordered || !open) return 0;
  const ext = line.extendedPrice != null ? num(line.extendedPrice) : null;
  if (ext != null) return (ext * open) / ordered;
  return 0;
}

/** Order value: its total, else its subtotal, else the sum of its lines. */
export function orderValue(order) {
  if (order.totalAmount != null) return num(order.totalAmount);
  if (order.subtotal != null) return num(order.subtotal);
  return (order.lines || []).reduce((s, l) => s + num(l.extendedPrice), 0);
}

/** Age buckets for an open balance, by days past its due date. */
export function agingBucket(dueDate, asOf) {
  if (!dueDate) return 'current';
  const days = Math.floor((startOfDay(asOf) - startOfDay(dueDate)) / DAY);
  if (days <= 0) return 'current';
  if (days <= 30) return 'd1_30';
  if (days <= 60) return 'd31_60';
  if (days <= 90) return 'd61_90';
  return 'd90plus';
}

/** On time when delivered by the end of the promised day. */
export function deliveredOnTime(shipment) {
  const promised = shipment.order?.promisedDate || shipment.order?.requiredDate || shipment.scheduledDate;
  if (!promised || !shipment.deliveredAt) return null;
  return new Date(shipment.deliveredAt) <= endOfDay(promised);
}

// ── Bookings, sales and cash ────────────────────────────────────────────────────────────────────

async function bookingsAndSales(db, now) {
  const mStart = monthStart(now);
  const dayOfMonth = now.getDate();
  const prevStart = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const prevSameDay = new Date(prevStart); prevSameDay.setDate(Math.min(dayOfMonth, new Date(now.getFullYear(), now.getMonth(), 0).getDate())); prevSameDay.setHours(now.getHours(), now.getMinutes(), 0, 0);
  const since = weekStart(new Date(now.getTime() - 12 * 7 * DAY));

  const [orders, invoices, payments] = await Promise.all([
    // The lines are read only for orders that carry no total of their own (orderValue falls back to them);
    // reading every line of every order was a third of this tile's time at volume.
    db.order.findMany({ where: { orderType: 'SO', status: { not: 'CANCELLED' }, orderDate: { gte: since < prevStart ? since : prevStart } }, select: { id: true, orderDate: true, totalAmount: true, subtotal: true } })
      .then(async (rows) => {
        const bare = rows.filter((o) => o.totalAmount == null && o.subtotal == null).map((o) => o.id);
        if (!bare.length) return rows;
        const lines = await db.orderLine.findMany({ where: { orderId: { in: bare } }, select: { orderId: true, extendedPrice: true } });
        const byOrder = new Map();
        for (const l of lines) { if (!byOrder.has(l.orderId)) byOrder.set(l.orderId, []); byOrder.get(l.orderId).push(l); }
        return rows.map((o) => (byOrder.has(o.id) ? { ...o, lines: byOrder.get(o.id) } : o));
      }),
    db.invoice.findMany({ where: { status: LIVE_INVOICE, invoiceDate: { gte: since < prevStart ? since : prevStart } }, select: { invoiceDate: true, subtotal: true, kind: true } }),
    db.payment.findMany({ where: { paymentDate: { gte: prevStart }, amount: { gt: 0 }, NOT: { paymentMethod: 'CREDIT' }, invoice: { kind: 'INVOICE' } }, select: { amount: true, paymentDate: true } }),
  ]);
  const sum = (rows, from, to, val, field) => rows.filter((r) => r[field] >= from && r[field] <= to).reduce((s, r) => s + val(r), 0);
  const mtdBookings = sum(orders, mStart, now, orderValue, 'orderDate');
  const priorBookings = sum(orders, prevStart, prevSameDay, orderValue, 'orderDate');
  const mtdSales = sum(invoices, mStart, now, (r) => num(r.subtotal), 'invoiceDate');
  const priorSales = sum(invoices, prevStart, prevSameDay, (r) => num(r.subtotal), 'invoiceDate');
  const mtdCash = sum(payments, mStart, now, (r) => num(r.amount), 'paymentDate');

  const weekly = [];
  for (let w = weekStart(since); w <= now; w = new Date(w.getTime() + 7 * DAY)) {
    const end = new Date(w.getTime() + 7 * DAY - 1);
    weekly.push({ weekStart: w.toISOString().slice(0, 10), bookings: round(sum(orders, w, end, orderValue, 'orderDate')), sales: round(sum(invoices, w, end, (r) => num(r.subtotal), 'invoiceDate')) });
  }
  return {
    mtdBookings: round(mtdBookings),
    mtdOrders: orders.filter((o) => o.orderDate >= mStart).length,
    priorMtdBookings: round(priorBookings),
    bookingsChangePct: change(mtdBookings, priorBookings),
    mtdSales: round(mtdSales),
    priorMtdSales: round(priorSales),
    salesChangePct: change(mtdSales, priorSales),
    mtdCashCollected: round(mtdCash),
    bookToBill: mtdSales ? round(mtdBookings / mtdSales, 2) : null,
    weekly,
  };
}

/**
 * Every stock item with something on hand, read once. The margin tile (cost per product) and the inventory tile
 * (value, holds, slow stock) both work from these rows; they used to read the table once each.
 */
async function stockRows(db) {
  // Three plain reads put together here. Asking for the branch and the stock item inside the one read made it
  // three times as slow at volume (measured 69 ms against 24 ms for 1,400 rows).
  const rows = await db.inventory.findMany({
    where: { qtyOnHand: { gt: 0 } },
    select: { qtyOnHand: true, qtyOnHold: true, unit: true, unitCost: true, avgCost: true, lastMovement: true, createdAt: true, locationId: true, coilId: true },
  });
  const ids = (key) => [...new Set(rows.map((r) => r[key]).filter(Boolean))];
  const [locations, coils] = await Promise.all([
    ids('locationId').length ? db.location.findMany({ where: { id: { in: ids('locationId') } }, select: { id: true, code: true, name: true } }) : [],
    ids('coilId').length ? db.coil.findMany({ where: { id: { in: ids('coilId') } }, select: { id: true, productId: true, unitCost: true } }) : [],
  ]);
  const locationOf = new Map(locations.map((l) => [l.id, { code: l.code, name: l.name }]));
  const coilOf = new Map(coils.map((c) => [c.id, { productId: c.productId, unitCost: c.unitCost }]));
  return rows.map(({ locationId, coilId, ...r }) => ({ ...r, location: locationOf.get(locationId) || null, coil: coilOf.get(coilId) || null }));
}

// ── Margin ──────────────────────────────────────────────────────────────────────────────────────

/** Average stock cost per unit of each product today, weighted by quantity on hand. */
async function productCosts(db, given) {
  const rows = given || await stockRows(db);
  const acc = new Map();
  for (const r of rows) {
    const cost = r.avgCost ?? r.unitCost ?? r.coil?.unitCost;
    const pid = r.coil?.productId;
    if (cost == null || !pid) continue;
    const key = `${pid}|${unitKey(r.unit)}`;
    const a = acc.get(key) || { qty: 0, value: 0 };
    a.qty += num(r.qtyOnHand); a.value += num(r.qtyOnHand) * num(cost);
    acc.set(key, a);
  }
  return new Map([...acc].map(([k, a]) => [k, a.qty ? a.value / a.qty : null]));
}

export function marginFrom({ revenue, costedRevenue, cost }) {
  return {
    revenue: round(revenue),
    costedRevenue: round(costedRevenue),
    cost: round(cost),
    grossMargin: round(costedRevenue - cost),
    marginPct: costedRevenue > 0 ? round(((costedRevenue - cost) / costedRevenue) * 100, 1) : null,
    coveragePct: revenue > 0 ? round((costedRevenue / revenue) * 100, 0) : null,
  };
}

/** An invoice whose cost is the cost of the shipment it bills: every movement of that shipment has a cost. */
export const costedByShipment = (inv, shipCost, shipUncosted) => inv.kind === 'INVOICE' && Boolean(inv.shipmentId) && shipCost.has(inv.shipmentId) && !shipUncosted.has(inv.shipmentId);

/** The live invoices of a span of days with the cost of what each one shipped, read once. */
async function invoicedBetween(db, from, to) {
  const invoices = await db.invoice.findMany({
    where: { status: LIVE_INVOICE, invoiceDate: { gte: from, lte: to } },
    select: {
      id: true, kind: true, subtotal: true, shipmentId: true, orderId: true, invoiceDate: true,
    },
  });
  const shipmentIds = invoices.map((i) => i.shipmentId).filter(Boolean);
  const moves = shipmentIds.length ? await db.materialMovement.findMany({
    where: { movementType: 'SHIP', shipmentId: { in: shipmentIds } },
    select: { shipmentId: true, qtyMoved: true, unitCost: true },
  }) : [];
  const shipCost = new Map();
  const shipUncosted = new Set();
  for (const m of moves) {
    if (m.unitCost == null) { shipUncosted.add(m.shipmentId); continue; }
    shipCost.set(m.shipmentId, (shipCost.get(m.shipmentId) || 0) + num(m.qtyMoved) * num(m.unitCost));
  }
  // The lines are needed only where the cost of the shipment itself cannot be used (no shipment, a shipment
  // with an uncosted movement, a credit memo). Most invoices are costed by their shipment, so their lines
  // are not read at all: reading every line was most of the margin tile's time at volume.
  const byLines = invoices.filter((i) => !costedByShipment(i, shipCost, shipUncosted)).map((i) => i.id);
  const lines = byLines.length ? await db.invoiceLine.findMany({
    where: { invoiceId: { in: byLines } },
    select: { invoiceId: true, quantity: true, unit: true, extendedPrice: true, orderLine: { select: { productId: true } } },
  }) : [];
  const linesOf = new Map();
  for (const l of lines) { if (!linesOf.has(l.invoiceId)) linesOf.set(l.invoiceId, []); linesOf.get(l.invoiceId).push(l); }
  for (const inv of invoices) inv.lines = linesOf.get(inv.id) || [];
  return { from, to, invoices, shipCost, shipUncosted };
}

/** Margin of the invoices dated from..to. `loaded` is a span already read that covers those days; without it the days are read. */
async function marginBetween(db, from, to, costs, loaded) {
  const covers = loaded && loaded.from <= from && loaded.to >= to;
  const { invoices, shipCost, shipUncosted } = covers ? loaded : await invoicedBetween(db, from, to);
  let revenue = 0; let costedRevenue = 0; let cost = 0;
  for (const inv of invoices) {
    if (covers && (inv.invoiceDate < from || inv.invoiceDate > to)) continue;
    const sign = inv.kind === 'CREDIT' ? -1 : 1;
    const sub = num(inv.subtotal); // credit memos are already negative
    revenue += sub;
    if (costedByShipment(inv, shipCost, shipUncosted)) {
      costedRevenue += sub; cost += shipCost.get(inv.shipmentId);
      continue;
    }
    for (const l of inv.lines) {
      const pid = l.orderLine?.productId;
      const unitCost = pid ? costs.get(`${pid}|${unitKey(l.unit)}`) : null;
      if (unitCost == null) continue;
      costedRevenue += num(l.extendedPrice);
      cost += sign * Math.abs(num(l.quantity)) * unitCost;
    }
  }
  return marginFrom({ revenue, costedRevenue, cost });
}

/** The days the margin and inventory tiles need invoices for: this month, last month and the last 90 days. */
function marginSpan(now) {
  const prevStart = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const ninety = new Date(now.getTime() - 90 * DAY);
  return { from: prevStart < ninety ? prevStart : ninety, to: now };
}

async function margin(db, now, costs, last90Given, loadedGiven) {
  const mStart = monthStart(now);
  const prevStart = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const span = marginSpan(now);
  const loaded = loadedGiven || await invoicedBetween(db, span.from, span.to);
  const [mtd, prior, last90] = await Promise.all([
    marginBetween(db, mStart, now, costs, loaded),
    marginBetween(db, prevStart, new Date(mStart.getTime() - 1), costs, loaded),
    last90Given || marginBetween(db, new Date(now.getTime() - 90 * DAY), now, costs, loaded),
  ]);
  return {
    ...mtd,
    priorMonthMarginPct: prior.marginPct,
    last90MarginPct: last90.marginPct,
    changePts: mtd.marginPct != null && prior.marginPct != null ? round(mtd.marginPct - prior.marginPct, 1) : null,
    basis: 'Invoiced sales less credits, before tax and freight, against the stock cost of what shipped.',
  };
}

// ── Service: on-time delivery and orders at risk ────────────────────────────────────────────────

async function service(db, now) {
  const since = new Date(now.getTime() - 30 * DAY);
  const prevSince = new Date(now.getTime() - 60 * DAY);
  const todayStart = startOfDay(now);
  const todayEnd = endOfDay(now);
  const in2Days = endOfDay(new Date(now.getTime() + 2 * DAY));
  const [delivered, shippingToday, openOrders] = await Promise.all([
    db.shipment.findMany({
      where: { status: 'DELIVERED', deliveredAt: { gte: prevSince, lte: now } },
      select: { deliveredAt: true, scheduledDate: true, order: { select: { promisedDate: true, requiredDate: true } } },
    }),
    db.shipment.count({ where: { status: { in: ['PENDING', 'LOADING', 'IN_TRANSIT'] }, scheduledDate: { gte: todayStart, lte: todayEnd } } }),
    db.order.findMany({
      where: { orderType: 'SO', status: { in: OPEN_SO } },
      select: {
        id: true, orderNumber: true, promisedDate: true, requiredDate: true, buyer: { select: { name: true } },
        lines: { select: { qtyOrdered: true, qtyShipped: true, extendedPrice: true, lineStatus: true } },
      },
    }),
  ]);
  const judge = (rows) => {
    let onTime = 0; let counted = 0;
    for (const s of rows) { const ok = deliveredOnTime(s); if (ok === null) continue; counted += 1; if (ok) onTime += 1; }
    return { counted, onTime };
  };
  const cur = judge(delivered.filter((s) => s.deliveredAt >= since));
  const prev = judge(delivered.filter((s) => s.deliveredAt < since));
  const late = []; const atRisk = [];
  for (const o of openOrders) {
    const due = o.promisedDate || o.requiredDate;
    const open = o.lines.filter((l) => l.lineStatus !== 'CANCELLED').reduce((s, l) => s + openLineValue(l), 0);
    if (!due || open <= 0) continue;
    const row = { orderId: o.id, orderNumber: o.orderNumber, customer: o.buyer?.name || null, due: due.toISOString().slice(0, 10), openValue: round(open, 2) };
    if (endOfDay(due) < now) late.push({ ...row, daysLate: Math.floor((startOfDay(now) - startOfDay(due)) / DAY) });
    else if (due <= in2Days) atRisk.push(row);
  }
  late.sort((a, b) => b.daysLate - a.daysLate);
  const onTimePct = pct(cur.onTime, cur.counted);
  const prevPct = pct(prev.onTime, prev.counted);
  return {
    deliveredLast30: cur.counted,
    onTimeLast30: cur.onTime,
    onTimePct,
    priorOnTimePct: prevPct,
    changePts: onTimePct != null && prevPct != null ? round(onTimePct - prevPct, 1) : null,
    shippingToday,
    lateCount: late.length,
    dueSoonCount: atRisk.length,
    valueLate: round(late.reduce((s, r) => s + r.openValue, 0)),
    valueDueSoon: round(atRisk.reduce((s, r) => s + r.openValue, 0)),
    late: late.slice(0, 8),
    dueSoon: atRisk.slice(0, 8),
  };
}

// ── Backlog and work in progress ────────────────────────────────────────────────────────────────

const JOB_WIP = ['SCHEDULED', 'IN_PROCESS', 'WAITING_QC', 'PACKAGING', 'READY_TO_SHIP', 'ON_HOLD'];
const WO_WIP = ['DRAFT', 'READY', 'IN_PROGRESS', 'QC_HOLD'];

async function backlog(db, now) {
  const [openOrders, jobs, workOrders] = await Promise.all([
    db.order.findMany({
      where: { orderType: 'SO', status: { in: OPEN_SO } },
      select: { orderDate: true, status: true, lines: { select: { qtyOrdered: true, qtyShipped: true, extendedPrice: true, lineStatus: true } } },
    }),
    db.job.groupBy({ by: ['status'], _count: { _all: true }, where: { status: { in: JOB_WIP } } }),
    db.workOrder.groupBy({ by: ['status'], _count: { _all: true }, where: { status: { in: WO_WIP } } }),
  ]);
  let value = 0; let oldest = null; let orders = 0; let onHold = 0;
  for (const o of openOrders) {
    const v = o.lines.filter((l) => l.lineStatus !== 'CANCELLED').reduce((s, l) => s + openLineValue(l), 0);
    if (v <= 0) continue;
    orders += 1; value += v;
    if (o.status === 'HOLD') onHold += 1;
    if (!oldest || o.orderDate < oldest) oldest = o.orderDate;
  }
  const jobsByStatus = Object.fromEntries(JOB_WIP.map((s) => [s, 0]));
  for (const j of jobs) jobsByStatus[j.status] = j._count._all;
  const workOrdersByStatus = Object.fromEntries(WO_WIP.map((s) => [s, 0]));
  for (const w of workOrders) workOrdersByStatus[w.status] = w._count._all;
  return {
    openOrders: orders,
    ordersOnHold: onHold,
    backlogValue: round(value),
    oldestOpenDays: oldest ? Math.floor((now - oldest) / DAY) : null,
    jobsByStatus,
    wipJobs: Object.values(jobsByStatus).reduce((a, b) => a + b, 0),
    workOrdersByStatus,
    wipWorkOrders: Object.values(workOrdersByStatus).reduce((a, b) => a + b, 0),
  };
}

// ── Inventory value and turns ───────────────────────────────────────────────────────────────────

async function inventory(db, now, last90, given) {
  const slowBefore = new Date(now.getTime() - 90 * DAY);
  const rows = given || await stockRows(db);
  let value = 0; let held = 0; let slow = 0; let uncosted = 0;
  const byBranch = new Map();
  for (const r of rows) {
    const cost = r.avgCost ?? r.unitCost ?? r.coil?.unitCost;
    if (cost == null) { uncosted += 1; continue; }
    const v = num(r.qtyOnHand) * num(cost);
    value += v;
    held += num(r.qtyOnHold) * num(cost);
    if ((r.lastMovement || r.createdAt) < slowBefore) slow += v;
    const key = r.location?.code || 'none';
    const b = byBranch.get(key) || { code: key, name: r.location?.name || null, value: 0 };
    b.value += v; byBranch.set(key, b);
  }
  // The cost of what was sold, scaled up to all sales when only part of them could be costed.
  const cover = last90.revenue > 0 && last90.costedRevenue > 0 ? last90.revenue / last90.costedRevenue : 0;
  const cogs90 = last90.cost * cover;
  const turns = value > 0 && cogs90 > 0 ? round((cogs90 * (365 / 90)) / value, 1) : null;
  return {
    stockItems: rows.length,
    uncostedItems: uncosted,
    totalValue: round(value),
    onHoldValue: round(held),
    slowMovingValue: round(slow),
    slowMovingPct: pct(slow, value, 0),
    cogsLast90: round(cogs90),
    cogsCoveragePct: last90.coveragePct,
    turns,
    daysOnHand: turns ? Math.round(365 / turns) : null,
    byBranch: [...byBranch.values()].map((b) => ({ ...b, value: round(b.value) })).sort((a, b) => b.value - a.value).slice(0, 8),
  };
}

// ── Receivables ─────────────────────────────────────────────────────────────────────────────────

async function receivables(db, now) {
  const [open, sales90] = await Promise.all([
    db.invoice.findMany({
      where: { kind: 'INVOICE', status: { in: ['SENT', 'PARTIAL', 'OVERDUE'] } },
      select: { id: true, invoiceNumber: true, dueDate: true, totalAmount: true, paidAmount: true, order: { select: { buyer: { select: { name: true } } } } },
    }),
    db.invoice.aggregate({ _sum: { totalAmount: true }, where: { status: LIVE_INVOICE, invoiceDate: { gte: new Date(now.getTime() - 90 * DAY) } } }),
  ]);
  const buckets = { current: 0, d1_30: 0, d31_60: 0, d61_90: 0, d90plus: 0 };
  const overdue = [];
  let total = 0;
  for (const inv of open) {
    const bal = num(inv.totalAmount) - num(inv.paidAmount);
    if (bal <= 0.005) continue;
    total += bal;
    const b = agingBucket(inv.dueDate, now);
    buckets[b] += bal;
    if (b !== 'current') overdue.push({ invoiceId: inv.id, invoiceNumber: inv.invoiceNumber, customer: inv.order?.buyer?.name || null, balance: round(bal, 2), daysPastDue: Math.floor((startOfDay(now) - startOfDay(inv.dueDate)) / DAY) });
  }
  overdue.sort((a, b) => b.balance - a.balance);
  const daily = num(sales90._sum.totalAmount) / 90;
  const pastDue = total - buckets.current;
  return {
    totalOpen: round(total),
    buckets: Object.fromEntries(Object.entries(buckets).map(([k, v]) => [k, round(v)])),
    pastDue: round(pastDue),
    pastDuePct: pct(pastDue, total, 0),
    dso: daily > 0 ? Math.round(total / daily) : null,
    topOverdue: overdue.slice(0, 6),
  };
}

// ── Throughput by work center ───────────────────────────────────────────────────────────────────

async function throughput(db, now, days = 7) {
  const since = new Date(now.getTime() - days * DAY);
  const [centers, jobs, logs] = await Promise.all([
    db.workCenter.findMany({ where: { isActive: true }, select: { id: true, code: true, name: true, capacity: true, location: { select: { name: true } } } }),
    db.job.findMany({ where: { actualEnd: { gte: since, lte: now }, workCenterId: { not: null }, status: { not: 'CANCELLED' } }, select: { workCenterId: true, outputWeightLb: true, inputWeightLb: true, scrapWeightLb: true } }),
    db.dispatchTimeLog.findMany({ where: { workCenterId: { not: null }, startAt: { lte: now }, OR: [{ endAt: null }, { endAt: { gte: since } }] }, select: { workCenterId: true, startAt: true, endAt: true, status: true } }),
  ]);
  const by = new Map(centers.map((c) => [c.id, { workCenterId: c.id, code: c.code, name: c.name, branch: c.location?.name || null, jobsCompleted: 0, outputLb: 0, scrapLb: 0, hoursRun: 0, hoursPerDay: num(c.capacity?.hoursPerDay) || 8 }]));
  for (const j of jobs) {
    const w = by.get(j.workCenterId); if (!w) continue;
    w.jobsCompleted += 1; w.outputLb += num(j.outputWeightLb); w.scrapLb += num(j.scrapWeightLb);
  }
  for (const l of logs) {
    const w = by.get(l.workCenterId); if (!w) continue;
    const start = Math.max(l.startAt.getTime(), since.getTime());
    const end = Math.min((l.endAt || now).getTime(), now.getTime());
    if (end > start) w.hoursRun += (end - start) / 3_600_000;
  }
  const workDays = Math.max(1, Math.round((days * 5) / 7));
  const rows = [...by.values()]
    .filter((w) => w.jobsCompleted || w.hoursRun)
    .map((w) => ({ ...w, outputLb: round(w.outputLb), scrapLb: round(w.scrapLb), hoursRun: round(w.hoursRun, 1), utilizationPct: w.hoursRun ? Math.min(100, round((w.hoursRun / (w.hoursPerDay * workDays)) * 100, 0)) : null }))
    .sort((a, b) => b.outputLb - a.outputLb || b.jobsCompleted - a.jobsCompleted);
  return {
    periodDays: days,
    activeWorkCenters: centers.length,
    workCentersWithOutput: rows.length,
    jobsCompleted: rows.reduce((s, r) => s + r.jobsCompleted, 0),
    outputLb: round(rows.reduce((s, r) => s + r.outputLb, 0)),
    hoursLogged: round(rows.reduce((s, r) => s + r.hoursRun, 0), 1),
    byWorkCenter: rows.slice(0, 12),
  };
}

// ── Safety and quality ──────────────────────────────────────────────────────────────────────────

async function safety(db, now) {
  const [incidents, lastRecordable, openIncidents, stopWork, holds] = await Promise.all([
    db.safetyIncident.count(),
    db.safetyIncident.findFirst({ where: { oshaRecordable: true }, orderBy: { occurredAt: 'desc' }, select: { occurredAt: true, incidentNumber: true } }),
    db.safetyIncident.count({ where: { status: { notIn: ['CLOSED', 'DRAFT'] } } }),
    db.safetyStopWorkEvent.count({ where: { status: { not: 'CLOSED' } } }),
    db.qCHold.count({ where: { status: 'ACTIVE' } }),
  ]);
  return {
    incidentsOnFile: incidents,
    daysSinceRecordable: lastRecordable ? Math.floor((startOfDay(now) - startOfDay(lastRecordable.occurredAt)) / DAY) : null,
    lastRecordable: lastRecordable ? { incidentNumber: lastRecordable.incidentNumber, occurredAt: lastRecordable.occurredAt.toISOString() } : null,
    openIncidents,
    activeStopWork: stopWork,
    activeQualityHolds: holds,
  };
}

// ── Approvals waiting ───────────────────────────────────────────────────────────────────────────

async function approvals(db, now) {
  const [requests, decisions] = await Promise.all([
    db.approvalRequest.findMany({ where: { status: 'PENDING' }, select: { requestType: true, createdAt: true, requestData: true } }),
    db.executiveDecision.count({ where: { status: 'PENDING' } }),
  ]);
  const byType = {};
  let creditAmount = 0;
  let oldest = null;
  for (const r of requests) {
    byType[r.requestType] = (byType[r.requestType] || 0) + 1;
    if (r.requestType === 'CREDIT_MEMO') creditAmount += num(r.requestData?.amount);
    if (!oldest || r.createdAt < oldest) oldest = r.createdAt;
  }
  return {
    total: requests.length,
    creditRequests: byType.CREDIT_MEMO || 0,
    creditRequestAmount: round(creditAmount, 2),
    byType,
    decisionsPending: decisions,
    oldestHours: oldest ? Math.floor((now - oldest) / 3_600_000) : null,
  };
}

// ── Risks and suggested actions, from the figures above ────────────────────────────────────────

/**
 * Each rule that fires adds points to the risk score (capped at 100) and says why. The same rules make
 * the suggested actions, each with the screen where it is done.
 */
export function assessRisks(t) {
  const risks = [];
  const add = (points, category, impact, description, action, link) => risks.push({ points, category, impact, description, action, link });
  const s = t.service; const ar = t.receivables; const inv = t.inventory; const ap = t.approvals; const sf = t.safety; const bl = t.backlog;
  if (sf.activeStopWork > 0) add(30, 'SAFETY', 'HIGH', `${sf.activeStopWork} stop-work order${sf.activeStopWork === 1 ? '' : 's'} in force`, 'Review the stop-work orders and clear the ones that are resolved', '/safety');
  if (s.lateCount > 0) {
    const share = bl.openOrders ? s.lateCount / bl.openOrders : 1;
    add(share > 0.1 ? 25 : 15, 'SERVICE', share > 0.1 ? 'HIGH' : 'MEDIUM', `${s.lateCount} open order${s.lateCount === 1 ? '' : 's'} past the promised date ($${Math.round(s.valueLate).toLocaleString()} still to ship)`, `Expedite ${s.late[0]?.orderNumber || 'the late orders'} and confirm new dates with the customers`, '/orders');
  }
  if (s.onTimePct != null && s.onTimePct < 90) add(15, 'SERVICE', s.onTimePct < 80 ? 'HIGH' : 'MEDIUM', `On-time delivery ${s.onTimePct}% over the last 30 days`, 'Review late shipments by location and carrier', '/shipping');
  if (ar.pastDuePct != null && ar.pastDuePct > 20) add(ar.buckets.d90plus > 0 ? 15 : 10, 'CASH', ar.buckets.d90plus > 0 ? 'HIGH' : 'MEDIUM', `${ar.pastDuePct}% of receivables past due ($${Math.round(ar.pastDue).toLocaleString()})`, `Call ${ar.topOverdue[0]?.customer || 'the largest past-due customers'} about ${ar.topOverdue[0]?.invoiceNumber || 'their open invoices'}`, '/orders/invoices');
  if (inv.slowMovingPct != null && inv.slowMovingPct > 25) add(10, 'INVENTORY', 'MEDIUM', `${inv.slowMovingPct}% of stock value has not moved in 90 days`, 'Review slow-moving stock for transfer or the outlet', '/inventory');
  if (t.margin.changePts != null && t.margin.changePts < -2) add(10, 'MARGIN', 'MEDIUM', `Margin down ${Math.abs(t.margin.changePts)} points from last month`, 'Review price overrides and quotes below target', '/sales/dashboard');
  if (ap.oldestHours != null && ap.oldestHours > 48) add(10, 'APPROVALS', 'MEDIUM', `${ap.total} approval${ap.total === 1 ? '' : 's'} waiting, the oldest ${Math.floor(ap.oldestHours / 24)} days`, 'Decide the waiting credit and approval requests', '/customer-quality/credits');
  else if (ap.creditRequests > 0) add(5, 'APPROVALS', 'LOW', `${ap.creditRequests} credit request${ap.creditRequests === 1 ? '' : 's'} waiting ($${Math.round(ap.creditRequestAmount).toLocaleString()})`, 'Decide the waiting credit requests', '/customer-quality/credits');
  if (sf.activeQualityHolds > 0) add(Math.min(10, sf.activeQualityHolds * 2), 'QUALITY', sf.activeQualityHolds > 5 ? 'MEDIUM' : 'LOW', `${sf.activeQualityHolds} stock item${sf.activeQualityHolds === 1 ? '' : 's'} on quality hold`, 'Disposition the held material', '/customer-quality/rma');
  const busy = t.throughput.byWorkCenter.filter((w) => w.utilizationPct != null && w.utilizationPct >= 90);
  if (busy.length) add(10, 'CAPACITY', 'MEDIUM', `${busy.map((w) => (w.branch ? `${w.name} (${w.branch})` : w.name)).slice(0, 3).join(', ')} at ${busy[0].utilizationPct}% of its shift hours`, 'Level the load across work centers', '/schedule');
  risks.sort((a, b) => b.points - a.points);
  const score = Math.min(100, risks.reduce((s2, r) => s2 + r.points, 0));
  return {
    score,
    level: score >= 60 ? 'HIGH' : score >= 30 ? 'MEDIUM' : 'LOW',
    risks: risks.map(({ points, category, impact, description, link }) => ({ points, category, impact, description, link })),
    actions: risks.slice(0, 4).map((r, i) => ({ priority: i + 1, category: r.category, action: r.action, why: r.description, link: r.link })),
  };
}

export async function getSection(name, now = new Date()) {
  const db = requireDb();
  switch (name) {
    case 'bookings': return bookingsAndSales(db, now);
    case 'margin': return margin(db, now, await productCosts(db));
    case 'inventory': {
      const rows = await stockRows(db);
      return inventory(db, now, await marginBetween(db, new Date(now.getTime() - 90 * DAY), now, await productCosts(db, rows)), rows);
    }
    case 'service': return service(db, now);
    case 'backlog': return backlog(db, now);
    case 'receivables': return receivables(db, now);
    case 'throughput': return throughput(db, now);
    case 'safety': return safety(db, now);
    case 'approvals': return approvals(db, now);
    default: return null;
  }
}
export const SECTIONS = ['bookings', 'margin', 'service', 'backlog', 'inventory', 'receivables', 'throughput', 'safety', 'approvals'];

// Requests that arrive while the cockpit is being worked out share that one answer instead of each reading
// everything again (four people opening it at once made four full reads). Nothing is kept once it is answered,
// so every later request is worked out afresh. A caller that names its own moment is always worked out alone.
let inFlight = null;
export function getCockpitData(now) {
  if (now) return workOutCockpit(now);
  if (!inFlight) inFlight = workOutCockpit(new Date()).finally(() => { inFlight = null; });
  return inFlight;
}

async function workOutCockpit(now) {
  const db = requireDb();
  // Stock and invoices are each read once and shared by the margin and inventory tiles, and nothing waits on
  // them that does not need them: every other tile starts at the same moment.
  const span = marginSpan(now);
  const shared = Promise.all([stockRows(db), invoicedBetween(db, span.from, span.to)]).then(async ([rows, loaded]) => {
    const costs = await productCosts(db, rows);
    const last90 = await marginBetween(db, new Date(now.getTime() - 90 * DAY), now, costs, loaded);
    return Promise.all([margin(db, now, costs, last90, loaded), inventory(db, now, last90, rows)]);
  });
  const [bookings, [marginT, inventoryT], serviceT, backlogT, receivablesT, throughputT, safetyT, approvalsT] = await Promise.all([
    bookingsAndSales(db, now), shared, service(db, now), backlog(db, now),
    receivables(db, now), throughput(db, now), safety(db, now), approvals(db, now),
  ]);
  const tiles = { bookings, margin: marginT, service: serviceT, backlog: backlogT, inventory: inventoryT, receivables: receivablesT, throughput: throughputT, safety: safetyT, approvals: approvalsT };
  const risk = assessRisks(tiles);
  return { generatedAt: now.toISOString(), risk, tiles };
}
