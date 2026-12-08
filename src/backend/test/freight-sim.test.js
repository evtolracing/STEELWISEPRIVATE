// Freight rating, the what-if model and the plant view: the business rules, with no database.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  haversineMiles, zipPoint, pointOf, estimateRoute, stopEtas, rateMiss, priceWithRate, quoteCarrier, quoteAll, transitDaysFor,
  shipmentWeightLb, cleanAccessorials, carrierError, rateError, ROAD_FACTOR,
} from '../src/lib/freightRules.js';
import { runModel, changesError, workingDays, SHIFT_MINUTES } from '../src/lib/simulationModel.js';
import { startOfDayIn, minutesWithin, stateOf, utilizationPct } from '../src/services/digitalTwinService.js';
import { permissionFor } from '../src/lib/permissionCatalog.js';

const near = (a, b, tol) => assert.ok(Math.abs(a - b) <= tol, `${a} is not within ${tol} of ${b}`);

// ── Distance ─────────────────────────────────────────────────────────────────────────────────────
test('straight-line miles between two cities', () => {
  near(haversineMiles({ lat: 42.3314, lng: -83.0458 }, { lat: 41.8781, lng: -87.6298 }), 238, 3); // Detroit to Chicago
  assert.equal(haversineMiles({ lat: 40, lng: -80 }, { lat: 40, lng: -80 }), 0);
});

test('a ZIP code is placed at the middle of its 3-digit area; an unknown one is not placed', () => {
  const charlotte = zipPoint('48813');
  assert.equal(charlotte.state, 'MI');
  near(charlotte.lat, 42.9, 0.6); near(charlotte.lng, -84.6, 0.6);
  assert.equal(zipPoint('49037-7472').state, 'MI');
  assert.equal(zipPoint('00000'), null);
  assert.equal(zipPoint(''), null);
  assert.equal(zipPoint('ABCDE'), null);
});

test('a place uses its own coordinates before its ZIP, and is unknown with neither', () => {
  assert.deepEqual(pointOf({ lat: '42.5', lng: '-84.1', postalCode: '60601', state: 'mi' }), { lat: 42.5, lng: -84.1, state: 'MI', from: 'COORDINATES' });
  assert.equal(pointOf({ zipCode: '60601' }).from, 'ZIP');
  assert.equal(pointOf({ zipCode: '60601' }).state, 'IL');
  assert.equal(pointOf({ lat: 0, lng: 0 }), null);
  assert.equal(pointOf({ city: 'Lansing' }), null);
  assert.equal(pointOf(null), null);
});

test('the estimated route is straight-line miles times the road factor, leg by leg', () => {
  const origin = { lat: 42.3314, lng: -83.0458 };
  const stops = [{ stopNumber: 1, lat: 41.8781, lng: -87.6298 }, { stopNumber: 2, lat: 41.8781, lng: -87.6298 }];
  const r = estimateRoute(origin, stops);
  assert.equal(r.legs.length, 2);
  near(r.legs[0].miles, 238 * ROAD_FACTOR, 4);
  assert.equal(r.legs[1].miles, 0);
  assert.equal(r.miles, r.legs[0].miles);
  near(r.legs[0].minutes, (r.legs[0].miles / 45) * 60, 1);
});

test('a route with a place that cannot be found has no miles and names the place', () => {
  assert.deepEqual(estimateRoute({ postalCode: '48813' }, [{ stopNumber: 1, zipCode: '60601' }, { stopNumber: 2, city: 'Nowhere' }]), { legs: [], miles: null, missing: ['stop 2'] });
  assert.deepEqual(estimateRoute({}, [{ stopNumber: 1, zipCode: '60601' }]).missing, ['the location']);
  assert.deepEqual(estimateRoute({ postalCode: '48813' }, []).missing, ['a delivery address']);
});

test('arrival times add the drive and half an hour at each earlier stop', () => {
  const etas = stopEtas([{ miles: 45, minutes: 60 }, { miles: 90, minutes: 120 }], '2026-12-01T12:00:00.000Z');
  assert.deepEqual(etas.map((e) => e.eta), ['2026-12-01T13:00:00.000Z', '2026-12-01T15:30:00.000Z']);
  assert.deepEqual(etas.map((e) => e.milesFromStart), [45, 135]);
  assert.equal(stopEtas([{ miles: 45, minutes: 60 }], null)[0].eta, null, 'no departure time on file, no arrival time');
});

// ── Rates ────────────────────────────────────────────────────────────────────────────────────────
const perMile = { id: 'r1', name: 'Flatbed per mile', rateBasis: 'PER_MILE', ratePerMile: 3.1, minimumCharge: 450, fuelSurchargePct: 18, stopFee: 75, tarpFee: 85, oversizeFee: 250, originStates: [], destStates: [] };
const load = { miles: 200, weightLb: 30000, originState: 'MI', destState: 'OH', stopCount: 1, accessorials: [], now: new Date('2026-12-01') };

test('per mile: linehaul, fuel as a share of linehaul, total to the cent', () => {
  const p = priceWithRate(perMile, load);
  assert.equal(p.linehaul, 620);
  assert.equal(p.fuel, 111.6);
  assert.equal(p.total, 731.6);
  assert.equal(p.minimumApplied, false);
});

test('the minimum charge is the floor, and fuel is charged on it', () => {
  const p = priceWithRate(perMile, { ...load, miles: 40 });
  assert.equal(p.base, 124);
  assert.equal(p.linehaul, 450);
  assert.equal(p.minimumApplied, true);
  assert.equal(p.fuel, 81);
  assert.equal(p.total, 531);
});

test('per hundredweight and flat rates', () => {
  assert.equal(priceWithRate({ rateBasis: 'PER_CWT', ratePerCwt: 6.25, minimumCharge: 95, fuelSurchargePct: 20 }, { ...load, weightLb: 4200 }).total, 315);
  assert.equal(priceWithRate({ rateBasis: 'FLAT', flatCharge: 185, minimumCharge: 0, fuelSurchargePct: 0 }, load).total, 185);
  assert.equal(priceWithRate({ rateBasis: 'PER_MILE', ratePerMile: null }, load).available, false, 'a rate with no charge on file prices nothing');
});

test('each stop after the first and each accessorial is added; one not on file is not offered', () => {
  const p = priceWithRate(perMile, { ...load, stopCount: 3, accessorials: ['tarp', 'oversize'] });
  assert.equal(p.stops, 150);
  assert.equal(p.accessorialTotal, 335);
  assert.equal(p.total, 731.6 + 150 + 335);
  const no = priceWithRate(perMile, { ...load, accessorials: ['liftgate'] });
  assert.equal(no.available, false);
  assert.match(no.reason, /Liftgate is not offered/);
});

test('a rate applies only on its lane, in its mileage band, its weight break and its dates', () => {
  assert.equal(rateMiss(perMile, load), null);
  assert.match(rateMiss({ ...perMile, destStates: ['MI', 'IN'] }, load), /does not deliver to OH/);
  assert.match(rateMiss({ ...perMile, originStates: ['OH'] }, load), /does not pick up in MI/);
  assert.match(rateMiss({ ...perMile, maxMiles: 150 }, load), /ends at 150 miles/);
  assert.match(rateMiss({ ...perMile, minMiles: 250 }, load), /starts at 250 miles/);
  assert.match(rateMiss({ ...perMile, maxWeightLb: 30000 }, load), /under 30000 lb/, 'the top of a weight break belongs to the next break');
  assert.equal(rateMiss({ ...perMile, minWeightLb: 30000 }, load), null);
  assert.match(rateMiss({ ...perMile, effectiveTo: '2026-11-30' }, load), /no longer in effect/);
  assert.match(rateMiss({ ...perMile, effectiveFrom: '2027-01-01' }, load), /not yet in effect/);
  assert.match(rateMiss({ ...perMile, isActive: false }, load), /not active/);
});

const ltl = {
  id: 'c-ltl', code: 'GLF', name: 'Great Lakes Freight', carrierType: 'LTL', isActive: true, maxWeightLb: 10000, serviceStates: ['MI', 'OH', 'IN'], milesPerDay: 450, handlingDays: 1,
  rates: [
    { id: 'a', name: 'Under 1,000 lb', rateBasis: 'PER_CWT', ratePerCwt: 14, maxWeightLb: 1000, minimumCharge: 95, fuelSurchargePct: 20, liftgateFee: 45, originStates: [], destStates: [] },
    { id: 'b', name: '1,000 to 5,000 lb', rateBasis: 'PER_CWT', ratePerCwt: 9, minWeightLb: 1000, maxWeightLb: 5000, minimumCharge: 95, fuelSurchargePct: 20, liftgateFee: 45, originStates: [], destStates: [] },
    { id: 'c', name: '5,000 lb and over', rateBasis: 'PER_CWT', ratePerCwt: 6.5, minWeightLb: 5000, minimumCharge: 95, fuelSurchargePct: 20, liftgateFee: 45, originStates: [], destStates: [] },
  ],
};
const flatbed = { id: 'c-fb', code: 'MSH', name: 'Midwest Steel Haulers', carrierType: 'FLATBED_TL', isActive: true, maxWeightLb: 48000, serviceStates: [], milesPerDay: 500, handlingDays: 0, rates: [perMile] };

test('a carrier is priced on the weight break the load falls in', () => {
  const q = quoteCarrier(ltl, { ...load, weightLb: 2400 });
  assert.equal(q.available, true);
  assert.equal(q.rateName, '1,000 to 5,000 lb');
  assert.equal(q.linehaul, 216);
  assert.equal(q.total, 259.2);
  assert.equal(quoteCarrier(ltl, { ...load, weightLb: 5000 }).rateName, '5,000 lb and over');
  assert.equal(quoteCarrier(ltl, { ...load, weightLb: 999 }).rateName, 'Under 1,000 lb');
});

test('a carrier that cannot take the load says why and gets no price', () => {
  assert.match(quoteCarrier(ltl, load).reason, /Carries at most 10,000 lb/);
  assert.match(quoteCarrier(ltl, { ...load, weightLb: 2000, destState: 'GA' }).reason, /Does not deliver to GA/);
  assert.match(quoteCarrier({ ...ltl, isActive: false }, { ...load, weightLb: 2000 }).reason, /not active/);
  assert.match(quoteCarrier({ ...ltl, rates: [] }, { ...load, weightLb: 2000 }).reason, /No rate table/);
  assert.match(quoteCarrier(flatbed, { ...load, miles: null }).reason, /distance is not known/);
  assert.match(quoteCarrier(flatbed, { ...load, weightLb: null }).reason, /no weight on file/);
  assert.match(quoteCarrier(flatbed, { ...load, accessorials: ['residential'] }).reason, /Residential delivery is not offered/);
  for (const q of [quoteCarrier(ltl, load), quoteCarrier(flatbed, { ...load, miles: null })]) assert.equal(q.total, undefined);
});

test('the cheapest rate that applies is the one used', () => {
  const carrier = { ...flatbed, rates: [perMile, { ...perMile, id: 'r2', name: 'Michigan to Ohio contract', ratePerMile: 2.6, destStates: ['OH'] }] };
  assert.equal(quoteCarrier(carrier, load).rateName, 'Michigan to Ohio contract');
  assert.equal(quoteCarrier(carrier, { ...load, destState: 'IN' }).rateName, 'Flatbed per mile');
});

test('transit days: the rate when it names them, else miles a day plus handling', () => {
  assert.equal(transitDaysFor(ltl, {}, 200), 2);
  assert.equal(transitDaysFor(ltl, {}, 900), 3);
  assert.equal(transitDaysFor(flatbed, {}, 40), 1);
  assert.equal(transitDaysFor(flatbed, { transitDays: 4 }, 40), 4);
});

test('the comparison lists carriers that can take the load first, cheapest first', () => {
  const quotes = quoteAll([ltl, flatbed, { ...flatbed, id: 'x', code: 'OWN', name: 'Company Truck', rates: [{ ...perMile, ratePerMile: 2, minimumCharge: 0, fuelSurchargePct: 0 }] }], load);
  assert.deepEqual(quotes.map((q) => [q.code, q.available]), [['OWN', true], ['MSH', true], ['GLF', false]]);
  assert.ok(quotes[0].total < quotes[1].total);
});

test('a shipment weighs what its lines weigh, else what is written on it, else nothing', () => {
  assert.equal(shipmentWeightLb({ items: [{ weightLb: '1200.5' }, { weightLb: 300 }], totalWeightLb: 9 }), 1500.5);
  assert.equal(shipmentWeightLb({ items: [{ weightLb: null, qtyShipped: 800, orderLine: { unit: 'LB' } }, { weightLb: null, qtyShipped: 4, orderLine: { unit: 'EA' } }] }), 800);
  assert.equal(shipmentWeightLb({ items: [], totalWeightLb: '4200' }), 4200);
  assert.equal(shipmentWeightLb({ items: [{ weightLb: null, qtyShipped: 4, orderLine: { unit: 'EA' } }] }), null);
});

test('only known accessorials are kept', () => {
  assert.deepEqual(cleanAccessorials('tarp, LIFTGATE,escort,tarp'), ['liftgate', 'tarp']);
  assert.deepEqual(cleanAccessorials(['residential', 7]), ['residential']);
  assert.deepEqual(cleanAccessorials(undefined), []);
});

test('a carrier and a rate are checked before they are saved', () => {
  assert.equal(carrierError({ code: 'GLF', name: 'Great Lakes Freight', carrierType: 'LTL', milesPerDay: 450, handlingDays: 1, serviceStates: ['MI'] }), null);
  assert.match(carrierError({ code: 'GLF' }), /needs a name/);
  assert.match(carrierError({ name: 'X', code: 'has space' }), /short code/);
  assert.match(carrierError({ carrierType: 'RAIL' }, { partial: true }), /carrier type/);
  assert.match(carrierError({ milesPerDay: 0 }, { partial: true }), /Miles per day/);
  assert.match(carrierError({ serviceStates: ['Michigan'] }, { partial: true }), /two-letter/);
  assert.match(carrierError({ maxWeightLb: -5 }, { partial: true }), /more than zero/);
  assert.equal(carrierError({ isActive: false }, { partial: true }), null);

  assert.equal(rateError(perMile), null);
  assert.match(rateError({ ...perMile, name: ' ' }), /needs a name/);
  assert.match(rateError({ ...perMile, ratePerMile: 0 }), /rate per mile above zero/);
  assert.match(rateError({ ...perMile, rateBasis: 'PER_CWT' }), /per hundredweight above zero/);
  assert.match(rateError({ ...perMile, rateBasis: 'PER_TON' }), /per mile, per hundredweight or a flat charge/);
  assert.match(rateError({ ...perMile, fuelSurchargePct: 140 }), /0 to 100/);
  assert.match(rateError({ ...perMile, minMiles: 300, maxMiles: 100 }), /miles range must end above/);
  assert.match(rateError({ ...perMile, minWeightLb: 5000, maxWeightLb: 5000 }), /weight range must end above/);
  assert.match(rateError({ ...perMile, tarpFee: -1 }), /tarp fee must be zero or more/);
  assert.match(rateError({ ...perMile, transitDays: 0 }), /Transit days/);
  assert.match(rateError({ ...perMile, effectiveFrom: '2027-01-01', effectiveTo: '2026-01-01' }), /end after it starts/);
});

test('freight rating carries the shipping permissions; the plant view and the model are for leadership', () => {
  assert.equal(permissionFor('/api/shipments/freight/carriers', 'POST'), 'logistics:create');
  assert.equal(permissionFor('/api/shipments/freight/rates/abc', 'PUT'), 'logistics:edit');
  assert.equal(permissionFor('/api/shipments/freight/carriers/abc', 'DELETE'), 'logistics:delete');
  assert.equal(permissionFor('/api/shipments/freight/shipments/abc/carrier', 'PUT'), 'logistics:edit');
  assert.equal(permissionFor('/api/executive/digital-twin', 'GET'), 'executive:view');
  assert.equal(permissionFor('/api/executive/simulation/run', 'POST'), 'executive:create');
  assert.equal(permissionFor('/api/executive/simulation/scenarios/abc', 'PUT'), 'executive:edit');
});

// ── The what-if model ────────────────────────────────────────────────────────────────────────────
const job = (id, minutes, dueInDays, value = 1000, type = 'SAW') => ({ id, type, minutes, dueInDays, category: 'Carbon Steel', value });
const plant = (more = {}) => ({
  horizonDays: 30, demandDays: 90, leadTimeDays: 5,
  workCenters: [{ id: 'saw1', code: 'SAW-01', name: 'Saw 1', type: 'SAW', minutesPerDay: 480 }, { id: 'saw2', code: 'SAW-02', name: 'Saw 2', type: 'SAW', minutesPerDay: 480 }],
  openJobs: [job('j1', 960, 0), job('j2', 960, 1), job('j3', 960, 1), job('j4', 960, 10)],
  arrivals: [{ type: 'SAW', category: 'Carbon Steel', minutesPerDay: 720, jobsPerDay: 3 }],
  demand: [{ category: 'Carbon Steel', revenue: 90000, costedRevenue: 90000, cost: 63000, lines: 40, processed: true }],
  openOrders: { count: 4, value: 4000, costedValue: 4000, cost: 2800, jobValue: 4000 },
  stock: [{ category: 'Carbon Steel', unit: 'LB', available: 30000, dailyUse: 500, items: 12 }],
  counts: { jobsWithOwnTime: 4, jobsWithAverageTime: 0, jobsWithDefaultTime: 0, defaultCapacity: 0, recentJobs: 190, costCoveragePct: 100 },
  notes: [],
  ...more,
});

test('30 calendar days are 21 working days', () => {
  assert.equal(workingDays(30), 21);
  assert.equal(workingDays(90), 64);
});

test('with no changes the scenario equals the baseline', () => {
  const r = runModel(plant(), []);
  assert.deepEqual(r.projected, r.baseline);
  for (const v of Object.values(r.delta)) assert.equal(v, 0);
  assert.equal(r.workingDays, 21);
});

test('the baseline works the queue off in promise order and counts what is late', () => {
  const { baseline } = runModel(plant({ arrivals: [], demand: [] }), []);
  // 960 minutes a day: j1 done day 0 (on time), j2 day 1 (on time), j3 day 2 (late, due day 1), j4 day 3 (on time).
  assert.equal(baseline.onTimePct, 75);
  assert.equal(baseline.backlogDays, 0);
  assert.equal(baseline.revenue, 4000);
  assert.equal(baseline.marginPct, 30);
  assert.equal(baseline.throughputJobsPerWeek, Math.round((4 / (21 / 5)) * 10) / 10);
  assert.equal(baseline.utilizationPct, Math.round((3840 / (960 * 21)) * 100));
});

test('a job already past its promise is late however soon it is finished', () => {
  const { baseline } = runModel(plant({ openJobs: [job('late', 60, -2)], arrivals: [], demand: [] }), []);
  assert.equal(baseline.onTimePct, 0);
});

test('more demand than the plant can work lengthens the backlog and lowers on-time; an added shift takes it back', () => {
  const base = plant();
  const up = runModel(base, [{ type: 'DEMAND', category: 'ALL', pct: 60 }]);
  assert.ok(up.projected.backlogDays > up.baseline.backlogDays, 'backlog grows');
  assert.ok(up.projected.onTimePct < up.baseline.onTimePct, 'on-time falls');
  assert.ok(up.projected.revenue > up.baseline.revenue, 'more is sold');
  assert.ok(up.projected.newWorkKeptUpPct < 100);
  const both = runModel(base, [{ type: 'DEMAND', category: 'ALL', pct: 60 }, { type: 'SHIFT', workCenterType: 'SAW', shifts: 1 }]);
  assert.ok(both.projected.backlogDays < up.projected.backlogDays);
  assert.ok(both.projected.onTimePct > up.projected.onTimePct);
  assert.ok(both.projected.revenue > up.projected.revenue, 'the plant keeps up with more of the new work');
  assert.equal(both.projected.pools[0].minutesPerDay, 2 * (480 + SHIFT_MINUTES));
});

test('a demand change for one category leaves the others alone', () => {
  const base = plant({
    arrivals: [{ type: 'SAW', category: 'Carbon Steel', minutesPerDay: 300, jobsPerDay: 2 }, { type: 'SAW', category: 'Aluminum', minutesPerDay: 300, jobsPerDay: 2 }],
    demand: [{ category: 'Carbon Steel', revenue: 60000, costedRevenue: 0, cost: 0, lines: 10, processed: true }, { category: 'Aluminum', revenue: 30000, costedRevenue: 0, cost: 0, lines: 10, processed: true }],
    openJobs: [], openOrders: { count: 0, value: 0, costedValue: 0, cost: 0, jobValue: 0 },
  });
  const r = runModel(base, [{ type: 'DEMAND', category: 'Aluminum', pct: 50 }]);
  assert.equal(r.baseline.revenue, 30000);
  assert.equal(r.projected.revenue, 35000, 'only aluminum grows: 20,000 + 10,000 x 1.5');
  assert.equal(r.projected.marginPct, null, 'no cost on file, no margin');
});

test('a machine down does no work for its days; the other machine of its kind carries the queue', () => {
  const base = plant({ arrivals: [], demand: [] });
  const r = runModel(base, [{ type: 'MACHINE_DOWN', workCenterId: 'saw1', days: 5 }]);
  // 480 a day for five days: j1 day 1 (late, due day 0), j2 day 3 (late), j3 on day 5 at 480 + 960 ... late, j4 on time.
  assert.equal(r.projected.onTimePct, 25);
  assert.ok(r.projected.utilizationPct > r.baseline.utilizationPct);
  const gone = runModel(base, [{ type: 'MACHINE_DOWN', workCenterId: 'no-such-machine', days: 5 }]);
  assert.deepEqual(gone.projected, gone.baseline);
  assert.match(gone.notes.join(' '), /no longer on file/);
});

test('removing the only shift leaves the work undone and says there is no capacity', () => {
  const r = runModel(plant(), [{ type: 'SHIFT', workCenterType: 'ALL', shifts: -1 }]);
  assert.equal(r.projected.pools[0].minutesPerDay, 0);
  assert.equal(r.projected.pools[0].noCapacity, true);
  assert.equal(r.projected.backlogDays, null, 'days of backlog cannot be counted with no capacity');
  assert.equal(r.projected.throughputJobsPerWeek, 0);
});

test('a price change moves revenue and margin on new orders; cost stays', () => {
  const base = plant({ openJobs: [], openOrders: { count: 0, value: 0, costedValue: 0, cost: 0, jobValue: 0 } });
  const r = runModel(base, [{ type: 'PRICE', pct: 10 }]);
  assert.equal(r.baseline.revenue, 30000);
  assert.equal(r.baseline.marginPct, 30);
  assert.equal(r.projected.revenue, 33000);
  assert.equal(r.projected.marginDollars, 33000 - 21000);
  assert.equal(r.projected.marginPct, Math.round(((33000 - 21000) / 33000) * 1000) / 10);
  assert.match(r.assumptions.join(' '), /volume stays as it is/);
});

test('the cost entered for an added shift comes off margin', () => {
  const base = plant({ openJobs: [], openOrders: { count: 0, value: 0, costedValue: 0, cost: 0, jobValue: 0 } });
  const r = runModel(base, [{ type: 'SHIFT', workCenterType: 'SAW', shifts: 1, costPerShiftDay: 100 }]);
  assert.equal(r.projected.addedShiftCost, 100 * 2 * 21);
  assert.equal(r.projected.marginDollars, r.baseline.marginDollars - 4200);
});

test('a shorter promise on new orders lowers on-time when the plant is behind; a longer one raises it', () => {
  const base = plant({ arrivals: [{ type: 'SAW', category: 'Carbon Steel', minutesPerDay: 940, jobsPerDay: 3 }] });
  const sooner = runModel(base, [{ type: 'LEAD_TIME', days: -4 }]);
  const later = runModel(base, [{ type: 'LEAD_TIME', days: 10 }]);
  assert.equal(sooner.projected.promisedLeadDays, 1);
  assert.ok(sooner.projected.onTimePct < sooner.baseline.onTimePct);
  assert.ok(later.projected.onTimePct >= later.baseline.onTimePct);
});

test('stock cover is what is available divided by daily use, and demand shortens it', () => {
  const r = runModel(plant(), [{ type: 'DEMAND', category: 'Carbon Steel', pct: 200 }]);
  assert.equal(r.baseline.stock[0].daysOfCover, 60);
  assert.equal(r.baseline.stock[0].runsOutInHorizon, false);
  assert.equal(r.projected.stock[0].daysOfCover, 20);
  assert.equal(r.projected.stock[0].runsOutInHorizon, true);
});

test('the assumptions say what was counted and what was not on file', () => {
  const r = runModel(plant({ leadTimeDays: null, counts: { jobsWithOwnTime: 1, jobsWithAverageTime: 2, jobsWithDefaultTime: 1, defaultCapacity: 1, recentJobs: 0, costCoveragePct: null } }), []);
  const text = r.assumptions.join('\n');
  assert.match(text, /1 with none on file are counted at one 8-hour shift/);
  assert.match(text, /1 use 60 minutes because no time is on file/);
  assert.match(text, /promised in 5 working days; recent orders carry no promised date/);
  assert.match(text, /No material cost is on file/);
});

test('changes are checked before they are run', () => {
  assert.equal(changesError([{ type: 'DEMAND', category: 'ALL', pct: 15 }, { type: 'SHIFT', workCenterType: 'SAW', shifts: 1 }, { type: 'MACHINE_DOWN', workCenterId: 'saw1', days: 3 }, { type: 'PRICE', pct: -3 }, { type: 'LEAD_TIME', days: 2 }]), null);
  assert.match(changesError({}), /must be a list/);
  assert.match(changesError([{ type: 'WEATHER' }]), /kind of change/);
  assert.match(changesError([{ type: 'DEMAND', category: 'ALL', pct: 900 }]), /-100 to 500/);
  assert.match(changesError([{ type: 'DEMAND', category: ' ', pct: 5 }]), /pick a category/);
  assert.match(changesError([{ type: 'SHIFT', workCenterType: 'SAW', shifts: 0 }]), /one or two shifts/);
  assert.match(changesError([{ type: 'SHIFT', workCenterType: 'SAW', shifts: 1, costPerShiftDay: -4 }]), /zero or more/);
  assert.match(changesError([{ type: 'MACHINE_DOWN', workCenterId: 'saw1', days: 0 }]), /1 to 90/);
  assert.match(changesError([{ type: 'MACHINE_DOWN', days: 2 }]), /pick the machine/);
  assert.match(changesError([{ type: 'PRICE', pct: 300 }]), /-50 to 100/);
  assert.match(changesError([{ type: 'LEAD_TIME', days: 2.5 }]), /whole number/);
});

test('a saved change that names something no longer in the records does nothing and says so', () => {
  const r = runModel(plant(), [{ type: 'DEMAND', category: 'Titanium', pct: 40 }, { type: 'SHIFT', workCenterType: 'FORGE', shifts: 1, costPerShiftDay: 500 }]);
  assert.deepEqual(r.projected, r.baseline);
  assert.match(r.notes.join(' '), /"Titanium", so the demand change for it does nothing/);
  assert.match(r.notes.join(' '), /no active work center of the kind "FORGE"/);
});

// ── The plant view ───────────────────────────────────────────────────────────────────────────────
test('a branch day starts at midnight in the branch time zone', () => {
  assert.equal(startOfDayIn('America/Detroit', new Date('2026-12-01T15:30:00.000Z')).toISOString(), '2026-12-01T05:00:00.000Z');
  assert.equal(startOfDayIn('America/Detroit', new Date('2026-12-01T03:30:00.000Z')).toISOString(), '2026-11-30T05:00:00.000Z', 'late evening in Michigan is still the day before');
  assert.equal(startOfDayIn('America/Chicago', new Date('2026-07-01T15:30:00.000Z')).toISOString(), '2026-07-01T05:00:00.000Z');
  assert.equal(startOfDayIn('Not/AZone', new Date('2026-12-01T15:30:00.000Z')).toISOString(), '2026-12-01T00:00:00.000Z');
});

test('minutes worked today count only the part of each clock entry inside today', () => {
  const from = new Date('2026-12-01T05:00:00.000Z');
  const now = new Date('2026-12-01T15:00:00.000Z');
  const logs = [
    { startAt: '2026-12-01T03:00:00.000Z', endAt: '2026-12-01T06:00:00.000Z' }, // one hour of it is today
    { startAt: '2026-12-01T12:00:00.000Z', endAt: '2026-12-01T12:45:00.000Z' },
    { startAt: '2026-12-01T14:30:00.000Z', endAt: null }, // still running
    { startAt: '2026-11-30T12:00:00.000Z', endAt: '2026-11-30T13:00:00.000Z' }, // yesterday
  ];
  assert.equal(minutesWithin(logs, from, now), 60 + 45 + 30);
  assert.equal(utilizationPct(135, 480), 28);
  assert.equal(utilizationPct(900, 480), 100);
  assert.equal(utilizationPct(135, null), null, 'no minutes a day on file, no percentage');
});

test('a work center is offline, down, running, waiting or idle, in that order', () => {
  assert.equal(stateOf({ isActive: false, down: {}, running: {}, queue: 3 }), 'OFFLINE');
  assert.equal(stateOf({ isActive: true, down: { reason: 'spindle' }, running: {}, queue: 3 }), 'DOWN');
  assert.equal(stateOf({ isActive: true, down: null, running: { jobNumber: 'J-1' }, queue: 3 }), 'RUNNING');
  assert.equal(stateOf({ isActive: true, down: null, running: null, queue: 3 }), 'WAITING');
  assert.equal(stateOf({ isActive: true, down: null, running: null, queue: 0 }), 'IDLE');
});

// Demo sweep (2026-12-01): with no point on file a branch and a nearby customer share a ZIP area and the
// distance read as zero miles. The data pack gives the five branches their map points, and takes them back.
test('the freight data pack gives the branches map points so a nearby delivery is not zero miles', async () => {
  const fs = await import('node:fs');
  const pack = fs.readFileSync(new URL('../prisma/data-pack/freight-sim.sql', import.meta.url), 'utf8');
  const remove = fs.readFileSync(new URL('../prisma/data-pack/remove-freight-sim.sql', import.meta.url), 'utf8');
  for (const code of ['PV', 'CT', 'L2', 'BC', 'JX']) assert.match(pack, new RegExp(`\\('${code}', 4\\d\\.\\d+, -8\\d\\.\\d+\\)`));
  assert.match(pack, /UPDATE "Location" l SET "lat" = v\.lat/);
  assert.match(remove, /UPDATE "Location" l SET "lat" = NULL, "lng" = NULL/);
});
