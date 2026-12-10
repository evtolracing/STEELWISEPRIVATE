/**
 * Express App - Separated from server startup for Vercel serverless compatibility
 * This file creates and configures the Express app WITHOUT calling app.listen()
 */
import { stockCostGuard } from './lib/costView.js';
import { invoiceDetailGuard } from './lib/invoiceView.js';
import integrationRoutes, { scheduledRun } from './routes/integrations.js';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { SharedRateStore } from './lib/rateWindow.js';
import dotenv from 'dotenv';

// Routes
import authRoutes from './routes/auth.js';
import userRoutes from './routes/users.js';
import roleRoutes from './routes/roles.js';
import userAccessRoutes from './routes/userAccess.js';
import gradeRoutes from './routes/grades.js';
import productRoutes from './routes/products.js';
import heatRoutes from './routes/heats.js';
import coilRoutes from './routes/coils.js';
import inventoryRoutes from './routes/inventory.js';
import orderRoutes from './routes/orders.js';
import purchaseOrderRoutes from './routes/purchaseOrders.js';
import workOrderRoutes from './routes/workOrders.js';
import shipmentRoutes from './routes/shipments.js';
import freightRoutes from './routes/freight.js';
import invoiceRoutes from './routes/invoices.js';
import ledgerRoutes from './routes/ledger.js';
import quickSaleRoutes from './routes/quickSale.js';
import returnRoutes from './routes/returns.js';
import creditRequestRoutes from './routes/creditRequests.js';
import taxRateRoutes from './routes/taxRates.js';
import adminLocationRoutes from './routes/adminLocations.js';
import overrideRoutes from './routes/overrides.js';
import salesDashboardRoutes from './routes/salesDashboard.js';
import dashboardRoutes from './routes/dashboard.js';
import customerRoutes from './routes/customers.js';
import rfqRoutes from './routes/rfqs.js';
import quoteRoutes from './routes/quotes.js';
import workCenterRoutes from './routes/workCenters.js';
import jobRoutes from './routes/jobs.js';
import documentRoutes from './routes/documents.js';
import posRoutes from './routes/pos.js';
import aiRoutes from './routes/ai.js';
import inventoryV1Routes from './routes/inventoryV1.js';
import bomV1Routes from './routes/bomV1.js';
import optimizationV1Routes from './routes/optimizationV1.js';
import analyticsV1Routes from './routes/analyticsV1.js';
import shippingV1Routes from './routes/shippingV1.js';
import eventsV1Routes from './routes/eventsV1.js';
import intakePricingRoutes from './routes/intakePricing.js';
import intakeProcessingRoutes from './routes/intakeProcessing.js';
import onlineOrderRoutes from './routes/onlineOrders.js';
import remnantRoutes from './routes/remnants.js';
import ecomRoutes, { adminCatalogRouter } from './routes/ecom.js';
import { enterpriseRouter, myOrdersRouter } from './routes/portal.js';
import processingRecipeRoutes from './routes/processingRecipes.js';
import { apiGate } from './middleware/apiGate.js';
import { requestKeys } from './middleware/requestKeys.js';
import { safeErrors, pagingGuard } from './middleware/safeErrors.js';
import { requestLog } from './middleware/requestLog.js';
import onlineSettingsRoutes from './routes/onlineSettings.js';
import demandShapingRoutes from './routes/demandShaping.js';
import compressionMetricsRoutes from './routes/compressionMetrics.js';
import dispatchRoutes from './routes/dispatchRoutes.js';
import masterScheduleRoutes from './routes/masterScheduleRoutes.js';
import operationsRoutes from './routes/operationsRoutes.js';
import orderHubRoutes from './routes/orderHubRoutes.js';
import aiOrderHubRoutes from './routes/aiOrderHubRoutes.js';
import ingestRoutes from './routes/ingestRoutes.js';
import stopWorkRoutes from './routes/stopWork.js';
import safetyRoutes from './routes/safety.js';
import intakeOrderRoutes from './routes/intakeOrders.js';
import orderQueueRoutes from './routes/orderQueue.js';
import salesRoutes from './routes/salesRoutes.js';
import executiveRoutes from './routes/executive.js';
import adminRoutes from './routes/admin.js';
import dropTagRoutes from './routes/dropTagRoutes.js';
import staffRoutes from './routes/staff.js';
import qcRoutes from './routes/qcRoutes.js';
import supplierQualityRoutes from './routes/supplierQuality.js';
import customerQualityRoutes from './routes/customerQuality.js';
import productionQualityRoutes from './routes/productionQuality.js';
import materialTrackingRoutes from './routes/materialTrackingRoutes.js';
import partnerAuthRoutes from './routes/partner/partnerAuthRoutes.js';
import partnerCustomerRoutes from './routes/partner/customerRoutes.js';
import partnerSupplierRoutes from './routes/partner/supplierRoutes.js';
import partnerCarrierRoutes from './routes/partner/carrierRoutes.js';
import partnerWebhookRoutes from './routes/partner/webhookRoutes.js';
import partnerAdminRoutes from './routes/partner/adminRoutes.js';
import maintenanceOrderRoutes from './routes/maintenanceOrders.js';
import assetRoutes from './routes/assets.js';
import trainingRoutes from './routes/training.js';
import contractorRoutes from './routes/contractors.js';
import maintenanceRoutes from './routes/maintenance.js';
import specRoutes from './routes/specInheritance.js';
import ttsRoutes from './routes/tts.js';
import aiAssistantRoutes from './routes/aiAssistant.js';
import opsCockpitRoutes from './routes/opsCockpit.js';
import printQueueRoutes from './routes/printQueue.js';
import prisma from './lib/db.js';
import config from './config/index.js';
import { clientErrorAnswer } from './lib/errorAnswer.js';
import { useSeriesCounter } from './lib/numbering.js';
import { dbSeriesCounter } from './lib/seriesCounter.js';

dotenv.config();

// Document numbers come from the database counter, not from counting rows (Phase 11, Z-003).
useSeriesCounter(dbSeriesCounter);

const app = express();
export { prisma };

// Behind Vercel / Nginx: trust the first proxy so client IPs are correct
app.set('trust proxy', 1);
app.disable('x-powered-by');

// Request id and one log line per request, before anything can refuse it.
app.use(requestLog);

// Security headers. Cross-origin resource policy is relaxed so the frontend
// can load uploaded files when it runs on a different origin.
app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));

// A zero byte in an address is never a real id or search word, and the database refuses to store or
// compare one. It is the caller's mistake, answered as one here instead of as a server error further in
// (Phase 12, AA-005).
app.use((req, res, next) => {
  if (/%00|\0/i.test(req.originalUrl || req.url || '')) return res.status(400).json({ error: 'That address is not valid.' });
  next();
});

// CORS: an explicit allowlist from CORS_ORIGIN. Without one, production only
// accepts same-origin requests (the frontend and API share a domain on
// Vercel) and development accepts any origin.
app.use(cors({
  origin: config.corsOrigins.length > 0 ? config.corsOrigins : !config.isProduction,
  credentials: true,
}));

app.use(express.json({ limit: config.jsonBodyLimit }));
app.use(express.urlencoded({ extended: true, limit: config.jsonBodyLimit }));

// Rate limits. The general limit is per IP and generous because many staff at
// one location can share an IP; each server copy keeps its own count of it, because a
// database write on every request would cost more than the limit protects. The limits that
// guard sign-in and the partner API are counted in the database, once for all copies
// (src/lib/rateWindow.js, E-014, Z-007).
app.use('/api', rateLimit({
  windowMs: config.rateLimit.windowMs,
  limit: config.rateLimit.max,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Too many requests, please slow down' },
}));

app.use('/api/auth/login', rateLimit({
  windowMs: config.rateLimit.loginWindowMs,
  limit: config.rateLimit.loginMax,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => `${req.ip}:${String(req.body?.email || '').toLowerCase()}`,
  // Counted in the database, so the limit is one limit for all server copies (E-014).
  store: new SharedRateStore('login'),
  message: { error: 'Too many login attempts, please try again later' },
}));

// Uploaded files are never served by their address (Y-005, B-021). Every file is read through
// GET /api/documents/:id/download, which needs a signed-in user and sends it as an attachment.

// Health check
// Health check, including whether the database answers. Returns 503 when the
// database is configured but unreachable. Error details stay in the logs.
app.get('/api/health', async (req, res) => {
  const timestamp = new Date().toISOString();

  if (!prisma) {
    return res.status(503).json({ status: 'degraded', database: 'not configured', timestamp });
  }

  const started = Date.now();
  try {
    await Promise.race([
      prisma.$queryRaw`SELECT 1`,
      new Promise((_, reject) => setTimeout(() => reject(new Error('Database check timed out')), 5000)),
    ]);
    res.json({ status: 'ok', database: 'connected', databaseLatencyMs: Date.now() - started, timestamp, uptimeSeconds: Math.round(process.uptime()), ...(process.env.VERCEL_GIT_COMMIT_SHA && { version: process.env.VERCEL_GIT_COMMIT_SHA.slice(0, 7) }) });
  } catch (error) {
    console.error('Health check database error:', error.message);
    res.status(503).json({ status: 'degraded', database: 'unreachable', timestamp });
  }
});

// Liveness: the process answers. No database call, so a host restarts only a process that is truly stuck.
app.get('/api/health/live', (req, res) => res.json({ status: 'ok' }));

// Readiness (Y-010): can this server do its work? The database answers and the checks that guard stock
// and money pass. It says which checks fail, by name only: counts and details are for administrators
// (GET /api/admin/integrations/checks). 503 when the database does not answer; 200 with
// "attention" when the server can work but something needs a person.
// The answer is kept for READY_CACHE_MS (default 30 s): the route needs no sign-in, and each run reads
// whole tables, so a flood of calls must not become a flood of database work (Y-014).
const READY_CACHE_MS = Number(process.env.READY_CACHE_MS ?? 30000);
let readyCache = null;
async function readiness() {
  if (readyCache && Date.now() - readyCache.at < READY_CACHE_MS) return readyCache.value;
  const value = (async () => { const { systemChecks } = await import('./lib/opsChecks.js'); return systemChecks(); })();
  readyCache = { at: Date.now(), value };
  value.catch(() => { readyCache = null; });
  return value;
}
app.get('/api/health/ready', async (req, res) => {
  try {
    const r = await readiness();
    const db = r.checks.find((c) => c.key === 'database');
    const failing = r.checks.filter((c) => !c.ok).map((c) => c.key);
    res.status(db?.ok ? 200 : 503).json({ status: !db?.ok ? 'not ready' : failing.length ? 'attention' : 'ready', failing, timestamp: r.at });
  } catch {
    res.status(503).json({ status: 'not ready', failing: ['checks could not run'], timestamp: new Date().toISOString() });
  }
});

// The scheduler's address. It carries no user and proves itself with a shared secret.
app.all('/api/internal/tasks/run', (req, res, next) => (['GET', 'POST'].includes(req.method) ? scheduledRun(req, res) : next()));

// Database and server internals never go out in an error reply.
app.use('/api', safeErrors, pagingGuard);

// Every API route below needs a signed-in user unless apiGate lists it as public.
app.use('/api', apiGate);
// Duplicate-request protection for requests that carry an Idempotency-Key (C-006).
app.use('/api', requestKeys);
// Stock cost leaves only to the roles that manage it, whatever route carries the stock item (N-020).
app.use('/api', stockCostGuard);
// Invoice amounts and payments leave only to the roles that read invoices (F-009).
app.use('/api', invoiceDetailGuard);

// API Routes
app.use('/api/auth', authRoutes);
app.use('/api/users/roles', roleRoutes);
app.use('/api/users', userAccessRoutes);
app.use('/api/users', userRoutes);
app.use('/api/grades', gradeRoutes);
app.use('/api/products', productRoutes);
app.use('/api/heats', heatRoutes);
app.use('/api/coils', coilRoutes);
app.use('/api/inventory', inventoryRoutes);
app.use('/api/orders/intake', intakeOrderRoutes);
app.use('/api/orders/queue', orderQueueRoutes);
app.use('/api/orders/online', onlineOrderRoutes);
app.use('/api/remnants', remnantRoutes);
app.use('/api/ecom/my-orders', myOrdersRouter);
app.use('/api/ecom', ecomRoutes);
app.use('/api/enterprise', enterpriseRouter);
app.use('/api/processing-recipes', processingRecipeRoutes);
app.use('/api/demand-shaping', demandShapingRoutes);
app.use('/api/metrics/compression', compressionMetricsRoutes);
app.use('/api/pricing', intakePricingRoutes);
app.use('/api/processing', intakeProcessingRoutes);
app.use('/api/orders', orderRoutes);
app.use('/api/purchase-orders', purchaseOrderRoutes);
app.use('/api/work-orders', workOrderRoutes);
app.use('/api/shipments/freight', freightRoutes);
app.use('/api/shipments', shipmentRoutes);
app.use('/api/invoices', invoiceRoutes);
app.use('/api/ledger', ledgerRoutes);
app.use('/api/returns/credit-requests', creditRequestRoutes);
app.use('/api/returns', returnRoutes);
app.use('/api/tax-rates', taxRateRoutes);
app.use('/api/overrides', overrideRoutes);
app.use('/api/sales-dashboard', salesDashboardRoutes);
app.use('/api/dashboard', dashboardRoutes);
app.use('/api/customers', customerRoutes);
app.use('/api/rfqs', rfqRoutes);
app.use('/api/quotes', quoteRoutes);
app.use('/api/work-centers', workCenterRoutes);
app.use('/api/jobs', jobRoutes);
app.use('/api/documents', documentRoutes);
app.use('/api/pos/quick-sale', quickSaleRoutes);
app.use('/api/pos', posRoutes);
app.use('/api/ai', aiRoutes);
app.use('/api/ai/tts', ttsRoutes);
app.use('/api/ai/assistant', aiAssistantRoutes);
app.use('/api/v1/inventory', inventoryV1Routes);
app.use('/api/v1/bom', bomV1Routes);
app.use('/api/v1/ai/work-order-optimize', optimizationV1Routes);
app.use('/api/v1/analytics', analyticsV1Routes);
app.use('/api/v1/shipping', shippingV1Routes);
app.use('/api/v1/shipments', shippingV1Routes);
app.use('/api/v1/events', eventsV1Routes);
app.use('/api/v1/jobs', jobRoutes);
app.use('/api/v1/work-centers', workCenterRoutes);
// The master schedule, manager overrides and the Autopilot switches (2026-12-09), under the dispatch permission.
app.use('/api/v1/dispatch', masterScheduleRoutes);
app.use('/api/v1/dispatch', dispatchRoutes);
app.use('/api/v1/operations', operationsRoutes);

// OrderHub - Unified Order Pipeline
app.use('/api/v1', orderHubRoutes);
app.use('/api/v1/ai', aiOrderHubRoutes);
app.use('/api/v1/ingest', ingestRoutes);

// Safety Module
app.use('/api/safety/stop-work', stopWorkRoutes);
// Incidents, inspections, permits, observations, corrective actions, training and the dashboard (after stop-work).
app.use('/api/safety', safetyRoutes);

// Sales & Pricing Intelligence
app.use('/api/sales', salesRoutes);

// Executive Ops Cockpit
app.use('/api/executive', executiveRoutes);
app.use('/api/admin/catalog', adminCatalogRouter);
app.use('/api/admin/online-settings', onlineSettingsRoutes);
app.use('/api/admin/integrations', integrationRoutes);
app.use('/api/admin/locations', adminLocationRoutes);
app.use('/api/admin', adminRoutes);

// Drop Tag Engine
app.use('/api/drop-tags', dropTagRoutes);

// Staff & Operator Management
app.use('/api/staff', staffRoutes);

// QC Inspection
app.use('/api/qc', qcRoutes);
// Supplier quality (suppliers, incoming inspections, nonconformances, SCARs, scorecards) and customer quality (claims, CARs).
app.use('/api/supplier-quality', supplierQualityRoutes);
app.use('/api/customer-quality', customerQualityRoutes);

// Production quality: inspection plans, in-process inspections, NCRs, SPC, traceability
app.use('/api/production-quality', productionQualityRoutes);

// Material Tracking
app.use('/api/material-tracking', materialTrackingRoutes);

// Maintenance Work Orders
app.use('/api/maintenance-orders', maintenanceOrderRoutes);

// Asset Registry
app.use('/api/assets', assetRoutes);

// People and assets: training records, contractors and visitors, preventive maintenance and spare parts
app.use('/api/training', trainingRoutes);
app.use('/api/contractors', contractorRoutes);
app.use('/api/maintenance', maintenanceRoutes);

// Spec Inheritance
app.use('/api/specs', specRoutes);

// Ops Cockpit
app.use('/api/ops-cockpit', opsCockpitRoutes);

// Print Queue
app.use('/api/print-queue', printQueueRoutes);

// Partner API
app.use('/api/v1/partner/auth', partnerAuthRoutes);
app.use('/api/v1/partner/customer', partnerCustomerRoutes);
app.use('/api/v1/partner/supplier', partnerSupplierRoutes);
app.use('/api/v1/partner/carrier', partnerCarrierRoutes);
app.use('/api/v1/partner/webhooks', partnerWebhookRoutes);
app.use('/api/v1/admin/partners', partnerAdminRoutes);

// Error handler
app.use((err, req, res, next) => {
  const known = clientErrorAnswer(err, req.id);
  if (known) return res.status(known.status).json(known.body);
  console.error(JSON.stringify({ t: new Date().toISOString(), level: 'error', msg: 'unhandled', id: req.id, method: req.method, path: (req.originalUrl || '').split('?')[0] }), err.stack || err);
  if (res.headersSent) return next(err);
  res.status(500).json({ error: 'Internal server error', requestId: req.id });
});

export default app;
