/**
 * Processing recipes: time and price standards per operation, plus routing templates.
 *
 *   GET    /api/processing-recipes?division=&operationType=&status=&search=
 *   GET    /api/processing-recipes/routing-templates?division=
 *   GET    /api/processing-recipes/:id
 *   POST   /api/processing-recipes             create (starts as DRAFT, version 1)
 *   PUT    /api/processing-recipes/:id         update (bumps version)
 *   DELETE /api/processing-recipes/:id         soft delete (DEPRECATED)
 *   POST   /api/processing-recipes/:id/activate
 *   GET    /api/processing-recipes/time-factors       material, thickness and tolerance factors (anyone may read)
 *   PUT    /api/processing-recipes/time-factors       save them (the recipe editors: lib/roleAccess.js)
 *   GET    /api/processing-recipes/operations         the order-entry processes and their minutes each
 *   PUT    /api/processing-recipes/operations/:id     change a process's minutes each
 */
import { Router } from 'express';
import prisma from '../lib/db.js';
import { ci } from '../lib/dbText.js';
import { getSetting } from '../lib/settings.js';
import { TIME_FACTOR_KEY, TIME_FACTOR_DEFAULTS, readTimeFactors } from '../lib/processingTimeFactors.js';
import { templateSteps } from '../lib/templatePlan.js';
import { measuredTimes } from '../lib/measuredTimes.js';
import { workedMinutes } from '../lib/masterScheduleRun.js';
import { loadEstimateInputs } from '../lib/planEstimate.js';

const router = Router();

const OPERATION_TYPES = ['CUT', 'FORM', 'MACHINE', 'FINISH', 'HEAT_TREAT', 'INSPECT'];
const TOLERANCES = ['STANDARD', 'CLOSE', 'TIGHT'];

function toApi(r) {
  return {
    ...r,
    pricePerUnit: Number(r.pricePerUnit),
    applicableMaterials: Array.isArray(r.applicableMaterials) ? r.applicableMaterials : [],
    applicableForms: Array.isArray(r.applicableForms) ? r.applicableForms : [],
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  };
}

const list = (v) => (Array.isArray(v) ? v.map(String).filter(Boolean) : typeof v === 'string' ? v.split(',').map((s) => s.trim()).filter(Boolean) : undefined);
const numOr = (v) => (v === undefined || v === null || v === '' ? undefined : Number(v));

/** Pick and clean the editable fields; returns { data } or { error }. */
function readFields(body = {}, { creating } = {}) {
  const data = {};
  for (const k of ['code', 'name', 'description', 'operationType', 'division', 'workCenter', 'toleranceClass', 'priceUnit', 'notes']) {
    if (body[k] !== undefined) data[k] = body[k] === null ? null : String(body[k]).trim();
  }
  for (const k of ['setupMinutes', 'runMinutesPerUnit', 'minRunMinutes', 'thicknessMin', 'thicknessMax', 'pricePerUnit']) {
    const n = numOr(body[k]);
    if (n !== undefined) {
      if (!Number.isFinite(n) || n < 0) return { error: `${k} must be a number of 0 or more` };
      data[k] = n;
    }
  }
  for (const k of ['applicableMaterials', 'applicableForms']) {
    const l = list(body[k]);
    if (l !== undefined) data[k] = l;
  }
  if (creating) {
    if (!data.code) return { error: 'code is required' };
    if (!data.name) return { error: 'name is required' };
    if (!data.operationType) return { error: 'operationType is required' };
  }
  if (data.code !== undefined) data.code = data.code.toUpperCase();
  if (data.operationType && !OPERATION_TYPES.includes(data.operationType)) return { error: `operationType must be one of ${OPERATION_TYPES.join(', ')}` };
  if (data.toleranceClass && !TOLERANCES.includes(data.toleranceClass)) return { error: `toleranceClass must be one of ${TOLERANCES.join(', ')}` };
  if (data.thicknessMin !== undefined && data.thicknessMax !== undefined && data.thicknessMin > data.thicknessMax) {
    return { error: 'thicknessMin cannot be above thicknessMax' };
  }
  return { data };
}

const handle = (label, fn) => async (req, res) => {
  try {
    await fn(req, res);
  } catch (error) {
    if (error.code === 'P2002') return res.status(409).json({ error: 'A recipe with that code already exists' });
    if (error.code === 'P2025') return res.status(404).json({ error: 'Recipe not found' });
    console.error(`Recipes: ${label} failed:`, error);
    res.status(500).json({ error: `Failed to ${label}` });
  }
};

router.get('/', handle('list recipes', async (req, res) => {
  const { division, operationType, status, search } = req.query;
  const where = {};
  if (division) where.division = String(division);
  if (operationType) where.operationType = String(operationType);
  if (status) where.status = String(status);
  if (search) {
    const q = String(search);
    where.OR = [{ name: { contains: q, ...ci } }, { code: { contains: q, ...ci } }, { description: { contains: q, ...ci } }];
  }
  const rows = await prisma.processingRecipe.findMany({ where, orderBy: { code: 'asc' } });
  res.json({ data: rows.map(toApi), total: rows.length });
}));

router.get('/routing-templates', handle('list routing templates', async (req, res) => {
  const where = req.query.division ? { division: String(req.query.division) } : {};
  const templates = await prisma.recipeRoutingTemplate.findMany({ where, orderBy: { id: 'asc' } });
  const ids = [...new Set(templates.flatMap((t) => (Array.isArray(t.steps) ? t.steps : []).map((s) => s.recipeId)))];
  const recipes = await prisma.processingRecipe.findMany({ where: { id: { in: ids } } });
  const byId = new Map(recipes.map((r) => [r.id, toApi(r)]));
  res.json({
    data: templates.map((t) => ({
      id: t.id, name: t.name, division: t.division,
      steps: (Array.isArray(t.steps) ? t.steps : []).map((s) => ({ ...s, recipe: byId.get(s.recipeId) || null })),
    })),
  });
}));

// ── Time factors ──
router.get('/time-factors', handle('load time factors', async (req, res) => {
  const saved = await getSetting(TIME_FACTOR_KEY);
  const { data } = readTimeFactors(saved || {});
  res.json({ data: data || TIME_FACTOR_DEFAULTS, defaults: TIME_FACTOR_DEFAULTS });
}));

router.put('/time-factors', handle('save time factors', async (req, res) => {
  const { data, error } = readTimeFactors(req.body || {});
  if (error) return res.status(400).json({ error });
  await prisma.$transaction(async (tx) => {
    await tx.appSetting.upsert({ where: { key: TIME_FACTOR_KEY }, update: { value: data }, create: { key: TIME_FACTOR_KEY, value: data } });
    await tx.auditLog.create({ data: {
      tenantId: req.user?.organizationId || null, category: 'DATA', eventType: 'UPDATE', userId: req.user?.id || null,
      resourceType: 'AppSetting', resourceId: TIME_FACTOR_KEY, action: 'timeFactors.update', details: data,
    } });
  });
  res.json({ data, defaults: TIME_FACTOR_DEFAULTS, success: true });
}));

// ── Measured times: finished steps against their estimates, by kind of machine ──
// GET /api/processing-recipes/measured?days=90. A read: it compares and suggests, and changes nothing. A person sees the
// steps of the locations they work at.
router.get('/measured', handle('load measured times', async (req, res) => {
  const days = Math.min(365, Math.max(1, Math.round(Number(req.query.days)) || 90));
  const since = new Date(Date.now() - days * 86400000);
  const [inputs, kinds, done] = await Promise.all([
    loadEstimateInputs(prisma),
    prisma.workCenterType.findMany({ where: { isActive: true }, select: { id: true } }),
    prisma.dispatchOperation.findMany({
      where: { status: 'COMPLETE', actualEnd: { gte: since } },
      orderBy: { actualEnd: 'desc' },
      take: 5000,
      select: { requiredWorkCenterType: true, requiredDivision: true, estimatedMinutes: true, estimateSource: true, details: true, actualStart: true, actualEnd: true, timeLogs: { select: { startAt: true, endAt: true } } },
    }),
  ]);
  const steps = done.map((op) => {
    // The time clocked on the step; a step finished with no clock entries is timed from its start to its finish.
    const clocked = workedMinutes(op.timeLogs.filter((l) => l.endAt));
    const span = op.actualStart && op.actualEnd ? Math.round((new Date(op.actualEnd) - new Date(op.actualStart)) / 60000) : 0;
    const qty = Number(op.details?.qty);
    return { kind: op.requiredWorkCenterType, division: op.requiredDivision, estimatedMinutes: op.estimatedMinutes, estimateSource: op.estimateSource, workedMinutes: clocked || span, pieces: Number.isInteger(qty) && qty > 0 ? qty : null };
  });
  res.json({ data: measuredTimes(steps, { recipes: inputs.recipes, labels: inputs.labels, kinds: kinds.map((k) => k.id) }), days, steps: done.length });
}));

// ── Order-entry processes: minutes each, used when no recipe fits the process ──
router.get('/operations', handle('list processes', async (req, res) => {
  const rows = await prisma.processingOperation.findMany({ orderBy: [{ division: 'asc' }, { name: 'asc' }] });
  res.json({ data: rows.map((r) => ({ id: r.id, code: r.code, name: r.name, division: r.division, type: r.type, estimatedMinutes: r.estimatedMinutes, priceUnit: r.priceUnit, isActive: r.isActive, workCenterTypeId: r.workCenterTypeId })) });
}));

router.put('/operations/:id', handle('save process minutes', async (req, res) => {
  const n = Number(req.body?.estimatedMinutes);
  if (req.body?.estimatedMinutes === '' || !Number.isInteger(n) || n < 0 || n > 1440) return res.status(400).json({ error: 'Minutes each must be a whole number from 0 to 1440' });
  const current = await prisma.processingOperation.findUnique({ where: { id: req.params.id } });
  if (!current) return res.status(404).json({ error: 'Process not found' });
  const r = await prisma.$transaction(async (tx) => {
    const row = await tx.processingOperation.update({ where: { id: current.id }, data: { estimatedMinutes: n } });
    await tx.auditLog.create({ data: {
      tenantId: req.user?.organizationId || null, category: 'DATA', eventType: 'UPDATE', userId: req.user?.id || null,
      resourceType: 'ProcessingOperation', resourceId: current.id, action: 'processMinutes.update', details: { code: current.code, from: current.estimatedMinutes, to: n },
    } });
    return row;
  });
  res.json({ data: { id: r.id, code: r.code, estimatedMinutes: r.estimatedMinutes } });
}));

// ── Standard process templates: what sales picks on an order line so the job skips planning (lib/templatePlan.js) ──
// GET  /process-templates            every template with its steps, each step's kind of work and location as the scheduler will use them
// POST /process-templates            { name, division, steps: [{ processId, workCenterType?, locationId? }] }
// PUT  /process-templates/:id        the same fields, and isActive
// PUT  /operations/:id/kind          { workCenterTypeId } the kind of work a process goes on (null: found from its machines or name)
function readTemplate(body = {}, { creating } = {}) {
  const data = {};
  if (body.name !== undefined) data.name = String(body.name || '').trim().slice(0, 120);
  if (body.division !== undefined) data.division = String(body.division || 'METALS').trim().toUpperCase().slice(0, 40);
  if (body.isActive !== undefined) data.isActive = Boolean(body.isActive);
  if (body.steps !== undefined) {
    if (!Array.isArray(body.steps) || !body.steps.length) return { error: 'A template needs at least one step' };
    if (body.steps.length > 30) return { error: 'A template can have 30 steps at most' };
    data.steps = [];
    for (const [i, st] of body.steps.entries()) {
      if (!st?.processId) return { error: `Step ${i + 1}: choose its process` };
      data.steps.push({ processId: String(st.processId), seq: i + 1, ...(st.workCenterType && { workCenterType: String(st.workCenterType) }), ...(st.locationId && { locationId: String(st.locationId) }) });
    }
  }
  if (creating && !data.name) return { error: 'name is required' };
  if (creating && !data.steps) return { error: 'A template needs at least one step' };
  if (data.name === '') return { error: 'name is required' };
  return { data };
}

async function checkTemplateRefs(steps = []) {
  const [processes, kinds, locations] = await Promise.all([
    prisma.processingOperation.findMany({ where: { id: { in: steps.map((s) => s.processId) } }, select: { id: true } }),
    prisma.workCenterType.findMany({ where: { id: { in: steps.map((s) => s.workCenterType).filter(Boolean) } }, select: { id: true, isActive: true } }),
    prisma.location.findMany({ where: { id: { in: steps.map((s) => s.locationId).filter(Boolean) } }, select: { id: true, isActive: true } }),
  ]);
  for (const [i, st] of steps.entries()) {
    if (!processes.some((p) => p.id === st.processId)) return `Step ${i + 1}: that process is not on file`;
    if (st.workCenterType && !kinds.some((k) => k.id === st.workCenterType && k.isActive)) return `Step ${i + 1}: that kind of work is not on file or not in use`;
    if (st.locationId && !locations.some((l) => l.id === st.locationId && l.isActive)) return `Step ${i + 1}: that location is not on file or not in use`;
  }
  return null;
}

router.get('/process-templates', handle('list process templates', async (req, res) => {
  const [templates, processes, kinds, locations, machines] = await Promise.all([
    prisma.processingTemplate.findMany({ orderBy: [{ division: 'asc' }, { name: 'asc' }] }),
    prisma.processingOperation.findMany(),
    prisma.workCenterType.findMany({ select: { id: true, label: true, isActive: true } }),
    prisma.location.findMany({ select: { id: true, name: true, code: true, isActive: true } }),
    prisma.workCenter.findMany({ select: { code: true, type: true, locationId: true, isActive: true } }),
  ]);
  const home = typeof req.query.locationId === 'string' ? req.query.locationId : req.user?.homeLocationId || null;
  const byId = new Map(processes.map((p) => [p.id, p]));
  const locName = new Map(locations.map((l) => [l.id, `${l.name}${l.code ? ` (${l.code})` : ''}`]));
  res.json({ data: templates.map((t) => {
    const check = templateSteps({ template: t, processes, homeLocationId: home, kinds, machines, locations });
    return {
      id: t.id, name: t.name, division: t.division, isActive: t.isActive,
      steps: (Array.isArray(t.steps) ? t.steps : []).map((st, i) => ({ ...st, processName: byId.get(st.processId)?.name || null, locationName: st.locationId ? locName.get(st.locationId) || null : null, kind: check.steps?.[i]?.workCenterType || null })),
      // Whether a job from this template lands in Planned Jobs with nothing to fix at the given location; when not, why.
      // planned: false means the job would stay in New Orders; review lists what the reviewer must fix in the plan.
      readyAt: home, planned: !check.error, ready: !check.error && !check.review?.length, why: check.error || check.review?.join(' ') || null,
    };
  }) });
}));

router.post('/process-templates', handle('create process template', async (req, res) => {
  const { data, error } = readTemplate(req.body, { creating: true });
  if (error) return res.status(400).json({ error });
  const bad = await checkTemplateRefs(data.steps);
  if (bad) return res.status(400).json({ error: bad });
  const row = await prisma.processingTemplate.create({ data: { id: `tpl-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`, division: 'METALS', ...data } });
  res.status(201).json({ data: row });
}));

router.put('/process-templates/:id', handle('update process template', async (req, res) => {
  const current = await prisma.processingTemplate.findUnique({ where: { id: req.params.id } });
  if (!current) return res.status(404).json({ error: 'Template not found' });
  const { data, error } = readTemplate(req.body);
  if (error) return res.status(400).json({ error });
  if (data.steps) { const bad = await checkTemplateRefs(data.steps); if (bad) return res.status(400).json({ error: bad }); }
  const row = await prisma.processingTemplate.update({ where: { id: current.id }, data });
  res.json({ data: row });
}));

router.put('/operations/:id/kind', handle('save the kind of work of a process', async (req, res) => {
  const current = await prisma.processingOperation.findUnique({ where: { id: req.params.id } });
  if (!current) return res.status(404).json({ error: 'Process not found' });
  const id = req.body?.workCenterTypeId ? String(req.body.workCenterTypeId) : null;
  if (id && !(await prisma.workCenterType.findFirst({ where: { id, isActive: true }, select: { id: true } }))) return res.status(400).json({ error: 'That kind of work is not on file or not in use' });
  const row = await prisma.processingOperation.update({ where: { id: current.id }, data: { workCenterTypeId: id } });
  res.json({ data: { id: row.id, code: row.code, workCenterTypeId: row.workCenterTypeId } });
}));

router.get('/:id', handle('load recipe', async (req, res) => {
  const r = await prisma.processingRecipe.findUnique({ where: { id: req.params.id } });
  if (!r) return res.status(404).json({ error: 'Recipe not found' });
  res.json({ data: toApi(r) });
}));

router.post('/', handle('create recipe', async (req, res) => {
  const { data, error } = readFields(req.body, { creating: true });
  if (error) return res.status(400).json({ error });
  const r = await prisma.processingRecipe.create({
    data: { ...data, status: 'DRAFT', version: 1, createdBy: req.body?.createdBy ? String(req.body.createdBy) : null },
  });
  res.status(201).json({ data: toApi(r) });
}));

router.put('/:id', handle('update recipe', async (req, res) => {
  const { data, error } = readFields(req.body);
  if (error) return res.status(400).json({ error });
  const current = await prisma.processingRecipe.findUnique({ where: { id: req.params.id } });
  if (!current) return res.status(404).json({ error: 'Recipe not found' });
  const min = data.thicknessMin ?? current.thicknessMin;
  const max = data.thicknessMax ?? current.thicknessMax;
  if (min > max) return res.status(400).json({ error: 'thicknessMin cannot be above thicknessMax' });
  const r = await prisma.processingRecipe.update({ where: { id: current.id }, data: { ...data, version: { increment: 1 } } });
  res.json({ data: toApi(r) });
}));

router.delete('/:id', handle('delete recipe', async (req, res) => {
  await prisma.processingRecipe.update({ where: { id: req.params.id }, data: { status: 'DEPRECATED' } });
  res.json({ data: { success: true } });
}));

router.post('/:id/activate', handle('activate recipe', async (req, res) => {
  const r = await prisma.processingRecipe.update({ where: { id: req.params.id }, data: { status: 'ACTIVE' } });
  res.json({ data: toApi(r) });
}));

export default router;
