#!/usr/bin/env node
// Processing time factors (Eli, 2026-12-07: "the manufacturing times are very high").
// In a real browser, as the QA administrator: Admin > Processing Recipes > Time factors shows the
// shipped factors, a changed material factor and a process's minutes each are saved and read back
// by the server, and bad values are refused. The API is also asked as an order clerk, who may read the
// factors but not change them. Everything changed is put back at the end.
//   node qa/sim/ui-processing-times.cjs --app http://localhost:5199 --api http://localhost:3001
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > -1 ? process.argv[i + 1] : d; };
const APP = arg('app', 'http://localhost:5199');
const API = arg('api', 'http://localhost:3001');
const OUT = arg('out', 'qa/results/ui-processing-times.json');
const PASSWORD = 'qa-password-1';

(async () => {
  const login = (email) => fetch(`${API}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: PASSWORD }) }).then((r) => r.json());
  const boss = await login('qa-admin@qa.test');
  if (!boss.token) throw new Error('login failed');
  const caller = (token) => (method, url, body) => fetch(API + url, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body && JSON.stringify(body) }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));
  const call = caller(boss.token);
  const checks = [];
  const check = (name, ok, detail = '') => { checks.push({ name, ok: !!ok, detail }); console.log(`${ok ? '✓' : '✗'} ${name}${detail ? ` (${detail})` : ''}`); };

  const before = (await call('GET', '/api/processing-recipes/time-factors')).body;
  const ops = (await call('GET', '/api/processing-recipes/operations')).body?.data || [];
  const saw = ops.find((o) => o.code === 'SAW-CUT');
  check('the shipped factors are served', before?.data?.material?.AR500 > 0 && before?.data?.maxCombinedFactor >= 1, `AR500 x${before?.data?.material?.AR500}, cap x${before?.data?.maxCombinedFactor}`);
  check('the order-entry processes are listed with minutes each', !!saw, saw ? `${saw.name}: ${saw.estimatedMinutes} min each` : 'no SAW-CUT');

  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1400, height: 1000 } });
  await context.addInitScript(([t, u]) => { localStorage.setItem('token', t); if (u) localStorage.setItem('user', JSON.stringify(u)); }, [boss.token, boss.user]);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${APP}/admin/processing-recipes`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('tab', { name: /Time factors/ }).click();
  const ar = page.getByLabel('Factor for AR500');
  await ar.waitFor({ timeout: 20000 });
  check('the Time factors tab shows the AR500 factor', (await ar.inputValue()) === String(before.data.material.AR500));
  await ar.fill('1.45');
  await page.getByRole('button', { name: 'Save time factors' }).click();
  await page.getByText('Time factors saved').waitFor({ timeout: 10000 }).catch(() => {});
  const after = (await call('GET', '/api/processing-recipes/time-factors')).body;
  check('a changed material factor is saved', after?.data?.material?.AR500 === 1.45, `AR500 now x${after?.data?.material?.AR500}`);

  if (saw) {
    const box = page.getByLabel(`Minutes each for ${saw.name}`);
    await box.fill(String(saw.estimatedMinutes + 1));
    await box.locator('xpath=ancestor::tr').getByRole('button', { name: 'Save' }).click();
    await page.getByText(`${saw.name}: ${saw.estimatedMinutes + 1} min each saved`).waitFor({ timeout: 10000 }).catch(() => {});
    const now = ((await call('GET', '/api/processing-recipes/operations')).body?.data || []).find((o) => o.id === saw.id);
    check('a process\'s minutes each is saved', now?.estimatedMinutes === saw.estimatedMinutes + 1, `${now?.estimatedMinutes} min each`);
  }
  await page.screenshot({ path: path.join(path.dirname(OUT), 'ui-processing-times.png'), fullPage: true }).catch(() => {});
  check('the screen raised no script errors', errors.length === 0, errors.join('; ').slice(0, 200));

  const bad = await call('PUT', '/api/processing-recipes/time-factors', { ...after.data, material: { ...after.data.material, A36: -2 } });
  check('a negative factor is refused', bad.status === 400, bad.body?.error);
  const overlap = await call('PUT', '/api/processing-recipes/time-factors', { ...after.data, thicknessBands: [{ min: 0, max: 1, factor: 1 }, { min: 0.5, max: 2, factor: 1.2 }] });
  check('overlapping thickness bands are refused', overlap.status === 400, overlap.body?.error);
  const badMin = await call('PUT', `/api/processing-recipes/operations/${saw?.id}`, { estimatedMinutes: 2.5 });
  check('minutes each must be a whole number', badMin.status === 400, badMin.body?.error);

  const clerk = await login('qa-csr@qa.test');
  if (clerk.token) {
    const asClerk = caller(clerk.token);
    const read = await asClerk('GET', '/api/processing-recipes/time-factors');
    const write = await asClerk('PUT', '/api/processing-recipes/time-factors', before.data);
    check('an order clerk may read the factors but not change them', read.status === 200 && write.status === 403, `read ${read.status}, change ${write.status}`);
  } else {
    check('an order clerk may read the factors but not change them', false, 'no QA order clerk login');
  }

  // Put back what was changed.
  await call('PUT', '/api/processing-recipes/time-factors', before.data);
  if (saw) await call('PUT', `/api/processing-recipes/operations/${saw.id}`, { estimatedMinutes: saw.estimatedMinutes });
  await browser.close();

  const passed = checks.filter((c) => c.ok).length;
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify({ at: new Date().toISOString(), passed, total: checks.length, checks }, null, 2));
  console.log(`${passed}/${checks.length} checks, ${checks.length - passed} failed`);
  process.exit(passed === checks.length ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
