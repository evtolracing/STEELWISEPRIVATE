// Go-live gap pass (2026-12-07): brings findings.json up to date with what this branch built and with findings
// that had gone stale. A status is changed only where a check that was run in that session shows it; the check
// is named. Safe to run again. No finding is removed.
//   node qa/tools/golive-findings.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const FILE = path.join(root, 'qa/enterprise-excellence/findings.json');
const reg = JSON.parse(fs.readFileSync(FILE, 'utf8'));
const FIXED = 'VERIFIED FIXED'; const WIP = 'IN PROGRESS'; const UNVERIFIED = 'FIXED — NOT VERIFIED';
const ALLOWED = new Set([FIXED, UNVERIFIED, WIP, 'BLOCKED', 'DEFERRED WITH APPROVAL', 'REQUIRES BUSINESS DECISION', 'ACCEPTED RISK WITH APPROVAL', 'NOT APPLICABLE']);
const reach = JSON.parse(fs.readFileSync(path.join(root, 'qa/enterprise-excellence/progress.json'), 'utf8')).testReach || {};
const ceilings = JSON.parse(fs.readFileSync(path.join(root, 'qa/ui-audit-ceilings.json'), 'utf8'));

const WHEN = 'Go-live gap pass, 2026-12-07:';
const PROMISE = 'src/backend/test/promise.test.js (10 tests); qa/sim/security.mjs "Ship-date promise: answered by the server from the saved rule" (17 checks)';
const SERVER = `${WHEN} the ship date is now worked out on the server (POST /api/ecom/promise/evaluate, lib/promise.js) from the branch's saved cut-off rule and the server's clock in the branch's time zone. The browser holds no rules and no "mock" switch. A branch whose rule was never saved promises nothing.`;

const dispositions = {
  'X-007': { status: FIXED, statusNote: `${SERVER} Cut-off times and the branch comparison were moved to the server on 2026-11-22; split shipments were removed. A clerk's choice of a branch other than the suggested one is written to the audit log (POST /api/ecom/fulfillment-overrides).`, verification: `${PROMISE}; qa/tools/api-contract.mjs --strict (no screen call without a server route).` },
  'U-041': { status: FIXED, statusNote: SERVER, verification: PROMISE },
  'U-008': { status: FIXED, statusNote: `${SERVER} The Sales Rep delivery preview asks the same route; its notice still says the estimate does not read live stock or shop load.`, verification: PROMISE },
  'V-031': { status: FIXED, statusNote: `${WHEN} the top bar chip reads the branches the store sells from and each one's saved cut-off rule from the server (contexts/CustomerSessionContext.jsx, /api/ecom/branches). No fixed list remains.`, verification: `src/backend/test/cutoffRules.test.js; ${PROMISE}` },
  'S-010': { statusNote: `${SERVER} What is still accepted as a risk: the date is judged from the cut-off rule and the calendar only. Stock on hand and machine load are not read; a large or heavily processed order turns the answer into a caution with the reason.`, verification: PROMISE },
  'D-024': { status: FIXED, statusNote: `${WHEN} stale. One stock list is in use (B-009). Of the five screen services named, the cut-off rules, branch comparison, customer lookup and override services call the server, and the split shipment service was deleted.`, verification: 'qa/tools/api-contract.mjs --strict (0 of 287 screen calls without a server route); qa/tools/screen-audit.mjs (no screen shows sample data).' },
  'V-011': { status: FIXED, statusNote: `${WHEN} stale. The four sample screens were replaced by real ones and the screen measurement finds no hard-to-read text.`, verification: `qa/tools/ui-audit-gate.cjs against qa/ui-audit-ceilings.json (hardToReadTexts ${ceilings.hardToReadTexts}, ${ceilings.screensMeasured} screens measured).` },
  'H-014': { status: FIXED, statusNote: `${WHEN} the supplier partner routes that are not built answer 501 with code NOT_AVAILABLE instead of 500. The supplier shipping notice itself is still not built; that is a scope choice, not a defect.`, verification: 'qa/sim/phase4-integration.mjs "a part that is not built" (501 NOT_AVAILABLE); the full gate log shows no 500 from /api/v1/partner/supplier.' },
  'B-019': { status: UNVERIFIED, statusNote: `${WHEN} the host schedule is now in vercel.json: once a day at 09:17 UTC it calls /api/internal/tasks/run. Once a day is the tightest schedule every hosting plan accepts; on a paid plan it can be tightened to every 5 minutes with SCHEDULE_LATE_MINUTES set to match. The "run is late" check allows 26 hours by default. Still the owner's: set CRON_SECRET on the host. Until then the address answers 503 and nothing is lost (events are sent right after each action). NOT VERIFIED on the live host.`, verification: 'src/backend/test/hostSchedule.test.js (3 tests); qa/sim/phase10/g6-integrations.mjs "the scheduled run is on time".' },
  'B-016': { status: WIP, statusNote: `${WHEN} qa/sim/route-reach.mjs (66 checks) gives routes that change data and had never been seen to succeed their first success-path test, with the record read back: tax rates, processing recipes, work centers and their kinds, store settings and listings, web order hold and reject, jobs through the second address, shifts, freight carriers, demand suggestions, assets, tag reprints. Routes that change data and no run has seen succeed went from 132 to 107. Measured from the server logs of the full gate: ${reach.changingRoutesWithSuccess} of ${reach.changingRoutes} routes that change data answered with success at least once (${reach.routesWithSuccess} of ${reach.routes} of all routes).`, verification: 'qa/sim/route-reach.mjs, a step of the gate; qa/tools/exercised.mjs.' },
  'AA-007': { statusNote: `${WHEN} partly stale: a branch now holds its time zone (Location.timezone), and the ship-date promise and cut-off clock use it. The books still keep one business day for the whole company; that remains the accountant's decision with W-001.` },
};

const NOTE = 'Go-live gap pass of 2026-12-07. Applied to findings.json by qa/tools/golive-findings.mjs. A status is changed only where one is given. No finding is removed.';
fs.writeFileSync(path.join(root, 'qa/enterprise-excellence/golive-2026-12-07-dispositions.json'), `${JSON.stringify({ note: NOTE, dispositions }, null, 1)}\n`);
for (const [id, d] of Object.entries(dispositions)) {
  const f = reg.findings.find((x) => x.id === id);
  if (!f) { console.error(`missing ${id}`); process.exit(1); }
  // A note of an earlier run of this tool is replaced, so a second run with newer figures leaves one note.
  const kept = String(f.statusNote || '').split(` ${WHEN}`)[0].replace(new RegExp(`^${WHEN}.*$`), '');
  f.statusNote = [kept, d.statusNote].filter(Boolean).join(' ');
  if (d.status) f.status = d.status;
  if (d.verification) { const base = String(f.verification || '').split(' Go-live pass 2026-12-07: ')[0]; f.verification = [base, `Go-live pass 2026-12-07: ${d.verification}`].filter(Boolean).join(' '); }
}
const notAllowed = reg.findings.filter((f) => !ALLOWED.has(f.status));
fs.writeFileSync(FILE, `${JSON.stringify(reg, null, 1)}\n`);
const by = {}; for (const f of reg.findings) by[f.status] = (by[f.status] || 0) + 1;
console.log(`${Object.keys(dispositions).length} findings brought up to date; ${reg.findings.length} findings in all`);
console.log(JSON.stringify(by));
if (notAllowed.length) { console.error(`status not allowed: ${notAllowed.map((f) => `${f.id} (${f.status})`).join(', ')}`); process.exit(1); }
