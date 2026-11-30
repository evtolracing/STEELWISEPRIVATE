#!/usr/bin/env node
// Freight Comparison, Route View, Executive Simulation and the Digital Twin (2026-12-01), in a real browser on the
// QA server and QA database. Before this they showed made-up carriers, routes, figures and plants under a notice.
// Every screen is operated (add, change, remove, choose, reorder, run, save, compare, filter, refresh) and what it
// shows is compared with the server's own answer or the database. The walk fails if a screen says its figures are
// made up, or the browser logs an error.
//   DATABASE_URL=postgresql://postgres:password@localhost:5432/steelwise_qa_freight_sim node qa/sim/ui-freight-sim.cjs --app http://localhost:5271 --api http://localhost:3071
const { chromium } = require('playwright');
const path = require('path');

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > -1 ? process.argv[i + 1] : d; };
const APP = arg('app', 'http://localhost:5199');
const API = arg('api', 'http://localhost:3001');
let passed = 0;
const failed = [];
const check = (name, ok, detail = '') => { if (ok) passed += 1; else failed.push(`${name} ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`.slice(0, 460)); };
const DAY = 86400000;
const money = (n) => `$${Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const MADE_UP = /\b(sample|demo|mock|lorem|placeholder)\b|test data/i;

(async () => {
  if (!/(localhost|127\.0\.0\.1).*qa/.test(process.env.DATABASE_URL || '')) throw new Error('Refusing: DATABASE_URL is not a local QA database');
  const { PrismaClient } = require(path.resolve(__dirname, '../../src/backend/node_modules/@prisma/client'));
  const prisma = new PrismaClient();
  const owner = await fetch(`${API}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'qa-admin@qa.test', password: 'qa-password-1' }) }).then((r) => r.json());
  if (!owner.token) throw new Error('QA sign-in failed. Is the QA server running with the fixtures loaded?');
  const call = async (method, url, body) => {
    const r = await fetch(API + url, { method, headers: { authorization: `Bearer ${owner.token}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: await r.json().catch(() => null), headers: r.headers };
  };
  const get = async (url) => (await call('GET', url)).body;

  // ── What this run needs on file ──
  const stamp = Date.now().toString(36).toUpperCase().slice(-6);
  const branch = await prisma.location.findFirst({ where: { code: 'QA-L01' } });
  const before = { postalCode: branch.postalCode, lat: branch.lat, lng: branch.lng };
  await prisma.location.update({ where: { id: branch.id }, data: { postalCode: '43215', lat: null, lng: null } }); // Columbus, OH
  const customer = await prisma.organization.findFirst({ where: { code: 'QA-C05' } });
  const order = await prisma.order.create({
    data: {
      orderNumber: `QFS-SO-${stamp}`, orderType: 'SO', status: 'CONFIRMED', buyerId: customer.id, createdById: owner.user.id, locationId: branch.id, promisedDate: new Date(Date.now() + 3 * DAY),
      shipToAddress: '2200 Fairwood Ave', shipToCity: 'Dayton', shipToState: 'OH', shipToZip: '45402', subtotal: 2604, totalAmount: 2604,
      lines: { create: [{ lineNumber: 1, description: 'A36 plate 1/2 x 48 x 96', qtyOrdered: 4200, unit: 'LB', unitPrice: 0.62, priceUnit: 'LB', extendedPrice: 2604 }] },
    },
    include: { lines: true },
  });
  const shipment = await prisma.shipment.create({
    data: { shipmentNumber: `QFS-${stamp}`, orderId: order.id, fromLocationId: branch.id, status: 'PENDING', scheduledDate: new Date(Date.now() + DAY), items: { create: [{ orderLineId: order.lines[0].id, qtyShipped: 4200, weightLb: 4200 }] } },
  });
  // The plant: one saw running a job with one more waiting and half an hour on the clock today; the laser down.
  const centers = await prisma.workCenter.findMany({ where: { locationId: branch.id }, orderBy: { code: 'asc' } });
  const saw = centers.find((c) => c.type === 'SAW');
  const laser = centers.find((c) => c.type === 'LASER');
  const jobRun = await prisma.job.create({ data: { jobNumber: `QFS-J1-${stamp}`, status: 'IN_PROCESS', orderId: order.id, workCenterId: saw.id, operationType: 'SAW', actualStart: new Date(Date.now() - 40 * 60000), scheduledStart: new Date(), scheduledEnd: new Date(Date.now() + 90 * 60000) } });
  const jobWait = await prisma.job.create({ data: { jobNumber: `QFS-J2-${stamp}`, status: 'SCHEDULED', orderId: order.id, workCenterId: saw.id, operationType: 'SAW', scheduledStart: new Date(), scheduledEnd: new Date(Date.now() + 120 * 60000) } });
  const dispatchJob = await prisma.dispatchJob.create({ data: { jobId: jobRun.id, jobNumber: jobRun.jobNumber, locationId: branch.id, operations: { create: [{ sequence: 1, name: 'Saw to length', requiredWorkCenterType: 'SAW', status: 'IN_PROCESS', assignedWorkCenterId: saw.id }] } }, include: { operations: true } });
  const dayStart = new Date(new Date(new Date().toLocaleString('en-US', { timeZone: branch.timezone || 'America/Detroit' })).setHours(0, 0, 0, 0));
  const sinceMidnight = Date.now() - (Date.now() - (new Date(new Date().toLocaleString('en-US', { timeZone: branch.timezone || 'America/Detroit' })).getTime() - dayStart.getTime()));
  const clockMinutes = Math.max(1, Math.min(30, Math.floor(sinceMidnight / 60000) - 1));
  const log = await prisma.dispatchTimeLog.create({ data: { dispatchOperationId: dispatchJob.operations[0].id, jobId: jobRun.id, workCenterId: saw.id, status: 'COMPLETE', startAt: new Date(Date.now() - clockMinutes * 60000), endAt: new Date() } });
  let assetType = await prisma.assetType.findFirst();
  const madeType = !assetType;
  if (!assetType) assetType = await prisma.assetType.create({ data: { code: `QFS-${stamp}`, name: 'Fiber laser', category: 'PRODUCTION' } }).catch(async () => prisma.assetType.create({ data: { code: `QFS-${stamp}`, name: 'Fiber laser' } }));
  const asset = await prisma.asset.create({ data: { assetNumber: `QFS-A-${stamp}`, name: 'Fiber laser 6 kW', assetTypeId: assetType.id, siteId: branch.id, workCenterId: laser.id, status: 'OUT_OF_SERVICE', statusReason: 'Chiller fault, waiting on the service call' } });

  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1600, height: 1100 } });
  await context.addInitScript(([t, u]) => { localStorage.setItem('token', t); localStorage.setItem('user', JSON.stringify(u)); localStorage.removeItem('sw.branchId'); }, [owner.token, owner.user]);
  const page = await context.newPage();
  const consoleErrors = [];
  // A refusal the walk asks for on purpose (a 4xx answer) is logged by the browser as a failed request; that is not a fault.
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource: the server responded with a status of 4\d\d/.test(m.text())) consoleErrors.push(m.text().slice(0, 200)); });
  page.on('pageerror', (e) => consoleErrors.push(`page error: ${String(e.message).slice(0, 200)}`));
  const words = async (screen) => {
    const text = await page.locator('main').first().innerText().catch(async () => page.locator('body').innerText());
    const hit = text.match(MADE_UP);
    check(`${screen}: nothing on the screen says its figures are made up`, !hit && (await page.getByText('Sample screen').count()) === 0, hit ? hit[0] : '');
  };
  const pick = async (testId, optionName) => { await page.getByTestId(testId).click(); await page.getByRole('option', { name: optionName }).first().click(); };
  const made = { carrierIds: [], scenarioIds: [] };

  try {
    // ══ Freight Comparison: carriers and rates ══
    await page.goto(`${APP}/freight/comparison`);
    await page.getByTestId('freight-tab-rates').waitFor({ timeout: 30000 });
    await words('Freight Comparison');
    await page.getByTestId('freight-tab-rates').click();
    await page.getByTestId('carrier-rates').waitFor();
    const packCarriers = await get('/api/shipments/freight/carriers');
    await page.waitForFunction((n) => document.querySelectorAll('[data-testid="carrier-row"]').length === n || document.querySelector('[data-testid="carrier-none"]'), packCarriers.filter((c) => c.isActive).length, { timeout: 15000 });
    check('the carrier list shows the active carriers the server lists', (await page.getByTestId('carrier-row').count()) === packCarriers.filter((c) => c.isActive).length);

    const code = `NL${stamp.slice(-4)}`;
    const name = `Northline Flatbed ${stamp}`;
    await page.getByTestId('carrier-add').click();
    await page.getByTestId('carrier-code').fill(code);
    await page.getByTestId('carrier-save').click();
    await page.getByTestId('carrier-dialog-error').waitFor();
    check('a carrier with no name is refused with the reason', /needs a name/.test(await page.getByTestId('carrier-dialog-error').innerText()));
    await page.getByTestId('carrier-name').fill(name);
    await pick('carrier-type', 'Flatbed truckload');
    await page.getByTestId('carrier-miles-per-day').fill('400');
    await page.getByTestId('carrier-states').fill('OH, MI, IN');
    await page.getByTestId('carrier-save').click();
    await page.getByTestId('carrier-notice').waitFor();
    const row = () => page.locator(`[data-testid="carrier-row"][data-code="${code}"]`);
    await row().waitFor();
    const saved = await prisma.freightCarrier.findUnique({ where: { code } });
    made.carrierIds.push(saved?.id);
    check('a new carrier is saved with what was typed', saved && saved.name === name && saved.carrierType === 'FLATBED_TL' && saved.milesPerDay === 400 && saved.serviceStates.join() === 'IN,MI,OH', saved);
    check('the same code cannot be used twice', (await call('POST', '/api/shipments/freight/carriers', { code, name: 'Another' })).status === 409);

    await row().getByTestId('carrier-expand').click();
    await page.getByTestId('rate-none').waitFor();
    await page.getByTestId('rate-add').click();
    await page.getByTestId('rate-name').fill('Ohio lanes, per mile');
    await page.getByTestId('rate-save').click();
    await page.getByTestId('rate-dialog-error').waitFor();
    check('a rate with no charge is refused with the reason', /rate per mile above zero/.test(await page.getByTestId('rate-dialog-error').innerText()));
    await page.getByTestId('rate-ratePerMile').fill('3');
    await page.getByTestId('rate-minimumCharge').fill('400');
    await page.getByTestId('rate-fuelSurchargePct').fill('20');
    await page.getByTestId('rate-tarpFee').fill('80');
    await page.getByTestId('rate-stopFee').fill('50');
    await page.getByTestId('rate-save').click();
    await page.getByTestId('rate-row').first().waitFor();
    await page.getByTestId('rate-add').click();
    await page.getByTestId('rate-name').fill('Flat local run');
    await pick('rate-basis', 'Flat charge');
    await page.getByTestId('rate-flatCharge').fill('9999');
    await page.getByTestId('rate-maxMiles').fill('5');
    await page.getByTestId('rate-save').click();
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="rate-row"]').length === 2, null, { timeout: 10000 });
    let rates = await prisma.freightCarrierRate.findMany({ where: { carrierId: saved.id }, orderBy: { name: 'asc' } });
    check('two rate lines are saved for the carrier', rates.length === 2 && Number(rates[1].ratePerMile) === 3 && Number(rates[1].minimumCharge) === 400 && Number(rates[1].fuelSurchargePct) === 20 && Number(rates[1].tarpFee) === 80 && rates[1].liftgateFee === null && rates[0].rateBasis === 'FLAT', rates.map((r) => r.name));
    await page.getByTestId('rate-row').filter({ hasText: 'Flat local run' }).getByTestId('rate-edit').click();
    await page.getByTestId('rate-flatCharge').fill('8888');
    await page.getByTestId('rate-save').click();
    await page.getByText('$8,888.00 flat').waitFor({ timeout: 10000 });
    check('a rate is changed', Number((await prisma.freightCarrierRate.findFirst({ where: { carrierId: saved.id, name: 'Flat local run' } })).flatCharge) === 8888);
    await page.getByTestId('rate-row').filter({ hasText: 'Flat local run' }).getByTestId('rate-delete').click();
    await page.getByTestId('carrier-confirm-remove').click();
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="rate-row"]').length === 1, null, { timeout: 10000 });
    check('a rate is removed', (await prisma.freightCarrierRate.count({ where: { carrierId: saved.id } })) === 1);

    await row().getByTestId('carrier-edit').click();
    await page.getByTestId('carrier-miles-per-day').fill('450');
    await page.getByTestId('carrier-save').click();
    await page.getByTestId('carrier-notice').waitFor();
    await page.waitForFunction(async () => true);
    check('a carrier is changed', (await prisma.freightCarrier.findUnique({ where: { code } })).milesPerDay === 450 || (await new Promise((r) => setTimeout(r, 800)), (await prisma.freightCarrier.findUnique({ where: { code } })).milesPerDay === 450));
    await row().getByTestId('carrier-toggle').click();
    await page.waitForFunction((c) => !document.querySelector(`[data-testid="carrier-row"][data-code="${c}"]`), code, { timeout: 10000 });
    check('a carrier made inactive leaves the active list', (await prisma.freightCarrier.findUnique({ where: { code } })).isActive === false);
    await pick('carrier-show', 'Inactive');
    await row().waitFor();
    check('the filter shows the inactive carrier', (await row().innerText()).includes('Inactive'));
    await row().getByTestId('carrier-toggle').click();
    await page.waitForFunction((c) => !document.querySelector(`[data-testid="carrier-row"][data-code="${c}"]`), code, { timeout: 10000 });
    await pick('carrier-show', 'Active');
    await row().waitFor();
    await page.reload();
    await page.getByTestId('freight-tab-rates').click();
    await row().waitFor({ timeout: 20000 });
    check('the carrier is still there after the page is loaded again', (await row().innerText()).includes(name));

    // ══ Freight Comparison: price a shipment and choose ══
    await page.getByTestId('freight-tab-compare').click();
    await page.getByTestId('freight-pick').waitFor();
    await page.getByTestId('freight-search').fill(shipment.shipmentNumber);
    const listRow = page.locator(`[data-testid="freight-shipment-row"][data-number="${shipment.shipmentNumber}"]`);
    await listRow.waitFor({ timeout: 15000 });
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="freight-shipment-row"]').length === 1, null, { timeout: 10000 });
    check('search narrows the shipments to the one asked for', (await listRow.innerText()).includes(customer.name) && (await listRow.innerText()).includes('No carrier chosen'));
    await listRow.click();
    await page.waitForURL(new RegExp(`/freight/comparison/${shipment.id}`));
    await page.getByTestId('freight-quotes').waitFor({ timeout: 20000 });
    let quote = await get(`/api/shipments/freight/shipments/${shipment.id}/quote`);
    check('the server prices the shipment from its lines and the ZIP areas', quote.load.weightLb === 4200 && quote.distance.source === 'ESTIMATE' && quote.distance.miles > 60 && quote.distance.miles < 110 && quote.load.destState === 'OH', { load: quote.load, distance: quote.distance });
    check('the screen shows the weight, the miles and where the miles come from', (await page.getByTestId('freight-weight').innerText()) === '4,200 lb' && (await page.getByTestId('freight-miles').innerText()) === `${quote.distance.miles} miles` && (await page.getByTestId('freight-distance-source').getAttribute('data-source')) === 'ESTIMATE' && /Estimate/.test(await page.getByTestId('freight-distance-source').innerText()));
    const shown = async () => page.getByTestId('freight-quote-row').evaluateAll((els) => els.map((e) => [e.getAttribute('data-code'), e.querySelector('[data-testid="freight-quote-total"]').innerText]));
    const want = (qd) => qd.quotes.filter((x) => x.available).map((x) => [x.code, money(x.total)]);
    check('every carrier that can take the load is listed with the server\'s price, cheapest first', JSON.stringify(await shown()) === JSON.stringify(want(quote)) && want(quote).length >= 1, { shown: await shown(), want: want(quote) });
    check('a carrier that cannot is listed with the reason', (await page.getByTestId('freight-quote-unavailable').count()) === quote.quotes.filter((x) => !x.available).length);
    const mine = () => page.locator(`[data-testid="freight-quote-row"][data-code="${code}"]`);
    const expectMine = (miles, extras = 0) => Math.round((Math.max(3 * miles, 400) * 1.2 + extras) * 100) / 100;
    check('the new carrier is priced by its rate: per mile, not below the minimum, plus fuel', (await mine().getByTestId('freight-quote-total').innerText()) === money(expectMine(quote.distance.miles)), await mine().innerText());

    await page.getByTestId('freight-accessorial-tarp').check();
    await page.waitForFunction((c) => /Tarp/.test(document.querySelector(`[data-testid="freight-quote-row"][data-code="${c}"]`)?.innerText || ''), code, { timeout: 10000 });
    quote = await get(`/api/shipments/freight/shipments/${shipment.id}/quote?accessorials=tarp`);
    check('an accessorial is added to the carriers that offer it, and the others say they do not', (await mine().getByTestId('freight-quote-total').innerText()) === money(expectMine(quote.distance.miles, 80)) && JSON.stringify(await shown()) === JSON.stringify(want(quote)) && (await page.getByTestId('freight-quote-unavailable').filter({ hasText: 'Tarp is not offered' }).count()) === quote.quotes.filter((x) => /Tarp is not offered/.test(x.reason || '')).length);

    await page.getByTestId('freight-miles-entered').fill('250');
    await page.getByTestId('freight-miles-use').click();
    await page.waitForFunction(() => document.querySelector('[data-testid="freight-distance-source"]')?.getAttribute('data-source') === 'ENTERED', null, { timeout: 10000 });
    check('miles typed in are used and labelled as entered by hand', (await page.getByTestId('freight-miles').innerText()) === '250 miles' && (await mine().getByTestId('freight-quote-total').innerText()) === money(expectMine(250, 80)));
    await mine().getByTestId('freight-choose').click();
    await page.getByTestId('freight-notice').waitFor({ timeout: 10000 });
    let db = await prisma.shipment.findUnique({ where: { id: shipment.id } });
    check('choosing a carrier saves it, its cost, transit days and distance on the shipment', db.freightCarrierId === saved.id && Number(db.freightCost) === expectMine(250, 80) && db.freightTransitDays === 1 && Number(db.freightDistanceMiles) === 250 && db.freightDistanceSource === 'ENTERED' && db.freightAccessorials.join() === 'tarp' && db.carrierName === name && db.freightQuotedById === owner.user.id, { cost: db.freightCost, days: db.freightTransitDays });
    check('the choice is written to the audit log', (await prisma.auditLog.count({ where: { resourceType: 'Shipment', resourceId: shipment.id, eventType: 'SHIPMENT_CARRIER_CHOSEN' } })) === 1);
    check('the price sent by a screen is never trusted: the server refuses a carrier whose rates do not apply', (await call('PUT', `/api/shipments/freight/shipments/${shipment.id}/carrier`, { carrierId: saved.id, accessorials: ['liftgate'] })).status === 409);
    await page.reload();
    await page.getByTestId('freight-chosen').waitFor({ timeout: 20000 });
    check('after loading the page again the chosen carrier, the entered miles and the tarp are still there', (await page.getByTestId('freight-chosen').innerText()).includes(name) && (await page.getByTestId('freight-chosen').innerText()).includes(money(expectMine(250, 80))) && (await mine().innerText()).includes('Chosen'));
    await page.waitForFunction(() => document.querySelector('[data-testid="freight-distance-source"]')?.getAttribute('data-source') === 'ENTERED', null, { timeout: 10000 });
    check('and the screen prices with them again', (await page.getByTestId('freight-accessorial-tarp').isChecked()) && (await page.getByTestId('freight-miles').innerText()) === '250 miles');
    check('a carrier chosen for a shipment cannot be removed', (await call('DELETE', `/api/shipments/freight/carriers/${saved.id}`)).status === 409);
    await page.getByTestId('freight-clear').click();
    await page.getByTestId('freight-chosen').waitFor({ state: 'detached', timeout: 10000 });
    db = await prisma.shipment.findUnique({ where: { id: shipment.id } });
    check('taking the choice back clears it on the shipment', db.freightCarrierId === null && db.freightCost === null && db.carrierName === null && (await page.getByTestId('freight-chosen').count()) === 0);
    await page.getByTestId('freight-miles-reset').click();
    await page.waitForFunction(() => document.querySelector('[data-testid="freight-distance-source"]')?.getAttribute('data-source') === 'ESTIMATE', null, { timeout: 10000 });
    await page.getByTestId('freight-accessorial-tarp').uncheck();
    await page.waitForFunction((c) => !/Tarp/.test(document.querySelector(`[data-testid="freight-quote-row"][data-code="${c}"]`)?.innerText || 'Tarp'), code, { timeout: 10000 });
    await mine().getByTestId('freight-choose').click();
    await page.getByTestId('freight-chosen').waitFor({ timeout: 10000 });
    db = await prisma.shipment.findUnique({ where: { id: shipment.id } });
    quote = await get(`/api/shipments/freight/shipments/${shipment.id}/quote`);
    check('chosen again on the estimated miles', db.freightCarrierId === saved.id && db.freightDistanceSource === 'ESTIMATE' && Number(db.freightCost) === expectMine(quote.distance.miles), db.freightCost);
    await words('Freight Comparison with a shipment');

    // The list filter: the shipment is now under "Carrier chosen".
    await page.getByTestId('freight-search').fill('');
    await pick('freight-view', 'Carrier chosen');
    await listRow.waitFor({ timeout: 10000 });
    const chosenList = await call('GET', '/api/shipments/freight/shipments?view=chosen');
    check('the "carrier chosen" filter lists the shipments the server lists', (await page.getByTestId('freight-shipment-row').count()) === chosenList.body.length && (await listRow.innerText()).includes(name));
    check('an unknown filter is refused', (await call('GET', '/api/shipments/freight/shipments?view=everything')).status === 400);

    // ══ Shipment Planner: a planned shipment opens the comparison ══
    await page.goto(`${APP}/freight/planner`);
    const planned = page.locator(`[data-testid="freight-planned-row"][data-number="${shipment.shipmentNumber}"]`);
    await planned.waitFor({ timeout: 20000 });
    check('the planner lists the shipment on the dock with its carrier and freight cost', (await planned.innerText()).includes(name) && (await planned.innerText()).includes(money(expectMine(quote.distance.miles))));
    check('the planner lists every shipment on the dock', (await page.getByTestId('freight-planned-row').count()) === (await get('/api/shipments/freight/shipments?view=open')).length);
    await planned.getByTestId('freight-planned-compare').click();
    await page.waitForURL(new RegExp(`/freight/comparison/${shipment.id}`), { timeout: 15000 });
    await page.getByTestId('freight-chosen').waitFor({ timeout: 20000 });
    check('"Compare freight" opens the comparison for that shipment', (await page.getByTestId('freight-shipment-number').innerText()) === shipment.shipmentNumber);

    // ══ Route View ══
    await page.getByTestId('freight-open-route').click();
    await page.waitForURL(new RegExp(`/freight/route/${shipment.id}`), { timeout: 15000 });
    await page.getByTestId('route-stop-table').waitFor({ timeout: 20000 });
    let route = await get(`/api/shipments/freight/shipments/${shipment.id}/route`);
    check('with no stops of its own the shipment delivers to the order\'s address, and the screen says so', route.stops.length === 1 && route.stops[0].saved === false && (await page.getByTestId('route-unsaved').count()) === 1 && (await page.getByTestId('route-stop-address').first().innerText()) === '2200 Fairwood Ave');
    check('the miles and where they come from are shown', (await page.getByTestId('route-miles').innerText()) === String(route.totals.miles) && (await page.getByTestId('route-source').getAttribute('data-source')) === 'ESTIMATE');
    check('with no map key the route is drawn from the ZIP areas', (await page.getByTestId('route-sketch').locator('circle').count()) === 2);
    await page.getByTestId('route-save-first').click();
    check('the stop form starts from the order\'s address', (await page.getByTestId('stop-address').inputValue()) === '2200 Fairwood Ave' && (await page.getByTestId('stop-zip').inputValue()) === '45402');
    await page.getByTestId('stop-save').click();
    await page.getByTestId('route-notice').waitFor({ timeout: 10000 });
    await page.getByTestId('stop-add').click();
    await page.getByTestId('stop-address').fill('880 Refugee Rd');
    await page.getByTestId('stop-city').fill('Pickerington');
    await page.getByTestId('stop-state').fill('OH');
    await page.getByTestId('stop-zip').fill('4314');
    await page.getByTestId('stop-save').click();
    await page.getByTestId('stop-dialog-error').waitFor();
    check('a stop with a ZIP code that is not five digits is refused with the reason', /five digits/.test(await page.getByTestId('stop-dialog-error').innerText()));
    await page.getByTestId('stop-zip').fill('43147');
    await page.getByTestId('stop-notes').fill('Call ahead, crane on site');
    await page.getByTestId('stop-save').click();
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="route-stop-row"]').length === 2, null, { timeout: 10000 });
    route = await get(`/api/shipments/freight/shipments/${shipment.id}/route`);
    let stops = await prisma.shipmentStop.findMany({ where: { shipmentId: shipment.id }, orderBy: { stopNumber: 'asc' } });
    check('two stops are saved in order', stops.length === 2 && stops[0].address === '2200 Fairwood Ave' && stops[1].zipCode === '43147' && stops[1].stopNumber === 2 && stops[1].notes === 'Call ahead, crane on site');
    const legText = async () => page.getByTestId('route-stop-leg').evaluateAll((els) => els.map((e) => e.innerText.split('\n')[0]));
    check('each stop shows the miles of its leg as the server works them out', JSON.stringify(await legText()) === JSON.stringify(route.stops.map((s) => `${s.leg.miles} mi`)), { shown: await legText(), want: route.stops.map((s) => s.leg.miles) });
    check('each stop shows an expected arrival, the second later than the first', route.stops.every((s) => s.leg.eta) && new Date(route.stops[1].leg.eta) > new Date(route.stops[0].leg.eta) && (await page.getByTestId('route-stop-eta').allInnerTexts()).every((t) => /\d{1,2}:\d{2}/.test(t)));
    check('the second stop adds its stop charge to the price', (await get(`/api/shipments/freight/shipments/${shipment.id}/quote`)).quotes.find((x) => x.code === code).stops === 50);
    await page.getByTestId('route-stop-row').nth(1).getByTestId('stop-up').click();
    await page.getByTestId('route-notice').waitFor({ timeout: 10000 });
    await page.waitForFunction(() => document.querySelector('[data-testid="route-stop-address"]')?.innerText === '880 Refugee Rd', null, { timeout: 10000 });
    stops = await prisma.shipmentStop.findMany({ where: { shipmentId: shipment.id }, orderBy: { stopNumber: 'asc' } });
    check('moving a stop earlier changes the order on file', stops[0].address === '880 Refugee Rd' && stops[1].address === '2200 Fairwood Ave' && stops[0].stopNumber === 1 && stops[1].stopNumber === 2);
    const milesAfter = (await get(`/api/shipments/freight/shipments/${shipment.id}/route`)).totals.miles;
    check('and the miles are worked out again for the new order', milesAfter !== route.totals.miles && (await page.getByTestId('route-miles').innerText()) === String(milesAfter), `${route.totals.miles} then ${milesAfter}`);
    await page.getByTestId('route-stop-row').first().getByTestId('stop-edit').click();
    await page.getByTestId('stop-notes').fill('Dock 3, 7 am to 3 pm');
    await page.getByTestId('stop-save').click();
    await page.getByText('Dock 3, 7 am to 3 pm').waitFor({ timeout: 10000 });
    check('a stop is changed', (await prisma.shipmentStop.findUnique({ where: { id: stops[0].id } })).notes === 'Dock 3, 7 am to 3 pm');
    await page.reload();
    await page.getByTestId('route-stop-table').waitFor({ timeout: 20000 });
    check('the stops are still there, in the new order, after the page is loaded again', (await page.getByTestId('route-stop-address').allInnerTexts()).join('|') === '880 Refugee Rd|2200 Fairwood Ave' && (await page.getByTestId('route-sketch').locator('circle').count()) === 3);
    check('a stop cannot be marked arrived while the shipment is on the dock', (await call('PUT', `/api/shipments/freight/stops/${stops[0].id}`, { arrivedAt: new Date().toISOString() })).status === 409 && (await page.getByTestId('stop-arrive').count()) === 0);
    await words('Route View');

    // On the road: the plan is fixed, the stops are marked.
    await prisma.shipment.update({ where: { id: shipment.id }, data: { status: 'IN_TRANSIT', shippedAt: new Date() } });
    await page.reload();
    await page.getByTestId('stop-arrive').first().waitFor({ timeout: 20000 });
    check('once it has left, stops can no longer be added, moved or removed', (await page.getByTestId('stop-add').count()) === 0 && (await page.getByTestId('stop-delete').count()) === 0 && (await call('POST', `/api/shipments/freight/shipments/${shipment.id}/stops`, { address: '1 Main St' })).status === 409);
    check('nor can its carrier be changed', (await call('PUT', `/api/shipments/freight/shipments/${shipment.id}/carrier`, { carrierId: saved.id })).status === 409);
    check('a stop cannot be marked departed before it is marked arrived', (await call('PUT', `/api/shipments/freight/stops/${stops[0].id}`, { departedAt: new Date().toISOString() })).status === 409);
    await page.getByTestId('stop-arrive').first().click();
    await page.getByTestId('stop-depart').first().waitFor({ timeout: 10000 });
    check('a stop is marked arrived', (await prisma.shipmentStop.findUnique({ where: { id: stops[0].id } })).arrivedAt !== null && /Arrived/.test(await page.getByTestId('route-stop-status').first().innerText()));
    await page.getByTestId('stop-depart').first().click();
    await page.waitForFunction(() => /Departed/.test(document.querySelector('[data-testid="route-stop-status"]')?.innerText || ''), null, { timeout: 10000 });
    check('and departed', (await prisma.shipmentStop.findUnique({ where: { id: stops[0].id } })).departedAt !== null);
    // Back on the dock to remove a stop.
    await prisma.shipment.update({ where: { id: shipment.id }, data: { status: 'PENDING', shippedAt: null } });
    await page.reload();
    await page.getByTestId('stop-delete').first().waitFor({ timeout: 20000 });
    await page.getByTestId('route-stop-row').first().getByTestId('stop-delete').click();
    await page.getByTestId('stop-confirm-remove').click();
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="route-stop-row"]').length === 1, null, { timeout: 10000 });
    stops = await prisma.shipmentStop.findMany({ where: { shipmentId: shipment.id } });
    check('removing a stop moves the rest up', stops.length === 1 && stops[0].stopNumber === 1 && stops[0].address === '2200 Fairwood Ave');
    await page.goto(`${APP}/freight/route/no-such-shipment`);
    await page.getByTestId('route-error').waitFor({ timeout: 20000 });
    check('a shipment that does not exist shows an error and no route', (await page.getByTestId('route-stop-table').count()) === 0);

    // The branch wall: a person at another branch cannot read or change this shipment's freight.
    const bToken = (await fetch(`${API}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'qa-branch-b@qa.test', password: 'qa-password-1' }) }).then((r) => r.json())).token;
    const asB = async (method, url, body) => (await fetch(API + url, { method, headers: { authorization: `Bearer ${bToken}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })).status;
    check('a person at another branch cannot price, route or change this shipment', (await asB('GET', `/api/shipments/freight/shipments/${shipment.id}/quote`)) === 404 && (await asB('GET', `/api/shipments/freight/shipments/${shipment.id}/route`)) === 404 && [403, 404].includes(await asB('PUT', `/api/shipments/freight/shipments/${shipment.id}/carrier`, { carrierId: saved.id })) && [403, 404].includes(await asB('PUT', `/api/shipments/freight/stops/${stops[0].id}`, { notes: 'x' })));

    // ══ Executive Simulation ══
    await page.goto(`${APP}/executive/simulation`);
    await page.getByTestId('sim-kpis').waitFor({ timeout: 30000 });
    await words('Simulation');
    const baseline = await get('/api/executive/simulation/baseline?horizonDays=30');
    check('the server no longer marks the simulation as sample data', baseline.sample === undefined && baseline.sampleNotice === undefined && (await call('GET', '/api/executive/simulation/baseline')).headers.get('x-sample-data') === null);
    const kpi = async (key, col) => (await page.getByTestId(`sim-kpi-${key}`).getByTestId(`sim-kpi-${col}`).innerText()).trim();
    check('things as they stand: the screen shows the server\'s baseline', (await kpi('throughputJobsPerWeek', 'baseline')) === Number(baseline.baseline.throughputJobsPerWeek).toLocaleString('en-US', { maximumFractionDigits: 1 }) && (await kpi('revenue', 'baseline')) === `$${Math.round(baseline.baseline.revenue).toLocaleString('en-US')}` && (await page.getByTestId('sim-pool-row').count()) === baseline.baseline.pools.length, { shown: await kpi('revenue', 'baseline'), want: baseline.baseline.revenue });
    check('the baseline is read from the records: the open jobs and work centers on file', baseline.facts.openJobs === await prisma.job.count({ where: { status: { in: ['ORDERED', 'SCHEDULED', 'IN_PROCESS', 'WAITING_QC', 'PACKAGING', 'ON_HOLD'] } } }) && baseline.facts.workCenters === await prisma.workCenter.count({ where: { isActive: true } }), baseline.facts);
    check('the assumptions are listed', (await page.getByTestId('sim-assumptions').locator('li').count()) === baseline.assumptions.length && baseline.assumptions.length >= 8);

    await page.getByTestId('sim-add-DEMAND').click();
    await page.getByTestId('lever-pct').fill('9999');
    await page.getByTestId('sim-run').click();
    await page.getByTestId('sim-error').waitFor({ timeout: 10000 });
    check('a change outside its range is refused with the reason', /-100 to 500/.test(await page.getByTestId('sim-error').innerText()));
    await page.getByTestId('lever-pct').fill('400');
    await page.getByTestId('sim-add-SHIFT').click();
    await page.getByTestId('lever-row').nth(1).getByTestId('lever-workCenterType').click();
    await page.getByRole('option', { name: 'SAW', exact: true }).click();
    await page.getByTestId('lever-row').nth(1).getByTestId('lever-costPerShiftDay').fill('400');
    await page.getByTestId('sim-add-PRICE').click();
    await page.getByTestId('lever-row').nth(2).getByTestId('lever-pct').fill('5');
    await page.getByTestId('sim-add-LEAD_TIME').click();
    await page.getByTestId('sim-add-MACHINE_DOWN').click();
    check('five kinds of change can be added', (await page.getByTestId('lever-row').count()) === 5);
    await page.getByTestId('lever-row').nth(3).getByTestId('lever-remove').click();
    check('and one taken out again', (await page.getByTestId('lever-row').count()) === 4 && (await page.getByTestId('lever-row').evaluateAll((els) => els.map((e) => e.getAttribute('data-type')))).join() === 'DEMAND,SHIFT,PRICE,MACHINE_DOWN');
    const machineId = baseline.options.workCenters[0].id;
    const changes = [{ type: 'DEMAND', category: 'ALL', pct: 400 }, { type: 'SHIFT', workCenterType: 'SAW', shifts: 1, costPerShiftDay: 400 }, { type: 'PRICE', pct: 5 }, { type: 'MACHINE_DOWN', workCenterId: machineId, days: 3 }];
    await page.getByTestId('sim-run').click();
    await page.waitForFunction(() => /Result/.test(document.querySelector('[data-testid="sim-results"]')?.innerText || ''), null, { timeout: 20000 });
    const ran = (await call('POST', '/api/executive/simulation/run', { changes, horizonDays: 30 })).body;
    check('the result on the screen is the server\'s result for those changes', (await kpi('revenue', 'projected')) === `$${Math.round(ran.projected.revenue).toLocaleString('en-US')}` && (await kpi('throughputJobsPerWeek', 'projected')) === Number(ran.projected.throughputJobsPerWeek).toLocaleString('en-US', { maximumFractionDigits: 1 }), { shown: await kpi('revenue', 'projected'), want: ran.projected.revenue });
    check('more demand at a higher price means more revenue than the baseline', ran.projected.revenue > ran.baseline.revenue && ran.delta.revenue > 0 && /\+/.test(await kpi('revenue', 'delta')), ran.delta);
    check('the saw pool gains a shift on every saw', ran.projected.pools.find((p) => p.type === 'SAW').minutesPerDay > ran.baseline.pools.find((p) => p.type === 'SAW').minutesPerDay);

    const scenarioName = `Winter build ${stamp}`;
    await page.getByTestId('sim-name').fill(scenarioName);
    await page.getByTestId('sim-description').fill('Demand, a saw shift, a price rise and a machine down');
    await page.getByTestId('sim-save').click();
    await page.getByTestId('sim-notice').waitFor({ timeout: 10000 });
    const savedRow = (n) => page.locator(`[data-testid="sim-saved-row"][data-name="${n}"]`);
    await savedRow(scenarioName).waitFor({ timeout: 10000 });
    let scenario = await prisma.simulationScenario.findFirst({ where: { name: scenarioName } });
    made.scenarioIds.push(scenario?.id);
    check('the scenario is saved with its changes', scenario && Array.isArray(scenario.changes) && scenario.changes.length === 4 && scenario.changes[0].pct === 400 && scenario.changes[1].costPerShiftDay === 400 && scenario.horizonDays === 30 && scenario.createdById === owner.user.id, scenario?.changes);
    await page.getByTestId('sim-run').click();
    await page.waitForFunction((n) => /Run /.test(document.querySelector(`[data-testid="sim-saved-row"][data-name="${n}"]`)?.innerText || ''), scenarioName, { timeout: 20000 });
    scenario = await prisma.simulationScenario.findUnique({ where: { id: scenario.id } });
    check('running a saved scenario keeps its result with it', scenario.status === 'READY' && scenario.results?.projected?.revenue === ran.projected.revenue, scenario.status);

    await page.reload();
    await savedRow(scenarioName).waitFor({ timeout: 30000 });
    await savedRow(scenarioName).getByTestId('sim-open').click();
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="lever-row"]').length === 4, null, { timeout: 10000 });
    check('after loading the page again the scenario opens with its changes and its result', (await page.getByTestId('sim-name').inputValue()) === scenarioName && (await page.getByTestId('lever-row').first().getByTestId('lever-pct').inputValue()) === '400' && (await kpi('revenue', 'projected')) === `$${Math.round(ran.projected.revenue).toLocaleString('en-US')}`);
    // A second scenario from the first, with a longer horizon.
    const secondName = `Winter build, 60 days ${stamp}`;
    await page.getByTestId('sim-name').fill(secondName);
    await pick('sim-horizon', '60 days');
    await page.getByTestId('lever-row').first().getByTestId('lever-pct').fill('50');
    await page.getByTestId('sim-save-new').click();
    await savedRow(secondName).waitFor({ timeout: 10000 });
    const second = await prisma.simulationScenario.findFirst({ where: { name: secondName } });
    made.scenarioIds.push(second?.id);
    check('a scenario is saved as a new one, with its own horizon, and the first is unchanged', second && second.horizonDays === 60 && second.changes[0].pct === 50 && (await prisma.simulationScenario.findUnique({ where: { id: scenario.id } })).changes[0].pct === 400);
    await page.getByTestId('lever-row').first().getByTestId('lever-pct').fill('75');
    await page.getByTestId('sim-save').click();
    await page.getByTestId('sim-notice').waitFor({ timeout: 10000 });
    await page.waitForFunction(async () => true);
    await new Promise((r) => setTimeout(r, 500));
    const changed = await prisma.simulationScenario.findUnique({ where: { id: second.id } });
    check('changing a saved scenario saves the change and clears a result that no longer describes it', changed.changes[0].pct === 75 && changed.results === null && changed.status === 'DRAFT');

    await savedRow(scenarioName).getByTestId('sim-pick').check();
    await savedRow(secondName).getByTestId('sim-pick').check();
    await page.getByTestId('sim-compare-open').click();
    await page.getByTestId('sim-compare-table').waitFor({ timeout: 20000 });
    const compared = (await call('POST', '/api/executive/simulation/compare', { scenarioIds: [scenario.id, second.id] })).body;
    const compareText = await page.getByTestId('sim-compare-table').innerText();
    check('two scenarios are shown side by side with the server\'s figures', compareText.includes(scenarioName) && compareText.includes(secondName) && compared.scenarios.every((s) => compareText.includes(`$${Math.round(s.projected.revenue).toLocaleString('en-US')}`)), compared.scenarios.map((s) => s.projected.revenue));
    check('one scenario alone cannot be compared', (await call('POST', '/api/executive/simulation/compare', { scenarioIds: [scenario.id] })).status === 400);
    await page.getByTestId('sim-compare-close').click();
    await savedRow(secondName).getByTestId('sim-archive').click();
    await page.getByTestId('sim-archive-yes').click();
    await page.waitForFunction((n) => !document.querySelector(`[data-testid="sim-saved-row"][data-name="${n}"]`), secondName, { timeout: 10000 });
    check('a scenario removed from the list is archived, not erased', (await prisma.simulationScenario.findUnique({ where: { id: second.id } })).status === 'ARCHIVED' && !(await get('/api/executive/simulation/scenarios')).some((s) => s.id === second.id));
    // One branch only.
    await pick('sim-branch', new RegExp(`^${branch.code} `));
    const branchBase = await get(`/api/executive/simulation/baseline?horizonDays=60&locationId=${branch.id}`);
    await page.waitForFunction((n) => document.querySelectorAll('[data-testid="sim-pool-row"]').length === n, branchBase.baseline.pools.length, { timeout: 15000 });
    check('the branch picker narrows the model to that branch\'s work centers and jobs', branchBase.facts.workCenters === centers.filter((c) => c.isActive).length && branchBase.facts.openJobs >= 2 && branchBase.facts.location.code === branch.code, branchBase.facts);
    const packScenarios = (await get('/api/executive/simulation/scenarios')).filter((s) => s.id.startsWith('fs-scenario-'));
    if (packScenarios.length) {
      const packRun = await call('POST', '/api/executive/simulation/run', { scenarioId: packScenarios[0].id });
      check('a scenario from the data pack runs on the records as they stand', packRun.status === 200 && packRun.body.projected && Array.isArray(packRun.body.assumptions), packRun.body?.error);
      await prisma.simulationScenario.update({ where: { id: packScenarios[0].id }, data: { status: 'DRAFT', results: require(path.resolve(__dirname, '../../src/backend/node_modules/@prisma/client')).Prisma.DbNull, baseline: require(path.resolve(__dirname, '../../src/backend/node_modules/@prisma/client')).Prisma.DbNull } });
    }
    await words('Simulation with a result');

    // ══ Digital Twin ══
    await prisma.shipment.update({ where: { id: shipment.id }, data: { scheduledDate: new Date() } });
    await page.clock.install();
    await page.goto(`${APP}/executive/digital-twin`);
    await page.getByTestId('twin-totals').waitFor({ timeout: 30000 });
    await pick('twin-branch', new RegExp(`^${branch.code} `));
    const card = (c) => page.locator(`[data-testid="twin-work-center"][data-code="${c}"]`);
    await card(saw.code).waitFor({ timeout: 15000 });
    await page.waitForFunction((n) => document.querySelectorAll('[data-testid="twin-work-center"]').length === n, centers.length, { timeout: 15000 });
    let twin = await get(`/api/executive/digital-twin?locationId=${branch.id}`);
    const twinSaw = twin.workCenters.find((w) => w.id === saw.id);
    const twinLaser = twin.workCenters.find((w) => w.id === laser.id);
    check('the server reads the plant from the floor\'s records: the job running, the queue, the clock and the machine that is down', twinSaw.state === 'RUNNING' && twinSaw.running.jobNumber === jobRun.jobNumber && twinSaw.queueDepth === 1 && twinSaw.workedMinutesToday === clockMinutes && twinSaw.utilizationPct === Math.min(100, Math.round((clockMinutes / twinSaw.minutesPerDay) * 100)) && twinLaser.state === 'DOWN' && /Chiller fault/.test(twinLaser.down.reason), { saw: twinSaw, laser: twinLaser.down });
    const sawText = await card(saw.code).innerText();
    check('the saw card shows the running job, its customer, the queue and today\'s utilization', (await card(saw.code).getAttribute('data-state')) === 'RUNNING' && sawText.includes(jobRun.jobNumber) && sawText.includes(customer.name) && sawText.includes('1 job waiting') && sawText.includes(`${twinSaw.utilizationPct}% of today (${clockMinutes} of ${twinSaw.minutesPerDay} min)`), sawText);
    check('the laser card is down with the reason on file', (await card(laser.code).getAttribute('data-state')) === 'DOWN' && (await card(laser.code).getByTestId('twin-down-reason').innerText()).includes('Chiller fault'));
    check('the totals count what the cards show', (await page.getByTestId('twin-total-running').innerText()) === String(twin.totals.running) && (await page.getByTestId('twin-total-down').innerText()) === String(twin.totals.down) && (await page.getByTestId('twin-total-jobs-waiting').innerText()) === String(twin.totals.jobsWaiting) && twin.totals.down === 1 && twin.totals.running === 1);
    await page.getByTestId('twin-filter-DOWN').click();
    check('the state filter shows only the work centers in that state', (await page.getByTestId('twin-work-center').count()) === 1 && (await page.getByTestId('twin-work-center').first().getAttribute('data-code')) === laser.code);
    await page.getByTestId('twin-filter-ALL').click();
    const stockOnFile = await prisma.inventory.count({ where: { locationId: branch.id, status: 'ACTIVE' } });
    check('stock on hand is the stock on file at the branch, by category', (await page.getByTestId('twin-stock-row').count()) === twin.stock.length && twin.stock.reduce((s, r) => s + r.items, 0) === stockOnFile, `${twin.stock.length} categories, ${stockOnFile} items`);
    const outText = await page.getByTestId('twin-outbound').innerText();
    check('the shipment on the dock is listed as leaving, with its carrier', twin.outbound.some((s) => s.id === shipment.id) && outText.includes(shipment.shipmentNumber) && outText.includes(name) && (await page.getByTestId('twin-outbound-row').count()) === twin.outbound.length);
    check('arrivals are the purchase orders due and transfers on their way', (await page.getByTestId('twin-inbound-row').count()) === twin.inbound.length);
    // The floor moves on: the job is finished. The screen shows it at the next reading, with nobody touching it.
    const firstRead = await page.getByTestId('twin-as-of').innerText();
    await prisma.job.update({ where: { id: jobRun.id }, data: { status: 'COMPLETED', actualEnd: new Date() } });
    await prisma.dispatchOperation.update({ where: { id: dispatchJob.operations[0].id }, data: { status: 'COMPLETE' } });
    await page.clock.fastForward(31000);
    await page.waitForFunction((c) => document.querySelector(`[data-testid="twin-work-center"][data-code="${c}"]`)?.getAttribute('data-state') === 'WAITING', saw.code, { timeout: 15000 });
    check('the screen reads the plant again on its own every 30 seconds', firstRead.length > 0 && (await card(saw.code).innerText()).includes('No job running'));
    await page.getByTestId('twin-live').uncheck();
    await prisma.job.update({ where: { id: jobWait.id }, data: { status: 'CANCELLED' } });
    await page.clock.fastForward(65000);
    check('with live refresh off it stays as it was read', (await card(saw.code).getAttribute('data-state')) === 'WAITING');
    await page.getByTestId('twin-refresh').click();
    await page.waitForFunction((c) => document.querySelector(`[data-testid="twin-work-center"][data-code="${c}"]`)?.getAttribute('data-state') === 'IDLE', saw.code, { timeout: 15000 });
    check('Refresh reads it now', (await card(saw.code).innerText()).includes('0 jobs waiting'));
    await card(laser.code).waitFor();
    await prisma.asset.update({ where: { id: asset.id }, data: { status: 'IN_SERVICE', statusReason: null } });
    await page.getByTestId('twin-refresh').click();
    await page.waitForFunction((c) => document.querySelector(`[data-testid="twin-work-center"][data-code="${c}"]`)?.getAttribute('data-state') !== 'DOWN', laser.code, { timeout: 15000 });
    check('a machine put back in service is no longer down', (await page.getByTestId('twin-total-down').innerText()) === '0');
    await words('Digital Twin');
    check('a person who is not leadership cannot read the plant view or run the model', (await asB('GET', '/api/executive/digital-twin')) === 403 && (await asB('POST', '/api/executive/simulation/run', { changes: [] })) === 403);
    check('a branch that is not on file is refused', (await call('GET', '/api/executive/digital-twin?locationId=no-such-branch')).status === 404);

    check('the browser logged no error on any of these screens', consoleErrors.length === 0, consoleErrors.slice(0, 4));
  } catch (e) {
    failed.push(`the walk stopped: ${String(e.message).slice(0, 400)}`);
    await page.screenshot({ path: path.resolve(__dirname, '../results/ui-freight-sim-stopped.png') }).catch(() => {});
    if (consoleErrors.length) failed.push(`browser errors: ${consoleErrors.slice(0, 3).join(' | ')}`);
  } finally {
    await prisma.asset.delete({ where: { id: asset.id } }).catch(() => {});
    if (madeType) await prisma.assetType.delete({ where: { id: assetType.id } }).catch(() => {});
    await prisma.dispatchTimeLog.delete({ where: { id: log.id } }).catch(() => {});
    await prisma.dispatchJob.delete({ where: { id: dispatchJob.id } }).catch(() => {});
    await prisma.job.deleteMany({ where: { id: { in: [jobRun.id, jobWait.id] } } });
    await prisma.shipment.delete({ where: { id: shipment.id } }).catch(() => {});
    await prisma.order.delete({ where: { id: order.id } }).catch(() => {});
    await prisma.freightCarrier.deleteMany({ where: { id: { in: made.carrierIds.filter(Boolean) } } });
    await prisma.simulationScenario.deleteMany({ where: { id: { in: made.scenarioIds.filter(Boolean) } } });
    await prisma.auditLog.deleteMany({ where: { resourceId: { in: [shipment.id, ...made.carrierIds.filter(Boolean), ...made.scenarioIds.filter(Boolean)] } } });
    await prisma.location.update({ where: { id: branch.id }, data: before });
    await prisma.$disconnect();
    await browser.close();
  }
  console.log(`freight comparison, route, simulation and digital twin: ${passed} passed, ${failed.length} failed`);
  for (const f of failed) console.log(`  FAILED: ${f}`);
  process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
