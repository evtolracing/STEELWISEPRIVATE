/**
 * Demand shaping: soft suggestions (later ship date, quieter branch, standard
 * speed, off-peak window, consolidating with an open order) that spread load
 * without refusing an order, plus the analytics on what people accepted.
 *
 *   POST /api/demand-shaping/suggestions   body: order context → { data: Suggestion[] }
 *   POST /api/demand-shaping/accept        { suggestionId, orderId? }
 *   POST /api/demand-shaping/dismiss       { suggestionId, reason? }
 *   GET  /api/demand-shaping/analytics?period=LAST_7|LAST_30|LAST_90|LAST_YEAR
 *   GET/PUT /api/demand-shaping/config     discount tables (saved) and branch load (worked out from the plan)
 *
 * Every suggestion shown is logged, so acceptance rates come from real use. A tip taken on a saved order takes
 * its percentage off that order's prices (lib/demandDiscounts.js, routes/intakeOrders.js); the report counts
 * those orders and what they saved.
 */
import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import prisma from '../lib/db.js';
import { getSetting, putSetting } from '../lib/settings.js';
import { acrossBranches } from '../lib/branchScope.js';
import { branchLoad, branchKeyFor, windowLoad } from '../lib/branchLoad.js';

const router = Router();
const DAY = 86400000;
const TYPES = ['ALT_DATE', 'ALT_BRANCH', 'NON_RUSH', 'OFF_PEAK', 'CONSOLIDATE'];
const LOAD_SHIFTING = new Set(['ALT_DATE', 'ALT_BRANCH', 'OFF_PEAK']);

const addDays = (d, n) => new Date(new Date(d).getTime() + n * DAY);
const isoDay = (d) => d.toISOString().slice(0, 10);
const label = (d) => d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
const money = (n) => `$${Math.round(n).toLocaleString('en-US')}`;

function estimateSubtotal(lines) {
  if (!Array.isArray(lines) || lines.length === 0) return 2500;
  return lines.reduce((sum, l) => {
    const total = Number(l.lineTotal ?? l.extended ?? (Number(l.unitPrice) * Number(l.quantity ?? l.qty ?? 1)));
    return sum + (Number.isFinite(total) && total > 0 ? total : 500);
  }, 0);
}

/** Open sales order for the same customer shipping within a week, if any. */
async function findConsolidation(customerId) {
  if (!customerId) return null;
  const org = await prisma.organization.findFirst({ where: { OR: [{ id: customerId }, { code: customerId }] }, select: { id: true } });
  if (!org) return null;
  const now = new Date();
  return prisma.order.findFirst({
    where: {
      orderType: 'SO', buyerId: org.id, status: { in: ['PENDING', 'CONFIRMED', 'PARTIAL'] },
      promisedDate: { gte: now, lte: addDays(now, 7) },
    },
    orderBy: { promisedDate: 'asc' },
    select: { id: true, orderNumber: true, promisedDate: true },
  });
}

export function buildSuggestions(ctx, cfg, consolidation, now = new Date()) {
  const out = [];
  const subtotal = estimateSubtotal(ctx.lines);
  const id = () => `ds-${randomUUID()}`;
  // Branch load comes from the plan (lib/branchLoad.js). A branch that is not on file, or has no load figure,
  // is never called busy and nothing is suggested from it.
  const branches = cfg.branches || {};
  const branchKey = branches[ctx.branchKey] ? ctx.branchKey : null;
  const current = branchKey && branches[branchKey].load !== null ? branches[branchKey] : null;
  const threshold = cfg.highLoadThreshold ?? 0.8;
  const isHighLoad = current ? current.load >= threshold : false;
  const shifts = cfg.dateShiftDiscounts || [];
  const requested = ctx.requestedDate && !Number.isNaN(Date.parse(ctx.requestedDate)) ? new Date(ctx.requestedDate) : null;

  // A later ship date is offered only when the branch is busy (2026-12-07). It used to be offered on every
  // order that had a date, which on the entry screen was every order, busy or not.
  if (isHighLoad && shifts.length) {
    const base = requested || addDays(now, 2);
    const picks = [[shifts[1] || shifts[0], 1], [shifts[2], 3]];
    picks.forEach(([s, priority], i) => {
      if (!s) return;
      const alt = addDays(base, s.daysLater);
      const savings = Math.round(subtotal * s.pct / 100);
      out.push({
        id: id(), type: 'ALT_DATE', priority,
        headline: i === 0 ? `Save ${s.pct}% — ship ${label(alt)} instead` : `Save ${s.pct}% — ship ${label(alt)}`,
        description: i === 0
          ? `${current.name} is ${Math.round(current.load * 100)}% booked this week. Moving the ship date ${s.label} takes ${s.pct}% (about ${money(savings)}) off this order.`
          : `${s.label} later takes ${s.pct}% (about ${money(savings)}) off this order. Good when timing is flexible.`,
        savingsAmount: savings, savingsPct: s.pct, altDate: isoDay(alt), altDateLabel: label(alt),
        actionLabel: 'Use This Date', actionPayload: { field: 'requestedDate', value: isoDay(alt) },
      });
    });
  }

  if (isHighLoad) {
    const best = Object.entries(branches).filter(([k, b]) => k !== branchKey && b.load !== null).sort((a, b) => a[1].load - b[1].load)[0];
    if (best && best[1].load < current.load - 0.1) {
      const [key, b] = best;
      const daysSaved = Math.max(0, current.queueDays - b.queueDays);
      out.push({
        id: id(), type: 'ALT_BRANCH', priority: 2,
        headline: `Ship from ${b.name} — ${daysSaved.toFixed(1)} days faster`,
        description: `${b.name} is at ${Math.round(b.load * 100)}% capacity (${Math.round((current.load - b.load) * 100)}% less than ${current.name}). Queue time: ~${b.queueDays} days.`,
        savingsAmount: 0, savingsPct: 0, altBranchKey: key, altBranchId: b.id, altBranchName: b.name, altBranchLoad: b.load, daysSaved,
        actionLabel: `Switch to ${b.name}`, actionPayload: { field: 'location', value: key },
      });
    }
  }

  // Moving from rush is suggested; it takes money off only when the owner sets a rate (2026-12-07: none,
  // because rush is not charged extra today).
  const rush = (cfg.nonRushSavings || {})[String(ctx.priority || '').toUpperCase()];
  if (rush) {
    const pctOff = Number(rush.discountPct) > 0 ? Number(rush.discountPct) : 0;
    const savings = Math.round(subtotal * pctOff / 100);
    out.push({
      id: id(), type: 'NON_RUSH', priority: 1,
      headline: pctOff ? `Save ${pctOff}% — switch to ${rush.downTo}` : `Switch to ${rush.downTo} if the date allows`,
      description: pctOff
        ? `${rush.label}: ${pctOff}% (about ${money(savings)}) off this order with ${rush.downTo.toLowerCase()} processing.`
        : `${rush.label}: ${rush.downTo.toLowerCase()} processing frees up rush capacity. There is no price change.`,
      savingsAmount: savings, savingsPct: pctOff, originalPriority: ctx.priority, suggestedPriority: rush.downTo,
      actionLabel: `Change to ${rush.downTo}`, actionPayload: { field: 'priority', value: rush.downTo },
    });
  }

  // An off-peak window is offered only when the plan shows it is quiet at this branch (2026-12-07). It used to
  // say the branch "has open capacity" with nothing checked.
  if (isHighLoad) {
    const windows = cfg.offPeakWindows || [];
    const loads = current.windows || [];
    const pick = windows.map((w, i) => ({ w, figure: loads[i] })).find(({ figure }) =>
      figure && figure.load !== null && figure.load < threshold && (!requested || figure.start >= isoDay(requested)));
    if (pick) {
      const { w, figure } = pick;
      const savings = Math.round(subtotal * w.pctOff / 100);
      const first = new Date(`${figure.start}T00:00:00Z`);
      const last = new Date(`${figure.end}T00:00:00Z`);
      const when = figure.start === figure.end ? label(first) : `${label(first)} – ${label(last)}`;
      out.push({
        id: id(), type: 'OFF_PEAK', priority: 4,
        headline: `${w.pctOff}% off — ship ${when}`,
        description: `${current.name} is ${Math.round(figure.load * 100)}% booked ${when}, against ${Math.round(current.load * 100)}% this week. Shipping then takes about ${money(savings)} off this order.`,
        savingsAmount: savings, savingsPct: w.pctOff, windowLabel: when, altDate: figure.start,
        actionLabel: 'Use This Date', actionPayload: { field: 'requestedDate', value: figure.start },
      });
    }
  }

  // Consolidation is information: the open order is shown so the person can arrange one delivery. Nothing is
  // merged and nothing comes off the price (2026-12-07; the button used to log a click and do nothing).
  if (consolidation) {
    out.push({
      id: id(), type: 'CONSOLIDATE', priority: 5,
      headline: `Open order ${consolidation.orderNumber} ships ${label(new Date(consolidation.promisedDate))}`,
      description: `This customer already has ${consolidation.orderNumber} going out ${label(new Date(consolidation.promisedDate))}. Shipping this order with it saves a delivery run.`,
      savingsAmount: 0, savingsPct: 0, relatedOrderId: consolidation.id, relatedOrderNumber: consolidation.orderNumber,
      actionLabel: `Open ${consolidation.orderNumber}`, actionPayload: { field: 'openOrder', value: consolidation.id },
    });
  }

  // Online checkout can act only on a branch change (it has no ship date or priority to change), so only that
  // tip is shown there (2026-12-07; date tips there used to change nothing).
  const usable = ctx.source === 'ECOMMERCE' ? out.filter((s) => s.type === 'ALT_BRANCH') : out;
  return usable.sort((a, b) => a.priority - b.priority);
}

router.post('/suggestions', async (req, res, next) => {
  try {
    const ctx = req.body || {};
    const tables = await getSetting('demandShaping.config');
    const real = await realBranchLoads(new Date(), tables.offPeakWindows || []);
    ctx.branchKey = branchKeyFor(real.list, ctx.branchKey);
    const cfg = { ...tables, branches: real.branches };
    const consolidation = ctx.source === 'CSR' ? await findConsolidation(ctx.customerId) : null;
    const data = buildSuggestions(ctx, cfg, consolidation);
    if (data.length) {
      await prisma.demandSuggestionEvent.createMany({
        data: data.map((s) => ({
          suggestionId: s.id, action: 'SHOWN', type: s.type, savingsAmount: s.savingsAmount || 0,
          source: ctx.source || null, branchKey: ctx.branchKey || null,
          savingsPct: s.savingsPct || 0, actionField: s.actionPayload?.field || null,
          actionValue: s.actionPayload?.value == null ? null : String(s.actionPayload.value),
        })),
      });
    }
    res.json({ data });
  } catch (e) { next(e); }
});

/** Every branch the store sells from, by code, with its load from the plan. */
export async function realBranchLoads(now = new Date(), windows = []) {
  const branches = await prisma.location.findMany({
    where: { isActive: true, isBranch: true, sellsFrom: true },
    select: { id: true, code: true, name: true, _count: { select: { workCenters: { where: { isActive: true } } } } },
    orderBy: { name: 'asc' },
  });
  // The plan of every branch is read for this one figure per branch; no step leaves the server.
  const steps = await acrossBranches(() => prisma.dispatchOperation.findMany({
    where: { status: { not: 'COMPLETE' }, dispatchJob: { locationId: { in: branches.map((b) => b.id) }, job: { status: { notIn: ['SHIPPED', 'COMPLETED', 'CANCELLED'] } } } },
    select: { status: true, scheduledStart: true, scheduledEnd: true, dispatchJob: { select: { locationId: true } } },
  }));
  const out = {};
  for (const b of branches) {
    const mine = steps.filter((s) => s.dispatchJob.locationId === b.id);
    const machines = b._count.workCenters;
    out[b.code] = {
      id: b.id, name: b.name, ...branchLoad({ machines, steps: mine, now }),
      windows: windows.map((w) => windowLoad({ machines, steps: mine, now, daysOut: w.daysOut, days: w.days ?? 2 })),
    };
  }
  return { branches: out, list: branches };
}

/** How long a tip shown on a screen can still be taken on an order. */
export const TIP_LIFETIME_MS = DAY;

/**
 * The tips an order asks for, as the server showed them (2026-12-07). `ids` are suggestion ids from the screen;
 * `kept` are tips already on this order (they are not checked for age again). A tip is refused when it was never
 * shown, was shown more than a day ago, or is already on another order. Returns { tips, refused }.
 */
export async function claimTips(db, ids, { orderId = null, kept = [], now = new Date() } = {}) {
  const wanted = [...new Set((Array.isArray(ids) ? ids : []).map(String).filter(Boolean))].slice(0, 20);
  const keptById = new Map((kept || []).map((t) => [t.suggestionId, t]));
  const fresh = wanted.filter((id) => !keptById.has(id));
  const shown = fresh.length ? await db.demandSuggestionEvent.findMany({ where: { suggestionId: { in: fresh }, action: 'SHOWN' } }) : [];
  const taken = fresh.length ? await db.demandSuggestionEvent.findMany({
    where: { suggestionId: { in: fresh }, action: 'ACCEPTED', orderId: { not: null } }, select: { suggestionId: true, orderId: true },
  }) : [];
  const tips = [];
  const refused = [];
  for (const id of wanted) {
    if (keptById.has(id)) { tips.push(keptById.get(id)); continue; }
    const ev = shown.find((e) => e.suggestionId === id);
    if (!ev) { refused.push({ suggestionId: id, reason: 'not shown' }); continue; }
    if (now.getTime() - new Date(ev.createdAt).getTime() > TIP_LIFETIME_MS) { refused.push({ suggestionId: id, reason: 'expired' }); continue; }
    if (taken.some((t) => t.suggestionId === id && t.orderId !== orderId)) { refused.push({ suggestionId: id, reason: 'on another order' }); continue; }
    tips.push({ suggestionId: id, type: ev.type, pct: Number(ev.savingsPct || 0), field: ev.actionField, value: ev.actionValue });
  }
  return { tips, refused };
}

/**
 * Records which tips an order took and what each one actually saved, and lets go of tips the order no longer
 * follows. The report counts these, not clicks (2026-12-07).
 */
export async function linkTips(db, { orderId, taken, applied, saved, user = null }) {
  const paying = applied.reduce((s, t) => s + Number(t.pct), 0);
  const ids = taken.map((t) => t.suggestionId);
  await db.demandSuggestionEvent.updateMany({
    where: { orderId, action: 'ACCEPTED', ...(ids.length && { suggestionId: { notIn: ids } }) },
    data: { orderId: null },
  });
  for (const t of taken) {
    const share = applied.some((a) => a.suggestionId === t.suggestionId) && paying > 0 ? Math.round((saved * Number(t.pct) / paying) * 100) / 100 : 0;
    const shown = await db.demandSuggestionEvent.findFirst({ where: { suggestionId: t.suggestionId, action: 'SHOWN' } });
    const done = await db.demandSuggestionEvent.updateMany({
      where: { suggestionId: t.suggestionId, action: 'ACCEPTED', OR: [{ orderId: null }, { orderId }] },
      data: { orderId, savingsAmount: share },
    });
    if (!done.count) {
      await db.demandSuggestionEvent.create({
        data: {
          suggestionId: t.suggestionId, action: 'ACCEPTED', type: t.type, savingsAmount: share, orderId,
          source: shown?.source || null, branchKey: shown?.branchKey || null, savingsPct: t.pct,
          actionField: t.field || null, actionValue: t.value == null ? null : String(t.value), reason: user ? `taken on the order by ${user}` : null,
        },
      });
    }
  }
}

async function record(req, res, next, action) {
  try {
    const { suggestionId, orderId, reason } = req.body || {};
    if (!suggestionId) return res.status(400).json({ error: 'suggestionId is required' });
    const shown = await prisma.demandSuggestionEvent.findFirst({ where: { suggestionId, action: 'SHOWN' } });
    if (!shown) return res.status(404).json({ error: 'Unknown suggestion' });
    const done = await prisma.demandSuggestionEvent.findFirst({ where: { suggestionId, action: { in: ['ACCEPTED', 'DISMISSED'] } } });
    if (done) return res.status(409).json({ error: `Suggestion already ${done.action.toLowerCase()}` });
    await prisma.demandSuggestionEvent.create({
      data: {
        suggestionId, action, type: shown.type, savingsAmount: shown.savingsAmount, source: shown.source,
        branchKey: shown.branchKey, orderId: orderId || null, reason: reason || null,
      },
    });
    res.json({ success: true, suggestionId, orderId: orderId || null });
  } catch (e) { next(e); }
}

router.post('/accept', (req, res, next) => record(req, res, next, 'ACCEPTED'));
router.post('/dismiss', (req, res, next) => record(req, res, next, 'DISMISSED'));

const PERIOD_DAYS = { LAST_7: 7, LAST_30: 30, LAST_90: 90, LAST_YEAR: 365 };
const pct = (a, b) => (b ? Math.round((a / b) * 1000) / 10 : 0);

router.get('/analytics', async (req, res, next) => {
  try {
    const period = PERIOD_DAYS[req.query.period] ? req.query.period : 'LAST_30';
    const now = Date.now();
    const since = new Date(now - PERIOD_DAYS[period] * DAY);
    const trendSince = new Date(now - 12 * 7 * DAY);
    const events = await prisma.demandSuggestionEvent.findMany({
      where: { createdAt: { gte: since < trendSince ? since : trendSince } },
      select: { action: true, type: true, savingsAmount: true, createdAt: true, orderId: true },
    });
    // "Taken" means on a saved order, with the money that order actually saved; a click that never reached an
    // order is counted apart (2026-12-07: clicks used to be reported as accepted savings).
    const onOrder = events.filter((e) => e.action === 'ACCEPTED' && e.orderId);
    const orderIds = [...new Set(onOrder.map((e) => e.orderId))];
    const live = orderIds.length ? new Set((await prisma.order.findMany({
      where: { id: { in: orderIds }, status: { not: 'CANCELLED' } }, select: { id: true },
    })).map((o) => o.id)) : new Set();
    const isTaken = (e) => e.action === 'ACCEPTED' && e.orderId && live.has(e.orderId);
    const inPeriod = events.filter((e) => e.createdAt >= since);
    const shown = inPeriod.filter((e) => e.action === 'SHOWN');
    const accepted = inPeriod.filter(isTaken);
    const clickedOnly = inPeriod.filter((e) => e.action === 'ACCEPTED' && !isTaken(e));
    const sum = (list) => Math.round(list.reduce((s, e) => s + Number(e.savingsAmount), 0));

    const byType = TYPES.map((type) => {
      const s = shown.filter((e) => e.type === type);
      const a = accepted.filter((e) => e.type === type);
      return { type, shown: s.length, accepted: a.length, pct: pct(a.length, s.length), savings: sum(a) };
    }).sort((x, y) => y.shown - x.shown);

    const weeklyTrend = [];
    for (let w = 11; w >= 0; w--) {
      const start = new Date(now - (w + 1) * 7 * DAY);
      const end = new Date(now - w * 7 * DAY);
      const week = events.filter((e) => e.createdAt >= start && e.createdAt < end);
      const acc = week.filter(isTaken);
      weeklyTrend.push({
        week: `${start.getUTCMonth() + 1}/${start.getUTCDate()}`,
        shown: week.filter((e) => e.action === 'SHOWN').length,
        accepted: acc.length,
        savings: sum(acc),
      });
    }

    res.json({
      data: {
        period,
        totalSuggestions: shown.length,
        accepted: accepted.length,
        acceptedNotOnOrder: clickedOnly.length,
        acceptancePct: pct(accepted.length, shown.length),
        // What the tips shown would have taken off, and what the orders that took them actually saved.
        totalSavingsOffered: sum(shown),
        totalSavingsAccepted: sum(accepted),
        // Share of tips shown that an order took and that moved work off a busy week (later date, other branch, off-peak).
        peakReductionPct: pct(accepted.filter((e) => LOAD_SHIFTING.has(e.type)).length, shown.length),
        byType,
        weeklyTrend,
      },
    });
  } catch (e) { next(e); }
});

// The discount tables are settings. Branch load is not: it is worked out from the plan each time, and a
// `branches` list sent here is ignored.
const tables = (cfg) => { const { branches: _old, ...rest } = cfg || {}; return rest; };

router.get('/config', async (req, res, next) => {
  try {
    const cfg = tables(await getSetting('demandShaping.config'));
    res.json({ data: { ...cfg, branches: (await realBranchLoads(new Date(), cfg.offPeakWindows || [])).branches } });
  } catch (e) { next(e); }
});

router.put('/config', async (req, res, next) => {
  try {
    const merged = tables({ ...(await getSetting('demandShaping.config')), ...(req.body || {}) });
    const threshold = merged.highLoadThreshold;
    if (!(threshold > 0 && threshold <= 1.5)) return res.status(400).json({ error: 'The busy threshold must be a share between 0 and 1.5' });
    if (merged.maxCombinedPct !== undefined && !(Number(merged.maxCombinedPct) > 0 && Number(merged.maxCombinedPct) <= 50)) return res.status(400).json({ error: 'The most all tips may take off together must be between 0 and 50 percent' });
    const saved = await putSetting('demandShaping.config', merged);
    res.json({ data: { ...saved, branches: (await realBranchLoads(new Date(), saved.offPeakWindows || [])).branches }, success: true });
  } catch (e) { next(e); }
});

export default router;
