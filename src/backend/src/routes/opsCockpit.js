/**
 * Ops Cockpit API Routes
 * Real-time production data for the Ops Cockpit dashboard
 * Queries Supabase via Prisma for live Job, Order, WorkCenter, Coil, Shipment data
 * Includes AI recommendation action endpoints (accept, dismiss, modify, explain)
 */
import { Router } from 'express';
import prisma from '../lib/db.js';
import { AIProviderService } from '../services/ai/AIProviderService.js';
import { JOB_NUMBER_PATTERN } from '../lib/jobNumbers.js';
import { rebalance } from '../lib/queueMoves.js';
import { expediteJobTx, expediteAtRiskJobs, dispatchPriorityFor, promiseRisk, atRiskPriority, EXPEDITE_SUGGESTED_FOR } from '../lib/jobPriority.js';
import { autoExpediteAtRisk } from '../lib/masterScheduleRun.js';
import { jobCustomerName } from '../lib/jobCustomer.js';

const router = Router();
const aiService = new AIProviderService();

// ── In-memory store for dismissed/accepted recommendations ──────────
// In production this would be a DB table; for now, in-memory per server lifecycle

// ── Helper: time difference in hours from now ────────────────────────
function hoursFromNow(date) {
  if (!date) return null;
  const diff = new Date(date) - new Date();
  return +(diff / 3600000).toFixed(1);
}

function formatTimeRemaining(date) {
  if (!date) return 'N/A';
  const diff = new Date(date) - new Date();
  if (diff <= 0) return 'OVERDUE';
  const hrs = Math.floor(diff / 3600000);
  const mins = Math.floor((diff % 3600000) / 60000);
  if (hrs > 24) return `${Math.floor(hrs / 24)}d ${hrs % 24}h`;
  if (hrs > 0) return `${hrs}h ${mins}m`;
  return `${mins}m`;
}

// ── GET /api/ops-cockpit — Full cockpit payload ─────────────────────
router.get('/', async (req, res) => {
  try {
    const now = new Date();
    const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const endOfDay = new Date(startOfDay);
    endOfDay.setDate(endOfDay.getDate() + 1);

    // With the autopilot's expedite switch on Auto, at-risk jobs are raised before the page is read, so it shows them raised.
    await autoExpediteAtRisk({ now });

    // ── Parallel queries ──────────────────────────────────────────
    // Only the rows the page lists are loaded: open jobs and today's activity.
    // Totals and breakdowns are counted in the database, so the cost of this
    // route does not grow with history.
    const FINISHED = ['SHIPPED', 'COMPLETED', 'CANCELLED'];
    const [
      allJobs,
      jobStatusCounts,
      workCenters,
      totalOrders,
      noCarrierOrders,
      coilGroups,
      heldCoilRows,
      shipmentGroups,
      todayShipmentGroups,
      opGroups,
      qcHolds,
      recentMovements,
    ] = await Promise.all([
      // Open jobs, plus anything created or finished today
      prisma.job.findMany({
        where: { OR: [{ status: { notIn: FINISHED } }, { createdAt: { gte: startOfDay } }, { actualEnd: { gte: startOfDay } }] },
        // Only the customer name is read from the order.
        include: { order: { select: { buyer: { select: { name: true } } } } },
        orderBy: [{ scheduledEnd: 'asc' }, { id: 'asc' }],
      }),
      prisma.job.groupBy({ by: ['status'], _count: { _all: true } }),

      // All work centers
      prisma.workCenter.findMany(),

      prisma.order.count(),
      // Confirmed orders with no shipment yet
      prisma.order.count({ where: { status: 'CONFIRMED', shipments: { none: {} } } }),

      // Stock grouped by grade, form, thickness and status
      prisma.coil.groupBy({ by: ['gradeId', 'form', 'thicknessIn', 'status'], _count: { _all: true }, _sum: { netWeightLb: true } }),
      prisma.coil.findMany({ where: { status: 'HOLD' }, include: { grade: true }, orderBy: { updatedAt: 'desc' }, take: 500 }),

      // Shipments by carrier and status (all time), and by status for today
      prisma.shipment.groupBy({ by: ['carrierName', 'status'], _count: { _all: true } }),
      prisma.shipment.groupBy({ by: ['status'], where: { createdAt: { gte: startOfDay } }, _count: { _all: true } }),

      // Dispatch operations per work center and status
      prisma.dispatchOperation.groupBy({ by: ['assignedWorkCenterId', 'status'], _count: { _all: true } }),

      // QC holds
      prisma.qCHold.findMany({
        where: { status: 'ACTIVE' },
        include: { coil: { include: { grade: true } } },
      }),

      // Recent material movements
      prisma.materialMovement.findMany({
        orderBy: { createdAt: 'desc' },
        take: 20,
        include: { coil: { include: { grade: true } } },
      }),
    ]);
    const totalJobs = jobStatusCounts.reduce((n, g) => n + g._count._all, 0);
    const gradeIds = [...new Set(coilGroups.map((g) => g.gradeId).filter(Boolean))];
    const grades = gradeIds.length ? await prisma.grade.findMany({ where: { id: { in: gradeIds } }, select: { id: true, code: true } }) : [];
    const gradeCode = new Map(grades.map((g) => [g.id, g.code]));
    const coilCount = (status) => coilGroups.filter((g) => !status || g.status === status).reduce((n, g) => n + g._count._all, 0);
    const shipmentCount = (groups, statuses) => groups.filter((g) => !statuses || statuses.includes(g.status)).reduce((n, g) => n + g._count._all, 0);
    const opCount = (workCenterId, statuses) => opGroups.filter((g) => g.assignedWorkCenterId === workCenterId && statuses.includes(g.status)).reduce((n, g) => n + g._count._all, 0);

    // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
    // 1. FLOW STATE — counts by job status pipeline
    // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
    const statusMap = {
      ORDERED: 0, SCHEDULED: 0, IN_PROCESS: 0, RUNNING: 0,
      PACKAGING: 0, WAITING_QC: 0, READY_TO_SHIP: 0, SHIPPED: 0,
      COMPLETED: 0,
    };
    jobStatusCounts.forEach(g => {
      if (statusMap[g.status] !== undefined) statusMap[g.status] = g._count._all;
    });

    const flowState = {
      ordered: statusMap.ORDERED,
      scheduled: statusMap.SCHEDULED,
      inProcess: statusMap.IN_PROCESS + statusMap.RUNNING,
      packaging: statusMap.PACKAGING + statusMap.WAITING_QC,
      readyToShip: statusMap.READY_TO_SHIP,
      shipped: statusMap.SHIPPED + statusMap.COMPLETED,
    };

    // Calculate day-over-day flow changes (use createdAt as proxy)
    const todayJobs = allJobs.filter(j => j.createdAt >= startOfDay);
    const flowChanges = {
      ordered: todayJobs.filter(j => j.status === 'ORDERED').length,
      scheduled: todayJobs.filter(j => j.status === 'SCHEDULED').length,
      inProcess: todayJobs.filter(j => ['IN_PROCESS', 'RUNNING'].includes(j.status)).length,
      packaging: todayJobs.filter(j => ['PACKAGING', 'WAITING_QC'].includes(j.status)).length,
      readyToShip: todayJobs.filter(j => j.status === 'READY_TO_SHIP').length,
      shipped: todayJobs.filter(j => ['SHIPPED', 'COMPLETED'].includes(j.status)).length,
    };

    // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
    // 2. PROMISE RISK — hot + at-risk jobs
    // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
    const activeJobs = allJobs.filter(j =>
      !['SHIPPED', 'COMPLETED', 'CANCELLED'].includes(j.status)
    );

    const hotJobs = [];
    const atRiskJobs = [];
    let safeCount = 0;
    const belowTarget = new Set();

    activeJobs.forEach(job => {
      const hrsLeft = hoursFromNow(job.scheduledEnd || job.dueDate);
      const customer = jobCustomerName(job);
      const entry = {
        id: job.jobNumber,
        customer,
        due: formatTimeRemaining(job.scheduledEnd || job.dueDate),
        status: job.status,
        risk: getRiskReason(job, hrsLeft),
      };
      // Whether expediting would still raise it (lib/jobPriority.js atRiskPriority).
      if ((Number(job.priority) || 3) < (atRiskPriority(promiseRisk(job, now)) || 0)) belowTarget.add(job.jobNumber);

      // The same rule decides what "Expedite all at-risk jobs" changes (lib/jobPriority.js promiseRisk).
      const risk = promiseRisk(job, now);
      if (risk === 'hot') {
        if (hrsLeft <= 0) entry.due = 'OVERDUE 🔥';
        hotJobs.push(entry);
      } else if (risk === 'atRisk') {
        atRiskJobs.push(entry);
      } else {
        safeCount++;
      }
    });

    // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
    // 3. WORK CENTER UTILIZATION — real machine data
    // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
    // Machine load is shown as counts, not percentages (owner, 2026-12-07: "Show honest counts"). Steps carry no time
    // estimates yet, so a utilization %, queue hours or a confidence figure would be made up. A machine is flagged as having
    // a long queue only against an online machine of the same kind at the same branch with a clearly shorter one.
    const LONG_QUEUE = 4;     // steps waiting before a queue counts as long
    const QUEUE_GAP = 3;      // how many fewer steps the other machine must have
    const loads = workCenters.map(wc => {
      const wcJobs = allJobs.filter(j => j.workCenterId === wc.id);
      const activeWcJobs = wcJobs.filter(j => ['IN_PROCESS', 'SCHEDULED', 'ORDERED'].includes(j.status));
      const hotCount = wcJobs.filter(j => {
        const h = hoursFromNow(j.scheduledEnd || j.dueDate);
        return h !== null && h <= 3 && !['SHIPPED', 'COMPLETED', 'CANCELLED'].includes(j.status);
      }).length;
      return {
        wc,
        // A step being worked is IN_PROCESS (lib/productionRules.js OPERATION_STATUSES); waiting ones are PENDING or SCHEDULED.
        running: opCount(wc.id, ['IN_PROCESS']),
        queued: opCount(wc.id, ['PENDING', 'SCHEDULED']),
        activeJobs: activeWcJobs.length,
        hotJobs: hotCount,
      };
    });
    const peersOf = (l) => loads.filter((o) => o !== l && o.wc.isActive !== false && o.wc.type && o.wc.type === l.wc.type && o.wc.locationId === l.wc.locationId);
    const wcUtilization = loads.map((l) => {
      const shorter = peersOf(l).filter((o) => o.queued <= l.queued - QUEUE_GAP).sort((a, b) => a.queued - b.queued);
      const longer = peersOf(l).some((o) => o.queued >= LONG_QUEUE && o.queued - l.queued >= QUEUE_GAP);
      let status = 'normal';
      if (l.wc.isActive === false) status = 'offline';
      else if (l.queued >= LONG_QUEUE && shorter.length) status = 'bottleneck';
      else if (longer) status = 'under';
      return {
        id: l.wc.code,
        name: l.wc.name,
        type: l.wc.type,
        stepsQueued: l.queued,
        stepsRunning: l.running,
        hotJobs: l.hotJobs,
        status,
        activeJobs: l.activeJobs,
        capabilities: l.wc.capabilities,
        shorterQueues: shorter.map((o) => ({ id: o.wc.code, stepsQueued: o.queued })),
      };
    });

    // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
    // 4. EXCEPTION FEED — real events from data
    // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
    const exceptions = [];

    // QC holds as exceptions
    qcHolds.forEach(hold => {
      exceptions.push({
        id: `qc-${hold.id}`,
        time: formatTimeSince(hold.createdAt),
        type: 'QC_HOLD',
        icon: '🟡',
        title: `${hold.coil?.coilNumber || 'Stock item'} - ${hold.holdType}`,
        eta: hold.holdReason || 'Under review',
        severity: 'warning',
      });
    });

    // Overdue jobs as exceptions
    allJobs.filter(j => {
      const h = hoursFromNow(j.scheduledEnd);
      return h !== null && h <= 0 && !['SHIPPED', 'COMPLETED', 'CANCELLED'].includes(j.status);
    }).forEach(j => {
      exceptions.push({
        id: `overdue-${j.id}`,
        time: formatTimeSince(j.scheduledEnd),
        type: 'OVERDUE',
        icon: '🔴',
        title: `${j.jobNumber} overdue - ${jobCustomerName(j)}`,
        eta: `${Math.abs(hoursFromNow(j.scheduledEnd))}h late`,
        severity: 'error',
      });
    });

    // Held coils as exceptions
    heldCoilRows.forEach(c => {
      exceptions.push({
        id: `hold-${c.id}`,
        time: formatTimeSince(c.updatedAt),
        type: 'MATERIAL_HOLD',
        icon: '⚠️',
        title: `${c.coilNumber} on hold - ${c.grade?.code || ''}`,
        eta: 'Review needed',
        severity: 'warning',
      });
    });

    // Sort by recency
    exceptions.sort((a, b) => {
      const timeA = parseTimeSince(a.time);
      const timeB = parseTimeSince(b.time);
      return timeA - timeB;
    });

    // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
    // 5. DAY COMPLETION FORECAST
    // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
    // Today's jobs as counts, not a probability (owner, 2026-12-07: "YES" to treating the day forecast like machine load).
    // The old figure started at 95% and took off fixed points per risk; nothing in it was measured.
    const dueOf = (j) => j.scheduledEnd || j.dueDate;
    const dueToday = activeJobs.filter(j => dueOf(j) && new Date(dueOf(j)) < endOfDay);
    const completedToday = allJobs.filter(j =>
      ['SHIPPED', 'COMPLETED'].includes(j.status) &&
      j.actualEnd && new Date(j.actualEnd) >= startOfDay
    ).length;
    const countIn = (statuses) => dueToday.filter(j => statuses.includes(j.status)).length;

    // What stands in the way today, as facts.
    const riskFactors = [];
    const bottleneckWcs = wcUtilization.filter(wc => wc.status === 'bottleneck');
    if (bottleneckWcs.length > 0) {
      riskFactors.push(`${bottleneckWcs.map(w => w.id).join(', ')} with a long queue while a machine of the same kind has a shorter one`);
    }
    if (hotJobs.length > 0) {
      riskFactors.push(`${hotJobs.length} job(s) overdue or due within 3 hours`);
    }
    if (qcHolds.length > 0) {
      riskFactors.push(`${qcHolds.length} QC hold(s) blocking progress`);
    }
    const heldCoils = coilCount('HOLD');
    if (heldCoils > 0) {
      riskFactors.push(`${heldCoils} stock item(s) on hold`);
    }

    const forecast = {
      dueToday: dueToday.length,
      overdue: dueToday.filter(j => new Date(dueOf(j)) < now).length,
      notStarted: countIn(['ORDERED', 'SCHEDULED']),
      inProcess: countIn(['IN_PROCESS']),
      inQualityOrPacking: countIn(['WAITING_QC', 'PACKAGING']),
      readyToShip: countIn(['READY_TO_SHIP']),
      onHold: countIn(['ON_HOLD']),
      completedToday,
      risks: riskFactors.length > 0 ? riskFactors : ['Nothing on hold, overdue or queued unevenly'],
    };

    // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
    // 6. AI RECOMMENDATIONS — generated from real data patterns
    // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
    const recommendations = [];
    let recPriority = 1;

    // Recommend alleviating bottlenecks
    // A long queue next to a shorter one of the same kind at the same branch: move waiting work across.
    bottleneckWcs.forEach(bwc => {
      const targets = bwc.shorterQueues || [];
      if (targets.length > 0) {
        recommendations.push({
          id: recPriority,
          priority: recPriority++,
          title: `Rebalance ${bwc.id} bottleneck`,
          action: `Move jobs to ${targets.map(u => u.id).join(', ')} (same kind, same location, shorter queue)`,
          why: `${bwc.id} (${bwc.name}) has ${bwc.stepsQueued} step${bwc.stepsQueued === 1 ? '' : 's'} waiting and ${bwc.stepsRunning} running. ${targets[0].id} has ${targets[0].stepsQueued} waiting.`,
          impact: `Up to 2 jobs' waiting steps move to ${targets[0].id}, so they can start sooner`,
        });
      }
    });

    // Recommend expediting every at-risk job still in production (owner, 2026-12-10: "WE NEED TO MAKE SURE ALL AT RISK
    // JOBS ARE EXPEDIDTED"). Until then only the first two hot jobs were offered, one at a time.
    // Only work still in production can be worked sooner: a job waiting for inspection, being packed or on hold is
    // not on the Shop Floor, so expediting it changes nothing there (owner, 2026-12-08: JS-00221 was expedited from
    // here while it sat in Waiting QC, and never showed on the Shop Floor).
    // A job already raised far enough (by the autopilot, or by hand) is not offered again.
    const toExpedite = [...hotJobs, ...atRiskJobs].filter((j) => EXPEDITE_SUGGESTED_FOR.includes(j.status) && belowTarget.has(j.id));
    if (toExpedite.length > 0) {
      const hotCount = toExpedite.filter((j) => hotJobs.includes(j)).length;
      const shown = toExpedite.slice(0, 12).map((j) => j.id).join(', ');
      recommendations.push({
        id: recPriority,
        priority: recPriority++,
        title: `Expedite all ${toExpedite.length} at-risk job${toExpedite.length === 1 ? '' : 's'}`,
        action: `Raise ${shown}${toExpedite.length > 12 ? ` and ${toExpedite.length - 12} more` : ''} on the Shop Floor`,
        why: `${hotCount} overdue or due within 3 hours, ${toExpedite.length - hotCount} due within 8 hours, all still in production.`,
        impact: 'Overdue and 3-hour jobs become HOT, the rest at least RUSH. No stage changes and no priority is lowered.',
        jobs: toExpedite.map((j) => j.id),
      });
    }

    // Material optimization
    const allocatedCoils = { length: coilCount('ALLOCATED') };
    if (allocatedCoils.length > 0) {
      recommendations.push({
        id: recPriority,
        priority: recPriority++,
        title: 'Review allocated material',
        action: `${allocatedCoils.length} stock item(s) allocated — verify assignment and release if orders changed`,
        why: 'Allocated material may be blocking availability for new incoming orders.',
        impact: 'Free up inventory, reduce lead time on new quotes',
      });
    }

    // If no recommendations from data, provide operational insights
    if (recommendations.length === 0) {
      recommendations.push({
        id: 1,
        priority: 1,
        title: 'Operations running smoothly',
        action: 'No immediate interventions needed. Consider reviewing upcoming schedule.',
        why: `All ${activeJobs.length} active jobs on track. No bottlenecks detected.`,
        impact: 'Nothing to change',
      });
    }

    // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
    // 7. STAGING & SHIPPING
    // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
    // A shipment that has left is IN_TRANSIT or DELIVERED (there is no SHIPPED shipment status).
    const SHIPPED_STATUSES = ['IN_TRANSIT', 'DELIVERED'];
    const readyToShipJobs = allJobs.filter(j => j.status === 'READY_TO_SHIP');
    const packagingJobs = allJobs.filter(j => ['PACKAGING', 'WAITING_QC'].includes(j.status));

    const todayShipments = { length: shipmentCount(todayShipmentGroups) };
    const shippedToday = { length: shipmentCount(todayShipmentGroups, SHIPPED_STATUSES) };
    const pendingShipments = { length: shipmentCount(shipmentGroups, ['PENDING', 'LOADING']) };

    // Group by carrier
    const carrierGroups = {};
    shipmentGroups.forEach(g => {
      const carrier = g.carrierName || 'Unassigned';
      if (!carrierGroups[carrier]) carrierGroups[carrier] = { total: 0, shipped: 0 };
      carrierGroups[carrier].total += g._count._all;
      if (SHIPPED_STATUSES.includes(g.status)) carrierGroups[carrier].shipped += g._count._all;
    });

    const staging = {
      readyToShip: readyToShipJobs.length,
      packaging: packagingJobs.length,
      pendingShipments: pendingShipments.length,
      total: readyToShipJobs.length + packagingJobs.length,
    };

    const dispatched = {
      total: shippedToday.length,
      byCarrier: carrierGroups,
      pendingPickup: pendingShipments.length,
    };

    const shippingData = {
      staging,
      dispatched,
      noCarrierCount: noCarrierOrders,
      totalShipmentsToday: todayShipments.length,
    };

    // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
    // 8. MATERIAL AVAILABILITY
    // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
    // Group coils by grade + form for availability analysis
    const materialGroups = {};
    coilGroups.forEach(g => {
      const key = `${gradeCode.get(g.gradeId) || 'UNK'}-${g.form}-${g.thicknessIn}"`;
      if (!materialGroups[key]) {
        materialGroups[key] = { available: 0, held: 0, allocated: 0, total: 0, totalWeight: 0 };
      }
      const n = g._count._all;
      materialGroups[key].total += n;
      materialGroups[key].totalWeight += parseFloat(g._sum.netWeightLb || 0);
      if (g.status === 'AVAILABLE') materialGroups[key].available += n;
      else if (g.status === 'HOLD') materialGroups[key].held += n;
      else if (g.status === 'ALLOCATED') materialGroups[key].allocated += n;
    });

    // Stockouts: materials with allocated or needed but none available
    const stockouts = Object.entries(materialGroups)
      .filter(([_, g]) => g.available === 0 && (g.allocated > 0 || g.held > 0))
      .map(([material, g]) => ({
        material,
        need: g.allocated + g.held,
        have: g.available,
        eta: g.held > 0 ? 'QC review pending' : 'Awaiting resupply',
      }));

    // Low stock: materials with low available count
    const lowStock = Object.entries(materialGroups)
      .filter(([_, g]) => g.available > 0 && g.available <= 2 && g.total > 1)
      .map(([material, g]) => ({
        material,
        stock: Math.round((g.available / Math.max(1, g.total)) * 100),
        status: g.allocated > 0 ? 'Partially allocated' : 'Low stock',
      }));

    // Inventory summary
    const totalWeightLb = coilGroups.reduce((sum, g) => sum + parseFloat(g._sum.netWeightLb || 0), 0);
    const availableCount = coilCount('AVAILABLE');

    const materialData = {
      stockouts,
      lowStock,
      inbound: recentMovements
        .filter(m => m.movementType === 'RECEIVE')
        .slice(0, 5)
        .map(m => ({
          id: m.id,
          source: 'Receiving',
          desc: `${m.coil?.grade?.code || ''} ${m.coil?.form || ''} ${m.qtyMoved} units`,
          eta: formatTimeSince(m.createdAt),
        })),
      summary: {
        totalCoils: coilCount(),
        available: availableCount,
        allocated: coilCount('ALLOCATED'),
        held: coilCount('HOLD'),
        totalWeightLb: Math.round(totalWeightLb),
      },
    };

    // ━━━━━━━━━━━━━━━━━━━━━━ RESPONSE ━━━━━━━━━━━━━━━━━━━━━━━━━━━━
    res.json({
      timestamp: now.toISOString(),
      flowState,
      flowChanges,
      promiseRisk: {
        hotJobs,
        atRiskJobs,
        safeCount,
      },
      workCenterUtilization: wcUtilization,
      exceptions,
      forecast,
      recommendations,
      shipping: shippingData,
      material: materialData,
      summary: {
        totalJobs,
        activeJobs: activeJobs.length,
        totalOrders,
        totalCoils: coilCount(),
        totalWorkCenters: workCenters.length,
        totalShipments: shipmentCount(shipmentGroups),
      },
    });
  } catch (error) {
    console.error('Ops Cockpit error:', error);
    res.status(500).json({ error: 'Failed to fetch ops cockpit data', details: error.message });
  }
});

// ── Helper functions ────────────────────────────────────────────────

function getRiskReason(job, hrsLeft) {
  if (hrsLeft !== null && hrsLeft <= 0) return 'Overdue';
  if (job.status === 'ORDERED') return 'Not yet scheduled';
  if (job.status === 'SCHEDULED') return 'Waiting to start';
  if (['WAITING_QC'].includes(job.status)) return 'QC review pending';
  if (hrsLeft !== null && hrsLeft <= 3) return 'Tight timeline';
  return 'Monitor';
}

function formatTimeSince(date) {
  if (!date) return 'Unknown';
  const diff = Date.now() - new Date(date).getTime();
  if (diff < 0) return 'Upcoming';
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}

function parseTimeSince(str) {
  if (!str) return Infinity;
  const match = str.match(/^(\d+)(m|h|d)/);
  if (!match) return 0;
  const val = parseInt(match[1]);
  if (match[2] === 'm') return val;
  if (match[2] === 'h') return val * 60;
  if (match[2] === 'd') return val * 1440;
  return 0;
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// RECOMMENDATION ACTION ENDPOINTS
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

// ── POST /api/ops-cockpit/recommendations/accept ────────────────────
router.post('/recommendations/accept', async (req, res) => {
  try {
    const { recommendation, modifications } = req.body;
    if (!recommendation) {
      return res.status(400).json({ error: 'Recommendation payload required' });
    }

    const actionToExecute = modifications?.action || recommendation.action;
    const results = [];

    // ── Execute real actions based on recommendation type ────────
    if (recommendation.title?.includes('bottleneck') || recommendation.title?.includes('Rebalance')) {
      // Rebalance: the waiting work at the busy machine moves to the target, on the Shop Floor too (lib/queueMoves.js).
      const wcCodeMatch = recommendation.title.match(/(?:Rebalance\s+)(\S+)/);
      // The action as the person left it: "Accept with modifications" can name another target, and that is the one used.
      const targetCodes = String(actionToExecute || '').match(/Move jobs to (.+?) \(/)?.[1]?.split(', ') || [];
      if (wcCodeMatch && targetCodes.length > 0) {
        results.push(...await rebalance(prisma, { fromCode: wcCodeMatch[1], toCode: targetCodes[0] }));
      }
    } else if (/^Expedite all\b/.test(recommendation.title || '')) {
      // Every at-risk job still in production, as the database has them now (not the list the page was showing).
      results.push(...await expediteAtRiskJobs(prisma, new Date(), { userId: req.user?.id || null }));
    } else if (recommendation.title?.includes('Expedite')) {
      // Expedite: bump priority of the specific job
      const jobMatch = recommendation.title.match(JOB_NUMBER_PATTERN);
      if (jobMatch) {
        const job = await prisma.job.findFirst({ where: { jobNumber: jobMatch[0] }, select: { id: true } });
        // Only the priority changes, on the job and on its plan (the Shop Floor queues by the plan's priority).
        // The job's stage never changes here (lib/jobPriority.js).
        if (job) results.push(await prisma.$transaction((tx) => expediteJobTx(tx, job.id)));
      }
    } else if (recommendation.title?.includes('allocated material') || recommendation.title?.includes('Review allocated')) {
      // Review allocated: gather allocation details for the operator
      const allocatedCoils = await prisma.coil.findMany({
        where: { status: 'ALLOCATED' },
        include: { grade: true, location: true },
      });
      results.push({
        action: 'review_flagged',
        coilCount: allocatedCoils.length,
        coils: allocatedCoils.map(c => ({
          coilNumber: c.coilNumber,
          grade: c.grade?.code,
          location: c.location?.name,
          weight: c.netWeightLb,
        })),
      });
    }

    // Log to AuditLog
    await prisma.auditLog.create({
      data: {
        category: 'WORKFLOW',
        eventType: 'AI_RECOMMENDATION_ACCEPTED',
        severity: 'INFO',
        userId: req.user?.id || null,
        resourceType: 'RECOMMENDATION',
        resourceId: String(recommendation.id),
        action: 'ACCEPT',
        details: {
          recommendation,
          modifications: modifications || null,
          executedAction: actionToExecute,
          results,
          timestamp: new Date().toISOString(),
        },
      },
    });

    // The answer says what really changed: a recommendation that changed nothing is not reported as executed.
    const changed = results.filter((r) => ['reassigned', 'expedited', 'review_flagged'].includes(r.action));
    const refused = results.filter((r) => r.reason).map((r) => r.reason);
    res.json({
      success: true,
      changedCount: changed.length,
      message: changed.length
        ? `Recommendation "${recommendation.title}" accepted: ${changed.map((r) => r.action === 'reassigned' ? `${r.jobNumber} moved to ${r.to}` : r.action === 'expedited' ? `${r.jobNumber} ${r.alreadyAt || r.alreadyHot ? 'already' : 'now'} ${dispatchPriorityFor(r.newPriority)}` : `${r.coilCount} allocated stock item(s) listed for review`).join('; ')}`
        : `Recommendation "${recommendation.title}" noted. Nothing was changed${refused.length ? `: ${[...new Set(refused)].join('; ')}` : ''}.`,
      results,
      executedAction: actionToExecute,
    });
  } catch (error) {
    console.error('Accept recommendation error:', error);
    res.status(500).json({ error: 'Failed to accept recommendation', details: error.message });
  }
});

// ── POST /api/ops-cockpit/recommendations/dismiss ───────────────────
router.post('/recommendations/dismiss', async (req, res) => {
  try {
    const { recommendation, reason } = req.body;
    if (!recommendation) {
      return res.status(400).json({ error: 'Recommendation payload required' });
    }


    // Log dismissal
    await prisma.auditLog.create({
      data: {
        category: 'WORKFLOW',
        eventType: 'AI_RECOMMENDATION_DISMISSED',
        severity: 'INFO',
        userId: req.user?.id || null,
        resourceType: 'RECOMMENDATION',
        resourceId: String(recommendation.id),
        action: 'DISMISS',
        details: {
          recommendation,
          dismissReason: reason || 'User dismissed without reason',
          timestamp: new Date().toISOString(),
        },
      },
    });

    res.json({
      success: true,
      message: `Recommendation "${recommendation.title}" dismissed`,
    });
  } catch (error) {
    console.error('Dismiss recommendation error:', error);
    res.status(500).json({ error: 'Failed to dismiss recommendation', details: error.message });
  }
});

// ── POST /api/ops-cockpit/recommendations/explain ───────────────────
router.post('/recommendations/explain', async (req, res) => {
  try {
    const { recommendation } = req.body;
    if (!recommendation) {
      return res.status(400).json({ error: 'Recommendation payload required' });
    }

    // Gather additional context for the AI explanation
    const [
      jobCount,
      wcCount,
      recentAuditLogs,
    ] = await Promise.all([
      prisma.job.count({ where: { status: { notIn: ['SHIPPED', 'COMPLETED', 'CANCELLED'] } } }),
      prisma.workCenter.count(),
      prisma.auditLog.findMany({
        where: {
          category: 'WORKFLOW',
          eventType: { startsWith: 'AI_RECOMMENDATION' },
        },
        orderBy: { timestamp: 'desc' },
        take: 5,
      }),
    ]);

    const systemPrompt = `You are an operations intelligence assistant for a steel service center (SteelWise). 
You provide deep explanations of AI-generated operational recommendations. 
Be specific, quantitative, and reference real operational concepts (throughput, cycle time, WIP, queue depth, OTD%).
Keep responses under 300 words. Use bullet points for clarity.`;

    const userPrompt = `Provide a detailed explanation for this AI recommendation:

**Recommendation:** ${recommendation.title}
**Suggested Action:** ${recommendation.action}
**Initial Rationale:** ${recommendation.why}
**Expected Impact:** ${recommendation.impact}

**Current Context:**
- Active jobs in system: ${jobCount}
- Work centers available: ${wcCount}
- Recent AI actions taken: ${recentAuditLogs.length}

Please explain:
1. **Root Cause** — What operational condition triggered this recommendation
2. **Mechanics** — How exactly the suggested action would fix the problem
3. **Risk Assessment** — What could go wrong if action is taken vs. not taken
4. **Expected Timeline** — When the impact would be visible
5. **Alternative Approaches** — Other options the operator could consider`;

    let explanation;
    try {
      const aiResponse = await aiService.getChatCompletion({
        provider: 'auto',
        task: 'analysis',
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
        config: { temperature: 0.4, maxTokens: 800 },
      });
      explanation = aiResponse.content;
    } catch (aiError) {
      console.warn('AI explain fallback - no AI provider:', aiError.message);
      // Fallback: generate a structured explanation from the data we have
      explanation = generateFallbackExplanation(recommendation, jobCount, wcCount);
    }

    // Log the explain action
    await prisma.auditLog.create({
      data: {
        category: 'WORKFLOW',
        eventType: 'AI_RECOMMENDATION_EXPLAINED',
        severity: 'INFO',
        userId: req.user?.id || null,
        resourceType: 'RECOMMENDATION',
        resourceId: String(recommendation.id),
        action: 'EXPLAIN',
        details: {
          recommendation: recommendation.title,
          timestamp: new Date().toISOString(),
        },
      },
    });

    res.json({
      success: true,
      explanation,
      recommendation: recommendation.title,
    });
  } catch (error) {
    console.error('Explain recommendation error:', error);
    res.status(500).json({ error: 'Failed to generate explanation', details: error.message });
  }
});

// ── GET /api/ops-cockpit/recommendations/history ────────────────────
router.get('/recommendations/history', async (req, res) => {
  try {
    const history = await prisma.auditLog.findMany({
      where: {
        category: 'WORKFLOW',
        eventType: { startsWith: 'AI_RECOMMENDATION' },
      },
      orderBy: { timestamp: 'desc' },
      take: 50,
    });

    res.json({
      history: history.map(h => ({
        id: h.id,
        eventType: h.eventType,
        resourceId: h.resourceId,
        action: h.action,
        details: h.details,
        timestamp: h.timestamp,
      })),
      totalActions: history.length,
    });
  } catch (error) {
    console.error('Recommendation history error:', error);
    res.status(500).json({ error: 'Failed to fetch recommendation history' });
  }
});

// ── Helper: fallback explanation when no AI provider available ───────
function generateFallbackExplanation(rec, jobCount, wcCount) {
  return `## Detailed Analysis: ${rec.title}

**Root Cause:**
This recommendation was triggered by analyzing real-time operational data across ${jobCount} active jobs and ${wcCount} work centers. ${rec.why}

**How It Works:**
${rec.action}. This action directly addresses the identified bottleneck or risk by redistributing workload or adjusting priorities to optimize throughput.

**Risk Assessment:**
- **If accepted:** ${rec.impact}.
- **If ignored:** The current condition may worsen, potentially affecting on-time delivery (OTD) metrics and increasing WIP.

**Expected Timeline:**
Impact should be visible within 1-2 hours of execution as queue depths adjust and jobs flow through the updated routing.

**Alternatives:**
- Manual review and selective job reassignment
- Temporary overtime authorization for the constrained resource
- Customer communication to renegotiate delivery windows for lower-priority jobs`;
}

export default router;
