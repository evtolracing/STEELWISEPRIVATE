-- STEELWISE core business data pack, part 3 of 51. Run the parts in order.
-- Paste all of this into the Supabase SQL Editor (New query) and click Run.
-- It runs as one transaction: if anything fails, nothing changes. Run it twice: the second run changes nothing.
-- Needs the five branches and the working inventory (database updates 20261122100000 and 20261126090000 to 20261126090900).
-- 7283 rows: customers, staff, quotes, orders, jobs, packages, shipments, invoices, payments, purchase orders, receipts,
-- transfers and the journal, covering the 90 days up to the last working day before it is run.
-- Made by src/backend/scripts/build-core-data-pack.js. Do not edit by hand.

BEGIN;

CREATE TEMP TABLE IF NOT EXISTS cb_cfg (one boolean PRIMARY KEY DEFAULT true, n int NOT NULL);
CREATE OR REPLACE FUNCTION pg_temp.loc(k text) RETURNS text LANGUAGE plpgsql STABLE AS $f$
DECLARE r text;
BEGIN
  SELECT id INTO r FROM "Location" WHERE "code" = k;
  IF r IS NULL THEN RAISE EXCEPTION 'The core business data pack needs branch % and it is not on file. Nothing was changed.', k; END IF;
  RETURN r;
END $f$;
CREATE OR REPLACE FUNCTION pg_temp.product(k text) RETURNS text LANGUAGE plpgsql STABLE AS $f$
DECLARE r text;
BEGIN
  SELECT id INTO r FROM "Product" WHERE "sku" = k;
  IF r IS NULL THEN RAISE EXCEPTION 'The core business data pack needs product % and it is not on file. Nothing was changed.', k; END IF;
  RETURN r;
END $f$;
CREATE OR REPLACE FUNCTION pg_temp.coil(k text) RETURNS text LANGUAGE plpgsql STABLE AS $f$
DECLARE r text;
BEGIN
  SELECT id INTO r FROM "Coil" WHERE "coilNumber" = k;
  IF r IS NULL THEN RAISE EXCEPTION 'The core business data pack needs stock item % and it is not on file. Nothing was changed.', k; END IF;
  RETURN r;
END $f$;
CREATE OR REPLACE FUNCTION pg_temp.heat(k text) RETURNS text LANGUAGE plpgsql STABLE AS $f$
DECLARE r text;
BEGIN
  SELECT id INTO r FROM "Heat" WHERE "heatNumber" = k;
  IF r IS NULL THEN RAISE EXCEPTION 'The core business data pack needs heat % and it is not on file. Nothing was changed.', k; END IF;
  RETURN r;
END $f$;
CREATE OR REPLACE FUNCTION pg_temp.grade(k text) RETURNS text LANGUAGE plpgsql STABLE AS $f$
DECLARE r text;
BEGIN
  SELECT id INTO r FROM "Grade" WHERE "code" = k;
  IF r IS NULL THEN RAISE EXCEPTION 'The core business data pack needs grade % and it is not on file. Nothing was changed.', k; END IF;
  RETURN r;
END $f$;
CREATE OR REPLACE FUNCTION pg_temp.org(k text) RETURNS text LANGUAGE plpgsql STABLE AS $f$
DECLARE r text;
BEGIN
  SELECT id INTO r FROM "Organization" WHERE "code" = k;
  IF r IS NULL THEN RAISE EXCEPTION 'The core business data pack needs company % and it is not on file. Nothing was changed.', k; END IF;
  RETURN r;
END $f$;
CREATE OR REPLACE FUNCTION pg_temp.wc_or_null(k text) RETURNS text LANGUAGE sql STABLE AS $f$
  SELECT x.id FROM (SELECT w.id, row_number() OVER (ORDER BY w.code) AS n FROM "WorkCenter" w JOIN "Location" l ON l.id = w."locationId"
                     WHERE w."isActive" AND l.code = split_part(k, '/', 1) AND w.type = split_part(k, '/', 2)) x WHERE x.n = split_part(k, '/', 3)::int $f$;
CREATE OR REPLACE FUNCTION pg_temp.wc(k text) RETURNS text LANGUAGE plpgsql STABLE AS $f$
DECLARE r text := pg_temp.wc_or_null(k);
BEGIN
  IF r IS NULL THEN RAISE EXCEPTION 'The core business data pack needs machine % (branch/kind/number) and it is not on file. Nothing was changed.', k; END IF;
  RETURN r;
END $f$;
CREATE OR REPLACE FUNCTION pg_temp.role(k text) RETURNS text LANGUAGE plpgsql STABLE AS $f$
DECLARE r text;
BEGIN
  SELECT id INTO r FROM "Role" WHERE "name" = k;
  IF r IS NULL THEN RAISE EXCEPTION 'The core business data pack needs role % and it is not on file. Nothing was changed.', k; END IF;
  RETURN r;
END $f$;
CREATE OR REPLACE FUNCTION pg_temp.acct(k text) RETURNS text LANGUAGE plpgsql STABLE AS $f$
DECLARE r text;
BEGIN
  SELECT id INTO r FROM "LedgerAccount" WHERE "code" = k;
  IF r IS NULL THEN RAISE EXCEPTION 'The core business data pack needs ledger account % and it is not on file. Nothing was changed.', k; END IF;
  RETURN r;
END $f$;
CREATE OR REPLACE FUNCTION pg_temp.inv(k text) RETURNS text LANGUAGE sql STABLE AS $f$ SELECT i.id FROM "Inventory" i JOIN "Coil" c ON c.id = i."coilId" WHERE c."coilNumber" = k $f$;
-- The company the branches belong to, and the company the staff sign in under (the same one on most sites).
CREATE OR REPLACE FUNCTION pg_temp.house_org() RETURNS text LANGUAGE plpgsql STABLE AS $f$
DECLARE r text;
BEGIN
  SELECT "ownerId" INTO r FROM "Location" WHERE code = 'JX';
  IF r IS NULL THEN SELECT "organizationId" INTO r FROM "User" WHERE "isActive" AND "customerId" IS NULL GROUP BY 1 ORDER BY count(*) DESC, 1 LIMIT 1; END IF;
  IF r IS NULL THEN RAISE EXCEPTION 'The core business data pack cannot tell which company owns the branches. Nothing was changed.'; END IF;
  RETURN r;
END $f$;
CREATE OR REPLACE FUNCTION pg_temp.staff_org() RETURNS text LANGUAGE plpgsql STABLE AS $f$
DECLARE r text;
BEGIN
  SELECT u."organizationId" INTO r FROM "User" u WHERE u."isActive" AND u."customerId" IS NULL AND u."organizationId" IS NOT NULL AND u.email NOT LIKE '%@steelwise-staff.com' GROUP BY 1 ORDER BY count(*) DESC, 1 LIMIT 1;
  RETURN COALESCE(r, pg_temp.house_org());
END $f$;
CREATE OR REPLACE FUNCTION pg_temp.ledger_on() RETURNS boolean LANGUAGE sql STABLE AS $f$
  SELECT COALESCE((SELECT (value->>'ledger')::boolean FROM "AppSetting" WHERE key LIKE 'datapack.core-business%' ORDER BY key DESC LIMIT 1),
                  EXISTS (SELECT 1 FROM "AppSetting" WHERE key = 'ledger.activation' AND value->>'active' = 'true')) $f$;
-- Working days: a date moves forward by n working days and keeps its day of the week pattern (a weekend date goes with its Friday).
CREATE OR REPLACE FUNCTION pg_temp.bd(d date, n int) RETURNS date LANGUAGE sql IMMUTABLE AS $f$
  SELECT (b.fri - (b.dow - 1) + ((b.dow - 1 + n) - (((b.dow - 1 + n) % 5) + 5) % 5) / 5 * 7 + (((b.dow - 1 + n) % 5) + 5) % 5 + b.extra)::date
    FROM (SELECT CASE WHEN extract(isodow FROM d)::int > 5 THEN d - (extract(isodow FROM d)::int - 5) ELSE d END AS fri,
                 LEAST(extract(isodow FROM d)::int, 5) AS dow,
                 GREATEST(extract(isodow FROM d)::int - 5, 0) AS extra) b $f$;
CREATE OR REPLACE FUNCTION pg_temp.t(x text) RETURNS timestamp LANGUAGE sql STABLE AS $f$ SELECT pg_temp.bd(x::timestamp::date, (SELECT n FROM cb_cfg)) + x::timestamp::time $f$;
CREATE OR REPLACE FUNCTION pg_temp.d(x text) RETURNS date LANGUAGE sql STABLE AS $f$ SELECT pg_temp.bd(x::date, (SELECT n FROM cb_cfg)) $f$;
CREATE OR REPLACE FUNCTION pg_temp.iso(x text) RETURNS text LANGUAGE sql STABLE AS $f$ SELECT to_char(pg_temp.t(x), 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') $f$;
CREATE OR REPLACE FUNCTION pg_temp.je() RETURNS text LANGUAGE sql VOLATILE AS $f$ SELECT 'JE-' || lpad(nextval('"JournalEntry_number_seq"')::text, 8, '0') $f$;
CREATE OR REPLACE FUNCTION pg_temp.period(d date) RETURNS text LANGUAGE plpgsql VOLATILE AS $f$
DECLARE r text; y int := extract(year FROM d)::int; m int := extract(month FROM d)::int;
BEGIN
  SELECT id INTO r FROM "LedgerPeriod" WHERE year = y AND month = m;
  IF r IS NULL THEN
    r := gen_random_uuid()::text;
    INSERT INTO "LedgerPeriod" (id, year, month, "startsOn", "endsOn", status, "createdAt", "updatedAt")
    VALUES (r, y, m, make_date(y, m, 1), (make_date(y, m, 1) + interval '1 month' - interval '1 day')::date, 'OPEN', now(), now());
  END IF;
  RETURN r;
END $f$;
-- How many working days to move everything: the pack was made for 2026-11-30 (its last entry is at 16:38 Michigan time).
-- It lands on today when today is a working day and that time has passed, otherwise on the working day before.
CREATE OR REPLACE FUNCTION pg_temp.cb_begin() RETURNS void LANGUAGE plpgsql AS $f$
DECLARE here timestamp := now() AT TIME ZONE 'America/Detroit'; last date; n int; stored int;
BEGIN
  SELECT (value->>'shiftDays')::int INTO stored FROM "AppSetting" WHERE key LIKE 'datapack.core-business%' ORDER BY key LIMIT 1;
  IF stored IS NOT NULL THEN n := stored;
  ELSE
    last := here::date;
    IF extract(isodow FROM last)::int > 5 OR here::time < time '16:38' + interval '10 minutes' THEN
      last := last - 1;
      WHILE extract(isodow FROM last)::int > 5 LOOP last := last - 1; END LOOP;
    END IF;
    SELECT count(*) INTO n FROM generate_series(date '2026-11-30' + 1, last, interval '1 day') g WHERE extract(isodow FROM g)::int <= 5;
    n := GREATEST(COALESCE(n, 0), 0);
  END IF;
  DELETE FROM cb_cfg;
  INSERT INTO cb_cfg (one, n) VALUES (true, n);
END $f$;
SELECT pg_temp.cb_begin();

DO $cb_pack$
BEGIN
  IF EXISTS (SELECT 1 FROM "AppSetting" WHERE key IN ('datapack.core-business.part-03', 'datapack.core-business')) THEN
    RAISE NOTICE 'The core business data pack is already loaded (%). Nothing was changed.', 'datapack.core-business.part-03';
    RETURN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM "AppSetting" WHERE key = 'datapack.core-business.part-02') THEN RAISE EXCEPTION 'Run the parts in order: % has not been run yet. Nothing was changed.', 'datapack.core-business.part-02'; END IF;
  EXECUTE $cb_body$
INSERT INTO "RFQ" ("id", "rfqNumber", "customerId", "status", "contactName", "contactEmail", "contactPhone", "requestedDate", "notes", "submittedAt", "expiresAt", "createdAt", "updatedAt", "locationId") VALUES
('0f9589c0-fc98-4d32-a84e-8623c92d33a6', 'RFQ-002311', '2abcb1f0-505f-4458-aabe-9d93fbeb3495', 'ACCEPTED'::"RFQStatus", 'Jeff Lundgren', 'jlundgren@cerealcityfab.com', '(269) 555-0455', pg_temp.t('2026-09-10 14:26:00.008'), NULL, pg_temp.t('2026-09-02 14:26:00.022'), NULL, pg_temp.t('2026-09-02 14:26:00.023'), pg_temp.t('2026-09-03 19:21:43.096'), pg_temp.loc('BC')),
('6f02767d-3a0d-41b1-a6fb-e6f8d3fb1637', 'RFQ-002312', '9a3dc8fc-5344-48c6-b069-414120381a2a', 'QUOTED'::"RFQStatus", 'Walt Dykstra', 'wdykstra@shiawasseeag.com', '(989) 555-1600', pg_temp.t('2026-09-11 17:38:00.006'), 'Please quote cut to size, delivered.', pg_temp.t('2026-09-03 17:38:00.014'), NULL, pg_temp.t('2026-09-03 17:38:00.015'), pg_temp.t('2026-09-03 20:30:47.703'), pg_temp.loc('L2')),
('3b8f282a-05cc-4011-9140-42fc17627006', 'RFQ-002313', 'a14b0f34-b13d-4e9b-8eb6-46b87965b003', 'QUOTED'::"RFQStatus", 'Nora Lindstrom', 'nlindstrom@gldockmarine.com', '(231) 555-1765', pg_temp.t('2026-09-16 11:01:00.004'), NULL, pg_temp.t('2026-09-07 11:01:00.013'), NULL, pg_temp.t('2026-09-07 11:01:00.014'), pg_temp.t('2026-09-07 13:50:09.886'), pg_temp.loc('PV')),
('237dd8be-a57d-482f-8296-be7ec9bb0b9e', 'RFQ-002314', '85dd38ec-d450-49ed-91c5-60648e5fc645', 'ACCEPTED'::"RFQStatus", 'Justin Farrell', 'jfarrell@dimondaletrailers.com', '(517) 555-9870', pg_temp.t('2026-09-14 18:44:00.008'), NULL, pg_temp.t('2026-09-07 18:44:00.021'), NULL, pg_temp.t('2026-09-07 18:44:00.023'), pg_temp.t('2026-09-10 14:13:28.168'), pg_temp.loc('PV')),
('55afd250-2497-4ecb-901b-a564af7a364d', 'RFQ-002315', '7e0f891d-6820-4f31-a4f0-d5bde4267aff', 'QUOTED'::"RFQStatus", 'Gary Pohl', 'gpohl@cascadestool.com', '(517) 555-1825', pg_temp.t('2026-09-17 11:41:00.007'), 'Need price and lead time by end of day.', pg_temp.t('2026-09-09 11:41:00.015'), NULL, pg_temp.t('2026-09-09 11:41:00.017'), pg_temp.t('2026-09-09 16:24:33.297'), pg_temp.loc('JX')),
('91b52c03-f7e8-47ad-8617-36c345a6363c', 'RFQ-002316', '8c72f22b-2948-4cd7-94a9-6b66bdbcf2c4', 'ACCEPTED'::"RFQStatus", 'Sam DeVries', 'sdevries@wmiwaterjet.com', '(616) 555-3550', pg_temp.t('2026-09-21 14:59:00.013'), 'Repeat of last month, same sizes.', pg_temp.t('2026-09-09 14:59:00.021'), NULL, pg_temp.t('2026-09-09 14:59:00.022'), pg_temp.t('2026-09-11 13:39:00.462'), pg_temp.loc('CT')),
('5bc6ff86-0885-49e9-8503-780b017d7536', 'RFQ-002317', '71c7a643-3e39-49e7-b244-5c2027ac6907', 'ACCEPTED'::"RFQStatus", 'Pete Garrison', 'pgarrison@maumeebaysteel.com', '(419) 555-5520', pg_temp.t('2026-09-19 15:02:00.008'), NULL, pg_temp.t('2026-09-11 15:02:00.018'), NULL, pg_temp.t('2026-09-11 15:02:00.019'), pg_temp.t('2026-09-14 15:29:21.287'), pg_temp.loc('JX')),
('1801e15c-ec89-4965-bee6-c7f18360e0ef', 'RFQ-002318', '7e0f891d-6820-4f31-a4f0-d5bde4267aff', 'QUOTED'::"RFQStatus", 'Gary Pohl', 'gpohl@cascadestool.com', '(517) 555-1825', pg_temp.t('2026-09-21 19:51:00.003'), 'Need price and lead time by end of day.', pg_temp.t('2026-09-11 19:51:00.012'), NULL, pg_temp.t('2026-09-11 19:51:00.013'), pg_temp.t('2026-09-14 12:08:15.160'), pg_temp.loc('JX')),
('e877e659-e45f-4814-a1a9-0cf04925522f', 'RFQ-002319', '037711fc-bfeb-4b76-aedf-b5903f9bcd75', 'QUOTED'::"RFQStatus", 'Erin Castellano', 'ecastellano@portageprocess.com', '(269) 555-6800', pg_temp.t('2026-09-28 11:26:00.006'), 'Repeat of last month, same sizes.', pg_temp.t('2026-09-15 11:26:00.017'), NULL, pg_temp.t('2026-09-15 11:26:00.018'), pg_temp.t('2026-09-15 14:14:18.806'), pg_temp.loc('BC')),
('b772f40b-924a-402e-9a99-7a785edb9e1f', 'RFQ-002320', '0adb2f59-cfa9-41f4-b7a0-5aa40a77823e', 'QUOTED'::"RFQStatus", 'Carl Bjornson', 'cbjornson@swmirailcar.com', '(269) 555-0080', pg_temp.t('2026-09-23 13:16:00.008'), 'Quote with mill certs. Will call if truck is tight.', pg_temp.t('2026-09-15 13:16:00.015'), NULL, pg_temp.t('2026-09-15 13:16:00.019'), pg_temp.t('2026-09-15 20:27:08.494'), pg_temp.loc('BC')),
('1cf1e7b2-e51c-4e02-8cfc-ad6b22080066', 'RFQ-002321', '2776da6a-4402-4b40-88d0-792d5a7d8b61', 'ACCEPTED'::"RFQStatus", 'Becky Olmstead', 'bolmstead@spartantrailermfg.com', '(517) 555-0780', pg_temp.t('2026-10-02 15:17:00.009'), NULL, pg_temp.t('2026-09-16 15:17:00.017'), NULL, pg_temp.t('2026-09-16 15:17:00.019'), pg_temp.t('2026-09-21 10:46:43.395'), pg_temp.loc('L2')),
('9d4e9d96-e97c-45a5-b050-8a8295f7909a', 'RFQ-002322', '8c72f22b-2948-4cd7-94a9-6b66bdbcf2c4', 'QUOTED'::"RFQStatus", 'Sam DeVries', 'sdevries@wmiwaterjet.com', '(616) 555-3550', pg_temp.t('2026-10-01 11:56:00.004'), 'Quote with mill certs. Will call if truck is tight.', pg_temp.t('2026-09-18 11:56:00.012'), NULL, pg_temp.t('2026-09-18 11:56:00.013'), pg_temp.t('2026-09-18 18:08:41.220'), pg_temp.loc('CT')),
('d7911bd8-b1f7-4fbc-9025-c8bc6cb4ef4b', 'RFQ-002323', '8c72f22b-2948-4cd7-94a9-6b66bdbcf2c4', 'QUOTED'::"RFQStatus", 'Sam DeVries', 'sdevries@wmiwaterjet.com', '(616) 555-3550', pg_temp.t('2026-10-04 16:08:00.004'), 'Quote with mill certs. Will call if truck is tight.', pg_temp.t('2026-09-21 16:08:00.013'), NULL, pg_temp.t('2026-09-21 16:08:00.015'), pg_temp.t('2026-09-22 12:26:36.665'), pg_temp.loc('CT')),
('5694117e-fc6d-4bee-8016-8a0f2042362e', 'RFQ-002324', '2abcb1f0-505f-4458-aabe-9d93fbeb3495', 'ACCEPTED'::"RFQStatus", 'Jeff Lundgren', 'jlundgren@cerealcityfab.com', '(269) 555-0455', pg_temp.t('2026-10-07 14:09:00.009'), 'Need price and lead time by end of day.', pg_temp.t('2026-09-22 14:09:00.018'), NULL, pg_temp.t('2026-09-22 14:09:00.019'), pg_temp.t('2026-09-23 18:38:53.397'), pg_temp.loc('BC')),
('21295176-2765-4854-a818-5eb8935b74f3', 'RFQ-002325', '85dd38ec-d450-49ed-91c5-60648e5fc645', 'ACCEPTED'::"RFQStatus", 'Justin Farrell', 'jfarrell@dimondaletrailers.com', '(517) 555-9870', pg_temp.t('2026-09-30 14:44:00.007'), 'Please quote cut to size, delivered.', pg_temp.t('2026-09-23 14:44:00.016'), NULL, pg_temp.t('2026-09-23 14:44:00.017'), pg_temp.t('2026-09-24 13:01:17.269'), pg_temp.loc('PV')),
('fea06614-c157-404e-aa30-da87acd5f6e9', 'RFQ-002326', '2776da6a-4402-4b40-88d0-792d5a7d8b61', 'QUOTED'::"RFQStatus", 'Becky Olmstead', 'bolmstead@spartantrailermfg.com', '(517) 555-0780', pg_temp.t('2026-10-02 17:45:00.004'), 'Please quote cut to size, delivered.', pg_temp.t('2026-09-23 17:45:00.013'), NULL, pg_temp.t('2026-09-23 17:45:00.015'), pg_temp.t('2026-09-24 16:10:53.674'), pg_temp.loc('L2')),
('b0221110-6463-4d94-b62c-f8d056391878', 'RFQ-002327', 'db513e52-8379-4db7-87e2-672d38abbad2', 'QUOTED'::"RFQStatus", 'Maria Lucero', 'mlucero@portlandfoodequip.com', '(517) 555-1330', pg_temp.t('2026-10-03 11:44:00.004'), 'Repeat of last month, same sizes.', pg_temp.t('2026-09-25 11:44:00.012'), NULL, pg_temp.t('2026-09-25 11:44:00.013'), pg_temp.t('2026-09-25 16:17:21.990'), pg_temp.loc('PV')),
('98354abd-a5b1-4b59-a9fc-87ea76753a50', 'RFQ-002328', '3f056288-d052-438b-8161-8216fae3e73b', 'QUOTED'::"RFQStatus", 'Lori Hanrahan', 'lhanrahan@midmistructural.com', '(517) 555-4410', pg_temp.t('2026-10-03 14:40:00.009'), 'Repeat of last month, same sizes.', pg_temp.t('2026-09-25 14:40:00.018'), NULL, pg_temp.t('2026-09-25 14:40:00.019'), pg_temp.t('2026-09-25 19:13:13.832'), pg_temp.loc('L2')),
('d707bffc-ae97-4829-b1a3-d2a18ef0c1c2', 'RFQ-002329', '9cd306b9-149e-41d9-bdc3-30a89600eab7', 'ACCEPTED'::"RFQStatus", 'Bruce Halvorsen', 'bhalvorsen@eatonrapidsfab.com', '(517) 555-0520', pg_temp.t('2026-10-09 13:37:00.008'), 'Need price and lead time by end of day.', pg_temp.t('2026-09-28 13:37:00.016'), NULL, pg_temp.t('2026-09-28 13:37:00.017'), pg_temp.t('2026-09-30 20:55:41.882'), pg_temp.loc('CT')),
('60c9210d-cc8b-437b-b6e4-3c6845a04a18', 'RFQ-002330', '8d2bfc34-de72-4066-87c5-0cd5943db069', 'ACCEPTED'::"RFQStatus", 'Hank Schroeder', 'hschroeder@lenaweeimplement.com', '(517) 555-4055', pg_temp.t('2026-10-07 17:00:00.010'), 'Need price and lead time by end of day.', pg_temp.t('2026-09-30 17:00:00.018'), NULL, pg_temp.t('2026-09-30 17:00:00.019'), pg_temp.t('2026-10-02 19:20:34.145'), pg_temp.loc('JX')),
('eb4979e3-20b9-4877-96c9-2d1d331c7455', 'RFQ-002331', '04ea8ae8-0e2b-4f5b-8d67-56521454699b', 'QUOTED'::"RFQStatus", 'Neil Ostrowski', 'nostrowski@somitruckbody.com', '(517) 555-2600', pg_temp.t('2026-10-16 16:51:00.010'), NULL, pg_temp.t('2026-10-01 16:51:00.018'), NULL, pg_temp.t('2026-10-01 16:51:00.019'), pg_temp.t('2026-10-02 14:03:24.900'), pg_temp.loc('JX')),
('ec5ccca1-ebd1-43e4-b25e-36a62452285b', 'RFQ-002332', '500e778f-db8f-4451-b522-5e48911cd3a4', 'ACCEPTED'::"RFQStatus", 'Dan Kessel', 'dkessel@grandriverfab.com', '(517) 555-2140', pg_temp.t('2026-10-11 15:54:00.010'), 'Need price and lead time by end of day.', pg_temp.t('2026-10-02 15:54:00.019'), NULL, pg_temp.t('2026-10-02 15:54:00.020'), pg_temp.t('2026-10-06 13:38:51.137'), pg_temp.loc('L2')),
('0829df21-a1ec-4bd1-a088-4ef10d860b47', 'RFQ-002333', 'db513e52-8379-4db7-87e2-672d38abbad2', 'QUOTED'::"RFQStatus", 'Maria Lucero', 'mlucero@portlandfoodequip.com', '(517) 555-1330', pg_temp.t('2026-10-09 17:49:00.011'), 'Need price and lead time by end of day.', pg_temp.t('2026-10-02 17:49:00.023'), NULL, pg_temp.t('2026-10-02 17:49:00.024'), pg_temp.t('2026-10-05 13:50:29.540'), pg_temp.loc('PV')),
('c5f1b4fe-cc4c-4705-b6e9-28a13a246509', 'RFQ-002334', 'ebfd2d8f-f851-41c3-b6f1-021fee9aab0a', 'QUOTED'::"RFQStatus", 'Vern Yoder', 'vyoder@stjoetrailer.com', '(269) 555-1200', pg_temp.t('2026-10-21 12:31:00.003'), NULL, pg_temp.t('2026-10-05 12:31:00.011'), NULL, pg_temp.t('2026-10-05 12:31:00.012'), pg_temp.t('2026-10-05 16:11:04.950'), pg_temp.loc('BC')),
('53a8c544-8b86-4ae0-a7c4-251a71bca257', 'RFQ-002335', 'c5020c10-4a14-49a9-b913-d1a2affbadd6', 'ACCEPTED'::"RFQStatus", 'Lisa Hostetler', 'lhostetler@michianacoach.com', '(574) 555-5744', pg_temp.t('2026-10-23 14:34:00.006'), NULL, pg_temp.t('2026-10-07 14:34:00.017'), NULL, pg_temp.t('2026-10-07 14:34:00.018'), pg_temp.t('2026-10-12 14:54:02.877'), pg_temp.loc('BC')),
('fea85fa0-036e-487e-9504-2ad9a33086f0', 'RFQ-002336', '98c065af-aff1-43d6-810c-e9aae3d457bb', 'QUOTED'::"RFQStatus", 'Ken Abbasi', 'kabbasi@wolverinepump.com', '(517) 555-3301', pg_temp.t('2026-10-16 14:18:00.011'), 'Repeat of last month, same sizes.', pg_temp.t('2026-10-09 14:18:00.022'), NULL, pg_temp.t('2026-10-09 14:18:00.024'), pg_temp.t('2026-10-09 20:26:45.183'), pg_temp.loc('JX')),
('7bb0e703-e7f7-40b9-9e51-784944a3d813', 'RFQ-002337', '6215f657-97cc-43e8-9ecc-a5a62924556a', 'ACCEPTED'::"RFQStatus", 'Darrell Koenig', 'dkoenig@ioniaagfab.com', '(616) 555-2800', pg_temp.t('2026-10-19 16:58:00.004'), NULL, pg_temp.t('2026-10-12 16:58:00.014'), NULL, pg_temp.t('2026-10-12 16:58:00.015'), pg_temp.t('2026-10-15 11:26:12.895'), pg_temp.loc('PV')),
('8d8f9f95-f17a-4c83-b976-dad9aa01af19', 'RFQ-002338', 'c5020c10-4a14-49a9-b913-d1a2affbadd6', 'QUOTED'::"RFQStatus", 'Lisa Hostetler', 'lhostetler@michianacoach.com', '(574) 555-5744', pg_temp.t('2026-10-27 17:00:00.011'), 'Quote with mill certs. Will call if truck is tight.', pg_temp.t('2026-10-15 17:00:00.022'), NULL, pg_temp.t('2026-10-15 17:00:00.025'), pg_temp.t('2026-10-15 18:35:25.897'), pg_temp.loc('BC')),
('b881dba9-e00b-4eb2-831e-bb0885c058db', 'RFQ-002339', '2d4d1408-f883-4a8c-934b-d012e44628f3', 'ACCEPTED'::"RFQStatus", 'Don Fairchild', 'dfairchild@lookingglassmachine.com', '(517) 555-0412', pg_temp.t('2026-10-25 11:37:00.004'), 'Need price and lead time by end of day.', pg_temp.t('2026-10-16 11:37:00.011'), NULL, pg_temp.t('2026-10-16 11:37:00.012'), pg_temp.t('2026-10-19 17:08:19.093'), pg_temp.loc('CT')),
('65a907b6-175b-49f5-9ad9-35361df0cfad', 'RFQ-002340', '1073a541-edc7-424a-8056-a69f4f1f1cb8', 'QUOTED'::"RFQStatus", 'Paula Greco', 'pgreco@thornapplemfg.com', '(269) 555-1500', pg_temp.t('2026-10-30 13:23:00.011'), 'Quote with mill certs. Will call if truck is tight.', pg_temp.t('2026-10-21 13:23:00.020'), NULL, pg_temp.t('2026-10-21 13:23:00.021'), pg_temp.t('2026-10-21 16:57:56.901'), pg_temp.loc('CT')),
('cac900a6-e3a2-4544-bd36-009814614ab9', 'RFQ-002341', '3f056288-d052-438b-8161-8216fae3e73b', 'QUOTED'::"RFQStatus", 'Lori Hanrahan', 'lhanrahan@midmistructural.com', '(517) 555-4410', pg_temp.t('2026-11-08 14:25:00.009'), 'Please quote cut to size, delivered.', pg_temp.t('2026-10-27 14:25:00.020'), NULL, pg_temp.t('2026-10-27 14:25:00.022'), pg_temp.t('2026-10-28 11:05:32.158'), pg_temp.loc('L2')),
('efe8654d-a87b-457b-9f04-7a2c547b76e2', 'RFQ-002342', '8d2bfc34-de72-4066-87c5-0cd5943db069', 'ACCEPTED'::"RFQStatus", 'Hank Schroeder', 'hschroeder@lenaweeimplement.com', '(517) 555-4055', pg_temp.t('2026-11-03 14:59:00.005'), 'Need price and lead time by end of day.', pg_temp.t('2026-10-27 14:59:00.017'), NULL, pg_temp.t('2026-10-27 14:59:00.019'), pg_temp.t('2026-10-28 20:00:42.800'), pg_temp.loc('JX')),
('d604ed39-6bc2-4e86-907d-e37a4b126c08', 'RFQ-002343', '2776da6a-4402-4b40-88d0-792d5a7d8b61', 'ACCEPTED'::"RFQStatus", 'Becky Olmstead', 'bolmstead@spartantrailermfg.com', '(517) 555-0780', pg_temp.t('2026-11-06 11:23:00.008'), 'Quote with mill certs. Will call if truck is tight.', pg_temp.t('2026-10-28 11:23:00.017'), NULL, pg_temp.t('2026-10-28 11:23:00.019'), pg_temp.t('2026-10-30 15:06:17.452'), pg_temp.loc('L2')),
('3daf3e39-147e-40a1-9aa8-fa45ac1ed739', 'RFQ-002344', '85dd38ec-d450-49ed-91c5-60648e5fc645', 'QUOTED'::"RFQStatus", 'Justin Farrell', 'jfarrell@dimondaletrailers.com', '(517) 555-9870', pg_temp.t('2026-11-14 15:51:00.007'), 'Quote with mill certs. Will call if truck is tight.', pg_temp.t('2026-11-02 15:51:00.019'), NULL, pg_temp.t('2026-11-02 15:51:00.020'), pg_temp.t('2026-11-02 20:57:05.424'), pg_temp.loc('PV')),
('aab38720-0b20-4c75-a057-7b9cc2f8fd43', 'RFQ-002345', 'ebfd2d8f-f851-41c3-b6f1-021fee9aab0a', 'ACCEPTED'::"RFQStatus", 'Vern Yoder', 'vyoder@stjoetrailer.com', '(269) 555-1200', pg_temp.t('2026-11-17 18:39:00.003'), 'Repeat of last month, same sizes.', pg_temp.t('2026-11-02 18:39:00.014'), NULL, pg_temp.t('2026-11-02 18:39:00.015'), pg_temp.t('2026-11-04 16:50:45.010'), pg_temp.loc('BC')),
('74c9999d-d845-4b8d-84c1-861b9d551f7d', 'RFQ-002346', 'e84f5ba4-e0c8-450c-be85-b17147c059b7', 'ACCEPTED'::"RFQStatus", 'Chris Appleby', 'cappleby@olivetsign.com', '(269) 555-0462', pg_temp.t('2026-11-16 13:22:00.007'), 'Need price and lead time by end of day.', pg_temp.t('2026-11-03 13:22:00.017'), NULL, pg_temp.t('2026-11-03 13:22:00.018'), pg_temp.t('2026-11-05 13:05:36.662'), pg_temp.loc('PV')),
('d89ad820-10d6-46a9-93fd-92c5a6f779f2', 'RFQ-002347', '8d2bfc34-de72-4066-87c5-0cd5943db069', 'QUOTED'::"RFQStatus", 'Hank Schroeder', 'hschroeder@lenaweeimplement.com', '(517) 555-4055', pg_temp.t('2026-11-14 17:56:00.003'), 'Please quote cut to size, delivered.', pg_temp.t('2026-11-06 17:56:00.012'), NULL, pg_temp.t('2026-11-06 17:56:00.013'), pg_temp.t('2026-11-09 12:30:49.733'), pg_temp.loc('JX')),
('f18fb908-e679-4d9e-9d39-ffd9edce1496', 'RFQ-002348', '5bc4ab3b-8c71-4bdf-a29f-3a99c1093afd', 'ACCEPTED'::"RFQStatus", 'Joan Petrie', 'jpetrie@eatonroads.org', '(517) 555-1112', pg_temp.t('2026-11-25 15:08:00.006'), 'Quote with mill certs. Will call if truck is tight.', pg_temp.t('2026-11-10 15:08:00.015'), NULL, pg_temp.t('2026-11-10 15:08:00.016'), pg_temp.t('2026-11-13 14:26:07.110'), pg_temp.loc('CT')),
('8d84fb2f-e0ed-4378-9d1c-a2b232eddf98', 'RFQ-002349', '037711fc-bfeb-4b76-aedf-b5903f9bcd75', 'QUOTED'::"RFQStatus", 'Erin Castellano', 'ecastellano@portageprocess.com', '(269) 555-6800', pg_temp.t('2026-11-23 13:47:00.005'), 'Please quote cut to size, delivered.', pg_temp.t('2026-11-13 13:47:00.014'), NULL, pg_temp.t('2026-11-13 13:47:00.015'), pg_temp.t('2026-11-13 19:01:25.497'), pg_temp.loc('BC')),
('68b539c1-14c6-4962-bed5-94c6e6771dc7', 'RFQ-002350', '500e778f-db8f-4451-b522-5e48911cd3a4', 'QUOTED'::"RFQStatus", 'Dan Kessel', 'dkessel@grandriverfab.com', '(517) 555-2140', pg_temp.t('2026-12-06 14:20:00.010'), NULL, pg_temp.t('2026-11-20 14:20:00.020'), NULL, pg_temp.t('2026-11-20 14:20:00.021'), pg_temp.t('2026-11-20 18:38:17.984'), pg_temp.loc('L2')),
('6504cb4a-6fb6-46e0-b85f-f2b3e8703fc0', 'RFQ-002351', '9cd306b9-149e-41d9-bdc3-30a89600eab7', 'QUOTED'::"RFQStatus", 'Bruce Halvorsen', 'bhalvorsen@eatonrapidsfab.com', '(517) 555-0520', pg_temp.t('2026-11-27 16:56:00.003'), 'Please quote cut to size, delivered.', pg_temp.t('2026-11-20 16:56:00.010'), NULL, pg_temp.t('2026-11-20 16:56:00.011'), pg_temp.t('2026-11-20 20:15:30.261'), pg_temp.loc('CT')),
('b44ce55d-3552-4de4-84ff-8da7422ebf69', 'RFQ-002352', '9cd306b9-149e-41d9-bdc3-30a89600eab7', 'QUOTED'::"RFQStatus", 'Bruce Halvorsen', 'bhalvorsen@eatonrapidsfab.com', '(517) 555-0520', pg_temp.t('2026-12-06 19:50:00.006'), 'Repeat of last month, same sizes.', pg_temp.t('2026-11-20 19:50:00.014'), NULL, pg_temp.t('2026-11-20 19:50:00.016'), pg_temp.t('2026-11-23 15:19:21.230'), pg_temp.loc('CT')),
('ef1d1eaa-1265-48b7-ad68-4158723f36b3', 'RFQ-002353', 'd8a2083c-6be7-4fdc-8abb-381d0abb4a55', 'SUBMITTED'::"RFQStatus", 'Anita Deschamps', 'adeschamps@kzoovalleymetal.com', '(269) 555-2915', pg_temp.t('2026-12-08 14:20:00.008'), 'Quote with mill certs. Will call if truck is tight.', pg_temp.t('2026-11-23 14:20:00.015'), NULL, pg_temp.t('2026-11-23 14:20:00.016'), pg_temp.t('2026-11-23 14:20:00.016'), pg_temp.loc('BC')),
('92034902-dee7-4b6f-a752-ebf3cb3c5d73', 'RFQ-002354', '71c7a643-3e39-49e7-b244-5c2027ac6907', 'SUBMITTED'::"RFQStatus", 'Pete Garrison', 'pgarrison@maumeebaysteel.com', '(419) 555-5520', pg_temp.t('2026-12-04 19:50:00.005'), NULL, pg_temp.t('2026-11-23 19:50:00.012'), NULL, pg_temp.t('2026-11-23 19:50:00.013'), pg_temp.t('2026-11-23 19:50:00.013'), pg_temp.loc('JX')),
('7f1b0985-903f-41c3-b3e9-333321ffab6c', 'RFQ-002355', '6215f657-97cc-43e8-9ecc-a5a62924556a', 'SUBMITTED'::"RFQStatus", 'Darrell Koenig', 'dkoenig@ioniaagfab.com', '(616) 555-2800', pg_temp.t('2026-12-08 14:20:00.007'), 'Quote with mill certs. Will call if truck is tight.', pg_temp.t('2026-11-24 14:20:00.015'), NULL, pg_temp.t('2026-11-24 14:20:00.016'), pg_temp.t('2026-11-24 14:20:00.016'), pg_temp.loc('PV')),
('8de4ea21-3602-427c-96c5-0947ef79d20a', 'RFQ-002356', '3f056288-d052-438b-8161-8216fae3e73b', 'IN_REVIEW'::"RFQStatus", 'Lori Hanrahan', 'lhanrahan@midmistructural.com', '(517) 555-4410', pg_temp.t('2026-12-07 19:50:00.010'), NULL, pg_temp.t('2026-11-24 19:50:00.017'), NULL, pg_temp.t('2026-11-24 19:50:00.018'), pg_temp.t('2026-11-25 13:52:12.134'), pg_temp.loc('L2')),
('bbb22253-eb75-4574-998d-8e7095012140', 'RFQ-002357', '8c72f22b-2948-4cd7-94a9-6b66bdbcf2c4', 'IN_REVIEW'::"RFQStatus", 'Sam DeVries', 'sdevries@wmiwaterjet.com', '(616) 555-3550', pg_temp.t('2026-12-02 14:20:00.011'), 'Repeat of last month, same sizes.', pg_temp.t('2026-11-25 14:20:00.019'), NULL, pg_temp.t('2026-11-25 14:20:00.020'), pg_temp.t('2026-11-25 20:10:30.374'), pg_temp.loc('CT')),
('2e3e2db4-2719-46ce-9843-ccede6e462ac', 'RFQ-002358', 'c5020c10-4a14-49a9-b913-d1a2affbadd6', 'QUOTED'::"RFQStatus", 'Lisa Hostetler', 'lhostetler@michianacoach.com', '(574) 555-5744', pg_temp.t('2026-12-05 19:50:00.009'), NULL, pg_temp.t('2026-11-25 19:50:00.018'), NULL, pg_temp.t('2026-11-25 19:50:00.020'), pg_temp.t('2026-11-26 14:20:54.190'), pg_temp.loc('BC')),
('ff270292-56af-4688-a8fb-80c326dd2a5a', 'RFQ-002359', '8d2bfc34-de72-4066-87c5-0cd5943db069', 'QUOTED'::"RFQStatus", 'Hank Schroeder', 'hschroeder@lenaweeimplement.com', '(517) 555-4055', pg_temp.t('2026-12-04 14:20:00.003'), 'Need price and lead time by end of day.', pg_temp.t('2026-11-26 14:20:00.013'), NULL, pg_temp.t('2026-11-26 14:20:00.014'), pg_temp.t('2026-11-26 19:35:12.929'), pg_temp.loc('JX')),
('3b3d35a2-8f77-4c5f-831a-590dfd66c098', 'RFQ-002360', 'db513e52-8379-4db7-87e2-672d38abbad2', 'QUOTED'::"RFQStatus", 'Maria Lucero', 'mlucero@portlandfoodequip.com', '(517) 555-1330', pg_temp.t('2026-12-03 19:50:00.008'), NULL, pg_temp.t('2026-11-26 19:50:00.018'), NULL, pg_temp.t('2026-11-26 19:50:00.020'), pg_temp.t('2026-11-27 14:35:24.599'), pg_temp.loc('PV')),
('4e355e57-b509-4a6f-9204-81acd65bc5c1', 'RFQ-002361', 'febbd087-89d9-48e5-b129-70be4a98d151', 'QUOTED'::"RFQStatus", 'Jill Azzopardi', 'jazzopardi@clintonmech.com', '(989) 555-0305', pg_temp.t('2026-12-08 14:20:00.005'), 'Please quote cut to size, delivered.', pg_temp.t('2026-11-27 14:20:00.012'), NULL, pg_temp.t('2026-11-27 14:20:00.013'), pg_temp.t('2026-11-27 20:40:28.289'), pg_temp.loc('L2')),
('334f5955-54c3-4cf9-a956-fa126731e03d', 'RFQ-002362', '4f2bb980-746d-4a08-9e1d-508b3e15d905', 'QUOTED'::"RFQStatus", 'Ed Mulcahy', 'emulcahy@charlotteindustrial.com', '(517) 555-0733', pg_temp.t('2026-12-05 19:50:00.008'), NULL, pg_temp.t('2026-11-27 19:50:00.017'), NULL, pg_temp.t('2026-11-27 19:50:00.018'), pg_temp.t('2026-11-30 16:11:54.477'), pg_temp.loc('CT')),
('d642c714-0ed7-494c-b6ac-67966003487c', 'RFQ-002363', '0adb2f59-cfa9-41f4-b7a0-5aa40a77823e', 'IN_REVIEW'::"RFQStatus", 'Carl Bjornson', 'cbjornson@swmirailcar.com', '(269) 555-0080', pg_temp.t('2026-12-16 14:20:00.004'), 'Need price and lead time by end of day.', pg_temp.t('2026-11-30 14:20:00.011'), NULL, pg_temp.t('2026-11-30 14:20:00.013'), pg_temp.t('2026-11-30 20:19:12.248'), pg_temp.loc('BC')),
('820d3111-cd62-4bbe-986d-ba6aa8f6b0b2', 'RFQ-002364', 'b790cef0-d9ea-4bfd-9a36-c552689195f8', 'SUBMITTED'::"RFQStatus", 'Denise Okafor', 'dokafor@huronvalleysm.com', '(734) 555-0760', pg_temp.t('2026-12-16 19:50:00.015'), 'Need price and lead time by end of day.', pg_temp.t('2026-11-30 19:50:00.025'), NULL, pg_temp.t('2026-11-30 19:50:00.026'), pg_temp.t('2026-11-30 19:50:00.026'), pg_temp.loc('JX'));

INSERT INTO "User" ("id", "email", "passwordHash", "firstName", "lastName", "role", "organizationId", "homeLocationId", "title", "phone", "avatarUrl", "lastLoginAt", "mfaEnabled", "isActive", "createdAt", "updatedAt", "customerId", "tokensValidAfter", "failedLoginCount", "lockedUntil") VALUES
('56978bf6-e2af-470e-9b47-1e01a151760e', 'dale.hutchins@steelwise-staff.com', '!locked-291aeb7b31d2c4f1cf02b4f8aae5dac3380c', 'Dale', 'Hutchins', 'COO'::"UserRole", pg_temp.staff_org(), pg_temp.loc('CT'), 'Vice President, Operations', '(517) 555-0102', NULL, NULL, false, true, pg_temp.t('2014-11-13 13:15:00.141'), pg_temp.t('2014-11-13 13:15:00.141'), NULL, NULL, 0, NULL),
('11a4487c-17b7-4a22-bb3a-7ce10c65a1fc', 'marianne.kowalczyk@steelwise-staff.com', '!locked-7a42d4493e41b6036ef4eedf483690f54ef8', 'Marianne', 'Kowalczyk', 'CFO'::"UserRole", pg_temp.staff_org(), pg_temp.loc('L2'), 'Controller', '(517) 555-0104', NULL, NULL, false, true, pg_temp.t('2015-04-22 12:16:00.098'), pg_temp.t('2015-04-22 12:16:00.098'), NULL, NULL, 0, NULL),
('6f3f12dd-c093-4284-ae79-e2429ba41c27', 'renee.vandenberg@steelwise-staff.com', '!locked-2429d8a9ef7740e4e2beb51ff4fa8a3231bb', 'Renee', 'Vandenberg', 'CREDIT_MANAGER'::"UserRole", pg_temp.staff_org(), pg_temp.loc('L2'), 'Credit Manager', '(517) 555-0107', NULL, NULL, false, true, pg_temp.t('2015-09-29 12:17:00.098'), pg_temp.t('2015-09-29 12:17:00.098'), NULL, NULL, 0, NULL),
('e84ee7b7-ff6d-4b4e-a046-e4603688c29e', 'curtis.brandt@steelwise-staff.com', '!locked-215bfa3077d3f446a3a7fb5d7d6863dffadd', 'Curtis', 'Brandt', 'SALES_DIRECTOR'::"UserRole", pg_temp.staff_org(), pg_temp.loc('JX'), 'Director of Sales', '(517) 555-0109', NULL, NULL, false, true, pg_temp.t('2016-03-07 13:18:00.098'), pg_temp.t('2016-03-07 13:18:00.098'), NULL, NULL, 0, NULL),
('69878d4a-acd0-4ae8-b9d8-3c99d97caabe', 'priya.raman@steelwise-staff.com', '!locked-ba226e295d5bb7ca4af19e983e2d29b562cd', 'Priya', 'Raman', 'OPS_MANAGER'::"UserRole", pg_temp.staff_org(), pg_temp.loc('CT'), 'Purchasing Manager', '(517) 555-0112', NULL, NULL, false, true, pg_temp.t('2016-08-12 12:19:00.093'), pg_temp.t('2016-08-12 12:19:00.093'), NULL, NULL, 0, NULL),
('68c88cce-f18c-4f0d-8940-88659723457b', 'alan.sorensen@steelwise-staff.com', '!locked-b6492f5c2806cf42d0e164709e4f64ed0c4d', 'Alan', 'Sorensen', 'OPS_MANAGER'::"UserRole", pg_temp.staff_org(), pg_temp.loc('CT'), 'Quality Manager', '(517) 555-0115', NULL, NULL, false, true, pg_temp.t('2017-01-20 13:20:00.101'), pg_temp.t('2017-01-20 13:20:00.101'), NULL, NULL, 0, NULL),
('1eab6d00-30e8-4aed-98e5-b6aba6592eff', 'angela.pruitt@steelwise-staff.com', '!locked-f75cddb65ef6a8983ed3451a44baaba56da9', 'Angela', 'Pruitt', 'CSR'::"UserRole", pg_temp.staff_org(), pg_temp.loc('JX'), 'Inside Sales', '(517) 555-0214', NULL, NULL, false, true, pg_temp.t('2017-08-30 12:22:00.094'), pg_temp.t('2017-08-30 12:22:00.094'), NULL, NULL, 0, NULL),
('a0e46e3f-f75c-4335-98fc-86cf6cb7f3d5', 'natalie.fuentes@steelwise-staff.com', '!locked-1c2dd0830c277afab725251ac071fff94963', 'Natalie', 'Fuentes', 'SALES_REP'::"UserRole", pg_temp.staff_org(), pg_temp.loc('BC'), 'Inside Sales', '(269) 555-0317', NULL, NULL, false, true, pg_temp.t('2017-09-20 12:29:00.096'), pg_temp.t('2017-09-20 12:29:00.096'), NULL, NULL, 0, NULL),
('3f43f845-35d6-4423-939a-6342d4318895', 'hector.salinas@steelwise-staff.com', '!locked-4085fdc0e17553cad38e3781494fbc832a6f', 'Hector', 'Salinas', 'PRODUCTION_MANAGER'::"UserRole", pg_temp.staff_org(), pg_temp.loc('CT'), 'Production Supervisor', '(517) 555-0420', NULL, NULL, false, true, pg_temp.t('2017-10-11 12:36:00.099'), pg_temp.t('2017-10-11 12:36:00.099'), NULL, NULL, 0, NULL),
('1ef6c338-a534-49f2-9594-56d23577dd67', 'latoya.benson@steelwise-staff.com', '!locked-c740a4dd97bb7227627fcb9b6179589ae8a5', 'Latoya', 'Benson', 'SHIPPING_COORDINATOR'::"UserRole", pg_temp.staff_org(), pg_temp.loc('L2'), 'Shipping Coordinator', '(517) 555-0523', NULL, NULL, false, true, pg_temp.t('2017-11-01 12:43:00.100'), pg_temp.t('2017-11-01 12:43:00.100'), NULL, NULL, 0, NULL),
('ffe01ceb-09a0-43ba-8fee-baa6bb775524', 'emily.stroud@steelwise-staff.com', '!locked-55c4556264e13d52c3b6e81a8e52ec0379c0', 'Emily', 'Stroud', 'RECEIVING_CLERK'::"UserRole", pg_temp.staff_org(), pg_temp.loc('PV'), 'Receiving and Inventory', '(517) 555-0626', NULL, NULL, false, true, pg_temp.t('2017-11-22 13:50:00.093'), pg_temp.t('2017-11-22 13:50:00.093'), NULL, NULL, 0, NULL),
('87eec47a-8e03-4031-9baf-d9e5cf633117', 'brenda.kessler@steelwise-staff.com', '!locked-6b9457fffdc9dff85c08c512ef0a61163719', 'Brenda', 'Kessler', 'SHIPPING_COORDINATOR'::"UserRole", pg_temp.staff_org(), pg_temp.loc('JX'), 'Shipping Coordinator', '(517) 555-0223', NULL, NULL, false, true, pg_temp.t('2017-12-15 13:25:00.092'), pg_temp.t('2017-12-15 13:25:00.092'), NULL, NULL, 0, NULL),
('2f5d41ff-46dd-4c3b-a67f-14bd9722f270', 'tina.schaefer@steelwise-staff.com', '!locked-9bb57de858a92fd4cffceca968c8a47fa105', 'Tina', 'Schaefer', 'RECEIVING_CLERK'::"UserRole", pg_temp.staff_org(), pg_temp.loc('BC'), 'Receiving and Inventory', '(269) 555-0326', NULL, NULL, false, true, pg_temp.t('2018-01-05 13:32:00.095'), pg_temp.t('2018-01-05 13:32:00.095'), NULL, NULL, 0, NULL),
('dd2400f8-ebdc-457e-9703-c226a33a80fe', 'karen.stolz@steelwise-staff.com', '!locked-c97de44ed0638eaf7257dddf5ebbecdf9dab', 'Karen', 'Stolz', 'BRANCH_MANAGER'::"UserRole", pg_temp.staff_org(), pg_temp.loc('L2'), 'Location Manager', '(517) 555-0511', NULL, NULL, false, true, pg_temp.t('2018-01-26 13:39:00.101'), pg_temp.t('2018-01-26 13:39:00.101'), NULL, NULL, 0, NULL),
('155e483c-e43e-4335-bc4e-032ab711fa38', 'heather.maddox@steelwise-staff.com', '!locked-78fddc0c119bdc04ecd65076c77bd4bba23d', 'Heather', 'Maddox', 'CSR'::"UserRole", pg_temp.staff_org(), pg_temp.loc('PV'), 'Inside Sales', '(517) 555-0614', NULL, NULL, false, true, pg_temp.t('2018-02-16 13:46:00.089'), pg_temp.t('2018-02-16 13:46:00.089'), NULL, NULL, 0, NULL),
('3e216f9e-6131-4493-844f-3ed9a21b9d0a', 'tom.reinhardt@steelwise-staff.com', '!locked-d0ef5f65b6c1fc9af7cf1deaa7fb0b55ca2d', 'Tom', 'Reinhardt', 'BRANCH_MANAGER'::"UserRole", pg_temp.staff_org(), pg_temp.loc('JX'), 'Location Manager', '(517) 555-0211', NULL, NULL, false, true, pg_temp.t('2018-03-15 12:21:00.095'), pg_temp.t('2018-03-15 12:21:00.095'), NULL, NULL, 0, NULL),
('3e06fdcc-50cb-4fb5-a6ec-875f57a4c274', 'kyle.brennan@steelwise-staff.com', '!locked-e8acd3e2e5924a44b1f6b9e0e0f14e9a8b2a', 'Kyle', 'Brennan', 'CSR'::"UserRole", pg_temp.staff_org(), pg_temp.loc('BC'), 'Inside Sales', '(269) 555-0314', NULL, NULL, false, true, pg_temp.t('2018-04-05 12:28:00.091'), pg_temp.t('2018-04-05 12:28:00.091'), NULL, NULL, 0, NULL),
('dab09d6b-801c-434d-92d6-75f4b6775b7b', 'paul.novak@steelwise-staff.com', '!locked-1bee56426ab94343bfec6f180cfa8c77779f', 'Paul', 'Novak', 'SALES_REP'::"UserRole", pg_temp.staff_org(), pg_temp.loc('CT'), 'Inside Sales', '(517) 555-0417', NULL, NULL, false, true, pg_temp.t('2018-04-26 12:35:00.090'), pg_temp.t('2018-04-26 12:35:00.090'), NULL, NULL, 0, NULL),
('ed92dd32-7683-46f4-8b28-4122904d3e2e', 'steve.garrity@steelwise-staff.com', '!locked-e9ef832d758a25c8a08021c308fbd77a82e6', 'Steve', 'Garrity', 'PRODUCTION_MANAGER'::"UserRole", pg_temp.staff_org(), pg_temp.loc('L2'), 'Production Supervisor', '(517) 555-0520', NULL, NULL, false, true, pg_temp.t('2018-05-17 12:42:00.092'), pg_temp.t('2018-05-17 12:42:00.092'), NULL, NULL, 0, NULL),
('fe83f263-563a-41e5-96fa-9ea24afe679d', 'russ.holloway@steelwise-staff.com', '!locked-57cd6c1c48affcccff073c5a6bf84f11ce5e', 'Russ', 'Holloway', 'SHIPPING_COORDINATOR'::"UserRole", pg_temp.staff_org(), pg_temp.loc('PV'), 'Shipping Coordinator', '(517) 555-0623', NULL, NULL, false, true, pg_temp.t('2018-06-07 12:49:00.097'), pg_temp.t('2018-06-07 12:49:00.097'), NULL, NULL, 0, NULL),
('10bf5fb3-2327-4a53-81ac-36a296d9eb86', 'luis.ortega@steelwise-staff.com', '!locked-c415710e9d302b665fcde9a9d51eac9b6235', 'Luis', 'Ortega', 'PRODUCTION_MANAGER'::"UserRole", pg_temp.staff_org(), pg_temp.loc('JX'), 'Production Supervisor', '(517) 555-0220', NULL, NULL, false, true, pg_temp.t('2018-07-02 12:24:00.098'), pg_temp.t('2018-07-02 12:24:00.098'), NULL, NULL, 0, NULL),
('1cd551a7-3f69-4612-a04c-dc3ab6769e31', 'darnell.hayes@steelwise-staff.com', '!locked-3c53d007e716d441e4051bc9b9c8fe65f04e', 'Darnell', 'Hayes', 'SHIPPING_COORDINATOR'::"UserRole", pg_temp.staff_org(), pg_temp.loc('BC'), 'Shipping Coordinator', '(269) 555-0323', NULL, NULL, false, true, pg_temp.t('2018-07-23 12:31:00.098'), pg_temp.t('2018-07-23 12:31:00.098'), NULL, NULL, 0, NULL),
('566fc9d0-ba80-468e-b2e8-bcbe3ee13fd4', 'wade.collier@steelwise-staff.com', '!locked-05e7da115e95be255550cc0e86f887460708', 'Wade', 'Collier', 'RECEIVING_CLERK'::"UserRole", pg_temp.staff_org(), pg_temp.loc('CT'), 'Receiving and Inventory', '(517) 555-0426', NULL, NULL, false, true, pg_temp.t('2018-08-13 12:38:00.099'), pg_temp.t('2018-08-13 12:38:00.099'), NULL, NULL, 0, NULL),
('bc4f02c5-8e9f-4849-8269-7e66f26d77e6', 'doug.vanderlaan@steelwise-staff.com', '!locked-df3e290943187bd0409b82d06b681d043e71', 'Doug', 'Vanderlaan', 'BRANCH_MANAGER'::"UserRole", pg_temp.staff_org(), pg_temp.loc('PV'), 'Location Manager', '(517) 555-0611', NULL, NULL, false, true, pg_temp.t('2018-09-03 12:45:00.097'), pg_temp.t('2018-09-03 12:45:00.097'), NULL, NULL, 0, NULL),
('0a88e045-c31b-478a-b29a-35e367f31497', 'sharon.whitlock@steelwise-staff.com', '!locked-b110ecc08584eb3127a98d7e8ed20b06e8b1', 'Sharon', 'Whitlock', 'BRANCH_MANAGER'::"UserRole", pg_temp.staff_org(), pg_temp.loc('BC'), 'Location Manager', '(269) 555-0311', NULL, NULL, false, true, pg_temp.t('2018-10-19 12:27:00.100'), pg_temp.t('2018-10-19 12:27:00.100'), NULL, NULL, 0, NULL),
('79611973-ea65-400a-98f7-d47a4a0973bd', 'megan.dorsey@steelwise-staff.com', '!locked-1bf857a9f4560fc79b48f37387922f5848d6', 'Megan', 'Dorsey', 'CSR'::"UserRole", pg_temp.staff_org(), pg_temp.loc('CT'), 'Inside Sales', '(517) 555-0414', NULL, NULL, false, true, pg_temp.t('2018-11-09 13:34:00.091'), pg_temp.t('2018-11-09 13:34:00.091'), NULL, NULL, 0, NULL),
('6cf30ceb-199f-4c80-86bc-2fd613523282', 'monica.reyes@steelwise-staff.com', '!locked-a2449c7330d7a9e4f14dc25f2fc4a981dfaa', 'Monica', 'Reyes', 'SALES_REP'::"UserRole", pg_temp.staff_org(), pg_temp.loc('L2'), 'Inside Sales', '(517) 555-0517', NULL, NULL, false, true, pg_temp.t('2018-11-30 13:41:00.092'), pg_temp.t('2018-11-30 13:41:00.092'), NULL, NULL, 0, NULL),
('8cf30328-b37a-4599-8596-54b2dce1e71c', 'carla.jimenez@steelwise-staff.com', '!locked-ea42d1f44bca61b41fee4f21834f51eecd25', 'Carla', 'Jimenez', 'PRODUCTION_MANAGER'::"UserRole", pg_temp.staff_org(), pg_temp.loc('PV'), 'Production Supervisor', '(517) 555-0620', NULL, NULL, false, true, pg_temp.t('2018-12-21 13:48:00.091'), pg_temp.t('2018-12-21 13:48:00.091'), NULL, NULL, 0, NULL),
('80e8b030-56e1-4969-9033-0f082fe3eab5', 'derek.mallory@steelwise-staff.com', '!locked-a52b026e0279767f477cb03f33c04c89a310', 'Derek', 'Mallory', 'SALES_REP'::"UserRole", pg_temp.staff_org(), pg_temp.loc('JX'), 'Inside Sales', '(517) 555-0217', NULL, NULL, false, true, pg_temp.t('2019-01-15 13:23:00.094'), pg_temp.t('2019-01-15 13:23:00.094'), NULL, NULL, 0, NULL),
('93cdb270-6894-4538-83c5-9a80e9460591', 'greg.oberlin@steelwise-staff.com', '!locked-e975f77126fedd695fc2cdbdb5b40c596f8b', 'Greg', 'Oberlin', 'PRODUCTION_MANAGER'::"UserRole", pg_temp.staff_org(), pg_temp.loc('BC'), 'Production Supervisor', '(269) 555-0320', NULL, NULL, false, true, pg_temp.t('2019-02-05 13:30:00.095'), pg_temp.t('2019-02-05 13:30:00.095'), NULL, NULL, 0, NULL),
('c6df6db4-da31-4e07-9847-6a10c1afeee7', 'joyce.abernathy@steelwise-staff.com', '!locked-a445d706c366b7daa189a1443aef747e2732', 'Joyce', 'Abernathy', 'SHIPPING_COORDINATOR'::"UserRole", pg_temp.staff_org(), pg_temp.loc('CT'), 'Shipping Coordinator', '(517) 555-0423', NULL, NULL, false, true, pg_temp.t('2019-02-26 13:37:00.098'), pg_temp.t('2019-02-26 13:37:00.098'), NULL, NULL, 0, NULL),
('86ba69fd-5e05-41bf-bfca-2344f9a53769', 'phil.draper@steelwise-staff.com', '!locked-df4af334f4ff90e2ad8382e7489672158bd5', 'Phil', 'Draper', 'RECEIVING_CLERK'::"UserRole", pg_temp.staff_org(), pg_temp.loc('L2'), 'Receiving and Inventory', '(517) 555-0526', NULL, NULL, false, true, pg_temp.t('2019-03-19 12:44:00.104'), pg_temp.t('2019-03-19 12:44:00.104'), NULL, NULL, 0, NULL),
('7604c3d9-f55d-4f3a-8353-eba6eae23100', 'marcus.tillman@steelwise-staff.com', '!locked-24faabbafdf2acb7fd600f8779d31d55d9c7', 'Marcus', 'Tillman', 'RECEIVING_CLERK'::"UserRole", pg_temp.staff_org(), pg_temp.loc('JX'), 'Receiving and Inventory', '(517) 555-0226', NULL, NULL, false, true, pg_temp.t('2019-05-03 12:26:00.104'), pg_temp.t('2019-05-03 12:26:00.104'), NULL, NULL, 0, NULL),
('0dc2a183-9698-4856-a208-bbcafacb54bb', 'ray.lindqvist@steelwise-staff.com', '!locked-e4b2943de339f42b91261d6860db017e6001', 'Ray', 'Lindqvist', 'BRANCH_MANAGER'::"UserRole", pg_temp.staff_org(), pg_temp.loc('CT'), 'Location Manager', '(517) 555-0411', NULL, NULL, false, true, pg_temp.t('2019-05-24 12:33:00.097'), pg_temp.t('2019-05-24 12:33:00.097'), NULL, NULL, 0, NULL),
('e2a8c3e2-1b42-4bfc-a8e7-c540abbb3fd0', 'jared.pembroke@steelwise-staff.com', '!locked-abe738f50ffced20917e4066a771a274fa82', 'Jared', 'Pembroke', 'CSR'::"UserRole", pg_temp.staff_org(), pg_temp.loc('L2'), 'Inside Sales', '(517) 555-0514', NULL, NULL, false, true, pg_temp.t('2019-06-14 12:40:00.099'), pg_temp.t('2019-06-14 12:40:00.099'), NULL, NULL, 0, NULL),
('d4c993f0-5e25-4400-b253-eae404fb3f01', 'brian.tubbs@steelwise-staff.com', '!locked-5de0691e6af2fafc5fbd32e74c0c2ce2fdce', 'Brian', 'Tubbs', 'SALES_REP'::"UserRole", pg_temp.staff_org(), pg_temp.loc('PV'), 'Inside Sales', '(517) 555-0617', NULL, NULL, false, true, pg_temp.t('2019-07-05 12:47:00.095'), pg_temp.t('2019-07-05 12:47:00.095'), NULL, NULL, 0, NULL),
('2097b61a-29b8-40c1-85f6-4eef0faa82d1', 'dkessel@grandriverfab.com', '!locked-ed9f7f364fc355fe45c4815b4ae264c855d2', 'Dan', 'Kessel', 'CUSTOMER_ADMIN'::"UserRole", pg_temp.staff_org(), NULL, 'Purchasing', NULL, NULL, NULL, false, true, pg_temp.t('2026-07-03 17:20:00.094'), pg_temp.t('2026-07-03 17:20:00.094'), '500e778f-db8f-4451-b522-5e48911cd3a4', NULL, 0, NULL),
('ae91e0bc-d323-4a1b-abe1-3b93b2d41a4b', 'nostrowski@somitruckbody.com', '!locked-550b4e81da281c44a245e69f83f0beccd639', 'Neil', 'Ostrowski', 'CUSTOMER_BUYER'::"UserRole", pg_temp.staff_org(), NULL, 'Purchasing Agent', NULL, NULL, NULL, false, true, pg_temp.t('2026-07-23 17:20:00.096'), pg_temp.t('2026-07-23 17:20:00.096'), '04ea8ae8-0e2b-4f5b-8d67-56521454699b', NULL, 0, NULL),
('29938ca2-eab3-4d9f-8566-51dc4d878331', 'mlucero@portlandfoodequip.com', '!locked-e68a63ad7353fc52322c27958cee069d41da', 'Maria', 'Lucero', 'CUSTOMER_BUYER'::"UserRole", pg_temp.staff_org(), NULL, 'Purchasing', NULL, NULL, NULL, false, true, pg_temp.t('2026-08-12 17:20:00.102'), pg_temp.t('2026-08-12 17:20:00.102'), 'db513e52-8379-4db7-87e2-672d38abbad2', NULL, 0, NULL);
$cb_body$;
  
  INSERT INTO "AppSetting" (key, value, "updatedAt") VALUES ('datapack.core-business.part-03', jsonb_build_object('loadedAt', now(), 'shiftDays', (SELECT n FROM cb_cfg), 'ledger', pg_temp.ledger_on(), 'generatedFor', '2026-11-30', 'rows', 7283), now());
END $cb_pack$;

COMMIT;
