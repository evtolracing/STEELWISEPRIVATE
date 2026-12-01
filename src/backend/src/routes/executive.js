/**
 * Executive Ops Cockpit & Digital Twin API Routes
 * Provides endpoints for executive dashboard, simulations, forecasts, and decisions
 */

import express from 'express';
const router = express.Router();

// Import services
import * as cockpitService from '../services/cockpitService.js';
import * as simulationService from '../services/simulationService.js';
import * as forecastService from '../services/forecastService.js';
import * as decisionService from '../services/decisionService.js';

/**
 * The simulations are a design sample: their figures are worked out from fixed example values, not from
 * this company's records. Every simulation answer says so, in the body and in a header, so no screen or
 * script can take them for real figures (Phase 12, AA-002). The cockpit, the forecasts and the decision
 * log are worked out from the company's own records and are not marked.
 */
export const SAMPLE_NOTICE = 'Sample data. These figures are examples from the design of this screen, not your company\'s records.';
router.use(['/simulation'], (req, res, next) => {
  res.set('X-Sample-Data', 'true');
  const send = res.json.bind(res);
  res.json = (body) => send(body && typeof body === 'object' && !Array.isArray(body) && !body.error ? { sample: true, sampleNotice: SAMPLE_NOTICE, ...body } : body);
  next();
});

const fail = (res, label, error) => {
  if (error?.status && error.status < 500) return res.status(error.status).json({ error: error.message });
  console.error(`Executive: ${label} failed:`, error);
  return res.status(500).json({ error: `Failed to ${label}` });
};

// =====================
// COCKPIT ENDPOINTS
// =====================

/**
 * GET /api/executive/cockpit
 * Every tile, worked out from live records (services/cockpitService.js says how each figure is made).
 */
router.get('/cockpit', async (req, res) => {
  try {
    res.json(await cockpitService.getCockpitData());
  } catch (error) {
    fail(res, 'fetch cockpit data', error);
  }
});

/**
 * GET /api/executive/cockpit/:section
 * One tile's figures: bookings, margin, service, backlog, inventory, receivables, throughput, safety, approvals.
 */
router.get('/cockpit/:section', async (req, res) => {
  try {
    if (!cockpitService.SECTIONS.includes(req.params.section)) {
      return res.status(404).json({ error: `Unknown cockpit section. Use one of: ${cockpitService.SECTIONS.join(', ')}` });
    }
    res.json(await cockpitService.getSection(req.params.section));
  } catch (error) {
    fail(res, 'fetch cockpit section', error);
  }
});

// =====================
// SIMULATION ENDPOINTS
// =====================

/**
 * GET /api/executive/simulation/scenarios
 * Get all simulation scenarios for current user
 */
router.get('/simulation/scenarios', async (req, res) => {
  try {
    const userId = req.user?.id || 'anonymous';
    const scenarios = await simulationService.getScenarios(userId);
    res.json(scenarios);
  } catch (error) {
    console.error('Error fetching scenarios:', error);
    res.status(500).json({ error: 'Failed to fetch scenarios', message: error.message });
  }
});

/**
 * POST /api/executive/simulation/scenarios
 * Create a new simulation scenario
 */
router.post('/simulation/scenarios', async (req, res) => {
  try {
    const userId = req.user?.id || 'anonymous';
    if (typeof req.body?.name !== 'string' || !req.body.name.trim()) return res.status(400).json({ error: 'A scenario needs a name' });
    const scenario = await simulationService.createScenario(userId, req.body);
    res.status(201).json(scenario);
  } catch (error) {
    console.error('Error creating scenario:', error);
    res.status(500).json({ error: 'Failed to create scenario', message: error.message });
  }
});

/**
 * POST /api/executive/simulation/run
 * Run simulation for a scenario
 */
router.post('/simulation/run', async (req, res) => {
  try {
    const { scenarioId, changes } = req.body;
    
    if (!scenarioId || !changes) {
      return res.status(400).json({ error: 'scenarioId and changes are required' });
    }
    
    const result = await simulationService.runSimulation(scenarioId, changes);
    res.json(result);
  } catch (error) {
    console.error('Error running simulation:', error);
    res.status(500).json({ error: 'Failed to run simulation', message: error.message });
  }
});

/**
 * GET /api/executive/simulation/baseline
 * Get current baseline metrics
 */
router.get('/simulation/baseline', async (req, res) => {
  try {
    const baseline = await simulationService.getBaselineMetrics();
    res.json(baseline);
  } catch (error) {
    console.error('Error fetching baseline:', error);
    res.status(500).json({ error: 'Failed to fetch baseline', message: error.message });
  }
});

/**
 * POST /api/executive/simulation/compare
 * Compare multiple scenarios
 */
router.post('/simulation/compare', async (req, res) => {
  try {
    const { scenarioIds } = req.body;
    
    if (!scenarioIds || !Array.isArray(scenarioIds)) {
      return res.status(400).json({ error: 'scenarioIds array is required' });
    }
    
    const comparison = await simulationService.compareScenarios(scenarioIds);
    res.json(comparison);
  } catch (error) {
    console.error('Error comparing scenarios:', error);
    res.status(500).json({ error: 'Failed to compare scenarios', message: error.message });
  }
});

// =====================
// FORECAST ENDPOINTS
// =====================

/**
 * GET /api/executive/forecast?groupBy=category|branch|total&measure=value|weight&horizon=4W|13W|26W
 * Demand forecast from order history, with the method, its settings, its back-tested accuracy and the history.
 */
router.get('/forecast', async (req, res) => {
  try {
    const { groupBy = 'category', measure = 'value', horizon = '13W' } = req.query;
    res.json(await forecastService.getDemandForecast({ groupBy: String(groupBy), measure: String(measure), horizon: String(horizon).toUpperCase() }));
  } catch (error) {
    fail(res, 'work out the forecast', error);
  }
});

/** GET /api/executive/forecast/snapshots: saved forecasts, newest first. */
router.get('/forecast/snapshots', async (req, res) => {
  try {
    res.json({ data: await forecastService.listSnapshots({ limit: req.query.limit }) });
  } catch (error) {
    fail(res, 'fetch saved forecasts', error);
  }
});

/** GET /api/executive/forecast/snapshots/:id: one saved forecast, with what was actually ordered in the weeks since. */
router.get('/forecast/snapshots/:id', async (req, res) => {
  try {
    const snap = await forecastService.getSnapshot(req.params.id);
    if (!snap) return res.status(404).json({ error: 'Saved forecast not found' });
    res.json(snap);
  } catch (error) {
    fail(res, 'fetch the saved forecast', error);
  }
});

/**
 * POST /api/executive/forecast/snapshot { groupBy, measure, horizon, note? }
 * Works the forecast out now and saves it, so it can be compared with what customers actually order.
 */
router.post('/forecast/snapshot', async (req, res) => {
  try {
    const { groupBy = 'category', measure = 'value', horizon = '13W', note } = req.body || {};
    const snapshot = await forecastService.saveForecastSnapshot(req.user?.id, { groupBy: String(groupBy), measure: String(measure), horizon: String(horizon).toUpperCase(), note });
    res.status(201).json(snapshot);
  } catch (error) {
    fail(res, 'save the forecast', error);
  }
});

// =====================
// DECISION ENDPOINTS
// =====================

/**
 * GET /api/executive/decisions?type=&status=&search=&fromDate=&toDate=&page=&limit=
 */
router.get('/decisions', async (req, res) => {
  try {
    const filters = {
      type: req.query.type,
      status: req.query.status,
      decisionMaker: req.query.decisionMaker,
      search: req.query.search,
      fromDate: req.query.fromDate,
      toDate: req.query.toDate,
      page: parseInt(req.query.page) || 1,
      limit: parseInt(req.query.limit) || 20,
    };
    res.json(await decisionService.getDecisions(filters));
  } catch (error) {
    fail(res, 'fetch decisions', error);
  }
});

/** GET /api/executive/decisions/options: the decision types and statuses, and where each status may go. */
router.get('/decisions/options', (req, res) => {
  res.json({ types: decisionService.DECISION_TYPES, statuses: decisionService.DECISION_STATUSES, nextStatus: decisionService.NEXT_STATUS });
});

/** GET /api/executive/decisions/stats?dateRange=30 */
router.get('/decisions/stats', async (req, res) => {
  try {
    const dateRange = Math.min(Math.max(parseInt(req.query.dateRange) || 30, 1), 3650);
    res.json(await decisionService.getDecisionStats(dateRange));
  } catch (error) {
    fail(res, 'fetch decision stats', error);
  }
});

/** GET /api/executive/decisions/report?dateRange=30: the board summary. */
router.get('/decisions/report', async (req, res) => {
  try {
    const dateRange = Math.min(Math.max(parseInt(req.query.dateRange) || 30, 1), 3650);
    res.json(await decisionService.generateBoardReport(dateRange));
  } catch (error) {
    fail(res, 'build the report', error);
  }
});

/** GET /api/executive/decisions/:id (decision number or internal id) */
router.get('/decisions/:id', async (req, res) => {
  try {
    const decision = await decisionService.getDecision(req.params.id);
    if (!decision) return res.status(404).json({ error: `Decision ${req.params.id} not found` });
    res.json(decision);
  } catch (error) {
    fail(res, 'fetch decision', error);
  }
});

/**
 * POST /api/executive/decisions { type, title, description?, conditions?, predictedOutcome?, decidedAt? }
 * The decision maker is the signed-in person, never a name typed into the request.
 */
router.post('/decisions', async (req, res) => {
  try {
    const decision = await decisionService.logDecision({
      ...(req.body || {}),
      decisionMaker: [req.user?.firstName, req.user?.lastName].filter(Boolean).join(' ') || req.user?.email,
      role: req.user?.role,
    });
    res.status(201).json(decision);
  } catch (error) {
    fail(res, 'log the decision', error);
  }
});

/** PUT /api/executive/decisions/:id { title?, type?, description?, conditions?, predictedOutcome?, decidedAt? } */
router.put('/decisions/:id', async (req, res) => {
  try {
    res.json(await decisionService.updateDecision(req.params.id, req.body || {}));
  } catch (error) {
    fail(res, 'change the decision', error);
  }
});

/** PUT /api/executive/decisions/:id/status { status } along PENDING -> APPROVED | REJECTED | CANCELLED, APPROVED -> EXECUTED | CANCELLED */
router.put('/decisions/:id/status', async (req, res) => {
  try {
    if (!req.body?.status) return res.status(400).json({ error: 'status is required' });
    res.json(await decisionService.updateDecisionStatus(req.params.id, req.body.status));
  } catch (error) {
    fail(res, 'change the decision status', error);
  }
});

/** POST /api/executive/decisions/:id/outcome { actualOutcome: { name: figure } } */
router.post('/decisions/:id/outcome', async (req, res) => {
  try {
    if (!req.body?.actualOutcome) return res.status(400).json({ error: 'actualOutcome is required' });
    res.json(await decisionService.recordOutcome(req.params.id, req.body.actualOutcome));
  } catch (error) {
    fail(res, 'record the outcome', error);
  }
});

/** POST /api/executive/decisions/compare { decisionIds: [] } */
router.post('/decisions/compare', async (req, res) => {
  try {
    const { decisionIds } = req.body || {};
    if (!Array.isArray(decisionIds)) return res.status(400).json({ error: 'decisionIds array is required' });
    res.json(await decisionService.compareDecisions(decisionIds.slice(0, 20)));
  } catch (error) {
    fail(res, 'compare decisions', error);
  }
});

// =====================
// AI ASSISTANT ENDPOINTS
// =====================

/**
 * POST /api/executive/ai/query
 * Process natural language query for executive AI assistant
 */
router.post('/ai/query', (req, res) => {
  // No analysis engine is built behind this box. It answers that plainly and gives no figures (Phase 12, AA-002).
  res.status(501).json({
    error: 'The executive question box is not built. It gives no analysis and no figures.',
    sample: true,
    useInstead: 'Ask the assistant in the top bar: it answers from your company\'s records and says when it has none.',
  });
});

export default router;
