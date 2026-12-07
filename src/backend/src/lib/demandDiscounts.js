/**
 * Demand-shaping discounts on a real order (2026-12-07, rule 45 in qa/defect-register.md).
 *
 * A tip the person accepted on the order entry screen takes its percentage off the order's line prices, so the
 * order, its totals, its tax and every invoice made from it carry the lower price. Before this, accepting
 * "Save 4%" only moved the date and no price changed anywhere.
 *
 * The owner's rule: a later ship date and an off-peak slot are discounted; moving from rush to standard is
 * suggested with no discount, because rush is not charged extra today (the rate stays a setting).
 *
 *   tipHolds(tip, order)     the order still does what the tip asked (ship on or after its date, at or below its
 *                            priority, from its branch). A tip that no longer holds gives no discount.
 *   discountFor(tips, order, cap)   the tips that count: the best date tip that holds, plus the best priority
 *                            tip that holds, together no more than `cap` percent (setting maxCombinedPct).
 *   discountLines(lines, pct)       each line's price before the discount is kept in priceBeforeDiscount;
 *                            extendedPrice is that price less the discount, to the cent.
 *
 * Pure: no database.
 */
import { money } from './billingRules.js';

export const PRIORITY_RANK = { LOW: 0, STANDARD: 1, RUSH: 2, HOT: 3, EMERGENCY: 4 };
const DATE_TIPS = new Set(['ALT_DATE', 'OFF_PEAK']);
export const DISCOUNTED_TYPES = new Set(['ALT_DATE', 'OFF_PEAK', 'NON_RUSH']);
export const DEFAULT_CAP_PCT = 10;

const day = (v) => {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
};

/** Whether the order, as it is now, still does what the tip asked. Only these tips can be taken on an order. */
export function tipHolds(tip, order) {
  if (!tip) return false;
  if (DATE_TIPS.has(tip.type)) {
    const want = day(tip.value);
    const has = day(order.requestedDate);
    return Boolean(want && has && has >= want);
  }
  if (tip.type === 'NON_RUSH') {
    const want = PRIORITY_RANK[String(tip.value || '').toUpperCase()];
    const has = PRIORITY_RANK[String(order.priority || 'STANDARD').toUpperCase()];
    return want !== undefined && has !== undefined && has <= want;
  }
  if (tip.type === 'ALT_BRANCH') return Boolean(tip.value && order.branchKey && String(tip.value) === String(order.branchKey));
  return false;
}

/**
 * The tips that count on this order. `taken`: every tip the order still follows. `applied`: the ones that take
 * money off, the best date tip plus the best priority tip, together no more than `cap` percent. `dropped`: the
 * tips the order no longer follows.
 */
export function discountFor(tips, order, cap = DEFAULT_CAP_PCT) {
  const taken = (tips || []).filter((t) => tipHolds(t, order));
  const paying = taken.filter((t) => DISCOUNTED_TYPES.has(t.type) && Number(t.pct) > 0);
  const best = (list) => [...list].sort((a, b) => Number(b.pct) - Number(a.pct))[0];
  const date = best(paying.filter((t) => DATE_TIPS.has(t.type)));
  const speed = best(paying.filter((t) => t.type === 'NON_RUSH'));
  const applied = [date, speed].filter(Boolean);
  const limit = Number(cap) > 0 ? Number(cap) : DEFAULT_CAP_PCT;
  const pct = Math.min(limit, Math.round(applied.reduce((s, t) => s + Number(t.pct), 0) * 100) / 100);
  const takenIds = new Set(taken.map((t) => t.suggestionId));
  return { pct, applied, taken, dropped: (tips || []).filter((t) => !takenIds.has(t.suggestionId)) };
}

/**
 * Lines with the discount taken off. `priceBeforeDiscount` holds the line's price before any discount (or the
 * line's own price when it has none on file yet); an unpriced line stays unpriced.
 */
export function discountLines(lines, pct) {
  const p = Number(pct) > 0 ? Number(pct) : 0;
  return (lines || []).map((l) => {
    const before = l.priceBeforeDiscount != null ? Number(l.priceBeforeDiscount) : l.extendedPrice != null ? Number(l.extendedPrice) : null;
    if (before === null) return { ...l, priceBeforeDiscount: null, discountPct: null };
    if (!p) return { ...l, extendedPrice: money(before), priceBeforeDiscount: null, discountPct: null };
    return { ...l, extendedPrice: money(before * (1 - p / 100)), priceBeforeDiscount: money(before), discountPct: p };
  });
}

/** Order subtotal from its lines: null while any line has no price (the rule the entry screen already follows). */
export function subtotalOf(lines) {
  if (!lines.length || lines.some((l) => l.extendedPrice == null)) return lines.length ? null : 0;
  return money(lines.reduce((s, l) => s + Number(l.extendedPrice), 0));
}

/** How a discount reads on an invoice line, e.g. "Bar 1in (less 4% scheduling discount)". */
export function discountWording(description, pct) {
  if (!(Number(pct) > 0)) return description;
  return `${description || 'Material'} (less ${Number(pct)}% scheduling discount)`;
}
