-- "Location", not "branch" (Eli, 2026-12-08: Alro uses the term location). Wording only.
-- The screens, messages, reports and assistant now say location. This update changes the few words that are kept as
-- data rather than in the code: the built-in role's display name and the demonstration records' text.
-- No table, column, code value or permission changes: the role keeps its code BRANCH_MANAGER and its grants.
-- Only rows that still hold the exact old wording are touched, so a name the owner has already changed is left alone,
-- and running it again changes nothing.

-- 1. The built-in role shown on the Roles and Users screens.
UPDATE "Role" SET "displayName" = 'Location Manager', "updatedAt" = CURRENT_TIMESTAMP
 WHERE "name" = 'BRANCH_MANAGER' AND "displayName" = 'Branch Manager';

-- 2. Job title of the demonstration managers (core business data pack).
UPDATE "User" SET "title" = 'Location Manager' WHERE "title" = 'Branch Manager';

-- 3. Carrier of the demonstration transfers between locations (core business data pack).
UPDATE "StockTransfer" SET "carrier" = 'Location truck' WHERE "carrier" = 'Branch truck';

-- 4. Demonstration safety corrective actions (safety data pack).
UPDATE "SafetyCorrectiveAction" SET "title" = 'Roll out annual forklift recertification calendar for all five locations'
 WHERE "title" = 'Roll out annual forklift recertification calendar for all five branches';
UPDATE "SafetyCorrectiveAction" SET "description" = 'Quarterly safety review: two locations had operators past their 3-year evaluation. Build one calendar and assign evaluators.'
 WHERE "description" = 'Quarterly safety review: two branches had operators past their 3-year evaluation. Build one calendar and assign evaluators.';
UPDATE "SafetyCorrectiveAction" SET "description" = 'After the CR-02 pendant near miss: make pendant switch checks a scored item at every location.'
 WHERE "description" = 'After the CR-02 pendant near miss: make pendant switch checks a scored item at every branch.';

-- 5. Demonstration supplier corrective action (supplier quality data pack).
UPDATE "CarAction" SET "description" = 'Train receivers at every location on the revised check and record the sign-off.'
 WHERE "description" = 'Train receivers at every branch on the revised check and record the sign-off.';
UPDATE "EightDStep" SET "summary" = 'Receiving instruction updated and in use at every location. Supplier corrective action issued to the mill.'
 WHERE "summary" = 'Receiving instruction updated and in use at every branch. Supplier corrective action issued to the mill.';
