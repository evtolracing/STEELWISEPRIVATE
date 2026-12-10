import { readFields } from '../lib/fieldRules.js';
import { Router } from 'express';
import prisma from '../lib/db.js';
import { acrossBranches } from '../lib/branchScope.js';
import { capacityError, typeError, changeError } from '../lib/workCenterGuard.js';
import { replanAfterMachine, replanSoon } from '../lib/masterScheduleRun.js';

const router = Router();

// GET /work-centers - List work centers with optional location filter
router.get('/', async (req, res) => {
  try {
    const { locationId, isActive } = req.query;
    
    const where = {};
    if (locationId) where.locationId = locationId;
    if (isActive !== undefined) where.isActive = isActive === 'true';
    
    const workCenters = await prisma.workCenter.findMany({
      where,
      orderBy: { name: 'asc' },
      include: {
        location: {
          select: { id: true, code: true, name: true },
        },
      },
    });
    
    res.json(workCenters);
  } catch (error) {
    console.error('Error fetching work centers:', error);
    res.status(500).json({ error: 'Failed to fetch work centers' });
  }
});

// GET /work-centers/:id - Get work center details
router.get('/:id', async (req, res) => {
  try {
    const { id } = req.params;
    
    const workCenter = await prisma.workCenter.findUnique({
      where: { id },
      include: {
        location: true,
        jobs: {
          where: {
            status: { in: ['SCHEDULED', 'IN_PROCESS'] },
          },
          orderBy: { scheduledStart: 'asc' },
          take: 20,
        },
      },
    });
    
    if (!workCenter) {
      return res.status(404).json({ error: 'Work center not found' });
    }
    
    res.json(workCenter);
  } catch (error) {
    console.error('Error fetching work center:', error);
    res.status(500).json({ error: 'Failed to fetch work center' });
  }
});

// The fields a work center has. Anything else in the request is ignored (B-007). The form used to
// send hourlyRate and setupMinutes, which a work center does not have, so creating one always failed.
const WORK_CENTER_FIELDS = {
  code: { type: 'string', required: true, maxLength: 40 },
  name: { type: 'string', required: true, maxLength: 120 },
  locationId: { type: 'id', required: true },
  type: { type: 'string', maxLength: 40 },
  capacity: { type: 'json' },
  isActive: { type: 'boolean' },
};
const capabilitiesOf = (body) => (Array.isArray(body?.capabilities) && body.capabilities.every((c) => typeof c === 'string' && c.length <= 60) && body.capabilities.length <= 50 ? body.capabilities : undefined);

// POST /work-centers - Create a new work center
router.post('/', async (req, res) => {
  try {
    const { data, error } = readFields(req.body, WORK_CENTER_FIELDS, { creating: true });
    if (error) return res.status(400).json({ error });
    if (!(await prisma.location.findUnique({ where: { id: data.locationId }, select: { id: true } }))) return res.status(400).json({ error: 'Location not found' });
    if (await acrossBranches(() => prisma.workCenter.findUnique({ where: { code: data.code }, select: { id: true } }))) return res.status(409).json({ error: 'A work center with that code already exists' });
    const bad = capacityError(data.capacity) || await typeError(data.type);
    if (bad) return res.status(400).json({ error: bad });

    const workCenter = await prisma.workCenter.create({
      data: { ...data, capabilities: capabilitiesOf(req.body) || [] },
      include: {
        location: true,
      },
    });
    
    res.status(201).json(workCenter);
  } catch (error) {
    console.error('Error creating work center:', error);
    res.status(500).json({ error: 'Failed to create work center' });
  }
});

// PATCH /work-centers/:id - Update work center
router.patch('/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const { data: updateData, error } = readFields(req.body, WORK_CENTER_FIELDS);
    if (error) return res.status(400).json({ error });
    const capabilities = capabilitiesOf(req.body);
    if (capabilities) updateData.capabilities = capabilities;
    if (!Object.keys(updateData).length) return res.status(400).json({ error: 'Nothing to change' });
    const existing = await prisma.workCenter.findUnique({ where: { id } });
    if (!existing) return res.status(404).json({ error: 'Work center not found' });
    const bad = capacityError(updateData.capacity) || (updateData.type !== undefined && updateData.type !== existing.type ? await typeError(updateData.type) : null);
    if (bad) return res.status(400).json({ error: bad });
    if (updateData.locationId && updateData.locationId !== existing.locationId && !(await prisma.location.findUnique({ where: { id: updateData.locationId }, select: { id: true } }))) return res.status(400).json({ error: 'Location not found' });
    if (updateData.code && updateData.code !== existing.code && await acrossBranches(() => prisma.workCenter.findUnique({ where: { code: updateData.code }, select: { id: true } }))) return res.status(409).json({ error: 'A work center with that code already exists' });
    const held = await changeError(existing, updateData);
    if (held) return res.status(409).json({ error: held });
    
    const workCenter = await prisma.workCenter.update({
      where: { id },
      data: updateData,
      include: {
        location: true,
      },
    });
    // Its working minutes a day, going offline or moving changes the plan of its location (and of the one it left).
    await replanAfterMachine(workCenter.id, { userId: req.user?.id || null });
    if (existing.locationId && existing.locationId !== workCenter.locationId) await replanSoon(existing.locationId, { userId: req.user?.id || null });
    
    res.json(workCenter);
  } catch (error) {
    console.error('Error updating work center:', error);
    res.status(500).json({ error: 'Failed to update work center' });
  }
});

// GET /work-centers/:id/schedule - Get work center schedule
router.get('/:id/schedule', async (req, res) => {
  try {
    const { id } = req.params;
    const { startDate, endDate } = req.query;
    
    const where = {
      workCenterId: id,
    };
    
    for (const d of [startDate, endDate]) if (d && Number.isNaN(new Date(d).getTime())) return res.status(400).json({ error: 'A date is not valid' });
    if (startDate || endDate) {
      where.scheduledStart = {};
      if (startDate) where.scheduledStart.gte = new Date(startDate);
      if (endDate) where.scheduledStart.lte = new Date(endDate);
    }
    
    const jobs = await prisma.job.findMany({
      where,
      orderBy: { scheduledStart: 'asc' },
      include: {
        order: {
          select: { id: true, orderNumber: true },
        },
      },
    });
    
    res.json(jobs);
  } catch (error) {
    console.error('Error fetching work center schedule:', error);
    res.status(500).json({ error: 'Failed to fetch schedule' });
  }
});

export default router;
