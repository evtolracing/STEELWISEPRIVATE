/**
 * Demand forecast from the company's own order history.
 *
 * Demand is what customers ordered: sales order lines (orders not cancelled), by the week the order was
 * entered (weeks start on Monday). It is measured in dollars (the line's extended price) or in pounds
 * (lines sold by the pound). The week in progress is shown but not used to fit the model.
 *
 * The method is picked by how much history a series has, and every answer says which one was used:
 *   - fewer than 6 full weeks of history: no forecast; the screen says there is not enough history.
 *   - 6 to 15 weeks: moving average of the last 4 weeks (a flat line).
 *   - 16 weeks or more: Holt's exponential smoothing with a damped trend (level and trend; the trend
 *     fades by 10% a week, so a few strong weeks are not carried forward for ever). The smoothing weights
 *     are the pair that gives the smallest one-week-ahead squared error on the history, from a grid.
 *   - 104 weeks or more: Holt-Winters additive with a 52-week season.
 * The band (P10 to P90) is the forecast plus or minus 1.28 times the standard deviation of the
 * one-week-ahead errors, widened with the square root of the weeks ahead. Nothing goes below zero.
 * Accuracy is a back-test: the model is fitted without the last 4 full weeks and its forecast of them is
 * compared with what was ordered: WAPE, the sum of the misses over the sum ordered (a weighted absolute
 * percentage error, which a quiet week cannot blow up the way a plain average of percentages can).
 */
import prisma from '../lib/db.js';

const DAY = 86_400_000;
const Z90 = 1.2816;
const num = (v) => (v == null ? 0 : Number(v));
const round = (v, d = 0) => { const f = 10 ** d; return Math.round((Number(v) || 0) * f) / f; };
export const GROUPS = ['total', 'category', 'branch'];
export const MEASURES = ['value', 'weight'];
export const HORIZONS = { '4W': 4, '13W': 13, '26W': 26 };
const HISTORY_WEEKS = 104;
const MIN_WEEKS = 6;
const HOLT_WEEKS = 16;
const SEASONAL_WEEKS = 104;

function requireDb() {
  if (!prisma) throw new Error('Database is not configured');
  return prisma;
}

export function weekStart(d) {
  const x = new Date(d); x.setHours(0, 0, 0, 0);
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7));
  return x;
}
const iso = (d) => {
  const x = new Date(d);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
};
const addWeeks = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + 7 * n); return x; };

// ── The models ──────────────────────────────────────────────────────────────────────────────────

const stdev = (xs) => {
  if (xs.length < 2) return 0;
  const m = xs.reduce((a, b) => a + b, 0) / xs.length;
  return Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / (xs.length - 1));
};

/** Moving average of the last k values: a flat forecast. */
export function movingAverage(y, h, k = 4) {
  const last = y.slice(-k);
  const level = last.reduce((a, b) => a + b, 0) / last.length;
  const errors = [];
  for (let i = k; i < y.length; i++) errors.push(y[i] - y.slice(i - k, i).reduce((a, b) => a + b, 0) / k);
  return { forecast: Array(h).fill(level), sigma: errors.length >= 2 ? stdev(errors) : stdev(y), params: { window: k }, fitted: errors.length };
}

export const DAMPING = 0.9;

/** Holt's method with a damped trend and the given weights. Returns one-step errors and the final level and trend. */
export function holtRun(y, alpha, beta, phi = DAMPING) {
  // Start from the average of the first four weeks, with no trend: one week is too noisy to start from.
  const start = y.slice(0, Math.min(4, y.length));
  let level = start.reduce((a, b) => a + b, 0) / start.length;
  let trend = 0;
  const errors = [];
  for (let t = 1; t < y.length; t++) {
    const prediction = level + phi * trend;
    errors.push(y[t] - prediction);
    const prevLevel = level;
    level = alpha * y[t] + (1 - alpha) * (level + phi * trend);
    trend = beta * (level - prevLevel) + (1 - beta) * phi * trend;
  }
  return { level, trend, errors };
}

/** Forecast `h` steps ahead from a level and a damped trend. */
export function dampedPath(level, trend, h, phi = DAMPING) {
  const out = [];
  let factor = 0;
  for (let i = 1; i <= h; i++) { factor += phi ** i; out.push(level + factor * trend); }
  return out;
}

const GRID = [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8];
const BETAS = [0.01, 0.05, 0.1, 0.2];

export function holt(y, h) {
  let best = null;
  for (const a of GRID) {
    for (const b of BETAS) {
      const r = holtRun(y, a, b);
      // The first few errors come from the starting guess; they are not used to pick the weights.
      const sse = r.errors.slice(3).reduce((s, e) => s + e * e, 0);
      if (!best || sse < best.sse) best = { sse, alpha: a, beta: b, ...r };
    }
  }
  const forecast = dampedPath(best.level, best.trend, h);
  return { forecast, sigma: stdev(best.errors.slice(3)), params: { alpha: best.alpha, beta: best.beta, damping: DAMPING, level: round(best.level, 2), trendPerWeek: round(best.trend, 2) }, fitted: best.errors.length };
}

/** Holt-Winters additive, season length m. */
export function holtWinters(y, h, m = 52) {
  let best = null;
  for (const a of [0.1, 0.3, 0.5]) {
    for (const b of [0.01, 0.05, 0.1]) {
      for (const g of [0.05, 0.1, 0.3]) {
        const firstSeason = y.slice(0, m);
        const secondSeason = y.slice(m, 2 * m);
        const mean1 = firstSeason.reduce((s, v) => s + v, 0) / m;
        const mean2 = secondSeason.reduce((s, v) => s + v, 0) / m;
        let level = mean1;
        let trend = (mean2 - mean1) / m;
        const season = firstSeason.map((v) => v - mean1);
        const errors = [];
        for (let t = m; t < y.length; t++) {
          const s = season[t % m];
          errors.push(y[t] - (level + trend + s));
          const prevLevel = level;
          level = a * (y[t] - s) + (1 - a) * (level + trend);
          trend = b * (level - prevLevel) + (1 - b) * trend;
          season[t % m] = g * (y[t] - level) + (1 - g) * s;
        }
        const sse = errors.reduce((s, e) => s + e * e, 0);
        if (!best || sse < best.sse) best = { sse, a, b, g, level, trend, season: [...season], errors, n: y.length };
      }
    }
  }
  const forecast = Array.from({ length: h }, (_, i) => best.level + (i + 1) * best.trend + best.season[(best.n + i) % m]);
  return { forecast, sigma: stdev(best.errors), params: { alpha: best.a, beta: best.b, gamma: best.g, seasonWeeks: m }, fitted: best.errors.length };
}

export function chooseMethod(n) {
  if (n < MIN_WEEKS) return 'INSUFFICIENT_HISTORY';
  if (n < HOLT_WEEKS) return 'MOVING_AVERAGE';
  if (n < SEASONAL_WEEKS) return 'HOLT';
  return 'HOLT_WINTERS';
}
export const METHOD_LABELS = {
  INSUFFICIENT_HISTORY: 'Not enough history',
  MOVING_AVERAGE: '4-week moving average',
  HOLT: "Holt's exponential smoothing, damped trend",
  HOLT_WINTERS: 'Holt-Winters additive (52-week season)',
};

function fit(method, y, h) {
  if (method === 'MOVING_AVERAGE') return movingAverage(y, h);
  if (method === 'HOLT') return holt(y, h);
  if (method === 'HOLT_WINTERS') return holtWinters(y, h);
  return null;
}

/** WAPE (in percent) of `forecast` against `actual`: the sum of the misses over the sum ordered. null when nothing was ordered. */
export function wape(actual, forecast) {
  const total = actual.reduce((s, a) => s + Math.abs(a), 0);
  if (!total) return null;
  return round((actual.reduce((s, a, i) => s + Math.abs(a - Math.max(forecast[i], 0)), 0) / total) * 100, 1);
}

/** WAPE of a forecast of the last `k` values made without them. */
export function backtest(y, k = 4) {
  if (y.length - k < MIN_WEEKS) return null;
  const train = y.slice(0, -k);
  const r = fit(chooseMethod(train.length), train, k);
  if (!r) return null;
  return wape(y.slice(-k), r.forecast);
}

/** Forecast of one weekly series. `y` is full weeks only, oldest first. */
export function forecastSeries(y, h) {
  // Leading weeks before the first order are not history.
  const first = y.findIndex((v) => v > 0);
  const series = first < 0 ? [] : y.slice(first);
  const method = chooseMethod(series.length);
  const out = { method, methodLabel: METHOD_LABELS[method], historyWeeks: series.length };
  if (method === 'INSUFFICIENT_HISTORY') return { ...out, forecast: [], params: null, wape: null, sigma: null };
  const r = fit(method, series, h);
  const forecast = r.forecast.map((p, i) => {
    const spread = Z90 * r.sigma * Math.sqrt(i + 1);
    return { p10: round(Math.max(p - spread, 0)), p50: round(Math.max(p, 0)), p90: round(Math.max(p + spread, 0)) };
  });
  return { ...out, forecast, params: r.params, sigma: round(r.sigma, 2), wape: backtest(series) };
}

// ── History from orders ─────────────────────────────────────────────────────────────────────────

const lineAmount = (line, measure) => {
  if (measure === 'weight') return String(line.unit || '').toUpperCase().startsWith('LB') ? num(line.qtyOrdered) : 0;
  return num(line.extendedPrice);
};

/** Weekly demand per group: { weeks: ['2026-06-01', ...], current: '2026-11-30', groups: Map(key -> {label, values}) }. */
export async function weeklyHistory({ groupBy = 'category', measure = 'value', now = new Date(), weeks = HISTORY_WEEKS } = {}) {
  const db = requireDb();
  const current = weekStart(now);
  const from = addWeeks(current, -weeks);
  const lines = await db.orderLine.findMany({
    where: { lineStatus: { not: 'CANCELLED' }, order: { orderType: 'SO', status: { not: 'CANCELLED' }, orderDate: { gte: from } } },
    select: {
      qtyOrdered: true, unit: true, extendedPrice: true,
      product: { select: { category: true, division: true } },
      order: { select: { orderDate: true, location: { select: { code: true, name: true } } } },
    },
  });
  const weekKeys = Array.from({ length: weeks }, (_, i) => iso(addWeeks(from, i)));
  const index = new Map(weekKeys.map((k, i) => [k, i]));
  const groups = new Map();
  const partial = new Map();
  for (const l of lines) {
    const amount = lineAmount(l, measure);
    if (!amount) continue;
    let key; let label;
    if (groupBy === 'branch') { key = l.order.location?.code || 'UNASSIGNED'; label = l.order.location?.name || 'No location on the order'; }
    else if (groupBy === 'category') { key = l.product?.category || 'Uncategorized'; label = key; }
    else { key = 'TOTAL'; label = 'All demand'; }
    const wk = iso(weekStart(l.order.orderDate));
    if (wk === iso(current)) { partial.set(key, (partial.get(key) || 0) + amount); if (!groups.has(key)) groups.set(key, { key, label, values: Array(weeks).fill(0) }); continue; }
    const i = index.get(wk);
    if (i === undefined) continue;
    if (!groups.has(key)) groups.set(key, { key, label, values: Array(weeks).fill(0) });
    groups.get(key).values[i] += amount;
  }
  return { weeks: weekKeys, current: iso(current), groups, partial };
}

export async function getDemandForecast({ groupBy = 'category', measure = 'value', horizon = '13W', now = new Date() } = {}) {
  if (!GROUPS.includes(groupBy)) throw Object.assign(new Error(`groupBy must be one of: ${GROUPS.join(', ')}`), { status: 400 });
  if (!MEASURES.includes(measure)) throw Object.assign(new Error(`measure must be one of: ${MEASURES.join(', ')}`), { status: 400 });
  const h = HORIZONS[horizon];
  if (!h) throw Object.assign(new Error(`horizon must be one of: ${Object.keys(HORIZONS).join(', ')}`), { status: 400 });
  const { weeks, current, groups, partial } = await weeklyHistory({ groupBy, measure, now });
  const futureWeeks = Array.from({ length: h }, (_, i) => iso(addWeeks(new Date(`${current}T00:00:00`), i)));
  const series = [...groups.values()].map((g) => {
    const f = forecastSeries(g.values, h);
    const last13 = g.values.slice(-13).reduce((a, b) => a + b, 0);
    const prior13 = g.values.slice(-26, -13).reduce((a, b) => a + b, 0);
    return {
      key: g.key,
      label: g.label,
      method: f.method,
      methodLabel: f.methodLabel,
      historyWeeks: f.historyWeeks,
      params: f.params,
      sigma: f.sigma,
      wape: f.wape,
      last13Weeks: round(last13),
      prior13Weeks: round(prior13),
      changePct: prior13 ? round(((last13 - prior13) / prior13) * 100, 1) : null,
      currentWeekSoFar: round(partial.get(g.key) || 0),
      forecastTotal: round(f.forecast.reduce((s, p) => s + p.p50, 0)),
      forecastLow: round(f.forecast.reduce((s, p) => s + p.p10, 0)),
      forecastHigh: round(f.forecast.reduce((s, p) => s + p.p90, 0)),
      history: weeks.map((w, i) => ({ week: w, actual: round(g.values[i]) })).filter((p, i) => i >= weeks.length - f.historyWeeks),
      forecast: f.forecast.map((p, i) => ({ week: futureWeeks[i], ...p })),
    };
  }).sort((a, b) => b.last13Weeks - a.last13Weeks);
  return {
    generatedAt: now.toISOString(),
    groupBy,
    measure,
    unit: measure === 'weight' ? 'lb' : 'USD',
    horizon,
    horizonWeeks: h,
    currentWeek: current,
    totals: {
      last13Weeks: round(series.reduce((s, r) => s + r.last13Weeks, 0)),
      forecast: round(series.reduce((s, r) => s + r.forecastTotal, 0)),
      seriesForecast: series.filter((r) => r.method !== 'INSUFFICIENT_HISTORY').length,
      seriesTooShort: series.filter((r) => r.method === 'INSUFFICIENT_HISTORY').length,
    },
    method: {
      demand: measure === 'weight' ? 'Pounds ordered on sales order lines sold by the pound, by the week the order was entered.' : 'Dollars ordered on sales order lines (extended price), by the week the order was entered. Cancelled orders and lines are left out.',
      rules: [
        `Fewer than ${MIN_WEEKS} full weeks since a series' first order: no forecast.`,
        `${MIN_WEEKS} to ${HOLT_WEEKS - 1} weeks: ${METHOD_LABELS.MOVING_AVERAGE}.`,
        `${HOLT_WEEKS} to ${SEASONAL_WEEKS - 1} weeks: ${METHOD_LABELS.HOLT} (the trend fades by ${Math.round((1 - DAMPING) * 100)}% a week); the smoothing weights are the pair with the smallest one-week-ahead squared error.`,
        `${SEASONAL_WEEKS} weeks or more: ${METHOD_LABELS.HOLT_WINTERS}.`,
        'Band: P10 to P90 is the forecast plus or minus 1.28 standard deviations of the one-week-ahead errors, widened with the square root of the weeks ahead.',
        'Accuracy (WAPE): the model is fitted without the last 4 full weeks, and the sum of its misses on those weeks is divided by the sum ordered.',
        'The week in progress is shown as ordered so far and is not used to fit the model.',
      ],
    },
    series,
  };
}

// ── Snapshots ───────────────────────────────────────────────────────────────────────────────────

const snapshotCategory = (groupBy, measure) => `DEMAND:${groupBy}:${measure}`;

export async function saveForecastSnapshot(userId, { groupBy = 'category', measure = 'value', horizon = '13W', note } = {}) {
  const db = requireDb();
  const result = await getDemandForecast({ groupBy, measure, horizon });
  const row = await db.forecastSnapshot.create({
    data: {
      category: snapshotCategory(groupBy, measure),
      horizon,
      createdById: userId || null,
      data: { ...result, note: note ? String(note).slice(0, 500) : null },
    },
  });
  return { id: row.id, createdAt: row.createdAt.toISOString(), category: row.category, horizon: row.horizon };
}

async function namesOf(db, ids) {
  const list = [...new Set(ids.filter(Boolean))];
  if (!list.length) return new Map();
  const users = await db.user.findMany({ where: { id: { in: list } }, select: { id: true, firstName: true, lastName: true, email: true } });
  return new Map(users.map((u) => [u.id, [u.firstName, u.lastName].filter(Boolean).join(' ') || u.email]));
}

export async function listSnapshots({ limit = 25 } = {}) {
  const db = requireDb();
  const rows = await db.forecastSnapshot.findMany({ where: { category: { startsWith: 'DEMAND:' } }, orderBy: { createdAt: 'desc' }, take: Math.min(Math.max(Number(limit) || 25, 1), 100) });
  const names = await namesOf(db, rows.map((r) => r.createdById));
  return rows.map((r) => ({
    id: r.id, createdAt: r.createdAt.toISOString(), horizon: r.horizon,
    groupBy: r.data?.groupBy || null, measure: r.data?.measure || null, unit: r.data?.unit || null,
    forecastTotal: r.data?.totals?.forecast ?? null, series: Array.isArray(r.data?.series) ? r.data.series.length : 0,
    note: r.data?.note || null, createdBy: names.get(r.createdById) || null,
  }));
}

/** A saved forecast, with what was actually ordered in each of its weeks that has since ended. */
export async function getSnapshot(id, now = new Date()) {
  const db = requireDb();
  const row = await db.forecastSnapshot.findUnique({ where: { id } });
  if (!row || !String(row.category).startsWith('DEMAND:')) return null;
  const data = row.data || {};
  const { weeks, groups } = await weeklyHistory({ groupBy: data.groupBy, measure: data.measure, now });
  const index = new Map(weeks.map((w, i) => [w, i]));
  const names = await namesOf(db, [row.createdById]);
  const series = (data.series || []).map((s) => {
    const g = groups.get(s.key);
    const forecast = (s.forecast || []).map((p) => {
      const i = index.get(p.week);
      return { ...p, actual: i === undefined ? null : round(g ? g.values[i] : 0) };
    });
    const done = forecast.filter((p) => p.actual != null);
    return { ...s, forecast, realisedWape: wape(done.map((p) => p.actual), done.map((p) => p.p50)), weeksElapsed: done.length };
  });
  return { id: row.id, createdAt: row.createdAt.toISOString(), createdBy: names.get(row.createdById) || null, horizon: row.horizon, ...data, series };
}
