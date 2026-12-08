#!/usr/bin/env node
// The Safety and EHS screens, in a real browser on the QA server and QA database (safety module, 2026-12-01).
// Operates every screen through its buttons: report an incident and take it through triage, investigation,
// a corrective action (done, verified, closed) and close; schedule, fill in and fail an inspection, raise an
// action from its defect and resolve it; request a permit, sign it, start, suspend, resume and close it;
// record and follow up observations; assign and complete training; raise and clear a stop-work; ask the
// assistant; enter hours worked. Each page must show no sample, demo or mock wording and no console errors,
// and what was done must still be there after a reload.
//   node qa/sim/ui-safety.cjs --app http://localhost:5311 --api http://localhost:3311
const { chromium } = require('playwright');

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > -1 ? process.argv[i + 1] : d; };
const APP = arg('app', 'http://localhost:5311');
const API = arg('api', 'http://localhost:3311');
const PASSWORD = 'qa-password-1';
const FORBIDDEN = /\b(sample|demo|mock|mocked|test data|lorem|ipsum|placeholder|acme|example)\b/i;
let passed = 0;
const failed = [];
const check = (name, ok, detail = '') => { if (ok) passed += 1; else failed.push(`${name} ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`.slice(0, 500)); };
const pad = (n) => String(n).padStart(2, '0');
const localInput = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;

let current = null;
(async () => {
  const signIn = async (email) => fetch(`${API}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: PASSWORD }) }).then((r) => r.json());
  const call = async (who, method, url, body) => { const r = await fetch(API + url, { method, headers: { 'content-type': 'application/json', authorization: `Bearer ${who.token}` }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, body: await r.json().catch(() => null) }; };
  const owner = await signIn('qa-admin@qa.test');
  if (!owner.token) throw new Error('QA sign-in failed. Is the QA server running with the fixtures loaded?');
  const stamp = Date.now().toString(36).toUpperCase();
  const lookups = (await call(owner, 'GET', '/api/safety/lookups')).body;
  check('the lookups list branches and people', lookups?.branches?.length > 0 && lookups?.people?.length > 0, JSON.stringify(lookups).slice(0, 200));
  const me = lookups.people.find((p) => p.id === lookups.me.id);

  // ── Server rules the screens rely on ──
  const csr = await signIn('qa-csr@qa.test');
  if (csr.token) {
    const r = await call(csr, 'GET', '/api/safety/incidents');
    check('a login held to one branch reads only that branch\'s incidents', r.status === 200 && (r.body.data || []).every((i) => i.locationId === csr.user?.homeLocationId), `${r.status}`);
  }

  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1500, height: 950 } });
  await context.addInitScript(([t, u]) => { localStorage.setItem('token', t); if (u) localStorage.setItem('user', JSON.stringify(u)); localStorage.removeItem('sw.branchId'); }, [owner.token, owner.user]);
  const page = await context.newPage();
  current = page;
  const errors = []; globalThis.__errs = errors;
  page.on('pageerror', (e) => errors.push(`pageerror ${String(e)}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/status of (400|403|409)/.test(m.text())) errors.push(`console ${m.text()}`); });
  page.setDefaultTimeout(15000);

  const visit = async (path, waitText) => {
    await page.goto(`${APP}${path}`);
    if (waitText) await page.getByText(waitText, { exact: false }).first().waitFor().catch(() => {});
    await page.waitForLoadState('networkidle').catch(() => {});
  };
  const words = async (name) => {
    const text = await page.locator('body').innerText();
    const hit = text.match(FORBIDDEN);
    check(`${name}: no sample, demo or mock wording`, !hit, hit ? `found "${hit[0]}" near "${text.slice(Math.max(0, hit.index - 60), hit.index + 60).replace(/\n/g, ' ')}"` : '');
    return text;
  };
  const dialog = () => page.getByRole('dialog').last();
  const pick = async (scope, labelText, optionText) => {
    await scope.getByRole('combobox', { name: labelText }).first().click();
    await page.getByRole('option', { name: optionText }).first().click();
  };
  const field = (scope, labelText) => scope.getByLabel(labelText, { exact: false }).first();
  const press = (scope, name) => scope.getByRole('button', { name, exact: true }).first().click();
  const success = async () => page.locator('.MuiAlert-standardSuccess').first().innerText().catch(() => '');
  const settle = () => page.waitForLoadState('networkidle').catch(() => {});
  // Wait (up to 8 s) for a condition the screen or the server should reach after an action.
  const eventually = async (fn, ms = 8000) => { const end = Date.now() + ms; for (;;) { if (await fn().catch(() => false)) return true; if (Date.now() > end) return false; await page.waitForTimeout(250); } };
  // Press a dialog's button and wait for that dialog to go away (it stays open, with its error, if the save is refused).
  const submit = async (name, wait = 15000) => {
    const n = await page.getByRole('dialog').count();
    await press(dialog(), name);
    await page.waitForFunction((k) => document.querySelectorAll('[role=dialog]').length < k, n, { timeout: wait }).catch(() => {});
    await settle();
  };

  // ── Overview ──
  await visit('/safety', 'Days since last recordable');
  let text = await words('overview');
  check('overview shows rates and open work from the records', /TRIR \(12 months\)/.test(text) && /Open corrective actions/.test(text) && /Observations per week/.test(text), text.slice(0, 300));
  await press(page, 'Hours worked');
  const lastMonth = new Date(); lastMonth.setDate(1); lastMonth.setMonth(lastMonth.getMonth() - 2);
  await field(dialog(), 'Month').fill(`${lastMonth.getFullYear()}-${pad(lastMonth.getMonth() + 1)}`);
  await field(dialog(), 'Hours worked').fill('12345');
  await field(dialog(), 'Headcount').fill('71');
  await submit('Save hours');
  const hours = (await call(owner, 'GET', '/api/safety/hours')).body.data;
  check('hours worked are saved from the overview', hours.some((h) => Number(h.hoursWorked) === 12345 && h.headcount === 71), JSON.stringify(hours.slice(0, 2)));

  // ── Incident: report, triage, investigate, action, close ──
  await visit('/safety/incidents', 'Report incident');
  await words('incidents');
  await press(page, 'Report incident');
  await pick(dialog(), 'What kind', 'Near miss');
  await field(dialog(), 'Short title').fill(`Strap snapped during bundle lift ${stamp}`);
  await field(dialog(), 'What happened').fill('A nylon strap parted while lifting a bundle of flat bar two feet off the rack. Bundle dropped back onto the rack arms; nobody under it.');
  await field(dialog(), 'Where exactly').fill('Bay 2, flat bar rack');
  await field(dialog(), 'What was done right away').fill('Lift stopped, strap tagged out, area cleared.');
  await press(dialog(), 'Report incident');
  await page.waitForURL(/\/safety\/incidents\/[0-9a-f-]{36}$/);
  const incidentId = page.url().split('/').pop();
  await page.getByText(`Strap snapped during bundle lift ${stamp}`).first().waitFor();
  text = await words('incident detail');
  check('the new incident opens with its number', /INC-\d{4}-\d{4}/.test(text));
  await press(page, 'Triage');
  await field(dialog(), 'Triage notes').fill('Near miss with dropped load potential; investigate the strap inspection.');
  await submit('Triage');
  await page.getByRole('button', { name: 'Start investigation' }).first().waitFor();
  check('triage moves it to triaged', await eventually(async () => (await call(owner, 'GET', `/api/safety/incidents/${incidentId}`)).body.status === 'TRIAGED'));
  await field(page, 'Root cause').fill('Strap past its inspection date was not pulled from service; no strap inspection log at the rack.');
  await press(page, 'Finish investigation');
  await settle();
  await page.getByText('Investigation finished.').first().waitFor().catch(() => {});
  let inc = (await call(owner, 'GET', `/api/safety/incidents/${incidentId}`)).body;
  check('finishing the investigation is saved and moves the incident on', Boolean(inc.investigation?.completedAt) && inc.status === 'INVESTIGATING', inc.status);
  await press(page, 'Raise corrective action');
  await field(dialog(), 'What must be done').fill(`Monthly sling and strap inspection with color tags ${stamp}`);
  await pick(dialog(), 'Owner', me.name);
  await submit('Raise action');
  inc = (await call(owner, 'GET', `/api/safety/incidents/${incidentId}`)).body;
  const capa = inc.capas[0];
  check('the corrective action is raised from the incident', inc.capas.length === 1 && inc.status === 'CAPA_ASSIGNED', inc.status);
  check('closing waits for the action to be verified', (await page.getByRole('button', { name: 'Close incident' }).isDisabled()) && (await call(owner, 'POST', `/api/safety/incidents/${incidentId}/close`, {})).status === 409);

  await visit(`/safety/capa?open=${capa.id}`, capa.capaNumber);
  await words('corrective action');
  await press(dialog(), 'Mark done');
  await field(dialog(), 'What was done').fill('Inspection log posted at each rack; 14 straps checked, 3 pulled.');
  await submit('Mark done');
  await page.getByRole('button', { name: 'Verify' }).first().waitFor();
  await press(page.getByRole('dialog').first(), 'Verify');
  await field(dialog(), 'What was checked').fill('Walked all racks; tags current, log filled in.');
  await submit('Save verification');
  await page.getByRole('dialog').first().getByRole('button', { name: 'Close action', exact: true }).first().waitFor();
  await page.getByRole('dialog').first().getByRole('button', { name: 'Close action', exact: true }).first().click();
  await submit('Close action');
  check('the action is done, verified and closed through its screen', await eventually(async () => (await call(owner, 'GET', `/api/safety/corrective-actions/${capa.id}`)).body.status === 'CLOSED'));
  await page.keyboard.press('Escape');

  await visit(`/safety/incidents/${incidentId}`, 'History');
  await press(page, 'Close incident');
  await field(dialog(), 'Notes').fill('Root cause fixed and verified.');
  await submit('Close incident');
  await page.reload(); await settle();
  text = await page.locator('body').innerText();
  check('the incident closes and stays closed after a reload', /Reopen/.test(text) && (await call(owner, 'GET', `/api/safety/incidents/${incidentId}`)).body.status === 'CLOSED');
  check('its history lists every step', ['Reported', 'Status changed', 'Investigation completed', 'Closed'].every((w) => text.includes(w)), text.slice(-500));
  await visit('/safety/incidents?status=CLOSED', 'Report incident');
  await page.getByText(`Strap snapped during bundle lift ${stamp}`).first().waitFor().catch(() => {});
  check('the Closed filter lists it', await eventually(async () => (await page.getByText(`Strap snapped during bundle lift ${stamp}`).count()) > 0));
  await pick(page, 'Kind', 'Fire');
  await settle();
  check('the Kind filter narrows the list', await eventually(async () => (await page.getByText(`Strap snapped during bundle lift ${stamp}`).count()) === 0 && /type=FIRE/.test(page.url())));

  // ── Inspection: schedule, fill in, fail, action, resolve ──
  await visit('/safety/inspections', 'Schedule inspection');
  await words('inspections');
  await press(page, 'Schedule inspection');
  await pick(dialog(), 'Checklist', 'Eyewash and safety shower weekly flush');
  await field(dialog(), 'Equipment or area').fill(`EW-9 shear bay ${stamp}`);
  await submit('Schedule');
  await page.getByText(`EW-9 shear bay ${stamp}`).first().click();
  await page.waitForURL(/\/safety\/inspections\/[0-9a-f-]{36}$/);
  const inspectionId = page.url().split('/').pop();
  // D-020: answers marked before Start must survive the reload that Start causes.
  await page.getByRole('button', { name: 'Mark the rest pass' }).first().click();
  await press(page, 'Start');
  await settle();
  await page.getByText('Inspection started.').first().waitFor().catch(() => {});
  await page.waitForTimeout(800);
  const kept = await page.getByText(/\d+ of \d+ answered/).first().innerText().catch(() => '');
  check('answers marked before Start are still there after it (D-020)', /^(\d+) of \1 answered$/.test(kept.trim()), kept);
  await page.getByRole('button', { name: 'Mark the rest pass' }).first().click();
  await page.getByRole('group', { name: 'Answer for 1.3' }).getByRole('button', { name: 'Fail' }).click();
  await field(page, 'Defect found at 1.3').fill(`Left nozzle flow weak ${stamp}`);
  await press(page, 'Complete inspection');
  await settle();
  await page.getByText('Inspection completed.').first().waitFor().catch(() => {});
  let insp = (await call(owner, 'GET', `/api/safety/inspections/${inspectionId}`)).body;
  check('the inspection completes as failed with its defect and score', insp.status === 'COMPLETED' && insp.passed === false && insp.score === 80 && insp.defects.length === 1, `${insp.status} ${insp.passed} ${insp.score}`);
  await words('inspection detail');
  await press(page, 'Raise action');
  await pick(dialog(), 'Owner', me.name);
  await submit('Raise action');
  await press(page, 'Resolve');
  await field(dialog(), 'How it was fixed').fill('Nozzle cleaned and flow checked at 0.4 gpm.');
  await submit('Resolve');
  insp = (await call(owner, 'GET', `/api/safety/inspections/${inspectionId}`)).body;
  check('the defect gets a corrective action and is resolved', Boolean(insp.defects[0].capaId) && insp.defects[0].status === 'RESOLVED' && insp.capas.length === 1);
  await visit('/safety/inspections?tab=templates', 'Checklists');
  check('the checklists tab lists the checklists', (await page.getByText('Forklift pre-shift check').count()) > 0);
  await press(page, 'New checklist');
  await field(dialog(), 'Name').fill(`Ladder check ${stamp}`);
  await field(dialog(), 'Section 1 title').fill('Ladder');
  await field(dialog(), 'Items to check').fill('Rails and rungs undamaged\nFeet and shoes in place\nLabel readable');
  await submit('Save checklist');
  check('a new checklist is saved from the screen', (await call(owner, 'GET', '/api/safety/inspection-templates')).body.data.some((t) => t.name === `Ladder check ${stamp}` && t.itemCount === 3));

  // ── Permit: request, approve, sign, start, suspend, resume, close ──
  await visit('/safety/permits', 'Request permit');
  await words('permits');
  await press(page, 'Request permit');
  await field(dialog(), 'Job').fill(`Replace slitter knives ${stamp}`);
  const from = new Date(Date.now() - 10 * 60000); const to = new Date(Date.now() + 4 * 3600000);
  await field(dialog(), 'Valid from').fill(localInput(from));
  await field(dialog(), 'Valid to').fill(localInput(to));
  await field(dialog(), 'Energy sources to isolate').fill('Electrical 480V disconnect\nHydraulic arbor lift');
  await press(dialog(), 'Request permit');
  await page.waitForURL(/\/safety\/permits\/[0-9a-f-]{36}$/);
  const permitId = page.url().split('/').pop();
  await settle();
  await words('permit detail');
  await press(page, 'Approve');
  await settle();
  for (const as of ['Authorized employee', 'Supervisor']) {
    await pick(page, 'Sign as', as);
    await press(page, 'Sign');
    await settle();
  }
  await press(page, 'Start work');
  await settle();
  check('work cannot start before the try-start', (await call(owner, 'GET', `/api/safety/permits/${permitId}`)).body.status === 'APPROVED' && /try-start/i.test(await page.locator('.MuiAlert-standardError').first().innerText().catch(() => '')));
  await page.getByLabel('Try-start done: zero energy confirmed').check();
  await press(page, 'Save checks');
  await settle();
  await press(page, 'Start work');
  await settle();
  check('work starts once signed and checked', await eventually(async () => (await call(owner, 'GET', `/api/safety/permits/${permitId}`)).body.status === 'ACTIVE'));
  await press(page, 'Suspend');
  await field(dialog(), 'Reason').fill('Crane needed in the bay for an urgent load.');
  await submit('Suspend');
  await press(page, 'Resume');
  await settle();
  await press(page, 'Close permit');
  await settle();
  check('a lockout cannot close with locks on', (await call(owner, 'GET', `/api/safety/permits/${permitId}`)).body.status === 'ACTIVE');
  await page.getByLabel('All locks removed (for close-out)').check();
  await press(page, 'Save checks');
  await settle();
  await press(page, 'Close permit');
  await settle();
  await page.reload(); await settle();
  const permit = (await call(owner, 'GET', `/api/safety/permits/${permitId}`)).body;
  check('the permit is suspended, resumed and closed, and its history says so', permit.status === 'COMPLETED' && ['Approved', 'Signed', 'Activated', 'Suspended', 'Resumed', 'Closed'].every((w) => permit.audit.some((a) => a.action === w.toUpperCase())), permit.status);
  await visit('/safety/permits?status=COMPLETED', 'Request permit');
  check('the status filter lists the closed permit', await eventually(async () => (await page.getByText(`Replace slitter knives ${stamp}`).count()) > 0));

  // ── Observations ──
  await visit('/safety/observations', 'Record observation');
  await words('observations');
  await press(page, 'Record observation');
  await pick(dialog(), 'What was seen', 'At-risk behavior');
  await pick(dialog(), 'Category', 'Line of fire');
  await field(dialog(), 'What you saw').fill(`Hand on load during crane set-down ${stamp}`);
  await page.getByLabel('Talked with the person on the spot').check();
  await submit('Save');
  const obsRow = page.getByRole('row', { name: new RegExp(`Hand on load during crane set-down ${stamp}`) });
  await obsRow.getByRole('button', { name: 'Edit' }).click();
  await field(dialog(), 'What you saw').fill(`Hand on load during crane set-down, Bay 1 ${stamp}`);
  await submit('Save');
  const obsRow2 = page.getByRole('row', { name: new RegExp(`Bay 1 ${stamp}`) });
  await obsRow2.getByRole('button', { name: 'Raise action' }).click();
  await pick(dialog(), 'Owner', me.name);
  await submit('Raise action');
  await obsRow2.getByRole('button', { name: 'Close' }).click();
  await field(dialog(), 'How it was dealt with').fill('Coached.');
  await submit('Close observation', 3000);
  const obsErr = await page.getByRole('dialog').getByText(/not verified yet/).count();
  check('an observation with an open action cannot close', obsErr > 0 || await eventually(async () => (await page.getByRole('dialog').getByText(/not verified yet/).count()) > 0, 4000));
  await page.keyboard.press('Escape');
  const obs = (await call(owner, 'GET', `/api/safety/observations?search=${stamp}`)).body.data[0];
  check('the observation is edited and has its action', obs?.description.includes('Bay 1') && obs?.capas.length === 1 && obs?.status === 'OPEN');
  await pick(page, 'What was seen', 'Safe or recognized');
  await settle();
  check('the observation filter narrows the list', await eventually(async () => (await page.getByText(`Bay 1 ${stamp}`).count()) === 0));

  // ── Corrective actions: new company-wide action, filters ──
  await visit('/safety/capa', 'New action');
  await words('corrective actions');
  await press(page, 'New action');
  await field(dialog(), 'What must be done').fill(`Quarterly review of rigging gear across branches ${stamp}`);
  await pick(dialog(), 'Owner', me.name);
  await pick(dialog(), 'Location', 'Company-wide');
  await submit('Raise action');
  check('a company-wide action is created from the screen', (await call(owner, 'GET', `/api/safety/corrective-actions?search=${stamp}`)).body.data.some((c) => c.title.startsWith('Quarterly review') && c.locationId === null && c.sourceType === 'MANAGEMENT_REVIEW'));
  await pick(page, 'Status', 'Overdue');
  await settle();
  const overdueApi = (await call(owner, 'GET', '/api/safety/corrective-actions?status=OVERDUE')).body.meta.total;
  let overdueShown = 0;
  check('the Overdue filter shows the overdue actions', overdueApi > 0 && await eventually(async () => { overdueShown = await page.locator('tbody tr').count(); return overdueShown === overdueApi; }), `${overdueShown} vs ${overdueApi}`);

  // ── Training ──
  await visit('/safety/training', 'Assign training');
  await words('training');
  await press(page, 'New course');
  await field(dialog(), 'Code').fill(`EHS-LAD-${stamp}`);
  await field(dialog(), 'Title').fill(`Portable ladder safety ${stamp}`);
  await field(dialog(), 'Pass mark').fill('80');
  await submit('Save course');
  await press(page, 'Assign training');
  await pick(dialog(), 'Course', `Portable ladder safety ${stamp}`);
  await dialog().getByRole('combobox', { name: 'People' }).click();
  await page.getByRole('option', { name: new RegExp(me.name) }).first().click();
  await page.keyboard.press('Escape');
  await submit('Assign');
  await page.getByRole('row', { name: new RegExp(`Portable ladder safety ${stamp}`) }).getByRole('button', { name: 'Record completion' }).click();
  await field(dialog(), 'Test score').fill('92');
  await field(dialog(), 'Instructor or evaluator').fill('Linda Farrell');
  await submit('Save completion');
  const assigned = (await call(owner, 'GET', `/api/safety/training/assignments?userId=${me.id}`)).body.data.find((a) => a.course.code === `EHS-LAD-${stamp}`);
  check('training is assigned and completed through the screen, with its expiry', assigned?.status === 'COMPLETED' && assigned.completion?.score === 92 && Boolean(assigned.completion?.expiresAt), JSON.stringify(assigned || {}).slice(0, 200));

  // ── Stop-work ──
  await visit('/safety/stop-work', 'Stop work');
  await words('stop-work');
  await press(page, 'Stop work');
  await pick(dialog(), 'What is stopped', 'An area');
  await field(dialog(), 'Which one').fill(`Coil staging lane 3 ${stamp}`);
  await field(dialog(), 'What is unsafe').fill('Chocks missing at two saddles; a coil shifted when the truck backed away.');
  await dialog().getByRole('button', { name: 'Stop work', exact: true }).click();
  await page.waitForURL(/\/safety\/stop-work\/[0-9a-f-]{36}$/);
  const swaId = page.url().split('/').pop();
  await settle();
  await words('stop-work clearance');
  let swa = (await call(owner, 'GET', `/api/safety/stop-work/${swaId}`)).body.data;
  check('the stop-work names who raised it', swa.initiatedBy === owner.user.id && swa.status === 'ACTIVE', `${swa.initiatedBy}`);
  for (let k = 0; k < swa.clearanceSteps.length; k += 1) {
    await page.getByRole('button', { name: 'Mark done' }).first().click();
    await field(dialog(), 'What was done').fill(`Done, step ${k + 1}.`);
    await submit('Mark done');
  }
  await field(page, 'What was checked or photographed').fill('Photo of chocks at every saddle kept in the shift log.');
  await press(page, 'Add');
  await settle();
  await press(page, 'Clear: work may resume');
  await field(dialog(), 'Clearance notes').fill('Chocks in place at every saddle; operators briefed.');
  await submit('Clear');
  await page.reload(); await settle();
  swa = (await call(owner, 'GET', `/api/safety/stop-work/${swaId}`)).body.data;
  check('the stop-work is cleared after every step, by the signed-in person', swa.status === 'CLEARED' && swa.clearedBy === owner.user.id && swa.clearanceSteps.every((s) => s.status === 'COMPLETED') && swa.evidence.length === 1);
  await visit('/safety/stop-work?show=cleared', 'Stop work');
  check('the cleared list shows it', await eventually(async () => (await page.getByText(`Coil staging lane 3 ${stamp}`).count()) > 0));

  // ── Assistant ──
  await visit('/safety/assistant', 'Safety assistant');
  await page.getByRole('button', { name: 'Which corrective actions are overdue?' }).click();
  await page.getByText(/open, \d+ overdue/).first().waitFor().catch(() => {});
  text = await words('assistant');
  check('the assistant answers from the records with their numbers', /Corrective actions/.test(text) && /CAPA-\d{4}-\d{4}/.test(text), text.slice(-600));

  // Every section once more for wording, after all the changes.
  for (const p of ['/safety', '/safety/incidents', '/safety/inspections', '/safety/permits', '/safety/observations', '/safety/capa', '/safety/training', '/safety/stop-work']) {
    await visit(p);
    await page.waitForTimeout(400);
    await words(`reload ${p}`);
  }

  check('no console errors on any safety screen', errors.length === 0, errors.slice(0, 5).join(' || '));
  await browser.close();
  console.log(`safety: ${passed} passed, ${failed.length} failed`);
  for (const f of failed) console.log(`  FAILED: ${f}`);
  process.exit(failed.length ? 1 : 0);
})().catch(async (e) => {
  console.error(e);
  if (current) { console.error('URL:', current.url()); console.error('ERRORS:', globalThis.__errs); console.error('PAGE:', (await current.locator('body').innerText().catch(() => '')).slice(-2500)); }
  console.log(`safety: ${passed} passed, ${failed.length + 1} failed`);
  for (const f of failed) console.log(`  FAILED: ${f}`);
  process.exit(1);
});
