/**
 * Runs 90 days of business through the application's own API on a local QA database (the "generate" stage of
 * scripts/build-core-data-pack.js). Nothing here writes a business row by hand except the three things the
 * application has no screen for: customer addresses, shipment stops and the receiving signature on a stop.
 *
 * Every action is a step with the business time it stands for (lib.js). Steps run in time order, so an order that
 * was entered last Tuesday and is on the saw today is exactly that in the records.
 */
import { q, q1, rng, clock, stepQueue, apiClient, installCapture, money, num, localDay, zoned } from './lib.js';
import { moreFlows } from './generate-more.js';
import { BRANCHES, STAFF, CUSTOMERS, CARRIERS, DRIVERS, TRUCKS, PORTAL_LOGINS, operatorNames } from './world.js';

export const GEN_PASSWORD = 'Gen-only-9f3k!x';
export const BASE_ADMIN = 'admin@steelwise.com';
const BASE_ADMIN_PASSWORD = 'password123';

// Where each document series starts, so the pack's numbers stand clear of the ones already on the site.
const COUNTERS = {
  'SEQ:SO-': 4180, 'SEQ:PO-': 1240, 'SEQ:SHP-': 3920, 'SEQ:RFQ-': 2310, 'SEQ:QT-': 2745, 'SEQ:RMA-': 180, 'SEQ:OP-': 140,
  'SEQ:INS-': 3350, 'SEQ:TRF-': 410, 'SEQ:WO-': 1630, 'SEQ:JS-': 220, INV: 5200, CM: 140, PKG: 18400, DT: 21300, DTL: 960,
};

const CATEGORIES = {
  plate: ['Carbon & HSLA Plate'], sheet: ['Carbon Sheet & Coil'], bar: ['Carbon & Alloy Bar'], structural: ['Structural Shapes'], tube: ['Tube & Pipe'],
  stainless: ['Stainless Sheet & Plate', 'Stainless Bar, Tube & Angle'], aluminum: ['Aluminum Sheet & Plate', 'Aluminum Bar, Extrusions & Tube'],
  plastic: ['Plastic Sheet', 'Plastic Rod & Tube'], toolsteel: ['Tool Steel'], brass: ['Brass, Copper & Bronze'],
};
const DENSITY = [[/Stainless/, 0.289], [/Aluminum/, 0.0975], [/Brass|Copper|Bronze/, 0.307], [/Plastic/, 0.045], [/./, 0.2836]];
const densityOf = (category) => DENSITY.find(([re]) => re.test(category))[1];
const CUT = { PLATE: ['LASER', 'PLASMA', 'WATERJET', 'SHEAR', 'SAW'], SHEET: ['SHEAR', 'LASER'], COIL: ['SHEAR', 'LASER'], BAR: ['SAW'], ROD: ['SAW'], TUBE: ['SAW', 'LASER'], BEAM: ['SAW'] };
const CUT_PLASTIC = ['PLASTIC_SAW', 'ROUTER', 'CNC', 'SAW'];
const OP_NAME = { SAW: 'Saw cut to length', SHEAR: 'Shear to size', LASER: 'Laser cut to size', PLASMA: 'Plasma cut to size', WATERJET: 'Waterjet cut to size', ROUTER: 'Rout to size', PLASTIC_SAW: 'Panel saw to size', CNC: 'Mill to size', PACKOUT: 'Band, tag and stage' };
const PROCESS_NAME = { SAW: 'Saw cut', SHEAR: 'Shear', LASER: 'Laser cut', PLASMA: 'Plasma cut', WATERJET: 'Waterjet cut', ROUTER: 'Rout', PLASTIC_SAW: 'Panel saw', CNC: 'Mill' };
const TIER_MULT = { A: 0.85, B: 0.92, C: 0.88, D: 1 };
const TIER_LB = { A: [1500, 6000], B: [800, 3500], C: [300, 1800], D: [120, 800] };
const STAGES = ['entered', 'creditHold', 'released', 'allocated', 'scheduled', 'inProcess', 'waitingQc', 'packaging', 'staged', 'shipPlanned', 'inTransit'];
const fmt = (v) => { const n = Number(v); const whole = Math.floor(n); const frac = n - whole; const sixteenths = Math.round(frac * 16); if (!sixteenths) return String(whole); if (sixteenths === 16) return String(whole + 1); const g = (a, b) => (b ? g(b, a % b) : a); const d = g(sixteenths, 16); return `${whole ? `${whole}-` : ''}${sixteenths / d}/${16 / d}`; };
const RECEIVERS = ['Receiving dock', 'J. Miller', 'T. Kowalski', 'Shop foreman', 'R. Alvarez', 'D. Peterson', 'Front office', 'M. Schmidt', 'B. Carter', 'K. Nguyen'];

export async function generate({ base, seed = 20261130, log = console.log }) {
  const now = new Date();
  const C = clock(now);
  const R = rng(seed);
  const Q = stepQueue({ now, log });
  const A = apiClient(base);
  const report = { started: now.toISOString(), warnings: [] };
  const warn = (m) => { report.warnings.push(m); if (report.warnings.length <= 60) log(`  ! ${m}`); };

  // ── set-up, before the change log is on: counters, and the books opened as they are on the site ──────────
  // On this QA database only, the set-up account is given the owner's rights so it can hand out every role.
  await q(`UPDATE "User" SET role = 'SUPER_ADMIN' WHERE email = $1`, [BASE_ADMIN]);
  await A.login(BASE_ADMIN, BASE_ADMIN_PASSWORD);
  COUNTERS[`SEQ:WEB-${new Date().getFullYear()}-`] = 340;
  for (const [series, last] of Object.entries(COUNTERS)) {
    await q(`INSERT INTO "DocumentCounter" (series, "lastNumber", "updatedAt") VALUES ($1, $2, now()) ON CONFLICT (series) DO UPDATE SET "lastNumber" = GREATEST("DocumentCounter"."lastNumber", EXCLUDED."lastNumber")`, [series, last]);
  }
  await q(`SELECT setval('"JournalEntry_number_seq"', GREATEST((SELECT last_value FROM "JournalEntry_number_seq"), 1))`).catch(() => {});
  await installCapture();

  // ── the world as it stands ───────────────────────────────────────────────────────────────────────────
  const locs = Object.fromEntries((await q(`SELECT * FROM "Location" WHERE code = ANY($1)`, [BRANCHES])).map((l) => [l.code, l]));
  for (const b of BRANCHES) if (!locs[b]?.isActive) throw new Error(`Branch ${b} is not on file and switched on`);
  const wcs = await q(`SELECT w.*, l.code AS branch FROM "WorkCenter" w JOIN "Location" l ON l.id = w."locationId" WHERE l.code = ANY($1) AND w."isActive" ORDER BY w.code`, [BRANCHES]);
  const wcAt = (branch, type) => wcs.filter((w) => w.branch === branch && w.type === type);
  const roles = Object.fromEntries((await q(`SELECT id, name FROM "Role"`)).map((r) => [r.name, r.id]));
  const mills = await q(`SELECT o.* FROM "Organization" o WHERE o.type = 'MILL' AND o."isActive" AND EXISTS (SELECT 1 FROM "Heat" h WHERE h."millId" = o.id) ORDER BY o.code`);

  const staff = Object.fromEntries(STAFF.map((s) => [s.key, { ...s, id: null }]));
  const at = (branch, key) => staff[`${branch}.${key}`];
  /** Who makes a call: the person whose job it is, then the branch manager, then the vice president of operations. */
  const who = (branch, key) => [...new Set([key.includes('.') || !branch ? staff[key]?.email : at(branch, key)?.email, branch && at(branch, 'manager').email, staff.coo.email, BASE_ADMIN].filter(Boolean))];
  const corp = (key) => [staff[key].email, staff.coo.email, BASE_ADMIN];
  const customers = Object.fromEntries(CUSTOMERS.map((c) => [c.code, { ...c, id: null }]));
  const carriers = [];
  const operators = Object.fromEntries(BRANCHES.map((b) => [b, []]));
  const claimed = new Map();
  const state = { orders: [], invoices: [], rfqs: 0, quotes: 0, pos: 0 };

  // The latest business moment a step may stand for, and working back from it.
  const L = (() => {
    const p = localDay(Q.latest);
    const close = zoned(p.y, p.m, p.d, 16, 50);
    const open = zoned(p.y, p.m, p.d, 6, 30);
    if (!['Sat', 'Sun'].includes(p.weekday) && Q.latest > open) return Q.latest < close ? Q.latest : close;
    return C.day(1, 16, 50);
  })();
  function before(from, hours) {
    // Working hours back from a moment: the mirror of clock.after().
    let t = new Date(from.getTime()); let left = hours * 3_600_000;
    for (let guard = 0; guard < 400; guard++) {
      const p = localDay(t);
      const open = zoned(p.y, p.m, p.d, 6, 30); const close = zoned(p.y, p.m, p.d, 17, 30);
      if (['Sat', 'Sun'].includes(p.weekday) || t <= open) { t = zoned(p.y, p.m, p.d - 1, 17, 30); continue; }
      if (t > close) t = close;
      const room = t.getTime() - open.getTime();
      if (left <= room) return new Date(t.getTime() - left);
      left -= room; t = zoned(p.y, p.m, p.d - 1, 17, 30);
    }
    return t;
  }
  const hrs = (lo, hi) => lo + R.next() * (hi - lo);
  const soon = (days = 7) => new Date(Date.now() + days * 864e5).toISOString();

  // ── staff ─────────────────────────────────────────────────────────────────────────────────────────────
  STAFF.forEach((s, i) => {
    const hired = C.day(s.corporate ? 4400 - i * 160 : 2700 + ((i * 197) % 700), 8, 15 + (i % 40));
    Q.at(hired, `staff ${s.email}`, async () => {
      const r = await A.post(BASE_ADMIN, '/api/users', {
        email: s.email, password: GEN_PASSWORD, firstName: s.first, lastName: s.last, role: s.role, title: s.title, phone: s.phone,
        homeLocationId: locs[s.home].id, locationIds: s.corporate ? [] : [locs[s.branch].id], roleIds: roles[s.role] ? [roles[s.role]] : [],
      });
      staff[s.key].id = r.body.id;
      await A.login(s.email, GEN_PASSWORD);
    });
  });
  // The books are opened the way they are on the site (the controller starts the sandbox books). That opening is the
  // site's own, not the pack's: it is left out of the file.
  Q.at(C.day(2690, 9, 0), 'open the books', async () => {
    const books = (await A.get(corp('cfo'), '/api/ledger/status')).body;
    if (books.active) return;
    const started = await A.post(corp('cfo'), '/api/ledger/sandbox/start', { confirm: 'START SANDBOX BOOKS' });
    log(`sandbox books: ${JSON.stringify(started.body).slice(0, 300)}`);
  }, { pack: false });
  // Operators: one home machine each, skilled on its kind of work and on packing.
  for (const b of BRANCHES) {
    const names = operatorNames(b); const machines = wcs.filter((w) => w.branch === b);
    names.forEach(([first, last], i) => {
      const home = machines[i % machines.length];
      const kinds = [...new Set([home.type, ...(i % 2 ? [] : ['PACKOUT']), ...(home.type === 'SAW' ? ['SHEAR'] : []), ...(home.type === 'PLASMA' ? ['LASER'] : [])])].filter((k) => machines.some((m) => m.type === k) || k === home.type);
      const hired = C.day(260 + ((i * 331 + b.charCodeAt(0) * 17) % 2600), 6, 45);
      Q.at(hired, `operator ${first} ${last} ${b}`, async () => {
        const r = await A.post(who(b, 'manager'), '/api/staff/operators', {
          firstName: first, lastName: last, homeLocationId: locs[b].id, homeWorkCenterId: home.id, hireDate: new Date(Date.now() - 3 * 864e5).toISOString(),
          hourlyRate: 22 + ((i * 7) % 12) + (home.type === 'LASER' || home.type === 'WATERJET' ? 4 : 0),
          skills: kinds.map((k, n) => ({ workCenterTypeId: k, skillLevel: n === 0 ? (i % 3 === 0 ? 'EXPERT' : 'STANDARD') : 'STANDARD' })),
        });
        operators[b].push({ id: r.body.data.id, name: `${first} ${last}`, home: home.id, kinds, freeAt: 0 });
      });
    });
  }

  // ── customers and carriers ───────────────────────────────────────────────────────────────────────────
  CUSTOMERS.forEach((c, i) => {
    const since = C.day(210 + ((i * 263) % 2300), 9 + (i % 7), (i * 13) % 60);
    Q.at(since, `customer ${c.code}`, async () => {
      const [first, last, role] = c.contact;
      const mail = (box) => `${box}@${c.domain}`;
      const r = await A.post(who(c.branch, 'sales1'), '/api/customers', {
        code: c.code, name: c.name, type: c.type, address: c.address, city: c.city, state: c.state, postalCode: c.zip, country: 'USA', phone: c.phone,
        email: mail(`${first[0]}${last}`.toLowerCase()), paymentTerms: c.terms, taxExempt: c.taxExempt,
      });
      customers[c.code].id = r.body.id;
      customers[c.code].contactName = `${first} ${last}`; customers[c.code].contactEmail = mail(`${first[0]}${last}`.toLowerCase());
      await A.put(who(c.branch, 'manager'), `/api/customers/${r.body.id}/preferences`, {
        preferredBranch: c.branch, preferredShipMethod: c.ship, defaultDivision: c.buys.includes('plastic') && c.buys[0] === 'plastic' ? 'PLASTICS' : 'METALS',
        freightTerms: c.tier === 'A' ? 'PREPAID' : 'FOB_ORIGIN', deliveryWindow: c.window, requirePONumber: c.po, pricingTier: c.tier, creditLimit: c.limit, paymentTerms: c.terms,
        shipToAddress: { label: 'Main plant', address: c.address, city: c.city, state: c.state, zip: c.zip },
        certRequirements: c.type === 'OEM' || c.tier === 'A' ? ['MTR'] : [], autoSendMTR: c.type === 'OEM', autoSendInvoice: true, mtrEmail: c.type === 'OEM' ? mail('quality') : null, invoiceEmail: mail('ap'),
        packagingType: c.buys[0] === 'sheet' || c.buys[0] === 'plastic' ? 'PALLETIZED' : 'BANDED', bundleMaxWeight: c.tier === 'D' ? 2000 : 5000,
        specialInstructions: c.notes || `Contact: ${first} ${last}, ${role}. ${c.window} receiving.`, internalNotes: `${c.segment}. ${c.taxExempt ? 'Exemption certificate on file.' : 'Taxable account.'}`,
      });
      // The application has no screen for addresses yet: bill-to and ship-to are written as the order desk reads them.
      await q(`INSERT INTO "Address" (id, "organizationId", "addressType", "addressName", "addressLine1", city, state, "postalCode", country, "isPrimary", shared, "updatedAt")
               VALUES (gen_random_uuid()::text, $1, 'BILLING', 'Accounts payable', $2, $3, $4, $5, 'USA', true, true, now()),
                      (gen_random_uuid()::text, $1, 'SHIP_TO', 'Main plant, receiving', $2, $3, $4, $5, 'USA', true, true, now())`, [r.body.id, c.address, c.city, c.state, c.zip]);
      if (c.tier === 'A') {
        await q(`INSERT INTO "Address" (id, "organizationId", "addressType", "addressName", "addressLine1", "addressLine2", city, state, "postalCode", country, "isPrimary", shared, "updatedAt")
                 VALUES (gen_random_uuid()::text, $1, 'SHIP_TO', 'Plant 2', $2, 'Dock 3', $3, $4, $5, 'USA', false, true, now())`, [r.body.id, `${200 + i * 37} Commerce Dr.`, c.city, c.state, c.zip]);
      }
    });
  });
  CARRIERS.forEach((k, i) => Q.at(C.day(900 - i * 120, 10, 5), `carrier ${k.code}`, async () => {
    const r = await A.post(corp('coo'), '/api/customers', { code: k.code, name: k.name, type: 'BROKER', city: k.city, state: k.state, country: 'USA', phone: k.phone, paymentTerms: 'NET 30' });
    carriers.push({ ...k, id: r.body.id });
  }));
  PORTAL_LOGINS.forEach((p, i) => Q.at(C.day(150 - i * 20, 13, 20), `store login ${p.customer}`, async () => {
    const c = customers[p.customer];
    const mailbox = `${p.first[0]}${p.last}`.toLowerCase() + `@${c.domain}`;
    const r = await A.post(BASE_ADMIN, '/api/users', { email: mailbox, password: GEN_PASSWORD, firstName: p.first, lastName: p.last, role: p.role, title: p.title, customerId: c.id });
    c.login = mailbox; c.loginId = r.body.id;
    await A.login(mailbox, GEN_PASSWORD);
  }));

  // ── stock ─────────────────────────────────────────────────────────────────────────────────────────────
  const freeOf = (coil) => num(coil.qtyAvailable) - (claimed.get(coil.id) || 0);
  async function findStock(branch, buy, minLb = 60) {
    const rows = await q(`
      SELECT c.id, c."coilNumber", c.form::text AS form, c."thicknessIn", c."widthIn", c."lengthIn", c."odIn", c."netWeightLb", c."productId", c."gradeId", c."unitCost",
             i."qtyAvailable", i.unit, p.sku, p.name AS pname, p.category, p.division::text AS division, p."basePriceCwt", p."weightPerFtLb", g.code AS grade, h."heatNumber"
        FROM "Coil" c JOIN "Inventory" i ON i."coilId" = c.id JOIN "Product" p ON p.id = c."productId" LEFT JOIN "Grade" g ON g.id = c."gradeId" LEFT JOIN "Heat" h ON h.id = c."heatId"
       WHERE c."locationId" = $1 AND p.category = ANY($2) AND c.status = 'AVAILABLE' AND c."qcStatus" NOT IN ('FAILED', 'HOLD') AND i.unit = 'LB' AND i.status::text = 'ACTIVE'
         AND i."qtyAvailable" >= $3 AND i."qtyAllocated" = 0 AND i."qtyOnHold" = 0 AND i."qtyInTransit" = 0 AND p."isActive" AND p."basePriceCwt" > 0
       ORDER BY c."coilNumber"`, [locs[branch].id, CATEGORIES[buy], minLb]);
    return rows.filter((c) => freeOf(c) >= minLb);
  }
  /** One order line cut from one stock item: pieces, size, weight and price. */
  function lineFrom(coil, tier, share = 1) {
    const free = freeOf(coil);
    const [lo, hi] = TIER_LB[tier];
    const want = Math.min((lo + R.next() * (hi - lo)) * share, free * (0.35 + R.next() * 0.5));
    const t = num(coil.thicknessIn); const w = num(coil.widthIn); const l = num(coil.lengthIn);
    const plastic = coil.division === 'PLASTICS';
    const kinds = plastic ? CUT_PLASTIC : CUT[coil.form] || ['SAW'];
    let pieces; let each; let size; let cut = {};
    if (['PLATE', 'SHEET', 'COIL'].includes(coil.form) && t > 0 && w > 0) {
      const widths = [12, 18, 24, 30, 36, 48, 60].filter((x) => x <= w); const lengths = [24, 36, 48, 60, 72, 96, 120].filter((x) => !l || x <= l);
      const cw = coil.form === 'COIL' ? w : R.pick(widths.length ? widths : [w]); const cl = R.pick(lengths.length ? lengths : [l || 96]);
      each = t * cw * cl * densityOf(coil.category);
      pieces = Math.max(1, Math.floor(want / each));
      size = `${fmt(cw)}" x ${fmt(cl)}"`; cut = { widthIn: cw, lengthIn: cl };
    } else {
      const lbft = num(coil.weightPerFtLb) || (l > 0 ? num(coil.netWeightLb) / (l / 12) : 0);
      const lengths = [12, 18, 24, 36, 48, 60, 72, 96, 120].filter((x) => !l || x <= l);
      const cl = R.pick(lengths.length ? lengths : [l || 48]);
      each = lbft > 0 ? (lbft * cl) / 12 : Math.max(5, free / 6);
      pieces = Math.max(1, Math.floor(want / each));
      size = `${fmt(cl)}" long`; cut = { lengthIn: cl };
    }
    while (pieces > 1 && pieces * each > free - 0.5) pieces -= 1;
    let qty = money(pieces * each);
    if (qty > free - 0.5) { qty = money(free * 0.8); pieces = 1; }
    const list = num(coil.basePriceCwt) / 100;
    const unitPrice = Math.round(list * TIER_MULT[tier] * (1.03 + R.next() * 0.06) * 10000) / 10000;
    return { coil, qty, pieces, size, cut, kinds, unitPrice, plastic, description: `${coil.pname}, ${pieces} pc ${size}` };
  }
  async function pickLines(cust, branch, count, { heavy = false } = {}) {
    const out = [];
    const buys = R.shuffle(cust.buys);
    for (let n = 0; n < count; n++) {
      const buy = buys[n % buys.length];
      let pool = await findStock(branch, buy, heavy ? 600 : 60);
      if (!pool.length) pool = await findStock(branch, R.pick(['plate', 'sheet', 'bar', 'tube']), 60);
      pool = pool.filter((c) => !out.some((o) => o.coil.id === c.id));
      if (!pool.length) continue;
      if (heavy) pool = pool.sort((a, b) => num(b.qtyAvailable) * num(b.basePriceCwt) - num(a.qtyAvailable) * num(a.basePriceCwt)).slice(0, 6);
      const line = lineFrom(R.pick(pool), heavy ? 'A' : cust.tier, heavy ? 3 : 1);
      claimed.set(line.coil.id, (claimed.get(line.coil.id) || 0) + line.qty);
      out.push(line);
    }
    return out;
  }
  const poRef = (cust) => (cust.po ? `${R.pick(['PO ', 'PO-', 'P', ''])}${R.int(20000, 98999)}` : R.pick([`Verbal ${cust.contactName?.split(' ')[0] || ''}`.trim(), `Job ${R.int(300, 990)}`, 'Shop stock']));

  // ── the shop floor ───────────────────────────────────────────────────────────────────────────────────
  function freeOperator(branch, kind, wcId, when) {
    const able = operators[branch].filter((o) => o.kinds.includes(kind));
    const pool = able.length ? able : operators[branch];
    const free = pool.filter((o) => o.freeAt <= when.getTime());
    const best = (free.length ? free : pool).sort((a, b) => (a.freeAt - b.freeAt) || ((b.home === wcId) - (a.home === wcId)))[0];
    return best;
  }
  /** One job through its plan: each step started and finished by an operator, then inspection, packing and staging. */
  function runJob(o, job, t0) {
    const d = job.dur; const b = o.branch; const stop = o.stopAt;
    const cutKind = job.line.kinds.find((k) => wcAt(b, k).length) || 'SAW';
    const ops = [{ workCenterType: cutKind, name: OP_NAME[cutKind], details: { qty: job.line.pieces, ...job.line.cut, notes: `Heat ${job.line.coil.heatNumber || 'on tag'}. Deburr and stack.` } }, { workCenterType: 'PACKOUT', name: OP_NAME.PACKOUT }];
    if (stop === 'allocated') return;
    Q.at(C.after(t0, d.toPlan), `plan ${job.jobNumber}`, async ({ target }) => {
      await A.post(who(b, 'planner'), `/api/jobs/${job.id}/plan`, { locationId: locs[b].id, dueDate: soon(o.leadDays), operations: ops, thickness: num(job.line.coil.thicknessIn) || undefined, ...job.line.cut });
      Q.at(C.after(target, d.toSchedule), `schedule ${job.jobNumber}`, async ({ target: t1 }) => {
        await A.post(who(b, 'planner'), '/api/v1/dispatch/run', { locationId: locs[b].id });
        const plan = (await A.get(who(b, 'planner'), `/api/jobs/${job.id}/plan`)).body;
        job.ops = plan.operations || [];
        if (stop === 'scheduled') return;
        startOp(o, job, 0, C.after(t1, d.toStart));
      });
    });
  }
  function startOp(o, job, i, when) {
    const b = o.branch; const d = job.dur; const op = job.ops[i];
    if (!op) return;
    const kind = op.requiredWorkCenterType;
    const wcId = op.assignedWorkCenterId || wcAt(b, kind)[0]?.id;
    const length = i === 0 ? d.cut : d.pack;
    const person = freeOperator(b, kind, wcId, when);
    let start = new Date(Math.max(when.getTime(), person.freeAt));
    // Nobody leaves a clock running overnight: a step that would not be finished by closing time starts in the morning.
    let end = C.after(start, length);
    if (localDay(end).d !== localDay(start).d && !(o.stopAt === 'inProcess' && i === 0)) { start = C.after(start, (new Date(zoned(localDay(start).y, localDay(start).m, localDay(start).d, 17, 30)).getTime() - start.getTime()) / 3_600_000 + hrs(0.1, 1.2)); end = C.after(start, length); }
    person.freeAt = end.getTime() + 5 * 60_000;
    Q.at(start, `start ${op.name} ${job.jobNumber}`, async () => {
      await A.post(who(b, 'planner'), `/api/v1/operations/${op.id}/start`, { operatorId: person.id, workCenterId: wcId });
      if (o.stopAt === 'inProcess' && i === 0) return;
      Q.at(end, `finish ${op.name} ${job.jobNumber}`, async ({ target }) => {
        await A.post(who(b, 'planner'), `/api/v1/operations/${op.id}/complete`, {});
        if (i + 1 < job.ops.length) return startOp(o, job, i + 1, C.after(target, d.toPack));
        if (o.stopAt === 'waitingQc') return;
        Q.at(C.after(target, d.toInspect), `inspect ${job.jobNumber}`, async ({ target: t2 }) => {
          const status = (await A.get(who(b, 'planner'), `/api/jobs/${job.id}`)).body.status;
          if (status === 'WAITING_QC') {
            const ins = (await A.post(who(b, 'planner'), '/api/qc/inspections', { jobId: job.id })).body.data;
            await A.post(who(b, 'planner'), `/api/qc/inspections/${ins.id}/pass`, { checklist: (ins.checklist || []).map((x) => ({ ...x, result: 'PASS' })), notes: R.pick(['Dimensions within tolerance. Tags match the heat.', 'Checked first and last piece. Good.', 'Cut length and squareness good. Surface clean.', 'Piece count verified against the order.']) });
          }
          Q.at(C.after(t2, d.toPackage), `pack ${job.jobNumber}`, async ({ target: t3 }) => {
            const pkg = (await A.post(who(b, 'shipping'), '/api/drop-tags/packages', { packageType: job.line.plastic || ['SHEET', 'PLATE'].includes(job.line.coil.form) ? 'SKID' : 'BUNDLE', orderId: o.id, orderLineId: job.lineId, jobId: job.id }, { allow: [400] }));
            const made = pkg.status === 400 ? (await A.post(who(b, 'shipping'), '/api/drop-tags/packages', { packageType: 'BUNDLE', orderId: o.id, orderLineId: job.lineId, jobId: job.id })).body : pkg.body;
            job.pkg = made;
            await A.post(who(b, 'shipping'), `/api/drop-tags/packages/${made.id}/items`, { coilId: job.line.coil.id, pieces: job.line.pieces, weightLbs: job.line.qty, dimensions: { thicknessIn: num(job.line.coil.thicknessIn) || undefined, ...job.line.cut } });
            await A.post(who(b, 'shipping'), `/api/drop-tags/packages/${made.id}/ready`, { grossWeightLbs: money(job.line.qty + (job.line.qty > 1500 ? 60 : 25)) });
            if (o.stopAt === 'packaging') return;
            Q.at(C.after(t3, d.toSeal), `tag and seal ${job.jobNumber}`, async ({ target: t4 }) => {
              await A.post(who(b, 'shipping'), `/api/drop-tags/packages/${made.id}/qc-release`, { notes: 'Count and tags checked.' });
              const tag = (await A.post(who(b, 'shipping'), '/api/drop-tags', { packageId: made.id })).body.dropTag;
              await A.post(who(b, 'shipping'), `/api/drop-tags/${tag.id}/validate`, {});
              await A.post(who(b, 'shipping'), `/api/drop-tags/${tag.id}/print`, { stationId: `${b}-PACK-1` });
              await A.post(who(b, 'shipping'), `/api/drop-tags/${tag.id}/apply`, { packageScanValue: made.packageId });
              await A.post(who(b, 'shipping'), `/api/drop-tags/packages/${made.id}/seal`, { sealId: `S-${R.int(10000, 99999)}` });
              Q.at(C.after(t4, d.toStage), `stage ${job.jobNumber}`, async ({ target: t5 }) => {
                await A.post(who(b, 'shipping'), `/api/jobs/${job.id}/status`, { status: 'READY_TO_SHIP', note: 'Staged at the dock' });
                job.staged = true; job.stagedAt = t5;
                maybeShip(o, t5);
              });
            });
          });
        });
      });
    });
  }
  /** Plans a shipment once the jobs that go on it are staged: the whole order, or the first line of a split order. */
  function maybeShip(o, t) {
    if (o.stopAt === 'staged') return;
    if (!o.groups) o.groups = o.split && o.jobs.length > 1 ? [o.jobs.slice(0, 1), o.jobs.slice(1)] : [o.jobs];
    for (const [g, group] of o.groups.entries()) {
      if (!group.length || group.shipPlanned || !group.every((j) => j.staged)) continue;
      group.shipPlanned = true;
      const d = o.dur; const b = o.branch; const cust = o.cust;
      Q.at(C.after(t, d.toShipPlan), `plan shipment ${o.orderNumber}${o.split ? ` part ${g + 1}` : ''}`, async ({ target }) => {
        const own = cust.ship === 'DELIVERY' && !['OH', 'IN'].includes(cust.state) ? true : R.chance(0.35);
        const carrier = own ? null : R.pick(carriers);
        const weight = money(group.reduce((s, j) => s + j.line.qty, 0));
        const sh = (await A.post(who(b, 'shipping'), '/api/shipments', {
          orderId: o.id, fromLocationId: locs[b].id, ...(carrier ? { carrierId: carrier.id, carrierName: carrier.name } : { carrierName: 'Location truck', truckNumber: R.pick(TRUCKS[b]), driverName: R.pick(DRIVERS[b]) }),
          scheduledDate: new Date(Date.now() + d.toDispatch * 3_600_000).toISOString(), totalWeightLb: weight, notes: cust.window ? `Receiving ${cust.window}` : undefined,
          items: group.map((j) => ({ orderLineId: j.lineId, qtyShipped: j.line.qty, weightLb: j.line.qty })),
        })).body;
        await A.put(who(b, 'shipping'), `/api/shipments/${sh.id}`, { bolNumber: `BOL-${sh.shipmentNumber.replace(/\D/g, '')}` });
        // One stop: the customer's receiving dock. The application has no screen that writes stops yet.
        await q(`INSERT INTO "ShipmentStop" (id, "shipmentId", "stopNumber", address, city, state, "zipCode", "scheduledTime", notes) VALUES (gen_random_uuid()::text, $1, 1, $2, $3, $4, $5, $6, $7)`,
          [sh.id, cust.address, cust.city, cust.state, cust.zip, new Date(Date.now() + (d.toDispatch + d.toDeliver) * 3_600_000), `${cust.name}, receiving. ${cust.window}`]);
        if (o.stopAt === 'shipPlanned') return;
        Q.at(C.after(target, d.toDispatch), `dispatch ${sh.shipmentNumber}`, async ({ target: t1 }) => {
          const out = (await A.put(who(b, 'shipping'), `/api/shipments/${sh.id}/dispatch`, {})).body;
          if (out.invoice) { const inv = { id: out.invoice.id, number: out.invoice.invoiceNumber, total: num(out.invoice.totalAmount), o, at: t1 }; state.invoices.push(inv); planPayment(inv); }
          else warn(`${sh.shipmentNumber} left with no invoice: ${out.invoiceWarning || ''}`);
          await q(`UPDATE "ShipmentStop" SET "departedAt" = NULL WHERE "shipmentId" = $1`, [sh.id]);
          if (o.stopAt === 'inTransit') return;
          Q.at(C.after(t1, d.toDeliver), `deliver ${sh.shipmentNumber}`, async ({ target: t2 }) => {
            const signed = R.chance(0.9);
            await A.put(who(b, 'shipping'), `/api/shipments/${sh.id}/deliver`, signed ? { podSignature: R.pick(RECEIVERS) } : { noPodReason: 'Left at the dock per customer, nobody available to sign' });
            await q(`UPDATE "ShipmentStop" SET "arrivedAt" = now() - interval '20 minutes', "departedAt" = now() WHERE "shipmentId" = $1`, [sh.id]);
            o.deliveredAt = t2; o.shipments = (o.shipments || 0) + 1;
            if (o.returnLine && !o.returned) { o.returned = true; planReturn(o, t2); }
          });
        });
      });
    }
  }
  /** When and how the customer pays: by its terms, some early, some late, a few in two parts, a few not yet. */
  function planPayment(inv) {
    const cust = inv.o.cust;
    const terms = Number(/(\d+)/.exec(cust.terms)?.[1] || 30);
    const habit = cust.payHabit ?? (cust.payHabit = R.pick([-6, -3, -1, 0, 2, 4, 6, 9, 14, 24, 38]));
    const days = Math.max(2, terms + habit + R.int(-3, 3));
    const p = localDay(inv.at);
    let due = zoned(p.y, p.m, p.d + days, 10 + R.int(0, 5), R.int(0, 59));
    while (['Sat', 'Sun'].includes(localDay(due).weekday)) due = new Date(due.getTime() + 86_400_000);
    const method = R.pick(['CHECK', 'CHECK', 'ACH', 'ACH', 'WIRE']);
    const ref = () => (method === 'CHECK' ? `CK ${R.int(10200, 48999)}` : method === 'ACH' ? `ACH ${R.int(100000, 999999)}` : `WIRE ${R.int(1000000, 9999999)}`);
    /** `share` of what is still open on the invoice (1 = all of it). */
    const pay = (share, note) => async () => {
      const fresh = (await A.get(corp('cfo'), `/api/invoices/${inv.id}`)).body;
      const open = num(fresh.balance ?? (num(fresh.totalAmount) - num(fresh.paidAmount)));
      const take = share >= 1 ? money(open) : money(open * share);
      if (!(take > 0)) return;
      await A.post(corp('cfo'), `/api/invoices/${inv.id}/payments`, { amount: take, paymentMethod: method, referenceNumber: ref(), notes: note || undefined });
    };
    if (R.chance(0.14)) {
      Q.at(due, `part payment ${inv.number}`, pay(R.pick([0.4, 0.5, 0.6]), 'Partial payment received'));
      let rest = new Date(due.getTime() + R.int(6, 16) * 86_400_000);
      while (['Sat', 'Sun'].includes(localDay(rest).weekday)) rest = new Date(rest.getTime() + 86_400_000);
      Q.at(rest, `balance ${inv.number}`, pay(1, 'Balance received'));
    } else Q.at(due, `payment ${inv.number}`, pay(1, null));
  }
  function planReturn(o, deliveredAt) {
    const job = o.jobs[o.jobs.length - 1]; const b = o.branch;
    const part = o.returnLine;
    Q.at(C.after(deliveredAt, hrs(6, 30)), `return on ${o.orderNumber}`, async ({ target }) => {
      const qty = part.all ? job.line.qty : money(job.line.qty * part.share);
      const ret = (await A.post(who(b, 'sales1'), '/api/returns', { orderId: o.id, reason: part.reason, notes: part.notes, lines: [{ orderLineId: job.lineId, quantity: qty, disposition: part.disposition }] })).body;
      const id = ret.id || ret.data?.id;
      if (part.open) return;
      Q.at(C.after(target, hrs(8, 28)), `receive return on ${o.orderNumber}`, async () => {
        const lines = ((await A.get(who(b, 'sales1'), `/api/returns/${id}`)).body.lines || []).map((l) => ({ lineId: l.id, coilId: job.line.coil.id }));
        await A.post(who(b, 'receiving'), `/api/returns/${id}/receive`, { lines });
        const got = (await A.get(who(b, 'sales1'), `/api/returns/${id}`)).body;
        if (!got.creditMemo && !got.credit && !(got.invoices || []).length) await A.post(who(b, 'manager'), `/api/returns/${id}/credit`, {}, { allow: [400, 409] });
      });
    });
  }

  // ── a sales order from the desk ────────────────────────────────────────────────────────────────────────────
  const durations = () => ({ toAllocate: hrs(0.2, 2), toPlan: hrs(0.8, 5), toSchedule: hrs(0.2, 1.2), toStart: hrs(2.5, 16), cut: hrs(0.6, 3.2), toPack: hrs(0.15, 1.5), pack: hrs(0.25, 0.8), toInspect: hrs(0.15, 1), toPackage: hrs(0.2, 1.5), toSeal: hrs(0.3, 1.2), toStage: hrs(0.1, 0.6), toShipPlan: hrs(0.5, 4), toDispatch: hrs(2, 9), toDeliver: hrs(1.5, 6) });
  const UPTO = { entered: [], creditHold: [], released: [], allocated: ['toAllocate'], scheduled: ['toAllocate', 'toPlan', 'toSchedule'], inProcess: ['toAllocate', 'toPlan', 'toSchedule', 'toStart'], waitingQc: ['toAllocate', 'toPlan', 'toSchedule', 'toStart', 'cut', 'toPack', 'pack'] };
  UPTO.packaging = [...UPTO.waitingQc, 'toInspect', 'toPackage']; UPTO.staged = [...UPTO.packaging, 'toSeal', 'toStage']; UPTO.shipPlanned = [...UPTO.staged, 'toShipPlan']; UPTO.inTransit = [...UPTO.shipPlanned, 'toDispatch'];
  /** After the order exists and is confirmed: reserve the stock, then each line's job goes to the floor. */
  function afterConfirmed(o, t) {
    const b = o.branch;
    if (o.stopAt === 'released') return;
    Q.at(C.after(t, o.dur.toAllocate), `reserve stock ${o.orderNumber}`, async ({ target }) => {
      const full = (await A.get(who(b, 'sales1'), `/api/orders/${o.id}`)).body;
      const jobs = (await A.get(who(b, 'planner'), `/api/jobs?orderId=${o.id}`)).body;
      o.jobs = [];
      for (const [n, line] of o.lines.entries()) {
        const ol = full.lines.find((x) => x.lineNumber === n + 1);
        await A.post(who(b, 'sales1'), `/api/orders/${o.id}/allocate`, { lineId: ol.id, coilId: line.coil.id, qty: line.qty });
        const job = jobs.find((j) => j.orderLineId === ol.id);
        if (!job) { warn(`${o.orderNumber} line ${n + 1} has no job`); continue; }
        o.jobs.push({ id: job.id, jobNumber: job.jobNumber, lineId: ol.id, line, dur: n === 0 ? o.dur : { ...durations(), toPlan: o.dur.toPlan + 0.1 * n } });
      }
      for (const job of o.jobs) runJob(o, job, target);
    });
  }
  function salesOrder(spec) {
    const cust = customers[spec.customer]; const b = spec.branch || cust.branch;
    const o = { cust, branch: b, stopAt: spec.stopAt || null, dur: spec.dur || durations(), split: Boolean(spec.split), returnLine: spec.returnLine || null, leadDays: spec.leadDays || R.int(4, 9), lines: [], jobs: [] };
    state.orders.push(o);
    Q.at(spec.at, `order for ${cust.code}`, async ({ target }) => {
      o.lines = await pickLines(cust, b, spec.lines || 1, { heavy: spec.heavy });
      // An order meant to wait on a credit hold has to be bigger than the account's limit.
      for (let extra = 0; spec.heavy && extra < 8 && o.lines.reduce((t, l) => t + l.qty * l.unitPrice, 0) < cust.limit * 1.2; extra += 1) {
        const more = (await pickLines(cust, b, 1, { heavy: true })).filter((l) => !o.lines.some((x) => x.coil.id === l.coil.id));
        o.lines.push(...more);
      }
      if (!o.lines.length) throw new Error(`no stock for ${cust.code} at ${b}`);
      const seller = who(b, spec.rep || (R.chance(0.6) ? 'sales1' : 'sales2'));
      const made = (await A.post(seller, '/api/orders/intake', {
        source: spec.source || R.pick(['PHONE', 'PHONE', 'EMAIL', 'EMAIL', 'WALK_IN']), division: o.lines[0].plastic ? 'PLASTICS' : 'METALS', location: b, priority: spec.priority || (R.chance(0.12) ? 'RUSH' : 'STANDARD'),
        customerId: cust.id, customerName: cust.name, poNumber: poRef(cust), requestedDate: soon(o.leadDays).slice(0, 10), notes: spec.notes || undefined,
        lines: o.lines.map((l) => ({ productId: l.coil.productId, gradeId: l.coil.gradeId, description: l.description, qty: l.qty, uom: 'LB', unitPrice: l.unitPrice, thicknessIn: num(l.coil.thicknessIn) || undefined, ...l.cut, processes: [{ name: PROCESS_NAME[l.kinds[0]] || 'Cut to size' }] })),
      })).body.data;
      o.id = made.id; o.orderNumber = made.orderNumber;
      if (o.stopAt === 'entered') { await A.post(seller, `/api/orders/intake/${o.id}/submit`, {}); return; }
      const sub = (await A.post(seller, `/api/orders/intake/${o.id}/submit`, { createWorkOrders: true })).body;
      if (sub.data.status === 'HOLD' || sub.creditHold) {
        o.held = true;
        if (o.stopAt === 'creditHold') return;
        Q.at(C.after(target, hrs(1.5, 6)), `release credit hold ${o.orderNumber}`, async ({ target: t1 }) => {
          await A.post(corp('credit'), `/api/orders/${o.id}/credit-release`, { note: R.pick(['Payment received this morning, account is current.', 'Approved by the controller: long-standing account, check is in the mail.', 'One-time approval over the limit for this job.']) });
          await A.post(seller, `/api/orders/intake/${o.id}/create-work-orders`, {});
          afterConfirmed(o, t1);
        });
        return;
      }
      if (o.stopAt === 'creditHold') warn(`${o.orderNumber} for ${cust.code} was meant to be held for credit and was not`);
      afterConfirmed(o, target);
    });
    return o;
  }

  // ── requests for quote and quotes ─────────────────────────────────────────────────────────────────────────
  function quoteFlow(spec) {
    const cust = customers[spec.customer]; const b = cust.branch; const seller = who(b, spec.rep || 'sales2');
    Q.at(spec.at, `request for quote from ${cust.code}`, async ({ target }) => {
      const lines = await pickLines(cust, b, spec.lines || R.int(1, 3));
      if (!lines.length) throw new Error(`no stock to quote for ${cust.code}`);
      // A quote does not hold stock: the claim is given back, and taken again when the order is entered.
      const give = () => lines.forEach((l) => claimed.set(l.coil.id, Math.max(0, (claimed.get(l.coil.id) || 0) - l.qty)));
      if (spec.outcome !== 'won') give();
      const rfq = (await A.post(seller, '/api/rfqs', {
        customerId: cust.id, contactName: cust.contactName, contactEmail: cust.contactEmail, contactPhone: cust.phone, requestedDate: soon(R.int(7, 16)),
        notes: spec.notes || R.pick(['Please quote cut to size, delivered.', 'Need price and lead time by end of day.', 'Quote with mill certs. Will call if truck is tight.', 'Repeat of last month, same sizes.', null]),
        lines: lines.map((l) => ({ productId: l.coil.productId, description: l.description, requestedQty: l.qty, unit: 'LB', gradeId: l.coil.gradeId, thicknessIn: num(l.coil.thicknessIn) || undefined, ...l.cut, certRequirements: cust.type === 'OEM' ? ['MTR'] : undefined })),
      })).body;
      state.rfqs += 1;
      if (spec.outcome === 'new') return;
      Q.at(C.after(target, hrs(1, 7)), `quote ${rfq.rfqNumber}`, async ({ target: t1 }) => {
        const quote = (await A.post(seller, `/api/rfqs/${rfq.id}/quotes`, {
          paymentTerms: cust.terms, freightTerms: cust.tier === 'A' ? 'Prepaid, our truck' : 'FOB origin', notes: R.pick(['Stock on the floor. Ships in 3 to 5 working days after order.', 'Price holds for 30 days. Subject to prior sale.', 'Includes cutting and mill test reports.']),
          lines: rfq.lines.map((rl, i) => ({ rfqLineId: rl.id, unitPrice: lines[i].unitPrice, priceUnit: 'LB', leadTimeDays: R.int(3, 8) })),
        })).body;
        state.quotes += 1;
        if (spec.outcome === 'draft') return;
        Q.at(C.after(t1, hrs(0.3, 3)), `send ${quote.quoteNumber}`, async ({ target: t2 }) => {
          await A.post(seller, `/api/quotes/${quote.id}/send`, {});
          if (spec.outcome === 'sent' || spec.outcome === 'expired') return;
          Q.at(C.after(t2, hrs(3, 30)), `${spec.outcome} ${quote.quoteNumber}`, async ({ target: t3 }) => {
            if (spec.outcome === 'lost') {
              await A.post(seller, `/api/quotes/${quote.id}/reject`, { reason: R.pick(['Lost on price to a competitor', 'Customer job was cancelled', 'Lead time too long, bought elsewhere', 'Customer went with imported material', 'Project postponed to next quarter']) });
              return;
            }
            const acc = (await A.post(seller, `/api/quotes/${quote.id}/accept`, { poReference: poRef(cust), shipToAddress: cust.address, shipToCity: cust.city, shipToState: cust.state, shipToZip: cust.zip })).body;
            const o = { cust, branch: b, stopAt: spec.stopAt || null, dur: durations(), split: false, returnLine: spec.returnLine || null, leadDays: R.int(4, 9), lines, jobs: [], id: acc.order.id, orderNumber: acc.order.orderNumber };
            state.orders.push(o);
            if (acc.creditHold) {
              await A.post(corp('credit'), `/api/orders/${o.id}/credit-release`, { note: 'Quoted job, approved by the credit manager.' });
            }
            await A.post(seller, `/api/orders/intake/${o.id}/create-work-orders`, {});
            afterConfirmed(o, t3);
          });
        });
      });
    });
  }

  // ── the 90 days ──────────────────────────────────────────────────────────────────────────────────────────
  const byBranch = (b) => CUSTOMERS.filter((c) => c.branch === b).map((c) => c.code);
  const weight = (code) => ({ A: 5, B: 3, C: 2, D: 1 }[customers[code].tier]);
  const pickCustomer = (b) => { const pool = byBranch(b).flatMap((c) => Array(weight(c)).fill(c)); return R.pick(pool); };
  const hour = () => [7 + R.int(0, 8), R.int(0, 59)];

  // Orders taken at the desk, days 88 to 10: all the way through to paid.
  const RETURNS = [
    { reason: 'Cut 1/4" short of the print', disposition: 'SCRAP', share: 0.25, notes: 'Customer measured 47-3/4". Recut and reship on a new order.' },
    { reason: 'Wrong grade pulled for one bundle', disposition: 'RESTOCK', share: 0.5, notes: 'Tags read correctly; material goes back to stock.' },
    { reason: 'Surface rust on arrival', disposition: 'SCRAP', share: 0.2, notes: 'Photos on file. Credit for the affected pieces.' },
    { reason: 'Customer ordered too many pieces', disposition: 'RESTOCK', share: 0.3, notes: '15% restocking fee waived by the location manager.' },
    { reason: 'Damaged in transit, bent corners', disposition: 'SCRAP', share: 0.15, notes: 'Noted on the bill of lading at delivery.', open: true },
  ];
  let n = 0;
  for (let day = 88; day >= 10; day -= 1) {
    { const t = localDay(now); if (['Sat', 'Sun'].includes(localDay(zoned(t.y, t.m, t.d - day, 12)).weekday)) continue; }
    const count = R.pick([0, 0, 1, 1, 1, 2]);
    for (let k = 0; k < count; k++) {
      const b = BRANCHES[n % BRANCHES.length]; const [hh, mm] = hour();
      const spec = { customer: pickCustomer(b), at: C.day(day, hh, mm), lines: R.pick([1, 1, 1, 2, 2, 3]) };
      if (n % 9 === 4) spec.split = true, spec.lines = Math.max(2, spec.lines);
      if (n % 11 === 6 && RETURNS.length && day > 22) spec.returnLine = RETURNS.shift();
      if (n % 3 === 1 && day > 16) quoteFlow({ ...spec, at: C.day(day + 2, hh, mm), outcome: 'won', lines: Math.min(2, spec.lines) });
      else salesOrder(spec);
      n += 1;
    }
  }
  // The last two weeks: one order standing at every stage of the flow, at every location in turn.
  const recent = [
    ['entered', 2], ['creditHold', 3], ['released', 2], ['allocated', 4], ['scheduled', 5], ['inProcess', 5], ['waitingQc', 2], ['packaging', 3], ['staged', 4], ['shipPlanned', 3], ['inTransit', 4],
  ];
  const holdAccounts = ['OLIVETSIGN', 'CALHOUNHVAC', 'DIMONDALECT'];
  let m = 0;
  for (const [stage, count] of recent) {
    for (let k = 0; k < count; k++) {
      const b = BRANCHES[m % BRANCHES.length];
      const dur = durations();
      const sinceEnd = stage === 'inProcess' ? hrs(0.2, 2.2) : stage === 'entered' || stage === 'creditHold' ? hrs(0.3, 9) : hrs(0.3, 6);
      const total = UPTO[stage].reduce((s, key) => s + dur[key], 0);
      const entered = before(L, sinceEnd + total + (stage === 'inProcess' ? 0 : 0));
      const spec = { at: entered, stopAt: stage, dur, lines: stage === 'creditHold' ? 3 : R.pick([1, 1, 2]) };
      if (stage === 'creditHold') { spec.customer = holdAccounts[k % holdAccounts.length]; spec.branch = customers[spec.customer].branch; spec.heavy = true; }
      else spec.customer = pickCustomer(b);
      salesOrder(spec);
      m += 1;
    }
  }

  // Quotes that did not become orders, and the ones still open.
  const outcomes = [...Array(13).fill('lost'), ...Array(9).fill('expired')];
  outcomes.forEach((outcome, i) => {
    const b = BRANCHES[i % BRANCHES.length]; const [hh, mm] = hour();
    quoteFlow({ customer: pickCustomer(b), at: C.day(outcome === 'expired' ? 88 - (i - 13) * 4 : 82 - i * 6, hh, mm), outcome, rep: i % 2 ? 'sales1' : 'sales2' });
  });
  ['sent', 'sent', 'sent', 'sent', 'sent', 'sent', 'sent', 'draft', 'draft', 'new', 'new', 'new', 'lost', 'sent'].forEach((outcome, i) => {
    const b = BRANCHES[i % BRANCHES.length];
    quoteFlow({ customer: pickCustomer(b), at: before(L, 2 + i * 5.5), outcome, rep: i % 2 ? 'sales1' : 'sales2' });
  });

  moreFlows({ Q, C, R, A, L, locs, customers, who, corp, before, hrs, soon, hour, findStock, claimed, state, warn, CATEGORIES });

  // The day's sign-ins: everyone was at work on the last working day.
  STAFF.forEach((s, i) => Q.at(before(L, 0.2 + (i % 10) * 0.02), `sign-in ${s.email}`, async () => { await A.login(s.email, GEN_PASSWORD); }));

  const stats = await Q.run();
  report.stats = { ran: stats.ran, failed: stats.failed, future: stats.future };
  report.failures = stats.failures;
  report.orders = state.orders.length; report.invoices = state.invoices.length; report.rfqs = state.rfqs; report.quotes = state.quotes; report.purchaseOrders = state.pos;
  report.latest = L.toISOString();
  return report;
}
