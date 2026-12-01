-- STEELWISE core business data pack, part 21 of 51. Run the parts in order.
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
  IF EXISTS (SELECT 1 FROM "AppSetting" WHERE key IN ('datapack.core-business.part-21', 'datapack.core-business')) THEN
    RAISE NOTICE 'The core business data pack is already loaded (%). Nothing was changed.', 'datapack.core-business.part-21';
    RETURN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM "AppSetting" WHERE key = 'datapack.core-business.part-20') THEN RAISE EXCEPTION 'Run the parts in order: % has not been run yet. Nothing was changed.', 'datapack.core-business.part-20'; END IF;
  EXECUTE $cb_body$
INSERT INTO "InvoiceLine" ("id", "invoiceId", "orderLineId", "lineNumber", "description", "quantity", "unit", "unitPrice", "priceUnit", "extendedPrice", "createdAt") VALUES
('66ff91e7-8f79-4a0b-9b6e-75d093e3397c', '2f6152ac-5581-4b91-a239-850f5f433a25', '9e3538d4-310a-4f86-b93c-4d6b46b8b8df', 1, 'Galvanized G90 Sheet 14 ga (0.0785") x 48" x 96", 21 pc 36" x 60"', 1009.83, 'LB', 0.7735, 'LB', 781.1, pg_temp.t('2026-09-07 16:17:00.659')),
('36e96a77-37ea-4fd2-bc82-d483cc06dfd4', '85e3fdeb-ba42-4724-aaaa-f41194576ea1', 'c68ef75f-9a26-4b10-a14b-993fc779b6d1', 1, '304 Stainless Sheet #4 16 ga (0.06") x 48" x 120", 151 pc 24" x 24"', 1508.16, 'LB', 2.6548, 'LB', 4003.86, pg_temp.t('2026-09-07 20:23:44.753')),
('c92c075c-7695-40f3-b926-95774fbd394f', '504e5d5c-1d73-4348-bb83-072af98b4fde', '168edf4d-0151-439c-8eeb-e608069713d4', 1, 'A36 Hot Rolled Steel Plate 1-1/2" x 96" x 240", 1 pc 18" x 72"', 551.32, 'LB', 0.6488, 'LB', 357.7, pg_temp.t('2026-09-10 11:10:43.124')),
('31a6fd2a-0da1-461b-a489-cf83957adcb8', '504e5d5c-1d73-4348-bb83-072af98b4fde', 'be8ebcb6-bac0-401d-8db3-da8dc96c1793', 2, 'A992 Wide Flange Beam W6x15 x 20 ft, 3 pc 36" long', 135, 'LB', 0.711, 'LB', 95.99, pg_temp.t('2026-09-10 11:10:43.124')),
('6000191a-f30b-4304-bc7e-1f39dd38e2e8', '504e5d5c-1d73-4348-bb83-072af98b4fde', '991eb17c-e476-4828-b095-a33f04f813d4', 3, 'A572 Grade 50 Steel Plate 1-1/2" x 96" x 240", 1 pc 24" x 120"', 1225.15, 'LB', 0.7279, 'LB', 891.79, pg_temp.t('2026-09-10 11:10:43.124')),
('a7ffb359-c268-4027-a12a-5e54d4fdc170', '85984a71-729c-49d5-abcb-52315b289e46', 'eec1d68b-726b-4ec5-b9fa-fe7ff54a9e64', 1, '4140 Annealed Round Bar 6" dia x 12 ft, 3 pc 12" long', 288.67, 'LB', 1.3403, 'LB', 386.9, pg_temp.t('2026-09-11 16:08:24.967')),
('63417078-9964-48b8-b014-8040e4a5e197', 'e81783df-2ee7-4b20-9dd5-60e2a0493f67', '611930d6-2432-4f55-a580-bcfdbfeec874', 1, 'A500 Gr B Square Tube 5" x 5" x 0.188" wall x 24 ft, 4 pc 36" long', 147.78, 'LB', 0.9577, 'LB', 141.53, pg_temp.t('2026-09-15 15:58:06.963')),
('22096515-c1e5-4b41-b2ea-4f57089f1c5c', 'e81783df-2ee7-4b20-9dd5-60e2a0493f67', 'f30f6acb-3a29-4867-888c-1e96d81dad67', 2, 'Aluminum 6061-T6511 Square Bar 3" x 12 ft, 2 pc 36" long', 63.18, 'LB', 3.9509, 'LB', 249.62, pg_temp.t('2026-09-15 15:58:06.963')),
('4c053c81-b868-4e55-957f-777072bb92ed', 'a3f92e13-7ffe-4d0f-b614-4d3be0e725a1', '6954991f-cecd-4e87-9cda-39f970ba76ee', 1, 'Galvanized G90 Sheet 14 ga (0.0785") x 48" x 96", 292 pc 12" x 24"', 1872.2, 'LB', 0.7519, 'LB', 1407.71, pg_temp.t('2026-09-16 14:24:58.481')),
('e6b30567-d82d-4e1d-8227-d97ad60aeedc', 'a3f92e13-7ffe-4d0f-b614-4d3be0e725a1', '9bb03a4a-69e4-46c5-8a5e-f5bdac1b81ed', 2, 'Aluminum 7075-T651 Round Bar 4" dia x 12 ft, 6 pc 18" long', 137.07, 'LB', 6.9573, 'LB', 953.64, pg_temp.t('2026-09-16 14:24:58.481')),
('44ef6805-376d-48d6-b4a0-544d0a2754ce', '151adb54-ef85-4f9e-87ed-fb6532b4b7db', '0d3a025b-5570-4dcd-b1be-84931528c5b9', 1, 'Aluminum 6061-T6511 Round Bar 5" dia x 12 ft, 1 pc 72" long', 137.84, 'LB', 3.9993, 'LB', 551.26, pg_temp.t('2026-09-16 14:55:18.101')),
('97d25e44-fdc2-4150-8896-7866a68eb5de', '151adb54-ef85-4f9e-87ed-fb6532b4b7db', '6fc680d4-6bc9-43e3-b79f-e700d7cc5113', 2, 'A572 Grade 50 Steel Plate 1-1/4" x 96" x 240", 5 pc 30" x 48"', 2552.4, 'LB', 0.7453, 'LB', 1902.3, pg_temp.t('2026-09-16 14:55:18.101')),
('07460926-541d-4c48-993c-8d1ae8c265aa', '73240da3-4d67-4eec-9b1d-9c6489657ff3', 'e3da38bb-d769-4949-8847-f7204f9df3bb', 1, '1144 Stress Proof Type Round Bar 2-1/2" dia x 12 ft, 1 pc 48" long', 66.82, 'LB', 1.1646, 'LB', 77.82, pg_temp.t('2026-09-16 17:10:52.911')),
('b0dfe793-0ff6-4d39-af6d-c0493dbf29ed', 'ef67de85-90fe-4fef-913f-7adc2053ece5', '58af0089-dd76-45a2-9804-73f6a984f701', 1, 'A992 Wide Flange Beam W12x35 x 40 ft, 23 pc 12" long', 805, 'LB', 0.7378, 'LB', 593.93, pg_temp.t('2026-09-17 10:42:07.563')),
('5172eb4f-c570-4382-8d21-384120f4ee8b', 'ef67de85-90fe-4fef-913f-7adc2053ece5', '9e73656a-71ce-4b07-a686-e761d990bcee', 2, 'AR400 Abrasion Resistant Plate 3/4" x 96" x 240", 12 pc 30" x 24"', 1837.73, 'LB', 1.6297, 'LB', 2994.95, pg_temp.t('2026-09-17 10:42:07.563')),
('89eff688-755d-4c3f-a949-a6a358cc2241', '15cc9552-dd4a-4d90-a59a-063a3efcf053', '22f4e5f3-e3b7-4827-878a-e49ba6fc4551', 1, '1018 Cold Finished Flat Bar 1" x 2" x 12 ft, 1 pc 72" long', 40.84, 'LB', 0.8684, 'LB', 35.47, pg_temp.t('2026-09-17 14:51:00.701')),
('b95cf471-be93-45f3-adae-99c4e8792d50', '15cc9552-dd4a-4d90-a59a-063a3efcf053', 'b6bbc396-b6f9-4b7e-a511-a9d1a0152727', 2, 'A36 Channel C6x8.2 x 20 ft, 5 pc 24" long', 82, 'LB', 0.6233, 'LB', 51.11, pg_temp.t('2026-09-17 14:51:00.701')),
('210f6eb7-baf3-44d8-bb89-804a4ced645a', '2b8e03ba-36b5-444e-922d-783c315a69c2', 'c5786a6d-e164-48a8-9c9d-3c4151560300', 1, 'UHMW Sheet, Black, 1" x 48" x 120", 23 pc 30" x 72"', 2235.6, 'LB', 3.8586, 'LB', 8626.29, pg_temp.t('2026-09-17 15:33:58.662')),
('cf79578c-8a82-4623-ad7e-9be067c4eb53', '2b8e03ba-36b5-444e-922d-783c315a69c2', 'dad0c3de-0bca-441c-855c-a6cc9f22b670', 2, '304 Stainless Round Bar 6" dia x 12 ft, 1 pc 72" long', 588.33, 'LB', 2.6891, 'LB', 1582.08, pg_temp.t('2026-09-17 15:33:58.662')),
('6805b2ec-984d-4c06-bfb0-4071e3cac85f', '3cbd4a34-cdd4-436c-b16b-c33a5be726df', '548383b8-4e12-4a0f-94f5-f5e429a6a351', 1, 'A36 Angle 4" x 4" x 1/2" x 20 ft, 1 pc 72" long', 76.57, 'LB', 0.6445, 'LB', 49.35, pg_temp.t('2026-09-18 19:48:26.606')),
('cd119808-b52a-46c1-926d-b38c46ba83b3', '7219f2b6-2a8b-4567-a388-9c9d23186e32', '9bb03a4a-69e4-46c5-8a5e-f5bdac1b81ed', 1, 'Aluminum 7075-T651 Round Bar 4" dia x 12 ft, 6 pc 18" long', -34.27, 'LB', 6.9573, 'LB', -238.43, pg_temp.t('2026-09-21 19:45:47.639')),
('8a1c0788-4e38-4f97-a829-95a8a83e8353', '240c57cc-92df-4450-9768-3d77e61be00c', 'cd05c481-98a1-4672-9ee9-9f6864d3df4b', 1, 'A36 Channel C4x7.25 x 20 ft, 10 pc 18" long', 108.75, 'LB', 0.6521, 'LB', 70.92, pg_temp.t('2026-09-22 20:06:02.971')),
('8408e61c-fd55-4090-8e58-c6e95be35e09', '240c57cc-92df-4450-9768-3d77e61be00c', 'ca259de5-bac0-44f1-8f0c-e42f8b56b7b3', 2, 'A36 Hot Rolled Steel Plate 3/4" x 48" x 96", 1 pc 18" x 72"', 275.66, 'LB', 0.6537, 'LB', 180.2, pg_temp.t('2026-09-22 20:06:02.971')),
('70e97492-7045-4b4f-8619-b22fb082c2f1', 'c472158a-2a93-4fa4-93d2-1d9fb6a535e3', '54f005b8-89c3-4db5-99e9-9bbe34446165', 1, 'Aluminum 6061-T651 Plate 3" x 48" x 96", 2 pc 30" x 60"', 1053, 'LB', 4.1454, 'LB', 4365.11, pg_temp.t('2026-09-22 20:14:16.164')),
('76156603-a8c9-465f-8acb-59b76248dce7', '4dc6a9e9-8e39-4813-8f0a-f89f9cfee676', 'eb788361-01e8-47ba-b258-7dcbe0f7cef3', 1, 'A992 Wide Flange Beam W12x16 x 40 ft, 10 pc 36" long', 480, 'LB', 0.6676, 'LB', 320.45, pg_temp.t('2026-09-23 14:47:22.863')),
('af5d374b-5c99-4752-ac97-38f2a0ffe8ef', '4dc6a9e9-8e39-4813-8f0a-f89f9cfee676', '4e4b3cc2-8123-4c88-964a-6d4790097ded', 2, 'A500 Gr B Rectangular Tube 5" x 3" x 0.188" wall x 24 ft, 16 pc 12" long', 156.09, 'LB', 0.8952, 'LB', 139.73, pg_temp.t('2026-09-23 14:47:22.863')),
('e9d744f1-81e8-4aeb-81ee-38110b3d5d6c', '8a265194-e4bb-4d7a-8141-8a3e0bba7510', '63855782-90c1-4b3a-bc12-d095ce4cae27', 1, '304 Stainless Sheet #4 18 ga (0.048") x 48" x 96", 166 pc 24" x 24"', 1326.39, 'LB', 2.6787, 'LB', 3553, pg_temp.t('2026-09-24 20:46:32.680')),
('41527371-e67b-4a9e-b356-7215a8a420c2', '8a265194-e4bb-4d7a-8141-8a3e0bba7510', 'cb593072-ad24-4e91-b141-3369edafc352', 2, '4340 Annealed Round Bar 3" dia x 12 ft, 6 pc 12" long', 144.33, 'LB', 1.8546, 'LB', 267.67, pg_temp.t('2026-09-24 20:46:32.680')),
('d7d43607-b8e0-41e5-9343-017a27f0b7b6', '28ef0c81-63bd-4cf3-a2f7-80b546d1a77a', 'e5647904-65cf-443e-b940-a5db869a6f64', 1, 'Galvannealed A40 Sheet 14 ga (0.0785") x 48" x 120", 50 pc 36" x 96"', 3846.98, 'LB', 0.7868, 'LB', 3026.8, pg_temp.t('2026-09-25 15:40:49.943')),
('47a84afc-0fae-4ad8-82ea-cca7d12f5c69', '28ef0c81-63bd-4cf3-a2f7-80b546d1a77a', '9b7b6b8d-0d82-445b-8da6-deff03f82c43', 2, 'AR400 Abrasion Resistant Plate 1" x 96" x 240", 6 pc 36" x 36"', 2205.27, 'LB', 1.5382, 'LB', 3392.15, pg_temp.t('2026-09-25 15:40:49.943')),
('20559be3-cbb6-4b15-b9f4-5a0dd3594f3c', '9a363143-1472-48ee-afea-48970a2adc3e', '5c564a7e-e753-4080-9e75-33f69497c877', 1, 'Aluminum 6061-T651 Plate 1/2" x 48" x 96", 1 pc 48" x 48"', 112.32, 'LB', 4.1783, 'LB', 469.31, pg_temp.t('2026-09-29 11:11:34.781')),
('07a46daa-8ce7-413a-92c3-28400e9cf69f', '9a363143-1472-48ee-afea-48970a2adc3e', '12680cae-99e7-4b40-b4f9-87dd8cc627ca', 2, 'A500 Gr B Square Tube 2" x 2" x 0.188" wall x 24 ft, 5 pc 36" long', 69.56, 'LB', 0.9583, 'LB', 66.66, pg_temp.t('2026-09-29 11:11:34.781')),
('9a10a071-7fa9-4686-8d02-5d59813e6e4e', 'f97be615-a168-499a-893a-2513465b2f46', 'bc29ebd6-5966-4fce-977b-db338288af68', 1, 'A36 Angle 6" x 4" x 3/8" x 20 ft, 1 pc 72" long', 73.7, 'LB', 0.6462, 'LB', 47.62, pg_temp.t('2026-09-29 15:32:21.958')),
('d11fbf8d-2d4c-447d-98b6-c36e009e2f98', 'f97be615-a168-499a-893a-2513465b2f46', 'f4fb016a-9615-425c-8c20-d0df4c302dac', 2, 'A500 Gr B Square Tube 4" x 4" x 0.375" wall x 24 ft, 2 pc 72" long', 222.06, 'LB', 0.9416, 'LB', 209.09, pg_temp.t('2026-09-29 15:32:21.958')),
('4a9af374-ac78-4f1d-a39c-99ef5712ddbc', '41c02e0f-3767-47ff-bfbb-a524dd75fb86', '792232f6-86b7-49ba-bd3d-640281bfac1d', 1, 'A992 Wide Flange Beam W12x22 x 40 ft, 6 pc 48" long', 528, 'LB', 0.6942, 'LB', 366.54, pg_temp.t('2026-09-29 20:26:57.931')),
('aeb502d5-78cd-4ff5-a153-2cfe83a2a071', '41c02e0f-3767-47ff-bfbb-a524dd75fb86', '0cb7d723-3fa5-4cf5-9472-dee70ba042f2', 2, 'A36 Hot Rolled Steel Plate 7/8" x 48" x 96", 2 pc 36" x 24"', 428.8, 'LB', 0.6443, 'LB', 276.28, pg_temp.t('2026-09-29 20:26:57.931')),
('bac26d8b-4d89-472d-ae3a-756ed16cc0ed', '55a3c898-a1e6-4e7b-a87f-ceaf35015096', '4ba2e3e1-2029-4bd7-a22c-996ee82bbc1e', 1, 'Aluminum 6061-T651 Plate 3/4" x 48" x 144", 1 pc 48" x 48"', 168.48, 'LB', 3.8504, 'LB', 648.72, pg_temp.t('2026-09-30 12:18:39.132')),
('1ef4b9a9-36f8-440f-b2a9-57b6ea455a50', 'bb1d99c3-987b-4a14-9b24-fd2725c11daa', 'c23a3198-7c48-4fba-8109-7e0be858286a', 1, 'Galvanized G90 Sheet 18 ga (0.0516") x 48" x 120", 135 pc 12" x 60"', 1422.4, 'LB', 0.7582, 'LB', 1078.46, pg_temp.t('2026-10-01 12:26:05.631')),
('ed04dbdb-a88f-49dd-955c-6d879f1f7d25', 'c901198a-b655-4a63-a1e3-ef4d7919c011', '6d36a06a-74bf-4f54-baff-1313b2ac2be1', 1, 'A36 Hot Rolled Steel Plate 1" x 96" x 288", 9 pc 24" x 24"', 1470.18, 'LB', 0.6899, 'LB', 1014.28, pg_temp.t('2026-10-05 15:30:31.063')),
('d6c202fe-7858-4aee-8c71-ffe1bcf7da26', 'c901198a-b655-4a63-a1e3-ef4d7919c011', 'a0388cd7-ea61-46af-a3e4-e8d55d29fe11', 2, 'A36 Hot Rolled Flat Bar 1/2" x 3" x 20 ft, 6 pc 18" long', 45.94, 'LB', 0.7064, 'LB', 32.45, pg_temp.t('2026-10-05 15:30:31.063')),
('43bf3ff9-4fa8-45f3-97e0-1773e783b5a8', '8fc18c9c-fe68-4e9c-8727-dfb37b98bd94', 'f4fb016a-9615-425c-8c20-d0df4c302dac', 1, 'A500 Gr B Square Tube 4" x 4" x 0.375" wall x 24 ft, 2 pc 72" long', -111.03, 'LB', 0.9416, 'LB', -104.55, pg_temp.t('2026-10-05 20:15:34.540')),
('7dc974a5-284a-46e7-a174-ccb100f8f513', '005b7e1f-bc6b-4041-89b9-13a02aaa4f42', '49163305-ebdc-4df6-b833-efdfd017fadb', 1, '4140 Heat Treated Round Bar 4" dia x 12 ft, 7 pc 12" long', 299.36, 'LB', 1.5643, 'LB', 468.29, pg_temp.t('2026-10-06 15:47:32.558')),
('8d5d4177-5a0c-4e8a-9862-4bdbc52fdac9', '005b7e1f-bc6b-4041-89b9-13a02aaa4f42', '973523af-46f9-44eb-8d06-7025e989162d', 2, 'A514 T-1 Type Quenched & Tempered Plate 1" x 96" x 240", 1 pc 48" x 48"', 653.41, 'LB', 1.68, 'LB', 1097.73, pg_temp.t('2026-10-06 15:47:32.558')),
('d31af3d3-e2a4-4387-aa4c-0b7c9ed0f563', 'e95f0f1e-99ca-4b2f-ab54-da067ed2baf1', 'e1896ab5-7f7b-413a-b237-54352dd72da7', 1, 'A36 Hot Rolled Steel Plate 3/4" x 60" x 120", 1 pc 36" x 120"', 918.86, 'LB', 0.6623, 'LB', 608.56, pg_temp.t('2026-10-06 17:31:34.227')),
('3cfd00b4-3be5-4427-b6e8-8f3472deadd0', 'a33f4905-d335-4629-8e6d-11540e665482', '2bfc983b-d983-4949-a35c-c15eac211912', 1, 'A516-70 Pressure Vessel Plate 3/4" x 96" x 240", 4 pc 12" x 72"', 735.09, 'LB', 0.8837, 'LB', 649.6, pg_temp.t('2026-10-07 16:54:03.127')),
('6d6fc4d9-8416-4138-afed-571015911cd6', 'a33f4905-d335-4629-8e6d-11540e665482', 'ec5f2392-1987-4957-96da-ac446e2ee651', 2, 'A500 Gr C Square Tube 6" x 6" x 0.188" wall x 24 ft, 1 pc 120" long', 148.74, 'LB', 1.0548, 'LB', 156.89, pg_temp.t('2026-10-07 16:54:03.127')),
('df111ed6-9130-4db5-9ff2-934fb88258bb', '7b64e88e-cfa8-4d33-9735-d45c678ea5d2', '8c9eb0d0-5c3a-4f92-bd2f-516d480dc938', 1, 'A36 Hot Rolled Steel Plate 1-1/2" x 96" x 240", 4 pc 48" x 36"', 2940.36, 'LB', 0.6197, 'LB', 1822.14, pg_temp.t('2026-10-08 14:37:24.929')),
('1196d507-336a-4d12-aac6-f160740d1536', '7b64e88e-cfa8-4d33-9735-d45c678ea5d2', 'ab3fb627-01d6-4b5d-bd5d-1a0e09bad319', 2, '1018 Cold Finished Round Bar 1-1/2" dia x 12 ft, 3 pc 36" long', 54.13, 'LB', 0.8573, 'LB', 46.41, pg_temp.t('2026-10-08 14:37:24.929')),
('38485f59-7ec0-4941-81b6-459fd84a3d1c', 'b7654069-40be-4b56-975c-dcb9d94a459c', 'e6ff9044-cf8d-4bd3-8c14-68eaefd7597e', 1, 'A36 Hot Rolled Steel Plate 1-3/4" x 60" x 120", 4 pc 18" x 24"', 857.61, 'LB', 0.6694, 'LB', 574.08, pg_temp.t('2026-10-08 21:20:37.621')),
('67a586d0-7aed-4568-86e0-afab66f91976', 'b7654069-40be-4b56-975c-dcb9d94a459c', '06199903-91ab-4964-b530-51cc8ece02f8', 2, 'A36 Channel C12x25 x 40 ft, 4 pc 72" long', 600, 'LB', 0.6941, 'LB', 416.46, pg_temp.t('2026-10-08 21:20:37.621')),
('72567405-e1e6-4ac2-8284-44dd24c07724', '730fecc3-101a-4804-a89d-a196aa4f9687', '4d3d3c3b-bdf0-4c07-bdf6-0a3bd2443a28', 1, 'A36 Hot Rolled Steel Plate 1-1/2" x 48" x 96", 1 pc 48" x 60"', 1225.15, 'LB', 0.684, 'LB', 838, pg_temp.t('2026-10-09 12:36:10.639')),
('d00854af-5917-49ec-a3e0-55b615619242', '67e5d26d-e64b-44b7-997a-aa78f5fb0180', '5ef18612-302b-4b6c-b953-be460138a3a1', 1, 'Aluminum 6061-T6 Sheet 0.032" x 48" x 96", 112 pc 30" x 96"', 1006.39, 'LB', 4.0289, 'LB', 4054.64, pg_temp.t('2026-10-12 12:17:42.405')),
('84f07c64-a80e-4a90-a691-34596c74c99f', '67e5d26d-e64b-44b7-997a-aa78f5fb0180', '6bfd477a-139b-4000-96bc-482c01d133c8', 2, 'A36 Channel C10x15.3 x 40 ft, 1 pc 120" long', 153, 'LB', 0.6531, 'LB', 99.92, pg_temp.t('2026-10-12 12:17:42.405')),
('21e8bd5a-3e8a-4ab2-9aa4-d883259a7804', '455578c3-2772-4784-988c-7d96869d11fa', '018d9a91-da93-4fe1-ac84-5ffdd06ab7ce', 1, 'Aluminum 7075-T651 Plate 1/4" x 48" x 96", 1 pc 18" x 96"', 42.12, 'LB', 6.9033, 'LB', 290.77, pg_temp.t('2026-10-12 12:24:24.857')),
('9c1a74fb-3da3-47b8-929d-d9dc10926381', '4cca0cda-dcf1-4c51-9200-f02fae7df06c', 'ab3fb627-01d6-4b5d-bd5d-1a0e09bad319', 1, '1018 Cold Finished Round Bar 1-1/2" dia x 12 ft, 3 pc 36" long', -10.83, 'LB', 0.8573, 'LB', -9.29, pg_temp.t('2026-10-13 20:56:27.774')),
('21a999a6-f7cc-4d13-91d8-0d1b408bbfeb', '9c4cde19-3de2-417e-a5fd-aa81a32133ce', '8f2cc995-f46c-49bd-8537-8aa71cac6751', 1, 'A500 Gr B Rectangular Tube 4" x 2" x 0.12" wall x 24 ft, 2 pc 48" long', 37.64, 'LB', 0.9178, 'LB', 34.55, pg_temp.t('2026-10-15 14:09:15.857')),
('d3e2369b-5f3b-4722-84d0-f643a0b37572', '9c4cde19-3de2-417e-a5fd-aa81a32133ce', 'f2073609-db6a-4ffd-8eb3-bb4a17fca1e3', 2, 'Cold Rolled Sheet 18 ga (0.0478") x 36" x 96", 53 pc 30" x 60"', 1293.25, 'LB', 0.6689, 'LB', 865.05, pg_temp.t('2026-10-15 14:09:15.857')),
('9b38e13e-0ba4-4eb1-b9ba-ee11769e8805', '925e0dd9-2791-4270-8346-9a05d9313682', 'd2826df1-50da-4e12-8803-3d7f5a59faef', 1, 'A53 Gr B Black Pipe 2-1/2" Sch 40 (2.875" OD x 0.203" wall) x 21 ft, 4 pc 24" long', 46.39, 'LB', 1.0232, 'LB', 47.47, pg_temp.t('2026-10-15 16:44:25.785')),
('a7450836-399f-4f7c-94bd-ca2ee8b1adb8', '52efeae2-7537-4046-a4c0-5135efb22e8c', '546fa0fa-7127-46b1-bae4-08b31f495acb', 1, 'A36 Hot Rolled Flat Bar 1/2" x 2" x 20 ft, 2 pc 72" long', 40.84, 'LB', 0.6506, 'LB', 26.57, pg_temp.t('2026-10-16 14:33:49.869')),
('daa2caaf-4421-4259-b05e-88d3026bf5c9', '52efeae2-7537-4046-a4c0-5135efb22e8c', '585feb79-f639-46a6-9358-b97712ec3b4a', 2, 'AR400 Abrasion Resistant Plate 3/16" x 96" x 240", 10 pc 48" x 36"', 918.86, 'LB', 1.5239, 'LB', 1400.25, pg_temp.t('2026-10-16 14:33:49.869')),
('78fc0623-5c9a-4cc5-87d7-c57131616193', '87f1baa9-2444-4f80-a883-836051397f41', '21f72964-80da-407a-acae-cee04d5a98aa', 1, 'AR500 Abrasion Resistant Plate 1/4" x 72" x 144", 4 pc 18" x 60"', 306.29, 'LB', 1.9191, 'LB', 587.8, pg_temp.t('2026-10-19 18:33:12.826')),
('8fa4192f-5da2-43fb-a0c8-af59ef7c3713', 'e78e8845-484e-4d9d-abfa-95904be2d736', 'ff8abe42-c1d9-4ec5-a933-7d952ed8e955', 1, 'Aluminum 3003-H14 Sheet 0.025" x 48" x 96", 150 pc 36" x 60"', 789.75, 'LB', 3.538, 'LB', 2794.14, pg_temp.t('2026-10-20 16:11:16.135')),
('0f3526f1-ce32-4eb0-af1e-419adc7bb2f6', '55a506c3-ce3c-43c5-991e-bde505b30b3a', '8a9f81e4-0bdd-4547-ae18-1e660e9ddf6b', 1, 'Aluminum 5052-H32 Sheet 0.063" x 48" x 96", 22 pc 48" x 96"', 622.7, 'LB', 3.7403, 'LB', 2329.08, pg_temp.t('2026-10-21 16:37:59.836')),
('ff7ef79e-6988-44dd-8581-6da134e030da', 'e1473667-f4c0-4ca9-8fb9-46472a7b9d5f', '91aec036-6651-47cf-9129-8a53ff78e3f9', 1, '4140 Heat Treated Round Bar 2" dia x 12 ft, 6 pc 12" long', 64.15, 'LB', 1.6216, 'LB', 104.03, pg_temp.t('2026-10-21 16:48:05.940')),
('bbd005ba-c665-45db-917e-74c1e1fe9952', '184835c2-5e67-40d1-8618-3968cec5d1a6', 'f1a87c9b-6922-4233-b9f3-a131c26a851f', 1, 'A572 Grade 50 Steel Plate 1/2" x 96" x 240", 4 pc 24" x 60"', 816.77, 'LB', 0.771, 'LB', 629.73, pg_temp.t('2026-10-28 12:30:06.645')),
('00f2540f-29f7-4588-90e6-bd525bad393c', '184835c2-5e67-40d1-8618-3968cec5d1a6', 'd49e2544-f3f2-4c90-b747-e4ca990a71f3', 2, 'A500 Gr B Rectangular Tube 3" x 2" x 0.25" wall x 24 ft, 8 pc 24" long', 122.52, 'LB', 0.9781, 'LB', 119.84, pg_temp.t('2026-10-28 12:30:06.645')),
('f9c18538-666b-44e8-b56a-939b4bc8f474', '184835c2-5e67-40d1-8618-3968cec5d1a6', '88f62c08-01f5-4a9c-bbc7-f36a1e30c707', 3, '1018 Cold Finished Flat Bar 1/2" x 3" x 12 ft, 1 pc 60" long', 25.52, 'LB', 0.905, 'LB', 23.1, pg_temp.t('2026-10-28 12:30:06.645')),
('59cf953c-c8b0-441b-9655-0cbce92239f4', '97a2d73b-f5da-4605-8fc2-a0b5ffd53bcb', '42d1810e-e6c1-488a-91f8-a3a8ae916553', 1, 'HDPE Sheet, Natural, 0.125" x 48" x 96", 23 pc 30" x 96"', 372.6, 'LB', 3.0399, 'LB', 1132.67, pg_temp.t('2026-10-30 14:06:45.635')),
('35ba03c3-2ac1-4835-a5d4-784a5d7cb799', '97a2d73b-f5da-4605-8fc2-a0b5ffd53bcb', 'bdbf3605-e613-4308-9c82-f648566acf90', 2, 'Aluminum 6061-T6 Sheet 0.063" x 48" x 96", 145 pc 24" x 96"', 2052.09, 'LB', 4.1868, 'LB', 8591.69, pg_temp.t('2026-10-30 14:06:45.635')),
('652ddec3-aa51-4d8e-86ee-ce339305db6c', '23df793f-9bc9-4cb3-93c8-271bcd2a4a26', 'ce2c8766-7612-4e1f-807c-477d031c0ecb', 1, '1018 Cold Finished Flat Bar 1/2" x 3" x 12 ft, 1 pc 96" long', 40.84, 'LB', 0.9135, 'LB', 37.31, pg_temp.t('2026-11-02 14:53:35.786')),
('c14b07ac-e76f-4edb-a065-f04f7e954c31', '23df793f-9bc9-4cb3-93c8-271bcd2a4a26', 'a766f926-ca0d-4411-9258-4581d4cfc9f1', 2, 'A500 Gr B Rectangular Tube 4" x 2" x 0.188" wall x 24 ft, 9 pc 24" long', 129.54, 'LB', 0.9952, 'LB', 128.92, pg_temp.t('2026-11-02 14:53:35.786')),
('198a77e1-17d7-4a19-8656-909b06a4d7ef', '8e8db5bf-842c-4e52-869d-b45932f98229', 'f52130b4-0d4f-41cf-bb6e-6ab9cb1fa0d1', 1, 'A992 Wide Flange Beam W5x19 x 20 ft, 5 pc 18" long', 142.5, 'LB', 0.7053, 'LB', 100.51, pg_temp.t('2026-11-02 19:26:52.194')),
('9d0b77bd-e792-4534-b48a-27a83cb01e5c', 'd8e4b463-4d5a-4166-819b-c3297691ce65', 'fa635833-1b47-4ab9-9547-43ad26cfaaf0', 1, 'A36 Hot Rolled Steel Plate 4" x 60" x 120", 2 pc 24" x 72"', 3920.49, 'LB', 0.6475, 'LB', 2538.52, pg_temp.t('2026-11-04 17:18:09.300')),
('64210f70-62a4-4fba-b6ab-3ee01cd05831', 'bc7b7e05-e383-418a-924a-89f1861f9e46', '382f4d5f-d1cf-4e1e-9c4f-7af8ae53f3cc', 1, 'A992 Wide Flange Beam W8x21 x 40 ft, 4 pc 72" long', 504, 'LB', 0.6605, 'LB', 332.89, pg_temp.t('2026-11-04 18:48:34.832')),
('34077add-60e7-43d9-9a9d-80aa88b06cdc', 'bc7b7e05-e383-418a-924a-89f1861f9e46', '609621ee-cd5a-42ba-804f-fb28e9eb6380', 2, 'A500 Gr C Square Tube 6" x 6" x 0.188" wall x 24 ft, 5 pc 24" long', 148.74, 'LB', 0.9753, 'LB', 145.07, pg_temp.t('2026-11-04 18:48:34.832')),
('3cfd9ae4-87c2-4d90-9826-47a0039c3a63', '2320a884-0e58-4540-ae09-e6622296189d', 'bdbf3605-e613-4308-9c82-f648566acf90', 1, 'Aluminum 6061-T6 Sheet 0.063" x 48" x 96", 145 pc 24" x 96"', -615.63, 'LB', 4.1868, 'LB', -2577.52, pg_temp.t('2026-11-05 15:19:51.744')),
('1b7085c2-4027-49e3-b310-5323acb22c24', '1ac88f7f-27d1-4927-9269-3dc1bb98926b', '473393ff-902d-4e15-9391-6d20ffd227cc', 1, 'PVC Type I Sheet, Gray, 1" x 48" x 96", 24 pc 24" x 96"', 2488.32, 'LB', 3.5535, 'LB', 8842.25, pg_temp.t('2026-11-06 14:07:16.832')),
('d9240cbc-deff-46a1-81de-53752f36f0c2', '1ac88f7f-27d1-4927-9269-3dc1bb98926b', '171b513d-0cf9-4cdb-9faf-48bff8ef5ec0', 2, 'Aluminum 3003-H14 Sheet 0.04" x 48" x 144", 149 pc 24" x 48"', 669.43, 'LB', 3.417, 'LB', 2287.44, pg_temp.t('2026-11-06 14:07:16.832')),
('4dd8d917-2602-4ed9-82a8-23050c9f8139', '570d05b9-e621-4755-b59a-08891dd7e46f', '2a567e4b-a44b-45f1-93e9-56ff696249e9', 1, 'A53 Gr B Black Pipe 2-1/2" Sch 40 (2.875" OD x 0.203" wall) x 21 ft, 2 pc 72" long', 69.59, 'LB', 1.0831, 'LB', 75.37, pg_temp.t('2026-11-06 19:06:16.435')),
('7bc6e3b7-a6b9-4730-a194-c7dceec92587', '88f15912-4e43-4cf0-8f44-ad7054ca5974', 'e8fd7952-f39d-4880-9508-ed3f16c39080', 1, 'A500 Gr B Square Tube 2-1/2" x 2-1/2" x 0.188" wall x 24 ft, 7 pc 18" long', 62.13, 'LB', 0.9404, 'LB', 58.43, pg_temp.t('2026-11-06 20:32:36.958')),
('8fb6fced-9619-4dd5-b31c-aab2a8f71a89', '88f15912-4e43-4cf0-8f44-ad7054ca5974', '81de04b1-615b-4256-8248-fb3950b29c88', 2, 'Cast Aluminum Tooling Plate 1-1/2" x 48" x 96", 1 pc 18" x 72"', 189.54, 'LB', 4.6793, 'LB', 886.91, pg_temp.t('2026-11-06 20:32:36.958')),
('ace06bb3-fe0b-46ba-8399-37459beee8c3', '88f15912-4e43-4cf0-8f44-ad7054ca5974', '624b29af-d3ad-4d23-a8bb-1610f5ae020a', 3, 'Galvanized G90 Coil 18 ga (0.0516") x 60", 43 pc 60" x 72"', 2718.37, 'LB', 0.7766, 'LB', 2111.09, pg_temp.t('2026-11-06 20:32:36.958')),
('8315012c-aaeb-44de-b9d3-48331f3c16f4', '38b3de56-eb4c-431e-8f78-c4761947b05c', '0311963a-ea05-42af-a55e-7716616a3029', 1, 'A516-70 Pressure Vessel Plate 3/8" x 96" x 240", 1 pc 60" x 72"', 459.43, 'LB', 0.8981, 'LB', 412.61, pg_temp.t('2026-11-09 13:08:02.010')),
('90aa7c3b-35f2-41d4-a4bd-c46bc85e8bd2', '928b1337-e637-4d80-b2b8-e5d37428febb', '7a7ea7be-36b5-469b-94aa-312aa6223394', 1, 'Cast Acrylic Sheet, Black, 0.118" x 48" x 96", 66 pc 12" x 72"', 302.8, 'LB', 5.052, 'LB', 1529.75, pg_temp.t('2026-11-09 20:31:39.455')),
('dd49456f-7f26-4bbd-8907-54291fc04a7f', '928b1337-e637-4d80-b2b8-e5d37428febb', '5bff793e-9040-4b08-a0fb-a5f346bffda9', 2, 'Aluminum 6061-T651 Plate 3/4" x 48" x 144", 7 pc 12" x 60"', 368.55, 'LB', 4.6009, 'LB', 1695.66, pg_temp.t('2026-11-09 20:31:39.455')),
('3f8d277e-a3f6-48c6-a7a6-589153f9206e', '9368f34b-10ab-4b9d-adea-e986e5e54790', 'd4921071-82b8-4dfc-b2d0-608325c27c14', 1, 'DOM Mechanical Tube 3" OD x 0.25" wall x 20 ft, 3 pc 36" long', 66.15, 'LB', 1.4972, 'LB', 99.04, pg_temp.t('2026-11-10 13:06:40.718')),
('6ca7f355-09f8-47be-8ce0-96e97e96ed1d', 'cddd54a8-2391-467c-9a09-d0977cb03cc1', 'c8b51a64-1983-4943-8126-9a6549d0800c', 1, 'Welding Gloves, TIG, Goatskin, Large', 5, 'EA', 17.99, 'EACH', 89.95, pg_temp.t('2026-11-10 13:14:00.043')),
('647743ce-acab-4ba9-8228-7fcaded04c87', '1fce2db6-a29a-46c0-83d4-60b0aac778fc', '1ab712f0-2903-4a97-b4c6-93c1edd8a8c8', 1, 'Bar Clamp 24", Heavy Duty', 1, 'EA', 32.99, 'EACH', 32.99, pg_temp.t('2026-11-10 15:41:00.036')),
('940e2914-ce0f-4898-a9b8-b7c3f1d08f13', '1fce2db6-a29a-46c0-83d4-60b0aac778fc', '31b40694-eb49-44aa-a91b-565c5f22bb9b', 2, 'MIG Wire ER70S-6, .035", 33 lb Spool', 3, 'EA', 79, 'EACH', 237, pg_temp.t('2026-11-10 15:41:00.036')),
('9bdb4a43-ce7f-4071-8a42-642712902e69', '1fce2db6-a29a-46c0-83d4-60b0aac778fc', '728b2361-119e-4c9f-bd2c-9333fa515fe7', 3, 'MIG Contact Tip .045", 10 pack', 3, 'EA', 11.99, 'EACH', 35.97, pg_temp.t('2026-11-10 15:41:00.036')),
('b4891dd7-41ac-48e1-8574-c838cbd838c1', '6288b4e7-184d-4b53-8c73-dc2b00aca169', '1956eaa3-4b4d-4ff8-af86-684bc5b6a85f', 1, 'Scribe, Carbide Tip', 5, 'EA', 9.99, 'EACH', 49.95, pg_temp.t('2026-11-10 18:26:00.043')),
('0d902b2c-6d58-4212-b62b-9519d8a6f3d7', '6288b4e7-184d-4b53-8c73-dc2b00aca169', '356a91db-51a2-4927-b460-39bcc5bd9e60', 2, 'Magnetic Welding Square 75 lb', 1, 'EA', 11.99, 'EACH', 11.99, pg_temp.t('2026-11-10 18:26:00.043')),
('0742c652-4adf-4205-8fcf-78820e73d1e7', '6288b4e7-184d-4b53-8c73-dc2b00aca169', '36d487b7-3862-4c48-9678-2ba1b7b4b466', 3, 'Welding Gloves, TIG, Goatskin, Large', 3, 'EA', 17.99, 'EACH', 53.97, pg_temp.t('2026-11-10 18:26:00.043')),
('adeb2748-f4c1-4d3a-a398-eb88d306f108', 'c1ccbbaa-6ad0-43ed-8edd-cfafb273ad38', '75709399-aad0-43d5-8dd1-c5363c940452', 1, 'File Set, 5 Piece Bastard Cut', 2, 'EA', 32.56, 'EACH', 65.12, pg_temp.t('2026-11-10 20:03:00.044')),
('3daa20c9-8661-4696-9b9c-94b494177fc4', '1e3848ad-f457-4946-83d9-1ec77f9bf2b1', '36e67fa9-0ac7-4ba8-a5db-f9988ae00c4d', 1, 'Hot Rolled Pickled & Oiled Sheet 10 ga (0.1345") x 60" x 120", 28 pc 48" x 48"', 2460.76, 'LB', 0.5591, 'LB', 1375.81, pg_temp.t('2026-11-12 11:47:24.087')),
('3218f704-f650-497a-8d4f-329569eeb1ea', '0d9fe28e-2c8c-45e4-b69d-1f7dcd8db811', 'b44d2df8-3a2c-4336-a78e-57e2bc3f4b97', 1, 'A500 Gr C Rectangular Tube 8" x 4" x 0.375" wall x 24 ft, 3 pc 60" long', 430.72, 'LB', 0.9535, 'LB', 410.69, pg_temp.t('2026-11-12 18:42:02.583')),
('e2de9a08-3dc2-4347-aabd-d75656ac58bb', '0d9fe28e-2c8c-45e4-b69d-1f7dcd8db811', 'a1fb2766-6b43-40c8-8161-8167d855365e', 2, 'Aluminum 7075-T651 Plate 3/4" x 48" x 96", 1 pc 48" x 60"', 210.6, 'LB', 6.9228, 'LB', 1457.94, pg_temp.t('2026-11-12 18:42:02.583')),
('41f5491d-0940-4121-91e1-0c4465fa7231', '12dfbd65-9b1f-4ee2-8682-dd0bb853e7a7', '39bccec0-84e5-4318-b0e1-1bcbd1b139dc', 1, 'A36 Hot Rolled Steel Plate 1" x 96" x 288", 1 pc 18" x 120"', 612.58, 'LB', 0.664, 'LB', 406.75, pg_temp.t('2026-11-18 16:29:39.466')),
('f5f2af17-e05e-40a5-82ea-a5fc8e18d738', '12dfbd65-9b1f-4ee2-8682-dd0bb853e7a7', 'e852327c-2bbb-4ba6-98ec-b999b84ac2be', 2, 'A992 Wide Flange Beam W5x19 x 20 ft, 5 pc 18" long', 142.5, 'LB', 0.7036, 'LB', 100.26, pg_temp.t('2026-11-18 16:29:39.466')),
('5c975936-7597-4ffa-8b40-ab85185bb669', '3b002593-bc2d-4743-8164-2a7fe383a69f', '280990b5-f38f-4a41-b0bc-600ecec77138', 1, 'Cold Rolled Sheet 16 ga (0.0598") x 48" x 96", 107 pc 12" x 60"', 1306.54, 'LB', 0.6866, 'LB', 897.07, pg_temp.t('2026-11-18 17:21:03.746')),
('7fd1a9e3-2e3e-43cb-a77d-52d2cdcc2282', '3b002593-bc2d-4743-8164-2a7fe383a69f', 'e750e6ff-be6b-4331-b60a-b17a32b55863', 2, 'Aluminum 6061-T6511 Round Bar 5" dia x 12 ft, 4 pc 24" long', 183.78, 'LB', 3.882, 'LB', 713.43, pg_temp.t('2026-11-18 17:21:03.746')),
('eaf21c14-33b3-46a7-b8ad-8cfee18bc7cf', '98f173ad-bf12-4781-8fd9-598f7449a7ac', '2e43b1c3-12c2-4e9b-a19b-21b7e6461a50', 1, 'A36 Hot Rolled Steel Plate 1/4" x 60" x 120", 1 pc 48" x 36"', 122.52, 'LB', 0.6775, 'LB', 83.01, pg_temp.t('2026-11-18 18:46:39.036')),
('b9ff09f1-96e1-47c1-97bc-93e659b16131', '90f6cd1f-23ad-4b72-a3ba-c7327d96ef7a', '85155b1f-f0d3-4728-9aed-892834eb9e4b', 1, 'Shop Towels, Box of 200', 5, 'EA', 19.49, 'EACH', 97.45, pg_temp.t('2026-11-19 12:52:00.051')),
('109ccaed-47d5-4a43-b530-186a08c476f1', '90f6cd1f-23ad-4b72-a3ba-c7327d96ef7a', '3693fc98-8f40-46fc-8165-c32ff4b40c0f', 2, 'Tape Measure 25 ft', 2, 'EA', 14.99, 'EACH', 29.98, pg_temp.t('2026-11-19 12:52:00.051')),
('0ea26bbc-ee1c-4e0b-9508-3161649d9c05', '90f6cd1f-23ad-4b72-a3ba-c7327d96ef7a', '37b7a849-48b2-41a6-a951-8f887c73890a', 3, 'Safety Glasses, Shade 5 IR', 5, 'EA', 5.49, 'EACH', 27.45, pg_temp.t('2026-11-19 12:52:00.051')),
('b670bcbc-8c5f-4c93-9f5f-1a08ca720b8d', '5082438f-a3b9-4ae9-a5cb-dbb45c5c1e08', 'eebd115d-01a5-4467-99fc-eaea5604b063', 1, 'Cast Acrylic Sheet, Clear, 0.5" x 48" x 96", 12 pc 48" x 96"', 1244.16, 'LB', 4.8021, 'LB', 5974.58, pg_temp.t('2026-11-19 14:10:15.481')),
('853f8387-6986-4860-a099-93167a65d955', '232920dd-89c7-419b-a50c-fef461a310f6', '70200e6f-e333-48dd-8215-b5d03fae7d16', 1, 'TIG Rod ER70S-2, 3/32" x 36", 10 lb', 2, 'EA', 54, 'EACH', 108, pg_temp.t('2026-11-19 16:17:00.046')),
('85906443-9ff5-49cd-91f5-b39d804d13b7', '232920dd-89c7-419b-a50c-fef461a310f6', '8eec8f33-d706-4fc2-9d2d-f7c96f11c3d0', 2, 'Ear Plugs, Foam, 200 pair box', 5, 'EA', 32, 'EACH', 160, pg_temp.t('2026-11-19 16:17:00.046')),
('0e864e39-7f15-41e2-8ca8-365d6d96d60e', '232920dd-89c7-419b-a50c-fef461a310f6', '562c24a1-13da-4434-8c5b-ea6b7113f66e', 3, 'Annular Cutter 13/16" x 2" Depth, HSS', 1, 'EA', 76, 'EACH', 76, pg_temp.t('2026-11-19 16:17:00.046')),
('02595b85-209b-4c92-bad4-72d6dba93ee7', '232920dd-89c7-419b-a50c-fef461a310f6', '51f715fd-af5e-4817-ba1c-ddbb656305be', 4, 'Ratchet Strap 2" x 27 ft, 10,000 lb', 5, 'EA', 19.99, 'EACH', 99.95, pg_temp.t('2026-11-19 16:17:00.046')),
('4c26e627-fc1b-4d18-ab81-92935223a546', '00f77f96-b07b-4b6f-bf30-7d2d66da41fb', '09420ca8-bd83-4db3-875d-1dd2de18c475', 1, 'Paint Marker, Liquid, White', 5, 'EA', 3.49, 'EACH', 17.45, pg_temp.t('2026-11-19 19:44:00.039')),
('ccfa3d3c-1526-412f-b033-a06b21d013ac', '00f77f96-b07b-4b6f-bf30-7d2d66da41fb', 'ab792a2c-dcbd-447a-b821-43c752d72739', 2, 'Portable Band Saw Blade 44-7/8", 14/18 TPI, 3 pack', 1, 'EA', 37, 'EACH', 37, pg_temp.t('2026-11-19 19:44:00.039')),
('bd7b65f9-6541-4312-bb67-18aafaeac7ca', '00f77f96-b07b-4b6f-bf30-7d2d66da41fb', '972fbd04-b1f5-4c25-857d-f877740e069c', 3, 'TIG Rod ER70S-2, 3/32" x 36", 10 lb', 3, 'EA', 54, 'EACH', 162, pg_temp.t('2026-11-19 19:44:00.039')),
('4e3b44dc-b1ff-4203-992b-da16012dad98', '24d159dd-e56c-4673-a10d-5d381e59714d', '0965c9c2-3691-4229-b170-1250639bd118', 1, 'A36 Hot Rolled Steel Plate 5/8" x 48" x 96", 6 pc 12" x 24"', 306.29, 'LB', 0.6654, 'LB', 203.81, pg_temp.t('2026-11-20 13:07:38.697')),
('a5d93381-af4c-4410-aecb-dea1ce5d9d9c', '24d159dd-e56c-4673-a10d-5d381e59714d', '126768d8-c825-4105-8036-770884de58cc', 2, 'A500 Gr C Rectangular Tube 6" x 4" x 0.375" wall x 24 ft, 1 pc 120" long', 236.1, 'LB', 0.9905, 'LB', 233.86, pg_temp.t('2026-11-20 13:07:38.697')),
('715bcc15-64f5-4bdc-a76c-13c7668d2da3', '24d159dd-e56c-4673-a10d-5d381e59714d', '2b4dce05-2e72-4de5-9b4c-c10d4661b455', 3, 'A36 Angle 4" x 4" x 1/2" x 20 ft, 7 pc 24" long', 178.67, 'LB', 0.6681, 'LB', 119.37, pg_temp.t('2026-11-20 13:07:38.697')),
('52e46513-3b93-4dd7-88a1-3dafa01cbacb', '4ac0bc93-1dcd-4c24-a414-685a8658f5de', '17f05db3-e53c-49da-9698-5cb383f0f11a', 1, '304 Stainless Sheet #8 18 ga (0.048") x 48" x 96", 58 pc 24" x 60"', 1158.59, 'LB', 3.3432, 'LB', 3873.4, pg_temp.t('2026-11-20 13:50:14.822')),
('f6730bd1-11f7-4b9c-a042-abd9a4045f76', '4ac0bc93-1dcd-4c24-a414-685a8658f5de', '5c3b8c30-0eb5-4fb0-867b-1348e247b94b', 2, 'A514 T-1 Type Quenched & Tempered Plate 1" x 96" x 240", 6 pc 60" x 24"', 2450.3, 'LB', 1.6232, 'LB', 3977.33, pg_temp.t('2026-11-20 13:50:14.822')),
('de441ae0-fbb0-4773-bf47-53d419bdfb7b', '5bfa1cde-37ed-4a34-b145-28b41a9330d6', 'a457c87e-9207-4f85-9df1-227dd6c4e46b', 1, 'A36 Angle 6" x 6" x 5/8" x 20 ft, 1 pc 60" long', 120.97, 'LB', 0.6192, 'LB', 74.9, pg_temp.t('2026-11-20 19:20:43.313')),
('c1958a44-7c2e-4421-a293-c98a4e40e1f7', '7e00ac16-b0dd-4754-aba0-10368ed815b2', '0de23864-392a-4ccd-89dd-69a295ccc1da', 1, '304L Stainless Plate HRAP 3/16" x 60" x 120", 2 pc 60" x 36"', 234.09, 'LB', 2.7194, 'LB', 636.58, pg_temp.t('2026-11-23 16:34:35.322')),
('d1180528-c7e2-43ab-b1f9-827808f45753', '4a752b43-d000-4a41-bba3-737316e18b3b', 'c7d75665-b9c9-41c5-a267-45dd8e0fc7d3', 1, 'Hot Rolled Pickled & Oiled Sheet 11 ga (0.1196") x 60" x 120", 18 pc 30" x 96"', 1758.34, 'LB', 0.5743, 'LB', 1009.81, pg_temp.t('2026-11-23 16:58:58.250')),
('1084113e-e214-487a-bf85-7acce4839239', '5114587b-06ec-4fa8-a718-2887eab2f3d0', '09e5c682-54cc-4679-8408-2c10c2834aa6', 1, 'Cold Rolled Sheet 24 ga (0.0239") x 48" x 96", 89 pc 36" x 48"', 1042.41, 'LB', 0.6843, 'LB', 713.32, pg_temp.t('2026-11-24 15:23:07.893')),
('e52e1a5c-703e-4ec4-8b31-9a52e935d435', '5114587b-06ec-4fa8-a718-2887eab2f3d0', '95c17fde-515e-4069-bcdb-38ac828cd4f8', 2, 'A500 Gr B Rectangular Tube 5" x 3" x 0.188" wall x 24 ft, 13 pc 12" long', 126.82, 'LB', 0.9753, 'LB', 123.69, pg_temp.t('2026-11-24 15:23:07.893')),
('66e5a7a2-c2fa-43e8-9aa8-2bc019d72660', '2b9027a7-f84c-4755-bbcb-efce7ab04bc8', 'f60dfb03-ef55-47ab-9d96-5b6773aace55', 1, 'Safety Glasses, Clear, Anti-Fog', 2, 'EA', 4.29, 'EACH', 8.58, pg_temp.t('2026-11-26 14:05:00.034')),
('fe21f543-20fe-4ce2-a398-acffa803f5c2', '2b9027a7-f84c-4755-bbcb-efce7ab04bc8', 'c00a2168-db46-4e57-a070-4f6db7457e14', 2, 'Electrode Holder 300 A', 1, 'EA', 32.99, 'EACH', 32.99, pg_temp.t('2026-11-26 14:05:00.034')),
('0db97789-5dca-42d0-9422-d9f93d48ec2c', '2b9027a7-f84c-4755-bbcb-efce7ab04bc8', 'afc47631-ed38-4f32-80b9-6c8b45c4b030', 3, 'Surface Conditioning Disc 4-1/2", Medium', 1, 'EA', 5.29, 'EACH', 5.29, pg_temp.t('2026-11-26 14:05:00.034')),
('ef61322b-f013-4c0f-b025-3bdf206f5b52', '7eb2c4cf-c7bc-4b6c-8778-a2b4c15cdef0', 'f95fed53-98e4-4f87-bc84-e30066608bd5', 1, 'Grinding Wheel 4-1/2" x 1/4" x 7/8", Type 27', 1, 'EA', 4.99, 'EACH', 4.99, pg_temp.t('2026-11-26 17:31:00.047')),
('cf8a9ea9-ce9b-4bfa-ad7b-c75762c089e4', '7eb2c4cf-c7bc-4b6c-8778-a2b4c15cdef0', '8e3313f7-2e49-4e65-8a8f-8a461d5601d9', 2, 'Tape Measure 25 ft', 3, 'EA', 14.99, 'EACH', 44.97, pg_temp.t('2026-11-26 17:31:00.047')),
('de8e3fb1-aa29-4ac4-b57d-9e129c7d1201', '7eb2c4cf-c7bc-4b6c-8778-a2b4c15cdef0', '3f66ca69-08f1-49d0-ac2e-eb93f47f9da2', 3, 'Silver Streak Marker Refills, 12 pack', 2, 'EA', 12.49, 'EACH', 24.98, pg_temp.t('2026-11-26 17:31:00.047')),
('ca5d0896-dbcd-40ce-8599-201d0307e758', '9214cd2d-07df-461e-8765-b007c84f21b7', '9ae198cc-5941-4b54-b5b5-487bac536085', 1, 'Ratchet Strap 2" x 27 ft, 10,000 lb', 1, 'EA', 19.99, 'EACH', 19.99, pg_temp.t('2026-11-26 20:48:00.046')),
('33e6d866-489b-4b58-b9de-ba3c5aa20203', '9214cd2d-07df-461e-8765-b007c84f21b7', 'd7cffefd-a170-4119-98a0-0a1a8b1dd1cd', 2, 'Annular Cutter 13/16" x 2" Depth, HSS', 2, 'EA', 76, 'EACH', 152, pg_temp.t('2026-11-26 20:48:00.046')),
('f74ae325-f8d8-43b6-bf4c-2eab594ee76e', 'ff6b2ef7-cd95-4f06-89fa-a660e3f7f549', 'b0937425-5b0b-4977-9c6f-daeb4a833360', 1, 'Cold Rolled Coil 20 ga (0.0359") x 48", 132 pc 48" x 36"', 2322.3, 'LB', 0.6906, 'LB', 1603.78, pg_temp.t('2026-11-30 18:37:18.990')),
('f69bc552-bec0-4e15-a2cf-6cf356f3d4f4', 'e98abd35-2684-4408-9c9b-f1a1d6b7dae2', 'fd1a3b9d-a9b6-4c53-a8e9-df9b50c44df6', 1, 'A500 Gr B Square Tube 5" x 5" x 0.375" wall x 24 ft, 1 pc 96" long', 188.88, 'LB', 0.9222, 'LB', 174.19, pg_temp.t('2026-11-30 18:37:27.612')),
('119381ad-4a2c-44da-804f-7f182d2c7ca5', '8726cf1a-44ad-47a7-8f69-c2ab848613e1', '814f7341-ea3c-46b5-8280-fc1f82adb679', 1, '304L Stainless Plate HRAP 5/8" x 60" x 120", 1 pc 60" x 96"', 1040.4, 'LB', 2.6379, 'LB', 2744.47, pg_temp.t('2026-11-30 20:19:30.382')),
('aec9464c-72ce-4989-b29f-0f48e2795f2d', '640f0604-0f89-407f-aa31-a6873bc0bacf', '12bbd70a-8399-4f55-b6cd-a2d750bafe4c', 1, 'Galvanized G90 Sheet 14 ga (0.0785") x 48" x 96", 7 pc 30" x 60"', 280.51, 'LB', 0.8226, 'LB', 230.75, pg_temp.t('2026-11-30 21:16:19.952')),
('d41cc810-a989-48f2-9f07-ed09c401e4dd', '640f0604-0f89-407f-aa31-a6873bc0bacf', '3e1b8ee0-7b08-4dc4-8717-3960c0c6e4f7', 2, '1045 Turned Ground & Polished Round Bar 3" dia x 12 ft, 1 pc 60" long', 120.28, 'LB', 1.0582, 'LB', 127.28, pg_temp.t('2026-11-30 21:16:19.952'));

INSERT INTO "Payment" ("id", "invoiceId", "amount", "paymentDate", "paymentMethod", "referenceNumber", "notes", "createdAt") VALUES
('338301f0-1c4f-4065-8f17-44e5449c2300', '7219f2b6-2a8b-4567-a388-9c9d23186e32', -238.43, pg_temp.t('2026-09-21 19:45:47.639'), 'CREDIT', 'INV-005206', 'Applied to the invoice', pg_temp.t('2026-09-21 19:45:47.639')),
('537aab69-c2af-42cc-8db1-467d055f273a', 'a3f92e13-7ffe-4d0f-b614-4d3be0e725a1', 238.43, pg_temp.t('2026-09-21 19:45:47.646'), 'CREDIT', 'CM-000141', 'Return RMA-000181: Cut 1/4" short of the print', pg_temp.t('2026-09-21 19:45:47.646')),
('065c1a8a-00b7-48df-b8f7-57a864f2f40e', '8fc18c9c-fe68-4e9c-8727-dfb37b98bd94', -110.82, pg_temp.t('2026-10-05 20:15:34.540'), 'CREDIT', 'INV-005219', 'Applied to the invoice', pg_temp.t('2026-10-05 20:15:34.540')),
('e661b7d8-beef-41fa-9f1c-f0a79f47456c', 'f97be615-a168-499a-893a-2513465b2f46', 110.82, pg_temp.t('2026-10-05 20:15:34.545'), 'CREDIT', 'CM-000142', 'Return RMA-000182: Wrong grade pulled for one bundle', pg_temp.t('2026-10-05 20:15:34.545')),
('219cb1a5-5387-4385-93ef-12f3e657b0ed', '15cc9552-dd4a-4d90-a59a-063a3efcf053', 86.58, pg_temp.t('2026-10-08 16:52:00.019'), 'CHECK', 'CK 19755', NULL, pg_temp.t('2026-10-08 16:52:00.019')),
('5ae725c8-8cb7-4a37-9627-ae9d668b9bde', '85e3fdeb-ba42-4724-aaaa-f41194576ea1', 4003.86, pg_temp.t('2026-10-09 19:41:00.028'), 'CHECK', 'CK 24842', NULL, pg_temp.t('2026-10-09 19:41:00.028')),
('945c08f1-581b-4c3c-9618-e1839e781635', '2b8e03ba-36b5-444e-922d-783c315a69c2', 10208.37, pg_temp.t('2026-10-12 15:22:00.022'), 'ACH', 'ACH 612426', NULL, pg_temp.t('2026-10-12 15:22:00.022')),
('592c5615-6b5c-4149-afb2-778e3c272535', '2f6152ac-5581-4b91-a239-850f5f433a25', 781.1, pg_temp.t('2026-10-12 18:35:00.023'), 'CHECK', 'CK 37190', NULL, pg_temp.t('2026-10-12 18:35:00.023')),
('fac50d2f-5dfc-4abf-a2da-e0ff84457d10', '4cca0cda-dcf1-4c51-9200-f02fae7df06c', -9.29, pg_temp.t('2026-10-13 20:56:27.774'), 'CREDIT', 'INV-005227', 'Applied to the invoice', pg_temp.t('2026-10-13 20:56:27.774')),
('307ee0e8-43c2-48b6-a0f9-fb75430e1536', '7b64e88e-cfa8-4d33-9735-d45c678ea5d2', 9.29, pg_temp.t('2026-10-13 20:56:27.782'), 'CREDIT', 'CM-000143', 'Return RMA-000183: Surface rust on arrival', pg_temp.t('2026-10-13 20:56:27.782')),
('dd42eb13-231e-4103-8f8e-7cbbb061b160', '85984a71-729c-49d5-abcb-52315b289e46', 410.11, pg_temp.t('2026-10-14 15:40:00.021'), 'CHECK', 'CK 11380', NULL, pg_temp.t('2026-10-14 15:40:00.021')),
('42c25c18-601b-44d7-9553-44b66c351c5f', '504e5d5c-1d73-4348-bb83-072af98b4fde', 1345.48, pg_temp.t('2026-10-14 18:11:00.045'), 'CHECK', 'CK 15314', NULL, pg_temp.t('2026-10-14 18:11:00.045')),
('2b620db0-ba0f-45dd-a4d0-f4aa6094a999', '151adb54-ef85-4f9e-87ed-fb6532b4b7db', 2453.56, pg_temp.t('2026-10-19 15:58:00.024'), 'CHECK', 'CK 29370', NULL, pg_temp.t('2026-10-19 15:58:00.024')),
('57c6e20e-82e1-426b-b170-913e072a714f', '4dc6a9e9-8e39-4813-8f0a-f89f9cfee676', 460.18, pg_temp.t('2026-10-19 16:55:00.019'), 'ACH', 'ACH 669618', NULL, pg_temp.t('2026-10-19 16:55:00.019')),
('72a28da5-5acc-46ae-8eac-53983eb8a092', '73240da3-4d67-4eec-9b1d-9c6489657ff3', 77.82, pg_temp.t('2026-10-19 19:54:00.024'), 'WIRE', 'WIRE 4457818', NULL, pg_temp.t('2026-10-19 19:54:00.024')),
('3287d58a-9264-4f77-82f5-167441f3b713', 'a3f92e13-7ffe-4d0f-b614-4d3be0e725a1', 2122.92, pg_temp.t('2026-10-23 17:04:00.020'), 'ACH', 'ACH 453776', NULL, pg_temp.t('2026-10-23 17:04:00.020')),
('cd675784-1158-48d5-b171-e74a07e6ecd3', '8a265194-e4bb-4d7a-8141-8a3e0bba7510', 3820.67, pg_temp.t('2026-10-26 14:06:00.031'), 'CHECK', 'CK 26608', NULL, pg_temp.t('2026-10-26 14:06:00.031')),
('b770757b-259d-4ea4-88ab-c043ae88bab7', '41c02e0f-3767-47ff-bfbb-a524dd75fb86', 642.82, pg_temp.t('2026-10-26 14:46:00.026'), 'ACH', 'ACH 154727', NULL, pg_temp.t('2026-10-26 14:46:00.026')),
('985aa79b-3b5e-464c-872f-d4c6028fcb70', '28ef0c81-63bd-4cf3-a2f7-80b546d1a77a', 6418.95, pg_temp.t('2026-10-26 15:26:00.021'), 'CHECK', 'CK 41985', NULL, pg_temp.t('2026-10-26 15:26:00.021')),
('4199d300-5d9d-4ea5-9987-6ca51951a8d5', '240c57cc-92df-4450-9768-3d77e61be00c', 266.19, pg_temp.t('2026-10-26 17:24:00.024'), 'CHECK', 'CK 20948', NULL, pg_temp.t('2026-10-26 17:24:00.024')),
('6d11e06f-b0df-4011-812e-48faf6770f7a', '55a3c898-a1e6-4e7b-a87f-ceaf35015096', 648.72, pg_temp.t('2026-10-28 18:30:00.025'), 'ACH', 'ACH 953187', NULL, pg_temp.t('2026-10-28 18:30:00.025')),
('3d1d81f2-c094-412a-98a7-0bc5265a150f', 'e81783df-2ee7-4b20-9dd5-60e2a0493f67', 414.62, pg_temp.t('2026-10-29 18:37:00.021'), 'ACH', 'ACH 992885', NULL, pg_temp.t('2026-10-29 18:37:00.021')),
('d5d504e1-b23f-4244-8579-015040f0ebe3', '7b64e88e-cfa8-4d33-9735-d45c678ea5d2', 1859.26, pg_temp.t('2026-11-02 19:27:00.022'), 'WIRE', 'WIRE 8288103', NULL, pg_temp.t('2026-11-02 19:27:00.022')),
('1d98990d-70ad-4ce0-b8cd-073883e64d01', 'ef67de85-90fe-4fef-913f-7adc2053ece5', 3804.21, pg_temp.t('2026-11-02 19:39:00.027'), 'WIRE', 'WIRE 8324835', NULL, pg_temp.t('2026-11-02 19:39:00.027')),
('7ef34cfa-fa7b-4526-8f1f-9cd4b94c527e', 'f97be615-a168-499a-893a-2513465b2f46', 161.29, pg_temp.t('2026-11-03 17:04:00.031'), 'ACH', 'ACH 691313', NULL, pg_temp.t('2026-11-03 17:04:00.031')),
('1d8ed16f-e851-439b-a6dd-382ae9878171', 'c472158a-2a93-4fa4-93d2-1d9fb6a535e3', 4627.02, pg_temp.t('2026-11-03 18:59:00.023'), 'ACH', 'ACH 439863', NULL, pg_temp.t('2026-11-03 18:59:00.023')),
('17589761-93ef-4a5d-8176-08df6fd004ac', 'bb1d99c3-987b-4a14-9b24-fd2725c11daa', 1078.46, pg_temp.t('2026-11-04 20:25:00.025'), 'CHECK', 'CK 45640', NULL, pg_temp.t('2026-11-04 20:25:00.025')),
('5003aab5-2d04-4647-b0c9-5c38321f7194', '2320a884-0e58-4540-ae09-e6622296189d', -2577.52, pg_temp.t('2026-11-05 15:19:51.744'), 'CREDIT', 'INV-005240', 'Applied to the invoice', pg_temp.t('2026-11-05 15:19:51.744')),
('4f143711-1eb7-4c6d-b944-8cf94c499a11', '97a2d73b-f5da-4605-8fc2-a0b5ffd53bcb', 2577.52, pg_temp.t('2026-11-05 15:19:51.751'), 'CREDIT', 'CM-000144', 'Return RMA-000184: Customer ordered too many pieces', pg_temp.t('2026-11-05 15:19:51.751')),
('4f0daace-257d-4a04-b83a-0953b4c6de34', 'a33f4905-d335-4629-8e6d-11540e665482', 806.49, pg_temp.t('2026-11-05 16:55:00.019'), 'CHECK', 'CK 10698', NULL, pg_temp.t('2026-11-05 16:55:00.019')),
('a059255e-5294-424d-86de-6306fc25668d', '52efeae2-7537-4046-a4c0-5135efb22e8c', 1426.82, pg_temp.t('2026-11-06 16:41:00.023'), 'ACH', 'ACH 437873', NULL, pg_temp.t('2026-11-06 16:41:00.023')),
('8a75a8e1-37d7-4024-9f55-7b7abd8f063e', '730fecc3-101a-4804-a89d-a196aa4f9687', 838, pg_temp.t('2026-11-09 15:57:00.019'), 'ACH', 'ACH 399837', NULL, pg_temp.t('2026-11-09 15:57:00.019')),
('9bc95675-89a8-44fc-a874-97ba93f5e6fb', '455578c3-2772-4784-988c-7d96869d11fa', 290.77, pg_temp.t('2026-11-09 16:55:00.021'), 'CHECK', 'CK 43048', NULL, pg_temp.t('2026-11-09 16:55:00.021')),
('22ef59e5-6d14-40f0-b157-5ff1d7182d7e', '005b7e1f-bc6b-4041-89b9-13a02aaa4f42', 1659.98, pg_temp.t('2026-11-09 18:44:00.023'), 'ACH', 'ACH 989783', NULL, pg_temp.t('2026-11-09 18:44:00.023')),
('a1b073a5-60c2-4073-b9b6-7a630f9d8b3e', 'cddd54a8-2391-467c-9a09-d0977cb03cc1', 95.35, pg_temp.t('2026-11-10 13:14:00.030'), 'CASH', NULL, NULL, pg_temp.t('2026-11-10 13:14:00.043')),
('28293eaf-1b62-4837-bfef-ec612dbdd4d6', '1fce2db6-a29a-46c0-83d4-60b0aac778fc', 324.32, pg_temp.t('2026-11-10 15:41:00.024'), 'CARD', 'AP298303', NULL, pg_temp.t('2026-11-10 15:41:00.036')),
('c2baf562-78d4-489f-8a08-e2cab577fcd6', 'b7654069-40be-4b56-975c-dcb9d94a459c', 1049.97, pg_temp.t('2026-11-10 17:53:00.021'), 'ACH', 'ACH 450565', NULL, pg_temp.t('2026-11-10 17:53:00.021')),
('d9d919d5-b3ed-4e67-8027-58a66287de76', '6288b4e7-184d-4b53-8c73-dc2b00aca169', 122.86, pg_temp.t('2026-11-10 18:26:00.027'), 'CARD', 'AP759760', NULL, pg_temp.t('2026-11-10 18:26:00.043')),
('3a6b7f26-0287-4804-ae6e-ea55949dd508', '9a363143-1472-48ee-afea-48970a2adc3e', 568.13, pg_temp.t('2026-11-10 19:14:00.023'), 'WIRE', 'WIRE 1323282', NULL, pg_temp.t('2026-11-10 19:14:00.023')),
('b7fa3537-5a91-4829-9611-35afbcb67780', 'c1ccbbaa-6ad0-43ed-8edd-cfafb273ad38', 69.03, pg_temp.t('2026-11-10 20:03:00.032'), 'CHECK', '5096', NULL, pg_temp.t('2026-11-10 20:03:00.044')),
('48aba002-495d-4c46-8d3f-bb7134150dd7', 'c901198a-b655-4a63-a1e3-ef4d7919c011', 1109.53, pg_temp.t('2026-11-13 17:10:00.026'), 'ACH', 'ACH 448425', NULL, pg_temp.t('2026-11-13 17:10:00.026')),
('ba43b598-6bd9-4502-b258-69e36a19be07', 'e1473667-f4c0-4ca9-8fb9-46472a7b9d5f', 104.03, pg_temp.t('2026-11-16 15:09:00.028'), 'ACH', 'ACH 871589', NULL, pg_temp.t('2026-11-16 15:09:00.028')),
('771029ec-1041-44e6-a478-5b555525d083', '90f6cd1f-23ad-4b72-a3ba-c7327d96ef7a', 164.17, pg_temp.t('2026-11-19 12:52:00.030'), 'CARD', 'AP373828', NULL, pg_temp.t('2026-11-19 12:52:00.051')),
('7b92f362-d9d8-4529-93dd-69ec5017bc15', '232920dd-89c7-419b-a50c-fef461a310f6', 470.59, pg_temp.t('2026-11-19 16:17:00.034'), 'CASH', NULL, NULL, pg_temp.t('2026-11-19 16:17:00.046')),
('066d9675-ec21-486f-b010-8bc0ef6dfcfe', '55a506c3-ce3c-43c5-991e-bde505b30b3a', 2468.82, pg_temp.t('2026-11-19 18:08:00.021'), 'CHECK', 'CK 19467', NULL, pg_temp.t('2026-11-19 18:08:00.021')),
('8040c8c6-b4f9-40a8-a5fe-91efd83b4662', '00f77f96-b07b-4b6f-bf30-7d2d66da41fb', 229.44, pg_temp.t('2026-11-19 19:44:00.028'), 'CARD', 'AP682266', NULL, pg_temp.t('2026-11-19 19:44:00.039')),
('f37f7870-81b9-4c88-b23c-29316eabd585', '925e0dd9-2791-4270-8346-9a05d9313682', 50.32, pg_temp.t('2026-11-20 15:25:00.022'), 'CHECK', 'CK 25825', NULL, pg_temp.t('2026-11-20 15:25:00.022')),
('195e5a7a-b68c-4376-abd7-b8b44bb7ce26', '9c4cde19-3de2-417e-a5fd-aa81a32133ce', 899.6, pg_temp.t('2026-11-20 19:05:00.019'), 'ACH', 'ACH 378722', NULL, pg_temp.t('2026-11-20 19:05:00.019')),
('5c666693-f757-47d7-8606-87384edb8252', '67e5d26d-e64b-44b7-997a-aa78f5fb0180', 4403.83, pg_temp.t('2026-11-23 15:15:00.027'), 'ACH', 'ACH 310532', NULL, pg_temp.t('2026-11-23 15:15:00.027')),
('7ab3963c-b423-45c6-86e4-1cf7f2e5b06e', 'e78e8845-484e-4d9d-abfa-95904be2d736', 2794.14, pg_temp.t('2026-11-23 20:56:00.018'), 'ACH', 'ACH 270452', NULL, pg_temp.t('2026-11-23 20:56:00.018')),
('4d8a486d-11c5-489f-9ead-f1e6f311b9e5', '3cbd4a34-cdd4-436c-b16b-c33a5be726df', 49.35, pg_temp.t('2026-11-25 18:07:00.021'), 'ACH', 'ACH 848631', NULL, pg_temp.t('2026-11-25 18:07:00.021')),
('fd4c8b35-65b9-4e1f-8455-2b505ea2c557', '2b9027a7-f84c-4755-bbcb-efce7ab04bc8', 49.67, pg_temp.t('2026-11-26 14:05:00.023'), 'CASH', NULL, NULL, pg_temp.t('2026-11-26 14:05:00.034')),
('83121b04-c70a-4ab3-b6ee-9523ac0cc5de', '7eb2c4cf-c7bc-4b6c-8778-a2b4c15cdef0', 79.44, pg_temp.t('2026-11-26 17:31:00.031'), 'CARD', 'AP509468', NULL, pg_temp.t('2026-11-26 17:31:00.047')),
('468b6536-e79c-4b4f-8646-67c7e09bb7e1', '9214cd2d-07df-461e-8765-b007c84f21b7', 182.31, pg_temp.t('2026-11-26 20:48:00.032'), 'CARD', 'AP823892', NULL, pg_temp.t('2026-11-26 20:48:00.046')),
('8b2f7be9-119d-4ffa-bbee-37a5ccf225e8', '184835c2-5e67-40d1-8618-3968cec5d1a6', 772.67, pg_temp.t('2026-11-27 16:06:00.025'), 'ACH', 'ACH 725834', NULL, pg_temp.t('2026-11-27 16:06:00.025')),
('4f1790be-688b-4230-a7c8-eaa74998a541', '23df793f-9bc9-4cb3-93c8-271bcd2a4a26', 166.23, pg_temp.t('2026-11-30 20:47:00.022'), 'ACH', 'ACH 314306', NULL, pg_temp.t('2026-11-30 20:47:00.022')),
('c2aca129-c43a-492b-8aa3-7919e29dbd86', 'bc7b7e05-e383-418a-924a-89f1861f9e46', 477.96, pg_temp.t('2026-11-30 20:57:00.021'), 'CHECK', 'CK 40160', NULL, pg_temp.t('2026-11-30 20:57:00.021'));
$cb_body$;
  
  INSERT INTO "AppSetting" (key, value, "updatedAt") VALUES ('datapack.core-business.part-21', jsonb_build_object('loadedAt', now(), 'shiftDays', (SELECT n FROM cb_cfg), 'ledger', pg_temp.ledger_on(), 'generatedFor', '2026-11-30', 'rows', 7283), now());
END $cb_pack$;

COMMIT;
