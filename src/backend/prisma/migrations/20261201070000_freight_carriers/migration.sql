-- Freight rating (2026-12-01): the carriers the business uses and the rate tables it keeps for them, so a shipment
-- can be priced with every carrier and the chosen carrier, cost and transit days stay on the shipment.
-- No carrier system is connected: these are the company's own contract and tariff figures, kept on Freight Comparison.
-- Safe to run again: every statement checks what is already there.

CREATE TABLE IF NOT EXISTS "FreightCarrier" (
  "id"            TEXT NOT NULL,
  "code"          TEXT NOT NULL,
  "name"          TEXT NOT NULL,
  "carrierType"   TEXT NOT NULL DEFAULT 'PARTNER',
  "scac"          TEXT,
  "contactName"   TEXT,
  "phone"         TEXT,
  "email"         TEXT,
  "maxWeightLb"   DECIMAL(12,2),
  "serviceStates" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "milesPerDay"   INTEGER NOT NULL DEFAULT 500,
  "handlingDays"  INTEGER NOT NULL DEFAULT 0,
  "isActive"      BOOLEAN NOT NULL DEFAULT true,
  "notes"         TEXT,
  "createdAt"     TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"     TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "FreightCarrier_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "FreightCarrier_type_check" CHECK ("carrierType" IN ('OWN_FLEET', 'LTL', 'FLATBED_TL', 'PARTNER')),
  CONSTRAINT "FreightCarrier_figures_check" CHECK ("milesPerDay" > 0 AND "handlingDays" >= 0 AND ("maxWeightLb" IS NULL OR "maxWeightLb" > 0))
);
CREATE UNIQUE INDEX IF NOT EXISTS "FreightCarrier_code_key" ON "FreightCarrier"("code");

CREATE TABLE IF NOT EXISTS "FreightCarrierRate" (
  "id"               TEXT NOT NULL,
  "carrierId"        TEXT NOT NULL,
  "name"             TEXT NOT NULL,
  "rateBasis"        TEXT NOT NULL DEFAULT 'PER_MILE',
  "originStates"     TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "destStates"       TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "minMiles"         DECIMAL(10,1),
  "maxMiles"         DECIMAL(10,1),
  "minWeightLb"      DECIMAL(12,2),
  "maxWeightLb"      DECIMAL(12,2),
  "ratePerMile"      DECIMAL(10,4),
  "ratePerCwt"       DECIMAL(10,4),
  "flatCharge"       DECIMAL(12,2),
  "minimumCharge"    DECIMAL(12,2) NOT NULL DEFAULT 0,
  "fuelSurchargePct" DECIMAL(6,2) NOT NULL DEFAULT 0,
  "stopFee"          DECIMAL(12,2) NOT NULL DEFAULT 0,
  "liftgateFee"      DECIMAL(12,2),
  "tarpFee"          DECIMAL(12,2),
  "oversizeFee"      DECIMAL(12,2),
  "residentialFee"   DECIMAL(12,2),
  "transitDays"      INTEGER,
  "effectiveFrom"    TIMESTAMP(3),
  "effectiveTo"      TIMESTAMP(3),
  "isActive"         BOOLEAN NOT NULL DEFAULT true,
  "createdAt"        TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"        TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "FreightCarrierRate_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "FreightCarrierRate_basis_check" CHECK ("rateBasis" IN ('PER_MILE', 'PER_CWT', 'FLAT')),
  CONSTRAINT "FreightCarrierRate_amounts_check" CHECK (
    COALESCE("ratePerMile", 0) >= 0 AND COALESCE("ratePerCwt", 0) >= 0 AND COALESCE("flatCharge", 0) >= 0 AND "minimumCharge" >= 0
    AND "fuelSurchargePct" >= 0 AND "fuelSurchargePct" <= 100 AND "stopFee" >= 0
    AND COALESCE("liftgateFee", 0) >= 0 AND COALESCE("tarpFee", 0) >= 0 AND COALESCE("oversizeFee", 0) >= 0 AND COALESCE("residentialFee", 0) >= 0
    AND ("transitDays" IS NULL OR "transitDays" > 0))
);
CREATE INDEX IF NOT EXISTS "FreightCarrierRate_carrierId_idx" ON "FreightCarrierRate"("carrierId");
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'FreightCarrierRate_carrierId_fkey') THEN
    ALTER TABLE "FreightCarrierRate" ADD CONSTRAINT "FreightCarrierRate_carrierId_fkey"
      FOREIGN KEY ("carrierId") REFERENCES "FreightCarrier"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

-- The carrier chosen for a shipment and what the rate tables said on that day.
ALTER TABLE "Shipment" ADD COLUMN IF NOT EXISTS "freightCarrierId"      TEXT;
ALTER TABLE "Shipment" ADD COLUMN IF NOT EXISTS "freightCost"           DECIMAL(12,2);
ALTER TABLE "Shipment" ADD COLUMN IF NOT EXISTS "freightTransitDays"    INTEGER;
ALTER TABLE "Shipment" ADD COLUMN IF NOT EXISTS "freightDistanceMiles"  DECIMAL(10,1);
ALTER TABLE "Shipment" ADD COLUMN IF NOT EXISTS "freightDistanceSource" TEXT;
ALTER TABLE "Shipment" ADD COLUMN IF NOT EXISTS "freightAccessorials"   TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "Shipment" ADD COLUMN IF NOT EXISTS "freightQuote"          JSONB;
ALTER TABLE "Shipment" ADD COLUMN IF NOT EXISTS "freightQuotedAt"       TIMESTAMP(3);
ALTER TABLE "Shipment" ADD COLUMN IF NOT EXISTS "freightQuotedById"     TEXT;
CREATE INDEX IF NOT EXISTS "Shipment_freightCarrierId_idx" ON "Shipment"("freightCarrierId");
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Shipment_freightCarrierId_fkey') THEN
    ALTER TABLE "Shipment" ADD CONSTRAINT "Shipment_freightCarrierId_fkey"
      FOREIGN KEY ("freightCarrierId") REFERENCES "FreightCarrier"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

-- A what-if scenario may be for one branch; empty means the whole company.
ALTER TABLE "SimulationScenario" ADD COLUMN IF NOT EXISTS "locationId" TEXT;
-- How far ahead the scenario looks, in days.
ALTER TABLE "SimulationScenario" ADD COLUMN IF NOT EXISTS "horizonDays" INTEGER NOT NULL DEFAULT 30;
