/**
 * Freight rating: what each carrier on file would charge for a shipment, from the rate tables the business keeps.
 * Pure functions. Nothing here reads the database and nothing is filled in: a carrier that cannot be priced is
 * returned with the reason, never with a made-up figure.
 *
 *   Distance   road miles from a map service when the screen has one, else straight-line miles between the two
 *              places times ROAD_FACTOR. A place is its coordinates when they are on file, else the middle of its
 *              3-digit ZIP area.
 *   Linehaul   per mile, per hundredweight (by weight break) or a flat charge, never less than the minimum charge.
 *   Fuel       a percentage of the linehaul.
 *   Extras     a charge for each stop after the first, and each accessorial asked for. A rate with no fee on file
 *              for an accessorial does not offer it.
 *   Transit    the days on the rate when it names them, else miles / the carrier's miles per day (rounded up, at
 *              least one) plus the carrier's handling days.
 */
import ZIP3 from '../data/zip3Centroids.js';

export const ROAD_FACTOR = 1.2;
export const AVERAGE_MPH = 45;
export const STOP_MINUTES = 30;
export const CARRIER_TYPES = ['OWN_FLEET', 'LTL', 'FLATBED_TL', 'PARTNER'];
export const RATE_BASES = ['PER_MILE', 'PER_CWT', 'FLAT'];
export const ACCESSORIALS = ['liftgate', 'tarp', 'oversize', 'residential'];
export const ACCESSORIAL_LABELS = { liftgate: 'Liftgate', tarp: 'Tarp', oversize: 'Oversize load', residential: 'Residential delivery' };
export const DISTANCE_SOURCES = ['MAP', 'ESTIMATE', 'ENTERED'];
const FEE_FIELD = { liftgate: 'liftgateFee', tarp: 'tarpFee', oversize: 'oversizeFee', residential: 'residentialFee' };

const num = (v) => (v === null || v === undefined || v === '' ? null : Number(v));
const money = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const up = (s) => (s ? String(s).trim().toUpperCase() : null);

/** Straight-line miles between two points on the earth. */
export function haversineMiles(a, b) {
  const rad = (d) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 3958.8 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

/** The middle of a ZIP code's 3-digit area, or null when the ZIP is not a US one on file. */
export function zipPoint(zip) {
  const m = /^\s*(\d{3})\d{2}/.exec(String(zip || ''));
  const hit = m && ZIP3[m[1]];
  return hit ? { lat: hit[0], lng: hit[1], state: hit[2] } : null;
}

/**
 * Where a place is, and how that is known: its own coordinates, else its ZIP area. null when neither is on file.
 * place: { lat, lng, postalCode | zipCode | zip, state }
 */
export function pointOf(place) {
  if (!place) return null;
  const lat = num(place.lat);
  const lng = num(place.lng);
  if (Number.isFinite(lat) && Number.isFinite(lng) && !(lat === 0 && lng === 0) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
    return { lat, lng, state: up(place.state), from: 'COORDINATES' };
  }
  const z = zipPoint(place.postalCode ?? place.zipCode ?? place.zip);
  return z ? { lat: z.lat, lng: z.lng, state: up(place.state) || z.state, from: 'ZIP' } : null;
}

/**
 * The route from the branch through each stop in order, estimated without a map.
 * Returns { legs: [{ miles, minutes }], miles, missing: [labels of places with no coordinates or ZIP] }.
 * miles is null when any place is missing.
 */
export function estimateRoute(origin, stops) {
  const places = [{ label: 'the location', point: pointOf(origin) }, ...stops.map((s, i) => ({ label: `stop ${s.stopNumber ?? i + 1}`, point: pointOf(s) }))];
  const missing = places.filter((p) => !p.point).map((p) => p.label);
  if (missing.length || places.length < 2) return { legs: [], miles: null, missing: places.length < 2 ? ['a delivery address'] : missing };
  const legs = [];
  for (let i = 1; i < places.length; i += 1) {
    const miles = Math.round(haversineMiles(places[i - 1].point, places[i].point) * ROAD_FACTOR * 10) / 10;
    legs.push({ miles, minutes: Math.round((miles / AVERAGE_MPH) * 60) });
  }
  return { legs, miles: Math.round(legs.reduce((s, l) => s + l.miles, 0) * 10) / 10, missing: [] };
}

/**
 * When the truck reaches each stop: it leaves at departAt, drives each leg and spends STOP_MINUTES at each stop.
 * legs: [{ miles, minutes }]. Returns [{ miles, minutes, milesFromStart, eta }], one for each leg.
 */
export function stopEtas(legs, departAt, stopMinutes = STOP_MINUTES) {
  const start = departAt ? new Date(departAt).getTime() : null;
  let clock = 0;
  let milesFromStart = 0;
  return legs.map((leg, i) => {
    clock += leg.minutes + (i > 0 ? stopMinutes : 0);
    milesFromStart = Math.round((milesFromStart + leg.miles) * 10) / 10;
    return { miles: leg.miles, minutes: leg.minutes, milesFromStart, eta: start === null || Number.isNaN(start) ? null : new Date(start + clock * 60000).toISOString() };
  });
}

const inList = (list, value) => !list?.length || (value && list.map(up).includes(up(value)));

/** Why a rate line does not apply to this load, or null when it does. */
export function rateMiss(rate, { miles, weightLb, originState, destState, now = new Date() }) {
  if (rate.isActive === false) return 'not active';
  if (rate.effectiveFrom && new Date(rate.effectiveFrom) > now) return 'not yet in effect';
  if (rate.effectiveTo && new Date(rate.effectiveTo) < now) return 'no longer in effect';
  if (!inList(rate.originStates, originState)) return `does not pick up in ${originState || 'this state'}`;
  if (!inList(rate.destStates, destState)) return `does not deliver to ${destState || 'this state'}`;
  const minMiles = num(rate.minMiles); const maxMiles = num(rate.maxMiles);
  if (minMiles !== null && miles < minMiles) return `starts at ${minMiles} miles`;
  if (maxMiles !== null && miles > maxMiles) return `ends at ${maxMiles} miles`;
  const minW = num(rate.minWeightLb); const maxW = num(rate.maxWeightLb);
  if (minW !== null && weightLb < minW) return `starts at ${minW} lb`;
  if (maxW !== null && weightLb >= maxW) return `is for loads under ${maxW} lb`;
  return null;
}

/** What one rate line charges for this load. Returns { available, reason?, linehaul, fuel, stops, accessorials, total, ... }. */
export function priceWithRate(rate, { miles, weightLb, stopCount = 1, accessorials = [] }) {
  const basis = rate.rateBasis;
  const figure = num(basis === 'PER_MILE' ? rate.ratePerMile : basis === 'PER_CWT' ? rate.ratePerCwt : basis === 'FLAT' ? rate.flatCharge : null);
  const base = figure === null ? NaN : basis === 'PER_MILE' ? figure * miles : basis === 'PER_CWT' ? (figure * weightLb) / 100 : figure;
  if (!Number.isFinite(base)) return { available: false, reason: 'The rate has no charge on file' };
  const minimum = num(rate.minimumCharge) || 0;
  const linehaul = money(Math.max(base, minimum));
  const fuelPct = num(rate.fuelSurchargePct) || 0;
  const fuel = money((linehaul * fuelPct) / 100);
  const extraStops = Math.max(0, stopCount - 1);
  const stops = money(extraStops * (num(rate.stopFee) || 0));
  const lines = [];
  for (const key of accessorials) {
    const fee = num(rate[FEE_FIELD[key]]);
    if (fee === null) return { available: false, reason: `${ACCESSORIAL_LABELS[key] || key} is not offered on this rate` };
    lines.push({ key, label: ACCESSORIAL_LABELS[key], amount: money(fee) });
  }
  const accessorialTotal = money(lines.reduce((s, l) => s + l.amount, 0));
  return {
    available: true,
    basis,
    base: money(base),
    minimumApplied: base < minimum,
    linehaul,
    fuelPct,
    fuel,
    extraStops,
    stops,
    accessorials: lines,
    accessorialTotal,
    total: money(linehaul + fuel + stops + accessorialTotal),
  };
}

/** Days from pickup to the last delivery. */
export function transitDaysFor(carrier, rate, miles) {
  const fixed = num(rate?.transitDays);
  if (fixed) return fixed;
  const perDay = num(carrier.milesPerDay) || 500;
  return Math.max(1, Math.ceil(miles / perDay)) + (num(carrier.handlingDays) || 0);
}

/**
 * One carrier's answer for a load. The cheapest of its rate lines that apply is the one used.
 * load: { miles, weightLb, originState, destState, stopCount, accessorials, now }
 */
export function quoteCarrier(carrier, load) {
  const head = { carrierId: carrier.id, code: carrier.code, name: carrier.name, carrierType: carrier.carrierType };
  const no = (reason) => ({ ...head, available: false, reason });
  if (carrier.isActive === false) return no('The carrier is not active');
  if (!(load.miles > 0)) return no('The distance is not known');
  if (!(load.weightLb > 0)) return no('The shipment has no weight on file');
  const maxW = num(carrier.maxWeightLb);
  if (maxW !== null && load.weightLb > maxW) return no(`Carries at most ${maxW.toLocaleString('en-US')} lb a load`);
  if (!inList(carrier.serviceStates, load.destState)) return no(`Does not deliver to ${load.destState || 'this state'}`);
  const rates = carrier.rates || [];
  if (!rates.length) return no('No rate table on file');
  let best = null;
  let firstRefusal = null;
  const misses = [];
  for (const rate of rates) {
    const miss = rateMiss(rate, load);
    if (miss) { misses.push(`${rate.name}: ${miss}`); continue; }
    const price = priceWithRate(rate, load);
    if (!price.available) { firstRefusal ||= price.reason; continue; }
    if (!best || price.total < best.price.total) best = { rate, price };
  }
  if (!best) return no(firstRefusal || `No rate applies (${misses.slice(0, 3).join('; ')})`);
  return {
    ...head,
    available: true,
    rateId: best.rate.id,
    rateName: best.rate.name,
    ...best.price,
    transitDays: transitDaysFor(carrier, best.rate, load.miles),
  };
}

/** Every carrier's answer, the ones that can carry the load first, cheapest first. */
export function quoteAll(carriers, load) {
  const quotes = carriers.map((c) => quoteCarrier(c, load));
  return quotes.sort((a, b) => (a.available === b.available ? (a.available ? a.total - b.total || a.transitDays - b.transitDays : a.name.localeCompare(b.name)) : a.available ? -1 : 1));
}

/** The weight a shipment carries: its lines' weights, else the weight written on the shipment. null when neither is on file. */
export function shipmentWeightLb(shipment) {
  const items = shipment.items || [];
  const fromItems = items.reduce((s, it) => s + (num(it.weightLb) ?? (up(it.orderLine?.unit) === 'LB' ? num(it.qtyShipped) || 0 : 0)), 0);
  if (fromItems > 0) return Math.round(fromItems * 100) / 100;
  const total = num(shipment.totalWeightLb);
  return total > 0 ? total : null;
}

/** The accessorials asked for, cleaned: known ones only, each once. */
export function cleanAccessorials(value) {
  const list = Array.isArray(value) ? value : String(value || '').split(',');
  return ACCESSORIALS.filter((a) => list.map((v) => String(v).trim().toLowerCase()).includes(a));
}

/** What is wrong with a carrier someone is saving, or null. */
export function carrierError(body, { partial = false } = {}) {
  const has = (k) => body[k] !== undefined;
  if (!partial || has('name')) { if (typeof body.name !== 'string' || !body.name.trim()) return 'A carrier needs a name'; }
  if (!partial || has('code')) { if (typeof body.code !== 'string' || !/^[A-Za-z0-9-]{2,12}$/.test(body.code.trim())) return 'A carrier needs a short code: 2 to 12 letters, digits or dashes'; }
  if (has('carrierType') && !CARRIER_TYPES.includes(body.carrierType)) return 'The carrier type must be own fleet, LTL, flatbed truckload or partner';
  if (has('maxWeightLb') && body.maxWeightLb !== null && body.maxWeightLb !== '' && !(Number(body.maxWeightLb) > 0)) return 'The most weight a load can carry must be more than zero';
  if (has('milesPerDay') && !(Number.isInteger(Number(body.milesPerDay)) && Number(body.milesPerDay) > 0 && Number(body.milesPerDay) <= 1500)) return 'Miles per day must be a whole number from 1 to 1500';
  if (has('handlingDays') && !(Number.isInteger(Number(body.handlingDays)) && Number(body.handlingDays) >= 0 && Number(body.handlingDays) <= 30)) return 'Handling days must be a whole number from 0 to 30';
  if (has('serviceStates') && !statesOk(body.serviceStates)) return 'States are two-letter codes, such as MI';
  if (has('email') && body.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(body.email)) return 'The email address is not valid';
  return null;
}

const statesOk = (v) => Array.isArray(v) && v.every((s) => typeof s === 'string' && /^[A-Za-z]{2}$/.test(s.trim()));
const amountOk = (v, max = 1e7) => v === null || v === undefined || v === '' || (Number.isFinite(Number(v)) && Number(v) >= 0 && Number(v) <= max);

/** What is wrong with a rate line someone is saving, or null. `rate` is the whole line as it would be saved. */
export function rateError(rate) {
  if (typeof rate.name !== 'string' || !rate.name.trim()) return 'A rate needs a name';
  if (!RATE_BASES.includes(rate.rateBasis)) return 'A rate is per mile, per hundredweight or a flat charge';
  const need = { PER_MILE: ['ratePerMile', 'a rate per mile'], PER_CWT: ['ratePerCwt', 'a rate per hundredweight'], FLAT: ['flatCharge', 'a flat charge'] }[rate.rateBasis];
  if (!(Number(rate[need[0]]) > 0)) return `This rate needs ${need[1]} above zero`;
  for (const [k, label] of [['ratePerMile', 'The rate per mile'], ['ratePerCwt', 'The rate per hundredweight'], ['flatCharge', 'The flat charge'], ['minimumCharge', 'The minimum charge'], ['stopFee', 'The stop charge'],
    ['liftgateFee', 'The liftgate fee'], ['tarpFee', 'The tarp fee'], ['oversizeFee', 'The oversize fee'], ['residentialFee', 'The residential fee']]) {
    if (!amountOk(rate[k])) return `${label} must be zero or more`;
  }
  if (!amountOk(rate.fuelSurchargePct, 100)) return 'The fuel surcharge is a percentage from 0 to 100';
  for (const [lo, hi, label] of [['minMiles', 'maxMiles', 'miles'], ['minWeightLb', 'maxWeightLb', 'weight']]) {
    if (!amountOk(rate[lo]) || !amountOk(rate[hi])) return `The ${label} range must be zero or more`;
    if (num(rate[lo]) !== null && num(rate[hi]) !== null && num(rate[lo]) >= num(rate[hi])) return `The ${label} range must end above where it starts`;
  }
  if (rate.transitDays !== null && rate.transitDays !== undefined && rate.transitDays !== '' && !(Number.isInteger(Number(rate.transitDays)) && Number(rate.transitDays) > 0 && Number(rate.transitDays) <= 60)) return 'Transit days must be a whole number from 1 to 60';
  if (!statesOk(rate.originStates || []) || !statesOk(rate.destStates || [])) return 'States are two-letter codes, such as MI';
  for (const k of ['effectiveFrom', 'effectiveTo']) if (rate[k] && Number.isNaN(new Date(rate[k]).getTime())) return 'The dates in effect are not valid';
  if (rate.effectiveFrom && rate.effectiveTo && new Date(rate.effectiveFrom) > new Date(rate.effectiveTo)) return 'The rate must end after it starts';
  return null;
}
