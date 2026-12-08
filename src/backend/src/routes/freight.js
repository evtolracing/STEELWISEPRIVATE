/**
 * Freight rating API, mounted at /api/shipments/freight (so it carries the shipping permissions).
 *
 *   GET    /carriers                         the carriers on file with their rate tables
 *   POST   /carriers                         add a carrier
 *   PUT    /carriers/:id                     change a carrier (isActive: false retires it)
 *   DELETE /carriers/:id                     remove a carrier no shipment has used
 *   POST   /carriers/:id/rates               add a rate line
 *   PUT    /rates/:rateId                    change a rate line
 *   DELETE /rates/:rateId                    remove a rate line
 *   GET    /shipments?view=open|chosen|all   shipments to price: on the dock, or with a carrier chosen
 *   GET    /shipments/:id/quote              every carrier's price and transit days for this shipment
 *                                            ?accessorials=liftgate,tarp  ?miles=&source=MAP|ENTERED (road miles from the screen's map, or typed in)
 *   PUT    /shipments/:id/carrier            { carrierId, accessorials, miles?, source? } choose a carrier; the price is worked out again here and saved
 *   DELETE /shipments/:id/carrier            take the choice back
 *   GET    /shipments/:id/route              the branch, the stops in order, miles and expected arrival at each
 *   POST   /shipments/:id/stops              add a delivery stop
 *   PUT    /shipments/:id/stops/order        { stopIds: [...] } put the stops in a new order
 *   PUT    /stops/:stopId                    change a stop, or mark it arrived / departed
 *   DELETE /stops/:stopId                    remove a stop
 *
 * No carrier system is connected. The prices come from the rate tables the business keeps here
 * (lib/freightRules.js says how). A shipment is held to the branch it leaves from by the branch boundary.
 */
import { Router } from 'express';
import prisma from '../lib/db.js';
import { currentScope } from '../lib/branchScope.js';
import {
  ACCESSORIALS, DISTANCE_SOURCES, ROAD_FACTOR, AVERAGE_MPH, STOP_MINUTES,
  carrierError, rateError, cleanAccessorials, estimateRoute, stopEtas, quoteAll, quoteCarrier, shipmentWeightLb, pointOf,
} from '../lib/freightRules.js';

const router = Router();
const OPEN = ['PENDING', 'LOADING'];
const myBranches = () => currentScope()?.branches ?? null;

class Refuse extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const refuse = (status, message) => { throw new Refuse(status, message); };
const handle = (label, fn) => async (req, res) => {
  try {
    await fn(req, res);
  } catch (error) {
    if (error instanceof Refuse) return res.status(error.status).json({ error: error.message });
    if (error?.code === 'P2002') return res.status(409).json({ error: 'That code is already used by another carrier' });
    if (error?.code === 'P2025') return res.status(404).json({ error: 'Not found' });
    if (error?.code === 'P2003' || error?.name === 'PrismaClientValidationError') return res.status(400).json({ error: 'A field is not valid' });
    console.error(`Freight: ${label} failed:`, error);
    res.status(500).json({ error: `Failed to ${label}` });
  }
};

const text = (v, max = 200) => (v === null || v === undefined || String(v).trim() === '' ? null : String(v).trim().slice(0, max));
const amount = (v) => (v === null || v === undefined || v === '' ? null : Number(v));
const states = (v) => [...new Set((v || []).map((s) => String(s).trim().toUpperCase()))].sort();
const audit = (req, eventType, action, resourceType, resourceId, details) => prisma.auditLog.create({
  data: { category: 'WORKFLOW', eventType, severity: 'INFO', action, userId: req.user?.id || null, resourceType, resourceId, details },
}).catch((e) => console.error('Freight: audit entry not written:', e?.message));

// ── Carriers and rate tables ─────────────────────────────────────────────────────────────────────
const CARRIER_INCLUDE = { rates: { orderBy: [{ isActive: 'desc' }, { name: 'asc' }] }, _count: { select: { shipments: true } } };

function carrierData(body) {
  const d = {};
  if (body.code !== undefined) d.code = body.code.trim().toUpperCase();
  if (body.name !== undefined) d.name = body.name.trim().slice(0, 120);
  if (body.carrierType !== undefined) d.carrierType = body.carrierType;
  for (const k of ['scac', 'contactName', 'phone', 'email']) if (body[k] !== undefined) d[k] = text(body[k], 120);
  if (body.notes !== undefined) d.notes = text(body.notes, 1000);
  if (body.maxWeightLb !== undefined) d.maxWeightLb = amount(body.maxWeightLb);
  if (body.milesPerDay !== undefined) d.milesPerDay = Number(body.milesPerDay);
  if (body.handlingDays !== undefined) d.handlingDays = Number(body.handlingDays);
  if (body.serviceStates !== undefined) d.serviceStates = states(body.serviceStates);
  if (body.isActive !== undefined) d.isActive = body.isActive === true;
  return d;
}

const RATE_AMOUNTS = ['minMiles', 'maxMiles', 'minWeightLb', 'maxWeightLb', 'ratePerMile', 'ratePerCwt', 'flatCharge', 'liftgateFee', 'tarpFee', 'oversizeFee', 'residentialFee'];
function rateData(body) {
  const d = {};
  if (body.name !== undefined) d.name = String(body.name || '').trim().slice(0, 120);
  if (body.rateBasis !== undefined) d.rateBasis = body.rateBasis;
  for (const k of RATE_AMOUNTS) if (body[k] !== undefined) d[k] = amount(body[k]);
  for (const k of ['minimumCharge', 'fuelSurchargePct', 'stopFee']) if (body[k] !== undefined) d[k] = amount(body[k]) ?? 0;
  if (body.transitDays !== undefined) d.transitDays = amount(body.transitDays);
  if (body.originStates !== undefined) d.originStates = Array.isArray(body.originStates) ? body.originStates : null;
  if (body.destStates !== undefined) d.destStates = Array.isArray(body.destStates) ? body.destStates : null;
  for (const k of ['effectiveFrom', 'effectiveTo']) if (body[k] !== undefined) d[k] = body[k] ? new Date(body[k]) : null;
  if (body.isActive !== undefined) d.isActive = body.isActive === true;
  return d;
}
function checkedRate(rate) {
  if (rate.originStates === null || rate.destStates === null) refuse(400, 'States are two-letter codes, such as MI');
  const error = rateError(rate);
  if (error) refuse(400, error);
  return { ...rate, originStates: states(rate.originStates), destStates: states(rate.destStates) };
}

router.get('/carriers', handle('list carriers', async (req, res) => {
  const carriers = await prisma.freightCarrier.findMany({ include: CARRIER_INCLUDE, orderBy: [{ isActive: 'desc' }, { name: 'asc' }] });
  res.json(carriers.map(({ _count, ...c }) => ({ ...c, shipmentCount: _count.shipments })));
}));

router.post('/carriers', handle('add the carrier', async (req, res) => {
  const body = req.body || {};
  const error = carrierError(body);
  if (error) refuse(400, error);
  const carrier = await prisma.freightCarrier.create({ data: carrierData(body), include: CARRIER_INCLUDE });
  await audit(req, 'FREIGHT_CARRIER_ADDED', 'CREATE', 'FreightCarrier', carrier.id, { code: carrier.code, name: carrier.name });
  const { _count, ...rest } = carrier;
  res.status(201).json({ ...rest, shipmentCount: _count.shipments });
}));

router.put('/carriers/:id', handle('change the carrier', async (req, res) => {
  const body = req.body || {};
  const error = carrierError(body, { partial: true });
  if (error) refuse(400, error);
  const data = carrierData(body);
  if (!Object.keys(data).length) refuse(400, 'Nothing to update');
  const before = await prisma.freightCarrier.findUnique({ where: { id: req.params.id } });
  if (!before) refuse(404, 'Carrier not found');
  const carrier = await prisma.freightCarrier.update({ where: { id: before.id }, data, include: CARRIER_INCLUDE });
  await audit(req, 'FREIGHT_CARRIER_CHANGED', 'UPDATE', 'FreightCarrier', carrier.id, { code: carrier.code, changed: Object.keys(data) });
  const { _count, ...rest } = carrier;
  res.json({ ...rest, shipmentCount: _count.shipments });
}));

router.delete('/carriers/:id', handle('remove the carrier', async (req, res) => {
  const carrier = await prisma.freightCarrier.findUnique({ where: { id: req.params.id }, include: { _count: { select: { shipments: true } } } });
  if (!carrier) refuse(404, 'Carrier not found');
  if (carrier._count.shipments > 0) refuse(409, `${carrier.name} was chosen for ${carrier._count.shipments} shipment${carrier._count.shipments === 1 ? '' : 's'}. Make it inactive instead, so those shipments keep their carrier.`);
  await prisma.freightCarrier.delete({ where: { id: carrier.id } });
  await audit(req, 'FREIGHT_CARRIER_REMOVED', 'DELETE', 'FreightCarrier', carrier.id, { code: carrier.code, name: carrier.name });
  res.json({ removed: true });
}));

router.post('/carriers/:id/rates', handle('add the rate', async (req, res) => {
  const carrier = await prisma.freightCarrier.findUnique({ where: { id: req.params.id }, select: { id: true, code: true } });
  if (!carrier) refuse(404, 'Carrier not found');
  const data = checkedRate({ rateBasis: 'PER_MILE', originStates: [], destStates: [], ...rateData(req.body || {}) });
  const rate = await prisma.freightCarrierRate.create({ data: { ...data, carrierId: carrier.id } });
  await audit(req, 'FREIGHT_RATE_ADDED', 'CREATE', 'FreightCarrierRate', rate.id, { carrier: carrier.code, name: rate.name });
  res.status(201).json(rate);
}));

router.put('/rates/:rateId', handle('change the rate', async (req, res) => {
  const before = await prisma.freightCarrierRate.findUnique({ where: { id: req.params.rateId } });
  if (!before) refuse(404, 'Rate not found');
  const changes = rateData(req.body || {});
  if (!Object.keys(changes).length) refuse(400, 'Nothing to update');
  const { id, carrierId: _carrier, createdAt: _created, updatedAt: _updated, ...current } = before;
  const data = checkedRate({ ...current, ...changes });
  const rate = await prisma.freightCarrierRate.update({ where: { id }, data });
  await audit(req, 'FREIGHT_RATE_CHANGED', 'UPDATE', 'FreightCarrierRate', id, { name: rate.name, changed: Object.keys(changes) });
  res.json(rate);
}));

router.delete('/rates/:rateId', handle('remove the rate', async (req, res) => {
  const rate = await prisma.freightCarrierRate.findUnique({ where: { id: req.params.rateId } });
  if (!rate) refuse(404, 'Rate not found');
  await prisma.freightCarrierRate.delete({ where: { id: rate.id } });
  await audit(req, 'FREIGHT_RATE_REMOVED', 'DELETE', 'FreightCarrierRate', rate.id, { name: rate.name });
  res.json({ removed: true });
}));

// ── Shipments to price ───────────────────────────────────────────────────────────────────────────
const SHIPMENT_INCLUDE = {
  order: { select: { id: true, orderNumber: true, promisedDate: true, shipToAddress: true, shipToCity: true, shipToState: true, shipToZip: true, buyer: { select: { id: true, code: true, name: true, address: true, city: true, state: true, postalCode: true } } } },
  fromLocation: { select: { id: true, code: true, name: true, addressLine1: true, city: true, state: true, postalCode: true, lat: true, lng: true } },
  items: { include: { orderLine: { select: { id: true, lineNumber: true, description: true, unit: true } } } },
  stops: { orderBy: [{ stopNumber: 'asc' }, { createdAt: 'asc' }] },
  freightCarrier: { select: { id: true, code: true, name: true, carrierType: true, isActive: true } },
};

/**
 * Where a shipment delivers: its stops in order when it has any, else the delivery address of its order
 * (the order's ship-to, else the customer's own address), shown as one stop that is not yet saved.
 */
export function deliveryStops(shipment) {
  if (shipment.stops?.length) return shipment.stops.map((s) => ({ ...s, saved: true }));
  const o = shipment.order || {};
  const b = o.buyer || {};
  const shipTo = o.shipToAddress || o.shipToCity || o.shipToZip;
  const stop = shipTo
    ? { address: o.shipToAddress || '', city: o.shipToCity || null, state: o.shipToState || null, zipCode: o.shipToZip || null }
    : { address: b.address || '', city: b.city || null, state: b.state || null, zipCode: b.postalCode || null };
  if (!stop.address && !stop.city && !stop.zipCode) return [];
  return [{ id: null, stopNumber: 1, ...stop, scheduledTime: null, arrivedAt: null, departedAt: null, notes: null, saved: false, from: shipTo ? 'ORDER_SHIP_TO' : 'CUSTOMER_ADDRESS' }];
}

/** The route and the load of a shipment, as the rating needs them. */
function loadOf(shipment, { miles, source, accessorials } = {}) {
  const stops = deliveryStops(shipment);
  const estimate = estimateRoute(shipment.fromLocation, stops);
  const given = Number(miles);
  const useGiven = Number.isFinite(given) && given > 0 && given <= 6000 && ['MAP', 'ENTERED'].includes(source);
  const last = stops[stops.length - 1];
  return {
    stops,
    estimate,
    distance: {
      miles: useGiven ? Math.round(given * 10) / 10 : estimate.miles,
      source: useGiven ? source : estimate.miles === null ? null : 'ESTIMATE',
      missing: useGiven ? [] : estimate.missing,
      roadFactor: ROAD_FACTOR,
    },
    load: {
      miles: useGiven ? Math.round(given * 10) / 10 : estimate.miles,
      weightLb: shipmentWeightLb(shipment),
      originState: shipment.fromLocation?.state || pointOf(shipment.fromLocation)?.state || null,
      destState: last ? last.state || pointOf(last)?.state || null : null,
      stopCount: Math.max(stops.length, 1),
      accessorials: cleanAccessorials(accessorials),
    },
  };
}

const summary = (s) => {
  const { load, distance, stops } = loadOf(s);
  const last = stops[stops.length - 1];
  return {
    id: s.id, shipmentNumber: s.shipmentNumber, status: s.status, scheduledDate: s.scheduledDate, shippedAt: s.shippedAt, createdAt: s.createdAt,
    order: s.order ? { id: s.order.id, orderNumber: s.order.orderNumber, promisedDate: s.order.promisedDate, customer: s.order.buyer?.name || null } : null,
    fromLocation: s.fromLocation ? { id: s.fromLocation.id, code: s.fromLocation.code, name: s.fromLocation.name } : null,
    deliverTo: last ? [last.city, last.state].filter(Boolean).join(', ') || last.zipCode || last.address : null,
    stopCount: stops.length,
    weightLb: load.weightLb,
    estimatedMiles: distance.miles,
    carrierName: s.carrierName,
    freightCarrier: s.freightCarrier,
    freightCost: s.freightCost === null ? null : Number(s.freightCost),
    freightTransitDays: s.freightTransitDays,
    freightDistanceMiles: s.freightDistanceMiles === null ? null : Number(s.freightDistanceMiles),
    freightDistanceSource: s.freightDistanceSource,
    freightAccessorials: s.freightAccessorials,
    freightQuotedAt: s.freightQuotedAt,
  };
};

router.get('/shipments', handle('list shipments to price', async (req, res) => {
  const view = req.query.view || 'open';
  if (!['open', 'chosen', 'all'].includes(view)) refuse(400, 'view must be one of: open, chosen, all');
  const search = typeof req.query.search === 'string' ? req.query.search.trim().slice(0, 60) : '';
  const like = { contains: search, mode: 'insensitive' };
  const where = {
    ...(view === 'open' ? { status: { in: OPEN } } : view === 'chosen' ? { freightCarrierId: { not: null } } : {}),
    ...(search && { OR: [{ shipmentNumber: like }, { order: { orderNumber: like } }, { order: { buyer: { name: like } } }, { freightCarrier: { name: like } }] }),
  };
  const [rows, total] = await Promise.all([
    prisma.shipment.findMany({ where, include: SHIPMENT_INCLUDE, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], take: 200 }),
    prisma.shipment.count({ where }),
  ]);
  res.set('X-Total-Count', String(total));
  res.json(rows.map(summary));
}));

async function shipmentFor(id) {
  const shipment = await prisma.shipment.findUnique({ where: { id }, include: SHIPMENT_INCLUDE });
  if (!shipment) refuse(404, 'Shipment not found');
  return shipment;
}
function mustBeOpen(shipment) {
  const branches = myBranches();
  if (branches && !branches.includes(shipment.fromLocationId)) refuse(403, 'This shipment leaves from another location. Only that location can change it.');
  if (!OPEN.includes(shipment.status)) refuse(409, `This shipment is ${shipment.status} and can no longer be changed`);
}
const activeCarriers = () => prisma.freightCarrier.findMany({ where: { isActive: true }, include: { rates: true }, orderBy: { name: 'asc' } });

router.get('/shipments/:id/quote', handle('price the shipment', async (req, res) => {
  const shipment = await shipmentFor(req.params.id);
  const { load, distance, stops } = loadOf(shipment, { miles: req.query.miles, source: req.query.source, accessorials: req.query.accessorials });
  const carriers = await activeCarriers();
  res.json({
    shipment: { ...summary(shipment), canChoose: OPEN.includes(shipment.status), freightQuote: shipment.freightQuote },
    stops,
    load,
    distance,
    accessorialsOffered: ACCESSORIALS,
    carriersOnFile: carriers.length,
    quotes: quoteAll(carriers, { ...load, now: new Date() }),
  });
}));

router.put('/shipments/:id/carrier', handle('choose the carrier', async (req, res) => {
  const body = req.body || {};
  if (!body.carrierId) refuse(400, 'carrierId is required');
  if (body.source !== undefined && body.source !== null && !DISTANCE_SOURCES.includes(body.source)) refuse(400, `source must be one of: ${DISTANCE_SOURCES.join(', ')}`);
  const shipment = await shipmentFor(req.params.id);
  mustBeOpen(shipment);
  const carrier = await prisma.freightCarrier.findUnique({ where: { id: String(body.carrierId) }, include: { rates: true } });
  if (!carrier) refuse(404, 'Carrier not found');
  const { load, distance } = loadOf(shipment, { miles: body.miles, source: body.source, accessorials: body.accessorials });
  // The price is never taken from the screen: it is worked out again from the rate tables.
  const quote = quoteCarrier(carrier, { ...load, now: new Date() });
  if (!quote.available) refuse(409, `${carrier.name} cannot be chosen for this shipment: ${quote.reason}.`);
  const saved = await prisma.shipment.update({
    where: { id: shipment.id },
    data: {
      freightCarrierId: carrier.id, carrierName: carrier.name, freightCost: quote.total, freightTransitDays: quote.transitDays,
      freightDistanceMiles: distance.miles, freightDistanceSource: distance.source, freightAccessorials: load.accessorials,
      freightQuote: { ...quote, weightLb: load.weightLb, miles: distance.miles, distanceSource: distance.source, stopCount: load.stopCount },
      freightQuotedAt: new Date(), freightQuotedById: req.user?.id || null,
    },
    include: SHIPMENT_INCLUDE,
  });
  await audit(req, 'SHIPMENT_CARRIER_CHOSEN', 'UPDATE', 'Shipment', shipment.id, {
    shipmentNumber: shipment.shipmentNumber, carrier: carrier.code, cost: quote.total, transitDays: quote.transitDays, miles: distance.miles, distanceSource: distance.source,
    before: shipment.freightCarrier ? { carrier: shipment.freightCarrier.code, cost: shipment.freightCost === null ? null : Number(shipment.freightCost) } : null,
  });
  res.json({ ...summary(saved), freightQuote: saved.freightQuote });
}));

router.delete('/shipments/:id/carrier', handle('clear the carrier', async (req, res) => {
  const shipment = await shipmentFor(req.params.id);
  mustBeOpen(shipment);
  if (!shipment.freightCarrierId) refuse(409, 'No carrier is chosen for this shipment');
  const saved = await prisma.shipment.update({
    where: { id: shipment.id },
    data: { freightCarrierId: null, carrierName: null, freightCost: null, freightTransitDays: null, freightDistanceMiles: null, freightDistanceSource: null, freightAccessorials: [], freightQuote: null, freightQuotedAt: null, freightQuotedById: null },
    include: SHIPMENT_INCLUDE,
  });
  await audit(req, 'SHIPMENT_CARRIER_CLEARED', 'UPDATE', 'Shipment', shipment.id, { shipmentNumber: shipment.shipmentNumber, before: shipment.freightCarrier?.code || null });
  res.json(summary(saved));
}));

// ── Route and stops ──────────────────────────────────────────────────────────────────────────────
function routeOf(shipment) {
  const { stops, estimate, load } = loadOf(shipment);
  const departAt = shipment.shippedAt || shipment.scheduledDate || null;
  const etas = stopEtas(estimate.legs, departAt);
  const origin = shipment.fromLocation;
  const originPoint = pointOf(origin);
  return {
    shipment: { ...summary(shipment), canChange: OPEN.includes(shipment.status) || shipment.status === 'IN_TRANSIT', canPlan: OPEN.includes(shipment.status) },
    origin: origin ? { id: origin.id, code: origin.code, name: origin.name, address: origin.addressLine1, city: origin.city, state: origin.state, zipCode: origin.postalCode, point: originPoint } : null,
    departAt,
    departFrom: shipment.shippedAt ? 'LEFT' : shipment.scheduledDate ? 'SCHEDULED' : null,
    stops: stops.map((s, i) => ({ ...s, point: pointOf(s), leg: etas[i] || null })),
    totals: { miles: estimate.miles, driveMinutes: estimate.miles === null ? null : estimate.legs.reduce((sum, l) => sum + l.minutes, 0), weightLb: load.weightLb },
    estimate: { source: 'ESTIMATE', roadFactor: ROAD_FACTOR, averageMph: AVERAGE_MPH, stopMinutes: STOP_MINUTES, missing: estimate.missing },
  };
}

router.get('/shipments/:id/route', handle('read the route', async (req, res) => {
  res.json(routeOf(await shipmentFor(req.params.id)));
}));

function stopData(body, { partial = false } = {}) {
  const d = {};
  if (!partial || body.address !== undefined) {
    d.address = text(body.address, 200);
    if (!d.address) refuse(400, 'A stop needs a street address');
  }
  for (const k of ['city', 'notes']) if (body[k] !== undefined) d[k] = text(body[k], k === 'notes' ? 500 : 80);
  if (body.state !== undefined) {
    d.state = text(body.state, 2)?.toUpperCase() || null;
    if (d.state && !/^[A-Z]{2}$/.test(d.state)) refuse(400, 'The state is a two-letter code, such as MI');
  }
  if (body.zipCode !== undefined) {
    d.zipCode = text(body.zipCode, 10);
    if (d.zipCode && !/^\d{5}(-\d{4})?$/.test(d.zipCode)) refuse(400, 'The ZIP code is five digits, such as 48813');
  }
  for (const k of ['scheduledTime', 'arrivedAt', 'departedAt']) {
    if (body[k] === undefined) continue;
    d[k] = body[k] ? new Date(body[k]) : null;
    if (d[k] && Number.isNaN(d[k].getTime())) refuse(400, `${k} is not a valid date and time`);
  }
  return d;
}

router.post('/shipments/:id/stops', handle('add the stop', async (req, res) => {
  const shipment = await shipmentFor(req.params.id);
  mustBeOpen(shipment);
  const data = stopData(req.body || {});
  delete data.arrivedAt; delete data.departedAt;
  await prisma.$transaction(async (tx) => {
    const last = await tx.shipmentStop.aggregate({ where: { shipmentId: shipment.id }, _max: { stopNumber: true } });
    await tx.shipmentStop.create({ data: { ...data, shipmentId: shipment.id, stopNumber: (last._max.stopNumber || 0) + 1 } });
  });
  await audit(req, 'SHIPMENT_STOP_ADDED', 'UPDATE', 'Shipment', shipment.id, { shipmentNumber: shipment.shipmentNumber, address: data.address, city: data.city || null });
  res.status(201).json(routeOf(await shipmentFor(shipment.id)));
}));

router.put('/shipments/:id/stops/order', handle('reorder the stops', async (req, res) => {
  const shipment = await shipmentFor(req.params.id);
  mustBeOpen(shipment);
  const ids = Array.isArray(req.body?.stopIds) ? req.body.stopIds.map(String) : null;
  const have = shipment.stops.map((s) => s.id);
  if (!ids || ids.length !== have.length || new Set(ids).size !== ids.length || ids.some((id) => !have.includes(id))) refuse(400, 'stopIds must list every stop of this shipment once');
  await prisma.$transaction(ids.map((id, i) => prisma.shipmentStop.update({ where: { id }, data: { stopNumber: i + 1 } })));
  await audit(req, 'SHIPMENT_STOPS_REORDERED', 'UPDATE', 'Shipment', shipment.id, { shipmentNumber: shipment.shipmentNumber, stops: ids.length });
  res.json(routeOf(await shipmentFor(shipment.id)));
}));

async function stopFor(stopId) {
  const stop = await prisma.shipmentStop.findUnique({ where: { id: stopId } });
  if (!stop) refuse(404, 'Stop not found');
  // Read through the shipment, so a stop of another branch's shipment is "not found" like the shipment itself.
  const shipment = await shipmentFor(stop.shipmentId);
  return { stop, shipment };
}

router.put('/stops/:stopId', handle('change the stop', async (req, res) => {
  const { stop, shipment } = await stopFor(req.params.stopId);
  const body = req.body || {};
  const data = stopData(body, { partial: true });
  if (!Object.keys(data).length) refuse(400, 'Nothing to update');
  const marksOnly = Object.keys(data).every((k) => k === 'arrivedAt' || k === 'departedAt' || k === 'notes');
  if (marksOnly) {
    // Arrival and departure are recorded while the truck is out; the plan itself is fixed once it leaves.
    const branches = myBranches();
    if (branches && !branches.includes(shipment.fromLocationId)) refuse(403, 'This shipment leaves from another location. Only that location can change it.');
    if (![...OPEN, 'IN_TRANSIT'].includes(shipment.status)) refuse(409, `This shipment is ${shipment.status} and can no longer be changed`);
    if ((data.arrivedAt || data.departedAt) && shipment.status !== 'IN_TRANSIT') refuse(409, 'A stop is marked arrived or departed once the shipment has left the dock');
  } else mustBeOpen(shipment);
  const arrived = data.arrivedAt !== undefined ? data.arrivedAt : stop.arrivedAt;
  const departed = data.departedAt !== undefined ? data.departedAt : stop.departedAt;
  if (departed && !arrived) refuse(409, 'Mark the stop arrived before it is marked departed');
  if (departed && arrived && departed < arrived) refuse(400, 'The truck cannot leave a stop before it arrives');
  await prisma.shipmentStop.update({ where: { id: stop.id }, data });
  await audit(req, 'SHIPMENT_STOP_CHANGED', 'UPDATE', 'Shipment', shipment.id, { shipmentNumber: shipment.shipmentNumber, stopNumber: stop.stopNumber, changed: Object.keys(data) });
  res.json(routeOf(await shipmentFor(shipment.id)));
}));

router.delete('/stops/:stopId', handle('remove the stop', async (req, res) => {
  const { stop, shipment } = await stopFor(req.params.stopId);
  mustBeOpen(shipment);
  await prisma.$transaction(async (tx) => {
    await tx.shipmentStop.delete({ where: { id: stop.id } });
    const rest = await tx.shipmentStop.findMany({ where: { shipmentId: shipment.id }, orderBy: [{ stopNumber: 'asc' }, { createdAt: 'asc' }], select: { id: true } });
    for (const [i, s] of rest.entries()) await tx.shipmentStop.update({ where: { id: s.id }, data: { stopNumber: i + 1 } });
  });
  await audit(req, 'SHIPMENT_STOP_REMOVED', 'UPDATE', 'Shipment', shipment.id, { shipmentNumber: shipment.shipmentNumber, stopNumber: stop.stopNumber, address: stop.address });
  res.json(routeOf(await shipmentFor(shipment.id)));
}));

export default router;
