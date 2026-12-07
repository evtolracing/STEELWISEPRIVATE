/**
 * Named settings documents stored in AppSetting. Each key has a default, so a
 * fresh database behaves sensibly before anyone saves a value.
 */
import prisma from './db.js';
import { TIME_FACTOR_KEY, TIME_FACTOR_DEFAULTS } from './processingTimeFactors.js';

export const SETTING_DEFAULTS = {
  'online.checkoutRules': {
    autoApproveThreshold: 5000,
    requireQuoteAbove: 25000,
    maxLinesPerOrder: 50,
    allowGuestCheckout: false,
    defaultPriority: 'STANDARD',
    defaultOwnership: 'HOUSE',
    enableBackorder: true,
  },
  // Cut-off rules for each real branch, keyed by location id (lib/cutoffRules.js). Empty until the owner sets them.
  'online.cutoffRules': {},
  'online.allowedProcesses': {
    METALS: ['SAW-CUT', 'SHEAR', 'PLASMA', 'DRILL', 'DEBURR'],
    PLASTICS: ['PLAS-SAW', 'PLAS-ROUTE'],
    SUPPLIES: [],
    OUTLET: [],
  },
  'demandShaping.config': {
    // Branch load is worked out from the plan (lib/branchLoad.js), never saved here.
    highLoadThreshold: 0.8,
    // An accepted tip takes its percentage off the order's prices (lib/demandDiscounts.js); all tips on one
    // order together take no more than this.
    maxCombinedPct: 10,
    dateShiftDiscounts: [
      { daysLater: 1, pct: 2, label: '+1 day' },
      { daysLater: 2, pct: 4, label: '+2 days' },
      { daysLater: 3, pct: 5, label: '+3 days' },
      { daysLater: 5, pct: 7, label: '+5 days' },
    ],
    // Moving from rush is suggested with no discount: the owner decided on 2026-12-07 that rush is not charged
    // extra today. A discount is given only when discountPct is set here (the old pctOff is not read).
    nonRushSavings: {
      RUSH: { downTo: 'STANDARD', discountPct: 0, label: 'Rush → Standard' },
      HOT: { downTo: 'STANDARD', discountPct: 0, label: 'Hot → Standard' },
      EMERGENCY: { downTo: 'RUSH', discountPct: 0, label: 'Emergency → Rush' },
    },
    // Offered only when the plan shows the window is under the busy threshold at the branch.
    offPeakWindows: [
      { pctOff: 3, daysOut: 5, days: 2 },
      { pctOff: 5, daysOut: 8, days: 1 },
    ],
  },
  'metrics.slaTargets': {
    QUOTE_TO_ORDER: { target: 48, warning: 36, unit: 'hours' },
    ONLINE_TO_CSR: { target: 2, warning: 1.5, unit: 'hours' },
    ORDER_TO_SCHEDULED: { target: 24, warning: 16, unit: 'hours' },
    SCHEDULED_TO_SHIP: { target: 72, warning: 48, unit: 'hours' },
    END_TO_END: { target: 120, warning: 96, unit: 'hours' },
  },
  // Shop-floor rules that are the owner's to set. stepsInOrder: a step cannot start until the steps before it are finished.
  // The owner chose planned order on 2026-11-15.
  // longEntryHours: a clock running longer than this is listed for the supervisor to check (it is a list, not a stop).
  'production.rules': { stepsInOrder: true, longEntryHours: 12 },
  // Material, thickness and tolerance factors for processing time estimates (lib/processingTimeFactors.js).
  [TIME_FACTOR_KEY]: TIME_FACTOR_DEFAULTS,
};

export async function getSetting(key) {
  const row = await prisma.appSetting.findUnique({ where: { key } });
  return row ? row.value : SETTING_DEFAULTS[key];
}

export async function putSetting(key, value) {
  const row = await prisma.appSetting.upsert({ where: { key }, update: { value }, create: { key, value } });
  return row.value;
}
