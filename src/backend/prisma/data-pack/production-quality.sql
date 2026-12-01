-- STEELWISE data pack: production quality.
-- Paste all of this into the SQL Editor and click Run. It runs as one transaction and is safe to run twice:
-- every row has a fixed id (starting pqdp-), and a row that is already there is left alone.
--
-- What it adds:
--   6 inspection plans with 20 characteristics (saw, shear, laser, plasma, slitting, cut-to-length)
--   64 working days of inspections, two a day on the first two machines of each kind the database has,
--   with every reading (the SPC charts are worked out from them)
--   25 nonconformances in every state, with dispositions, sign-offs and costs; two of them hold a stock item
-- It reads the machines, jobs, stock items, customers and people that are already in the database and adds none.
-- A kind of work with no machine gets its plan and no readings. To take it all out again: remove-production-quality.sql.
-- Written by qa/tools/production-quality-data-pack.mjs. Do not edit by hand.

BEGIN;

-- A number between 0 and 1, and a bell-curve number, from a piece of text: the same text always gives the same number.
CREATE OR REPLACE FUNCTION pg_temp.pq_u(seed text, part int) RETURNS double precision LANGUAGE sql IMMUTABLE AS
$f$ SELECT (('x' || substr(md5(seed), 1 + 8 * part, 8))::bit(32)::bigint)::double precision / 4294967296.0 $f$;
CREATE OR REPLACE FUNCTION pg_temp.pq_z(seed text) RETURNS double precision LANGUAGE sql IMMUTABLE AS
$f$ SELECT sqrt(-2 * ln(pg_temp.pq_u(seed, 0) + 1e-12)) * cos(2 * pi() * pg_temp.pq_u(seed, 1)) $f$;

-- The people the records are signed by: quality staff where there are any, otherwise a manager.
CREATE TEMP TABLE pq_people ON COMMIT DROP AS
SELECT
  (SELECT id FROM "User" WHERE "isActive" AND role::text IN ('QC_INSPECTOR', 'QC_MANAGER', 'PRODUCTION_MANAGER', 'OPS_MANAGER', 'BRANCH_MANAGER', 'ADMIN', 'TENANT_OWNER', 'SUPER_ADMIN')
     ORDER BY array_position(ARRAY['QC_INSPECTOR', 'QC_MANAGER', 'PRODUCTION_MANAGER', 'OPS_MANAGER', 'BRANCH_MANAGER', 'ADMIN', 'TENANT_OWNER', 'SUPER_ADMIN'], role::text), (email ILIKE '%qa.test'), "createdAt" LIMIT 1) AS inspector,
  (SELECT id FROM "User" WHERE "isActive" AND role::text IN ('QC_MANAGER', 'PRODUCTION_MANAGER', 'OPS_MANAGER', 'BRANCH_MANAGER', 'ADMIN', 'TENANT_OWNER', 'SUPER_ADMIN')
     ORDER BY array_position(ARRAY['QC_MANAGER', 'PRODUCTION_MANAGER', 'OPS_MANAGER', 'BRANCH_MANAGER', 'ADMIN', 'TENANT_OWNER', 'SUPER_ADMIN'], role::text), (email ILIKE '%qa.test'), "createdAt" LIMIT 1) AS manager;

CREATE TEMP TABLE pq_plan (plan_key text, n int, name text, op text, description text, types text[]) ON COMMIT DROP;
INSERT INTO pq_plan VALUES
  ('saw', 1, 'Saw cutting: bar, tube and structural', 'SAW', 'Cut-to-length work on the band saws and cold saws. Length is checked every 25 pieces against the length on the job; squareness and burr on the first piece of each set-up.', ARRAY['SAW']),
  ('shear', 2, 'Shearing: sheet and plate blanks', 'SHEAR', 'Blanks sheared to size. Length and width every 20 blanks, squareness at each set-up, burr on the first blank.', ARRAY['SHEAR']),
  ('laser', 3, 'Laser cutting: profiles and holes', 'LASER', 'Laser-cut parts. One profile dimension and one hole are measured on every tenth part; dross on the first part.', ARRAY['LASER']),
  ('plasma', 4, 'Plasma cutting: plate', 'PLASMA', 'Plasma-cut plate. One profile dimension on every tenth part; bevel and dross on the first part.', ARRAY['PLASMA']),
  ('slit', 5, 'Slitting: coil to slit width', 'SLITTER', 'Slit coil. Width on five strands at each set-up; edge burr and camber on the first coil.', ARRAY['SLITTER', 'SLITTING', 'SLIT']),
  ('ctl', 6, 'Cut-to-length: sheet from coil', 'CTL', 'Levelled and cut sheet. Length and thickness every 50 sheets, squareness and flatness at each set-up.', ARRAY['CTL', 'CUT_TO_LENGTH', 'LEVELER']);

CREATE TEMP TABLE pq_char (plan_key text, seq int, name text, unit text, basis text, lsl numeric, usl numeric, sample_size int, frequency text, frequency_n int, gauge text, targets numeric[], floor numeric) ON COMMIT DROP;
INSERT INTO pq_char VALUES
  ('saw', 1, 'Cut length', 'in', 'DEVIATION', -0.03::numeric, 0.03::numeric, 4, 'EVERY_N', 25::int, 'Steel rule and stop gauge', ARRAY[24, 36, 48, 60, 72, 96, 120, 144]::numeric[], NULL::numeric),
  ('saw', 2, 'Squareness of cut', 'in', 'VALUE', NULL::numeric, 0.02::numeric, 1, 'FIRST_PIECE', NULL::int, 'Machinist square and feeler gauge', NULL::numeric[], 0.0005::numeric),
  ('saw', 3, 'Burr height', 'in', 'VALUE', NULL::numeric, 0.015::numeric, 1, 'FIRST_PIECE', NULL::int, 'Height gauge', NULL::numeric[], 0.0005::numeric),
  ('shear', 1, 'Blank length', 'in', 'DEVIATION', -0.031::numeric, 0.031::numeric, 5, 'EVERY_N', 20::int, 'Steel tape, class 1', ARRAY[24, 36, 48, 60, 72, 96, 120, 144]::numeric[], NULL::numeric),
  ('shear', 2, 'Blank width', 'in', 'DEVIATION', -0.031::numeric, 0.031::numeric, 5, 'EVERY_N', 20::int, 'Steel tape, class 1', ARRAY[12, 18, 24, 30, 36, 48]::numeric[], NULL::numeric),
  ('shear', 3, 'Squareness (diagonal difference)', 'in', 'VALUE', NULL::numeric, 0.062::numeric, 1, 'EACH_SETUP', NULL::int, 'Steel tape, corner to corner', NULL::numeric[], 0.001::numeric),
  ('shear', 4, 'Burr height', 'in', 'VALUE', NULL::numeric, 0.01::numeric, 1, 'FIRST_PIECE', NULL::int, 'Height gauge', NULL::numeric[], 0.0005::numeric),
  ('laser', 1, 'Profile dimension', 'in', 'DEVIATION', -0.005::numeric, 0.005::numeric, 3, 'EVERY_N', 10::int, 'Digital caliper', ARRAY[4, 6, 8.5, 12, 18.25]::numeric[], NULL::numeric),
  ('laser', 2, 'Hole diameter', 'in', 'DEVIATION', -0.004::numeric, 0.004::numeric, 3, 'EVERY_N', 10::int, 'Pin gauge set', ARRAY[0.375, 0.5, 0.625, 0.75, 1]::numeric[], NULL::numeric),
  ('laser', 3, 'Dross height', 'in', 'VALUE', NULL::numeric, 0.005::numeric, 1, 'FIRST_PIECE', NULL::int, 'Height gauge', NULL::numeric[], 0.0002::numeric),
  ('plasma', 1, 'Profile dimension', 'in', 'DEVIATION', -0.045::numeric, 0.045::numeric, 3, 'EVERY_N', 10::int, 'Steel rule', ARRAY[6, 9, 12, 18, 24, 36]::numeric[], NULL::numeric),
  ('plasma', 2, 'Bevel angle', 'deg', 'VALUE', -3::numeric, 3::numeric, 1, 'FIRST_PIECE', NULL::int, 'Bevel protractor', NULL::numeric[], NULL::numeric),
  ('plasma', 3, 'Dross height', 'in', 'VALUE', NULL::numeric, 0.03::numeric, 1, 'FIRST_PIECE', NULL::int, 'Height gauge', NULL::numeric[], 0.001::numeric),
  ('slit', 1, 'Slit width', 'in', 'DEVIATION', -0.005::numeric, 0.005::numeric, 5, 'EACH_SETUP', NULL::int, 'Digital caliper', ARRAY[2.5, 4, 6.25, 8, 12]::numeric[], NULL::numeric),
  ('slit', 2, 'Edge burr', 'in', 'VALUE', NULL::numeric, 0.004::numeric, 1, 'FIRST_PIECE', NULL::int, 'Micrometer', NULL::numeric[], 0.0002::numeric),
  ('slit', 3, 'Camber in 8 ft', 'in', 'VALUE', NULL::numeric, 0.25::numeric, 1, 'FIRST_PIECE', NULL::int, 'Straight edge and taper gauge', NULL::numeric[], 0.005::numeric),
  ('ctl', 1, 'Sheet length', 'in', 'DEVIATION', 0::numeric, 0.125::numeric, 3, 'EVERY_N', 50::int, 'Steel tape, class 1', ARRAY[96, 120, 144]::numeric[], NULL::numeric),
  ('ctl', 2, 'Squareness (diagonal difference)', 'in', 'VALUE', NULL::numeric, 0.125::numeric, 1, 'EACH_SETUP', NULL::int, 'Steel tape, corner to corner', NULL::numeric[], 0.002::numeric),
  ('ctl', 3, 'Flatness', 'in', 'VALUE', NULL::numeric, 0.25::numeric, 1, 'EACH_SETUP', NULL::int, 'Straight edge and taper gauge', NULL::numeric[], 0.005::numeric),
  ('ctl', 4, 'Thickness', 'in', 'DEVIATION', -0.004::numeric, 0.004::numeric, 3, 'EVERY_N', 50::int, 'Micrometer', ARRAY[0.06, 0.075, 0.105, 0.135]::numeric[], NULL::numeric);

-- One row per chart: its usual centre and spread, the salt of its numbers, and the trouble it shows, if any.
CREATE TEMP TABLE pq_series (plan_key text, wc_idx int, seq int, mu numeric, sigma numeric, salt int, sp_type text, sp_from int, sp_to int, sp_delta numeric) ON COMMIT DROP;
INSERT INTO pq_series VALUES
  ('saw', 1, 1, 0.002, 0.0055, 3, 'shift', 54::int, 63::int, 0.016::numeric),
  ('saw', 1, 2, 0.008, 0.002, 25, NULL, NULL::int, NULL::int, NULL::numeric),
  ('saw', 1, 3, 0.006, 0.0015, 5, NULL, NULL::int, NULL::int, NULL::numeric),
  ('saw', 2, 1, -0.003, 0.007, 17, NULL, NULL::int, NULL::int, NULL::numeric),
  ('saw', 2, 2, 0.008, 0.002, 6, NULL, NULL::int, NULL::int, NULL::numeric),
  ('saw', 2, 3, 0.006, 0.0015, 12, NULL, NULL::int, NULL::int, NULL::numeric),
  ('shear', 1, 1, 0.001, 0.006, 14, NULL, NULL::int, NULL::int, NULL::numeric),
  ('shear', 1, 2, -0.002, 0.0065, 14, NULL, NULL::int, NULL::int, NULL::numeric),
  ('shear', 1, 3, 0.025, 0.007, 53, NULL, NULL::int, NULL::int, NULL::numeric),
  ('shear', 1, 4, 0.004, 0.0008, 2, 'trend', 40::int, 63::int, 0.0062::numeric),
  ('shear', 2, 1, 0.001, 0.006, 3, NULL, NULL::int, NULL::int, NULL::numeric),
  ('shear', 2, 2, -0.002, 0.0065, 14, NULL, NULL::int, NULL::int, NULL::numeric),
  ('shear', 2, 3, 0.025, 0.007, 63, NULL, NULL::int, NULL::int, NULL::numeric),
  ('shear', 2, 4, 0.004, 0.0008, 16, NULL, NULL::int, NULL::int, NULL::numeric),
  ('laser', 1, 1, 0.0003, 0.001, 3, NULL, NULL::int, NULL::int, NULL::numeric),
  ('laser', 1, 2, -0.0002, 0.0008, 2, 'shift', 20::int, 27::int, -0.0022::numeric),
  ('laser', 1, 3, 0.0018, 0.0005, 1, NULL, NULL::int, NULL::int, NULL::numeric),
  ('laser', 2, 1, 0.0003, 0.001, 11, NULL, NULL::int, NULL::int, NULL::numeric),
  ('laser', 2, 2, -0.0002, 0.0008, 5, NULL, NULL::int, NULL::int, NULL::numeric),
  ('laser', 2, 3, 0.0018, 0.0005, 16, NULL, NULL::int, NULL::int, NULL::numeric),
  ('plasma', 1, 1, 0.004, 0.009, 25, NULL, NULL::int, NULL::int, NULL::numeric),
  ('plasma', 1, 2, 0.6, 0.6, 2, NULL, NULL::int, NULL::int, NULL::numeric),
  ('plasma', 1, 3, 0.012, 0.003, 24, NULL, NULL::int, NULL::int, NULL::numeric),
  ('plasma', 2, 1, 0.006, 0.015, 6, NULL, NULL::int, NULL::int, NULL::numeric),
  ('plasma', 2, 2, 0.6, 0.6, 26, NULL, NULL::int, NULL::int, NULL::numeric),
  ('plasma', 2, 3, 0.012, 0.003, 45, NULL, NULL::int, NULL::int, NULL::numeric),
  ('slit', 1, 1, 0, 0.0011, 49, NULL, NULL::int, NULL::int, NULL::numeric),
  ('slit', 1, 2, 0.0015, 0.0004, 12, NULL, NULL::int, NULL::int, NULL::numeric),
  ('slit', 1, 3, 0.09, 0.03, 5, NULL, NULL::int, NULL::int, NULL::numeric),
  ('slit', 2, 1, 0, 0.0011, 8, NULL, NULL::int, NULL::int, NULL::numeric),
  ('slit', 2, 2, 0.0015, 0.0004, 17, NULL, NULL::int, NULL::int, NULL::numeric),
  ('slit', 2, 3, 0.09, 0.03, 21, NULL, NULL::int, NULL::int, NULL::numeric),
  ('ctl', 1, 1, 0.06, 0.012, 10, NULL, NULL::int, NULL::int, NULL::numeric),
  ('ctl', 1, 2, 0.05, 0.015, 41, NULL, NULL::int, NULL::int, NULL::numeric),
  ('ctl', 1, 3, 0.11, 0.03, 9, NULL, NULL::int, NULL::int, NULL::numeric),
  ('ctl', 1, 4, 0.0005, 0.0008, 6, NULL, NULL::int, NULL::int, NULL::numeric),
  ('ctl', 2, 1, 0.06, 0.012, 24, NULL, NULL::int, NULL::int, NULL::numeric),
  ('ctl', 2, 2, 0.05, 0.015, 16, NULL, NULL::int, NULL::int, NULL::numeric),
  ('ctl', 2, 3, 0.11, 0.03, 4, NULL, NULL::int, NULL::int, NULL::numeric),
  ('ctl', 2, 4, 0.0005, 0.0008, 20, NULL, NULL::int, NULL::int, NULL::numeric);

-- Plans and characteristics.
INSERT INTO "InspectionPlan" ("id", "planNumber", "name", "operationType", "description", "status", "revision", "createdById", "createdAt", "updatedAt")
SELECT 'pqdp-plan-' || p.plan_key,
       'IP-' || lpad(((SELECT coalesce(max(substring("planNumber" FROM '[0-9]+$')::int), 0) FROM "InspectionPlan" WHERE "id" NOT LIKE 'pqdp-%') + p.n)::text, 4, '0'),
       p.name, p.op, p.description, 'ACTIVE', 1, (SELECT manager FROM pq_people), now() - interval '120 days', now() - interval '120 days'
FROM pq_plan p
ON CONFLICT DO NOTHING;

INSERT INTO "InspectionCharacteristic" ("id", "planId", "sequence", "name", "unit", "basis", "nominal", "lsl", "usl", "sampleSize", "frequency", "frequencyN", "gauge", "isActive", "createdAt")
SELECT 'pqdp-char-' || c.plan_key || '-' || c.seq, 'pqdp-plan-' || c.plan_key, c.seq, c.name, c.unit, c.basis, 0, c.lsl, c.usl, c.sample_size, c.frequency, c.frequency_n, c.gauge, true, now() - interval '120 days'
FROM pq_char c
WHERE EXISTS (SELECT 1 FROM "InspectionPlan" WHERE "id" = 'pqdp-plan-' || c.plan_key)
ON CONFLICT DO NOTHING;

-- The first two machines of each kind, real ones before any left over from trials.
CREATE TEMP TABLE pq_wc ON COMMIT DROP AS
SELECT p.plan_key, w.rn::int AS wc_idx, w.id AS wc_id, w."locationId" AS loc_id
FROM pq_plan p
JOIN LATERAL (
  SELECT "id", "locationId", row_number() OVER (ORDER BY ("code" LIKE 'QA-%' OR "code" LIKE 'DEMO-%'), "code") AS rn
  FROM "WorkCenter" WHERE "isActive" AND upper("type") = ANY (p.types)
) w ON w.rn <= 2;

-- The last 64 working days before today, numbered 0 (oldest) to 63 (yesterday).
CREATE TEMP TABLE pq_day ON COMMIT DROP AS
SELECT (64 - rn)::int AS k, d::date AS d FROM (
  SELECT d, row_number() OVER (ORDER BY d DESC) AS rn
  FROM generate_series(current_date - 130, current_date - 1, interval '1 day') d
  WHERE extract(isodow FROM d) < 6
) x WHERE rn <= 64;

-- One inspection per machine, day and time of day.
CREATE TEMP TABLE pq_rec ON COMMIT DROP AS
SELECT 'pqdp-ir-' || w.plan_key || '-' || w.wc_idx || '-' || lpad(d.k::text, 2, '0') || '-' || s.slot AS id,
       w.plan_key, w.wc_idx, w.wc_id, w.loc_id, d.k, s.slot,
       d.d + CASE s.slot WHEN 0 THEN interval '13 hours 35 minutes' ELSE interval '18 hours 20 minutes' END
           + make_interval(mins => (floor(pg_temp.pq_u('at:' || w.plan_key || w.wc_idx || ':' || d.k || ':' || s.slot, 0) * 45))::int) AS at
FROM pq_wc w CROSS JOIN pq_day d CROSS JOIN (VALUES (0), (1)) s(slot);

INSERT INTO "InspectionRecord" ("id", "recordNumber", "planId", "planRevision", "stage", "jobId", "workCenterId", "locationId", "result", "inspectedById", "inspectedAt", "createdAt")
SELECT r.id,
       'IR-' || lpad(((SELECT coalesce(max(substring("recordNumber" FROM '[0-9]+$')::int), 0) FROM "InspectionRecord" WHERE "id" NOT LIKE 'pqdp-%') + row_number() OVER (ORDER BY r.at, r.id))::text, 6, '0'),
       'pqdp-plan-' || r.plan_key, 1, CASE r.slot WHEN 0 THEN 'FIRST_PIECE' ELSE 'IN_PROCESS' END,
       (SELECT j."id" FROM "Job" j JOIN pq_plan p ON p.plan_key = r.plan_key
         WHERE upper(j."operationType") = ANY (p.types) AND j."createdAt" <= r.at AND j."createdAt" > r.at - interval '21 days'
         ORDER BY j."createdAt" DESC, j."id" LIMIT 1),
       r.wc_id, r.loc_id, 'PASS', (SELECT inspector FROM pq_people), r.at, r.at
FROM pq_rec r
WHERE EXISTS (SELECT 1 FROM "InspectionPlan" WHERE "id" = 'pqdp-plan-' || r.plan_key)
ON CONFLICT DO NOTHING;

-- Every reading: centre + trouble of the day + spread x bell-curve number, to four places.
INSERT INTO "InspectionMeasurement" ("id", "recordId", "characteristicId", "sampleNo", "reading", "target", "value", "inSpec")
SELECT r.id || '-' || c.seq || '-' || n.s, r.id, 'pqdp-char-' || c.plan_key || '-' || c.seq, n.s,
       coalesce(t.target, 0) + v.value, t.target, v.value,
       (c.lsl IS NULL OR v.value >= c.lsl) AND (c.usl IS NULL OR v.value <= c.usl)
FROM pq_rec r
JOIN pq_char c ON c.plan_key = r.plan_key
JOIN pq_series p ON p.plan_key = r.plan_key AND p.wc_idx = r.wc_idx AND p.seq = c.seq
CROSS JOIN LATERAL generate_series(1, c.sample_size) AS n(s)
CROSS JOIN LATERAL (SELECT CASE WHEN c.basis = 'DEVIATION' THEN c.targets[1 + (floor(pg_temp.pq_u('target:' || r.id || ':' || c.seq, 0) * array_length(c.targets, 1)))::int] END AS target) t
CROSS JOIN LATERAL (SELECT round(greatest(
    p.mu::double precision
    + CASE WHEN p.sp_type = 'shift' AND r.k BETWEEN p.sp_from AND p.sp_to THEN p.sp_delta::double precision
           WHEN p.sp_type = 'trend' AND r.k BETWEEN p.sp_from AND p.sp_to THEN p.sp_delta::double precision * (r.k - p.sp_from + 1) / (p.sp_to - p.sp_from + 1)
           ELSE 0 END
    + p.sigma::double precision * pg_temp.pq_z(p.salt || ':' || r.plan_key || ':' || r.wc_idx || ':' || c.seq || ':' || r.k || ':' || r.slot || ':' || n.s),
    coalesce(c.floor, -1000000000)::double precision)::numeric, 4) AS value) v
WHERE EXISTS (SELECT 1 FROM "InspectionRecord" WHERE "id" = r.id)
ON CONFLICT DO NOTHING;

-- An inspection with a reading outside its limits failed.
UPDATE "InspectionRecord" r SET "result" = 'FAIL'
WHERE r."id" LIKE 'pqdp-ir-%' AND r."result" <> 'FAIL'
  AND EXISTS (SELECT 1 FROM "InspectionMeasurement" m WHERE m."recordId" = r."id" AND NOT m."inSpec");

-- Nonconformances.
CREATE TEMP TABLE pq_ncr (n int, ago int, source text, severity text, defect text, status text, title text, description text, qty numeric, unit text,
  disposition text, why text, board text, scrap numeric, rework numeric, sorting numeric, other numeric, plan_key text, wc_idx int,
  wants_customer boolean, wants_item boolean, wants_hold boolean, close_after int, root_cause text, action text, close_note text, car text, link text) ON COMMIT DROP;
INSERT INTO pq_ncr VALUES
  (1, 88, 'IN_PROCESS', 'MAJOR', 'DIM_LENGTH', 'CLOSED', 'Bars cut 3/16 in short on 2 in round 4140', 'Fourteen bars measured 3/16 in under the job length at the in-process check. The first piece of the run was in tolerance.', 14, 'EA', 'SCRAP', 'Too short to recover for this order and no open order for the shorter length.', 'Agreed. Scrap and recut from the same heat.', 386.4, 0, 0, 0, 'saw', 1::int, false, false, false, 4::int, 'The length stop slipped after a blade change: its clamp bolt was only finger tight.', 'Stop re-set and torqued. A first-piece length check was added to the blade change checklist.', 'Recut pieces checked and shipped with the order.', NULL, NULL),
  (2, 81, 'FINAL', 'MINOR', 'BURR', 'CLOSED', 'Heavy burr on sheared 10 gauge blanks', 'Burr of 0.014 to 0.018 in on the exit edge of the whole stack at final inspection.', 120, 'EA', 'REWORK', 'Blanks are to size. Deburr on the edge sander.', 'Approved.', 0, 164, 0, 0, 'shear', 1::int, false, false, false, 3::int, 'Blade clearance was still set for 7 gauge from the job before.', 'A clearance chart is posted at the shear and the set-up sheet now shows the gap for each gauge.', 'Deburred lot re-inspected: burr under 0.005 in.', NULL, NULL),
  (3, 75, 'CUSTOMER', 'MAJOR', 'FLATNESS', 'CLOSED', 'Customer reports bow in plasma-cut base plates', 'Eight base plates rocked on the customer''s weld table: up to 3/16 in bow across 30 in.', 8, 'EA', 'REWORK', 'Plates are dimensionally right. Bring them back and flatten.', 'Approved. We pay the freight both ways.', 0, 240, 0, 185, 'plasma', 1::int, true, false, false, 9::int, 'The plates were nested along the edge of a plate with residual stress and went out without a flatness check.', 'Plates over 36 in are checked on the table before packing, and base plates get a flattening pass.', 'Customer confirmed the returned plates sit flat.', 'CAR-2026-014', NULL),
  (4, 68, 'RECEIVING', 'MAJOR', 'WRONG_MATERIAL', 'CLOSED', 'Mill certificate shows A36, bundle tagged A572-50', 'The heat stamped on the plates matches the A36 certificate. The supplier''s bundle tag and packing list say A572 grade 50.', 4820, 'LB', 'RETURN', 'Not what was ordered and not usable against the grade 50 orders it was bought for.', 'Agreed. Return for credit.', 0, 0, 0, 310, NULL, NULL::int, false, true, false, 12::int, 'The supplier mixed bundle tags in their yard.', 'Supplier notified and the credit received. Receiving now matches the heat stamp to the certificate before put-away.', 'Credit memo received from the supplier.', NULL, NULL),
  (5, 61, 'IN_PROCESS', 'MINOR', 'SURFACE', 'CLOSED', 'Scratches on brushed 304 from the table slats', 'Six parts in number 4 finish show drag marks on the finished face.', 6, 'EA', 'SELL_SECONDARY', 'Sound material, wrong finish for this order. Sell as mill finish at a markdown.', 'Approved.', 0, 0, 0, 212, 'laser', 1::int, false, false, false, 6::int, 'The protective film was pulled before cutting.', 'Film stays on through cutting for finished stainless, and the slats are cleaned every week.', 'Replacement parts cut with film on and accepted.', NULL, NULL),
  (6, 55, 'FINAL', 'MINOR', 'DIM_WIDTH', 'CLOSED', 'Blank width 0.045 in over on one stack', 'Sixty blanks from the second stack measure 0.040 to 0.048 in over the job width.', 60, 'EA', 'REWORK', 'Oversize only: trim to width.', 'Approved.', 0, 96, 0, 0, 'shear', 2::int, false, false, false, 2::int, 'The back gauge was not re-zeroed after a width change.', 'The operator re-zeroes the back gauge at every width change and records the first blank.', 'Trimmed stack re-measured and released.', NULL, NULL),
  (7, 47, 'CUSTOMER', 'CRITICAL', 'WRONG_MATERIAL', 'CLOSED', 'Customer received 6061 plate against an order for 5052', 'The customer''s incoming inspection read 6061 on three plates. The order and the tag say 5052-H32.', 3, 'EA', 'USE_AS_IS', 'The plates are good 6061. Bring them back to stock under the right grade and recut the order in 5052.', 'Approved. Raise a corrective action.', 0, 148, 0, 280, NULL, NULL::int, true, false, false, 10::int, 'The remnant rack label was wrong: a 6061 remnant sat in the 5052 slot.', 'The remnant rack was re-labelled and audited. The picker scans the tag before cutting.', 'Replacement shipped and accepted. Rack audit found no other mix.', 'CAR-2026-017', NULL),
  (8, 40, 'IN_PROCESS', 'MINOR', 'SQUARENESS', 'CLOSED', 'Cut ends out of square on 4 x 4 tube', 'End squareness 0.035 to 0.050 in across the 4 in face on 22 pieces.', 22, 'EA', 'REWORK', 'Enough length to face both ends square.', 'Approved.', 0, 132, 0, 0, 'saw', 2::int, false, false, false, 3::int, 'A worn vise jaw let the tube rock while clamped.', 'Vise jaws replaced. Jaw wear was added to the monthly saw check.', 'Re-cut ends within 0.010 in.', NULL, NULL),
  (9, 34, 'FINAL', 'MAJOR', 'WRONG_QTY', 'CLOSED', 'Bundle six pieces short at final count', 'The tag says 48 pieces. The bundle holds 42.', 6, 'EA', 'REWORK', 'Cut the six missing pieces from the same heat and re-bundle.', 'Approved.', 0, 78, 0, 0, 'saw', 1::int, false, false, false, 1::int, 'The count was copied from the cut list instead of being made at the bundle.', 'The final count is made at packing and signed on the tag.', 'Bundle recounted at 48 and released.', NULL, NULL),
  (10, 29, 'IN_PROCESS', 'MINOR', 'EDGE', 'CLOSED', 'Dross on the bottom edge above the limit', 'Dross of 0.040 to 0.055 in on 18 parts against a 0.030 in limit.', 18, 'EA', 'REWORK', 'Grind the bottom edge.', 'Approved.', 0, 108, 0, 0, 'plasma', 2::int, false, false, false, 2::int, 'The consumables were past their life.', 'Consumables are now changed every 4 arc hours on the plasma table.', 'Edges ground and re-inspected.', NULL, NULL),
  (11, 26, 'CUSTOMER', 'MINOR', 'WRONG_QTY', 'CANCELLED', 'Customer reported a short shipment', 'The customer counted one bundle on a two-bundle order.', 1, 'EA', NULL, NULL, NULL, 0, 0, 0, 0, NULL, NULL::int, true, false, false, 1::int, NULL, NULL, 'The customer found the second bundle on their dock. No shortage.', NULL, NULL),
  (12, 20, 'IN_PROCESS', 'MINOR', 'DIM_WIDTH', 'CANCELLED', 'Blank width suspected over tolerance', 'The operator measured 0.050 in over on the first three blanks.', 3, 'EA', NULL, NULL, NULL, 0, 0, 0, 0, 'shear', 2::int, false, false, false, 0::int, NULL, NULL, 'Re-measured with a calibrated tape: inside tolerance. The first tape was damaged and has been scrapped.', NULL, NULL),
  (13, 12, 'CUSTOMER', 'MAJOR', 'DIM_THICKNESS', 'DISPOSITIONED', 'Customer measured plate 0.012 in under minimum', 'Two plates of 1/2 in A36 measured 0.478 in at the customer. Our micrometer agrees: 0.477 to 0.479 in.', 2, 'EA', 'SCRAP', 'Under the minimum for the ordered thickness. Scrap and replace from another heat.', 'Approved. Check what else is left of that heat.', 540, 0, 0, 150, NULL, NULL::int, true, false, false, NULL::int, NULL, NULL, NULL, 'CAR-2026-021', NULL),
  (14, 9, 'FINAL', 'MINOR', 'PACKAGING', 'DISPOSITIONED', 'Bundle banded without edge protectors', 'Strap marks through the top four sheets of a cold rolled bundle.', 4, 'EA', 'SELL_SECONDARY', 'The marked sheets are sound. Replace them in the bundle and sell the four as secondary.', 'Approved.', 0, 0, 0, 96, NULL, NULL::int, false, false, false, NULL::int, NULL, NULL, NULL, NULL, NULL),
  (15, 6, 'IN_PROCESS', 'MAJOR', 'DIM_LENGTH', 'DISPOSITIONED', 'Cut length running long on the first saw', 'The in-process check found pieces 0.032 to 0.041 in over the job length. Every piece is long, none short.', 36, 'EA', 'REWORK', 'All long: trim to length on the cold saw.', 'Approved. Find out why the stop moved before the next run.', 0, 216, 0, 0, 'saw', 1::int, false, true, true, NULL::int, NULL, NULL, NULL, NULL, 'saw-1'),
  (16, 4, 'IN_PROCESS', 'MINOR', 'BURR', 'DISPOSITIONED', 'Burr on small holes in 1/4 in plate', 'Holes under 1/2 in show a burr of about 0.008 in on the exit side.', 40, 'EA', 'REWORK', 'Deburr the holes by hand.', 'Approved.', 0, 88, 0, 0, 'laser', 2::int, false, false, false, NULL::int, NULL, NULL, NULL, NULL, NULL),
  (17, 5, 'CUSTOMER', 'MAJOR', 'DIM_LENGTH', 'MRB_REVIEW', 'Customer reports 12 of 200 bars 1/4 in short', 'Twelve bars from one bundle measure 1/4 in under the ordered length at the customer.', 12, 'EA', 'SCRAP', 'Too short for the customer''s part. Credit the twelve and send replacements with their next order.', NULL, 198, 0, 0, 85, NULL, NULL::int, true, false, false, NULL::int, NULL, NULL, NULL, NULL, NULL),
  (18, 3, 'FINAL', 'MINOR', 'RUST', 'MRB_REVIEW', 'Light rust bloom on hot rolled sheet stored by the dock door', 'Surface rust on the top sheets and edges of one lift.', 1850, 'LB', 'USE_AS_IS', 'Surface rust only and it wipes off. The order is for hot rolled with no surface requirement.', NULL, 0, 0, 60, 0, NULL, NULL::int, false, true, false, NULL::int, NULL, NULL, NULL, NULL, NULL),
  (19, 2, 'IN_PROCESS', 'MAJOR', 'BURR', 'MRB_REVIEW', 'Burr height over the limit on the first shear and climbing', 'First-blank burr has gone from 0.004 in to over 0.010 in across the last three weeks. Today''s first blank is over the limit.', 250, 'EA', 'REWORK', 'Deburr this lot. The blade is to be turned before the next job.', NULL, 0, 325, 0, 0, 'shear', 1::int, false, true, true, NULL::int, NULL, NULL, NULL, NULL, 'shear-1'),
  (20, 1, 'RECEIVING', 'MINOR', 'HANDLING', 'MRB_REVIEW', 'Edge damage from a fork on receipt', 'Two fork marks through the outer wraps on one side. Noted on the delivery receipt.', 320, 'LB', 'REWORK', 'Trim the damaged wraps and use the rest. Claim the trimmed weight from the carrier.', NULL, 0, 75, 0, 0, NULL, NULL::int, false, true, false, NULL::int, NULL, NULL, NULL, NULL, NULL),
  (21, 4, 'CUSTOMER', 'MAJOR', 'SURFACE', 'OPEN', 'Customer rejects laser parts for heat tint on the edges', 'Seventy-five stainless parts show a straw-coloured edge. The customer welds them as cut and wants a clean edge.', 75, 'EA', NULL, NULL, NULL, 0, 0, 0, 0, 'laser', 1::int, true, false, false, NULL::int, NULL, NULL, NULL, NULL, NULL),
  (22, 2, 'CUSTOMER', 'MINOR', 'PAPERWORK', 'OPEN', 'Mill test report missing from the shipment paperwork', 'The customer needs the certificate before they can receive the material into their stock.', 1, 'EA', NULL, NULL, NULL, 0, 0, 0, 0, NULL, NULL::int, true, false, false, NULL::int, NULL, NULL, NULL, NULL, NULL),
  (23, 1, 'IN_PROCESS', 'MAJOR', 'DIM_LENGTH', 'OPEN', 'Profile dimension over tolerance on two base plates', 'Two plates measure 0.052 and 0.058 in over on the long side.', 2, 'EA', NULL, NULL, NULL, 0, 0, 0, 0, 'plasma', 2::int, false, false, false, NULL::int, NULL, NULL, NULL, NULL, NULL),
  (24, 1, 'FINAL', 'MINOR', 'FLATNESS', 'OPEN', 'Edge wave on a sheet stack after shearing', 'About 1/8 in of edge wave along the sheared side on thirty sheets.', 30, 'EA', NULL, NULL, NULL, 0, 0, 0, 0, 'shear', 2::int, false, false, false, NULL::int, NULL, NULL, NULL, NULL, NULL),
  (25, 1, 'IN_PROCESS', 'CRITICAL', 'WRONG_MATERIAL', 'OPEN', 'Heat number on the bar does not match the job traveller', 'The stamped heat differs from the heat reserved for the job. Cutting stopped after nine pieces.', 9, 'EA', NULL, NULL, NULL, 0, 0, 0, 0, 'saw', 2::int, false, false, false, NULL::int, NULL, NULL, NULL, NULL, NULL);

-- Customers that have sales orders, and stock items that are on the shelf with a heat: real ones first.
CREATE TEMP TABLE pq_customer ON COMMIT DROP AS
SELECT o."id", row_number() OVER (ORDER BY (o."name" ~* '(acme|demo|test|sample|example)' OR o."code" LIKE 'QA%'), o."name") AS rn
FROM "Organization" o WHERE EXISTS (SELECT 1 FROM "Order" s WHERE s."buyerId" = o."id" AND s."orderType" = 'SO');
CREATE TEMP TABLE pq_item ON COMMIT DROP AS
SELECT k."id", k."heatId", k."locationId", row_number() OVER (ORDER BY (k."coilNumber" LIKE 'QA-%' OR k."coilNumber" LIKE 'DEMO-%' OR k."coilNumber" LIKE 'COIL-%'), k."coilNumber") AS rn
FROM "Coil" k JOIN "Inventory" i ON i."coilId" = k."id"
WHERE k."status" = 'AVAILABLE' AND k."heatId" IS NOT NULL AND i."qtyAvailable" > 0 AND i."status" = 'ACTIVE'
  AND NOT EXISTS (SELECT 1 FROM "OrderLineAllocation" a WHERE a."coilId" = k."id")
  AND NOT EXISTS (SELECT 1 FROM "QCHold" h WHERE h."coilId" = k."id" AND h."status" = 'ACTIVE');

CREATE TEMP TABLE pq_ncr_row ON COMMIT DROP AS
SELECT n.*, 'pqdp-ncr-' || lpad(n.n::text, 2, '0') AS id,
       date_trunc('day', now()) - make_interval(days => n.ago) + interval '15 hours' + make_interval(mins => (n.n * 17) % 180) AS raised_at,
       w.wc_id, w.loc_id AS wc_loc,
       cu."id" AS customer_id, it."id" AS item_id, it."heatId" AS heat_id, it."locationId" AS item_loc
FROM pq_ncr n
LEFT JOIN pq_wc w ON w.plan_key = n.plan_key AND w.wc_idx = n.wc_idx
LEFT JOIN pq_customer cu ON n.wants_customer AND cu.rn = 1 + (n.n % greatest((SELECT count(*) FROM pq_customer), 1))
LEFT JOIN pq_item it ON n.wants_item AND it.rn = 1 + (n.n % greatest(least((SELECT count(*) FROM pq_item), 40), 1));

INSERT INTO "Nonconformance" ("id", "ncrNumber", "source", "status", "severity", "defectCode", "title", "description", "jobId", "coilId", "heatId", "orderId", "customerId",
  "workCenterId", "locationId", "qtyAffected", "unit", "disposition", "dispositionNotes", "proposedById", "proposedAt", "mrbById", "mrbAt", "mrbNotes",
  "costScrap", "costRework", "costSorting", "costOther", "costTotal", "rootCause", "correctiveAction", "carReference",
  "raisedById", "raisedAt", "closedById", "closedAt", "closeNotes", "createdAt", "updatedAt")
SELECT r.id,
       'NCR-' || lpad(((SELECT coalesce(max(substring("ncrNumber" FROM '[0-9]+$')::int), 0) FROM "Nonconformance" WHERE "id" NOT LIKE 'pqdp-%') + row_number() OVER (ORDER BY r.raised_at, r.n))::text, 5, '0'),
       r.source, r.status, r.severity, r.defect, r.title, r.description,
       CASE WHEN r.plan_key IS NOT NULL THEN (SELECT j."id" FROM "Job" j JOIN pq_plan p ON p.plan_key = r.plan_key
         WHERE upper(j."operationType") = ANY (p.types) AND j."createdAt" <= r.raised_at AND j."createdAt" > r.raised_at - interval '21 days' ORDER BY j."createdAt" DESC, j."id" LIMIT 1) END,
       r.item_id, r.heat_id, o."id", r.customer_id, r.wc_id,
       coalesce(r.wc_loc, r.item_loc, o."locationId", (SELECT loc_id FROM pq_wc ORDER BY plan_key, wc_idx LIMIT 1)),
       r.qty, r.unit, r.disposition, r.why,
       CASE WHEN r.disposition IS NOT NULL THEN (SELECT inspector FROM pq_people) END,
       CASE WHEN r.disposition IS NOT NULL THEN least(r.raised_at + interval '20 hours', now() - interval '2 hours') END,
       CASE WHEN r.status IN ('DISPOSITIONED', 'CLOSED') THEN (SELECT manager FROM pq_people) END,
       CASE WHEN r.status IN ('DISPOSITIONED', 'CLOSED') THEN least(r.raised_at + interval '44 hours', now() - interval '1 hour') END,
       r.board, r.scrap, r.rework, r.sorting, r.other, r.scrap + r.rework + r.sorting + r.other, r.root_cause, r.action, r.car,
       (SELECT inspector FROM pq_people), r.raised_at,
       CASE WHEN r.status IN ('CLOSED', 'CANCELLED') THEN (SELECT manager FROM pq_people) END,
       CASE WHEN r.status IN ('CLOSED', 'CANCELLED') THEN least(r.raised_at + make_interval(days => r.close_after, hours => 50), now() - interval '30 minutes') END,
       r.close_note, r.raised_at, r.raised_at
FROM pq_ncr_row r
LEFT JOIN LATERAL (SELECT s."id", s."locationId" FROM "Order" s WHERE s."buyerId" = r.customer_id AND s."orderType" = 'SO' ORDER BY s."orderDate" DESC, s."id" LIMIT 1) o ON true
ON CONFLICT DO NOTHING;

-- The two NCRs raised from a failed inspection point at the latest failed one on that machine, and it points back.
UPDATE "Nonconformance" n SET "inspectionRecordId" = f.id, "jobId" = coalesce(f."jobId", n."jobId")
FROM pq_ncr_row r
JOIN LATERAL (SELECT i."id", i."jobId" FROM "InspectionRecord" i WHERE i."id" LIKE 'pqdp-ir-' || r.link || '-%' AND i."result" = 'FAIL' AND i."ncrId" IS NULL AND i."inspectedAt" <= r.raised_at + interval '1 day' ORDER BY i."inspectedAt" DESC LIMIT 1) f ON true
WHERE r.link IS NOT NULL AND n."id" = r.id AND n."inspectionRecordId" IS NULL;
UPDATE "InspectionRecord" i SET "ncrId" = n."id"
FROM "Nonconformance" n WHERE n."id" LIKE 'pqdp-ncr-%' AND n."inspectionRecordId" = i."id" AND i."ncrId" IS NULL;

-- Two open NCRs hold their stock item, the same way the screens do: the item goes on hold and what was
-- available becomes "on hold". Done once; an item that is no longer free is left alone.
DO $pq$
DECLARE r record; who text;
BEGIN
  SELECT inspector INTO who FROM pq_people;
  IF who IS NULL THEN RETURN; END IF;
  FOR r IN
    SELECT n."id" AS ncr_id, n."ncrNumber", n."title", n."coilId", n."raisedAt", x.disposition, x.status
    FROM pq_ncr_row x JOIN "Nonconformance" n ON n."id" = x.id
    WHERE x.wants_hold AND n."coilId" IS NOT NULL AND n."qcHoldId" IS NULL
  LOOP
    CONTINUE WHEN NOT EXISTS (SELECT 1 FROM "Coil" WHERE "id" = r."coilId" AND "status" = 'AVAILABLE');
    INSERT INTO "QCHold" ("id", "coilId", "holdType", "holdReason", "holdDate", "holdById", "status", "disposition", "ncrId", "createdAt", "updatedAt")
    VALUES ('pqdp-hold-' || r.ncr_id, r."coilId", 'QUALITY', r."ncrNumber" || ': ' || r."title", r."raisedAt", who, 'ACTIVE',
            CASE WHEN r.status = 'DISPOSITIONED' THEN r.disposition::"Disposition" END, r.ncr_id, r."raisedAt", r."raisedAt")
    ON CONFLICT DO NOTHING;
    UPDATE "Coil" SET "status" = 'HOLD', "qcStatus" = 'HOLD', "holdCode" = 'QUALITY', "updatedAt" = now() WHERE "id" = r."coilId";
    UPDATE "Inventory" SET "qtyOnHold" = "qtyOnHold" + "qtyAvailable", "qtyAvailable" = 0, "updatedAt" = now() WHERE "coilId" = r."coilId";
    UPDATE "Nonconformance" SET "qcHoldId" = 'pqdp-hold-' || r.ncr_id WHERE "id" = r.ncr_id;
  END LOOP;
END $pq$;

-- What is there now.
SELECT (SELECT count(*) FROM "InspectionPlan" WHERE "id" LIKE 'pqdp-%') AS plans,
       (SELECT count(*) FROM "InspectionCharacteristic" WHERE "id" LIKE 'pqdp-%') AS characteristics,
       (SELECT count(*) FROM "InspectionRecord" WHERE "id" LIKE 'pqdp-%') AS inspections,
       (SELECT count(*) FROM "InspectionRecord" WHERE "id" LIKE 'pqdp-%' AND "result" = 'FAIL') AS failed,
       (SELECT count(*) FROM "InspectionMeasurement" WHERE "id" LIKE 'pqdp-%') AS readings,
       (SELECT count(*) FROM "Nonconformance" WHERE "id" LIKE 'pqdp-%') AS ncrs,
       (SELECT count(*) FROM "QCHold" WHERE "id" LIKE 'pqdp-%') AS holds;

COMMIT;
