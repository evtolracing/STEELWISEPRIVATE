-- Visitor pre-registration lookups (2026-12-06, finding E-003): the two links from a pre-registration to its
-- contractor company and worker had no index, so removing or looking up a company or worker read the whole table.
-- Adds the two indexes. No data changes. Safe to run again.

CREATE INDEX IF NOT EXISTS "ContractorInvitation_companyId_idx" ON "ContractorInvitation"("companyId");
CREATE INDEX IF NOT EXISTS "ContractorInvitation_workerId_idx" ON "ContractorInvitation"("workerId");
