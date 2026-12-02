// Controls sweep: on every screen, presses each tab, switch, toggle, filter chip, menu button and dropdown, types
// into each search box, and reports any control that does nothing. "Does nothing" means the address, the visible
// text, the open dialogs and menus and the control's own selected/pressed/expanded state are all the same after the
// press as before. A press that raises a page error or a failed server call is reported too.
// Buttons whose words say they save, send, delete or otherwise change records are left alone: the sweep looks for
// dead controls, the scenario suites test the actions. It runs on a local QA copy only (the app and API addresses
// must be local), so even a mislabelled button changes nothing that matters.
//   node qa/sim/ui-controls-sweep.cjs --app http://localhost:5199 --api http://localhost:3001 [--only /order-board,/orders] [--out file]
//   node qa/sim/ui-controls-sweep.cjs --self-test     (proves on a small fixture page that a dead control is caught)
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const http = require('http');

const arg = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i > -1 ? process.argv[i + 1] : fallback; };
const APP = arg('app', 'http://localhost:5199');
const API = arg('api', 'http://localhost:3001');
const WHO = arg('who', 'admin@steelwise.com');
const PASSWORD = arg('password', 'password123');
const OUT = arg('out', 'qa/results/ui-controls-sweep.json');
const ONLY = arg('only', '');
const MAX_PER_SCREEN = Number(arg('max', 30));
const WORKERS = Number(arg('workers', 4));
const SELF_TEST = process.argv.includes('--self-test');

if (!SELF_TEST && ![APP, API].every((u) => /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?/.test(u))) {
  console.error('Refusing: the controls sweep presses buttons, so it runs only against a local QA copy'); process.exit(2);
}

// Words on a button that change records or leave the page. Never pressed.
const RISKY = /\b(delete|remove|void|cancel|reject|approve|accept|post|submit|save|send|email|pay|charge|refund|dispatch|ship|deliver|confirm|create|new|add|import|upload|apply|assign|release|close|complete|finish|start|stop|clock|log ?out|sign ?out|reset|archive|restore|convert|generate|print|download|export|merge|split|receive|transfer|issue|scrap|hold|book|schedule|run|retry|sync|connect|disconnect|activate|deactivate|enable|disable|invite|lock|unlock)\b/i;
// The left-hand menu and the top bar are opened by the every-screen check; here only the screen's own controls count.
const SKIP_AREAS = 'nav, header, [role="navigation"], .MuiDrawer-root, .MuiAppBar-root, [data-sweep-skip]';

async function candidates(page) {
  return page.evaluate(({ SKIP_AREAS, MAX }) => {
    const seen = new Set(); const fam = new Map(); seen.get = (k) => fam.get(k); const bump = (k) => fam.set(k, (fam.get(k) || 0) + 1);
    const out = [];
    const sel = [
      '[role="tab"]', 'button[aria-pressed]', '.MuiToggleButton-root', '.MuiChip-clickable', '[role="switch"]', 'input[type="checkbox"]',
      '[role="combobox"]', '.MuiSelect-select', 'button', '[role="button"]', 'input[type="search"]',
      'input[placeholder*="earch" i]', 'input[placeholder*="ilter" i]', 'input[aria-label*="earch" i]',
    ].join(',');
    const visible = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 2 && r.height > 2 && s.visibility !== 'hidden' && s.display !== 'none'; };
    let n = 0;
    for (const el of document.querySelectorAll(sel)) {
      if (el.closest(SKIP_AREAS) || !visible(el) || el.disabled || el.getAttribute('aria-disabled') === 'true') continue;
      if (el.closest('.MuiDialog-root, .MuiPopover-root, .MuiMenu-root')) continue;
      // Already chosen: pressing the open tab or the switch already in again rightly changes nothing.
      if (el.getAttribute('aria-selected') === 'true' || el.getAttribute('aria-pressed') === 'true' || el.classList.contains('Mui-selected')
        || (el.matches('.MuiChip-clickable') && el.matches('.MuiChip-filled.MuiChip-colorPrimary, .MuiChip-filled.MuiChip-colorSecondary'))) continue;
      const tag = el.tagName.toLowerCase();
      const role = el.getAttribute('role') || '';
      const text = (el.getAttribute('aria-label') || el.innerText || el.getAttribute('placeholder') || el.getAttribute('title') || '').replace(/\s+/g, ' ').trim().slice(0, 60);
      const kind = role === 'tab' ? 'tab'
        : el.matches('input[type="checkbox"], [role="switch"]') ? 'switch'
          : el.matches('input') ? 'search'
            : el.matches('[role="combobox"], .MuiSelect-select') ? 'dropdown'
              : el.matches('button[aria-pressed], .MuiToggleButton-root') ? 'toggle'
                : el.matches('.MuiChip-clickable') ? 'chip' : 'button';
      // A list of records (job cards, order rows) shows the same control once per record: two of them are enough.
      const family = /^[A-Z]{1,5}-?\d/.test(text) ? `${kind}|record|${text.split(/[ -]/)[0].replace(/\d+/g, '#')}` : null;
      if (family) { const k = (seen.get?.(family) || 0); if (k >= 2) continue; }
      const key = `${kind}|${text}`;
      if (!text && kind === 'button') continue; // an unlabelled icon button: reported by the accessibility audit instead
      if (seen.has(key)) continue;
      seen.add(key);
      if (family) bump(family);
      const id = `sweep-${n++}`;
      el.setAttribute('data-sweep-id', id);
      out.push({ id, kind, text, tag });
      if (out.length >= MAX) break;
    }
    // Count tiles that read like a switch ("3 overdue", "Hot jobs 2") but are not pressable: reported for a person
    // to judge, because a prospect will try to press them.
    const tiles = [];
    for (const el of document.querySelectorAll('.MuiChip-root:not(.MuiChip-clickable), .MuiPaper-root')) {
      if (el.closest(SKIP_AREAS) || !visible(el) || el.closest('[data-sweep-id], button, a, [role="button"]')) continue;
      const t = (el.innerText || '').replace(/\s+/g, ' ').trim();
      if (t.length > 40 || !/\d/.test(t) || !/\b(overdue|late|hot|urgent|on hold|pending|due|open|in progress|waiting|expiring|expired|failed|blocked)\b/i.test(t)) continue;
      if (getComputedStyle(el).cursor === 'pointer') continue;
      tiles.push(t);
    }
    return { controls: out, tiles: [...new Set(tiles)].slice(0, 12) };
  }, { SKIP_AREAS, MAX: MAX_PER_SCREEN });
}

async function fingerprint(page, id) {
  return page.evaluate((id) => {
    const el = document.querySelector(`[data-sweep-id="${id}"]`);
    const main = document.body;
    const text = main.innerText || '';
    let h = 0; for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) | 0;
    const overlays = document.querySelectorAll('.MuiDialog-root, .MuiPopover-root, .MuiMenu-root, .MuiDrawer-modal, [role="listbox"], [role="dialog"], [role="menu"], .MuiTooltip-popper, .MuiSnackbar-root').length;
    const own = el ? ['aria-selected', 'aria-pressed', 'aria-expanded', 'aria-checked', 'class'].map((a) => el.getAttribute(a)).join('|') + '|' + (el.checked ?? '') + '|' + (el.value ?? '') : 'gone';
    const inputs = [...main.querySelectorAll('input, select, textarea')].map((x) => x.value).join('|');
    return `${location.pathname}${location.search}${location.hash}#${h}#${text.length}#${overlays}#${own}#${inputs.length}`;
  }, id);
}

async function exercise(page, c, route, problems) {
  const loc = page.locator(`[data-sweep-id="${c.id}"]`);
  if (c.kind === 'button' && RISKY.test(c.text)) return { ...c, result: 'not pressed (changes records)' };
  if (c.kind === 'chip' && RISKY.test(c.text)) return { ...c, result: 'not pressed (changes records)' };
  const before = await fingerprint(page, c.id);
  const errorsBefore = problems.length;
  const effects = { api: 0, download: 0 };
  const onReq = (r) => { if (r.url().includes('/api/')) effects.api++; };
  const onDl = () => { effects.download++; };
  page.on('request', onReq); page.on('download', onDl);
  const copiedBefore = await page.evaluate(() => window.__sweepCopied || 0);
  try {
    if (c.kind === 'search') {
      await loc.fill('zzqxq-no-such-record', { timeout: 3000 });
      await page.waitForTimeout(700);
    } else {
      await loc.click({ timeout: 3000 });
      await page.waitForTimeout(450);
    }
  } catch (e) {
    return { ...c, result: 'could not be pressed', detail: String(e.message).split('\n')[0].slice(0, 160) };
  }
  const after = await fingerprint(page, c.id);
  page.off('request', onReq); page.off('download', onDl);
  const copied = (await page.evaluate(() => window.__sweepCopied || 0)) > copiedBefore;
  let options = null;
  if (c.kind === 'dropdown') options = await page.locator('[role="listbox"] [role="option"], .MuiMenu-root [role="menuitem"]').count();
  const failed = problems.slice(errorsBefore);
  // Put the screen back: close what opened, clear what was typed, return to the screen if the press left it.
  await page.keyboard.press('Escape').catch(() => {});
  if (c.kind === 'search') await loc.fill('', { timeout: 2000 }).catch(() => {});
  await page.waitForTimeout(200);
  const res = { ...c };
  if (failed.length) { res.result = 'error'; res.detail = failed.join(' | ').slice(0, 300); }
  else if (before === after && (effects.api || effects.download || copied)) { res.result = 'ok'; res.effect = effects.download ? 'file saved' : copied ? 'text copied' : 'asked the server again'; }
  else if (before === after) res.result = 'did nothing';
  else if (c.kind === 'dropdown' && options === 0) res.result = 'opened with no choices';
  else res.result = 'ok';
  const now = await page.evaluate(() => location.pathname + location.search);
  res.leftTo = now !== route ? now : undefined;
  return res;
}

async function sweepScreen(context, base, route) {
  const page = await context.newPage();
  const problems = [];
  page.on('pageerror', (e) => problems.push(`page error: ${String(e.message).slice(0, 160)}`));
  page.on('response', (res) => { const u = res.url(); if (u.includes('/api/') && res.status() >= 500) problems.push(`${res.request().method()} ${u.replace(/^https?:\/\/[^/]+/, '').split('?')[0]} -> ${res.status()}`); });
  page.on('dialog', (d) => d.dismiss().catch(() => {}));
  await page.addInitScript(() => {
    window.__sweepCopied = 0;
    try { const w = navigator.clipboard && navigator.clipboard.writeText.bind(navigator.clipboard); if (navigator.clipboard) navigator.clipboard.writeText = (t) => { window.__sweepCopied++; return w ? w(t).catch(() => {}) : Promise.resolve(); }; } catch { /* no clipboard */ }
    const ec = document.execCommand.bind(document); document.execCommand = (cmd, ...a) => { if (cmd === 'copy') window.__sweepCopied++; return ec(cmd, ...a); };
  });
  const open = async () => { try { await page.goto(base + route, { waitUntil: 'networkidle', timeout: 30000 }); } catch { await page.waitForTimeout(2500); } await page.waitForTimeout(600); };
  await open();
  const { controls, tiles } = await candidates(page);
  const results = [];
  for (const c of controls) {
    // Each control is pressed on a freshly opened screen when an earlier press left it or changed it a lot.
    const here = await page.evaluate(() => location.pathname + location.search);
    if (here !== route || !(await page.locator(`[data-sweep-id="${c.id}"]`).count())) {
      await open();
      const again = await candidates(page);
      const same = again.controls.find((x) => x.kind === c.kind && x.text === c.text);
      if (!same) { results.push({ ...c, result: 'not reachable again' }); continue; }
      c.id = same.id;
    }
    results.push(await exercise(page, c, route, problems));
  }
  await page.close();
  return { route, controls: results, tilesNotPressable: tiles };
}

function fixtureServer() {
  // A working tab pair, a working filter, a dead "Overdue" toggle, and a count chip that cannot be pressed.
  const html = `<!doctype html><html><body><main>
    <div role="tablist"><button role="tab" aria-selected="true" id="t1">All</button><button role="tab" aria-selected="false" id="t2">Mine</button></div>
    <button aria-pressed="false" id="ok">Hot only</button><button aria-pressed="false" id="dead">Overdue</button><button id="refresh">Refresh</button><button id="copy">Copy number</button>
    <input placeholder="Search orders" id="q"><ul id="list"><li>SO-1</li><li>SO-2</li></ul>
    <span class="MuiChip-root MuiPaper-root">3 overdue</span>
    <script>
      for (const t of document.querySelectorAll('[role=tab]')) t.onclick = () => { for (const x of document.querySelectorAll('[role=tab]')) x.setAttribute('aria-selected', x === t); };
      document.getElementById('ok').onclick = (e) => { e.target.setAttribute('aria-pressed', e.target.getAttribute('aria-pressed') !== 'true'); };
      document.getElementById('dead').onclick = () => {};
      document.getElementById('refresh').onclick = () => fetch('/api/orders');
      document.getElementById('copy').onclick = () => navigator.clipboard.writeText('SO-1');
      document.getElementById('q').oninput = (e) => { document.getElementById('list').innerHTML = e.target.value ? '' : '<li>SO-1</li><li>SO-2</li>'; };
    </script></main></body></html>`;
  return new Promise((resolve) => { const s = http.createServer((_, res) => { res.setHeader('content-type', 'text/html'); res.end(html); }).listen(0, '127.0.0.1', () => resolve(s)); });
}

(async () => {
  const browser = await chromium.launch();
  if (SELF_TEST) {
    const server = await fixtureServer();
    const base = `http://127.0.0.1:${server.address().port}`;
    const context = await browser.newContext();
    const r = await sweepScreen(context, base, '/');
    await browser.close(); server.close();
    const by = Object.fromEntries(r.controls.map((c) => [c.text, c.result]));
    const expect = [['Overdue', 'did nothing'], ['Hot only', 'ok'], ['Mine', 'ok'], ['Search orders', 'ok'], ['Refresh', 'ok'], ['Copy number', 'ok'], ['All', undefined]];
    let bad = 0;
    for (const [t, want] of expect) { const ok = by[t] === want; if (!ok) bad++; console.log(`${ok ? '✓' : '✗'} "${t}" is ${want ? `reported as ${want}` : 'left alone (already chosen)'}${ok ? '' : ` (found: ${by[t]})`}`); }
    const tileOk = r.tilesNotPressable.includes('3 overdue'); if (!tileOk) bad++;
    console.log(`${tileOk ? '✓' : '✗'} the "3 overdue" count that cannot be pressed is reported`);
    console.log(`controls sweep self-test: ${expect.length + 1 - bad} passed, ${bad} failed`);
    process.exit(bad ? 1 : 0);
  }

  const login = await fetch(`${API}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: WHO, password: PASSWORD }) }).then((r) => r.json());
  if (!login.token) throw new Error(`login failed: ${JSON.stringify(login).slice(0, 200)}`);
  const audit = JSON.parse(fs.readFileSync(path.join(__dirname, '../.screen-audit.json'), 'utf8'));
  const routes = [...new Set(audit.rows.map((r) => `/${r.route}`.replace(/\/+/g, '/').replace(/\/$/, '') || '/'))]
    .filter((r) => r !== '/login' && !r.includes('*') && !r.includes(':'))
    .filter((r) => !ONLY || ONLY.split(',').includes(r));
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  await context.addInitScript(([t, u]) => { localStorage.setItem('token', t); if (u) localStorage.setItem('user', JSON.stringify(u)); }, [login.token, login.user]);
  const screens = [];
  const queue = [...routes];
  // Several screens at once, each in its own tab of the same signed-in browser.
  await Promise.all(Array.from({ length: WORKERS }, async () => {
    for (let route = queue.shift(); route; route = queue.shift()) {
      let s;
      try { s = await sweepScreen(context, APP, route); } catch (e) { s = { route, error: String(e.message).slice(0, 200), controls: [], tilesNotPressable: [] }; }
      screens.push(s);
      process.stdout.write(s.error || s.controls.some((c) => ['did nothing', 'error', 'opened with no choices'].includes(c.result)) ? 'F' : '.');
    }
  }));
  screens.sort((a, b) => a.route.localeCompare(b.route));
  await browser.close();
  // Flags already checked in the code and found to be intended (each with its ticket and reason) are listed apart.
  const known = JSON.parse(fs.readFileSync(path.join(__dirname, 'ui-controls-known.json'), 'utf8')).known;
  const isKnown = (route, text) => known.find((k) => k.route === route && (k.anyNumber ? text.replace(/^\d+/, '4').replace(/\$[\d,.]+$/, '').trim() : text).startsWith(k.startsWith));
  const knownSeen = [];
  const flagged = [];
  for (const s of screens) {
    if (s.error) flagged.push({ route: s.route, kind: 'screen', text: '', result: 'sweep failed', detail: s.error });
    for (const c of s.controls) {
      if (!['did nothing', 'error', 'opened with no choices'].includes(c.result)) continue;
      const k = c.result === 'did nothing' && isKnown(s.route, c.text);
      if (k) knownSeen.push(`${s.route} "${c.text}" (${k.ticket}: ${k.reason})`);
      else flagged.push({ route: s.route, kind: c.kind, text: c.text, result: c.result, detail: c.detail });
    }
  }
  const pressed = screens.reduce((n, s) => n + s.controls.filter((c) => !/^not /.test(c.result)).length, 0);
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify({ ranAt: new Date().toISOString(), screens: screens.length, pressed, flagged, known: knownSeen, screensDetail: screens }, null, 2));
  console.log(`\n${screens.length} screens, ${pressed} controls pressed, ${flagged.length} flagged`);
  for (const k of knownSeen) console.log(`· known, checked in the code: ${k}`);
  for (const f of flagged) console.log(`✗ ${f.route}  ${f.kind} "${f.text}": ${f.result}${f.detail ? ` (${f.detail})` : ''}`);
  const tiles = screens.filter((s) => s.tilesNotPressable.length);
  for (const s of tiles) console.log(`~ ${s.route}  counts that look pressable but are not: ${s.tilesNotPressable.join(' | ')}`);
  process.exit(flagged.length ? 1 : 0);
})();
