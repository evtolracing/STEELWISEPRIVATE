import { readFields } from '../lib/fieldRules.js';
import { Router } from 'express';
import prisma from '../lib/db.js';
import { createNumbered, padded } from '../lib/numbering.js';
import { completePmForOrder } from '../services/peopleAssets.js';

const router = Router();

// GET /api/maintenance-orders — List all maintenance orders
router.get('/', async (req, res) => {
  try {
    const { status, type, priority } = req.query;
    const where = {};
    if (status) where.status = status;
    if (type) where.type = type;
    if (priority) where.priority = priority;

    const orders = await prisma.maintenanceOrder.findMany({
      where,
      include: {
        asset: {
          select: { id: true, assetNumber: true, name: true, workCenterId: true, status: true, criticality: true }
        },
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    res.json(orders);
  } catch (error) {
    console.error('Failed to fetch maintenance orders:', error);
    res.status(500).json({ error: 'Failed to fetch maintenance orders' });
  }
});

// GET /api/maintenance-orders/stats — Summary counts
router.get('/stats', async (req, res) => {
  try {
    const [total, active, inProgress, waitingParts, breakdowns, completed] = await Promise.all([
      prisma.maintenanceOrder.count(),
      prisma.maintenanceOrder.count({ where: { status: { notIn: ['COMPLETED', 'VERIFIED', 'CLOSED', 'CANCELLED'] } } }),
      prisma.maintenanceOrder.count({ where: { status: 'IN_PROGRESS' } }),
      prisma.maintenanceOrder.count({ where: { status: 'WAITING_PARTS' } }),
      prisma.maintenanceOrder.count({ where: { type: 'BREAKDOWN', status: { notIn: ['COMPLETED', 'VERIFIED', 'CLOSED', 'CANCELLED'] } } }),
      prisma.maintenanceOrder.count({ where: { status: { in: ['COMPLETED', 'VERIFIED', 'CLOSED'] } } }),
    ]);
    res.json({ total, active, inProgress, waitingParts, breakdowns, completed });
  } catch (error) {
    console.error('Failed to fetch maintenance order stats:', error);
    res.status(500).json({ error: 'Failed to fetch maintenance order stats' });
  }
});

// GET /api/maintenance-orders/assets/list — List assets for dropdowns
router.get('/assets/list', async (req, res) => {
  try {
    const assets = await prisma.asset.findMany({
      where: { isActive: true },
      select: {
        id: true,
        assetNumber: true,
        name: true,
        workCenterId: true,
        criticality: true,
        status: true,
        manufacturer: true,
        model: true,
        workCenter: { select: { id: true, code: true, name: true } },
      },
      orderBy: { assetNumber: 'asc' },
    });
    res.json(assets);
  } catch (error) {
    console.error('Failed to fetch assets:', error);
    res.status(500).json({ error: 'Failed to fetch assets' });
  }
});

// GET /api/maintenance-orders/:id — Single maintenance order
router.get('/:id', async (req, res) => {
  try {
    const mo = await prisma.maintenanceOrder.findUnique({
      where: { id: req.params.id },
      include: {
        asset: true,
        tasks: { orderBy: { sequence: 'asc' } },
        parts: true,
        labor: true,
      },
    });
    if (!mo) return res.status(404).json({ error: 'Maintenance order not found' });
    res.json(mo);
  } catch (error) {
    console.error('Failed to fetch maintenance order:', error);
    res.status(500).json({ error: 'Failed to fetch maintenance order' });
  }
});

// POST /api/maintenance-orders — Create a new maintenance order
router.post('/', async (req, res) => {
  try {

    const {
      assetId,
      type,
      priority,
      title,
      description,
      problemCode,
      estimatedHours,
      assignedToId,
      assignedTeam,
      lotoRequired,
      hotWorkRequired,
      confinedSpaceRequired,
      permitRequired,
      scheduledStart,
      scheduledEnd,
      status,
    } = req.body;

    if (!assetId) {
      return res.status(400).json({ error: 'assetId is required' });
    }
    if (!type) {
      return res.status(400).json({ error: 'type is required' });
    }
    if (!title) {
      return res.status(400).json({ error: 'title is required' });
    }

    const mo = await createNumbered({ count: () => prisma.maintenanceOrder.count(), format: (n) => `MO-${new Date().getFullYear()}-${String(n).padStart(4, '0')}`, create: (woNumber) => prisma.maintenanceOrder.create({
      data: {
        woNumber,
        assetId,
        type,
        priority: priority || 'NORMAL',
        title,
        description: description || null,
        problemCode: problemCode || null,
        status: status || 'SCHEDULED',
        estimatedHours: estimatedHours ? parseFloat(estimatedHours) : null,
        assignedToId: assignedToId || null,
        assignedTeam: assignedTeam || null,
        lotoRequired: lotoRequired || false,
        hotWorkRequired: hotWorkRequired || false,
        confinedSpaceRequired: confinedSpaceRequired || false,
        permitRequired: permitRequired || false,
        scheduledStart: scheduledStart ? new Date(scheduledStart) : null,
        scheduledEnd: scheduledEnd ? new Date(scheduledEnd) : null,
      },
      include: {
        asset: {
          select: { id: true, assetNumber: true, name: true, workCenterId: true }
        },
      },
    }) });
    res.status(201).json(mo);
  } catch (error) {
    console.error('Failed to create maintenance order:', error);
    res.status(500).json({ error: 'Failed to create maintenance order', details: error.message });
  }
});

// What can be changed on a maintenance order. Anything else in the request is ignored (B-007):
// the number, the asset, who created it and the completion fields are not editable here.
const ORDER_FIELDS = {
  type: { type: 'string', required: true, maxLength: 30 }, priority: { type: 'string', required: true, maxLength: 20 },
  title: { type: 'string', required: true, maxLength: 200 }, description: { type: 'string', maxLength: 4000 },
  problemCode: { type: 'string', maxLength: 60 }, failureCode: { type: 'string', maxLength: 60 },
  status: { type: 'string', required: true, maxLength: 30 }, scheduledStart: { type: 'date' }, scheduledEnd: { type: 'date' },
  estimatedHours: { type: 'number', min: 0, max: 10000 }, assignedToId: { type: 'id' }, assignedTeam: { type: 'string', maxLength: 120 },
  lotoRequired: { type: 'boolean' }, permitRequired: { type: 'boolean' }, hotWorkRequired: { type: 'boolean' }, confinedSpaceRequired: { type: 'boolean' },
};

// PATCH /api/maintenance-orders/:id — Update a maintenance order
router.patch('/:id', async (req, res) => {
  try {
    const { data, error } = readFields(req.body, ORDER_FIELDS);
    if (error) return res.status(400).json({ error });
    if (!Object.keys(data).length) return res.status(400).json({ error: 'Nothing to change' });
    const mo = await prisma.maintenanceOrder.update({
      where: { id: req.params.id },
      data,
      include: {
        asset: {
          select: { id: true, assetNumber: true, name: true, workCenterId: true }
        },
      },
    });
    // Closed or completed here instead of through /complete: a PM schedule still moves on.
    if (['COMPLETED', 'VERIFIED', 'CLOSED'].includes(mo.status) && mo.pmScheduleId) await completePmForOrder(mo.id);
    res.json(mo);
  } catch (error) {
    console.error('Failed to update maintenance order:', error);
    res.status(500).json({ error: 'Failed to update maintenance order' });
  }
});

// PUT /api/maintenance-orders/:id/start — Start work
router.put('/:id/start', async (req, res) => {
  try {
    // Work starts once, from an order that is waiting. A missing order is a 404, not a server error.
    const found = await prisma.maintenanceOrder.findUnique({ where: { id: req.params.id }, select: { status: true } });
    if (!found) return res.status(404).json({ error: 'Maintenance order not found' });
    const startable = ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'SCHEDULED', 'WAITING_PARTS'];
    const moved = await prisma.maintenanceOrder.updateMany({ where: { id: req.params.id, status: { in: startable } }, data: { status: 'IN_PROGRESS', actualStart: new Date() } });
    if (!moved.count) return res.status(409).json({ error: `A maintenance order that is ${found.status.toLowerCase().replace(/_/g, ' ')} cannot be started` });
    const mo = await prisma.maintenanceOrder.findUnique({ where: { id: req.params.id }, include: { asset: true } });
    res.json(mo);
  } catch (error) {
    console.error('Failed to start maintenance order:', error);
    res.status(500).json({ error: 'Failed to start maintenance order' });
  }
});

// PUT /api/maintenance-orders/:id/complete — Complete work
router.put('/:id/complete', async (req, res) => {
  try {
    const { actualHours, completionNotes } = req.body || {};
    const found = await prisma.maintenanceOrder.findUnique({ where: { id: req.params.id }, select: { status: true } });
    if (!found) return res.status(404).json({ error: 'Maintenance order not found' });
    const hours = actualHours == null || actualHours === '' ? null : Number(actualHours);
    if (hours != null && !(Number.isFinite(hours) && hours >= 0 && hours <= 10000)) return res.status(400).json({ error: 'actualHours must be zero or more' });
    // Only work that is under way can be completed, and only once.
    const moved = await prisma.maintenanceOrder.updateMany({
      where: { id: req.params.id, status: 'IN_PROGRESS' },
      data: { status: 'COMPLETED', actualEnd: new Date(), completedAt: new Date(), actualHours: hours, completionNotes: completionNotes || null },
    });
    if (!moved.count) return res.status(409).json({ error: `A maintenance order that is ${found.status.toLowerCase().replace(/_/g, ' ')} cannot be completed. Start it first.` });
    // A PM work order moves its schedule on to the next due date (people and assets, 2026-12-01).
    await completePmForOrder(req.params.id);
    const mo = await prisma.maintenanceOrder.findUnique({ where: { id: req.params.id }, include: { asset: true } });
    res.json(mo);
  } catch (error) {
    console.error('Failed to complete maintenance order:', error);
    res.status(500).json({ error: 'Failed to complete maintenance order' });
  }
});

// DELETE /api/maintenance-orders/:id — Delete (cancel) a maintenance order
router.delete('/:id', async (req, res) => {
  try {
    await prisma.maintenanceOrder.update({
      where: { id: req.params.id },
      data: { status: 'CANCELLED' },
    });
    res.json({ success: true });
  } catch (error) {
    console.error('Failed to cancel maintenance order:', error);
    res.status(500).json({ error: 'Failed to cancel maintenance order' });
  }
});

export default router;
