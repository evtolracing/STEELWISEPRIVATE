-- STEELWISE core business data pack, part 47 of 51. Run the parts in order.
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
  IF EXISTS (SELECT 1 FROM "AppSetting" WHERE key IN ('datapack.core-business.part-47', 'datapack.core-business')) THEN
    RAISE NOTICE 'The core business data pack is already loaded (%). Nothing was changed.', 'datapack.core-business.part-47';
    RETURN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM "AppSetting" WHERE key = 'datapack.core-business.part-46') THEN RAISE EXCEPTION 'Run the parts in order: % has not been run yet. Nothing was changed.', 'datapack.core-business.part-46'; END IF;
  EXECUTE $cb_body$
DO $cb_ledger$ BEGIN IF pg_temp.ledger_on() THEN
INSERT INTO "LedgerEvent" ("id", "eventKind", "sourceType", "sourceId", "status", "reason", "attempts", "locationId", "occurredAt", "journalEntryId", "createdAt", "updatedAt") VALUES
('e390f436-2949-4227-b47c-4ecf539d4216', 'INVOICE_ISSUED', 'Invoice', 'd8e4b463-4d5a-4166-819b-c3297691ce65', 'POSTED', NULL, 1, pg_temp.loc('CT'), pg_temp.t('2026-11-04 17:18:09.298'), '1c10cd06-11f4-470a-89f6-c0ced948e69f', pg_temp.t('2026-11-04 17:18:09.325'), pg_temp.t('2026-11-04 17:18:09.325')),
('7705f1e1-526c-41e7-ab04-49e8badfba53', 'STOCK_SHIPPED', 'MaterialMovement', '87a91ecd-9daa-421e-87f1-1866935579b0', 'POSTED', NULL, 1, pg_temp.loc('L2'), pg_temp.t('2026-11-04 18:48:34.722'), '550872b2-3f3e-40e1-baf5-62066a055f9b', pg_temp.t('2026-11-04 18:48:34.746'), pg_temp.t('2026-11-04 18:48:34.746')),
('e07e28bf-c67a-4177-9646-e3170d242361', 'STOCK_SHIPPED', 'MaterialMovement', 'bcf1d5d7-e1be-4d2c-9c2e-89619fb78a9b', 'POSTED', NULL, 1, pg_temp.loc('L2'), pg_temp.t('2026-11-04 18:48:34.765'), 'cab6802e-eff0-4d32-97cf-3f915e28f94a', pg_temp.t('2026-11-04 18:48:34.798'), pg_temp.t('2026-11-04 18:48:34.798')),
('495cadeb-ae9d-4f2a-b5f0-4d3504b94990', 'INVOICE_ISSUED', 'Invoice', 'bc7b7e05-e383-418a-924a-89f1861f9e46', 'POSTED', NULL, 1, pg_temp.loc('L2'), pg_temp.t('2026-11-04 18:48:34.828'), 'f0dddbfe-c8ae-43a0-baa4-3ef69963bb87', pg_temp.t('2026-11-04 18:48:34.853'), pg_temp.t('2026-11-04 18:48:34.853')),
('5c0171b1-6a47-4262-9a09-1d4553415944', 'PAYMENT_RECORDED', 'Payment', '17589761-93ef-4a5d-8176-08df6fd004ac', 'POSTED', NULL, 1, pg_temp.loc('BC'), pg_temp.t('2026-11-04 20:25:00.025'), 'c86b36e0-499c-426f-b62b-54c49cbcbf01', pg_temp.t('2026-11-04 20:25:00.050'), pg_temp.t('2026-11-04 20:25:00.050')),
('ccfe5c00-3924-4d7a-9440-f8bfaea4a229', 'RETURN_RESTOCKED', 'MaterialMovement', 'bb35b98b-bc6c-42ac-a9cd-4863c2ddec42', 'POSTED', NULL, 1, pg_temp.loc('PV'), pg_temp.t('2026-11-05 15:19:51.694'), '1a638363-dcc4-4ca9-af6b-c38ad6c2262c', pg_temp.t('2026-11-05 15:19:51.719'), pg_temp.t('2026-11-05 15:19:51.719')),
('d8ffc60e-5762-4e2e-977d-c934567b6729', 'CREDIT_ISSUED', 'Invoice', '2320a884-0e58-4540-ae09-e6622296189d', 'POSTED', NULL, 1, pg_temp.loc('PV'), pg_temp.t('2026-11-05 15:19:51.743'), '4fd8d173-e327-464b-82d3-6f1c19c3b21f', pg_temp.t('2026-11-05 15:19:51.782'), pg_temp.t('2026-11-05 15:19:51.782')),
('fe2c1b71-6866-4806-bf77-08455581399a', 'PAYMENT_RECORDED', 'Payment', '4f0daace-257d-4a04-b83a-0953b4c6de34', 'POSTED', NULL, 1, pg_temp.loc('JX'), pg_temp.t('2026-11-05 16:55:00.019'), 'cd6f87ec-1271-4282-ad77-7271c76ae3cb', pg_temp.t('2026-11-05 16:55:00.041'), pg_temp.t('2026-11-05 16:55:00.041')),
('6faf03c9-d9e8-4d06-bd5f-790860494947', 'STOCK_SHIPPED', 'MaterialMovement', '00051a24-2779-4bbf-b7c5-10f9c9eeb4ea', 'POSTED', NULL, 1, pg_temp.loc('PV'), pg_temp.t('2026-11-06 14:07:16.723'), '7c6b2b62-cbf0-4341-a7b5-17ba18fa2a06', pg_temp.t('2026-11-06 14:07:16.752'), pg_temp.t('2026-11-06 14:07:16.752')),
('acd2865a-ba65-4f87-bdd7-869c93643c0d', 'STOCK_SHIPPED', 'MaterialMovement', 'a3289811-b8a8-4e98-953c-35af6472d777', 'POSTED', NULL, 1, pg_temp.loc('PV'), pg_temp.t('2026-11-06 14:07:16.768'), '55d3d0fa-e0f3-46d1-a11f-99d20ba9356e', pg_temp.t('2026-11-06 14:07:16.793'), pg_temp.t('2026-11-06 14:07:16.793')),
('09debf6b-ad59-4cd3-b1bf-b0e10266f485', 'INVOICE_ISSUED', 'Invoice', '1ac88f7f-27d1-4927-9269-3dc1bb98926b', 'POSTED', NULL, 1, pg_temp.loc('PV'), pg_temp.t('2026-11-06 14:07:16.829'), '75038a79-16e8-43f8-a56c-103d0c98bcaf', pg_temp.t('2026-11-06 14:07:16.856'), pg_temp.t('2026-11-06 14:07:16.856')),
('cf1b42a4-70ad-4f73-9695-8bf73d46a290', 'PAYMENT_RECORDED', 'Payment', 'a059255e-5294-424d-86de-6306fc25668d', 'POSTED', NULL, 1, pg_temp.loc('L2'), pg_temp.t('2026-11-06 16:41:00.023'), '878ceb42-f06f-4ca4-bc4d-36fd8f65e83d', pg_temp.t('2026-11-06 16:41:00.045'), pg_temp.t('2026-11-06 16:41:00.045')),
('10728f64-58fd-41fb-bea1-bb47503815a0', 'STOCK_SHIPPED', 'MaterialMovement', '6affd2a7-7e96-4659-b989-98a3fa2bfc2d', 'POSTED', NULL, 1, pg_temp.loc('BC'), pg_temp.t('2026-11-06 19:06:16.380'), '8805cf5a-d6e0-494e-a609-32f2f6e973c3', pg_temp.t('2026-11-06 19:06:16.401'), pg_temp.t('2026-11-06 19:06:16.401')),
('c7a698e1-9f9d-4404-aec7-84f99aff4601', 'INVOICE_ISSUED', 'Invoice', '570d05b9-e621-4755-b59a-08891dd7e46f', 'POSTED', NULL, 1, pg_temp.loc('BC'), pg_temp.t('2026-11-06 19:06:16.433'), '54db29d4-6cef-42c3-81fc-92ac83f73baa', pg_temp.t('2026-11-06 19:06:16.458'), pg_temp.t('2026-11-06 19:06:16.458')),
('f4a6a691-e43e-49c8-83f4-60698143dc98', 'STOCK_SHIPPED', 'MaterialMovement', '9b2e9ee4-c73f-439f-a072-df1851c0c05f', 'POSTED', NULL, 1, pg_temp.loc('JX'), pg_temp.t('2026-11-06 20:32:36.828'), 'a3ecb87a-e779-4576-a134-c5d9360f12a6', pg_temp.t('2026-11-06 20:32:36.849'), pg_temp.t('2026-11-06 20:32:36.849')),
('680f4d91-c84f-4a09-97e9-236be318d816', 'STOCK_SHIPPED', 'MaterialMovement', '5e1567b9-49b7-4551-8d8e-1ec6a4ef8aaf', 'POSTED', NULL, 1, pg_temp.loc('JX'), pg_temp.t('2026-11-06 20:32:36.866'), '387a6c5d-d713-4dfe-a13c-fb89597f5e8e', pg_temp.t('2026-11-06 20:32:36.889'), pg_temp.t('2026-11-06 20:32:36.889')),
('dd44ebc0-48d3-41e0-9903-93c29fc8d082', 'STOCK_SHIPPED', 'MaterialMovement', 'edd44ec0-559c-4fda-91e7-a8159161a28e', 'POSTED', NULL, 1, pg_temp.loc('JX'), pg_temp.t('2026-11-06 20:32:36.901'), 'df699bde-565c-4589-b095-f881788e5673', pg_temp.t('2026-11-06 20:32:36.923'), pg_temp.t('2026-11-06 20:32:36.923')),
('89ef69c2-9204-4d7f-9dbc-591593b2e9ef', 'INVOICE_ISSUED', 'Invoice', '88f15912-4e43-4cf0-8f44-ad7054ca5974', 'POSTED', NULL, 1, pg_temp.loc('JX'), pg_temp.t('2026-11-06 20:32:36.956'), '741b91b4-0ba4-4097-944e-a08f0d48b758', pg_temp.t('2026-11-06 20:32:36.982'), pg_temp.t('2026-11-06 20:32:36.982')),
('55c96010-b518-4f56-a37b-6dc3df08897d', 'STOCK_SHIPPED', 'MaterialMovement', '167774b6-3920-4512-9664-9c5d41cd073d', 'POSTED', NULL, 1, pg_temp.loc('CT'), pg_temp.t('2026-11-09 13:08:01.947'), 'ce4b304f-21af-40fc-a7cb-2bede55bd2d1', pg_temp.t('2026-11-09 13:08:01.974'), pg_temp.t('2026-11-09 13:08:01.974')),
('3e1dc5dd-1a80-4a74-a55c-a080dfd224e3', 'INVOICE_ISSUED', 'Invoice', '38b3de56-eb4c-431e-8f78-c4761947b05c', 'POSTED', NULL, 1, pg_temp.loc('CT'), pg_temp.t('2026-11-09 13:08:02.008'), 'a571dce2-7765-44f9-8374-ac02b80f04bb', pg_temp.t('2026-11-09 13:08:02.041'), pg_temp.t('2026-11-09 13:08:02.041')),
('be400fce-969c-439f-ba34-10bd5535c3e3', 'PAYMENT_RECORDED', 'Payment', '8a75a8e1-37d7-4024-9f55-7b7abd8f063e', 'POSTED', NULL, 1, pg_temp.loc('CT'), pg_temp.t('2026-11-09 15:57:00.019'), 'e51699e0-14d1-4e31-a3d4-6388a71fa3d9', pg_temp.t('2026-11-09 15:57:00.042'), pg_temp.t('2026-11-09 15:57:00.042')),
('e2b9591d-3460-43aa-b3dd-4638bb108480', 'PAYMENT_RECORDED', 'Payment', '9bc95675-89a8-44fc-a874-97ba93f5e6fb', 'POSTED', NULL, 1, pg_temp.loc('JX'), pg_temp.t('2026-11-09 16:55:00.021'), '57954a19-a8ec-4a14-91cf-5ed62a422d9c', pg_temp.t('2026-11-09 16:55:00.041'), pg_temp.t('2026-11-09 16:55:00.041')),
('f008e73c-21a4-4874-8c27-f6296e76fd30', 'WORK_ORDER_COMPLETED', 'WorkOrder', '764c5906-d277-4bcd-827c-3e44a0e1d4b1', 'POSTED', NULL, 1, pg_temp.loc('L2'), pg_temp.t('2026-11-09 17:41:51.345'), '55889c65-2b7d-4613-85ad-5b413c5d1f95', pg_temp.t('2026-11-09 17:41:51.388'), pg_temp.t('2026-11-09 17:41:51.388')),
('90a8f5ba-8ffb-42c3-b7bf-2996e3117b80', 'PAYMENT_RECORDED', 'Payment', '22ef59e5-6d14-40f0-b157-5ff1d7182d7e', 'POSTED', NULL, 1, pg_temp.loc('L2'), pg_temp.t('2026-11-09 18:44:00.023'), 'd7a0242e-a461-4432-b040-ac3d0db0f876', pg_temp.t('2026-11-09 18:44:00.049'), pg_temp.t('2026-11-09 18:44:00.049')),
('d6450893-3d4b-4ebc-93c7-73f257fc0366', 'STOCK_SHIPPED', 'MaterialMovement', '1a506554-967c-420c-b057-e9bfb0d2901a', 'POSTED', NULL, 1, pg_temp.loc('PV'), pg_temp.t('2026-11-09 20:31:39.343'), '0690e588-166d-45d5-b9d0-26a86c42c79f', pg_temp.t('2026-11-09 20:31:39.375'), pg_temp.t('2026-11-09 20:31:39.375')),
('b59a6cec-1c30-4c33-b84f-c5e78642abc4', 'STOCK_SHIPPED', 'MaterialMovement', '9b016636-93f5-4a0d-bc8e-d447179b9298', 'POSTED', NULL, 1, pg_temp.loc('PV'), pg_temp.t('2026-11-09 20:31:39.396'), '61554af1-7d9d-4714-bb4c-c5c384a878c4', pg_temp.t('2026-11-09 20:31:39.421'), pg_temp.t('2026-11-09 20:31:39.421')),
('9558e6a6-51d7-46c5-98b6-57f5b913ba80', 'INVOICE_ISSUED', 'Invoice', '928b1337-e637-4d80-b2b8-e5d37428febb', 'POSTED', NULL, 1, pg_temp.loc('PV'), pg_temp.t('2026-11-09 20:31:39.452'), 'e139c8a1-aac5-4a34-b634-9cabd3698302', pg_temp.t('2026-11-09 20:31:39.482'), pg_temp.t('2026-11-09 20:31:39.482')),
('5864eeb5-0b89-4ae6-a56b-804c9a345a25', 'STOCK_SHIPPED', 'MaterialMovement', '539f31ce-dd9d-4fea-9f42-cd191f6d2a22', 'POSTED', NULL, 1, pg_temp.loc('L2'), pg_temp.t('2026-11-10 13:06:40.664'), '2d1d5452-2f8d-4e90-b131-31761533880d', pg_temp.t('2026-11-10 13:06:40.682'), pg_temp.t('2026-11-10 13:06:40.682')),
('970c1134-95fd-496b-96fd-6fc6ddebdddc', 'INVOICE_ISSUED', 'Invoice', '9368f34b-10ab-4b9d-adea-e986e5e54790', 'POSTED', NULL, 1, pg_temp.loc('L2'), pg_temp.t('2026-11-10 13:06:40.715'), 'a1a86e3c-0561-4c35-b054-002482026c5a', pg_temp.t('2026-11-10 13:06:40.740'), pg_temp.t('2026-11-10 13:06:40.740')),
('3a0d2243-0406-45db-ba3c-30672dffa6f1', 'INVOICE_ISSUED', 'Invoice', 'cddd54a8-2391-467c-9a09-d0977cb03cc1', 'POSTED', NULL, 1, pg_temp.loc('L2'), pg_temp.t('2026-11-10 13:14:00.030'), '2abd016f-694c-4655-b1c9-fc5485d68a89', pg_temp.t('2026-11-10 13:14:00.090'), pg_temp.t('2026-11-10 13:14:00.090')),
('4fda0c2d-f38e-46a5-bef3-b6b63359886e', 'PAYMENT_RECORDED', 'Payment', 'a1b073a5-60c2-4073-b9b6-7a630f9d8b3e', 'POSTED', NULL, 1, pg_temp.loc('L2'), pg_temp.t('2026-11-10 13:14:00.030'), 'e69455d0-c3c2-4346-a41e-30577034251a', pg_temp.t('2026-11-10 13:14:00.110'), pg_temp.t('2026-11-10 13:14:00.110')),
('721ed94a-a5e5-4106-b40e-f0ae871fc7ed', 'STOCK_SHIPPED', 'MaterialMovement', '80e9d211-1fe8-4528-b5f0-8e6c5adc2338', 'POSTED', NULL, 1, pg_temp.loc('L2'), pg_temp.t('2026-11-10 13:14:00.118'), '089071c9-4e92-4e05-9959-4abe9068d164', pg_temp.t('2026-11-10 13:14:00.144'), pg_temp.t('2026-11-10 13:14:00.144')),
('64224f37-861a-419b-8e7c-06d45ba84263', 'INVOICE_ISSUED', 'Invoice', '1fce2db6-a29a-46c0-83d4-60b0aac778fc', 'POSTED', NULL, 1, pg_temp.loc('L2'), pg_temp.t('2026-11-10 15:41:00.024'), 'fd9c42e3-c6f8-4d8f-9b28-d1ac1c8aa677', pg_temp.t('2026-11-10 15:41:00.061'), pg_temp.t('2026-11-10 15:41:00.061')),
('31440b62-c6c3-4704-bdc6-2efb1f340d6d', 'PAYMENT_RECORDED', 'Payment', '28293eaf-1b62-4837-bfef-ec612dbdd4d6', 'POSTED', NULL, 1, pg_temp.loc('L2'), pg_temp.t('2026-11-10 15:41:00.024'), 'a0e60dc7-35d2-4348-9283-69dda8714b33', pg_temp.t('2026-11-10 15:41:00.081'), pg_temp.t('2026-11-10 15:41:00.081')),
('c869497b-d94f-4393-90f7-b5aace3399ad', 'STOCK_SHIPPED', 'MaterialMovement', 'f5ff0e83-f2a7-40b7-b78f-cc690a173849', 'POSTED', NULL, 1, pg_temp.loc('L2'), pg_temp.t('2026-11-10 15:41:00.089'), '1c25ae57-fa0d-4aa5-9089-7f82711278c7', pg_temp.t('2026-11-10 15:41:00.112'), pg_temp.t('2026-11-10 15:41:00.112')),
('0f285f3c-e11a-4b97-83b5-405bcb368824', 'STOCK_SHIPPED', 'MaterialMovement', '56e7b6c8-a73a-4d15-9dae-72bc47118a7b', 'POSTED', NULL, 1, pg_temp.loc('L2'), pg_temp.t('2026-11-10 15:41:00.120'), '7c020eb7-cc7c-46d2-b75f-789bdfb11e99', pg_temp.t('2026-11-10 15:41:00.143'), pg_temp.t('2026-11-10 15:41:00.143')),
('cfe7d911-e0bc-46c6-85e4-562833e5eb4e', 'STOCK_SHIPPED', 'MaterialMovement', 'bd71f953-6c8f-44d9-9e90-9086fecef5cf', 'POSTED', NULL, 1, pg_temp.loc('L2'), pg_temp.t('2026-11-10 15:41:00.150'), '309c8e2a-76d5-4a95-b26c-e6d7ce111e86', pg_temp.t('2026-11-10 15:41:00.176'), pg_temp.t('2026-11-10 15:41:00.176')),
('65454888-1027-4a3a-ab39-05eb4e44105b', 'PAYMENT_RECORDED', 'Payment', 'c2baf562-78d4-489f-8a08-e2cab577fcd6', 'POSTED', NULL, 1, pg_temp.loc('BC'), pg_temp.t('2026-11-10 17:53:00.021'), '238c43bc-b801-499f-878c-b17711f54fcd', pg_temp.t('2026-11-10 17:53:00.042'), pg_temp.t('2026-11-10 17:53:00.042')),
('dc0acc9a-013c-49da-ad4b-8eb238526a35', 'INVOICE_ISSUED', 'Invoice', '6288b4e7-184d-4b53-8c73-dc2b00aca169', 'POSTED', NULL, 1, pg_temp.loc('L2'), pg_temp.t('2026-11-10 18:26:00.027'), '6ccefe83-e898-4a4d-b3bf-147bec3d3702', pg_temp.t('2026-11-10 18:26:00.070'), pg_temp.t('2026-11-10 18:26:00.070')),
('ae2f4ac6-674e-4063-8347-a08ab6825a22', 'PAYMENT_RECORDED', 'Payment', 'd9d919d5-b3ed-4e67-8027-58a66287de76', 'POSTED', NULL, 1, pg_temp.loc('L2'), pg_temp.t('2026-11-10 18:26:00.027'), 'b679b208-46b1-4cdd-badb-894b9dc6b093', pg_temp.t('2026-11-10 18:26:00.092'), pg_temp.t('2026-11-10 18:26:00.092')),
('326b19ca-ffcb-4d63-97d9-e3e3da5d90d9', 'STOCK_SHIPPED', 'MaterialMovement', 'a542ad7d-1831-4da1-a957-f1bfd32b71a9', 'POSTED', NULL, 1, pg_temp.loc('L2'), pg_temp.t('2026-11-10 18:26:00.102'), '586c7487-e31c-4c05-85d1-c5b2f6492233', pg_temp.t('2026-11-10 18:26:00.128'), pg_temp.t('2026-11-10 18:26:00.128')),
('4b161768-d043-4280-9d13-4de536fca35f', 'STOCK_SHIPPED', 'MaterialMovement', 'ba2edcf9-1b88-4f81-8335-0bdbe9b79b06', 'POSTED', NULL, 1, pg_temp.loc('L2'), pg_temp.t('2026-11-10 18:26:00.135'), 'a6db0c91-d140-47ce-ac75-992111787ee0', pg_temp.t('2026-11-10 18:26:00.161'), pg_temp.t('2026-11-10 18:26:00.161')),
('03ee1c6e-6fe5-42e3-a866-2a999eb5e9fe', 'STOCK_SHIPPED', 'MaterialMovement', '626ca9a4-5ec4-4fc8-894b-48cfeba3f4f1', 'POSTED', NULL, 1, pg_temp.loc('L2'), pg_temp.t('2026-11-10 18:26:00.167'), '1af54daf-5c2c-4b1f-9427-51db3395c8c5', pg_temp.t('2026-11-10 18:26:00.191'), pg_temp.t('2026-11-10 18:26:00.191')),
('bb7529ad-b285-4fc7-9ad6-fb03155605f8', 'PAYMENT_RECORDED', 'Payment', '3a6b7f26-0287-4804-ae6e-ea55949dd508', 'POSTED', NULL, 1, pg_temp.loc('PV'), pg_temp.t('2026-11-10 19:14:00.023'), 'ac9cedf4-77f1-44b2-ba50-da5981dae600', pg_temp.t('2026-11-10 19:14:00.045'), pg_temp.t('2026-11-10 19:14:00.045')),
('ad701b01-cb68-4301-862d-81042f8ca89a', 'INVOICE_ISSUED', 'Invoice', 'c1ccbbaa-6ad0-43ed-8edd-cfafb273ad38', 'POSTED', NULL, 1, pg_temp.loc('L2'), pg_temp.t('2026-11-10 20:03:00.032'), '1073bfc3-aed1-4c7e-b616-150e6e52f101', pg_temp.t('2026-11-10 20:03:00.072'), pg_temp.t('2026-11-10 20:03:00.072')),
('67924c99-6cf6-4442-9045-cf184cdd9012', 'PAYMENT_RECORDED', 'Payment', 'b7fa3537-5a91-4829-9611-35afbcb67780', 'POSTED', NULL, 1, pg_temp.loc('L2'), pg_temp.t('2026-11-10 20:03:00.032'), 'dad06296-4db0-440d-8259-84df74c81389', pg_temp.t('2026-11-10 20:03:00.092'), pg_temp.t('2026-11-10 20:03:00.092')),
('5d81e5b8-aba1-472f-bb1d-f57075648683', 'STOCK_SHIPPED', 'MaterialMovement', '6f4df3e0-a631-488e-a50f-6f5ed5d79797', 'POSTED', NULL, 1, pg_temp.loc('L2'), pg_temp.t('2026-11-10 20:03:00.100'), '2fd12fbd-cbf3-44e5-bdac-509afd904163', pg_temp.t('2026-11-10 20:03:00.127'), pg_temp.t('2026-11-10 20:03:00.127')),
('613b84a5-28ef-441a-82ee-6570f1368009', 'STOCK_RECEIVED', 'MaterialMovement', 'ca6729ea-348b-45b2-a677-ab569a5a3b1a', 'POSTED', NULL, 1, pg_temp.loc('JX'), pg_temp.t('2026-11-11 12:12:35.214'), '2960e6f5-23ce-46fa-91ba-e16f73b6715b', pg_temp.t('2026-11-11 12:12:35.269'), pg_temp.t('2026-11-11 12:12:35.269')),
('e2138179-9e0e-442d-8f28-b3f8fb3058d5', 'STOCK_RECEIVED', 'MaterialMovement', '777173a3-997a-4252-bda4-7bf1256f9f8f', 'POSTED', NULL, 1, pg_temp.loc('JX'), pg_temp.t('2026-11-11 12:12:35.307'), '73d08c19-7731-4258-a4ff-8f64235147e4', pg_temp.t('2026-11-11 12:12:35.331'), pg_temp.t('2026-11-11 12:12:35.331')),
('1fc55f41-aad8-47b0-88cc-f20049962e82', 'STOCK_RECEIVED', 'MaterialMovement', 'b4197b92-039c-4f78-aad6-b9c36d117403', 'POSTED', NULL, 1, pg_temp.loc('JX'), pg_temp.t('2026-11-11 12:21:35.200'), '6ceb0a8b-571e-4049-8323-abdec806a97f', pg_temp.t('2026-11-11 12:21:35.222'), pg_temp.t('2026-11-11 12:21:35.222')),
('2c55ed25-d6bc-43ea-abc2-65928246c7b9', 'STOCK_RECEIVED', 'MaterialMovement', 'f97ea4e8-b0a4-4ee7-bc67-95d64efed9b0', 'POSTED', NULL, 1, pg_temp.loc('JX'), pg_temp.t('2026-11-11 12:21:35.251'), 'c0d7d301-3a8e-48be-9b0f-cbad20b308c9', pg_temp.t('2026-11-11 12:21:35.273'), pg_temp.t('2026-11-11 12:21:35.273')),
('88a2fed6-0965-40ce-a927-16d1dc8444dd', 'STOCK_RECEIVED', 'MaterialMovement', '9c07d3a4-4b2d-4095-ba20-393d970a8a61', 'POSTED', NULL, 1, pg_temp.loc('JX'), pg_temp.t('2026-11-11 12:30:35.199'), '6e1db492-bb33-4fd1-9fd7-c98ab15a0614', pg_temp.t('2026-11-11 12:30:35.222'), pg_temp.t('2026-11-11 12:30:35.222')),
('8c1dc5fd-99e5-4611-8fd6-35eb5aa3d1c1', 'STOCK_RECEIVED', 'MaterialMovement', 'b90a5266-8923-4921-8077-ed49fb71a881', 'POSTED', NULL, 1, pg_temp.loc('JX'), pg_temp.t('2026-11-11 12:30:35.250'), '7c9575c5-5c90-4337-b827-45470eed4189', pg_temp.t('2026-11-11 12:30:35.272'), pg_temp.t('2026-11-11 12:30:35.272')),
('e1e89cf1-64b3-4f86-9f96-4dc90356913b', 'STOCK_RECEIVED', 'MaterialMovement', '76cbf7bd-ef6e-42c1-801d-afe458172045', 'POSTED', NULL, 1, pg_temp.loc('JX'), pg_temp.t('2026-11-11 12:30:35.299'), '122f2eda-ed45-4809-a550-659d5e30d672', pg_temp.t('2026-11-11 12:30:35.319'), pg_temp.t('2026-11-11 12:30:35.319')),
('5fcf0a94-645b-4e26-a0bd-6741077fce12', 'STOCK_SHIPPED', 'MaterialMovement', '67a27efd-6429-4f4f-b384-59d230ee7563', 'POSTED', NULL, 1, pg_temp.loc('BC'), pg_temp.t('2026-11-12 11:47:24.032'), '157c11b7-ecab-4779-bc25-5804a39d0dab', pg_temp.t('2026-11-12 11:47:24.053'), pg_temp.t('2026-11-12 11:47:24.053')),
('46695b7b-a491-46f4-a491-a75b5fc2110a', 'INVOICE_ISSUED', 'Invoice', '1e3848ad-f457-4946-83d9-1ec77f9bf2b1', 'POSTED', NULL, 1, pg_temp.loc('BC'), pg_temp.t('2026-11-12 11:47:24.085'), '671d71f6-435a-4634-9bc9-d24e5a472ef4', pg_temp.t('2026-11-12 11:47:24.112'), pg_temp.t('2026-11-12 11:47:24.112')),
('e7329646-0614-4ae9-966c-123db68b3daf', 'STOCK_SHIPPED', 'MaterialMovement', '79e0d977-a193-4dc0-aaf9-fe598a91a713', 'POSTED', NULL, 1, pg_temp.loc('JX'), pg_temp.t('2026-11-12 18:42:02.497'), '546b2f61-3780-467f-a263-70e3a848014e', pg_temp.t('2026-11-12 18:42:02.513'), pg_temp.t('2026-11-12 18:42:02.513')),
('0b41e0ca-6b80-4589-b0e2-f7e348e9f300', 'STOCK_SHIPPED', 'MaterialMovement', '50857513-3f09-49da-95c2-4007fb462c91', 'POSTED', NULL, 1, pg_temp.loc('JX'), pg_temp.t('2026-11-12 18:42:02.528'), '08428749-3440-4ab3-bd5c-5e2899064546', pg_temp.t('2026-11-12 18:42:02.551'), pg_temp.t('2026-11-12 18:42:02.551')),
('605a567a-0b34-4fbe-8e16-8bcb0395a4b1', 'INVOICE_ISSUED', 'Invoice', '0d9fe28e-2c8c-45e4-b69d-1f7dcd8db811', 'POSTED', NULL, 1, pg_temp.loc('JX'), pg_temp.t('2026-11-12 18:42:02.580'), '9818cc85-7166-43e2-bd5c-69ee31093275', pg_temp.t('2026-11-12 18:42:02.606'), pg_temp.t('2026-11-12 18:42:02.606')),
('073c486e-4406-4a05-9267-864a6dcaed0e', 'PAYMENT_RECORDED', 'Payment', '48aba002-495d-4c46-8d3f-bb7134150dd7', 'POSTED', NULL, 1, pg_temp.loc('CT'), pg_temp.t('2026-11-13 17:10:00.026'), '6934ad93-14b4-40d9-8cb6-9935e406f82a', pg_temp.t('2026-11-13 17:10:00.059'), pg_temp.t('2026-11-13 17:10:00.059')),
('7cd5e416-1fc8-46fc-bdb8-ecaa8a461187', 'TRANSFER_SHIPPED', 'StockTransferLine', '2daf304e-c19b-495e-bfda-c52f6ddf9eed', 'POSTED', NULL, 1, pg_temp.loc('L2'), pg_temp.t('2026-11-13 18:05:00.028'), '6fc43884-86a0-4323-918c-1cf3fc77425b', pg_temp.t('2026-11-13 18:05:00.072'), pg_temp.t('2026-11-13 18:05:00.072')),
('b45d7eb8-f936-41d8-82b8-f1a0dec97bfe', 'TRANSFER_SHIPPED', 'StockTransferLine', 'b80cba77-9bed-4ebd-9407-ad792e4c7ad0', 'POSTED', NULL, 1, pg_temp.loc('L2'), pg_temp.t('2026-11-13 18:05:00.028'), 'c842706d-df00-447e-8799-a832655d800d', pg_temp.t('2026-11-13 18:05:00.094'), pg_temp.t('2026-11-13 18:05:00.094')),
('ba98082b-aea6-4ad2-9642-55006e4fa129', 'TRANSFER_SHIPPED', 'StockTransferLine', '7ccca16a-48b0-46e0-8d24-d98632478073', 'POSTED', NULL, 1, pg_temp.loc('L2'), pg_temp.t('2026-11-13 18:05:00.028'), 'f4e2c404-4455-4588-a7ab-13adf10c3e5a', pg_temp.t('2026-11-13 18:05:00.120'), pg_temp.t('2026-11-13 18:05:00.120')),
('20a3af17-97a5-4833-a669-2f70cdba7865', 'TRANSFER_RECEIVED', 'MaterialMovement', 'a8ab077a-5d3f-4c51-be21-1c8817214464', 'POSTED', NULL, 1, pg_temp.loc('L2'), pg_temp.t('2026-11-16 12:41:15.696'), 'd8665e06-79c3-46ab-bdb2-974dae7712d3', pg_temp.t('2026-11-16 12:41:15.724'), pg_temp.t('2026-11-16 12:41:15.724')),
('111f0482-37a1-4590-bb7c-e6c56e4a8a28', 'TRANSFER_RECEIVED', 'MaterialMovement', '6ec4e8c8-5fd9-4bc6-b48a-bfe3ce33116b', 'POSTED', NULL, 1, pg_temp.loc('L2'), pg_temp.t('2026-11-16 12:41:15.732'), '66b9c306-bba3-476d-898e-42b169e427e3', pg_temp.t('2026-11-16 12:41:15.753'), pg_temp.t('2026-11-16 12:41:15.753')),
('6f03b975-d3ea-463c-9dd2-c8341936544b', 'TRANSFER_RECEIVED', 'MaterialMovement', '19f156be-63f8-4d93-b878-90363232adc7', 'POSTED', NULL, 1, pg_temp.loc('L2'), pg_temp.t('2026-11-16 12:41:15.761'), '1e956b97-ffbd-435d-9172-4f6ce3cd6757', pg_temp.t('2026-11-16 12:41:15.786'), pg_temp.t('2026-11-16 12:41:15.786')),
('92c0fcea-b31e-44eb-9177-4850abe51496', 'PAYMENT_RECORDED', 'Payment', 'ba43b598-6bd9-4502-b258-69e36a19be07', 'POSTED', NULL, 1, pg_temp.loc('BC'), pg_temp.t('2026-11-16 15:09:00.028'), '45b3363c-0065-42ae-b7c8-5842898d6835', pg_temp.t('2026-11-16 15:09:00.052'), pg_temp.t('2026-11-16 15:09:00.052')),
('98afd966-1725-4983-aed8-3c3c596ce271', 'WORK_ORDER_COMPLETED', 'WorkOrder', '18dec9a3-eb62-4514-a9d0-c40995627dde', 'POSTED', NULL, 1, pg_temp.loc('JX'), pg_temp.t('2026-11-16 19:48:19.143'), 'abd94696-5215-4b94-b6b8-907a4dc27451', pg_temp.t('2026-11-16 19:48:19.190'), pg_temp.t('2026-11-16 19:48:19.190')),
('f379ebce-19ff-47b0-a925-7fbd914eb926', 'STOCK_SHIPPED', 'MaterialMovement', '8d8cc0e1-d94b-4465-89e8-5432501b3c5d', 'POSTED', NULL, 1, pg_temp.loc('CT'), pg_temp.t('2026-11-18 16:29:39.348'), '593241b2-da8f-4e1a-9c1e-51f9ff744d16', pg_temp.t('2026-11-18 16:29:39.382'), pg_temp.t('2026-11-18 16:29:39.382')),
('3806be72-d526-4626-9c2c-d5c492bd354d', 'STOCK_SHIPPED', 'MaterialMovement', '9e950409-314e-43be-9c3f-efd025d16a5b', 'POSTED', NULL, 1, pg_temp.loc('CT'), pg_temp.t('2026-11-18 16:29:39.405'), '8d10af19-a79d-4f60-8da1-892542dec037', pg_temp.t('2026-11-18 16:29:39.430'), pg_temp.t('2026-11-18 16:29:39.430')),
('797a989c-6709-4a57-9d28-447b5a6b9a88', 'INVOICE_ISSUED', 'Invoice', '12dfbd65-9b1f-4ee2-8682-dd0bb853e7a7', 'POSTED', NULL, 1, pg_temp.loc('CT'), pg_temp.t('2026-11-18 16:29:39.464'), '6f932ce9-1113-40d3-a70d-023b0e84727a', pg_temp.t('2026-11-18 16:29:39.503'), pg_temp.t('2026-11-18 16:29:39.503')),
('412378d8-385a-48e3-87e9-e630e0c8fb4a', 'STOCK_SHIPPED', 'MaterialMovement', '810510d7-7cf9-43c5-a8b2-85cdfc5c4e2a', 'POSTED', NULL, 1, pg_temp.loc('JX'), pg_temp.t('2026-11-18 17:21:03.644'), 'c690a5df-6838-4847-ab2f-f4baec0663c6', pg_temp.t('2026-11-18 17:21:03.671'), pg_temp.t('2026-11-18 17:21:03.671')),
('14d8089d-cc18-4b6f-ac06-94fcf3dd4225', 'STOCK_SHIPPED', 'MaterialMovement', '76906b6a-5f1f-46e5-9244-043672096fdf', 'POSTED', NULL, 1, pg_temp.loc('JX'), pg_temp.t('2026-11-18 17:21:03.685'), '62eae854-9f1f-4de7-8c12-c2f05ceeeaaf', pg_temp.t('2026-11-18 17:21:03.709'), pg_temp.t('2026-11-18 17:21:03.709')),
('058d5a3c-97e3-473d-b3b4-900e092fb997', 'INVOICE_ISSUED', 'Invoice', '3b002593-bc2d-4743-8164-2a7fe383a69f', 'POSTED', NULL, 1, pg_temp.loc('JX'), pg_temp.t('2026-11-18 17:21:03.743'), 'bd8be29e-a8a2-459d-b6fd-d98081de1efb', pg_temp.t('2026-11-18 17:21:03.773'), pg_temp.t('2026-11-18 17:21:03.773')),
('e63f5510-9c5e-4ec6-b5f5-6cb823e71f6e', 'STOCK_SHIPPED', 'MaterialMovement', '8880e2ea-5392-4d85-858a-0592e9f77d64', 'POSTED', NULL, 1, pg_temp.loc('L2'), pg_temp.t('2026-11-18 18:46:38.968'), '843edd0f-6fcb-47cb-ba3f-3e5849fa34d5', pg_temp.t('2026-11-18 18:46:38.995'), pg_temp.t('2026-11-18 18:46:38.995')),
('36ffc493-fe4d-44db-8889-b56baa9fe17f', 'INVOICE_ISSUED', 'Invoice', '98f173ad-bf12-4781-8fd9-598f7449a7ac', 'POSTED', NULL, 1, pg_temp.loc('L2'), pg_temp.t('2026-11-18 18:46:39.033'), 'c8dac396-8cc4-4d20-bec1-d030a685bbab', pg_temp.t('2026-11-18 18:46:39.062'), pg_temp.t('2026-11-18 18:46:39.062')),
('9820bc6a-f8b7-40c0-8bf6-92a82289aa52', 'INVOICE_ISSUED', 'Invoice', '90f6cd1f-23ad-4b72-a3ba-c7327d96ef7a', 'POSTED', NULL, 1, pg_temp.loc('JX'), pg_temp.t('2026-11-19 12:52:00.030'), '78f170e5-80f0-47ff-b4ce-8de8a80bfb9a', pg_temp.t('2026-11-19 12:52:00.078'), pg_temp.t('2026-11-19 12:52:00.078')),
('26c4c877-edae-4aa4-b449-e01e0f207445', 'PAYMENT_RECORDED', 'Payment', '771029ec-1041-44e6-a478-5b555525d083', 'POSTED', NULL, 1, pg_temp.loc('JX'), pg_temp.t('2026-11-19 12:52:00.030'), '9a7e631c-0494-4f7f-8b1b-7cc50043d1fb', pg_temp.t('2026-11-19 12:52:00.100'), pg_temp.t('2026-11-19 12:52:00.100')),
('cb3a27ef-b629-43a7-bc94-3e9772de4870', 'STOCK_SHIPPED', 'MaterialMovement', 'b55a5acd-2673-4718-8459-9781265e5182', 'POSTED', NULL, 1, pg_temp.loc('JX'), pg_temp.t('2026-11-19 12:52:00.107'), '1417b53a-892c-493d-b607-54b161beeaf6', pg_temp.t('2026-11-19 12:52:00.148'), pg_temp.t('2026-11-19 12:52:00.148')),
('5cd639bc-b11b-4dd0-9009-c8362477b2a5', 'STOCK_SHIPPED', 'MaterialMovement', '9e2e9b15-4b33-414e-a6b9-0753c16a4110', 'POSTED', NULL, 1, pg_temp.loc('JX'), pg_temp.t('2026-11-19 12:52:00.153'), 'ae2d3080-a321-4ed4-b557-0bad3f25370a', pg_temp.t('2026-11-19 12:52:00.174'), pg_temp.t('2026-11-19 12:52:00.174')),
('4f561bab-8ba4-403d-9986-d60c5d5e8c61', 'STOCK_SHIPPED', 'MaterialMovement', '2e5edc5d-81d3-4233-9fb7-4b387eb8fe1b', 'POSTED', NULL, 1, pg_temp.loc('JX'), pg_temp.t('2026-11-19 12:52:00.181'), '65b83854-1499-4108-a668-098e9b0538c8', pg_temp.t('2026-11-19 12:52:00.199'), pg_temp.t('2026-11-19 12:52:00.199')),
('e666e572-f546-48cc-8d1a-ea90f5414920', 'STOCK_SHIPPED', 'MaterialMovement', '3e7b69cd-32c0-48b8-acdb-83e30824d88f', 'POSTED', NULL, 1, pg_temp.loc('PV'), pg_temp.t('2026-11-19 14:10:15.431'), '288afa34-bfb6-447c-b9dd-fc341682daf2', pg_temp.t('2026-11-19 14:10:15.454'), pg_temp.t('2026-11-19 14:10:15.454')),
('0c3a094e-3cdc-40d5-9620-8707fee10672', 'INVOICE_ISSUED', 'Invoice', '5082438f-a3b9-4ae9-a5cb-dbb45c5c1e08', 'POSTED', NULL, 1, pg_temp.loc('PV'), pg_temp.t('2026-11-19 14:10:15.478'), '451ee7f1-f3f5-4b62-bfe8-148e0db1b917', pg_temp.t('2026-11-19 14:10:15.503'), pg_temp.t('2026-11-19 14:10:15.503')),
('eb6dbaac-1eb8-4ddc-bd2b-38cd61cbc7cb', 'INVOICE_ISSUED', 'Invoice', '232920dd-89c7-419b-a50c-fef461a310f6', 'POSTED', NULL, 1, pg_temp.loc('JX'), pg_temp.t('2026-11-19 16:17:00.034'), '3a01313e-04b1-4e3b-a752-0596812b63e9', pg_temp.t('2026-11-19 16:17:00.087'), pg_temp.t('2026-11-19 16:17:00.087')),
('883fd60c-ee45-4d25-bcf7-872b794aaabb', 'PAYMENT_RECORDED', 'Payment', '7b92f362-d9d8-4529-93dd-69ec5017bc15', 'POSTED', NULL, 1, pg_temp.loc('JX'), pg_temp.t('2026-11-19 16:17:00.034'), '7135640d-ab96-406a-bfe5-57371c2db435', pg_temp.t('2026-11-19 16:17:00.105'), pg_temp.t('2026-11-19 16:17:00.105')),
('b5c37bf6-b7f7-4b3e-bfda-04309bf26be0', 'STOCK_SHIPPED', 'MaterialMovement', '17d8048f-6f50-4e79-b4e9-17396133a1fa', 'POSTED', NULL, 1, pg_temp.loc('JX'), pg_temp.t('2026-11-19 16:17:00.114'), '3f545786-ee9c-490d-bad3-c29f85ca83a4', pg_temp.t('2026-11-19 16:17:00.140'), pg_temp.t('2026-11-19 16:17:00.140')),
('66b1f4f1-a280-4329-b1a0-5821c4aef7b4', 'STOCK_SHIPPED', 'MaterialMovement', '42c671e2-015a-4c83-8976-afabb436f39a', 'POSTED', NULL, 1, pg_temp.loc('JX'), pg_temp.t('2026-11-19 16:17:00.147'), 'ff76cb31-82d1-4693-b1a8-de8ff4c98c61', pg_temp.t('2026-11-19 16:17:00.175'), pg_temp.t('2026-11-19 16:17:00.175')),
('3ee5d80f-4193-4ab4-94d1-843f4992b756', 'STOCK_SHIPPED', 'MaterialMovement', '5c4224ad-6590-46f3-92ee-dddd8e6eeb39', 'POSTED', NULL, 1, pg_temp.loc('JX'), pg_temp.t('2026-11-19 16:17:00.183'), '5949f6e5-249b-49f3-8f3c-ccd96e422508', pg_temp.t('2026-11-19 16:17:00.209'), pg_temp.t('2026-11-19 16:17:00.209')),
('c036f145-82ea-42f2-a375-ae569558a0eb', 'STOCK_SHIPPED', 'MaterialMovement', '6bafff6b-2b5f-4d33-be82-26b168ef5e14', 'POSTED', NULL, 1, pg_temp.loc('JX'), pg_temp.t('2026-11-19 16:17:00.217'), '0dd022d9-41b4-4fd0-be77-4bdee12aa2f0', pg_temp.t('2026-11-19 16:17:00.240'), pg_temp.t('2026-11-19 16:17:00.240')),
('8811acb6-ba39-44f8-9654-d4343591e8bb', 'PAYMENT_RECORDED', 'Payment', '066d9675-ec21-486f-b010-8bc0ef6dfcfe', 'POSTED', NULL, 1, pg_temp.loc('CT'), pg_temp.t('2026-11-19 18:08:00.021'), '0fc15707-d68c-49c9-b46f-eb7446897057', pg_temp.t('2026-11-19 18:08:00.042'), pg_temp.t('2026-11-19 18:08:00.042')),
('45ab0ee4-44d7-4bfe-961e-84d4e950f649', 'INVOICE_ISSUED', 'Invoice', '00f77f96-b07b-4b6f-bf30-7d2d66da41fb', 'POSTED', NULL, 1, pg_temp.loc('JX'), pg_temp.t('2026-11-19 19:44:00.028'), 'a6a2d7e6-31df-490c-b23e-b01084a4ee13', pg_temp.t('2026-11-19 19:44:00.061'), pg_temp.t('2026-11-19 19:44:00.061')),
('ce214d7f-133a-4237-b048-c828a5bb39cf', 'PAYMENT_RECORDED', 'Payment', '8040c8c6-b4f9-40a8-a5fe-91efd83b4662', 'POSTED', NULL, 1, pg_temp.loc('JX'), pg_temp.t('2026-11-19 19:44:00.028'), '181f0170-794d-4f1d-bec3-57702392490c', pg_temp.t('2026-11-19 19:44:00.082'), pg_temp.t('2026-11-19 19:44:00.082')),
('e2b8c715-f91c-4209-8eaf-5b1666c4e2d2', 'STOCK_SHIPPED', 'MaterialMovement', '68f1a749-db23-47ad-bf3a-9dfae1778868', 'POSTED', NULL, 1, pg_temp.loc('JX'), pg_temp.t('2026-11-19 19:44:00.091'), 'c2413f41-6dbc-4f07-8b69-a16445b01251', pg_temp.t('2026-11-19 19:44:00.114'), pg_temp.t('2026-11-19 19:44:00.114')),
('22a9bd30-8117-438b-afa3-519a72ec0ddf', 'STOCK_SHIPPED', 'MaterialMovement', '6739ab31-1044-4d2c-a2ff-6ed2f55edc97', 'POSTED', NULL, 1, pg_temp.loc('JX'), pg_temp.t('2026-11-19 19:44:00.121'), '3fbc7e93-26ee-479a-b6f2-640ee19a1e74', pg_temp.t('2026-11-19 19:44:00.144'), pg_temp.t('2026-11-19 19:44:00.144')),
('db2d3f5f-edf7-42e3-9588-3261ca93e891', 'STOCK_SHIPPED', 'MaterialMovement', 'b7d25e30-4a0c-4829-86f9-3ab4c45ebf84', 'POSTED', NULL, 1, pg_temp.loc('JX'), pg_temp.t('2026-11-19 19:44:00.150'), 'b3285e42-b8e2-47f6-b7dd-a22f9fc96020', pg_temp.t('2026-11-19 19:44:00.174'), pg_temp.t('2026-11-19 19:44:00.174')),
('42f5988b-814c-45c9-978b-85c87feba97d', 'STOCK_SHIPPED', 'MaterialMovement', 'e62d43a8-8722-42ff-9532-f1f00681f4ab', 'POSTED', NULL, 1, pg_temp.loc('CT'), pg_temp.t('2026-11-20 13:07:38.552'), '94221bb5-976e-4d9c-a9c7-07da14d6a696', pg_temp.t('2026-11-20 13:07:38.585'), pg_temp.t('2026-11-20 13:07:38.585')),
('303a15de-48f5-4485-8ee8-d6722013d256', 'STOCK_SHIPPED', 'MaterialMovement', '62d991db-5c37-4651-af90-b8bbdf144495', 'POSTED', NULL, 1, pg_temp.loc('CT'), pg_temp.t('2026-11-20 13:07:38.601'), 'fa758f9c-0195-46f7-baa6-2011903a8874', pg_temp.t('2026-11-20 13:07:38.624'), pg_temp.t('2026-11-20 13:07:38.624')),
('0a396967-2b59-4ada-a37e-9095e2358fbd', 'STOCK_SHIPPED', 'MaterialMovement', '6572f028-4642-43c3-a10d-b6f968138b4b', 'POSTED', NULL, 1, pg_temp.loc('CT'), pg_temp.t('2026-11-20 13:07:38.637'), '738a1ae2-0773-476b-9160-56c7218088f0', pg_temp.t('2026-11-20 13:07:38.660'), pg_temp.t('2026-11-20 13:07:38.660')),
('5e7dc224-3f05-469c-9e43-af39ed891eb9', 'INVOICE_ISSUED', 'Invoice', '24d159dd-e56c-4673-a10d-5d381e59714d', 'POSTED', NULL, 1, pg_temp.loc('CT'), pg_temp.t('2026-11-20 13:07:38.695'), '131b81ba-157d-4ded-b59e-fa8d97f9d37e', pg_temp.t('2026-11-20 13:07:38.726'), pg_temp.t('2026-11-20 13:07:38.726')),
('8a168318-a7b5-4646-aec5-3f69732a98e2', 'STOCK_SHIPPED', 'MaterialMovement', '5e9874b5-79e8-455f-98db-1e47138bcefc', 'POSTED', NULL, 1, pg_temp.loc('BC'), pg_temp.t('2026-11-20 13:50:14.697'), '703da0fa-bd30-4bbc-abc4-88fddcd88301', pg_temp.t('2026-11-20 13:50:14.726'), pg_temp.t('2026-11-20 13:50:14.726')),
('1e6fc4bd-e29e-48db-a6a7-0dc1c36df488', 'STOCK_SHIPPED', 'MaterialMovement', '38acea87-ccf0-4b67-812d-b13be49f5932', 'POSTED', NULL, 1, pg_temp.loc('BC'), pg_temp.t('2026-11-20 13:50:14.744'), '67b3639e-f8ea-4e6d-818e-37cdb0a3afe0', pg_temp.t('2026-11-20 13:50:14.771'), pg_temp.t('2026-11-20 13:50:14.771')),
('99843ae3-425e-4f0f-93eb-56c9d82ecb79', 'INVOICE_ISSUED', 'Invoice', '4ac0bc93-1dcd-4c24-a414-685a8658f5de', 'POSTED', NULL, 1, pg_temp.loc('BC'), pg_temp.t('2026-11-20 13:50:14.818'), '0637cb2f-70a3-4db8-aa94-699468c504f1', pg_temp.t('2026-11-20 13:50:14.854'), pg_temp.t('2026-11-20 13:50:14.854')),
('f7884c98-6ca0-4eb5-8d10-7222a906ed59', 'PAYMENT_RECORDED', 'Payment', 'f37f7870-81b9-4c88-b23c-29316eabd585', 'POSTED', NULL, 1, pg_temp.loc('CT'), pg_temp.t('2026-11-20 15:25:00.022'), '0b856482-4cde-4620-b5ec-355196733198', pg_temp.t('2026-11-20 15:25:00.048'), pg_temp.t('2026-11-20 15:25:00.048')),
('76d1fa0f-5b32-4e43-9092-572269f69b6a', 'PAYMENT_RECORDED', 'Payment', '195e5a7a-b68c-4376-abd7-b8b44bb7ce26', 'POSTED', NULL, 1, pg_temp.loc('BC'), pg_temp.t('2026-11-20 19:05:00.019'), 'e9051a24-3da5-4fc8-9005-73b42b4a71c4', pg_temp.t('2026-11-20 19:05:00.041'), pg_temp.t('2026-11-20 19:05:00.041')),
('15972828-ac78-4176-8f37-f5394b6d024d', 'STOCK_SHIPPED', 'MaterialMovement', 'b5cdf048-1dfa-41b1-88e1-388492086ccd', 'POSTED', NULL, 1, pg_temp.loc('L2'), pg_temp.t('2026-11-20 19:20:43.254'), 'ca0d2e58-db22-419e-8399-99afb200d34e', pg_temp.t('2026-11-20 19:20:43.279'), pg_temp.t('2026-11-20 19:20:43.279')),
('8591f014-22c5-4888-a6ee-40e2e196f3c8', 'INVOICE_ISSUED', 'Invoice', '5bfa1cde-37ed-4a34-b145-28b41a9330d6', 'POSTED', NULL, 1, pg_temp.loc('L2'), pg_temp.t('2026-11-20 19:20:43.311'), '1b4ae159-d0f0-472c-99ac-0114ead79d12', pg_temp.t('2026-11-20 19:20:43.336'), pg_temp.t('2026-11-20 19:20:43.336')),
('7226aba4-16cf-47b1-83fa-9af6c4cfd948', 'PAYMENT_RECORDED', 'Payment', '5c666693-f757-47d7-8606-87384edb8252', 'POSTED', NULL, 1, pg_temp.loc('PV'), pg_temp.t('2026-11-23 15:15:00.027'), '46e0704a-3bbe-4622-99f7-a4554b1f4ab5', pg_temp.t('2026-11-23 15:15:00.047'), pg_temp.t('2026-11-23 15:15:00.047')),
('4bd4308e-5b1a-4cc8-8bb7-90c69a3c4d1f', 'STOCK_SHIPPED', 'MaterialMovement', 'ec91c96b-f00a-4a97-98e4-03cdf0d84071', 'POSTED', NULL, 1, pg_temp.loc('PV'), pg_temp.t('2026-11-23 16:34:35.261'), '74189db5-cf9a-41a5-be6c-8a416d5a4a8c', pg_temp.t('2026-11-23 16:34:35.286'), pg_temp.t('2026-11-23 16:34:35.286')),
('75120700-8e33-4928-af86-c6846f042e8e', 'INVOICE_ISSUED', 'Invoice', '7e00ac16-b0dd-4754-aba0-10368ed815b2', 'POSTED', NULL, 1, pg_temp.loc('PV'), pg_temp.t('2026-11-23 16:34:35.320'), '551b4650-7bf8-40d2-824d-308c8b186fb1', pg_temp.t('2026-11-23 16:34:35.345'), pg_temp.t('2026-11-23 16:34:35.345')),
('3d846f96-03e6-433f-a219-3ef59ca15fac', 'STOCK_SHIPPED', 'MaterialMovement', 'd5a7bc2f-9224-4fbf-88cc-eedcbd1e7970', 'POSTED', NULL, 1, pg_temp.loc('L2'), pg_temp.t('2026-11-23 16:58:58.194'), '9b89cf65-15f5-4956-8ae3-12f144ea38fb', pg_temp.t('2026-11-23 16:58:58.219'), pg_temp.t('2026-11-23 16:58:58.219')),
('384ded71-45ac-4dff-8c15-7e02660b21f8', 'INVOICE_ISSUED', 'Invoice', '4a752b43-d000-4a41-bba3-737316e18b3b', 'POSTED', NULL, 1, pg_temp.loc('L2'), pg_temp.t('2026-11-23 16:58:58.248'), 'bc4588e0-02dc-4815-b269-7ca98f9a1f5e', pg_temp.t('2026-11-23 16:58:58.278'), pg_temp.t('2026-11-23 16:58:58.278')),
('c624641d-9ffe-46f4-bfaa-dbbf4b77b903', 'WORK_ORDER_COMPLETED', 'WorkOrder', 'eecc1410-e963-458b-817f-b515657e85a5', 'POSTED', NULL, 1, pg_temp.loc('PV'), pg_temp.t('2026-11-23 17:12:11.559'), 'ea667f6a-e684-4bc4-a79c-c439ec7fcd35', pg_temp.t('2026-11-23 17:12:11.598'), pg_temp.t('2026-11-23 17:12:11.598')),
('9d977e82-4908-4f52-93c9-e3a1fce11089', 'PAYMENT_RECORDED', 'Payment', '7ab3963c-b423-45c6-86e4-1cf7f2e5b06e', 'POSTED', NULL, 1, pg_temp.loc('JX'), pg_temp.t('2026-11-23 20:56:00.018'), '62fc3f4b-1458-4e19-8e6a-73b16e6ac36e', pg_temp.t('2026-11-23 20:56:00.040'), pg_temp.t('2026-11-23 20:56:00.040')),
('bb6c9f1e-3407-4a76-a4c3-bbbcd5a49ea7', 'STOCK_SHIPPED', 'MaterialMovement', 'ca0e10a1-ff61-4e9e-963a-4fbf8bd71f39', 'POSTED', NULL, 1, pg_temp.loc('JX'), pg_temp.t('2026-11-24 15:23:07.790'), '447747e2-e7fb-4a03-b9a3-4abe14ddac47', pg_temp.t('2026-11-24 15:23:07.815'), pg_temp.t('2026-11-24 15:23:07.815')),
('754f49c0-2046-4d17-8e1f-af35f334418f', 'STOCK_SHIPPED', 'MaterialMovement', '45e81053-6907-4f52-8655-89f27b357c9e', 'POSTED', NULL, 1, pg_temp.loc('JX'), pg_temp.t('2026-11-24 15:23:07.832'), 'a70fc8b7-d40b-4c62-9e5d-95c8436de6dd', pg_temp.t('2026-11-24 15:23:07.857'), pg_temp.t('2026-11-24 15:23:07.857')),
('13b67084-7cf6-4838-a7d7-a534b25df10c', 'INVOICE_ISSUED', 'Invoice', '5114587b-06ec-4fa8-a718-2887eab2f3d0', 'POSTED', NULL, 1, pg_temp.loc('JX'), pg_temp.t('2026-11-24 15:23:07.891'), 'a058b14f-78e4-4cc3-81d1-fcaf98af4c17', pg_temp.t('2026-11-24 15:23:07.914'), pg_temp.t('2026-11-24 15:23:07.914')),
('a7321d83-47f7-426b-95d2-2d21321c74fc', 'PAYMENT_RECORDED', 'Payment', '4d8a486d-11c5-489f-9ead-f1e6f311b9e5', 'POSTED', NULL, 1, pg_temp.loc('BC'), pg_temp.t('2026-11-25 18:07:00.021'), 'd23898cf-d458-4a37-a471-6d00dc50bdd1', pg_temp.t('2026-11-25 18:07:00.042'), pg_temp.t('2026-11-25 18:07:00.042')),
('af62bb6c-20e2-4af2-bda9-7dab333104d1', 'INVOICE_ISSUED', 'Invoice', '2b9027a7-f84c-4755-bbcb-efce7ab04bc8', 'POSTED', NULL, 1, pg_temp.loc('CT'), pg_temp.t('2026-11-26 14:05:00.023'), '90de2991-b691-4790-a469-38837d0af43e', pg_temp.t('2026-11-26 14:05:00.057'), pg_temp.t('2026-11-26 14:05:00.057')),
('569f43d2-38d3-4e9a-bc54-b42768d350e2', 'PAYMENT_RECORDED', 'Payment', 'fd4c8b35-65b9-4e1f-8455-2b505ea2c557', 'POSTED', NULL, 1, pg_temp.loc('CT'), pg_temp.t('2026-11-26 14:05:00.023'), '6321a6a6-8414-425c-a5b3-6ceb6ffc916e', pg_temp.t('2026-11-26 14:05:00.077'), pg_temp.t('2026-11-26 14:05:00.077')),
('49cf7850-587e-4e87-acc3-a90059dd27ce', 'STOCK_SHIPPED', 'MaterialMovement', '44da3337-3e7d-446c-943a-5ed3007a1043', 'POSTED', NULL, 1, pg_temp.loc('CT'), pg_temp.t('2026-11-26 14:05:00.085'), '26579191-5d8d-47c6-86f6-a92a96212a67', pg_temp.t('2026-11-26 14:05:00.113'), pg_temp.t('2026-11-26 14:05:00.113')),
('8d43be69-090e-42a6-81ee-2c773c6d1e35', 'STOCK_SHIPPED', 'MaterialMovement', '01a80cb0-e97c-43e2-be2f-e6bd5fd24836', 'POSTED', NULL, 1, pg_temp.loc('CT'), pg_temp.t('2026-11-26 14:05:00.131'), '714893d3-98b0-4896-8cf4-d7cf83abf048', pg_temp.t('2026-11-26 14:05:00.152'), pg_temp.t('2026-11-26 14:05:00.152')),
('88253154-c203-40b2-bfde-54ed860a508c', 'STOCK_SHIPPED', 'MaterialMovement', '1b2bbea6-0595-4a0d-818b-c0760cff7ec5', 'POSTED', NULL, 1, pg_temp.loc('CT'), pg_temp.t('2026-11-26 14:05:00.158'), '1e297ab8-e70a-4c2e-8ba6-ad68dc82403d', pg_temp.t('2026-11-26 14:05:00.177'), pg_temp.t('2026-11-26 14:05:00.177')),
('88b34542-c609-40d4-b3a9-0091f553b5a5', 'STOCK_RECEIVED', 'MaterialMovement', '8ecf9c1d-df9e-4901-816f-827ff317a9ac', 'POSTED', NULL, 1, pg_temp.loc('CT'), pg_temp.t('2026-11-26 17:13:46.382'), '3836b1fe-d008-40e9-83a5-98e15fc5a57a', pg_temp.t('2026-11-26 17:13:46.409'), pg_temp.t('2026-11-26 17:13:46.409')),
('f2221a93-3eb7-4f84-a554-eae3be6aa06b', 'STOCK_RECEIVED', 'MaterialMovement', '2bc445ae-5d18-4260-b9d1-65965c3d082a', 'POSTED', NULL, 1, pg_temp.loc('CT'), pg_temp.t('2026-11-26 17:13:46.444'), 'b4a8b569-3589-4067-a600-cca47a5260c1', pg_temp.t('2026-11-26 17:13:46.473'), pg_temp.t('2026-11-26 17:13:46.473')),
('4f99ffef-9100-4060-a758-1ea0ab805e1d', 'STOCK_RECEIVED', 'MaterialMovement', 'e428bc90-08c8-444f-bbae-799d980542d9', 'POSTED', NULL, 1, pg_temp.loc('CT'), pg_temp.t('2026-11-26 17:22:46.374'), '84254165-23b7-45e1-b59e-c9170d708612', pg_temp.t('2026-11-26 17:22:46.395'), pg_temp.t('2026-11-26 17:22:46.395')),
('472de8c7-8ec3-41ee-a5bc-a8e9efa4b852', 'STOCK_RECEIVED', 'MaterialMovement', '4eca216a-d45c-449a-b127-62af49ec3890', 'POSTED', NULL, 1, pg_temp.loc('CT'), pg_temp.t('2026-11-26 17:22:46.424'), '65e6b181-0f11-4c62-8589-eba218efb2b3', pg_temp.t('2026-11-26 17:22:46.443'), pg_temp.t('2026-11-26 17:22:46.443')),
('415d0d87-8c33-4e39-8062-bf4b1a19ed93', 'INVOICE_ISSUED', 'Invoice', '7eb2c4cf-c7bc-4b6c-8778-a2b4c15cdef0', 'POSTED', NULL, 1, pg_temp.loc('CT'), pg_temp.t('2026-11-26 17:31:00.031'), '7eb20af8-8b7e-4eac-a560-0994d6107ea1', pg_temp.t('2026-11-26 17:31:00.070'), pg_temp.t('2026-11-26 17:31:00.070')),
('07cac4ae-d693-4c30-a431-a8bade2e23c7', 'PAYMENT_RECORDED', 'Payment', '83121b04-c70a-4ab3-b6ee-9523ac0cc5de', 'POSTED', NULL, 1, pg_temp.loc('CT'), pg_temp.t('2026-11-26 17:31:00.031'), '88815aa6-5165-4231-81b0-a5fb77194d1f', pg_temp.t('2026-11-26 17:31:00.088'), pg_temp.t('2026-11-26 17:31:00.088')),
('1c52560f-9358-449d-a172-d8a9c6bb66eb', 'STOCK_SHIPPED', 'MaterialMovement', '39539bc5-be25-47f9-a6e9-82a1b9101187', 'POSTED', NULL, 1, pg_temp.loc('CT'), pg_temp.t('2026-11-26 17:31:00.098'), '36df9de3-f22e-432a-acc8-3ccd51e0dc26', pg_temp.t('2026-11-26 17:31:00.123'), pg_temp.t('2026-11-26 17:31:00.123')),
('bbd283d3-0333-4f4a-a5e7-7e8e49ce50f1', 'STOCK_SHIPPED', 'MaterialMovement', '3dc10924-3716-4c27-8996-155ee7115612', 'POSTED', NULL, 1, pg_temp.loc('CT'), pg_temp.t('2026-11-26 17:31:00.130'), '7506e7c3-7efb-441a-a5e4-26c528cfd0d4', pg_temp.t('2026-11-26 17:31:00.154'), pg_temp.t('2026-11-26 17:31:00.154')),
('9e9849eb-a1da-4d24-8884-fe8c52d01495', 'STOCK_SHIPPED', 'MaterialMovement', '20f99e01-ee44-4874-948a-3fd817b7e383', 'POSTED', NULL, 1, pg_temp.loc('CT'), pg_temp.t('2026-11-26 17:31:00.160'), '3472a76c-e5b0-4a42-be97-f3820ae43160', pg_temp.t('2026-11-26 17:31:00.182'), pg_temp.t('2026-11-26 17:31:00.182')),
('487e1a88-6ce5-46c6-8d91-67f681a05df6', 'INVOICE_ISSUED', 'Invoice', '9214cd2d-07df-461e-8765-b007c84f21b7', 'POSTED', NULL, 1, pg_temp.loc('CT'), pg_temp.t('2026-11-26 20:48:00.032'), '79b16b75-7417-4c2f-94bb-03576ab63c13', pg_temp.t('2026-11-26 20:48:00.090'), pg_temp.t('2026-11-26 20:48:00.090')),
('e8524085-5708-465d-8f70-9e79bea18db3', 'PAYMENT_RECORDED', 'Payment', '468b6536-e79c-4b4f-8646-67c7e09bb7e1', 'POSTED', NULL, 1, pg_temp.loc('CT'), pg_temp.t('2026-11-26 20:48:00.032'), 'db0313c8-adb1-4fb9-bd1d-38b61b88f186', pg_temp.t('2026-11-26 20:48:00.125'), pg_temp.t('2026-11-26 20:48:00.125')),
('92d8fae8-c5e9-490a-9b24-7dd8c2942015', 'STOCK_SHIPPED', 'MaterialMovement', 'ff18bf6a-29d5-4c2c-8935-1c2789853b65', 'POSTED', NULL, 1, pg_temp.loc('CT'), pg_temp.t('2026-11-26 20:48:00.136'), '41ef48e7-05e2-4183-97db-12de141c3556', pg_temp.t('2026-11-26 20:48:00.168'), pg_temp.t('2026-11-26 20:48:00.168')),
('6d4fc71b-b6b8-4a73-9366-4c76f1baf2da', 'STOCK_SHIPPED', 'MaterialMovement', '6ec8c4e2-e13e-479e-aa6a-0e5923b54804', 'POSTED', NULL, 1, pg_temp.loc('CT'), pg_temp.t('2026-11-26 20:48:00.176'), '2d6960c9-c558-4a7e-b9d1-43f24b0ddc8d', pg_temp.t('2026-11-26 20:48:00.200'), pg_temp.t('2026-11-26 20:48:00.200')),
('4055d073-4e3e-47be-b6c0-8481ad1bc32e', 'STOCK_RECEIVED', 'MaterialMovement', 'a7b15156-012c-4efa-83b3-25d70d819ab2', 'POSTED', NULL, 1, pg_temp.loc('PV'), pg_temp.t('2026-11-27 12:34:11.096'), '67fe5b9f-3d92-40f0-bd83-d03a14012f7d', pg_temp.t('2026-11-27 12:34:11.122'), pg_temp.t('2026-11-27 12:34:11.122')),
('d9464080-6efa-48bd-a492-dd0d480060b5', 'PAYMENT_RECORDED', 'Payment', '8b2f7be9-119d-4ffa-bbee-37a5ccf225e8', 'POSTED', NULL, 1, pg_temp.loc('L2'), pg_temp.t('2026-11-27 16:06:00.025'), '73844f6c-d193-4802-95ac-ddf67109c15b', pg_temp.t('2026-11-27 16:06:00.059'), pg_temp.t('2026-11-27 16:06:00.059')),
('4730ce2f-fb9b-4167-aa4a-77e5f2772d3b', 'TRANSFER_SHIPPED', 'StockTransferLine', '20a2467d-5282-49ac-84fc-5edb1cdd0f5a', 'POSTED', NULL, 1, pg_temp.loc('BC'), pg_temp.t('2026-11-30 17:20:00.022'), '7adfc844-d655-427f-86dd-475ca08c3054', pg_temp.t('2026-11-30 17:20:00.070'), pg_temp.t('2026-11-30 17:20:00.070')),
('539db2a5-0918-4ec5-83e1-93ce17441c9b', 'TRANSFER_SHIPPED', 'StockTransferLine', '2cd3b2eb-e98c-46a2-afb2-723b937e6a4d', 'POSTED', NULL, 1, pg_temp.loc('BC'), pg_temp.t('2026-11-30 17:20:00.022'), 'c2cd2db6-9eb1-426b-8362-8dcb368d31ea', pg_temp.t('2026-11-30 17:20:00.097'), pg_temp.t('2026-11-30 17:20:00.097')),
('ff579a43-a8a7-4df2-ba7b-00febfa60e71', 'STOCK_SHIPPED', 'MaterialMovement', 'c15643f4-de0e-4403-9aca-e97032800062', 'POSTED', NULL, 1, pg_temp.loc('JX'), pg_temp.t('2026-11-30 18:37:18.909'), 'a84df6a9-a90a-46de-bdcc-c7687b36d599', pg_temp.t('2026-11-30 18:37:18.941'), pg_temp.t('2026-11-30 18:37:18.941')),
('14dad93b-a746-4ec3-a6b5-a8efc8d595e4', 'INVOICE_ISSUED', 'Invoice', 'ff6b2ef7-cd95-4f06-89fa-a660e3f7f549', 'POSTED', NULL, 1, pg_temp.loc('JX'), pg_temp.t('2026-11-30 18:37:18.988'), '256f9bd5-8bf6-417b-b6f0-18918ccaccb2', pg_temp.t('2026-11-30 18:37:19.018'), pg_temp.t('2026-11-30 18:37:19.018')),
('403a459d-42d2-45a6-8531-c140273ad994', 'STOCK_SHIPPED', 'MaterialMovement', '2a244caf-47df-4d3a-b78c-c1832cecce9a', 'POSTED', NULL, 1, pg_temp.loc('L2'), pg_temp.t('2026-11-30 18:37:27.499'), 'e2a26b6e-4b5b-42e3-b54d-dde3946a2dcb', pg_temp.t('2026-11-30 18:37:27.522'), pg_temp.t('2026-11-30 18:37:27.522')),
('6716a9d5-b4a3-4014-bfe5-b5fe401334bf', 'INVOICE_ISSUED', 'Invoice', 'e98abd35-2684-4408-9c9b-f1a1d6b7dae2', 'POSTED', NULL, 1, pg_temp.loc('L2'), pg_temp.t('2026-11-30 18:37:27.609'), '10d5a532-7298-4006-bf99-b623404060c9', pg_temp.t('2026-11-30 18:37:27.636'), pg_temp.t('2026-11-30 18:37:27.636')),
('15f0f4ad-e86e-4541-93c9-47ba5874bed7', 'STOCK_SHIPPED', 'MaterialMovement', '92256e25-58dc-4129-8b91-a92cb1878ac1', 'POSTED', NULL, 1, pg_temp.loc('PV'), pg_temp.t('2026-11-30 20:19:30.304'), 'ceb4fb9d-ec5d-4ea3-b5e5-d46143481d0e', pg_temp.t('2026-11-30 20:19:30.333'), pg_temp.t('2026-11-30 20:19:30.333')),
('f0694889-9404-43c4-a133-e3daf78f9fdc', 'INVOICE_ISSUED', 'Invoice', '8726cf1a-44ad-47a7-8f69-c2ab848613e1', 'POSTED', NULL, 1, pg_temp.loc('PV'), pg_temp.t('2026-11-30 20:19:30.379'), 'd8309eb3-e4c2-4d74-8bff-5cdb54e11e7b', pg_temp.t('2026-11-30 20:19:30.406'), pg_temp.t('2026-11-30 20:19:30.406')),
('19dfce84-869f-422d-84a7-7f6c2dd2e7bf', 'PAYMENT_RECORDED', 'Payment', '4f1790be-688b-4230-a7c8-eaa74998a541', 'POSTED', NULL, 1, pg_temp.loc('JX'), pg_temp.t('2026-11-30 20:47:00.022'), 'ed457c6c-7326-4117-8e69-ca583a25a0f1', pg_temp.t('2026-11-30 20:47:00.048'), pg_temp.t('2026-11-30 20:47:00.048')),
('427943b7-adaf-4973-9802-b502e6737620', 'PAYMENT_RECORDED', 'Payment', 'c2aca129-c43a-492b-8aa3-7919e29dbd86', 'POSTED', NULL, 1, pg_temp.loc('L2'), pg_temp.t('2026-11-30 20:57:00.021'), '7c05af98-6ffb-4819-9f9a-388c568c2efb', pg_temp.t('2026-11-30 20:57:00.042'), pg_temp.t('2026-11-30 20:57:00.042')),
('4baf66ec-e8b3-42e9-8757-77e60c2c2bb3', 'STOCK_SHIPPED', 'MaterialMovement', '3746f6ed-69cb-460d-9cdc-56ebbb9fcdc5', 'POSTED', NULL, 1, pg_temp.loc('BC'), pg_temp.t('2026-11-30 21:16:19.849'), '9c2af6be-efe1-4e20-a61f-90d976a3c25a', pg_temp.t('2026-11-30 21:16:19.877'), pg_temp.t('2026-11-30 21:16:19.877')),
('6aac7e8e-f0e6-4b06-be11-ff03a6e92f39', 'STOCK_SHIPPED', 'MaterialMovement', '059bcbc6-3221-42f9-a241-c005cd4aff5b', 'POSTED', NULL, 1, pg_temp.loc('BC'), pg_temp.t('2026-11-30 21:16:19.893'), '0af17296-4967-4efc-a72d-8f23cf72fd72', pg_temp.t('2026-11-30 21:16:19.917'), pg_temp.t('2026-11-30 21:16:19.917')),
('d5253e7a-062c-4486-9570-4319472da770', 'INVOICE_ISSUED', 'Invoice', '640f0604-0f89-407f-aa31-a6873bc0bacf', 'POSTED', NULL, 1, pg_temp.loc('BC'), pg_temp.t('2026-11-30 21:16:19.950'), 'bbf756c1-b2db-474f-978f-5bd9fab101cf', pg_temp.t('2026-11-30 21:16:19.983'), pg_temp.t('2026-11-30 21:16:19.983'));
END IF; END $cb_ledger$;
$cb_body$;
  
  INSERT INTO "AppSetting" (key, value, "updatedAt") VALUES ('datapack.core-business.part-47', jsonb_build_object('loadedAt', now(), 'shiftDays', (SELECT n FROM cb_cfg), 'ledger', pg_temp.ledger_on(), 'generatedFor', '2026-11-30', 'rows', 7283), now());
END $cb_pack$;

COMMIT;
