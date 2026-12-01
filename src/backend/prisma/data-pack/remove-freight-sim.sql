-- Takes the freight and simulation data pack out again (package freight-sim). Safe to run again.
-- Carrier choices the pack wrote are cleared. A pack carrier that someone has since chosen for a shipment is kept
-- (made inactive) so that shipment keeps its carrier; every other pack carrier is removed with its rates.
BEGIN;

UPDATE "Shipment"
SET "freightCarrierId" = NULL, "carrierName" = NULL, "freightCost" = NULL, "freightTransitDays" = NULL, "freightDistanceMiles" = NULL,
    "freightDistanceSource" = NULL, "freightAccessorials" = ARRAY[]::TEXT[], "freightQuote" = NULL, "freightQuotedAt" = NULL, "freightQuotedById" = NULL
WHERE "freightQuote" ->> 'source' = 'data-pack:freight-sim';

UPDATE "FreightCarrier" c SET "isActive" = false, "updatedAt" = now()
WHERE c."id" LIKE 'fs-carrier-%' AND c."isActive" AND EXISTS (SELECT 1 FROM "Shipment" s WHERE s."freightCarrierId" = c."id");

DELETE FROM "FreightCarrier" c
WHERE c."id" LIKE 'fs-carrier-%' AND NOT EXISTS (SELECT 1 FROM "Shipment" s WHERE s."freightCarrierId" = c."id");

DELETE FROM "SimulationScenario" WHERE "id" LIKE 'fs-scenario-%';

-- Branch map points the pack gave, if still exactly as given.
UPDATE "Location" l SET "lat" = NULL, "lng" = NULL, "updatedAt" = now()
FROM (VALUES ('PV', 42.6292, -84.7428), ('CT', 42.5546, -84.8197), ('L2', 42.7545, -84.5821), ('BC', 42.3313, -85.2177), ('JX', 42.2569, -84.3713))
  AS v(code, lat, lng)
WHERE l."code" = v.code AND l."lat" = v.lat AND l."lng" = v.lng;

COMMIT;
