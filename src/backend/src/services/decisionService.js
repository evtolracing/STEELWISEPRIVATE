/**
 * Decision Service
 * Manages executive decision logging, tracking, and outcome analysis
 */

import { Prisma } from '@prisma/client';
import prisma from '../lib/db.js';
import { ci } from '../lib/dbText.js';

function requireDb() {
  if (!prisma) throw new Error('Database is not configured');
  return prisma;
}

// Shape returned by the API: `id` is the human decision number (DEC-2026-0047)
// and `timestamp` is when the decision was made.
function toApi(row) {
  if (!row) return null;
  return {
    id: row.decisionNumber,
    timestamp: row.decidedAt.toISOString(),
    type: row.type,
    title: row.title,
    description: row.description,
    decisionMaker: row.decisionMaker,
    role: row.role,
    status: row.status,
    scenarioId: row.scenarioId,
    predictedOutcome: row.predictedOutcome,
    actualOutcome: row.actualOutcome,
    variance: row.variance,
    conditions: Array.isArray(row.conditions) ? row.conditions : [],
    outcomeRecordedAt: row.outcomeRecordedAt ? row.outcomeRecordedAt.toISOString() : null,
    metadata: { createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString() },
  };
}

async function nextDecisionNumber(db) {
  const year = new Date().getFullYear();
  const prefix = `DEC-${year}-`;
  const last = await db.executiveDecision.findFirst({
    where: { decisionNumber: { startsWith: prefix } },
    orderBy: { decisionNumber: 'desc' },
    select: { decisionNumber: true },
  });
  const next = last ? Number(last.decisionNumber.slice(prefix.length)) + 1 : 1;
  return `${prefix}${String(next).padStart(4, '0')}`;
}

async function findRow(db, decisionId) {
  return db.executiveDecision.findFirst({
    where: { OR: [{ decisionNumber: decisionId }, { id: decisionId }] },
  });
}

export const DECISION_TYPES = [
  'PRICING', 'CAPACITY', 'INVENTORY', 'CAPITAL', 'CUSTOMER', 'SUPPLIER', 'STAFFING', 'QUALITY', 'SAFETY', 'CREDIT', 'OTHER',
];
export const DECISION_STATUSES = ['PENDING', 'APPROVED', 'EXECUTED', 'REJECTED', 'CANCELLED'];
/** Which status a decision may move to from each status. An executed, rejected or cancelled decision is final. */
export const NEXT_STATUS = {
  PENDING: ['APPROVED', 'REJECTED', 'CANCELLED'],
  APPROVED: ['EXECUTED', 'CANCELLED'],
  EXECUTED: [],
  REJECTED: [],
  CANCELLED: [],
};

export class DecisionError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const refuse = (status, message) => { throw new DecisionError(status, message); };

const text = (v, max) => (v == null ? null : String(v).trim().slice(0, max) || null);
function cleanConditions(v) {
  if (v == null) return [];
  if (!Array.isArray(v)) refuse(400, 'conditions must be a list');
  return v.map((c) => String(c ?? '').trim()).filter(Boolean).slice(0, 20).map((c) => c.slice(0, 300));
}
function cleanOutcome(v, field) {
  if (v == null || v === '') return null;
  if (typeof v !== 'object' || Array.isArray(v)) refuse(400, `${field} must be a set of named figures, for example { "margin": "$18,500" }`);
  const out = {};
  for (const [k, val] of Object.entries(v)) {
    const key = String(k).trim().slice(0, 60);
    const value = String(val ?? '').trim().slice(0, 200);
    if (key && value) out[key] = value;
  }
  return Object.keys(out).length ? out : null;
}
function cleanDate(v) {
  if (v == null || v === '') return undefined;
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) refuse(400, 'decidedAt is not a date');
  if (d.getTime() > Date.now() + 60_000) refuse(400, 'A decision cannot be dated in the future');
  return d;
}
/** The fields a person may set on a decision, checked. `partial` leaves out what was not sent. */
export function cleanDecision(body = {}, { partial = false } = {}) {
  const out = {};
  if (!partial || body.title !== undefined) {
    out.title = text(body.title, 200);
    if (!out.title) refuse(400, 'A decision needs a title');
  }
  if (!partial || body.type !== undefined) {
    out.type = String(body.type || '').toUpperCase();
    if (!DECISION_TYPES.includes(out.type)) refuse(400, `type must be one of: ${DECISION_TYPES.join(', ')}`);
  }
  if (!partial || body.description !== undefined) out.description = text(body.description, 4000);
  if (!partial || body.conditions !== undefined) out.conditions = cleanConditions(body.conditions);
  if (!partial || body.predictedOutcome !== undefined) out.predictedOutcome = cleanOutcome(body.predictedOutcome, 'predictedOutcome');
  const decidedAt = cleanDate(body.decidedAt);
  if (decidedAt) out.decidedAt = decidedAt;
  return out;
}

/**
 * Log a new executive decision
 */
export async function logDecision(decisionData) {
  const db = requireDb();
  const clean = cleanDecision(decisionData);
  const data = {
    ...clean,
    predictedOutcome: clean.predictedOutcome ?? undefined,
    decisionMaker: decisionData.decisionMaker,
    role: decisionData.role,
    status: 'PENDING',
    scenarioId: decisionData.scenarioId || null,
  };

  // Two requests can pick the same number; retry on the unique clash.
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const row = await db.executiveDecision.create({
        data: { ...data, decisionNumber: await nextDecisionNumber(db) },
      });
      return toApi(row);
    } catch (error) {
      if (error.code !== 'P2002' || attempt === 2) throw error;
    }
  }
}

/** Change what a decision says. A decision that was executed, rejected or cancelled is on record and stays as it is. */
export async function updateDecision(decisionId, body) {
  const db = requireDb();
  const row = await findRow(db, decisionId);
  if (!row) refuse(404, `Decision ${decisionId} not found`);
  if (!['PENDING', 'APPROVED'].includes(row.status)) refuse(409, `This decision is ${row.status} and can no longer be changed`);
  const clean = cleanDecision(body, { partial: true });
  if (!Object.keys(clean).length) refuse(400, 'Nothing to change');
  const changed = await db.executiveDecision.updateMany({ where: { id: row.id, updatedAt: row.updatedAt }, data: { ...clean, ...(clean.predictedOutcome === null && { predictedOutcome: Prisma.DbNull }) } });
  if (!changed.count) refuse(409, 'Someone else changed this decision just now. Reload and try again.');
  return toApi(await db.executiveDecision.findUnique({ where: { id: row.id } }));
}

/**
 * Get decision by ID (decision number or internal id)
 */
export async function getDecision(decisionId) {
  return toApi(await findRow(requireDb(), decisionId));
}

/**
 * Get all decisions with filters
 */
export async function getDecisions(filters = {}) {
  const db = requireDb();
  const where = {};
  if (filters.type && filters.type !== 'ALL') where.type = filters.type;
  if (filters.status && filters.status !== 'ALL') where.status = String(filters.status).toUpperCase();
  if (filters.decisionMaker) where.decisionMaker = { contains: filters.decisionMaker, ...ci };
  if (filters.search && String(filters.search).trim()) {
    const q = String(filters.search).trim().slice(0, 100);
    where.OR = [
      { title: { contains: q, ...ci } },
      { description: { contains: q, ...ci } },
      { decisionNumber: { contains: q, ...ci } },
      { decisionMaker: { contains: q, ...ci } },
    ];
  }
  if (filters.fromDate || filters.toDate) {
    where.decidedAt = {};
    if (filters.fromDate) where.decidedAt.gte = new Date(filters.fromDate);
    if (filters.toDate) where.decidedAt.lte = new Date(filters.toDate);
  }

  const page = Math.max(1, filters.page || 1);
  const limit = Math.min(100, Math.max(1, filters.limit || 20));

  const [rows, total] = await Promise.all([
    db.executiveDecision.findMany({
      where,
      orderBy: { decidedAt: 'desc' },
      skip: (page - 1) * limit,
      take: limit,
    }),
    db.executiveDecision.count({ where }),
  ]);

  return {
    data: rows.map(toApi),
    pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
  };
}

/**
 * Update decision status, along NEXT_STATUS only.
 */
export async function updateDecisionStatus(decisionId, status) {
  const db = requireDb();
  const to = String(status || '').toUpperCase();
  if (!DECISION_STATUSES.includes(to)) refuse(400, `status must be one of: ${DECISION_STATUSES.join(', ')}`);
  const row = await findRow(db, decisionId);
  if (!row) refuse(404, `Decision ${decisionId} not found`);
  if (!(NEXT_STATUS[row.status] || []).includes(to)) refuse(409, `A ${row.status} decision cannot become ${to}`);
  // Only one change wins: the status is checked again as it is written.
  const changed = await db.executiveDecision.updateMany({ where: { id: row.id, status: row.status }, data: { status: to } });
  if (!changed.count) refuse(409, 'Someone else changed this decision just now. Reload and try again.');
  return toApi(await db.executiveDecision.findUnique({ where: { id: row.id } }));
}

/**
 * Record actual outcome for a decision. It is recorded once the decision was approved, and marks it executed.
 */
export async function recordOutcome(decisionId, actualOutcome) {
  const db = requireDb();
  const row = await findRow(db, decisionId);
  if (!row) refuse(404, `Decision ${decisionId} not found`);
  if (!['APPROVED', 'EXECUTED'].includes(row.status)) refuse(409, `The outcome is recorded once a decision is approved. This one is ${row.status}.`);
  const actual = cleanOutcome(actualOutcome, 'actualOutcome');
  if (!actual) refuse(400, 'Give at least one actual figure');

  const variance = calculateVariance(row.predictedOutcome || {}, actual);
  const updated = await db.executiveDecision.update({
    where: { id: row.id },
    data: { status: 'EXECUTED', actualOutcome: actual, variance, outcomeRecordedAt: new Date() },
  });
  return toApi(updated);
}

/**
 * Calculate variance between predicted and actual outcomes
 */
function calculateVariance(predicted, actual) {
  const variances = {};
  let overallScore = 0;
  let metricCount = 0;

  for (const key of Object.keys(predicted)) {
    if (actual[key] !== undefined) {
      const predVal = parseNumericValue(predicted[key]);
      const actVal = parseNumericValue(actual[key]);
      
      if (predVal !== null && actVal !== null) {
        const pctDiff = ((actVal - predVal) / Math.abs(predVal)) * 100;
        variances[key] = `${pctDiff >= 0 ? '+' : ''}${pctDiff.toFixed(0)}%`;
        
        // Higher actual is better for margin/revenue, worse for risk/cost
        if (key.includes('margin') || key.includes('revenue')) {
          overallScore += pctDiff > 0 ? 1 : pctDiff < 0 ? -1 : 0;
        } else if (key.includes('risk') || key.includes('cost')) {
          overallScore += pctDiff < 0 ? 1 : pctDiff > 0 ? -1 : 0;
        }
        metricCount++;
      }
    }
  }

  const avgScore = metricCount > 0 ? overallScore / metricCount : 0;
  let overall = 'AS_EXPECTED';
  if (avgScore > 0.3) overall = 'BETTER_THAN_EXPECTED';
  if (avgScore < -0.3) overall = 'WORSE_THAN_EXPECTED';

  return {
    ...variances,
    overall,
  };
}

function parseNumericValue(value) {
  if (typeof value === 'number') return value;
  if (typeof value !== 'string') return null;
  
  // Extract numeric value from strings like "$18,500", "+7%", "96%"
  const match = value.match(/[-+]?[\d,]+\.?\d*/);
  if (match) {
    return parseFloat(match[0].replace(/,/g, ''));
  }
  return null;
}

/**
 * Get decision statistics
 */
export async function getDecisionStats(dateRange = 30) {
  const cutoffDate = new Date();
  cutoffDate.setDate(cutoffDate.getDate() - dateRange);

  const recentDecisions = (await requireDb().executiveDecision.findMany({
    where: { decidedAt: { gte: cutoffDate } },
  })).map(toApi);

  const executed = recentDecisions.filter(d => d.status === 'EXECUTED');
  const betterThanExpected = executed.filter(d => 
    d.variance?.overall === 'BETTER_THAN_EXPECTED'
  );
  const asExpected = executed.filter(d => 
    d.variance?.overall === 'AS_EXPECTED'
  );

  // Only decisions whose outcome was recorded can be judged against what was predicted.
  const measured = executed.filter(d => d.variance?.overall);

  return {
    total: recentDecisions.length,
    executed: executed.length,
    pending: recentDecisions.filter(d => d.status === 'PENDING').length,
    approved: recentDecisions.filter(d => d.status === 'APPROVED').length,
    rejected: recentDecisions.filter(d => d.status === 'REJECTED').length,
    cancelled: recentDecisions.filter(d => d.status === 'CANCELLED').length,
    awaitingOutcome: recentDecisions.filter(d => d.status === 'APPROVED' || (d.status === 'EXECUTED' && !d.actualOutcome)).length,
    betterThanExpected: betterThanExpected.length,
    asExpected: asExpected.length,
    worseThanExpected: measured.length - betterThanExpected.length - asExpected.length,
    measured: measured.length,
    successRate: measured.length > 0
      ? Math.round(((betterThanExpected.length + asExpected.length) / measured.length) * 100)
      : null,
    byType: getDecisionsByType(recentDecisions),
  };
}

function getDecisionsByType(decisions) {
  const types = {};
  for (const d of decisions) {
    types[d.type] = (types[d.type] || 0) + 1;
  }
  return types;
}

/**
 * Compare decisions to find patterns
 */
export async function compareDecisions(decisionIds) {
  const decisions = [];
  for (const id of decisionIds) {
    const decision = await getDecision(id);
    if (decision) {
      decisions.push(decision);
    }
  }

  return {
    decisions,
    patterns: analyzePatterns(decisions),
  };
}

function analyzePatterns(decisions) {
  // Analyze patterns in decisions
  const patterns = [];

  // Check for common conditions
  const allConditions = decisions.flatMap(d => d.conditions || []);
  const conditionCounts = {};
  for (const c of allConditions) {
    conditionCounts[c] = (conditionCounts[c] || 0) + 1;
  }
  
  for (const [condition, count] of Object.entries(conditionCounts)) {
    if (count >= 2) {
      patterns.push({
        type: 'COMMON_CONDITION',
        description: `"${condition}" appears in ${count} decisions`,
      });
    }
  }

  return patterns;
}

/**
 * Generate decision report for board
 */
export async function generateBoardReport(dateRange = 30) {
  const stats = await getDecisionStats(dateRange);
  const decisions = (await getDecisions({ limit: 10 })).data;

  return {
    period: `Last ${dateRange} days`,
    generatedAt: new Date().toISOString(),
    summary: stats,
    recentDecisions: decisions.map(d => ({
      id: d.id,
      title: d.title,
      type: d.type,
      date: d.timestamp,
      decisionMaker: d.decisionMaker,
      outcome: d.variance?.overall || 'PENDING',
    })),
    insights: generateInsights(stats),
  };
}

function generateInsights(stats) {
  const insights = [];

  if (!stats.measured) {
    // No outcome recorded in the period: there is no rate to report.
  } else if (stats.successRate >= 90) {
    insights.push({
      type: 'POSITIVE',
      message: `${stats.successRate}% of decisions met or exceeded expectations`,
    });
  } else if (stats.successRate < 70) {
    insights.push({
      type: 'ATTENTION',
      message: `Only ${stats.successRate}% of decisions met expectations - review decision criteria`,
    });
  }


  return insights;
}

export default {
  logDecision,
  getDecision,
  getDecisions,
  updateDecision,
  updateDecisionStatus,
  recordOutcome,
  getDecisionStats,
  compareDecisions,
  generateBoardReport,
};
