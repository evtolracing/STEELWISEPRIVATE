-- People and assets data pack: training records, contractors and visitors, preventive maintenance,
-- spare parts and 90 days of maintenance history for the branches' machines.
--
--   psql "$DATABASE_URL" -f src/backend/prisma/data-pack/people-assets.sql
--
-- It needs database update 20261201030000_people_assets. It runs as one transaction and can be run
-- again: every row has a fixed id starting with 'pa-', so a second run adds and changes nothing.
-- Undo with remove-people-assets.sql. Nothing that was already in the database is changed, except
-- that the document counters for maintenance orders, visitor badges and visit numbers are moved past
-- the numbers used here, so the next number the system hands out is not one of them.
--
-- What it looks up rather than invents:
--   branches   the real branches (codes CT, JX, BC, PV, L2) when they are on file; otherwise the five
--              locations with the most machines
--   machines   every switched-on work center at those branches becomes an asset (unless it already
--              has one); each branch also gets two forklifts, an overhead crane and an air compressor
--   people     the staff logins on file (customers excluded), plus 18 shop-floor operators added here
--   tenant     the company of the first administrator login
-- Dates are counted back from the day it is run.

BEGIN;

DO $pa_check$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'ContractorInvitation') THEN
    RAISE EXCEPTION 'Apply database update 20261201030000_people_assets first.';
  END IF;
END
$pa_check$;

CREATE TEMP TABLE _pa_ctx ON COMMIT DROP AS
SELECT
  (SELECT "organizationId" FROM "User" WHERE role IN ('SUPER_ADMIN', 'TENANT_OWNER', 'ADMIN') AND "isActive" ORDER BY "createdAt" LIMIT 1) AS tenant,
  COALESCE((SELECT id FROM "User" WHERE role IN ('SUPER_ADMIN', 'TENANT_OWNER', 'ADMIN') AND "isActive" ORDER BY "createdAt" LIMIT 1),
           (SELECT id FROM "User" WHERE "isActive" AND "customerId" IS NULL ORDER BY "createdAt" LIMIT 1)) AS admin_id,
  date_trunc('day', now())::timestamp AS today,
  to_char(now(), 'YYYY') AS yr;

-- ── Branches ───────────────────────────────────────────────────────────────────────────────────
CREATE TEMP TABLE _pa_site ON COMMIT DROP AS
SELECT l.id, l.code, l.name, row_number() OVER (ORDER BY l.code) AS n
FROM "Location" l WHERE l."isActive" AND l.code IN ('CT', 'JX', 'BC', 'PV', 'L2');
INSERT INTO _pa_site
SELECT x.id, x.code, x.name, row_number() OVER (ORDER BY x.cnt DESC, x.code)
FROM (SELECT l.id, l.code, l.name, count(w.id) AS cnt FROM "Location" l JOIN "WorkCenter" w ON w."locationId" = l.id AND w."isActive"
      WHERE l."isActive" GROUP BY l.id, l.code, l.name ORDER BY count(w.id) DESC, l.code LIMIT 5) x
WHERE NOT EXISTS (SELECT 1 FROM _pa_site);
-- A short code for asset numbers, whatever the branch codes are.
ALTER TABLE _pa_site ADD COLUMN tag text;
UPDATE _pa_site SET tag = CASE WHEN length(code) <= 3 THEN code ELSE 'B' || n END;

-- ── Asset types ────────────────────────────────────────────────────────────────────────────────
INSERT INTO "AssetType" (id, code, name, category, "defaultCriticality", "defaultPMIntervalDays", "defaultPMIntervalHours", "isActive", "createdAt", "updatedAt")
VALUES
 ('pa-at-saw', 'SAW', 'Saw', 'SAW', 'B', 7, 500, true, now(), now()),
 ('pa-at-shear', 'SHEAR', 'Shear', 'SHEAR', 'A', 30, NULL, true, now(), now()),
 ('pa-at-laser', 'LASER', 'Fiber laser', 'LASER', 'A', 7, NULL, true, now(), now()),
 ('pa-at-plasma', 'PLASMA', 'Plasma table', 'PLASMA', 'B', 7, NULL, true, now(), now()),
 ('pa-at-waterjet', 'WATERJET', 'Waterjet', 'WATERJET', 'B', NULL, 250, true, now(), now()),
 ('pa-at-cnc', 'CNC', 'CNC machine', 'CNC', 'B', 30, NULL, true, now(), now()),
 ('pa-at-router', 'ROUTER', 'CNC router', 'ROUTER', 'C', 30, NULL, true, now(), now()),
 ('pa-at-plastic-saw', 'PLASTIC_SAW', 'Panel saw', 'PLASTIC_SAW', 'C', 30, NULL, true, now(), now()),
 ('pa-at-packout', 'PACKOUT', 'Packaging station', 'PACKOUT', 'C', 90, NULL, true, now(), now()),
 ('pa-at-forklift', 'FORKLIFT', 'Forklift', 'FORKLIFT', 'A', NULL, 250, true, now(), now()),
 ('pa-at-crane', 'CRANE', 'Overhead crane', 'CRANE', 'A', 30, NULL, true, now(), now()),
 ('pa-at-compressor', 'COMPRESSOR', 'Air compressor', 'COMPRESSOR', 'B', 90, NULL, true, now(), now())
ON CONFLICT DO NOTHING;

-- ── Assets: the machines, and each branch's forklifts, crane and compressor ────────────────────
CREATE TEMP TABLE _pa_asset_src ON COMMIT DROP AS
SELECT 'pa-asset-' || w.code AS id, 'EQ-' || w.code AS asset_number, w.name, w.id AS wc_id, s.id AS site_id, s.tag,
       COALESCE(NULLIF(upper(w.type), ''), 'SAW') AS kind
FROM "WorkCenter" w JOIN _pa_site s ON s.id = w."locationId"
WHERE w."isActive" AND upper(COALESCE(w.type, '')) IN ('SAW', 'SHEAR', 'LASER', 'PLASMA', 'WATERJET', 'CNC', 'ROUTER', 'PLASTIC_SAW', 'PACKOUT')
  AND NOT EXISTS (SELECT 1 FROM "Asset" a WHERE a."workCenterId" = w.id AND a.id NOT LIKE 'pa-%');
INSERT INTO _pa_asset_src
SELECT 'pa-asset-' || s.tag || '-' || x.suffix, x.prefix || '-' || s.tag || '-' || x.num, x.label, NULL, s.id, s.tag, x.kind
FROM _pa_site s CROSS JOIN (VALUES
  ('FL1', 'FL', '01', 'Forklift 1, 8,000 lb LP', 'FORKLIFT'),
  ('FL2', 'FL', '02', 'Forklift 2, 15,000 lb LP', 'FORKLIFT'),
  ('CR1', 'CR', '01', 'Overhead crane, 10 ton bridge', 'CRANE'),
  ('AC1', 'AC', '01', 'Rotary screw air compressor 50 hp', 'COMPRESSOR')) AS x(suffix, prefix, num, label, kind);

INSERT INTO "Asset" (id, "assetNumber", name, description, "assetTypeId", "siteId", "workCenterId", manufacturer, model, "serialNumber",
                     "installDate", "expectedLifeYears", criticality, "safetyRelated", status, "currentHours", "isActive", "createdAt", "updatedAt")
SELECT a.id, a.asset_number, a.name, NULL,
       COALESCE((SELECT id FROM "AssetType" WHERE code = a.kind), 'pa-at-saw'), a.site_id, a.wc_id,
       CASE a.kind WHEN 'SAW' THEN 'Hyd-Mech' WHEN 'SHEAR' THEN 'Cincinnati' WHEN 'LASER' THEN 'Trumpf' WHEN 'PLASMA' THEN 'Hypertherm'
                   WHEN 'WATERJET' THEN 'Flow' WHEN 'CNC' THEN 'Haas' WHEN 'ROUTER' THEN 'Thermwood' WHEN 'PLASTIC_SAW' THEN 'Holz-Her'
                   WHEN 'PACKOUT' THEN 'Signode' WHEN 'FORKLIFT' THEN 'Toyota' WHEN 'CRANE' THEN 'Demag' ELSE 'Atlas Copco' END,
       CASE a.kind WHEN 'SAW' THEN 'H-22A' WHEN 'SHEAR' THEN 'CS 1012' WHEN 'LASER' THEN 'TruLaser 3030' WHEN 'PLASMA' THEN 'XPR300'
                   WHEN 'WATERJET' THEN 'Mach 500' WHEN 'CNC' THEN 'VF-4' WHEN 'ROUTER' THEN 'Cut Center' WHEN 'PLASTIC_SAW' THEN 'Sector 1255'
                   WHEN 'PACKOUT' THEN 'BTT-1300' WHEN 'FORKLIFT' THEN '8FGU25' WHEN 'CRANE' THEN 'EKKE 10t' ELSE 'GA37' END,
       upper(substr(md5(a.id), 1, 10)),
       (SELECT today FROM _pa_ctx) - ((abs(hashtext(a.id)) % 3000) + 400) * interval '1 day',
       CASE WHEN a.kind IN ('FORKLIFT', 'COMPRESSOR') THEN 10 ELSE 20 END,
       (CASE WHEN a.kind IN ('SHEAR', 'LASER', 'FORKLIFT', 'CRANE') THEN 'A' WHEN a.kind IN ('ROUTER', 'PLASTIC_SAW', 'PACKOUT') THEN 'C' ELSE 'B' END)::"AssetCriticality",
       a.kind IN ('SHEAR', 'FORKLIFT', 'CRANE'), 'IN_SERVICE'::"AssetStatus",
       1500 + (abs(hashtext(a.id)) % 9000), true, now(), now()
FROM _pa_asset_src a
ON CONFLICT DO NOTHING;

CREATE TEMP TABLE _pa_asset ON COMMIT DROP AS
SELECT a.id, a."assetNumber", a.name, a."siteId", s.kind, a."currentHours", row_number() OVER (ORDER BY a."assetNumber") AS n
FROM "Asset" a JOIN _pa_asset_src s ON s.id = a.id;

-- ── PM templates ───────────────────────────────────────────────────────────────────────────────
INSERT INTO "PMTemplate" (id, code, name, description, "assetTypeId", "intervalType", "intervalValue", "intervalUnit", "triggerOnHours", "triggerOnCalendar",
                          "taskList", "lotoRequired", "permitRequired", "estimatedHours", "isActive", "createdAt", "updatedAt")
SELECT t.id, t.code, t.name, t.descr, (SELECT id FROM "AssetType" WHERE code = t.kind), t.itype::"PMIntervalType", t.ival, t.unit,
       t.unit = 'HOURS', t.unit <> 'HOURS', t.tasks::jsonb, t.loto, false, t.hrs, true, now(), now()
FROM (VALUES
 ('pa-pmt-saw-wk', 'PM-SAW-WEEKLY', 'Band saw weekly inspection', 'Blade, guides, coolant and chip removal check before the week''s cutting.', 'SAW', 'TIME_BASED', 7, 'DAYS', true, 1.0,
  '[{"description":"Lock out the saw and verify zero energy","minutes":5},{"description":"Inspect blade for cracked or missing teeth; check tension","minutes":10},{"description":"Check carbide guides and adjust clearance","minutes":15},{"description":"Clean chip brush and chip conveyor","minutes":15},{"description":"Check coolant level and concentration (5 to 8 percent)","minutes":10},{"description":"Test vise clamping and emergency stop","minutes":5}]'),
 ('pa-pmt-saw-500', 'PM-SAW-500H', 'Band saw 500-hour service', 'Hydraulic filter, gearbox oil level, wheel bearings and blade wheel wear.', 'SAW', 'METER_BASED', 500, 'HOURS', true, 3.0,
  '[{"description":"Lock out and tag out","minutes":5},{"description":"Replace hydraulic return filter","minutes":20},{"description":"Check gearbox oil; top up ISO 220","minutes":15},{"description":"Inspect blade wheel tires and bearings","minutes":40},{"description":"Grease pivot and feed points","minutes":20},{"description":"Test cut and square check","minutes":20}]'),
 ('pa-pmt-shear-mo', 'PM-SHEAR-MONTHLY', 'Shear monthly service', 'Blade gap, hold-downs, back gauge and light curtain test.', 'SHEAR', 'TIME_BASED', 1, 'MONTHS', true, 2.5,
  '[{"description":"Lock out hydraulic and electrical energy","minutes":10},{"description":"Check blade gap across full length","minutes":30},{"description":"Inspect hold-down pads and cylinders for leaks","minutes":20},{"description":"Clean and lube back gauge ball screw","minutes":30},{"description":"Test light curtain and two-hand controls","minutes":15},{"description":"Check hydraulic oil level and filter indicator","minutes":10}]'),
 ('pa-pmt-laser-wk', 'PM-LASER-WEEKLY', 'Fiber laser weekly maintenance', 'Optics, nozzle, slats and chiller check.', 'LASER', 'TIME_BASED', 7, 'DAYS', false, 1.5,
  '[{"description":"Inspect and replace protective window if pitted","minutes":10},{"description":"Clean and center nozzle; calibrate height sensor","minutes":15},{"description":"Clean slats and remove slag","minutes":30},{"description":"Check chiller water level and temperature","minutes":10},{"description":"Empty scrap carts and dust collector bin","minutes":15}]'),
 ('pa-pmt-laser-qtr', 'PM-LASER-QTR', 'Fiber laser quarterly service', 'Chiller filter, dust collector filters, axis lubrication and beam alignment.', 'LASER', 'TIME_BASED', 3, 'MONTHS', true, 6.0,
  '[{"description":"Lock out the laser","minutes":5},{"description":"Replace chiller filter and check coolant","minutes":30},{"description":"Replace dust collector cartridges","minutes":60},{"description":"Lubricate rack, pinion and linear guides","minutes":60},{"description":"Check beam alignment and focus position","minutes":90},{"description":"Test cut of the quality coupon","minutes":30}]'),
 ('pa-pmt-plasma-wk', 'PM-PLASMA-WEEKLY', 'Plasma table weekly maintenance', 'Torch, consumables, water table and gas check.', 'PLASMA', 'TIME_BASED', 7, 'DAYS', false, 1.0,
  '[{"description":"Inspect torch body and lead for damage","minutes":10},{"description":"Check consumable stack and replace worn electrode","minutes":10},{"description":"Check water table level and skim slag","minutes":20},{"description":"Check gas pressures and leaks","minutes":10},{"description":"Clean rails and lubricate","minutes":10}]'),
 ('pa-pmt-wj-250', 'PM-WJ-250H', 'Waterjet pump 250-hour service', 'High-pressure seals, check valves and orifice.', 'WATERJET', 'METER_BASED', 250, 'HOURS', true, 4.0,
  '[{"description":"Bleed down high pressure and lock out","minutes":10},{"description":"Replace high-pressure seals","minutes":90},{"description":"Inspect check valves","minutes":40},{"description":"Replace orifice and mixing tube if worn","minutes":30},{"description":"Run test cut and check for leaks","minutes":30}]'),
 ('pa-pmt-cnc-mo', 'PM-CNC-MONTHLY', 'CNC monthly maintenance', 'Way lube, coolant, filters and spindle check.', 'CNC', 'TIME_BASED', 1, 'MONTHS', false, 1.5,
  '[{"description":"Fill way lube and check lube pump","minutes":10},{"description":"Check coolant concentration and skim tramp oil","minutes":20},{"description":"Clean electrical cabinet filters","minutes":15},{"description":"Check spindle warm-up and runout","minutes":30}]'),
 ('pa-pmt-router-mo', 'PM-ROUTER-MONTHLY', 'Router and panel saw monthly maintenance', 'Vacuum system, collets, dust collection and guides.', 'ROUTER', 'TIME_BASED', 1, 'MONTHS', false, 1.5,
  '[{"description":"Check vacuum pump and table gasket","minutes":20},{"description":"Clean and inspect collets","minutes":15},{"description":"Empty dust collector and check filters","minutes":20},{"description":"Lubricate linear guides","minutes":15}]'),
 ('pa-pmt-pack-qtr', 'PM-PACKOUT-QTR', 'Packout station quarterly service', 'Banding tool, conveyor rollers and scale check.', 'PACKOUT', 'TIME_BASED', 3, 'MONTHS', false, 1.0,
  '[{"description":"Replace tensioner wear plate if worn","minutes":15},{"description":"Check conveyor rollers and bearings","minutes":20},{"description":"Verify scale with test weights","minutes":15}]'),
 ('pa-pmt-fl-250', 'PM-FORKLIFT-250H', 'Forklift 250-hour service', 'OSHA 1910.178 daily checks plus 250-hour engine and hydraulic service.', 'FORKLIFT', 'METER_BASED', 250, 'HOURS', false, 2.0,
  '[{"description":"Change engine oil and filter","minutes":30},{"description":"Replace air filter","minutes":10},{"description":"Inspect forks, chains and mast rollers","minutes":20},{"description":"Check brakes, horn, lights and seat belt","minutes":15},{"description":"Check tire wear and hydraulic leaks","minutes":15}]'),
 ('pa-pmt-crane-mo', 'PM-CRANE-MONTHLY', 'Overhead crane frequent inspection', 'OSHA 1910.179 frequent inspection: hooks, rope, brakes and limits.', 'CRANE', 'TIME_BASED', 1, 'MONTHS', true, 2.0,
  '[{"description":"Lock out the crane disconnect","minutes":5},{"description":"Inspect hook, latch and throat opening","minutes":15},{"description":"Inspect wire rope for broken wires and kinks","minutes":30},{"description":"Test hoist brake and upper limit switch","minutes":20},{"description":"Check pendant or radio controls and labels","minutes":10}]'),
 ('pa-pmt-crane-yr', 'PM-CRANE-ANNUAL', 'Overhead crane periodic inspection', 'OSHA 1910.179 annual periodic inspection with load test record.', 'CRANE', 'TIME_BASED', 12, 'MONTHS', true, 6.0,
  '[{"description":"Full structural and runway inspection","minutes":120},{"description":"Inspect gearbox, wheels and couplings","minutes":90},{"description":"Load test and record","minutes":90},{"description":"Update inspection tag","minutes":10}]'),
 ('pa-pmt-comp-qtr', 'PM-COMPRESSOR-QTR', 'Air compressor quarterly service', 'Filters, separator, drains and belt.', 'COMPRESSOR', 'TIME_BASED', 3, 'MONTHS', true, 2.0,
  '[{"description":"Lock out and bleed down the receiver","minutes":10},{"description":"Replace air and oil filters","minutes":30},{"description":"Check separator differential pressure","minutes":10},{"description":"Test drain valves and dryer","minutes":20},{"description":"Check belt and coupling","minutes":15}]')
) AS t(id, code, name, descr, kind, itype, ival, unit, loto, hrs, tasks)
ON CONFLICT DO NOTHING;

-- ── PM schedules: one per asset and matching template ──────────────────────────────────────────
-- Last done a staggered number of days back; about one in eight is overdue on purpose.
CREATE TEMP TABLE _pa_sched ON COMMIT DROP AS
SELECT 'pa-pms-' || a."assetNumber" || '-' || t.code AS id, a.id AS asset_id, a."assetNumber", a.name AS asset_name, a.n AS asset_n, a."currentHours" AS hours,
       t.id AS template_id, t.code, t.name AS template_name, t."intervalType", t."intervalValue", t."intervalUnit", t."estimatedHours", t."lotoRequired",
       abs(hashtext(a.id || t.code)) AS h
FROM _pa_asset a JOIN "PMTemplate" t ON t.id LIKE 'pa-pmt-%' AND t."assetTypeId" = (SELECT id FROM "AssetType" WHERE code = a.kind)
WHERE NOT (a.kind = 'ROUTER' AND t.code <> 'PM-ROUTER-MONTHLY');
INSERT INTO _pa_sched
SELECT 'pa-pms-' || a."assetNumber" || '-' || t.code, a.id, a."assetNumber", a.name, a.n, a."currentHours", t.id, t.code, t.name, t."intervalType", t."intervalValue", t."intervalUnit", t."estimatedHours", t."lotoRequired", abs(hashtext(a.id || t.code))
FROM _pa_asset a JOIN "PMTemplate" t ON t.id = 'pa-pmt-router-mo' WHERE a.kind = 'PLASTIC_SAW';

ALTER TABLE _pa_sched ADD COLUMN days int, ADD COLUMN last_done timestamp, ADD COLUMN next_due timestamp, ADD COLUMN next_hours numeric, ADD COLUMN last_hours numeric;
UPDATE _pa_sched SET days = CASE "intervalUnit" WHEN 'MONTHS' THEN "intervalValue" * 30 WHEN 'WEEKS' THEN "intervalValue" * 7 WHEN 'DAYS' THEN "intervalValue" ELSE 30 END;
UPDATE _pa_sched s SET
  last_done = c.today - ((CASE WHEN s.h % 8 = 0 THEN s.days + 2 + s.h % 6 ELSE s.h % GREATEST(s.days - 1, 1) END) * interval '1 day') + interval '9 hours'
FROM _pa_ctx c;
UPDATE _pa_sched SET
  next_due = CASE WHEN "intervalUnit" = 'HOURS' THEN NULL WHEN "intervalUnit" = 'MONTHS' THEN last_done - interval '9 hours' + "intervalValue" * interval '1 month' ELSE last_done - interval '9 hours' + days * interval '1 day' END,
  last_hours = CASE WHEN "intervalUnit" = 'HOURS' THEN hours - (CASE WHEN h % 8 = 0 THEN "intervalValue" + 12 ELSE h % ("intervalValue" - 20) END) END;
UPDATE _pa_sched SET next_hours = last_hours + "intervalValue" WHERE "intervalUnit" = 'HOURS';

INSERT INTO "PMSchedule" (id, "assetId", "pmTemplateId", "intervalType", "intervalValue", "intervalUnit", "lastCompletedDate", "lastCompletedHours",
                          "nextDueDate", "nextDueHours", "overdueAction", status, "createdAt", "updatedAt")
SELECT id, asset_id, template_id, "intervalType", "intervalValue", "intervalUnit", last_done, last_hours, next_due, next_hours, 'ALERT', 'ACTIVE',
       (SELECT today FROM _pa_ctx) - interval '120 days', now()
FROM _pa_sched
ON CONFLICT DO NOTHING;

UPDATE "Asset" a SET "lastPMDate" = x.last_done, "nextPMDueDate" = x.next_due,
  "pmComplianceStatus" = (CASE WHEN x.next_due < (SELECT today FROM _pa_ctx) THEN 'OVERDUE' ELSE 'CURRENT' END)::"PMComplianceStatus"
FROM (SELECT asset_id, max(last_done) AS last_done, min(next_due) AS next_due FROM _pa_sched GROUP BY asset_id) x
WHERE a.id = x.asset_id AND a.id LIKE 'pa-%' AND a."lastPMDate" IS NULL;

-- ── Maintenance staff on the work orders ───────────────────────────────────────────────────────
CREATE TEMP TABLE _pa_tech ON COMMIT DROP AS
SELECT * FROM (VALUES (1, 'Darnell Hughes'), (2, 'Kyle Brandt'), (3, 'Luis Ortega'), (4, 'Mark Szymanski'), (5, 'Travis Holloway')) AS t(n, name);

-- ── Work orders and downtime over the last 90 days ─────────────────────────────────────────────
-- PM work orders: every completion of each schedule inside the 90 days, closed.
CREATE TEMP TABLE _pa_wo ON COMMIT DROP AS
SELECT 'pa-wo-pm-' || s."assetNumber" || '-' || s.code || '-' || k AS id, s.asset_id, 'PM' AS type, 'SCHEDULED' AS priority, 'CLOSED' AS status,
       s.template_name || ': ' || s.asset_name AS title, s.id AS sched_id, s.template_id,
       s.last_done - (k * s.days) * interval '1 day' AS done_at, COALESCE(s."estimatedHours", 1) AS hrs, s."lotoRequired" AS loto, NULL::text AS dt_id, NULL::text AS failure, s.h + k AS h
FROM _pa_sched s CROSS JOIN generate_series(0, 12) AS k
WHERE s."intervalUnit" <> 'HOURS' AND s.last_done - (k * s.days) * interval '1 day' > (SELECT today FROM _pa_ctx) - interval '90 days';
INSERT INTO _pa_wo
SELECT 'pa-wo-pm-' || s."assetNumber" || '-' || s.code || '-0', s.asset_id, 'PM', 'SCHEDULED', 'CLOSED', s.template_name || ': ' || s.asset_name, s.id, s.template_id,
       s.last_done, COALESCE(s."estimatedHours", 1), s."lotoRequired", NULL, NULL, s.h
FROM _pa_sched s WHERE s."intervalUnit" = 'HOURS' AND s.last_done > (SELECT today FROM _pa_ctx) - interval '90 days';

-- Breakdowns: each machine has none to three in the 90 days, each with its downtime and its closed repair order.
CREATE TEMP TABLE _pa_bd ON COMMIT DROP AS
SELECT 'pa-dt-' || a."assetNumber" || '-' || k AS dt_id, 'pa-wo-bd-' || a."assetNumber" || '-' || k AS wo_id, a.id AS asset_id, a.name, a.kind,
       (SELECT today FROM _pa_ctx) - ((5 + (abs(hashtext(a.id || k)) % 82)) * interval '1 day') + ((6 + abs(hashtext(a.id || k || 'h')) % 10) * interval '1 hour') AS start_at,
       (45 + abs(hashtext(a.id || k || 'd')) % 420) AS minutes, abs(hashtext(a.id || k)) AS h, k
FROM _pa_asset a CROSS JOIN generate_series(1, 3) AS k
WHERE k <= abs(hashtext(a.id || 'bd')) % 4 AND a.kind <> 'PACKOUT';
ALTER TABLE _pa_bd ADD COLUMN reason text, ADD COLUMN failure text;
UPDATE _pa_bd SET
  reason = CASE kind
    WHEN 'SAW' THEN (ARRAY['Blade broke mid-cut', 'Hydraulic feed cylinder leaking', 'Vise will not clamp', 'Blade wandering, guides worn'])[1 + h % 4]
    WHEN 'SHEAR' THEN (ARRAY['Back gauge not repeating', 'Hold-down cylinder leaking', 'Light curtain fault'])[1 + h % 3]
    WHEN 'LASER' THEN (ARRAY['Chiller over-temperature alarm', 'Height sensor collision', 'Nitrogen pressure low alarm'])[1 + h % 3]
    WHEN 'PLASMA' THEN (ARRAY['Torch collision', 'Arc transfer failure', 'Water table pump down'])[1 + h % 3]
    WHEN 'WATERJET' THEN (ARRAY['High-pressure leak at cylinder', 'Abrasive feed blocked'])[1 + h % 2]
    WHEN 'FORKLIFT' THEN (ARRAY['Will not start', 'Hydraulic leak at tilt cylinder', 'Brake pedal soft'])[1 + h % 3]
    WHEN 'CRANE' THEN (ARRAY['Hoist brake slipping', 'Pendant button stuck', 'Trolley not traveling'])[1 + h % 3]
    WHEN 'COMPRESSOR' THEN (ARRAY['High discharge temperature trip', 'Drain valve stuck open'])[1 + h % 2]
    ELSE (ARRAY['Spindle fault', 'Vacuum pump tripped', 'Axis drive fault'])[1 + h % 3] END,
  failure = CASE WHEN h % 3 = 0 THEN 'WEAR' WHEN h % 3 = 1 THEN 'HYDRAULIC' ELSE 'ELECTRICAL' END;

INSERT INTO _pa_wo
SELECT wo_id, asset_id, 'BREAKDOWN', CASE WHEN minutes > 300 THEN 'EMERGENCY' ELSE 'HIGH' END, 'CLOSED', left(reason || ': ' || name, 200), NULL, NULL,
       start_at + minutes * interval '1 minute', round(minutes / 60.0 * 0.9, 1), kind IN ('SHEAR', 'CRANE', 'SAW'), dt_id, failure, h
FROM _pa_bd;

-- Open work orders: corrective requests waiting or under way.
INSERT INTO _pa_wo
SELECT 'pa-wo-open-' || a."assetNumber", a.id, CASE WHEN a.n % 5 = 0 THEN 'BREAKDOWN' ELSE 'CORRECTIVE' END,
       (ARRAY['EMERGENCY', 'HIGH', 'NORMAL', 'NORMAL', 'LOW', 'HIGH', 'NORMAL'])[1 + a.n % 7],
       (ARRAY['SCHEDULED', 'IN_PROGRESS', 'WAITING_PARTS', 'APPROVED', 'SCHEDULED'])[1 + a.n % 5],
       left((CASE a.kind WHEN 'SAW' THEN 'Replace worn carbide guides' WHEN 'SHEAR' THEN 'Adjust blade gap, burr on 1/4 in plate' WHEN 'LASER' THEN 'Replace cracked slat set'
             WHEN 'PLASMA' THEN 'Torch lead chafed, replace' WHEN 'FORKLIFT' THEN 'Mast chain stretch over limit' WHEN 'CRANE' THEN 'Festoon trolley binding'
             WHEN 'COMPRESSOR' THEN 'Oil carry-over at dryer' ELSE 'Noise from spindle bearing' END) || ': ' || a.name, 200),
       NULL, NULL, NULL, 2.0, a.kind IN ('SHEAR', 'CRANE'), NULL, NULL, abs(hashtext(a.id))
FROM _pa_asset a WHERE a.n % 3 = 0;

-- Numbers continue each year's MO-YYYY- series after the highest one on file.
CREATE TEMP TABLE _pa_wo_num ON COMMIT DROP AS
SELECT w.id, 'MO-' || c.yr || '-' || lpad((
  COALESCE((SELECT max(substring("woNumber" FROM '^MO-' || c.yr || '-(\d+)$')::int) FROM "MaintenanceOrder" WHERE id NOT LIKE 'pa-%'), 0)
  + row_number() OVER (ORDER BY COALESCE(w.done_at, c.today), w.id))::text, 4, '0') AS wo_number
FROM _pa_wo w CROSS JOIN _pa_ctx c;

INSERT INTO "DowntimeRecord" (id, "assetId", "startTime", "endTime", "durationMinutes", type, "reasonCode", "reasonDescription", "impactedJobs", "estimatedCost",
                              "reportedBy", "reportedAt", symptoms, "resolvedBy", "resolutionNotes", "createdAt", "updatedAt")
SELECT b.dt_id, b.asset_id, b.start_at, b.start_at + b.minutes * interval '1 minute', b.minutes, 'BREAKDOWN', b.failure, b.reason, '[]'::jsonb,
       round(b.minutes / 60.0 * 185, 2), (SELECT admin_id FROM _pa_ctx), b.start_at, b.reason, (SELECT name FROM _pa_tech WHERE n = 1 + b.h % 5),
       'Repaired and returned to service', b.start_at, b.start_at
FROM _pa_bd b
ON CONFLICT DO NOTHING;
-- Planned downtime for each PM done (machine locked out for the PM's length).
INSERT INTO "DowntimeRecord" (id, "assetId", "startTime", "endTime", "durationMinutes", type, "reasonCode", "reasonDescription", "impactedJobs", "reportedBy", "reportedAt", "resolvedBy", "createdAt", "updatedAt")
SELECT 'pa-dt-' || substr(w.id, 7), w.asset_id, w.done_at - (w.hrs * interval '1 hour'), w.done_at, round(w.hrs * 60), 'PLANNED_MAINTENANCE', 'PM', w.title, '[]'::jsonb,
       (SELECT admin_id FROM _pa_ctx), w.done_at - (w.hrs * interval '1 hour'), (SELECT name FROM _pa_tech WHERE n = 1 + w.h % 5), w.done_at, w.done_at
FROM _pa_wo w WHERE w.type = 'PM'
ON CONFLICT DO NOTHING;

INSERT INTO "MaintenanceOrder" (id, "woNumber", "assetId", type, priority, title, description, "failureCode", status, "scheduledStart", "estimatedHours",
                                "actualStart", "actualEnd", "actualHours", "assignedTeam", "lotoRequired", "pmScheduleId", "pmTemplateId", "downtimeRecordId",
                                "completedAt", "completedBy", "completionNotes", "closedAt", "closedBy", "createdAt", "createdBy", "updatedAt")
SELECT w.id, n.wo_number, w.asset_id, w.type::"MaintenanceOrderType", w.priority::"MaintenancePriority", w.title,
       CASE WHEN w.type = 'PM' THEN 'Scheduled preventive maintenance' WHEN w.dt_id IS NOT NULL THEN 'Reported by the operator; machine down' ELSE 'Raised from the operator''s daily check' END,
       w.failure, w.status::"MaintenanceOrderStatus",
       COALESCE(w.done_at - (w.hrs * interval '1 hour'), (SELECT today FROM _pa_ctx) + ((w.h % 6) - 1) * interval '1 day' + interval '7 hours'), w.hrs,
       CASE WHEN w.status IN ('CLOSED', 'IN_PROGRESS') THEN COALESCE(w.done_at - (w.hrs * interval '1 hour'), now() - interval '3 hours') END,
       w.done_at, CASE WHEN w.status = 'CLOSED' THEN w.hrs END, (SELECT name FROM _pa_tech WHERE n = 1 + w.h % 5), w.loto, w.sched_id, w.template_id, w.dt_id,
       w.done_at, CASE WHEN w.done_at IS NOT NULL THEN (SELECT admin_id FROM _pa_ctx) END,
       CASE WHEN w.type = 'PM' THEN 'All checklist items done; no findings' WHEN w.done_at IS NOT NULL THEN 'Root cause found and repaired; tested under load' END,
       CASE WHEN w.status = 'CLOSED' THEN w.done_at + interval '2 hours' END, CASE WHEN w.status = 'CLOSED' THEN (SELECT admin_id FROM _pa_ctx) END,
       COALESCE(w.done_at - (w.hrs * interval '1 hour') - interval '1 day', now() - ((w.h % 9) + 1) * interval '1 day'), (SELECT admin_id FROM _pa_ctx), now()
FROM _pa_wo w JOIN _pa_wo_num n ON n.id = w.id
ON CONFLICT DO NOTHING;

-- One machine is down right now with its emergency order in progress.
INSERT INTO "DowntimeRecord" (id, "assetId", "startTime", type, "reasonCode", "reasonDescription", "impactedJobs", "reportedBy", "reportedAt", symptoms, "createdAt", "updatedAt")
SELECT 'pa-dt-open-' || w.id, w.asset_id, now() - interval '5 hours', 'BREAKDOWN', 'HYDRAULIC', w.title, '[]'::jsonb, (SELECT admin_id FROM _pa_ctx), now() - interval '5 hours', w.title, now(), now()
FROM _pa_wo w WHERE w.id LIKE 'pa-wo-open-%' AND w.priority = 'EMERGENCY' AND w.status = 'IN_PROGRESS'
ON CONFLICT DO NOTHING;
UPDATE "MaintenanceOrder" m SET "downtimeRecordId" = 'pa-dt-open-' || m.id
WHERE m.id LIKE 'pa-wo-open-%' AND m."downtimeRecordId" IS NULL AND EXISTS (SELECT 1 FROM "DowntimeRecord" d WHERE d.id = 'pa-dt-open-' || m.id);

INSERT INTO "MaintenanceTask" (id, "maintenanceOrderId", sequence, description, "estimatedMinutes", "actualMinutes", status, "completedAt", "createdAt", "updatedAt")
SELECT 'pa-task-' || w.id || '-' || t.ord, w.id, t.ord, t.task->>'description', (t.task->>'minutes')::int, (t.task->>'minutes')::int, 'COMPLETED', w.done_at, w.done_at, w.done_at
FROM _pa_wo w JOIN "PMTemplate" p ON p.id = w.template_id CROSS JOIN LATERAL jsonb_array_elements(p."taskList") WITH ORDINALITY AS t(task, ord)
WHERE w.type = 'PM'
ON CONFLICT DO NOTHING;

-- Meter readings: a reading a week for the machines counted by hours.
INSERT INTO "MeterReading" (id, "assetId", "meterType", reading, "readingDate", "recordedBy", source, "createdAt")
SELECT 'pa-mr-' || a."assetNumber" || '-' || k, a.id, 'HOURS', a."currentHours" - k * (20 + abs(hashtext(a.id)) % 25), (SELECT today FROM _pa_ctx) - k * interval '7 days' + interval '6 hours',
       (SELECT admin_id FROM _pa_ctx), 'MANUAL', now()
FROM _pa_asset a CROSS JOIN generate_series(0, 12) AS k WHERE a.kind IN ('SAW', 'WATERJET', 'FORKLIFT')
ON CONFLICT DO NOTHING;

-- ── Spare parts and their movements ────────────────────────────────────────────────────────────
CREATE TEMP TABLE _pa_part ON COMMIT DROP AS
SELECT 'pa-part-' || pn AS id, * FROM (VALUES
(1, 'BSB-114-34', 'Bi-metal band saw blade 1-1/4 in x 20 ft 0 in, 3/4 TPI', 'Saw blades', 'Lenox', 'EACH', 92.0, 4, 12, 'A-01', 'SAW'),
(2, 'BSB-114-46', 'Bi-metal band saw blade 1-1/4 in x 20 ft 0 in, 4/6 TPI', 'Saw blades', 'Lenox', 'EACH', 98.5, 4, 12, 'A-01', 'SAW'),
(3, 'BSB-112-34', 'Bi-metal band saw blade 1-1/2 in x 20 ft 6 in, 3/4 TPI', 'Saw blades', 'Lenox', 'EACH', 105.0, 4, 12, 'A-01', 'SAW'),
(4, 'BSB-112-46', 'Bi-metal band saw blade 1-1/2 in x 20 ft 6 in, 4/6 TPI', 'Saw blades', 'Lenox', 'EACH', 111.5, 4, 12, 'A-01', 'SAW'),
(5, 'BSB-2-34', 'Bi-metal band saw blade 2 in x 24 ft 6 in, 3/4 TPI', 'Saw blades', 'Lenox', 'EACH', 118.0, 4, 12, 'A-01', 'SAW'),
(6, 'BSB-2-46', 'Bi-metal band saw blade 2 in x 24 ft 6 in, 4/6 TPI', 'Saw blades', 'Lenox', 'EACH', 124.5, 4, 12, 'A-01', 'SAW'),
(7, 'BSB-258-34', 'Bi-metal band saw blade 2-5/8 in x 27 ft 0 in, 3/4 TPI', 'Saw blades', 'Lenox', 'EACH', 131.0, 4, 12, 'A-01', 'SAW'),
(8, 'BSB-258-46', 'Bi-metal band saw blade 2-5/8 in x 27 ft 0 in, 4/6 TPI', 'Saw blades', 'Lenox', 'EACH', 137.5, 4, 12, 'A-01', 'SAW'),
(9, 'CSB-250', 'Carbide-tipped cold saw blade 250 mm', 'Saw blades', 'Kinkelder', 'EACH', 360.0, 2, 6, 'A-02', 'SAW'),
(10, 'CSB-315', 'Carbide-tipped cold saw blade 315 mm', 'Saw blades', 'Kinkelder', 'EACH', 399.0, 2, 6, 'A-02', 'SAW'),
(11, 'CSB-360', 'Carbide-tipped cold saw blade 360 mm', 'Saw blades', 'Kinkelder', 'EACH', 426.0, 2, 6, 'A-02', 'SAW'),
(12, 'CSB-425', 'Carbide-tipped cold saw blade 425 mm', 'Saw blades', 'Kinkelder', 'EACH', 465.0, 2, 6, 'A-02', 'SAW'),
(13, 'SAW-012', 'Blade guide carbide insert set', 'Saw components', 'Hyd-Mech', 'EACH', 64, 2, 6, 'A-03', 'SAW'),
(14, 'SAW-013', 'Blade brush assembly', 'Saw components', 'Hyd-Mech', 'EACH', 38, 2, 6, 'A-03', 'SAW'),
(15, 'SAW-014', 'Vise jaw pad', 'Saw components', 'Hyd-Mech', 'EACH', 55, 2, 6, 'A-03', 'SAW'),
(16, 'SAW-015', 'Coolant pump 1/8 hp', 'Saw components', 'Hyd-Mech', 'EACH', 189, 2, 6, 'A-03', 'SAW'),
(17, 'SAW-016', 'Saw coolant concentrate 5 gal', 'Saw components', 'Hyd-Mech', 'PAIL', 112, 2, 6, 'A-03', 'SAW'),
(18, 'SAW-017', 'Blade tension gauge', 'Saw components', 'Hyd-Mech', 'EACH', 145, 2, 6, 'A-03', 'SAW'),
(19, 'SHR-018', 'Shear blade set 10 ft, 4-edge', 'Shear components', 'Cincinnati', 'SET', 1890, 1, 2, 'B-01', 'SHEAR'),
(20, 'SHR-019', 'Shear blade set 12 ft, 4-edge', 'Shear components', 'Cincinnati', 'SET', 2240, 1, 2, 'B-01', 'SHEAR'),
(21, 'SHR-020', 'Hold-down cylinder seal kit', 'Shear components', 'Cincinnati', 'EACH', 165, 2, 4, 'B-01', 'SHEAR'),
(22, 'SHR-021', 'Back gauge ball screw nut', 'Shear components', 'Cincinnati', 'EACH', 420, 1, 2, 'B-01', 'SHEAR'),
(23, 'SHR-022', 'Shear hydraulic filter element 10 micron', 'Shear components', 'Cincinnati', 'EACH', 58, 4, 10, 'B-01', 'SHEAR'),
(24, 'SHR-023', 'Blade clearance shim pack', 'Shear components', 'Cincinnati', 'EACH', 72, 2, 6, 'B-01', 'SHEAR'),
(25, 'SHR-024', 'Shear light curtain receiver', 'Shear components', 'Cincinnati', 'EACH', 980, 1, 1, 'B-01', 'SHEAR'),
(26, 'LSR-025', 'Laser nozzle single 1.5 mm', 'Laser consumables', 'Trumpf', 'EACH', 9.5, 20, 60, 'C-01', 'LASER'),
(27, 'LSR-026', 'Laser nozzle double 2.0 mm', 'Laser consumables', 'Trumpf', 'EACH', 11, 20, 60, 'C-01', 'LASER'),
(28, 'LSR-027', 'Laser nozzle single 3.0 mm', 'Laser consumables', 'Trumpf', 'EACH', 10, 10, 40, 'C-01', 'LASER'),
(29, 'LSR-028', 'Protective window 37 x 7 mm', 'Laser consumables', 'Trumpf', 'EACH', 18, 25, 80, 'C-01', 'LASER'),
(30, 'LSR-029', 'Ceramic nozzle holder', 'Laser consumables', 'Trumpf', 'EACH', 64, 4, 12, 'C-01', 'LASER'),
(31, 'LSR-030', 'Focus lens 7.5 in', 'Laser consumables', 'Trumpf', 'EACH', 340, 1, 3, 'C-01', 'LASER'),
(32, 'LSR-031', 'Collimator lens', 'Laser consumables', 'Trumpf', 'EACH', 410, 1, 2, 'C-01', 'LASER'),
(33, 'LSR-032', 'Laser chiller filter', 'Laser consumables', 'Trumpf', 'EACH', 46, 2, 6, 'C-01', 'LASER'),
(34, 'LSR-033', 'Assist gas regulator nitrogen', 'Laser consumables', 'Trumpf', 'EACH', 385, 1, 2, 'C-01', 'LASER'),
(35, 'LSR-034', 'Slat set 8 pc', 'Laser consumables', 'Trumpf', 'SET', 260, 2, 6, 'C-01', 'LASER'),
(36, 'LSR-035', 'Capacitive height sensor cable', 'Laser consumables', 'Trumpf', 'EACH', 145, 2, 4, 'C-01', 'LASER'),
(37, 'LSR-036', 'Laser resonator dust filter', 'Laser consumables', 'Trumpf', 'EACH', 38, 4, 10, 'C-01', 'LASER'),
(38, 'PLS-130A-ELE7', 'Plasma electrode 130A mild steel', 'Plasma consumables', 'Hypertherm', 'EACH', 21, 10, 40, 'C-02', 'PLASMA'),
(39, 'PLS-130A-NOZ8', 'Plasma nozzle 130A mild steel', 'Plasma consumables', 'Hypertherm', 'EACH', 18, 10, 40, 'C-02', 'PLASMA'),
(40, 'PLS-130A-SHI9', 'Plasma shield 130A mild steel', 'Plasma consumables', 'Hypertherm', 'EACH', 24, 10, 40, 'C-02', 'PLASMA'),
(41, 'PLS-130A-SWI0', 'Plasma swirl ring 130A mild steel', 'Plasma consumables', 'Hypertherm', 'EACH', 16, 10, 40, 'C-02', 'PLASMA'),
(42, 'PLS-130A-RET1', 'Plasma retaining cap 130A mild steel', 'Plasma consumables', 'Hypertherm', 'EACH', 42, 10, 40, 'C-02', 'PLASMA'),
(43, 'PLS-260A-ELE2', 'Plasma electrode 260A mild steel', 'Plasma consumables', 'Hypertherm', 'EACH', 31.5, 10, 40, 'C-02', 'PLASMA'),
(44, 'PLS-260A-NOZ3', 'Plasma nozzle 260A mild steel', 'Plasma consumables', 'Hypertherm', 'EACH', 27.0, 10, 40, 'C-02', 'PLASMA'),
(45, 'PLS-260A-SHI4', 'Plasma shield 260A mild steel', 'Plasma consumables', 'Hypertherm', 'EACH', 36.0, 10, 40, 'C-02', 'PLASMA'),
(46, 'PLS-260A-SWI5', 'Plasma swirl ring 260A mild steel', 'Plasma consumables', 'Hypertherm', 'EACH', 24.0, 10, 40, 'C-02', 'PLASMA'),
(47, 'PLS-260A-RET6', 'Plasma retaining cap 260A mild steel', 'Plasma consumables', 'Hypertherm', 'EACH', 63.0, 10, 40, 'C-02', 'PLASMA'),
(48, 'PLS-TORCH-LEAD', 'Plasma torch lead set 25 ft', 'Plasma consumables', 'Hypertherm', 'EACH', 690, 1, 2, 'C-02', 'PLASMA'),
(49, 'PLS-WATER-TBL', 'Water table sludge pump hose', 'Plasma consumables', 'Hypertherm', 'EACH', 84, 1, 3, 'C-02', 'PLASMA'),
(50, 'WJ-049', 'Diamond orifice 0.014 in', 'Waterjet parts', 'Flow', 'EACH', 168, 2, 6, 'C-03', 'WATERJET'),
(51, 'WJ-050', 'Mixing tube 0.040 in', 'Waterjet parts', 'Flow', 'EACH', 182, 3, 8, 'C-03', 'WATERJET'),
(52, 'WJ-051', 'High-pressure seal kit', 'Waterjet parts', 'Flow', 'EACH', 145, 4, 10, 'C-03', 'WATERJET'),
(53, 'WJ-052', 'Check valve assembly', 'Waterjet parts', 'Flow', 'EACH', 520, 1, 2, 'C-03', 'WATERJET'),
(54, 'WJ-053', 'Garnet abrasive 80 mesh 2,000 lb bag', 'Waterjet parts', 'Flow', 'BAG', 640, 2, 6, 'C-03', 'WATERJET'),
(55, 'WJ-054', 'On/off valve repair kit', 'Waterjet parts', 'Flow', 'EACH', 210, 2, 4, 'C-03', 'WATERJET'),
(56, 'HYD-055', 'Hydraulic oil AW-46 55 gal drum', 'Hydraulics and lubrication', 'Mobil', 'DRUM', 690, 2, 5, 'D-01', NULL),
(57, 'HYD-056', 'Hydraulic return filter 10 micron', 'Hydraulics and lubrication', 'Parker', 'EACH', 62, 6, 18, 'D-01', NULL),
(58, 'HYD-057', 'Hydraulic suction strainer', 'Hydraulics and lubrication', 'Parker', 'EACH', 48, 3, 8, 'D-01', NULL),
(59, 'HYD-058', 'Way oil ISO 68 5 gal', 'Hydraulics and lubrication', 'Mobil', 'PAIL', 96, 3, 10, 'D-01', NULL),
(60, 'HYD-059', 'Lithium EP2 grease cartridge', 'Hydraulics and lubrication', 'Mobil', 'EACH', 7.5, 24, 72, 'D-01', NULL),
(61, 'HYD-060', 'Spindle oil ISO 10 1 gal', 'Hydraulics and lubrication', 'Mobil', 'GAL', 34, 4, 12, 'D-01', NULL),
(62, 'HYD-061', 'Hydraulic hose 1/2 in x 36 in', 'Hydraulics and lubrication', 'Parker', 'EACH', 58, 4, 12, 'D-01', NULL),
(63, 'HYD-062', 'O-ring kit, metric', 'Hydraulics and lubrication', 'Parker', 'KIT', 74, 2, 6, 'D-01', NULL),
(64, 'HYD-063', 'Gear oil ISO 220 5 gal', 'Hydraulics and lubrication', 'Mobil', 'PAIL', 118, 2, 6, 'D-01', NULL),
(65, 'PT-064', 'Ball bearing 6205-2RS', 'Bearings and power transmission', 'SKF', 'EACH', 14, 4, 12, 'D-02', NULL),
(66, 'PT-065', 'Ball bearing 6308-ZZ', 'Bearings and power transmission', 'SKF', 'EACH', 32, 4, 12, 'D-02', NULL),
(67, 'PT-066', 'Pillow block bearing 1-7/16 in', 'Bearings and power transmission', 'SKF', 'EACH', 68, 4, 12, 'D-02', NULL),
(68, 'PT-067', 'Tapered roller bearing 32210', 'Bearings and power transmission', 'SKF', 'EACH', 44, 4, 12, 'D-02', NULL),
(69, 'PT-068', 'V-belt B68', 'Bearings and power transmission', 'Gates', 'EACH', 23, 4, 12, 'D-02', NULL),
(70, 'PT-069', 'V-belt BX75', 'Bearings and power transmission', 'Gates', 'EACH', 26, 4, 12, 'D-02', NULL),
(71, 'PT-070', 'Timing belt HTD 8M-1200', 'Bearings and power transmission', 'Gates', 'EACH', 88, 4, 12, 'D-02', NULL),
(72, 'PT-071', 'Roller chain #60, 10 ft', 'Bearings and power transmission', 'Gates', 'EACH', 96, 4, 12, 'D-02', NULL),
(73, 'PT-072', 'Jaw coupling insert L100', 'Bearings and power transmission', 'Gates', 'EACH', 19, 4, 12, 'D-02', NULL),
(74, 'PT-073', 'Gearbox oil seal 45x62x8', 'Bearings and power transmission', 'Gates', 'EACH', 9, 4, 12, 'D-02', NULL),
(75, 'ELC-074', 'Contactor 40 A 24 VDC coil', 'Electrical', 'Allen-Bradley', 'EACH', 148, 3, 8, 'E-01', NULL),
(76, 'ELC-075', 'Overload relay 23-32 A', 'Electrical', 'Allen-Bradley', 'EACH', 112, 3, 8, 'E-01', NULL),
(77, 'ELC-076', 'Inductive proximity sensor M18', 'Electrical', 'Allen-Bradley', 'EACH', 64, 3, 8, 'E-01', NULL),
(78, 'ELC-077', 'Photoelectric sensor diffuse', 'Electrical', 'Allen-Bradley', 'EACH', 89, 3, 8, 'E-01', NULL),
(79, 'ELC-078', 'Fuse 30 A class J', 'Electrical', 'Allen-Bradley', 'EACH', 18, 3, 8, 'E-01', NULL),
(80, 'ELC-079', 'Fuse 60 A class J', 'Electrical', 'Allen-Bradley', 'EACH', 24, 3, 8, 'E-01', NULL),
(81, 'ELC-080', 'E-stop push button assembly', 'Electrical', 'Allen-Bradley', 'EACH', 72, 3, 8, 'E-01', NULL),
(82, 'ELC-081', 'Servo drive cooling fan', 'Electrical', 'Allen-Bradley', 'EACH', 56, 3, 8, 'E-01', NULL),
(83, 'ELC-082', 'Encoder 1024 ppr', 'Electrical', 'Allen-Bradley', 'EACH', 315, 3, 8, 'E-01', NULL),
(84, 'ELC-083', 'Limit switch roller lever', 'Electrical', 'Allen-Bradley', 'EACH', 66, 3, 8, 'E-01', NULL),
(85, 'FLT-084', 'Forklift engine oil filter', 'Forklift parts', 'Toyota', 'EACH', 14, 6, 16, 'F-01', 'FORKLIFT'),
(86, 'FLT-085', 'Forklift air filter element', 'Forklift parts', 'Toyota', 'EACH', 28, 4, 10, 'F-01', 'FORKLIFT'),
(87, 'FLT-086', 'Forklift hydraulic filter', 'Forklift parts', 'Toyota', 'EACH', 36, 4, 10, 'F-01', 'FORKLIFT'),
(88, 'FLT-087', 'Solid pneumatic tire 21x8-9', 'Forklift parts', 'Toyota', 'EACH', 210, 2, 6, 'F-01', 'FORKLIFT'),
(89, 'FLT-088', 'Forklift brake shoe set', 'Forklift parts', 'Toyota', 'SET', 95, 2, 4, 'F-01', 'FORKLIFT'),
(90, 'FLT-089', 'Propane tank 33 lb exchange', 'Forklift parts', 'Toyota', 'EACH', 32, 6, 14, 'F-01', 'FORKLIFT'),
(91, 'FLT-090', 'Fork chain anchor bolt', 'Forklift parts', 'Toyota', 'EACH', 41, 2, 6, 'F-01', 'FORKLIFT'),
(92, 'FLT-091', 'Forklift seat belt assembly', 'Forklift parts', 'Toyota', 'EACH', 78, 1, 3, 'F-01', 'FORKLIFT'),
(93, 'FLT-092', 'Mast roller bearing', 'Forklift parts', 'Toyota', 'EACH', 66, 2, 6, 'F-01', 'FORKLIFT'),
(94, 'FLT-093', 'LED strobe warning light', 'Forklift parts', 'Toyota', 'EACH', 84, 2, 4, 'F-01', 'FORKLIFT'),
(95, 'CRN-094', 'Wire rope 1/2 in 6x36 IWRC, 150 ft', 'Crane and hoist', 'Demag', 'EACH', 940, 1, 2, 'F-02', 'CRANE'),
(96, 'CRN-095', 'Hook safety latch kit', 'Crane and hoist', 'CM Lodestar', 'EACH', 36, 3, 8, 'F-02', 'CRANE'),
(97, 'CRN-096', 'Pendant control 6-button', 'Crane and hoist', 'Demag', 'EACH', 420, 1, 2, 'F-02', 'CRANE'),
(98, 'CRN-097', 'Hoist brake disc', 'Crane and hoist', 'Demag', 'EACH', 285, 1, 2, 'F-02', 'CRANE'),
(99, 'CRN-098', 'Festoon cable trolley', 'Crane and hoist', 'Demag', 'EACH', 58, 4, 10, 'F-02', 'CRANE'),
(100, 'CRN-099', 'Upper limit switch', 'Crane and hoist', 'Demag', 'EACH', 260, 1, 2, 'F-02', 'CRANE'),
(101, 'CRN-100', 'Trolley wheel assembly', 'Crane and hoist', 'Demag', 'EACH', 610, 1, 2, 'F-02', 'CRANE'),
(102, 'CRN-101', 'Radio remote transmitter battery', 'Crane and hoist', 'Demag', 'EACH', 45, 2, 6, 'F-02', 'CRANE'),
(103, 'CMP-102', 'Compressor air filter element', 'Compressed air', 'Atlas Copco', 'EACH', 74, 2, 4, 'F-03', 'COMPRESSOR'),
(104, 'CMP-103', 'Compressor oil separator', 'Compressed air', 'Atlas Copco', 'EACH', 260, 1, 2, 'F-03', 'COMPRESSOR'),
(105, 'CMP-104', 'Rotary screw compressor fluid 5 gal', 'Compressed air', 'Atlas Copco', 'PAIL', 210, 1, 3, 'F-03', 'COMPRESSOR'),
(106, 'CMP-105', 'Compressor oil filter', 'Compressed air', 'Atlas Copco', 'EACH', 46, 2, 4, 'F-03', 'COMPRESSOR'),
(107, 'CMP-106', 'Refrigerated dryer drain valve', 'Compressed air', 'Atlas Copco', 'EACH', 155, 1, 2, 'F-03', 'COMPRESSOR'),
(108, 'CMP-107', 'Inline air filter 1/2 in', 'Compressed air', 'Atlas Copco', 'EACH', 38, 2, 6, 'F-03', 'COMPRESSOR'),
(109, 'PKG-108', 'Steel strapping 3/4 in x 0.023 in coil', 'Packout supplies', 'Signode', 'EACH', 62, 6, 20, 'G-01', 'PACKOUT'),
(110, 'PKG-109', 'Strapping seals 3/4 in, box of 1,000', 'Packout supplies', 'Signode', 'EACH', 48, 4, 12, 'G-01', 'PACKOUT'),
(111, 'PKG-110', 'Banding tensioner wear plate', 'Packout supplies', 'Signode', 'EACH', 39, 2, 4, 'G-01', 'PACKOUT'),
(112, 'PKG-111', 'Edge protector 2 in x 48 in, bundle', 'Packout supplies', 'Signode', 'EACH', 54, 4, 10, 'G-01', 'PACKOUT'),
(113, 'TL-112', 'End mill carbide 1/2 in 4-flute', 'CNC tooling', 'Kennametal', 'EACH', 46, 6, 18, 'G-01', 'CNC'),
(114, 'TL-113', 'Face mill insert APMT 1604', 'CNC tooling', 'Kennametal', 'EACH', 9, 30, 100, 'G-01', 'CNC'),
(115, 'TL-114', 'Spindle drawbar spring pack', 'CNC tooling', 'Kennametal', 'EACH', 380, 1, 2, 'G-01', 'CNC'),
(116, 'TL-115', 'Router bit compression 1/2 in', 'Router tooling', 'Kennametal', 'EACH', 52, 4, 12, 'G-01', 'ROUTER'),
(117, 'TL-116', 'Router spindle collet ER32 1/2 in', 'Router tooling', 'Kennametal', 'EACH', 34, 4, 10, 'G-01', 'ROUTER'),
(118, 'TL-117', 'Vacuum table gasket roll', 'Router tooling', 'Kennametal', 'EACH', 68, 2, 4, 'G-01', 'ROUTER'),
(119, 'TL-118', 'Panel saw blade 300 mm triple-chip', 'Router tooling', 'Kennametal', 'EACH', 145, 2, 6, 'G-01', 'PLASTIC_SAW'),
(120, 'LOTO-119', 'Lockout padlock, keyed different', 'Lockout supplies', 'Master Lock', 'EACH', 21, 12, 40, 'H-01', NULL)
) AS p(n, pn, name, category, manufacturer, uom, cost, rop, mx, bin, kind);

-- Issues to the closed work orders of the matching kind of machine (and general parts to any).
CREATE TEMP TABLE _pa_issue ON COMMIT DROP AS
SELECT 'pa-ptx-' || p.pn || '-' || w.id AS id, p.id AS part_id, p.pn, p.name, p.cost, w.id AS wo_id, w.done_at, 1 + (abs(hashtext(p.pn || w.id)) % CASE WHEN p.mx >= 20 THEN 4 ELSE 2 END) AS qty
FROM _pa_part p JOIN _pa_wo w ON w.status = 'CLOSED'
JOIN _pa_asset a ON a.id = w.asset_id
WHERE (p.kind = a.kind OR (p.kind IS NULL AND abs(hashtext(p.pn || w.id)) % 9 = 0))
  AND abs(hashtext(p.pn || w.id || 'x')) % CASE WHEN w.type = 'BREAKDOWN' THEN 3 ELSE 6 END = 0;

ALTER TABLE _pa_part ADD COLUMN issued numeric, ADD COLUMN final numeric, ADD COLUMN restock numeric, ADD COLUMN opening numeric;
UPDATE _pa_part p SET issued = COALESCE((SELECT sum(qty) FROM _pa_issue i WHERE i.part_id = p.id), 0);
-- About one part in eight ends at or under its reorder point, a few at zero.
UPDATE _pa_part SET final = CASE WHEN n % 17 = 0 THEN 0 WHEN n % 8 = 0 THEN GREATEST(rop - 1, 0) ELSE rop + 1 + (abs(hashtext(pn)) % GREATEST(mx - rop, 1)) END;
UPDATE _pa_part SET restock = CASE WHEN n % 3 = 0 THEN GREATEST(rop, 1) ELSE 0 END;
UPDATE _pa_part SET opening = final + issued - restock;
-- Where the replenishment alone covers the issues, it is smaller and nothing was on hand at the start.
UPDATE _pa_part SET restock = restock + opening, opening = 0 WHERE opening < 0;

INSERT INTO "SparePart" (id, "partNumber", name, description, category, manufacturer, "quantityOnHand", "quantityReserved", "quantityOnOrder", "reorderPoint",
                         "reorderQuantity", "maxQuantity", "unitOfMeasure", "unitCost", "lastPurchasePrice", "lastPurchaseDate", "storageLocation", "binNumber",
                         "assetTypeCode", "isActive", "createdAt", "updatedAt")
SELECT p.id, p.pn, p.name, NULL, p.category, p.manufacturer, p.final, 0, CASE WHEN p.final <= p.rop AND p.n % 2 = 0 THEN p.mx - p.rop ELSE 0 END, p.rop,
       GREATEST(p.mx - p.rop, 1), p.mx, p.uom, p.cost, p.cost, (SELECT today FROM _pa_ctx) - ((p.n % 40) + 5) * interval '1 day', 'Maintenance storeroom', p.bin || '-' || lpad(((p.n % 12) + 1)::text, 2, '0'),
       p.kind, true, (SELECT today FROM _pa_ctx) - interval '95 days', now()
FROM _pa_part p
ON CONFLICT DO NOTHING;

INSERT INTO "SparePartTransaction" (id, "sparePartId", "transactionType", quantity, "unitCost", "referenceType", "referenceId", notes, "performedBy", "performedAt")
SELECT 'pa-ptx-open-' || p.pn, p.id, 'RECEIVE', p.opening, p.cost, 'PURCHASE', 'PO-MRO-' || lpad((4100 + p.n)::text, 5, '0'), 'Storeroom stocking order', (SELECT admin_id FROM _pa_ctx),
       (SELECT today FROM _pa_ctx) - interval '92 days' + (p.n % 5) * interval '1 hour'
FROM _pa_part p WHERE p.opening > 0
ON CONFLICT DO NOTHING;
INSERT INTO "SparePartTransaction" (id, "sparePartId", "transactionType", quantity, "unitCost", "referenceType", "referenceId", notes, "performedBy", "performedAt")
SELECT 'pa-ptx-rst-' || p.pn, p.id, 'RECEIVE', p.restock, p.cost, 'PURCHASE', 'PO-MRO-' || lpad((4300 + p.n)::text, 5, '0'), 'Replenishment', (SELECT admin_id FROM _pa_ctx),
       (SELECT today FROM _pa_ctx) - ((p.n % 40) + 5) * interval '1 day'
FROM _pa_part p WHERE p.restock > 0
ON CONFLICT DO NOTHING;
INSERT INTO "SparePartTransaction" (id, "sparePartId", "transactionType", quantity, "unitCost", "referenceType", "referenceId", notes, "performedBy", "performedAt")
SELECT i.id, i.part_id, 'ISSUE', i.qty, i.cost, 'MAINTENANCE_ORDER', i.wo_id, NULL, (SELECT admin_id FROM _pa_ctx), i.done_at - interval '1 hour'
FROM _pa_issue i
ON CONFLICT DO NOTHING;
INSERT INTO "MaintenanceOrderPart" (id, "maintenanceOrderId", "sparePartId", "partNumber", "partDescription", "quantityRequired", "quantityUsed", "unitCost", "issuedAt", "issuedBy", "createdAt", "updatedAt")
SELECT 'pa-mop-' || substr(i.id, 8), i.wo_id, i.part_id, i.pn, i.name, i.qty, i.qty, i.cost, i.done_at - interval '1 hour', (SELECT admin_id FROM _pa_ctx), i.done_at, i.done_at
FROM _pa_issue i
ON CONFLICT DO NOTHING;

-- ── Shop-floor operators ───────────────────────────────────────────────────────────────────────
CREATE TEMP TABLE _pa_op ON COMMIT DROP AS
SELECT 'pa-op-' || code AS id, code, first, last, row_number() OVER (ORDER BY code) AS n FROM (VALUES
 ('E-2041', 'Marcus', 'Bell'), ('E-2047', 'Tyler', 'Kowalski'), ('E-2052', 'Jamal', 'Price'), ('E-2058', 'Dustin', 'Mercer'),
 ('E-2063', 'Brandon', 'Vasquez'), ('E-2071', 'Cody', 'Lindqvist'), ('E-2079', 'Andre', 'Whitfield'), ('E-2084', 'Shawn', 'McAllister'),
 ('E-2090', 'Ricky', 'Delgado'), ('E-2096', 'Jesse', 'Tran'), ('E-2103', 'Derek', 'Hoffman'), ('E-2110', 'Terrence', 'Gaines'),
 ('E-2117', 'Nate', 'Sorensen'), ('E-2125', 'Hector', 'Ramirez'), ('E-2131', 'Kevin', 'Pruitt'), ('E-2138', 'Bobby', 'Langston'),
 ('E-2144', 'Chris', 'Nowak'), ('E-2152', 'Darius', 'Fleming')) AS o(code, first, last);
ALTER TABLE _pa_op ADD COLUMN site_id text, ADD COLUMN wc_id text, ADD COLUMN wc_type text;
UPDATE _pa_op o SET site_id = s.id FROM _pa_site s WHERE s.n = 1 + (o.n - 1) % (SELECT count(*) FROM _pa_site);
UPDATE _pa_op o SET wc_id = w.id, wc_type = w.type
FROM (SELECT o2.id AS op_id, (SELECT w.id FROM "WorkCenter" w WHERE w."locationId" = o2.site_id AND w."isActive" AND w.type IS NOT NULL
        ORDER BY abs(hashtext(w.id || o2.code)) LIMIT 1) AS wid FROM _pa_op o2) x
JOIN "WorkCenter" w ON w.id = x.wid WHERE x.op_id = o.id;

INSERT INTO "Operator" (id, "employeeCode", "firstName", "lastName", email, phone, "homeLocationId", "homeWorkCenterId", "hireDate", status, "isActive", "createdAt", "updatedAt")
SELECT o.id, o.code, o.first, o.last, NULL, '(' || (ARRAY['704', '517', '269', '616', '980'])[1 + o.n % 5] || ') 555-01' || lpad((10 + o.n)::text, 2, '0'),
       o.site_id, o.wc_id, (SELECT today FROM _pa_ctx) - ((200 + abs(hashtext(o.code)) % 3000) * interval '1 day'), 'ACTIVE', true, now(), now()
FROM _pa_op o
ON CONFLICT DO NOTHING;

INSERT INTO "OperatorSkill" (id, "operatorId", "workCenterTypeId", "skillLevel", "certifiedDate", "expiresAt", "certificationRef", "isActive", "createdAt", "updatedAt")
SELECT 'pa-sk-' || o.code || '-' || t.id, o.id, t.id,
       (ARRAY['STANDARD', 'ADVANCED', 'EXPERT', 'NOVICE'])[1 + abs(hashtext(o.code || t.id)) % 4]::"SkillLevel",
       (SELECT today FROM _pa_ctx) - ((60 + abs(hashtext(o.code || t.id)) % 700) * interval '1 day'),
       CASE WHEN abs(hashtext(o.code || t.id)) % 5 = 0 THEN (SELECT today FROM _pa_ctx) + ((abs(hashtext(t.id || o.code)) % 80) - 20) * interval '1 day' END,
       NULL, true, now(), now()
FROM _pa_op o JOIN "WorkCenterType" t ON t.id = o.wc_type OR abs(hashtext(o.code || t.id)) % 4 = 0
WHERE EXISTS (SELECT 1 FROM "Operator" x WHERE x.id = o.id)
ON CONFLICT DO NOTHING;

-- ── Training courses ───────────────────────────────────────────────────────────────────────────
INSERT INTO "SafetyTrainingCourse" (id, "tenantId", code, title, description, category, "deliveryMethod", "durationMinutes", "validityMonths", "passingScore",
                                    "hasAssessment", version, "isActive", "requiredForRoles", prerequisites, "createdAt", "updatedAt")
SELECT c.id, (SELECT tenant FROM _pa_ctx), c.code, c.title, c.descr, c.cat::"TrainingCategory", c.method::"TrainingDeliveryMethod", c.mins, c.valid, c.pass,
       c.pass IS NOT NULL, 1, true, c.roles::jsonb, '[]'::jsonb, (SELECT today FROM _pa_ctx) - interval '400 days', now()
FROM (VALUES
 ('pa-crs-orient', 'NEW-HIRE-SAFETY', 'New hire safety orientation', 'Plant rules, hazard communication, emergency exits, reporting injuries and near misses.', 'ONBOARDING', 'IN_PERSON', 240, NULL, 80, '[]'),
 ('pa-crs-ppe', 'PPE-STEEL', 'PPE for steel handling', 'Cut-resistant gloves and sleeves, metatarsal boots, eye and hearing protection for sheet, plate and bar handling.', 'PPE', 'IN_PERSON', 60, 12, NULL, '[]'),
 ('pa-crs-loto', 'LOTO-AUTH', 'Lockout/tagout, authorized employee', 'OSHA 1910.147 energy control: locks, tags, verification of zero energy on saws, shears and lasers.', 'LOTO', 'BLENDED', 180, 12, 85, '["MAINTENANCE_MANAGER","OPERATOR_SAW","OPERATOR_SHEAR","OPERATOR_PLASMA","OPERATOR_ROUTER","OPERATOR_GENERAL","WORKCENTER_LEAD"]'),
 ('pa-crs-fork', 'FORKLIFT-CERT', 'Powered industrial truck operator', 'OSHA 1910.178 classroom and driving evaluation: sit-down counterbalance, long loads and coil handling.', 'FORKLIFT', 'BLENDED', 300, 36, 80, '["MATERIAL_HANDLER","RECEIVING_CLERK","SHIPPING_COORDINATOR"]'),
 ('pa-crs-crane', 'CRANE-OPERATOR', 'Overhead crane and hoist operator', 'Pre-use inspection, pendant and radio control, load charts, plate clamps and magnets.', 'CRANE_RIGGING', 'ON_THE_JOB', 240, 36, 80, '[]'),
 ('pa-crs-rigging', 'RIGGING-SLINGS', 'Rigging and sling inspection', 'Wire rope, chain and synthetic slings: inspection, capacity, angles and edge protection.', 'CRANE_RIGGING', 'IN_PERSON', 120, 24, 80, '[]'),
 ('pa-crs-hotwork', 'HOT-WORK', 'Hot work and fire watch', 'Permits, fire watch duties, spark containment for plasma, torch cutting and welding.', 'HOT_WORK', 'IN_PERSON', 90, 12, 80, '[]'),
 ('pa-crs-saw', 'SAW-OPERATION', 'Band and cold saw operation', 'Safe setup, blade changes, bundle cutting, guarding and chip handling.', 'MACHINE_GUARDING', 'ON_THE_JOB', 240, 24, NULL, '["OPERATOR_SAW"]'),
 ('pa-crs-shear', 'SHEAR-OPERATION', 'Shear operation and guarding', 'Hold-downs, light curtains, back gauge setup and handling sheared edges.', 'MACHINE_GUARDING', 'ON_THE_JOB', 240, 24, NULL, '["OPERATOR_SHEAR"]'),
 ('pa-crs-laser', 'LASER-SAFETY', 'Laser cutting safety (Class 4 enclosure)', 'Enclosure interlocks, assist gases, fume extraction and fire response.', 'MACHINE_GUARDING', 'BLENDED', 120, 24, 80, '[]'),
 ('pa-crs-hazcom', 'HAZCOM-GHS', 'Hazard communication (GHS)', 'Safety data sheets, labels, cutting fluids, coatings and galvanized fumes.', 'CHEMICAL_HAZMAT', 'E_LEARNING', 45, 12, 80, '[]'),
 ('pa-crs-fall', 'FALL-PROTECTION', 'Fall protection for truck loading', 'Flatbed tarping, harnesses and the tarping platform.', 'FALL_PROTECTION', 'IN_PERSON', 90, 12, NULL, '["SHIPPING_COORDINATOR","MATERIAL_HANDLER"]'),
 ('pa-crs-fire', 'FIRE-EXTINGUISHER', 'Fire extinguisher use', 'PASS method with live practice; class of fire and extinguisher locations.', 'EMERGENCY_RESPONSE', 'IN_PERSON', 60, 12, NULL, '[]'),
 ('pa-crs-firstaid', 'FIRST-AID-CPR', 'First aid, CPR and AED', 'Red Cross first aid, CPR and AED certification for shift responders.', 'FIRST_AID', 'EXTERNAL', 300, 24, NULL, '[]'),
 ('pa-crs-supv', 'SUPV-SAFETY', 'Safety leadership for supervisors', 'Incident investigation, stop-work authority, job hazard analysis and coaching.', 'SUPERVISOR', 'VIRTUAL_LIVE', 240, 36, NULL, '["BRANCH_MANAGER","PRODUCTION_MANAGER","OPS_MANAGER","WORKCENTER_LEAD"]')
) AS c(id, code, title, descr, cat, method, mins, valid, pass, roles)
ON CONFLICT DO NOTHING;

-- Who takes what. A person is a login, or an operator (by the operator's id) when they have no login.
CREATE TEMP TABLE _pa_person ON COMMIT DROP AS
SELECT u.id, u.role::text AS role, false AS shop, row_number() OVER (ORDER BY u."createdAt", u.id) AS n
FROM "User" u WHERE u."isActive" AND u."customerId" IS NULL AND u.role::text NOT IN ('CUSTOMER_ADMIN', 'CUSTOMER_BUYER', 'CUSTOMER_VIEWER', 'SUPPLIER_USER', 'CARRIER_USER');
INSERT INTO _pa_person SELECT o.id, 'OPERATOR', true, 1000 + o.n FROM _pa_op o WHERE EXISTS (SELECT 1 FROM "Operator" x WHERE x.id = o.id);

CREATE TEMP TABLE _pa_need ON COMMIT DROP AS
SELECT p.id AS person, p.n, c.id AS course, c."validityMonths" AS valid, c."passingScore" AS pass, abs(hashtext(p.id || c.id)) AS h
FROM _pa_person p JOIN "SafetyTrainingCourse" c ON c.id LIKE 'pa-crs-%'
WHERE c.id IN ('pa-crs-orient', 'pa-crs-ppe', 'pa-crs-hazcom', 'pa-crs-fire')
   OR (p.shop AND c.id IN ('pa-crs-loto', 'pa-crs-fork', 'pa-crs-crane', 'pa-crs-rigging'))
   OR (p.shop AND c.id = 'pa-crs-saw' AND abs(hashtext(p.id)) % 3 <> 1)
   OR (p.shop AND c.id = 'pa-crs-shear' AND abs(hashtext(p.id)) % 3 <> 2)
   OR (p.shop AND c.id IN ('pa-crs-hotwork', 'pa-crs-laser') AND abs(hashtext(p.id || c.id)) % 2 = 0)
   OR (p.shop AND c.id = 'pa-crs-firstaid' AND p.n % 4 = 0)
   OR (p.role IN ('SUPER_ADMIN', 'TENANT_OWNER', 'ADMIN', 'BRANCH_MANAGER', 'PRODUCTION_MANAGER', 'OPS_MANAGER', 'WORKCENTER_LEAD', 'MAINTENANCE_MANAGER') AND c.id IN ('pa-crs-supv', 'pa-crs-firstaid'))
   OR (p.role IN ('SHIPPING_COORDINATOR', 'MATERIAL_HANDLER', 'RECEIVING_CLERK', 'INVENTORY_MANAGER') AND c.id IN ('pa-crs-fork', 'pa-crs-fall'))
   OR (p.role IN ('OPERATOR_SAW', 'MILL_OPERATOR') AND c.id IN ('pa-crs-saw', 'pa-crs-loto', 'pa-crs-crane'));

-- Each need is done (certificate valid, running out soon, or already run out) or still open (due ahead, or overdue).
ALTER TABLE _pa_need ADD COLUMN outcome text, ADD COLUMN done_at timestamp, ADD COLUMN due timestamp;
UPDATE _pa_need SET outcome = CASE
  WHEN h % 20 = 0 THEN 'OVERDUE'
  WHEN h % 20 = 1 THEN 'OPEN'
  WHEN valid IS NOT NULL AND h % 20 IN (2, 3, 4) THEN 'EXPIRING'
  WHEN valid IS NOT NULL AND h % 20 = 5 THEN 'EXPIRED'
  ELSE 'VALID' END;
UPDATE _pa_need n SET done_at = CASE n.outcome
  WHEN 'EXPIRING' THEN c.today + ((3 + n.h % 26) * interval '1 day') - n.valid * interval '1 month' + interval '8 hours'
  WHEN 'EXPIRED' THEN c.today - ((4 + n.h % 40) * interval '1 day') - n.valid * interval '1 month' + interval '8 hours'
  WHEN 'VALID' THEN c.today - ((2 + n.h % 85) * interval '1 day') - (CASE WHEN n.valid IS NULL THEN (n.h % 3) * 200 ELSE 0 END) * interval '1 day' + interval '8 hours'
  END,
  due = CASE n.outcome WHEN 'OVERDUE' THEN c.today - ((3 + n.h % 25) * interval '1 day') WHEN 'OPEN' THEN c.today + ((7 + n.h % 40) * interval '1 day') END
FROM _pa_ctx c;
UPDATE _pa_need SET due = done_at - interval '8 hours' + interval '7 days' WHERE due IS NULL;

INSERT INTO "SafetyTrainingAssignment" (id, "tenantId", "courseId", "userId", status, "assignedById", "assignedAt", "dueDate", "escalationLevel", notes, "createdAt", "updatedAt")
SELECT 'pa-asg-' || md5(n.person || n.course), (SELECT tenant FROM _pa_ctx), n.course, n.person,
       (CASE WHEN n.done_at IS NOT NULL THEN 'COMPLETED' WHEN n.outcome = 'OVERDUE' THEN 'OVERDUE' ELSE 'ASSIGNED' END)::"TrainingAssignmentStatus",
       (SELECT admin_id FROM _pa_ctx), COALESCE(n.done_at - interval '21 days', n.due - interval '30 days'), n.due, CASE WHEN n.outcome = 'OVERDUE' THEN 1 ELSE 0 END,
       NULL, COALESCE(n.done_at - interval '21 days', n.due - interval '30 days'), now()
FROM _pa_need n
ON CONFLICT DO NOTHING;

INSERT INTO "SafetyTrainingCompletion" (id, "assignmentId", "courseId", "userId", "completedAt", "expiresAt", score, passed, "instructorId", "instructorName", "certificateNumber", notes, "createdAt")
SELECT 'pa-cmp-' || md5(n.person || n.course), 'pa-asg-' || md5(n.person || n.course), n.course, n.person, n.done_at,
       CASE WHEN n.valid IS NOT NULL THEN n.done_at + n.valid * interval '1 month' END,
       CASE WHEN n.pass IS NOT NULL THEN n.pass + (n.h % (101 - n.pass)) END, true, (SELECT admin_id FROM _pa_ctx),
       (ARRAY['Angela Ruiz, EHS Manager', 'Greg Paulson, Safety Coordinator', 'Midwest Safety Council', 'American Red Cross'])[1 + n.h % 4],
       'TC-' || to_char(n.done_at, 'YYMM') || '-' || lpad((n.h % 10000)::text, 4, '0'), NULL, n.done_at
FROM _pa_need n WHERE n.done_at IS NOT NULL AND EXISTS (SELECT 1 FROM "SafetyTrainingAssignment" a WHERE a.id = 'pa-asg-' || md5(n.person || n.course))
ON CONFLICT DO NOTHING;

-- ── Contractor companies and workers ───────────────────────────────────────────────────────────
INSERT INTO "SafetyContractorCompany" (id, "tenantId", "companyName", "contactName", "contactEmail", "contactPhone", "insuranceExpiresAt", "insuranceVerified",
                                       "safetyProgramVerified", "approvalStatus", "approvedById", "approvedAt", notes, "isActive", "createdAt", "updatedAt")
SELECT c.id, (SELECT tenant FROM _pa_ctx), c.name, c.contact, c.email, c.phone, (SELECT today FROM _pa_ctx) + c.ins_days * interval '1 day', c.verified, c.verified, c.status,
       CASE WHEN c.status = 'APPROVED' THEN (SELECT admin_id FROM _pa_ctx) END, CASE WHEN c.status = 'APPROVED' THEN (SELECT today FROM _pa_ctx) - interval '200 days' END,
       c.notes, true, (SELECT today FROM _pa_ctx) - interval '240 days', now()
FROM (VALUES
 ('pa-cc-crane', 'Great Lakes Crane & Hoist Service', 'Rick Bauman', 'rbauman@glcranehoist.com', '(616) 555-0142', 210, true, 'APPROVED', 'Annual and monthly crane inspections, hoist repair.'),
 ('pa-cc-elec', 'Midwest Industrial Electric', 'Tina Sorensen', 'dispatch@mw-industrial-electric.com', '(517) 555-0178', 18, true, 'APPROVED', 'Electrical service; certificate of insurance renews this month.'),
 ('pa-cc-fire', 'Carolina Fire Protection', 'Wade Carter', 'service@carolinafireprotection.com', '(704) 555-0119', 300, true, 'APPROVED', 'Extinguisher and sprinkler inspections.'),
 ('pa-cc-laser', 'Precision Laser Service Group', 'Sanjay Patel', 'field@precisionlaserservice.com', '(248) 555-0163', 145, true, 'APPROVED', 'Fiber laser resonator and optics service.'),
 ('pa-cc-hyd', 'Wolverine Hydraulic Repair', 'Dale Kruger', 'shop@wolverinehydraulic.com', '(269) 555-0137', 95, true, 'APPROVED', 'Cylinder rebuilds and hydraulic power units.'),
 ('pa-cc-door', 'Tri-County Overhead Door', 'Lisa Moreno', 'office@tricountydoor.com', '(980) 555-0104', -12, true, 'APPROVED', 'Dock doors and levelers. Insurance lapsed: new certificate requested.'),
 ('pa-cc-mech', 'Piedmont Mechanical Contractors', 'Jason Whitley', 'jwhitley@piedmontmech.com', '(704) 555-0181', 260, true, 'APPROVED', 'HVAC, compressed air piping and boilers.'),
 ('pa-cc-clean', 'Lakeshore Industrial Cleaning', 'Monica Hale', 'scheduling@lakeshoreindustrial.com', '(616) 555-0190', 330, false, 'PENDING', 'Pit and sump cleaning. Safety program under review.')
) AS c(id, name, contact, email, phone, ins_days, verified, status, notes)
ON CONFLICT DO NOTHING;

INSERT INTO "SafetyContractorWorker" (id, "companyId", "firstName", "lastName", email, phone, "orientationCompletedAt", "siteTrainingExpires", "siteAccessApproved", "isActive", "createdAt", "updatedAt")
SELECT w.id, w.company, w.first, w.last, NULL, w.phone,
       CASE WHEN w.oriented THEN (SELECT today FROM _pa_ctx) - w.days * interval '1 day' END,
       CASE WHEN w.oriented THEN (SELECT today FROM _pa_ctx) - w.days * interval '1 day' + interval '12 months' END,
       w.oriented, true, (SELECT today FROM _pa_ctx) - interval '230 days', now()
FROM (VALUES
 ('pa-cw-01', 'pa-cc-crane', 'Rick', 'Bauman', '(616) 555-0143', true, 120), ('pa-cw-02', 'pa-cc-crane', 'Tony', 'Vander Meer', '(616) 555-0144', true, 75),
 ('pa-cw-03', 'pa-cc-crane', 'Josh', 'Kamphuis', '(616) 555-0145', true, 380), ('pa-cw-04', 'pa-cc-elec', 'Brian', 'Okafor', '(517) 555-0179', true, 60),
 ('pa-cw-05', 'pa-cc-elec', 'Steve', 'Lutz', '(517) 555-0180', true, 200), ('pa-cw-06', 'pa-cc-elec', 'Amber', 'Rhodes', '(517) 555-0181', false, 0),
 ('pa-cw-07', 'pa-cc-fire', 'Wade', 'Carter', '(704) 555-0120', true, 90), ('pa-cw-08', 'pa-cc-fire', 'Curtis', 'Blanton', '(704) 555-0121', true, 150),
 ('pa-cw-09', 'pa-cc-laser', 'Sanjay', 'Patel', '(248) 555-0164', true, 40), ('pa-cw-10', 'pa-cc-laser', 'Eric', 'Lundgren', '(248) 555-0165', true, 300),
 ('pa-cw-11', 'pa-cc-hyd', 'Dale', 'Kruger', '(269) 555-0138', true, 110), ('pa-cw-12', 'pa-cc-hyd', 'Matt', 'Brennan', '(269) 555-0139', true, 30),
 ('pa-cw-13', 'pa-cc-hyd', 'Paul', 'Szczepanski', '(269) 555-0140', true, 250), ('pa-cw-14', 'pa-cc-door', 'Ron', 'Daniels', '(980) 555-0105', true, 170),
 ('pa-cw-15', 'pa-cc-door', 'Luis', 'Navarro', '(980) 555-0106', true, 50), ('pa-cw-16', 'pa-cc-mech', 'Jason', 'Whitley', '(704) 555-0182', true, 140),
 ('pa-cw-17', 'pa-cc-mech', 'Derrick', 'Moss', '(704) 555-0183', true, 65), ('pa-cw-18', 'pa-cc-mech', 'Kenny', 'Pham', '(704) 555-0184', true, 20),
 ('pa-cw-19', 'pa-cc-mech', 'Gary', 'Ellison', '(704) 555-0185', true, 355), ('pa-cw-20', 'pa-cc-clean', 'Monica', 'Hale', '(616) 555-0191', false, 0),
 ('pa-cw-21', 'pa-cc-clean', 'Trevor', 'Ainsworth', '(616) 555-0192', false, 0), ('pa-cw-22', 'pa-cc-laser', 'Will', 'Okonkwo', '(248) 555-0166', true, 85),
 ('pa-cw-23', 'pa-cc-elec', 'Nick', 'Ferraro', '(517) 555-0182', true, 130), ('pa-cw-24', 'pa-cc-fire', 'Dwayne', 'Pittman', '(704) 555-0122', true, 220),
 ('pa-cw-25', 'pa-cc-crane', 'Aaron', 'Dekker', '(616) 555-0146', true, 15)
) AS w(id, company, first, last, phone, oriented, days)
ON CONFLICT DO NOTHING;

-- ── 60 days of sign-ins at the branches ────────────────────────────────────────────────────────
CREATE TEMP TABLE _pa_host ON COMMIT DROP AS
SELECT u.id, u."firstName" || ' ' || u."lastName" AS name, row_number() OVER (ORDER BY u."createdAt", u.id) AS n
FROM "User" u WHERE u."isActive" AND u."customerId" IS NULL AND u.role::text NOT IN ('CUSTOMER_ADMIN', 'CUSTOMER_BUYER', 'CUSTOMER_VIEWER', 'SUPPLIER_USER', 'CARRIER_USER');
CREATE TEMP TABLE _pa_guest ON COMMIT DROP AS
SELECT * FROM (VALUES
 (1, 'Karen Mitchell', 'Nucor Steel', 'VISITOR', 'Mill quality review'), (2, 'Doug Freeman', 'Ryerson', 'VISITOR', 'Toll processing discussion'),
 (3, 'Heather Lang', 'Consumers Energy', 'VISITOR', 'Electrical service upgrade survey'), (4, 'Omar Haddad', 'Grainger', 'VENDOR', 'MRO vending restock'),
 (5, 'Sam Rutledge', 'Fastenal', 'VENDOR', 'Vending machine service'), (6, 'Brett Coleman', 'Old Dominion Freight Line', 'DRIVER', 'Outbound pickup'),
 (7, 'Luis Moreno', 'Estes Express', 'DRIVER', 'Outbound pickup'), (8, 'Dana Whitaker', 'Zurich Risk Engineering', 'VISITOR', 'Insurance loss-control visit'),
 (9, 'Phil Jansen', 'Cleveland-Cliffs', 'VISITOR', 'Coil claim inspection'), (10, 'Rosa Jimenez', 'Airgas', 'VENDOR', 'Bulk nitrogen delivery'),
 (11, 'Terry Boone', 'Werner Enterprises', 'DRIVER', 'Inbound flatbed'), (12, 'Megan O''Neil', 'State OSHA Consultation', 'VISITOR', 'Voluntary consultation'),
 (13, 'Craig Lowery', 'Steel Dynamics', 'VISITOR', 'Supplier business review'), (14, 'Andrea Kim', 'Lincoln Electric', 'VENDOR', 'Consumables demo'),
 (15, 'Jerome Wallace', 'Landstar', 'DRIVER', 'Inbound coil load')) AS g(n, name, company, type, purpose);

CREATE TEMP TABLE _pa_visit ON COMMIT DROP AS
SELECT 'pa-vis-' || d || '-' || s.n || '-' || k AS id, s.id AS site_id, d, k, abs(hashtext(d || '-' || s.n || '-' || k)) AS h,
       (SELECT today FROM _pa_ctx) - d * interval '1 day' + interval '6 hours 30 minutes' + (abs(hashtext(k || '-' || d || s.n)) % 540) * interval '1 minute' AS signed_in
FROM generate_series(1, 60) AS d CROSS JOIN _pa_site s CROSS JOIN generate_series(1, 4) AS k
WHERE extract(isodow FROM (SELECT today FROM _pa_ctx) - d * interval '1 day') < 6
  AND k <= 1 + abs(hashtext(d || 'v' || s.n)) % 3 AND s.n <= 3;
ALTER TABLE _pa_visit ADD COLUMN worker text, ADD COLUMN guest int, ADD COLUMN host int, ADD COLUMN minutes int;
UPDATE _pa_visit SET
  worker = CASE WHEN h % 5 < 2 THEN (ARRAY['pa-cw-01', 'pa-cw-02', 'pa-cw-04', 'pa-cw-05', 'pa-cw-07', 'pa-cw-08', 'pa-cw-09', 'pa-cw-11', 'pa-cw-12', 'pa-cw-16', 'pa-cw-17', 'pa-cw-18', 'pa-cw-22', 'pa-cw-23', 'pa-cw-24', 'pa-cw-10'])[1 + h % 16] END,
  guest = CASE WHEN h % 5 >= 2 THEN 1 + h % 15 END,
  host = 1 + h % GREATEST((SELECT count(*) FROM _pa_host), 1),
  minutes = CASE WHEN h % 5 < 2 THEN 150 + h % 360 ELSE 25 + h % 140 END;

-- Badge numbers in time order, continuing the V- series.
CREATE TEMP TABLE _pa_visit_all ON COMMIT DROP AS
SELECT v.id, v.site_id, v.signed_in, v.signed_in + v.minutes * interval '1 minute' AS signed_out, v.worker, v.guest, v.host FROM _pa_visit v;
-- On site right now: three contractors and two visitors at the first branch, signed in this morning.
INSERT INTO _pa_visit_all
SELECT 'pa-vis-now-' || x.k, (SELECT id FROM _pa_site WHERE n = 1), now() - x.hrs * interval '1 hour', NULL, x.worker, x.guest, x.k
FROM (VALUES (1, 4.5, 'pa-cw-01', NULL), (2, 3.0, 'pa-cw-09', NULL), (3, 1.5, 'pa-cw-17', NULL), (4, 1.0, NULL, 4), (5, 0.5, NULL, 6)) AS x(k, hrs, worker, guest);
-- None of the people on site now has another visit still open.
CREATE TEMP TABLE _pa_visit_num ON COMMIT DROP AS
SELECT v.*, 'V-' || lpad((COALESCE((SELECT max(substring("badgeNumber" FROM '^V-(\d+)$')::int) FROM "SafetyVisitorSignIn" WHERE id NOT LIKE 'pa-%'), 0)
  + row_number() OVER (ORDER BY v.signed_in, v.id))::text, 5, '0') AS badge
FROM _pa_visit_all v;

INSERT INTO "SafetyVisitorSignIn" (id, "tenantId", "locationId", "visitorName", company, "hostEmployeeId", "hostName", purpose, "badgeNumber", "signedInAt", "signedOutAt",
                                   "orientationConfirmed", nda_signed, "createdAt", "visitorType", "companyId", "workerId", email, phone, "signedInById", "signedOutById")
SELECT v.id, (SELECT tenant FROM _pa_ctx), v.site_id,
       COALESCE(w."firstName" || ' ' || w."lastName", g.name), COALESCE(c."companyName", g.company), h.id, h.name,
       COALESCE(CASE c.id WHEN 'pa-cc-crane' THEN 'Monthly crane inspection' WHEN 'pa-cc-elec' THEN 'Electrical repair' WHEN 'pa-cc-fire' THEN 'Extinguisher inspection'
                WHEN 'pa-cc-laser' THEN 'Laser service call' WHEN 'pa-cc-hyd' THEN 'Hydraulic cylinder repair' WHEN 'pa-cc-mech' THEN 'Compressed air piping' END, g.purpose),
       v.badge, v.signed_in, v.signed_out, true, w.id IS NOT NULL OR g.type = 'VISITOR', v.signed_in,
       CASE WHEN w.id IS NOT NULL THEN 'CONTRACTOR' ELSE g.type END, c.id, w.id, NULL, COALESCE(w.phone, NULL), (SELECT admin_id FROM _pa_ctx),
       CASE WHEN v.signed_out IS NOT NULL THEN (SELECT admin_id FROM _pa_ctx) END
FROM _pa_visit_num v
LEFT JOIN "SafetyContractorWorker" w ON w.id = v.worker
LEFT JOIN "SafetyContractorCompany" c ON c.id = w."companyId"
LEFT JOIN _pa_guest g ON g.n = v.guest
LEFT JOIN _pa_host h ON h.n = 1 + (v.host - 1) % GREATEST((SELECT count(*) FROM _pa_host), 1)
WHERE COALESCE(w.id, g.name) IS NOT NULL
ON CONFLICT DO NOTHING;

UPDATE "SafetyContractorWorker" w SET "badgeNumber" = x.badge
FROM (SELECT DISTINCT ON ("workerId") "workerId", "badgeNumber" AS badge FROM "SafetyVisitorSignIn" WHERE id LIKE 'pa-vis-%' AND "workerId" IS NOT NULL ORDER BY "workerId", "signedInAt" DESC) x
WHERE w.id = x."workerId" AND w.id LIKE 'pa-cw-%' AND w."badgeNumber" IS DISTINCT FROM x.badge;

-- ── Visits announced ahead ─────────────────────────────────────────────────────────────────────
CREATE TEMP TABLE _pa_inv ON COMMIT DROP AS
SELECT * FROM (VALUES
 (1, 0, 13, 'pa-cw-04', NULL, 'CONTRACTOR', NULL, NULL, 'Replace contactor on saw line', 'PENDING'),
 (2, 0, 15, 'pa-cw-11', NULL, 'CONTRACTOR', NULL, NULL, 'Shear hold-down cylinder rebuild', 'PENDING'),
 (3, 0, 10, NULL, NULL, 'VISITOR', 'Elaine Brooks', 'Cleveland-Cliffs', 'Quarterly supplier review', 'PENDING'),
 (4, 1, 9, 'pa-cw-02', NULL, 'CONTRACTOR', NULL, NULL, 'Monthly crane inspection', 'PENDING'),
 (5, 1, 14, NULL, NULL, 'DRIVER', 'Marco Silva', 'Old Dominion Freight Line', 'Scheduled outbound pickup', 'PENDING'),
 (6, 2, 8, 'pa-cw-16', NULL, 'CONTRACTOR', NULL, NULL, 'Compressed air leak survey', 'PENDING'),
 (7, 3, 11, NULL, NULL, 'VISITOR', 'Raj Mehta', 'Zurich Risk Engineering', 'Loss-control follow-up', 'PENDING'),
 (8, 4, 7, 'pa-cw-10', NULL, 'CONTRACTOR', NULL, NULL, 'Laser resonator preventive service', 'PENDING'),
 (9, 6, 9, 'pa-cw-07', NULL, 'CONTRACTOR', NULL, NULL, 'Annual fire extinguisher inspection', 'PENDING'),
 (10, -3, 9, 'pa-cw-12', NULL, 'CONTRACTOR', NULL, NULL, 'Hydraulic hose replacement', 'COMPLETED'),
 (11, -5, 10, NULL, NULL, 'VISITOR', 'Karen Mitchell', 'Nucor Steel', 'Mill quality review', 'COMPLETED'),
 (12, -2, 13, 'pa-cw-23', NULL, 'CONTRACTOR', NULL, NULL, 'Panel inspection', 'CANCELLED')
) AS i(n, day_off, hour, worker, x, type, name, company, purpose, status);

INSERT INTO "ContractorInvitation" (id, "tenantId", "inviteNumber", "locationId", "companyId", "workerId", "visitorType", "visitorName", "visitorCompany", email, phone,
                                    "hostUserId", "hostName", purpose, "expectedArrival", "expectedDeparture", status, notes, "createdById", "createdAt", "updatedAt")
SELECT 'pa-inv-' || i.n, (SELECT tenant FROM _pa_ctx),
       'INV-' || lpad((COALESCE((SELECT max(substring("inviteNumber" FROM '^INV-(\d+)$')::int) FROM "ContractorInvitation" WHERE id NOT LIKE 'pa-%'), 0) + i.n)::text, 5, '0'),
       (SELECT id FROM _pa_site WHERE n = 1 + i.n % LEAST(3, (SELECT count(*) FROM _pa_site))), w."companyId", w.id, i.type,
       COALESCE(w."firstName" || ' ' || w."lastName", i.name), COALESCE(c."companyName", i.company), NULL, COALESCE(w.phone, NULL),
       h.id, h.name, i.purpose, (SELECT today FROM _pa_ctx) + i.day_off * interval '1 day' + i.hour * interval '1 hour',
       (SELECT today FROM _pa_ctx) + i.day_off * interval '1 day' + (i.hour + 3) * interval '1 hour', i.status, NULL, (SELECT admin_id FROM _pa_ctx),
       (SELECT today FROM _pa_ctx) + (LEAST(i.day_off, 0) - 4) * interval '1 day', now()
FROM _pa_inv i
LEFT JOIN "SafetyContractorWorker" w ON w.id = i.worker
LEFT JOIN "SafetyContractorCompany" c ON c.id = w."companyId"
LEFT JOIN _pa_host h ON h.n = 1 + (i.n - 1) % GREATEST((SELECT count(*) FROM _pa_host), 1)
WHERE EXISTS (SELECT 1 FROM _pa_site)
ON CONFLICT DO NOTHING;

-- ── Document counters move past the numbers used here ─────────────────────────────────────────
INSERT INTO "DocumentCounter" (series, "lastNumber", "updatedAt")
SELECT x.series, x.top, now() FROM (
  SELECT 'SEQ:MO-' || (SELECT yr FROM _pa_ctx) || '-' AS series, COALESCE(max(substring("woNumber" FROM '^MO-' || (SELECT yr FROM _pa_ctx) || '-(\d+)$')::int), 0) AS top FROM "MaintenanceOrder"
  UNION ALL SELECT 'VISITOR-BADGE', COALESCE(max(substring("badgeNumber" FROM '^V-(\d+)$')::int), 0) FROM "SafetyVisitorSignIn"
  UNION ALL SELECT 'CONTRACTOR-INVITE', COALESCE(max(substring("inviteNumber" FROM '^INV-(\d+)$')::int), 0) FROM "ContractorInvitation"
) x WHERE x.top > 0
ON CONFLICT (series) DO UPDATE SET "lastNumber" = EXCLUDED."lastNumber", "updatedAt" = now() WHERE "DocumentCounter"."lastNumber" < EXCLUDED."lastNumber";

COMMIT;
