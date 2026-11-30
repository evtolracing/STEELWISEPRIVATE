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

COMMIT;
