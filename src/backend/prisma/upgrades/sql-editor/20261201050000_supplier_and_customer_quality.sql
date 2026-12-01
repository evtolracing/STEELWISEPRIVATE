-- STEELWISE database update for the Supabase SQL Editor.
-- Paste all of this into SQL Editor > New query and click Run.
-- It runs as one transaction: if anything fails, nothing changes.
-- Migrations already applied are skipped, so running it twice is safe.
-- Contains: 20261201050000_supplier_and_customer_quality

BEGIN;

CREATE TABLE IF NOT EXISTS "_prisma_migrations" (
    "id"                  VARCHAR(36) PRIMARY KEY NOT NULL,
    "checksum"            VARCHAR(64) NOT NULL,
    "finished_at"         TIMESTAMPTZ,
    "migration_name"      VARCHAR(255) NOT NULL,
    "logs"                TEXT,
    "rolled_back_at"      TIMESTAMPTZ,
    "started_at"          TIMESTAMPTZ NOT NULL DEFAULT now(),
    "applied_steps_count" INTEGER NOT NULL DEFAULT 0
);

-- 20261201050000_supplier_and_customer_quality
DO $m_4fdb494d$
BEGIN
  IF EXISTS (SELECT 1 FROM "_prisma_migrations" WHERE "migration_name" = '20261201050000_supplier_and_customer_quality' AND "finished_at" IS NOT NULL) THEN
    RAISE NOTICE 'Skipping 20261201050000_supplier_and_customer_quality (already applied)';
    RETURN;
  END IF;
  EXECUTE $body_4fdb494d$-- Supplier quality and customer quality (2026-12-01).
--
-- Thirteen new tables and nothing else: no existing table, column or row is changed or removed.
--
--   Supplier quality   SupplierProfile, SupplierContact, SupplierCertification, SupplierApprovalEvent,
--                      IncomingInspection, SupplierNonconformance, Scar, EightDStep, SupplierScorecard
--   Customer quality   CustomerClaim, CorrectiveActionRequest, CarClaimLink, CarAction (EightDStep is shared)
--
-- A supplier is the Organization (type MILL or DISTRIBUTOR) that purchase orders and heats already
-- point at, so no supplier is copied or renamed: every one of them gets a SupplierProfile row here,
-- with approval status PENDING until quality reviews it.
--
-- It can be run more than once: every statement checks first.

CREATE TABLE IF NOT EXISTS "SupplierProfile" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "approvalStatus" TEXT NOT NULL DEFAULT 'PENDING',
    "approvalDate" TIMESTAMP(3),
    "approvedById" TEXT,
    "approvalNotes" TEXT,
    "commodities" TEXT,
    "riskLevel" TEXT NOT NULL DEFAULT 'MEDIUM',
    "lastAuditDate" DATE,
    "nextAuditDate" DATE,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SupplierProfile_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "SupplierContact" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "title" TEXT,
    "department" TEXT NOT NULL DEFAULT 'QUALITY',
    "email" TEXT,
    "phone" TEXT,
    "isPrimary" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SupplierContact_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "SupplierCertification" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "certType" TEXT NOT NULL,
    "certNumber" TEXT,
    "issuedBy" TEXT,
    "issueDate" DATE,
    "expiryDate" DATE,
    "documentId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SupplierCertification_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "SupplierApprovalEvent" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "fromStatus" TEXT,
    "toStatus" TEXT NOT NULL,
    "reason" TEXT,
    "changedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SupplierApprovalEvent_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "IncomingInspection" (
    "id" TEXT NOT NULL,
    "inspectionNumber" TEXT NOT NULL,
    "supplierId" TEXT NOT NULL,
    "receiptMovementId" TEXT,
    "coilId" TEXT,
    "heatId" TEXT,
    "gradeId" TEXT,
    "orderId" TEXT,
    "orderLineId" TEXT,
    "locationId" TEXT,
    "samplingPlan" TEXT NOT NULL DEFAULT 'AQL_1_0',
    "lotQty" DECIMAL(18,4) NOT NULL,
    "unit" TEXT NOT NULL DEFAULT 'LB',
    "lotPieces" INTEGER NOT NULL DEFAULT 1,
    "sampleSize" INTEGER NOT NULL DEFAULT 1,
    "measurements" JSONB NOT NULL DEFAULT '[]',
    "mtrChecked" BOOLEAN NOT NULL DEFAULT false,
    "mtrMatches" BOOLEAN,
    "mtrNotes" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "notes" TEXT,
    "inspectedById" TEXT,
    "inspectedAt" TIMESTAMP(3),
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "IncomingInspection_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "SupplierNonconformance" (
    "id" TEXT NOT NULL,
    "sncNumber" TEXT NOT NULL,
    "supplierId" TEXT NOT NULL,
    "inspectionId" TEXT,
    "coilId" TEXT,
    "heatId" TEXT,
    "orderId" TEXT,
    "locationId" TEXT,
    "defectType" TEXT NOT NULL,
    "severity" TEXT NOT NULL DEFAULT 'MAJOR',
    "description" TEXT NOT NULL,
    "qtyAffected" DECIMAL(18,4) NOT NULL,
    "unit" TEXT NOT NULL DEFAULT 'LB',
    "costImpact" DECIMAL(18,2),
    "disposition" TEXT NOT NULL DEFAULT 'PENDING',
    "dispositionNotes" TEXT,
    "dispositionById" TEXT,
    "dispositionAt" TIMESTAMP(3),
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "qcHoldId" TEXT,
    "closedAt" TIMESTAMP(3),
    "closedById" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SupplierNonconformance_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "Scar" (
    "id" TEXT NOT NULL,
    "scarNumber" TEXT NOT NULL,
    "supplierId" TEXT NOT NULL,
    "nonconformanceId" TEXT,
    "title" TEXT NOT NULL,
    "problemStatement" TEXT NOT NULL,
    "severity" TEXT NOT NULL DEFAULT 'MAJOR',
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "ownerId" TEXT,
    "issuedAt" TIMESTAMP(3),
    "responseDueDate" DATE,
    "supplierRespondedAt" TIMESTAMP(3),
    "supplierResponse" TEXT,
    "supplierContactName" TEXT,
    "effectivenessDueDate" DATE,
    "effectivenessAt" TIMESTAMP(3),
    "effectivenessResult" TEXT,
    "effectivenessNotes" TEXT,
    "closedAt" TIMESTAMP(3),
    "closedById" TEXT,
    "cancelReason" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Scar_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "EightDStep" (
    "id" TEXT NOT NULL,
    "scarId" TEXT,
    "carId" TEXT,
    "step" INTEGER NOT NULL,
    "summary" TEXT,
    "dueDate" DATE,
    "completedAt" TIMESTAMP(3),
    "completedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EightDStep_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "SupplierScorecard" (
    "id" TEXT NOT NULL,
    "supplierId" TEXT NOT NULL,
    "periodStart" DATE NOT NULL,
    "lotsInspected" INTEGER NOT NULL DEFAULT 0,
    "lotsRejected" INTEGER NOT NULL DEFAULT 0,
    "qtyReceivedLb" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "qtyRejectedLb" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "ppm" DECIMAL(12,2),
    "rejectionRatePct" DECIMAL(7,2),
    "deliveries" INTEGER NOT NULL DEFAULT 0,
    "onTimeDeliveries" INTEGER NOT NULL DEFAULT 0,
    "onTimePct" DECIMAL(7,2),
    "scarsDue" INTEGER NOT NULL DEFAULT 0,
    "scarsOnTime" INTEGER NOT NULL DEFAULT 0,
    "scarResponsePct" DECIMAL(7,2),
    "qualityScore" DECIMAL(7,2),
    "deliveryScore" DECIMAL(7,2),
    "responsivenessScore" DECIMAL(7,2),
    "weightedScore" DECIMAL(7,2) NOT NULL,
    "grade" TEXT NOT NULL,
    "computedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SupplierScorecard_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "CustomerClaim" (
    "id" TEXT NOT NULL,
    "claimNumber" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "orderId" TEXT,
    "invoiceId" TEXT,
    "shipmentId" TEXT,
    "coilId" TEXT,
    "heatId" TEXT,
    "locationId" TEXT,
    "defectType" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "qtyAffected" DECIMAL(18,4) NOT NULL,
    "unit" TEXT NOT NULL DEFAULT 'LB',
    "claimedAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "approvedAmount" DECIMAL(18,2),
    "priority" TEXT NOT NULL DEFAULT 'NORMAL',
    "status" TEXT NOT NULL DEFAULT 'TRIAGE',
    "contactName" TEXT,
    "contactEmail" TEXT,
    "contactPhone" TEXT,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "assignedToId" TEXT,
    "investigationNotes" TEXT,
    "decision" TEXT,
    "decisionNotes" TEXT,
    "decisionById" TEXT,
    "decisionAt" TIMESTAMP(3),
    "returnOrderId" TEXT,
    "closedAt" TIMESTAMP(3),
    "closedById" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CustomerClaim_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "CorrectiveActionRequest" (
    "id" TEXT NOT NULL,
    "carNumber" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'CUSTOMER_CLAIM',
    "problemStatement" TEXT NOT NULL,
    "rootCauseCategory" TEXT,
    "rootCause" TEXT,
    "containment" TEXT,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "ownerId" TEXT,
    "locationId" TEXT,
    "dueDate" DATE,
    "verificationNotes" TEXT,
    "verificationResult" TEXT,
    "verifiedById" TEXT,
    "verifiedAt" TIMESTAMP(3),
    "scarId" TEXT,
    "closedAt" TIMESTAMP(3),
    "closedById" TEXT,
    "cancelReason" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CorrectiveActionRequest_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "CarClaimLink" (
    "carId" TEXT NOT NULL,
    "claimId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CarClaimLink_pkey" PRIMARY KEY ("carId","claimId")
);

CREATE TABLE IF NOT EXISTS "CarAction" (
    "id" TEXT NOT NULL,
    "carId" TEXT NOT NULL,
    "actionType" TEXT NOT NULL DEFAULT 'CORRECTIVE',
    "description" TEXT NOT NULL,
    "ownerId" TEXT,
    "dueDate" DATE,
    "completedAt" TIMESTAMP(3),
    "completedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CarAction_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "SupplierProfile_organizationId_key" ON "SupplierProfile"("organizationId");

CREATE INDEX IF NOT EXISTS "SupplierProfile_approvalStatus_idx" ON "SupplierProfile"("approvalStatus");

CREATE INDEX IF NOT EXISTS "SupplierContact_organizationId_idx" ON "SupplierContact"("organizationId");

CREATE INDEX IF NOT EXISTS "SupplierCertification_organizationId_idx" ON "SupplierCertification"("organizationId");

CREATE INDEX IF NOT EXISTS "SupplierCertification_expiryDate_idx" ON "SupplierCertification"("expiryDate");

CREATE INDEX IF NOT EXISTS "SupplierApprovalEvent_organizationId_idx" ON "SupplierApprovalEvent"("organizationId");

CREATE UNIQUE INDEX IF NOT EXISTS "IncomingInspection_inspectionNumber_key" ON "IncomingInspection"("inspectionNumber");

CREATE UNIQUE INDEX IF NOT EXISTS "IncomingInspection_receiptMovementId_key" ON "IncomingInspection"("receiptMovementId");

CREATE INDEX IF NOT EXISTS "IncomingInspection_supplierId_idx" ON "IncomingInspection"("supplierId");

CREATE INDEX IF NOT EXISTS "IncomingInspection_coilId_idx" ON "IncomingInspection"("coilId");

CREATE INDEX IF NOT EXISTS "IncomingInspection_heatId_idx" ON "IncomingInspection"("heatId");

CREATE INDEX IF NOT EXISTS "IncomingInspection_orderId_idx" ON "IncomingInspection"("orderId");

CREATE INDEX IF NOT EXISTS "IncomingInspection_locationId_idx" ON "IncomingInspection"("locationId");

CREATE INDEX IF NOT EXISTS "IncomingInspection_status_idx" ON "IncomingInspection"("status");

CREATE INDEX IF NOT EXISTS "IncomingInspection_inspectedAt_idx" ON "IncomingInspection"("inspectedAt");

CREATE UNIQUE INDEX IF NOT EXISTS "SupplierNonconformance_sncNumber_key" ON "SupplierNonconformance"("sncNumber");

CREATE INDEX IF NOT EXISTS "SupplierNonconformance_supplierId_idx" ON "SupplierNonconformance"("supplierId");

CREATE INDEX IF NOT EXISTS "SupplierNonconformance_inspectionId_idx" ON "SupplierNonconformance"("inspectionId");

CREATE INDEX IF NOT EXISTS "SupplierNonconformance_coilId_idx" ON "SupplierNonconformance"("coilId");

CREATE INDEX IF NOT EXISTS "SupplierNonconformance_locationId_idx" ON "SupplierNonconformance"("locationId");

CREATE INDEX IF NOT EXISTS "SupplierNonconformance_status_idx" ON "SupplierNonconformance"("status");

CREATE UNIQUE INDEX IF NOT EXISTS "Scar_scarNumber_key" ON "Scar"("scarNumber");

CREATE INDEX IF NOT EXISTS "Scar_supplierId_idx" ON "Scar"("supplierId");

CREATE INDEX IF NOT EXISTS "Scar_nonconformanceId_idx" ON "Scar"("nonconformanceId");

CREATE INDEX IF NOT EXISTS "Scar_status_idx" ON "Scar"("status");

CREATE INDEX IF NOT EXISTS "Scar_responseDueDate_idx" ON "Scar"("responseDueDate");

CREATE UNIQUE INDEX IF NOT EXISTS "EightDStep_scarId_step_key" ON "EightDStep"("scarId", "step");

CREATE UNIQUE INDEX IF NOT EXISTS "EightDStep_carId_step_key" ON "EightDStep"("carId", "step");

CREATE INDEX IF NOT EXISTS "SupplierScorecard_periodStart_idx" ON "SupplierScorecard"("periodStart");

CREATE UNIQUE INDEX IF NOT EXISTS "SupplierScorecard_supplierId_periodStart_key" ON "SupplierScorecard"("supplierId", "periodStart");

CREATE UNIQUE INDEX IF NOT EXISTS "CustomerClaim_claimNumber_key" ON "CustomerClaim"("claimNumber");

CREATE INDEX IF NOT EXISTS "CustomerClaim_customerId_idx" ON "CustomerClaim"("customerId");

CREATE INDEX IF NOT EXISTS "CustomerClaim_orderId_idx" ON "CustomerClaim"("orderId");

CREATE INDEX IF NOT EXISTS "CustomerClaim_coilId_idx" ON "CustomerClaim"("coilId");

CREATE INDEX IF NOT EXISTS "CustomerClaim_heatId_idx" ON "CustomerClaim"("heatId");

CREATE INDEX IF NOT EXISTS "CustomerClaim_locationId_idx" ON "CustomerClaim"("locationId");

CREATE INDEX IF NOT EXISTS "CustomerClaim_status_idx" ON "CustomerClaim"("status");

CREATE UNIQUE INDEX IF NOT EXISTS "CorrectiveActionRequest_carNumber_key" ON "CorrectiveActionRequest"("carNumber");

CREATE INDEX IF NOT EXISTS "CorrectiveActionRequest_status_idx" ON "CorrectiveActionRequest"("status");

CREATE INDEX IF NOT EXISTS "CorrectiveActionRequest_scarId_idx" ON "CorrectiveActionRequest"("scarId");

CREATE INDEX IF NOT EXISTS "CorrectiveActionRequest_locationId_idx" ON "CorrectiveActionRequest"("locationId");

CREATE INDEX IF NOT EXISTS "CarClaimLink_claimId_idx" ON "CarClaimLink"("claimId");

CREATE INDEX IF NOT EXISTS "CarAction_carId_idx" ON "CarAction"("carId");

DO $fk$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'SupplierNonconformance_inspectionId_fkey') THEN ALTER TABLE "SupplierNonconformance" ADD CONSTRAINT "SupplierNonconformance_inspectionId_fkey" FOREIGN KEY ("inspectionId") REFERENCES "IncomingInspection"("id") ON DELETE SET NULL ON UPDATE CASCADE; END IF; END $fk$;

DO $fk$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Scar_nonconformanceId_fkey') THEN ALTER TABLE "Scar" ADD CONSTRAINT "Scar_nonconformanceId_fkey" FOREIGN KEY ("nonconformanceId") REFERENCES "SupplierNonconformance"("id") ON DELETE SET NULL ON UPDATE CASCADE; END IF; END $fk$;

DO $fk$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'EightDStep_scarId_fkey') THEN ALTER TABLE "EightDStep" ADD CONSTRAINT "EightDStep_scarId_fkey" FOREIGN KEY ("scarId") REFERENCES "Scar"("id") ON DELETE CASCADE ON UPDATE CASCADE; END IF; END $fk$;

DO $fk$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'EightDStep_carId_fkey') THEN ALTER TABLE "EightDStep" ADD CONSTRAINT "EightDStep_carId_fkey" FOREIGN KEY ("carId") REFERENCES "CorrectiveActionRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE; END IF; END $fk$;

DO $fk$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'CorrectiveActionRequest_scarId_fkey') THEN ALTER TABLE "CorrectiveActionRequest" ADD CONSTRAINT "CorrectiveActionRequest_scarId_fkey" FOREIGN KEY ("scarId") REFERENCES "Scar"("id") ON DELETE SET NULL ON UPDATE CASCADE; END IF; END $fk$;

DO $fk$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'CarClaimLink_carId_fkey') THEN ALTER TABLE "CarClaimLink" ADD CONSTRAINT "CarClaimLink_carId_fkey" FOREIGN KEY ("carId") REFERENCES "CorrectiveActionRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE; END IF; END $fk$;

DO $fk$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'CarClaimLink_claimId_fkey') THEN ALTER TABLE "CarClaimLink" ADD CONSTRAINT "CarClaimLink_claimId_fkey" FOREIGN KEY ("claimId") REFERENCES "CustomerClaim"("id") ON DELETE CASCADE ON UPDATE CASCADE; END IF; END $fk$;

DO $fk$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'CarAction_carId_fkey') THEN ALTER TABLE "CarAction" ADD CONSTRAINT "CarAction_carId_fkey" FOREIGN KEY ("carId") REFERENCES "CorrectiveActionRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE; END IF; END $fk$;

-- What a column may hold.
DO $quality_checks$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'SupplierProfile_approvalStatus_check') THEN
    ALTER TABLE "SupplierProfile" ADD CONSTRAINT "SupplierProfile_approvalStatus_check" CHECK ("approvalStatus" IN ('PENDING','APPROVED','CONDITIONAL','DISQUALIFIED'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'SupplierProfile_riskLevel_check') THEN
    ALTER TABLE "SupplierProfile" ADD CONSTRAINT "SupplierProfile_riskLevel_check" CHECK ("riskLevel" IN ('LOW','MEDIUM','HIGH'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'SupplierContact_department_check') THEN
    ALTER TABLE "SupplierContact" ADD CONSTRAINT "SupplierContact_department_check" CHECK ("department" IN ('QUALITY','SALES','LOGISTICS','ACCOUNTING','MANAGEMENT','OTHER'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'SupplierContact_name_check') THEN
    ALTER TABLE "SupplierContact" ADD CONSTRAINT "SupplierContact_name_check" CHECK (length(btrim("name")) > 0);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'SupplierCertification_certType_check') THEN
    ALTER TABLE "SupplierCertification" ADD CONSTRAINT "SupplierCertification_certType_check" CHECK (length(btrim("certType")) > 0);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'IncomingInspection_status_check') THEN
    ALTER TABLE "IncomingInspection" ADD CONSTRAINT "IncomingInspection_status_check" CHECK ("status" IN ('PENDING','IN_PROGRESS','PASSED','FAILED','CONDITIONAL'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'IncomingInspection_samplingPlan_check') THEN
    ALTER TABLE "IncomingInspection" ADD CONSTRAINT "IncomingInspection_samplingPlan_check" CHECK ("samplingPlan" IN ('FULL','AQL_1_0','AQL_2_5','FIRST_ARTICLE','SKIP_LOT'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'IncomingInspection_qty_check') THEN
    ALTER TABLE "IncomingInspection" ADD CONSTRAINT "IncomingInspection_qty_check" CHECK ("lotQty" > 0 AND "lotPieces" >= 1 AND "sampleSize" >= 0 AND "sampleSize" <= "lotPieces");
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'IncomingInspection_measurements_check') THEN
    ALTER TABLE "IncomingInspection" ADD CONSTRAINT "IncomingInspection_measurements_check" CHECK (jsonb_typeof("measurements") = 'array');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'IncomingInspection_done_check') THEN
    ALTER TABLE "IncomingInspection" ADD CONSTRAINT "IncomingInspection_done_check" CHECK (("status" IN ('PENDING','IN_PROGRESS')) = ("inspectedAt" IS NULL));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'SupplierNonconformance_defectType_check') THEN
    ALTER TABLE "SupplierNonconformance" ADD CONSTRAINT "SupplierNonconformance_defectType_check" CHECK ("defectType" IN ('DIMENSIONAL','CHEMISTRY','MECHANICAL','SURFACE','DOCUMENTATION','DAMAGE','WRONG_MATERIAL','OTHER'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'SupplierNonconformance_severity_check') THEN
    ALTER TABLE "SupplierNonconformance" ADD CONSTRAINT "SupplierNonconformance_severity_check" CHECK ("severity" IN ('MINOR','MAJOR','CRITICAL'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'SupplierNonconformance_disposition_check') THEN
    ALTER TABLE "SupplierNonconformance" ADD CONSTRAINT "SupplierNonconformance_disposition_check" CHECK ("disposition" IN ('PENDING','USE_AS_IS','RETURN_TO_VENDOR','SCRAP','REWORK'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'SupplierNonconformance_status_check') THEN
    ALTER TABLE "SupplierNonconformance" ADD CONSTRAINT "SupplierNonconformance_status_check" CHECK ("status" IN ('OPEN','DISPOSITIONED','CLOSED') AND (("status" = 'OPEN') = ("disposition" = 'PENDING')));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'SupplierNonconformance_qty_check') THEN
    ALTER TABLE "SupplierNonconformance" ADD CONSTRAINT "SupplierNonconformance_qty_check" CHECK ("qtyAffected" > 0 AND ("costImpact" IS NULL OR "costImpact" >= 0));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Scar_status_check') THEN
    ALTER TABLE "Scar" ADD CONSTRAINT "Scar_status_check" CHECK ("status" IN ('DRAFT','ISSUED','RESPONDED','VERIFYING','CLOSED','CANCELLED'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Scar_severity_check') THEN
    ALTER TABLE "Scar" ADD CONSTRAINT "Scar_severity_check" CHECK ("severity" IN ('MINOR','MAJOR','CRITICAL'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Scar_effectivenessResult_check') THEN
    ALTER TABLE "Scar" ADD CONSTRAINT "Scar_effectivenessResult_check" CHECK ("effectivenessResult" IS NULL OR "effectivenessResult" IN ('EFFECTIVE','NOT_EFFECTIVE'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Scar_closed_check') THEN
    ALTER TABLE "Scar" ADD CONSTRAINT "Scar_closed_check" CHECK ("status" <> 'CLOSED' OR ("closedAt" IS NOT NULL AND "effectivenessResult" = 'EFFECTIVE'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'EightDStep_step_check') THEN
    ALTER TABLE "EightDStep" ADD CONSTRAINT "EightDStep_step_check" CHECK ("step" BETWEEN 1 AND 8);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'EightDStep_parent_check') THEN
    ALTER TABLE "EightDStep" ADD CONSTRAINT "EightDStep_parent_check" CHECK (("scarId" IS NULL) <> ("carId" IS NULL));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'SupplierScorecard_grade_check') THEN
    ALTER TABLE "SupplierScorecard" ADD CONSTRAINT "SupplierScorecard_grade_check" CHECK ("grade" IN ('A','B','C','D','F'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'SupplierScorecard_period_check') THEN
    ALTER TABLE "SupplierScorecard" ADD CONSTRAINT "SupplierScorecard_period_check" CHECK ("periodStart" = date_trunc('month', "periodStart")::date);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'SupplierScorecard_score_check') THEN
    ALTER TABLE "SupplierScorecard" ADD CONSTRAINT "SupplierScorecard_score_check" CHECK ("weightedScore" BETWEEN 0 AND 100);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'CustomerClaim_status_check') THEN
    ALTER TABLE "CustomerClaim" ADD CONSTRAINT "CustomerClaim_status_check" CHECK ("status" IN ('TRIAGE','INVESTIGATING','ACCEPTED','REJECTED','CLOSED'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'CustomerClaim_decision_check') THEN
    ALTER TABLE "CustomerClaim" ADD CONSTRAINT "CustomerClaim_decision_check" CHECK ("decision" IS NULL OR "decision" IN ('ACCEPTED','REJECTED'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'CustomerClaim_decided_check') THEN
    ALTER TABLE "CustomerClaim" ADD CONSTRAINT "CustomerClaim_decided_check" CHECK ("status" NOT IN ('ACCEPTED','REJECTED') OR "decision" = "status");
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'CustomerClaim_defectType_check') THEN
    ALTER TABLE "CustomerClaim" ADD CONSTRAINT "CustomerClaim_defectType_check" CHECK ("defectType" IN ('DIMENSIONAL','SURFACE','CHEMISTRY','MECHANICAL','WRONG_MATERIAL','SHORT_SHIP','DAMAGE','DOCUMENTATION','LATE_DELIVERY','OTHER'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'CustomerClaim_priority_check') THEN
    ALTER TABLE "CustomerClaim" ADD CONSTRAINT "CustomerClaim_priority_check" CHECK ("priority" IN ('LOW','NORMAL','HIGH'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'CustomerClaim_amount_check') THEN
    ALTER TABLE "CustomerClaim" ADD CONSTRAINT "CustomerClaim_amount_check" CHECK ("qtyAffected" > 0 AND "claimedAmount" >= 0 AND ("approvedAmount" IS NULL OR "approvedAmount" >= 0));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'CorrectiveActionRequest_status_check') THEN
    ALTER TABLE "CorrectiveActionRequest" ADD CONSTRAINT "CorrectiveActionRequest_status_check" CHECK ("status" IN ('OPEN','IN_PROGRESS','VERIFICATION','CLOSED','CANCELLED'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'CorrectiveActionRequest_source_check') THEN
    ALTER TABLE "CorrectiveActionRequest" ADD CONSTRAINT "CorrectiveActionRequest_source_check" CHECK ("source" IN ('CUSTOMER_CLAIM','INTERNAL','AUDIT','SUPPLIER'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'CorrectiveActionRequest_rootCauseCategory_check') THEN
    ALTER TABLE "CorrectiveActionRequest" ADD CONSTRAINT "CorrectiveActionRequest_rootCauseCategory_check" CHECK ("rootCauseCategory" IS NULL OR "rootCauseCategory" IN ('MILL','PROCESSING','HANDLING','SHIPPING','ORDER_ENTRY','OTHER'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'CorrectiveActionRequest_verificationResult_check') THEN
    ALTER TABLE "CorrectiveActionRequest" ADD CONSTRAINT "CorrectiveActionRequest_verificationResult_check" CHECK ("verificationResult" IS NULL OR "verificationResult" IN ('EFFECTIVE','NOT_EFFECTIVE'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'CorrectiveActionRequest_closed_check') THEN
    ALTER TABLE "CorrectiveActionRequest" ADD CONSTRAINT "CorrectiveActionRequest_closed_check" CHECK ("status" <> 'CLOSED' OR ("closedAt" IS NOT NULL AND "verificationResult" = 'EFFECTIVE'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'CarAction_actionType_check') THEN
    ALTER TABLE "CarAction" ADD CONSTRAINT "CarAction_actionType_check" CHECK ("actionType" IN ('CONTAINMENT','CORRECTIVE','PREVENTIVE'));
  END IF;
END
$quality_checks$;

-- Every supplier already on file gets its quality record. Nothing is decided for them: the status is PENDING.
INSERT INTO "SupplierProfile" ("id", "organizationId", "approvalStatus", "riskLevel", "createdAt", "updatedAt")
SELECT gen_random_uuid()::text, o."id", 'PENDING', 'MEDIUM', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "Organization" o
WHERE o."type" IN ('MILL', 'DISTRIBUTOR')
ON CONFLICT ("organizationId") DO NOTHING;

-- The application's own role (update 17) reads and writes rows of these tables like any other.
DO $quality_grant$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'steelwise_runtime') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON "SupplierProfile", "SupplierContact", "SupplierCertification", "SupplierApprovalEvent", "IncomingInspection", "SupplierNonconformance", "Scar", "EightDStep", "SupplierScorecard", "CustomerClaim", "CorrectiveActionRequest", "CarClaimLink", "CarAction" TO steelwise_runtime;
  END IF;
END
$quality_grant$;
$body_4fdb494d$;
  INSERT INTO "_prisma_migrations" ("id", "checksum", "finished_at", "migration_name", "applied_steps_count")
  VALUES (gen_random_uuid()::text, '73fe3dbb01c76337823af7e4ead4018e2c761f2798304c0d2f258237c88cd3ea', now(), '20261201050000_supplier_and_customer_quality', 1);
END $m_4fdb494d$;

-- Row Level Security on every table (blocks Supabase's public API keys).
DO $rls$
DECLARE t record;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND NOT rowsecurity LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t.tablename);
  END LOOP;
END $rls$;

-- Let the app in on every table; keep Supabase's anon/authenticated out.
DO $app$
DECLARE t record;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' LOOP
    EXECUTE format('DROP POLICY IF EXISTS steelwise_app ON public.%I', t.tablename);
    EXECUTE format(
      'CREATE POLICY steelwise_app ON public.%I FOR ALL TO PUBLIC '
      'USING (current_user NOT IN (''anon'', ''authenticated'')) '
      'WITH CHECK (current_user NOT IN (''anon'', ''authenticated''))',
      t.tablename);
  END LOOP;
END $app$;

COMMIT;
