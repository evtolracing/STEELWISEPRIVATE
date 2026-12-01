// Demo readiness sweep: opens every screen on a copy set up like the live site (working inventory and every
// data pack loaded), as the admin, and fails a screen that shows made-up-looking words, a console error, a failed
// server call (5xx, or 4xx other than a deliberate refusal on a detail page) or a blank page.
// Detail addresses (:id) are opened with a real record id taken from the list behind them.
//   node qa/sim/ui-demo-sweep.cjs --app http://localhost:5199 --api http://localhost:3001 --who admin@steelwise.com --password password123
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const arg = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i > -1 ? process.argv[i + 1] : fallback; };
const APP = arg('app', 'http://localhost:5199');
const API = arg('api', 'http://localhost:3001');
const WHO = arg('who', 'admin@steelwise.com');
const PASSWORD = arg('password', 'password123');
const OUT = arg('out', 'qa/results/ui-demo-sweep.json');
const ONLY = arg('only', '');

// Words a prospect must never read. Hidden record ids are not on screen, so any match is visible text.
const FORBIDDEN = /\b(demo|sample|mock(ed)?|lorem|ipsum|acme|placeholder|test data|dummy|fake|example figures|john doe|jane doe|foo|bar baz|todo|tbd|not built|coming soon)\b/i;

(async () => {
  const login = await fetch(`${API}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: WHO, password: PASSWORD }) }).then((r) => r.json());
  if (!login.token) throw new Error(`login failed: ${JSON.stringify(login).slice(0, 200)}`);
  const auth = { authorization: `Bearer ${login.token}` };
  const get = (u) => fetch(`${API}${u}`, { headers: auth }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  const firstId = (body, keys = ['data', 'items', 'rows', 'results', 'orders', 'jobs', 'shipments', 'heats', 'coils', 'workOrders', 'incidents', 'inspections', 'permits']) => {
    if (!body) return null;
    if (Array.isArray(body)) return body[0]?.id || null;
    for (const k of keys) if (Array.isArray(body[k]) && body[k][0]?.id) return body[k][0].id;
    for (const v of Object.values(body)) if (Array.isArray(v) && v[0]?.id) return v[0].id;
    return null;
  };
  // Real ids for the detail screens.
  const ids = {
    '/heats/:id': firstId(await get('/api/heats?limit=5')),
    '/units/:id': firstId(await get('/api/coils?limit=5')),
    '/work-orders/:id': firstId(await get('/api/work-orders?limit=5')),
    '/jobs/:id': firstId(await get('/api/jobs?limit=5')),
    '/orders/:id': firstId(await get('/api/orders?limit=5')),
    '/shipping/:id': firstId(await get('/api/shipments?limit=5')),
    '/freight/pod/:shipmentId': firstId(await get('/api/shipments?status=DELIVERED&limit=5')),
    '/freight/comparison/:shipmentId': firstId(await get('/api/shipments?limit=5')),
    '/freight/route/:shipmentId': firstId(await get('/api/shipments?limit=5')),
    '/safety/incidents/:incidentId': firstId(await get('/api/safety/incidents')),
    '/safety/inspections/:inspectionId': firstId(await get('/api/safety/inspections')),
    '/safety/permits/:permitId': firstId(await get('/api/safety/permits')),
    '/safety/stop-work/:id': firstId(await get('/api/safety/stop-work')),
    '/qc/inspect/:id': firstId(await get('/api/qc/inspections')),
    '/material-tracking/traceability/:jobId': firstId(await get('/api/jobs?limit=5')),
    '/shopfloor/:workCenterId': firstId(await get('/api/work-centers')),
    '/bom/:recipeId': firstId(await get('/api/v1/bom/recipes')),
    '/shop/products/:id': firstId(await get('/api/ecom/catalog?limit=5')),
  };

  const audit = JSON.parse(fs.readFileSync(path.join(__dirname, '../.screen-audit.json'), 'utf8'));
  const routes = [...new Set(audit.rows.map((r) => `/${r.route}`.replace(/\/+/g, '/').replace(/\/$/, '') || '/'))]
    .filter((r) => r !== '/login' && !r.includes('*'))
    .filter((r) => !ONLY || ONLY.split(',').includes(r));

  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context.addInitScript(([t, u]) => { localStorage.setItem('token', t); if (u) localStorage.setItem('user', JSON.stringify(u)); }, [login.token, login.user]);
  const results = [];
  for (const route of routes) {
    let url = route;
    if (route.includes(':')) {
      const id = ids[route];
      if (!id) { results.push({ route, status: 'NO RECORD', note: 'no record to open' }); continue; }
      url = route.replace(/:[A-Za-z]+/, id);
    }
    const page = await context.newPage();
    const r = { route, url, status: 'OK', problems: [] };
    page.on('pageerror', (e) => r.problems.push(`page error: ${String(e.message).slice(0, 160)}`));
    page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) r.problems.push(`console: ${m.text().slice(0, 160)}`); });
    page.on('response', (res) => {
      const u = res.url();
      if (u.includes('/api/') && (res.status() >= 500 || (res.status() >= 400 && ![401, 403].includes(res.status())))) r.problems.push(`${res.request().method()} ${u.replace(/^https?:\/\/[^/]+/, '').split('?')[0]} -> ${res.status()}`);
    });
    try {
      await page.goto(APP + url, { waitUntil: 'networkidle', timeout: 30000 });
    } catch { await page.waitForTimeout(3000); }
    await page.waitForTimeout(800);
    const text = await page.evaluate(() => document.body.innerText || '');
    const hit = text.match(FORBIDDEN);
    if (hit) r.problems.push(`shows "${hit[0]}": …${text.slice(Math.max(0, hit.index - 60), hit.index + 60).replace(/\s+/g, ' ')}…`);
    if (text.trim().length < 40) r.problems.push('page is blank');
    r.textSample = text.replace(/\s+/g, ' ').slice(0, 300);
    // Empty lists are reported, not failed: a prospect should not open a screen with nothing on it.
    r.emptyHints = [...new Set((text.match(/\b(No [a-z][a-z ,'-]{2,40}(yet|found|to show|on file|recorded|right now)|nothing (yet|to show|here)|0 records)\b/gi) || []).map((x) => x.toLowerCase()))].slice(0, 5);
    if (r.problems.length) r.status = 'FAIL';
    results.push(r);
    process.stdout.write(r.status === 'OK' ? '.' : 'F');
    await page.close();
  }
  await browser.close();
  const failed = results.filter((r) => r.status !== 'OK');
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify({ ranAt: new Date().toISOString(), screens: results.length, failed: failed.length, results }, null, 2));
  console.log(`\n${results.length} screens, ${failed.length} with problems`);
  for (const e of results.filter((x) => x.emptyHints?.length)) console.log(`EMPTY? ${e.route}: ${e.emptyHints.join(' | ')}`);
  for (const f of failed) console.log(`${f.route}: ${f.status} ${(f.problems || [f.note]).slice(0, 4).join(' | ')}`);
  process.exit(failed.length ? 1 : 0);
})();
