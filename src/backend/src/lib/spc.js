/**
 * Statistical process control, worked out from inspection measurements.
 *
 *   X-bar and R charts      subgroups of 2 to 10 readings (one inspection = one subgroup)
 *   I and MR charts         single readings
 *   Western Electric rules  1: a point beyond 3 sigma; 2: two of three beyond 2 sigma on one side;
 *                           3: four of five beyond 1 sigma on one side; 4: eight in a row on one side
 *   Capability              Cp and Cpk from the spread inside subgroups (short term),
 *                           Pp and Ppk from the spread of every reading (long term)
 *
 * Control limits come from history: the first `baseline` subgroups of the period (25 by default,
 * the usual minimum for a trial chart). Later points are judged against those limits, so a shift or
 * a drift after the baseline shows as a violation instead of widening the limits that should catch it.
 * Limits can also be locked (SpcControlLimit, 2026-12-07): once a quality manager judges a process
 * stable, its limits are stored and every later chart is judged against them, whatever period is shown.
 * Every violation of the period is returned and marked on the chart. `inControl` is about the present:
 * true when none of the latest 25 inspections breaks a rule, so a shift that was found and corrected
 * weeks ago stays in the chart's history without keeping the process on today's trouble list.
 *
 * Pure functions: no database, no clock.
 */

// Shewhart control chart constants by subgroup size.
export const CONSTANTS = {
  2: { A2: 1.880, D3: 0, D4: 3.267, d2: 1.128 },
  3: { A2: 1.023, D3: 0, D4: 2.574, d2: 1.693 },
  4: { A2: 0.729, D3: 0, D4: 2.282, d2: 2.059 },
  5: { A2: 0.577, D3: 0, D4: 2.114, d2: 2.326 },
  6: { A2: 0.483, D3: 0, D4: 2.004, d2: 2.534 },
  7: { A2: 0.419, D3: 0.076, D4: 1.924, d2: 2.704 },
  8: { A2: 0.373, D3: 0.136, D4: 1.864, d2: 2.847 },
  9: { A2: 0.337, D3: 0.184, D4: 1.816, d2: 2.970 },
  10: { A2: 0.308, D3: 0.223, D4: 1.777, d2: 3.078 },
};
export const DEFAULT_BASELINE = 25;
export const MIN_POINTS = 5; // fewer subgroups than this and limits mean nothing
export const RECENT_POINTS = 25; // "in control" speaks of now: no rule broken in this many latest inspections

export const RULES = {
  1: 'A point beyond the control limit (3 sigma)',
  2: 'Two of three points beyond 2 sigma on the same side',
  3: 'Four of five points beyond 1 sigma on the same side',
  4: 'Eight points in a row on the same side of the center line',
};

const mean = (xs) => xs.reduce((s, x) => s + x, 0) / xs.length;
const finite = (x) => typeof x === 'number' && Number.isFinite(x);
const round = (x, places = 6) => (finite(x) ? Number(x.toFixed(places)) : null);

/** Sample standard deviation (n - 1). 0 for fewer than two values. */
export function stdev(xs) {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  return Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / (xs.length - 1));
}

/**
 * Western Electric rules for a run of points against a center line and one sigma.
 * Returns one array of rule numbers per point (empty when the point breaks none). A rule is marked
 * on the point that completes its pattern. With sigma 0 (no spread at all) only rule 4 can be judged.
 */
export function westernElectric(values, center, sigma) {
  const out = values.map(() => []);
  if (!finite(center)) return out;
  const side = (v) => (v > center ? 1 : v < center ? -1 : 0);
  const zone = (v) => (sigma > 0 ? Math.abs(v - center) / sigma : 0);
  values.forEach((v, i) => {
    if (sigma > 0 && zone(v) > 3) out[i].push(1);
    if (sigma > 0 && i >= 2) {
      for (const s of [1, -1]) {
        const far = [values[i - 2], values[i - 1], v].filter((x) => side(x) === s && zone(x) > 2).length;
        if (far >= 2 && side(v) === s && zone(v) > 2) { out[i].push(2); break; }
      }
    }
    if (sigma > 0 && i >= 4) {
      for (const s of [1, -1]) {
        const far = values.slice(i - 4, i + 1).filter((x) => side(x) === s && zone(x) > 1).length;
        if (far >= 4 && side(v) === s && zone(v) > 1) { out[i].push(3); break; }
      }
    }
    if (i >= 7) {
      const s = side(v);
      if (s !== 0 && values.slice(i - 7, i + 1).every((x) => side(x) === s)) out[i].push(4);
    }
  });
  return out;
}

/** The subgroup size most subgroups have (the larger one on a tie). */
export function usualSize(subgroups) {
  const counts = new Map();
  for (const g of subgroups) counts.set(g.values.length, (counts.get(g.values.length) || 0) + 1);
  let best = 0; let most = 0;
  for (const [size, n] of counts) if (n > most || (n === most && size > best)) { best = size; most = n; }
  return best;
}

/**
 * Cp, Cpk, Pp and Ppk. Either limit may be missing (a one-sided tolerance such as burr height):
 * then Cp and Pp have no meaning and Cpk and Ppk are the one side there is.
 */
export function capability({ values, lsl, usl, sigmaWithin }) {
  const hasL = finite(lsl); const hasU = finite(usl);
  const empty = { n: values.length, mean: null, sigmaWithin: null, sigmaOverall: null, cp: null, cpk: null, pp: null, ppk: null, outOfSpec: 0, outOfSpecPct: null };
  if (!values.length) return empty;
  const m = mean(values);
  const overall = stdev(values);
  const index = (sigma) => {
    if (!(sigma > 0) || (!hasL && !hasU)) return { both: null, k: null };
    const upper = hasU ? (usl - m) / (3 * sigma) : null;
    const lower = hasL ? (m - lsl) / (3 * sigma) : null;
    return {
      both: hasL && hasU ? (usl - lsl) / (6 * sigma) : null,
      k: upper === null ? lower : lower === null ? upper : Math.min(upper, lower),
    };
  };
  const within = index(sigmaWithin); const long = index(overall);
  const bad = values.filter((v) => (hasL && v < lsl) || (hasU && v > usl)).length;
  return {
    n: values.length, mean: round(m), sigmaWithin: round(sigmaWithin), sigmaOverall: round(overall),
    cp: round(within.both, 3), cpk: round(within.k, 3), pp: round(long.both, 3), ppk: round(long.k, 3),
    outOfSpec: bad, outOfSpecPct: round((bad / values.length) * 100, 2),
  };
}

/** How good a capability index is, in the words a quality manager uses. */
export function capabilityGrade(cpk) {
  if (!finite(cpk)) return 'NOT_RATED';
  if (cpk >= 1.33) return 'CAPABLE';
  if (cpk >= 1.0) return 'MARGINAL';
  return 'NOT_CAPABLE';
}

const limits = (center, lcl, ucl) => ({ center: round(center), lcl: round(lcl), ucl: round(ucl), sigma: round((ucl - center) / 3) });

function judged(values, line) {
  const flags = westernElectric(values, line.center, line.sigma);
  return values.map((v, i) => ({ value: round(v), rules: flags[i] }));
}

/**
 * The chart for one characteristic on one machine.
 *   subgroups  [{ key, at, label, values: [numbers] }] in time order (one per inspection)
 *   options    { baseline, lsl, usl }
 * Returns { type: 'XBAR_R' | 'I_MR' | 'NONE', n, points, primary, secondary, violations, capability, ... }.
 */
export function controlChart(subgroups, { baseline = DEFAULT_BASELINE, lsl = null, usl = null, locked = null } = {}) {
  const clean = subgroups
    .map((g) => ({ ...g, values: (g.values || []).map(Number).filter(finite) }))
    .filter((g) => g.values.length);
  const fixed = usableLock(locked);
  const n = fixed ? fixed.n : Math.min(usualSize(clean), 10);
  const used = clean.filter((g) => g.values.length === n);
  const skipped = clean.length - used.length;
  const all = used.flatMap((g) => g.values);
  const base = { n, subgroupCount: used.length, skipped, baselineCount: 0, rules: RULES, locked: Boolean(fixed) };
  const needed = fixed ? 1 : MIN_POINTS;
  if (used.length < needed) {
    const reason = fixed
      ? `The limits are locked for inspections of ${n} reading${n === 1 ? '' : 's'}, and there is none in this period.`
      : `At least ${MIN_POINTS} inspections are needed before control limits mean anything (there ${used.length === 1 ? 'is' : 'are'} ${used.length}).`;
    return { ...base, type: 'NONE', reason, points: [], violations: [], inControl: null, capability: capability({ values: all, lsl, usl, sigmaWithin: null }) };
  }
  const baseN = fixed ? 0 : Math.max(Math.min(Number(baseline) > 0 ? Math.floor(Number(baseline)) : used.length, used.length), Math.min(MIN_POINTS, used.length));
  const head = used.slice(0, baseN);
  let type; let primaryValues; let secondaryValues; let primary; let secondary; let sigmaWithin;

  if (fixed) {
    type = fixed.type;
    primaryValues = type === 'I_MR' ? used.map((g) => g.values[0]) : used.map((g) => mean(g.values));
    secondaryValues = type === 'I_MR'
      ? primaryValues.map((v, i) => (i === 0 ? null : Math.abs(v - primaryValues[i - 1])))
      : used.map((g) => Math.max(...g.values) - Math.min(...g.values));
    primary = limits(fixed.primary.center, fixed.primary.lcl, fixed.primary.ucl);
    secondary = limits(fixed.secondary.center, fixed.secondary.lcl, fixed.secondary.ucl);
    const ranges = type === 'I_MR' ? secondaryValues.slice(1) : secondaryValues;
    sigmaWithin = ranges.length ? mean(ranges) / (type === 'I_MR' ? 1.128 : CONSTANTS[n].d2) : 0;
  } else if (n === 1) {
    type = 'I_MR';
    primaryValues = used.map((g) => g.values[0]);
    secondaryValues = primaryValues.map((v, i) => (i === 0 ? null : Math.abs(v - primaryValues[i - 1])));
    const headValues = primaryValues.slice(0, baseN);
    const headRanges = headValues.slice(1).map((v, i) => Math.abs(v - headValues[i]));
    const center = mean(headValues);
    const mrBar = headRanges.length ? mean(headRanges) : 0;
    primary = limits(center, center - 2.66 * mrBar, center + 2.66 * mrBar);
    secondary = limits(mrBar, 0, 3.267 * mrBar);
    const allRanges = secondaryValues.slice(1);
    sigmaWithin = allRanges.length ? mean(allRanges) / 1.128 : 0;
  } else {
    type = 'XBAR_R';
    const k = CONSTANTS[n];
    primaryValues = used.map((g) => mean(g.values));
    secondaryValues = used.map((g) => Math.max(...g.values) - Math.min(...g.values));
    const xBarBar = mean(primaryValues.slice(0, baseN));
    const rBar = mean(secondaryValues.slice(0, baseN));
    primary = limits(xBarBar, xBarBar - k.A2 * rBar, xBarBar + k.A2 * rBar);
    secondary = limits(rBar, k.D3 * rBar, k.D4 * rBar);
    sigmaWithin = mean(secondaryValues) / k.d2;
  }

  const p = judged(primaryValues, primary);
  // The range chart is judged from its first real point (a moving range has none for the first reading).
  const offset = type === 'I_MR' ? 1 : 0;
  const sFlags = westernElectric(secondaryValues.slice(offset), secondary.center, secondary.sigma);
  const inLockedBaseline = (g) => Boolean(fixed?.baselineFrom && fixed?.baselineTo && g.at >= new Date(fixed.baselineFrom) && g.at <= new Date(fixed.baselineTo));
  const points = used.map((g, i) => ({
    key: g.key, at: g.at, label: g.label || null, inBaseline: fixed ? inLockedBaseline(g) : i < baseN,
    value: p[i].value, rules: p[i].rules,
    range: round(secondaryValues[i]), rangeRules: i >= offset ? sFlags[i - offset].filter((r) => r === 1) : [],
    readings: g.values.map((v) => round(v)),
  }));
  const violations = points.flatMap((pt, i) => [
    ...pt.rules.map((rule) => ({ index: i, key: pt.key, at: pt.at, chart: type === 'I_MR' ? 'I' : 'XBAR', rule, text: RULES[rule], value: pt.value })),
    ...pt.rangeRules.map((rule) => ({ index: i, key: pt.key, at: pt.at, chart: type === 'I_MR' ? 'MR' : 'R', rule, text: 'Spread beyond its control limit', value: pt.range })),
  ]);
  const cap = capability({ values: all, lsl, usl, sigmaWithin });
  const recent = violations.filter((v) => v.index >= points.length - RECENT_POINTS);
  return {
    ...base, type, baselineCount: fixed ? fixed.baselineCount : head.length,
    baselineFrom: fixed ? fixed.baselineFrom : head[0]?.at || null, baselineTo: fixed ? fixed.baselineTo : head[head.length - 1]?.at || null,
    primary, secondary, points, violations,
    inControl: recent.length === 0, recentViolations: recent.length,
    lastViolationAt: violations.length ? violations[violations.length - 1].at : null,
    capability: { ...cap, grade: capabilityGrade(cap.cpk) },
  };
}

/**
 * Locked limits as controlChart uses them, or null when they cannot be used: a lock names its chart
 * type, its subgroup size and both lines' center and limits. A malformed row is ignored rather than
 * trusted, so the chart falls back to limits from the period instead of judging against nonsense.
 */
export function usableLock(locked) {
  if (!locked) return null;
  const n = Number(locked.n);
  const type = locked.type || locked.chartType;
  if (!Number.isInteger(n) || n < 1 || n > 10) return null;
  if (!((type === 'I_MR' && n === 1) || (type === 'XBAR_R' && n >= 2))) return null;
  const line = (l) => (l && [l.center, l.lcl, l.ucl].map(Number).every(finite) && Number(l.ucl) >= Number(l.center) && Number(l.center) >= Number(l.lcl)
    ? { center: Number(l.center), lcl: Number(l.lcl), ucl: Number(l.ucl) } : null);
  const primary = line(locked.primary || { center: locked.centerLine, lcl: locked.lcl, ucl: locked.ucl });
  const secondary = line(locked.secondary || { center: locked.rangeCenter, lcl: locked.rangeLcl, ucl: locked.rangeUcl });
  if (!primary || !secondary) return null;
  return { type, n, primary, secondary, baselineFrom: locked.baselineFrom || null, baselineTo: locked.baselineTo || null, baselineCount: Number(locked.baselineCount) || 0 };
}

/**
 * What would be locked from a chart worked out from its baseline: the limits, the subgroup size and
 * the baseline's span. `flagged` counts the baseline's own points that break a rule: a baseline with
 * flags is not a stable process, so locking it needs the person to say they mean it.
 */
export function lockFrom(chart) {
  if (!chart || chart.type === 'NONE') return { error: chart?.reason || 'There is no chart to lock' };
  const flagged = chart.violations.filter((v) => chart.points[v.index]?.inBaseline);
  return {
    value: {
      chartType: chart.type, n: chart.n,
      centerLine: chart.primary.center, lcl: chart.primary.lcl, ucl: chart.primary.ucl,
      rangeCenter: chart.secondary.center, rangeLcl: chart.secondary.lcl, rangeUcl: chart.secondary.ucl,
      baselineCount: chart.baselineCount, baselineFrom: chart.baselineFrom, baselineTo: chart.baselineTo,
    },
    flagged: flagged.length,
  };
}

/** The violations a chart shows on the points named (the inspections just recorded, or the latest few). */
export function violationsAt(chart, keys) {
  const wanted = new Set(keys);
  return (chart?.violations || []).filter((v) => wanted.has(v.key));
}

/** The keys of the latest `count` points of a chart: the inspections that decide whether it is in control now. */
export const recentKeys = (chart, count = RECENT_POINTS) => (chart?.points || []).slice(-count).map((p) => p.key);
