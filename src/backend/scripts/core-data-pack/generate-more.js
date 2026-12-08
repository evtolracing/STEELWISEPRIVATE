/**
 * The rest of the 90 days (see generate.js): purchase orders to the mills and their receipts, stock moved between
 * branches, the web shop and the sales counter. Each is the same call the screen makes.
 */
import { q, money, num, localDay } from './lib.js';
import { BRANCHES, PORTAL_LOGINS } from './world.js';

export function moreFlows(ctx) {
  const { Q, C, R, A, L, locs, customers, who, corp, before, hrs, soon, hour, findStock, claimed, state, warn, CATEGORIES } = ctx;

  // ── purchasing: orders to the mills, received at the dock with their heats ────────────────────────────────
  let heatSeq = 0; let tagSeq = 0;
  function purchase(spec) {
    const b = spec.branch;
    Q.at(spec.at, `purchase order at ${b}`, async ({ target }) => {
      const pool = await q(`
        SELECT c."coilNumber", c.form::text AS form, c."thicknessIn", c."widthIn", c."lengthIn", c."netWeightLb", c."unitCost", c."productId", c."gradeId", c."binLocation",
               p.sku, p.name AS pname, p.category, g.code AS grade, h."millId", h.chemistry, h."mechanicalProps", h."meltType", h."castType", m.code AS mill, m.name AS "millName"
          FROM "Coil" c JOIN "Product" p ON p.id = c."productId" JOIN "Grade" g ON g.id = c."gradeId" JOIN "Heat" h ON h.id = c."heatId" JOIN "Organization" m ON m.id = h."millId"
          JOIN "Inventory" i ON i."coilId" = c.id
         WHERE c."locationId" = $1 AND p.category = ANY($2) AND i.unit = 'LB' AND c."unitCost" > 0 AND c."netWeightLb" BETWEEN 300 AND 12000 AND c."coilNumber" ~ '^[A-Z0-9]{2}-2[56]-1'
         ORDER BY c."coilNumber"`, [locs[b].id, spec.categories.flatMap((k) => CATEGORIES[k])]);
      if (!pool.length) throw new Error(`nothing to reorder at ${b}`);
      const first = R.pick(pool);
      const same = R.shuffle(pool.filter((c) => c.millId === first.millId && c.productId !== first.productId)).filter((c, i, all) => all.findIndex((x) => x.productId === c.productId) === i);
      const picks = [first, ...same].slice(0, spec.lines || 3);
      const lines = picks.map((c) => {
        const pieces = R.int(2, 4); const each = money(num(c.netWeightLb));
        const price = Math.round(num(c.unitCost) * (0.97 + R.next() * 0.07) * 10000) / 10000;
        return { c, pieces, each, body: {
          productId: c.productId, gradeId: c.gradeId, description: `${c.pname}, ${pieces} pc`, thicknessIn: num(c.thicknessIn) || undefined, widthIn: num(c.widthIn) || undefined, lengthIn: num(c.lengthIn) || undefined,
          qtyOrdered: money(pieces * each), unit: 'LB', unitPrice: price, priceUnit: 'LB', extendedPrice: money(pieces * each * price),
        } };
      });
      const subtotal = money(lines.reduce((t, l) => t + l.body.extendedPrice, 0));
      const buyer = corp('buyer');
      const po = (await A.post(buyer, '/api/purchase-orders', {
        sellerId: first.millId, status: 'DRAFT', locationId: locs[b].id, subtotal, taxAmount: 0, freightAmount: 0, totalAmount: subtotal, paymentTerms: 'NET 30', freightTerms: 'COLLECT',
        requiredDate: soon(spec.leadDays || 21), notes: spec.notes || `Stock replenishment for ${locs[b].name}. Mill test reports with each heat.`, lines: lines.map((l) => l.body),
      })).body;
      state.pos += 1;
      if (spec.stage === 'draft') return;
      Q.at(C.after(target, hrs(0.5, 5)), `place ${po.orderNumber}`, async ({ target: t1 }) => {
        await A.put(buyer, `/api/purchase-orders/${po.id}`, { status: 'CONFIRMED' });
        if (spec.stage === 'placed') return;
        const full = (await A.get(buyer, `/api/purchase-orders/${po.id}`)).body;
        const arrive = C.after(t1, spec.transitHours || hrs(60, 130));
        const toReceive = spec.stage === 'part' ? lines.slice(0, 1) : lines;
        toReceive.forEach((l, n) => {
          Q.at(new Date(arrive.getTime() + n * 9 * 60_000), `receive ${po.orderNumber} line ${n + 1}`, async () => {
            const line = full.lines.find((x) => x.lineNumber === n + 1);
            heatSeq += 1;
            const heatNumber = `${l.c.mill[0]}6${String(20400 + heatSeq * 37).padStart(5, '0')}`;
            const jig = (obj, pct) => Object.fromEntries(Object.entries(obj || {}).map(([k, v]) => [k, typeof v === 'number' ? Math.round(v * (1 + (R.next() - 0.5) * pct) * 1000) / 1000 : v]));
            await A.post(corp('quality'), '/api/heats', {
              heatNumber, millId: l.c.millId, gradeId: l.c.gradeId, castDate: new Date(Date.now() - R.int(18, 40) * 864e5).toISOString(), meltType: l.c.meltType || 'EAF', castType: l.c.castType || 'CONTINUOUS',
              chemistry: jig(l.c.chemistry, 0.08), mechanicalProps: jig(l.c.mechanicalProps, 0.05), totalWeightLb: R.int(120, 260) * 1000,
            });
            const count = spec.stage === 'part' ? Math.max(1, l.pieces - 1) : l.pieces;
            for (let k = 0; k < count; k++) {
              tagSeq += 1;
              const coilNumber = `${b}-26-2${String(100 + tagSeq).padStart(5, '0')}`;
              const got = (await A.post(who(b, 'receiving'), '/api/inventory/receipts', {
                coilNumber, form: l.c.form, heatNumber, gradeCode: l.c.grade, thicknessIn: num(l.c.thicknessIn) || undefined, widthIn: num(l.c.widthIn) || undefined, lengthIn: num(l.c.lengthIn) || undefined,
                weightLb: l.each, locationId: locs[b].id, poLineId: line.id, productSku: l.c.sku, binLocation: l.c.binLocation || undefined, notes: `Received on ${po.orderNumber}, ${l.c.millName}`,
              })).body;
              if (got.item?.status === 'HOLD' || got.hold) warn(`${coilNumber} was received on hold: ${JSON.stringify(got.hold || got.warning || '').slice(0, 200)}`);
            }
          });
        });
      });
    });
  }
  const BUY = [['plate', 'sheet'], ['bar', 'structural', 'tube'], ['stainless'], ['aluminum'], ['plate', 'structural']];
  [[78, 'all'], [66, 'all'], [57, 'all'], [45, 'all'], [36, 'all'], [27, 'all'], [19, 'all'], [13, 'part'], [8, 'placed'], [5, 'placed'], [3, 'placed'], [1, 'draft']].forEach(([day, stage], i) => {
    const b = BRANCHES[(i * 2) % BRANCHES.length]; const [hh, mm] = hour();
    purchase({ branch: b, at: day <= 1 ? before(L, 3.5) : C.day(day, hh, mm), stage, categories: BUY[i % BUY.length], lines: R.int(2, 4), leadDays: stage === 'placed' ? R.int(6, 18) : 14 });
  });

  // ── stock moved between branches ────────────────────────────────────────────────────────────────────────
  function transfer(spec) {
    Q.at(spec.at, `transfer ${spec.from} to ${spec.to}`, async ({ target }) => {
      const pool = (await findStock(spec.from, spec.buy, 200)).filter((c) => !claimed.has(c.id) && num(c.qtyAvailable) === num(c.netWeightLb) && num(c.netWeightLb) < 6000);
      const picks = R.shuffle(pool).slice(0, spec.count || 2);
      if (!picks.length) throw new Error(`nothing to transfer from ${spec.from}`);
      picks.forEach((c) => claimed.set(c.id, 1e12));
      const t = (await A.post(who(spec.from, 'shipping'), '/api/inventory/transfers', { toLocationId: locs[spec.to].id, coilIds: picks.map((c) => c.id), carrier: spec.carrier || 'Location truck', notes: spec.notes })).body;
      const id = t.id || t.transfer?.id || t.data?.id;
      if (!spec.receive) return;
      Q.at(C.after(target, hrs(5, 20)), `receive transfer at ${spec.to}`, async () => { await A.post(who(spec.to, 'receiving'), `/api/inventory/transfers/${id}/receive`, {}); });
    });
  }
  transfer({ from: 'CT', to: 'JX', at: C.day(41, 10, 20), buy: 'plate', count: 2, receive: true, notes: 'Jackson is short on plate for the trailer builders.' });
  transfer({ from: 'L2', to: 'PV', at: C.day(17, 13, 5), buy: 'aluminum', count: 3, receive: true, notes: 'Balancing aluminum between Lansing and Potterville.' });
  transfer({ from: 'BC', to: 'CT', at: before(L, 4.5), buy: 'tube', count: 2, receive: false, notes: 'For a Charlotte order due Thursday.' });

  // ── the web shop: buyers place orders, the sales desk accepts them ───────────────────────────────────────
  const shelfAt = (b, min) => q(`
    SELECT p.id, p.sku, p.name, sum(i."qtyAvailable") AS free FROM "Product" p JOIN "Coil" c ON c."productId" = p.id JOIN "Inventory" i ON i."coilId" = c.id
     WHERE c."locationId" = $1 AND i.unit = 'EA' AND p."priceUnit" = 'EACH' AND p."isActive" AND p."basePriceCwt" > 0 GROUP BY p.id HAVING sum(i."qtyAvailable") >= $2 ORDER BY p.sku`, [locs[b].id, min]);
  function webOrder(spec) {
    const cust = customers[spec.customer]; const b = cust.branch;
    Q.at(spec.at, `web order from ${cust.code}`, async ({ target }) => {
      const picks = R.shuffle(await shelfAt(b, 20)).slice(0, spec.lines || 3);
      const items = [];
      for (const p of picks) {
        const quantity = R.pick([2, 4, 5, 6, 10, 12]);
        const price = (await A.post(cust.login, '/api/ecom/pricing/config', { productId: p.id, quantity })).body;
        items.push({ productId: p.id, sku: p.sku, name: p.name, quantity, extended: price.extended, pricingPreview: price });
      }
      const delivery = spec.delivery || 'PICKUP';
      const placed = (await A.post(cust.login, '/api/ecom/checkout/submit', {
        items, deliveryMethod: delivery, poNumber: `W${R.int(4000, 9899)}`, requestedDate: soon(R.int(2, 6)).slice(0, 10), orderNotes: spec.notes,
        ...(delivery === 'DELIVERY' && { shipToName: cust.name, shipToAddress: cust.address, shipToCity: cust.city, shipToState: cust.state, shipToZip: cust.zip }),
      })).body.data;
      if (spec.stage === 'inbox') return;
      Q.at(C.after(target, hrs(0.4, 3)), `accept web order ${placed.orderNumber}`, async () => {
        await A.post(who(b, 'sales1'), `/api/orders/online/${placed.id}/accept`, { locationId: locs[b].id });
      });
    });
  }
  [[52, 0], [33, 1], [21, 2], [12, 0], [6, 1]].forEach(([day, n]) => {
    const [hh, mm] = hour();
    webOrder({ customer: PORTAL_LOGINS[n].customer, at: C.day(day, hh, mm), stage: 'accepted', delivery: n === 1 ? 'DELIVERY' : 'PICKUP', notes: n === 2 ? 'Will pick up Friday morning.' : undefined });
  });
  webOrder({ customer: PORTAL_LOGINS[0].customer, at: before(L, 2.4), stage: 'inbox', notes: 'Please call when ready.' });
  webOrder({ customer: PORTAL_LOGINS[2].customer, at: before(L, 0.9), stage: 'inbox' });

  // ── the sales counter: walk-in sales rung up and paid on the spot ────────────────────────────────────────
  function counterDay(b, day, sales) {
    let sessionId = null;
    Q.at(C.day(day, 7, 2), `open the counter at ${b}`, async () => {
      const made = await A.post(who(b, 'sales1'), '/api/pos/sessions', { entryPoint: 'QUICK_SALE', terminalId: `${b}-COUNTER-1` });
      sessionId = made.body?.id || made.body?.sessionId || made.body?.session?.id;
    });
    sales.forEach(([hh, mm, method, account], n) => Q.at(C.day(day, hh, mm), `counter sale at ${b}`, async () => {
      const items = R.shuffle(await shelfAt(b, 12)).slice(0, R.int(1, 4)).map((p) => ({ productId: p.id, quantity: R.pick([1, 1, 2, 2, 3, 5]) }));
      const d = localDay(C.day(day, hh, mm));
      const sale = { id: `${b}-${String(d.m).padStart(2, '0')}${String(d.d).padStart(2, '0')}-${String(n + 1).padStart(3, '0')}`, items, locationId: locs[b].id, ...(account && { customerId: customers[account].id }) };
      const priced = (await A.post(who(b, 'sales1'), '/api/pos/quick-sale/price', { sale })).body;
      const total = num(priced.total ?? priced.sale?.total ?? priced.data?.total);
      const payment = method === 'CASH' ? { method, amountTendered: Math.ceil(total / 5) * 5 } : { method, reference: method === 'CARD' ? `AP${R.int(100000, 999999)}` : `${R.int(1200, 8999)}` };
      await A.post(who(b, 'sales1'), '/api/pos/quick-sale/process-payment', { sale, payment });
    }));
    Q.at(C.day(day, 16, 58), `close the counter at ${b}`, async () => { if (sessionId) await A.call(who(b, 'sales1'), 'DELETE', `/api/pos/sessions/${sessionId}`); });
  }
  counterDay('L2', 20, [[8, 14, 'CASH'], [10, 41, 'CARD'], [13, 26, 'CARD'], [15, 3, 'CHECK', 'CAPCITYWELD']]);
  counterDay('JX', 11, [[7, 52, 'CARD'], [11, 17, 'CASH'], [14, 44, 'CARD']]);
  counterDay('CT', 4, [[9, 5, 'CASH'], [12, 31, 'CARD'], [15, 48, 'CARD']]);

  // ── work orders: coil slit and cut to length for stock ────────────────────────────────────────────────────
  function workOrder(spec) {
    const b = spec.branch;
    Q.at(spec.at, `work order at ${b}`, async ({ target }) => {
      const pool = (await q(`
        SELECT c.id, c."coilNumber", c."widthIn", c."thicknessIn", c."netWeightLb", i."qtyAvailable" FROM "Coil" c JOIN "Inventory" i ON i."coilId" = c.id
         WHERE c."locationId" = $1 AND c.form = 'COIL' AND c.status = 'AVAILABLE' AND c."qcStatus" = 'PASSED' AND i."qtyAllocated" = 0 AND i."qtyOnHold" = 0 AND i."qtyInTransit" = 0 AND i."qtyAvailable" = c."netWeightLb" AND c."widthIn" >= 36
         ORDER BY c."coilNumber"`, [locs[b].id])).filter((c) => !claimed.has(c.id));
      if (!pool.length) throw new Error(`no coil for a work order at ${b}`);
      const coil = R.pick(pool);
      claimed.set(coil.id, 1e12);
      const width = num(coil.widthIn);
      const slit = spec.type === 'SLIT';
      const cuts = slit ? (width >= 60 ? [{ width: 12, qty: 4 }, { width: Math.round((width - 48) * 100) / 100, qty: 1 }] : [{ width: 12, qty: 2 }, { width: Math.round((width - 24) * 100) / 100, qty: 1 }]) : undefined;
      const wo = (await A.post(who(b, 'planner'), '/api/work-orders', {
        woType: spec.type, sourceCoilId: coil.id, priority: spec.priority || 3, scheduledDate: soon(spec.inDays ?? 1),
        notes: slit ? `Slit ${coil.coilNumber} to 12" mults for stock. Edge trim to scrap.` : `Cut ${coil.coilNumber} to 96" and 120" sheets for stock. Level and stack on skids.`, ...(cuts && { slitPattern: cuts }),
      })).body;
      state.workOrders = (state.workOrders || 0) + 1;
      if (spec.stage === 'planned') return;
      Q.at(C.after(target, hrs(1, 6)), `release ${wo.woNumber}`, async ({ target: t1 }) => {
        await A.put(who(b, 'planner'), `/api/work-orders/${wo.id}/release`, {});
        if (spec.stage === 'ready') return;
        Q.at(C.after(t1, hrs(2, 9)), `start ${wo.woNumber}`, async ({ target: t2 }) => {
          await A.put(who(b, 'planner'), `/api/work-orders/${wo.id}/start`, {});
          if (spec.stage === 'running') return;
          Q.at(C.after(t2, hrs(1.5, 4)), `finish ${wo.woNumber}`, async () => {
            const input = num(coil.netWeightLb);
            const scrap = money(input * (0.012 + R.next() * 0.018));
            const good = money(input - scrap);
            const n = slit ? 5 : 4;
            const each = Math.floor((good / n) * 100) / 100;
            const outputs = Array.from({ length: n }, (_, k) => ({
              weightLb: k === n - 1 ? money(good - each * (n - 1)) : each, thicknessIn: num(coil.thicknessIn) || undefined,
              ...(slit ? { form: 'COIL', widthIn: 12 } : { form: 'SHEET', widthIn: width, lengthIn: k % 2 ? 120 : 96 }),
            }));
            await A.put(who(b, 'planner'), `/api/work-orders/${wo.id}/complete`, { outputWeightLb: good, scrapWeightLb: scrap, outputs });
          });
        });
      });
    });
  }
  [['CT', 'SLIT', 34, 'done'], ['L2', 'CTL', 24, 'done'], ['JX', 'SLIT', 15, 'done'], ['PV', 'CTL', 9, 'done'], ['BC', 'CTL', 0, 'running'], ['CT', 'CTL', 0, 'ready'], ['L2', 'SLIT', 0, 'ready'], ['JX', 'CTL', 0, 'planned'], ['PV', 'SLIT', 0, 'planned']].forEach(([b, type, day, stage], i) => {
    const [hh, mm] = hour();
    const at = day ? C.day(day, hh, mm) : before(L, stage === 'running' ? 14 + i : stage === 'ready' ? 7 + i * 0.3 : 1.5 + i * 0.2);
    workOrder({ branch: b, type, at, stage, priority: i % 3 === 0 ? 2 : 3, inDays: stage === 'planned' ? 2 : 1 });
  });
}
