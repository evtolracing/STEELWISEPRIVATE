// Production readiness, Phases 0 and 2 (2026-12-06): brings findings.json up to date with what was built between
// 2026-11-22 and 2026-12-06 and with the work of this branch. A status is changed only where a check that was run
// in that session shows it; the check is named. Safe to run again. No finding is removed.
//   node qa/tools/readiness-findings.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const FILE = path.join(root, 'qa/enterprise-excellence/findings.json');
const reg = JSON.parse(fs.readFileSync(FILE, 'utf8'));
const FIXED = 'VERIFIED FIXED'; const RBD = 'REQUIRES BUSINESS DECISION'; const WIP = 'IN PROGRESS';
const ALLOWED = new Set([FIXED, 'FIXED — NOT VERIFIED', WIP, 'BLOCKED', 'DEFERRED WITH APPROVAL', RBD, 'ACCEPTED RISK WITH APPROVAL', 'NOT APPLICABLE']);
const reach = JSON.parse(fs.readFileSync(path.join(root, 'qa/enterprise-excellence/progress.json'), 'utf8')).testReach || {};
const audit = JSON.parse(fs.readFileSync(path.join(root, 'qa/.screen-audit.json'), 'utf8'));
const verdicts = {}; for (const r of audit.rows) verdicts[r.verdict] = (verdicts[r.verdict] || 0) + 1;
const notReal = audit.rows.filter((r) => !['REAL', 'STATIC'].includes(r.verdict)).length;

const WHEN = 'Readiness re-baseline, 2026-12-06:';
const AUDIT = `qa/tools/screen-audit.mjs (${verdicts.REAL} screens read real records, ${verdicts.STATIC || 0} hold no data, ${notReal} show sample or made-up data)`;
const LIVE = `${WHEN} built on real records in the pull requests merged between 2026-11-22 and 2026-12-01. No screen is a sample any longer, and the manual no longer flags any chapter as one.`;
const WALK = (file, n) => `${file} (${n} checks, on the fixture database with the module data packs)`;
const SAFETY = WALK('qa/sim/ui-safety.cjs', 57); const PEOPLE = WALK('qa/sim/ui-people-assets.cjs', 11); const EXEC = WALK('qa/sim/ui-exec-cq.cjs', 7);
const SUPPLIER = WALK('qa/sim/ui-supplier-quality.cjs', 127); const PRODQ = WALK('qa/sim/ui-production-quality.cjs', 73); const FREIGHT = WALK('qa/sim/ui-freight-sim.cjs', 95);
const CONTRACT = 'qa/tools/api-contract.mjs --strict (screen calls with no server route: 0 of 287; it now reads the routes from the running server and is a step of the gate and of the nightly run)';
const MANUAL = 'qa/tools/phase12-manual.mjs (48 chapters, 166 checks); qa/sim/phase12-ui.cjs "No chapter of the manual calls a live screen a sample"';

const dispositions = {
  'X-001': { status: FIXED, statusNote: `${LIVE} Safety: incidents, inspections, permits, training, observations, corrective actions and stop work are entered, saved and read back.`, verification: `${SAFETY}; ${AUDIT}.` },
  'X-002': { status: FIXED, statusNote: `${LIVE} Maintenance, training, contractors and visitors, customer quality, the executive screens and the quality dashboard are operated by the walk-throughs. Test entry and the provenance lookup are covered by the screen audit and by the check that opens every screen, not by a walk-through of their own.`, verification: `${PEOPLE}; ${EXEC}; ${PRODQ}; ${SUPPLIER} (claims inbox and CAR); ${AUDIT}.` },
  'I-011': { status: FIXED, statusNote: `${LIVE} Suppliers, inbound receiving, IQC inspections, nonconformances, SCARs and scorecards read and write the server. The walk-through now receives its own stock when fewer than three receipts are waiting, so it runs on the nightly data (daily ticket D-009).`, verification: `${SUPPLIER}.` },
  'M-011': { status: FIXED, statusNote: `${LIVE} The production quality screens and the bills of material read real records; the old BOM sample file is deleted.`, verification: `${PRODQ}; qa/sim/phase9-ui.cjs "the old bills of material address opens the real recipes screen"; ${AUDIT}.` },
  'X-009': { status: FIXED, statusNote: `${LIVE} The sample-screen component and 44 screen files that nothing reached are deleted on this branch.`, verification: `${AUDIT}.` },
  'X-008': { status: FIXED, statusNote: `${WHEN} removed. No will-call screen remains in the router, and the unused will-call service on the server is deleted on this branch. Counter sales are the one Counter screen on /api/pos/quick-sale.`, verification: `${AUDIT}; ${CONTRACT}.` },
  'U-019': { status: FIXED, statusNote: LIVE, verification: `${SUPPLIER}.` },
  'U-029': { status: FIXED, statusNote: LIVE, verification: `${PRODQ}.` },
  'U-035': { status: FIXED, statusNote: `${LIVE} Freight comparison, route, simulation and the digital twin work from real shipments. Live carrier rates and tracking are still not connected (N-026) and the screens say so.`, verification: `${FREIGHT}.` },
  'U-037': { status: FIXED, statusNote: LIVE, verification: `${SAFETY}; ${PEOPLE}; ${EXEC}; ${AUDIT}.` },
  'U-040': { status: FIXED, statusNote: `${LIVE} The menu lists no sample screen.`, verification: `${AUDIT}.` },
  'D-020': { status: FIXED, statusNote: `${WHEN} no call written in a screen is without a server route. The API clients that called routes which never existed (QA/QC, fabrication, logistics, heats, pricing) and the screens that used them were unreachable and are deleted.`, verification: `${CONTRACT}.` },
  'U-004': { status: FIXED, statusNote: `${WHEN} see D-020: no screen calls a route that does not exist.`, verification: `${CONTRACT}.` },
  'D-036': { status: FIXED, statusNote: `${WHEN} the Order Hub pages are deleted; old links open RFQs and Quotes. The Sales Dashboard counts from the database (S-012).`, verification: `${CONTRACT}; lint and the production build of the frontend.` },
  'E-011': { status: FIXED, statusNote: `${WHEN} the major upgrades were made on this branch (uuid 14, react-router-dom 7, vite 8) and nine packages that nothing imports were removed. npm audit reports 0 known vulnerabilities in the backend and in the frontend, development packages included. The full gate found one fault caused by the upgrade (icons imported one file at a time arrived as objects and the Shop Floor stayed blank); it is fixed and a lint rule refuses that form of import.`, verification: 'npm audit in src/backend and src/frontend (0 and 0); the full gate (qa/tools/run-gates.sh); src/frontend/eslint.config.js no-restricted-imports.' },
  'B-009': { status: FIXED, statusNote: `${WHEN} one stock list and one order record are in use. The second stock list can no longer be read or written (every /api/v1/inventory route answers 410 and names the real route), no screen reads it, and the Order Hub screens are deleted. The counter workflow engine under /api/pos (a second way to make a counter sale, 58 routes, called by no screen) was retired on the owner's word of 2026-12-06: every address under /api/pos except quick-sale answers 410 RETIRED. The Order Hub API (contacts, RFQ, quotes and orders kept in server memory under /api/v1) is closed too: each route answers 410 RETIRED and names the real route (qa/sim/phase2-integrity.mjs, six checks). The unused tables stay in the database until the owner approves removing them (B-017); nothing reads or writes them.`, verification: 'qa/sim/phase6-inventory.mjs "410 retired, and it says where the real records are" and "the retired v1 stock writes change nothing" (106 of 106 scenarios in the gate); ' + CONTRACT + '.' },
  'I-012 (D-024)': { status: FIXED, statusNote: `${WHEN} see B-009: the Inventory menu, the stock screens and every stock route work on the one stock list. Dropping the unused RFID unit tables is a destructive database change and waits for the owner (B-017).`, verification: 'qa/sim/phase6-inventory.mjs; qa/sim/ui-inventory.cjs (36 checks).' },
  'M-018': { status: FIXED, statusNote: `${WHEN} the Time Tracking chapter says it is a report and nothing else; the Order Board chapter was read against the screen; the Shop Floor chapter, which still described Clock In, Report Issue, Edit Time and Complete Job, is rewritten from the screens. A check now refuses those words anywhere in the manual.`, verification: `${MANUAL}.` },
  'S-024': { status: FIXED, statusNote: `${WHEN} the chapters for supplier quality, contractors, training, production quality, safety, customer quality, maintenance and freight comparison are rewritten from the live screens; no chapter mentions contracts tabs, signatures or offline use.`, verification: `${MANUAL}.` },
  'AA-008': { status: FIXED, statusNote: `${WHEN} built since Phase 12: Admin, Locations adds, changes and switches off a branch, with the server refusing a branch that still has stock or open work.`, verification: 'qa/sim/ui-locations.cjs (40 checks, in the gate).' },
  'K-007': { status: WIP, statusNote: `${WHEN} the method is in place (actual cost per item; a receipt against a purchase order takes the cost of its line; every movement carries it; a movement of an item with no cost is held, never valued at zero). New on this branch: the stock list has a filter "On hand with no cost on file" with the count, and the item screen has Set cost, both only for the roles that may see cost. What is left is not code: someone enters the cost of the live stock that has none, which the filter now lists.`, verification: 'qa/sim/ui-inventory.cjs (13 checks named "cost:"); qa/sim/security.mjs "a sales login may not list stock by cost", "a manager gets stock on hand with no cost, and the true total", "an unknown cost filter is refused" (the first fails when the server check is taken out).' },
  'L-026': { status: WIP, statusNote: `${WHEN} owner's decision the same day: "use industry standard for now". Where a kind of work center has no hourly rate on file, a job's clocked time is costed at a standard shop rate (src/backend/src/lib/costing.js STANDARD_SHOP_RATES: saw 65, shear 75, plasma 110, laser 140 dollars an hour and so on; 75 for any other kind). The job cost and the order closeout mark that labor as an estimate and name the kinds; the job page and the closeout panel show it. A rate entered on the kind replaces the standard one at once. The standard figures are typical job-shop rates chosen by engineering, not the owner's and not from a published rate card. Still open: the owner's own rates, and overhead, which is not included.`, verification: 'src/backend/test/phase7Rules.test.js (rate choice and estimate flags); qa/sim/phase7-manufacturing.mjs (2 hours at the standard rate is 150 dollars and marked estimated; 120 dollars and not estimated once 60 an hour is on file).' },
  'B-016': { status: WIP, statusNote: `${WHEN} measured again from the server logs of the full gate: ${reach.changingRoutesWithSuccess} of ${reach.changingRoutes} routes that change data answered with success at least once (${reach.routesWithSuccess} of ${reach.routes} routes in all). On 2026-11-23 it was 217 of 372. The module walk-throughs (safety, people and assets, supplier, production and customer quality, executive, freight) run every night and are not yet steps of the gate, so the routes only they reach are not in this count.`, verification: 'qa/tools/exercised.mjs on the gate server logs; qa/enterprise-excellence/progress.json testReach.' },
};

const NOTE = 'Readiness re-baseline of 2026-12-06. Applied to findings.json by qa/tools/readiness-findings.mjs. A status is changed only where one is given. No finding is removed.';
fs.writeFileSync(path.join(root, 'qa/enterprise-excellence/readiness-2026-12-06-dispositions.json'), `${JSON.stringify({ note: NOTE, dispositions }, null, 1)}\n`);
for (const [id, d] of Object.entries(dispositions)) {
  const f = reg.findings.find((x) => x.id === id);
  if (!f) { console.error(`missing ${id}`); process.exit(1); }
  // A note of an earlier run of this tool is replaced, so a second run with newer figures leaves one note.
  const kept = String(f.statusNote || '').split(` ${WHEN}`)[0].replace(new RegExp(`^${WHEN}.*$`), '');
  f.statusNote = [kept, d.statusNote].filter(Boolean).join(' ');
  if (d.status) f.status = d.status;
  if (d.verification) { const base = String(f.verification || '').split(' Re-baseline 2026-12-06: ')[0]; f.verification = [base, `Re-baseline 2026-12-06: ${d.verification}`].filter(Boolean).join(' '); }
}
const notAllowed = reg.findings.filter((f) => !ALLOWED.has(f.status));
fs.writeFileSync(FILE, `${JSON.stringify(reg, null, 1)}\n`);
const by = {}; for (const f of reg.findings) by[f.status] = (by[f.status] || 0) + 1;
console.log(`${Object.keys(dispositions).length} findings brought up to date; ${reg.findings.length} findings in all`);
console.log(JSON.stringify(by));
if (notAllowed.length) { console.error(`status not allowed: ${notAllowed.map((f) => `${f.id} (${f.status})`).join(', ')}`); process.exit(1); }
