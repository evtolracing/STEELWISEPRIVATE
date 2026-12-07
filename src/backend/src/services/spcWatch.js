/**
 * SPC watch (2026-12-07): the readings behind the charts, locked limits, and the violations that are
 * kept, alerted on and answered.
 *
 *   loadSeries()        readings since a date as chart series: one per characteristic per work center
 *   locksFor()          the locked limits for a set of charts
 *   chartOf()           the chart for one series, judged against its locked limits when it has them
 *   checkRecord()       after an inspection is saved: the rules its readings break on their machine's chart
 *   scanCharts()        every machine's chart, latest 25 inspections: catches readings that came in another way
 *
 * A violation is stored once (inspection, characteristic, chart, rule). A new one that is not from the data
 * pack raises an alert (lib/alerts.js: log line, Integrations page, ALERT_WEBHOOK_URL when set) and puts one
 * entry on the shop-floor exception feed for its machine, so the people who run the machine see it too.
 * Readings from the production quality data pack (ids pqdp-) are stored and shown, marked as such, but never
 * alerted on: made-up readings must not page anyone.
 *
 * Alerting never breaks the inspection that raised it: callers run checkRecord after the save and catch.
 */
import { randomUUID } from 'node:crypto';
import prisma from '../lib/db.js';
import { controlChart, DEFAULT_BASELINE, recentKeys, violationsAt } from '../lib/spc.js';

const DAY = 86_400_000;
export const WATCH_DAYS = 90;
/** Inspections from the production quality data pack (prisma/data-pack/production-quality.sql). */
export const isDemoRecord = (id) => typeof id === 'string' && id.startsWith('pqdp-');
export const chartKey = (characteristicId, workCenterId) => `${characteristicId}|${workCenterId || ''}`;
const num = (d) => (d === null || d === undefined ? null : Number(d));

/** Readings since a date as chart series: one per characteristic per work center, one subgroup per inspection. */
export async function loadSeries({ since, characteristicId, workCenterId, db = prisma }) {
  const rows = await db.inspectionMeasurement.findMany({
    where: { ...(characteristicId && { characteristicId }), record: { inspectedAt: { gte: since }, ...(workCenterId && { workCenterId }) } },
    select: { characteristicId: true, sampleNo: true, value: true, record: { select: { id: true, recordNumber: true, inspectedAt: true, workCenterId: true, jobId: true } } },
    orderBy: [{ sampleNo: 'asc' }],
  });
  const series = new Map();
  for (const m of rows) {
    const key = chartKey(m.characteristicId, m.record.workCenterId);
    if (!series.has(key)) series.set(key, { characteristicId: m.characteristicId, workCenterId: m.record.workCenterId, groups: new Map() });
    const groups = series.get(key).groups;
    if (!groups.has(m.record.id)) groups.set(m.record.id, { key: m.record.id, at: m.record.inspectedAt, label: m.record.recordNumber, jobId: m.record.jobId, demo: isDemoRecord(m.record.id), values: [] });
    groups.get(m.record.id).values.push(Number(m.value));
  }
  return [...series.values()].map((s) => ({ ...s, subgroups: [...s.groups.values()].sort((a, b) => a.at - b.at || a.label.localeCompare(b.label)) }));
}

/** The locked limits of the charts named, by chartKey. */
export async function locksFor(pairs, { db = prisma } = {}) {
  const ids = [...new Set(pairs.map((p) => p.characteristicId))];
  if (!ids.length) return new Map();
  const rows = await db.spcControlLimit.findMany({ where: { characteristicId: { in: ids } } });
  return new Map(rows.map((r) => [chartKey(r.characteristicId, r.workCenterKey), r]));
}

export const lockApi = (l) => (l ? {
  id: l.id, chartType: l.chartType, n: l.n,
  primary: { center: num(l.centerLine), lcl: num(l.lcl), ucl: num(l.ucl) },
  secondary: { center: num(l.rangeCenter), lcl: num(l.rangeLcl), ucl: num(l.rangeUcl) },
  baselineCount: l.baselineCount, baselineFrom: l.baselineFrom, baselineTo: l.baselineTo,
  reason: l.reason, lockedById: l.lockedById, lockedAt: l.lockedAt,
} : null);

/** The chart for one series: locked limits when the chart has them, otherwise limits from the baseline. */
export function chartOf(subgroups, characteristic, { baseline = DEFAULT_BASELINE, lock = null } = {}) {
  return controlChart(subgroups, { baseline, lsl: num(characteristic?.lsl), usl: num(characteristic?.usl), locked: lockApi(lock) });
}

const characteristicsOf = async (ids, db) => {
  const wanted = [...new Set(ids.filter(Boolean))];
  if (!wanted.length) return new Map();
  const rows = await db.inspectionCharacteristic.findMany({ where: { id: { in: wanted } }, select: { id: true, name: true, unit: true, lsl: true, usl: true } });
  return new Map(rows.map((r) => [r.id, r]));
};

/** The rows to store for a chart's violations on the points named. */
function rowsFor(series, chart, keys, detectedBy) {
  return violationsAt(chart, keys).map((v) => {
    const line = ['XBAR', 'I'].includes(v.chart) ? chart.primary : chart.secondary;
    return {
      characteristicId: series.characteristicId, workCenterId: series.workCenterId || null, workCenterKey: series.workCenterId || '',
      inspectionRecordId: v.key, chart: v.chart, rule: v.rule, value: v.value ?? 0,
      centerLine: line?.center ?? null, lcl: line?.lcl ?? null, ucl: line?.ucl ?? null, limitsLocked: Boolean(chart.locked),
      pointAt: v.at, detectedBy, demo: isDemoRecord(v.key),
    };
  });
}

/** Stores the rows that are not stored yet and returns the new ones. */
async function store(rows, db) {
  if (!rows.length) return [];
  const known = await db.spcViolation.findMany({
    where: { inspectionRecordId: { in: [...new Set(rows.map((r) => r.inspectionRecordId))] } },
    select: { inspectionRecordId: true, characteristicId: true, chart: true, rule: true },
  });
  const seen = new Set(known.map((k) => `${k.inspectionRecordId}|${k.characteristicId}|${k.chart}|${k.rule}`));
  const fresh = rows.filter((r) => !seen.has(`${r.inspectionRecordId}|${r.characteristicId}|${r.chart}|${r.rule}`));
  if (!fresh.length) return [];
  await db.spcViolation.createMany({ data: fresh, skipDuplicates: true });
  return fresh;
}

/**
 * Raises the alert for new violations: one per chart, never for data-pack readings.
 * Returns the charts alerted on. Never throws.
 */
export async function alertOn(fresh, { db = prisma, raise } = {}) {
  const real = fresh.filter((v) => !v.demo && v.workCenterId);
  if (!real.length) return [];
  const byChart = new Map();
  for (const v of real) {
    const key = chartKey(v.characteristicId, v.workCenterId);
    if (!byChart.has(key)) byChart.set(key, []);
    byChart.get(key).push(v);
  }
  const alerted = [];
  try {
    const [chars, centers] = await Promise.all([
      characteristicsOf(real.map((v) => v.characteristicId), db),
      db.workCenter.findMany({ where: { id: { in: [...new Set(real.map((v) => v.workCenterId))] } }, select: { id: true, code: true, name: true, locationId: true } }).then((r) => new Map(r.map((w) => [w.id, w]))),
    ]);
    const raiseAlert = raise || (await import('../lib/alerts.js')).raiseAlert;
    for (const [key, list] of byChart) {
      const c = chars.get(list[0].characteristicId); const w = centers.get(list[0].workCenterId);
      const rules = [...new Set(list.map((v) => v.rule))].sort();
      const message = `${c?.name || 'A measurement'} on ${w?.code || 'a machine'} is out of control (rule ${rules.join(', ')})`;
      await raiseAlert('SPC_OUT_OF_CONTROL', { characteristicId: list[0].characteristicId, workCenterId: list[0].workCenterId, rules, violations: list.length, inspections: [...new Set(list.map((v) => v.inspectionRecordId))].length }, { key, db });
      // One unacknowledged entry per chart on the shop-floor feed, not one per reading.
      const open = await db.exceptionEvent.findFirst({ where: { type: 'SPC_OUT_OF_CONTROL', workCenterId: list[0].workCenterId, acknowledged: false, message: { startsWith: `${c?.name || 'A measurement'} on ` } }, select: { id: true } });
      if (!open) {
        await db.exceptionEvent.create({ data: { id: `EXC-SPC-${randomUUID().slice(0, 8).toUpperCase()}`, type: 'SPC_OUT_OF_CONTROL', message, severity: rules.includes(1) ? 'CRITICAL' : 'WARNING', locationId: w?.locationId || null, workCenterId: list[0].workCenterId } });
      }
      alerted.push({ key, rules, violations: list.length });
    }
  } catch (error) {
    console.error(JSON.stringify({ level: 'error', msg: 'spc_alert_failed', reason: String(error?.message || error).slice(0, 200) }));
  }
  return alerted;
}

/**
 * After an inspection is saved: the rules its readings break on its machine's chart (locked limits when the
 * chart has them, otherwise the default baseline over the watch period). Stores them and alerts on new ones.
 */
export async function checkRecord(recordId, { db = prisma, now = new Date(), raise } = {}) {
  const record = await db.inspectionRecord.findUnique({ where: { id: recordId }, select: { id: true, workCenterId: true, measurements: { select: { characteristicId: true } } } });
  if (!record?.workCenterId) return { stored: [], alerted: [] };
  const charIds = [...new Set(record.measurements.map((m) => m.characteristicId))];
  const since = new Date(now.getTime() - WATCH_DAYS * DAY);
  const [chars, locks] = await Promise.all([characteristicsOf(charIds, db), locksFor(charIds.map((id) => ({ characteristicId: id })), { db })]);
  const rows = [];
  for (const id of charIds) {
    const [series] = await loadSeries({ since, characteristicId: id, workCenterId: record.workCenterId, db });
    if (!series) continue;
    const chart = chartOf(series.subgroups, chars.get(id), { lock: locks.get(chartKey(id, record.workCenterId)) });
    rows.push(...rowsFor(series, chart, [record.id], 'RECORD'));
  }
  const stored = await store(rows, db);
  return { stored, alerted: await alertOn(stored, { db, raise }) };
}

/** Every machine's chart over the watch period: stores what the latest 25 inspections break and alerts on new ones. */
export async function scanCharts({ db = prisma, now = new Date(), raise } = {}) {
  const series = (await loadSeries({ since: new Date(now.getTime() - WATCH_DAYS * DAY), db })).filter((s) => s.workCenterId);
  const [chars, locks] = await Promise.all([characteristicsOf(series.map((s) => s.characteristicId), db), locksFor(series, { db })]);
  const rows = [];
  for (const s of series) {
    const chart = chartOf(s.subgroups, chars.get(s.characteristicId), { lock: locks.get(chartKey(s.characteristicId, s.workCenterId)) });
    if (chart.type === 'NONE') continue;
    rows.push(...rowsFor(s, chart, recentKeys(chart), 'SCAN'));
  }
  const stored = await store(rows, db);
  const alerted = await alertOn(stored, { db, raise });
  return { charts: series.length, found: rows.length, stored: stored.length, demo: stored.filter((v) => v.demo).length, alerted: alerted.length };
}

/** Marks a chart's entry on the shop-floor exception feed as seen, once the alert is acknowledged or answered. */
export async function clearFeed(characteristicId, workCenterId, userId, { db = prisma } = {}) {
  if (!workCenterId) return 0;
  const c = await db.inspectionCharacteristic.findUnique({ where: { id: characteristicId }, select: { name: true } });
  if (!c) return 0;
  const done = await db.exceptionEvent.updateMany({ where: { type: 'SPC_OUT_OF_CONTROL', workCenterId, acknowledged: false, message: { startsWith: `${c.name} on ` } }, data: { acknowledged: true, acknowledgedAt: new Date(), acknowledgedBy: userId || 'system' } });
  return done.count;
}
