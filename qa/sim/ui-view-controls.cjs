#!/usr/bin/env node
// The Branch and View as pickers in the top bar, in a real browser on the QA server and QA database.
// Owner report 2026-12-02: the grey hint box dropped down over the first choice of the list, and the lists
// could not be searched. Checks that each picker takes typing and narrows its list, that a choice found by
// typing is applied, and that while a list is open no hint box covers any of its choices.
//   node qa/sim/ui-view-controls.cjs --app http://localhost:5199 --api http://localhost:3001
const { chromium } = require('playwright');

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > -1 ? process.argv[i + 1] : d; };
const APP = arg('app', 'http://localhost:5199');
const API = arg('api', 'http://localhost:3001');
let passed = 0;
const failed = [];
const check = (name, ok, detail = '') => { if (ok) { passed += 1; console.log(`✓ ${name}`); } else { failed.push(name); console.log(`✗ ${name} ${detail}`); } };

// Is any visible hint box (tooltip) over any choice of the open list?
const hintCoversChoice = (page) => page.evaluate(() => {
  const boxes = [...document.querySelectorAll('[role="tooltip"]')].filter((t) => !t.closest('.MuiAutocomplete-popper, .MuiPopover-root, .MuiMenu-root'))
    .map((t) => t.getBoundingClientRect()).filter((r) => r.width > 0 && r.height > 0);
  const choices = [...document.querySelectorAll('[role="option"]')].map((o) => o.getBoundingClientRect());
  return boxes.some((b) => choices.some((c) => b.left < c.right && b.right > c.left && b.top < c.bottom && b.bottom > c.top));
});

(async () => {
  const login = await fetch(`${API}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'qa-admin@qa.test', password: 'qa-password-1' }) }).then((r) => r.json());
  if (!login.token) throw new Error('QA sign-in failed. Is the QA server running with the fixtures loaded?');
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context.addInitScript(([t, u]) => { localStorage.setItem('token', t); if (u) localStorage.setItem('user', JSON.stringify(u)); }, [login.token, login.user]);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e.message)));
  await page.goto(`${APP}/`, { waitUntil: 'networkidle' }).catch(() => {});

  for (const [name, testId] of [['Location', 'branch-picker'], ['View as', 'view-as-picker']]) {
    const input = page.locator(`[data-testid="${testId}"]`);
    check(`${name}: the picker is on the top bar`, (await input.count()) === 1);
    if (!(await input.count())) continue;
    // Hover first, as a person does, so the hint shows; then open the list.
    const box = input.locator('xpath=ancestor::div[contains(@class,"MuiInputBase-root")][1]');
    await box.hover();
    await page.waitForTimeout(900);
    await box.click();
    await page.waitForSelector('[role="option"]', { timeout: 5000 }).catch(() => {});
    await page.waitForTimeout(400);
    const all = await page.locator('[role="option"]').allInnerTexts();
    check(`${name}: the list opens with its choices`, all.length > 1, `(${all.length})`);
    check(`${name}: no hint box covers a choice while the list is open`, !(await hintCoversChoice(page)));
    // Search: type part of the last choice; the list narrows to choices that contain it.
    const target = all[all.length - 1] || '';
    const part = target.split(/\s+/).sort((a, b) => b.length - a.length)[0] || '';
    let typed = true;
    // A list that cannot be searched has no box to type into (the old Select): that is the failure, not a crash.
    if (!(await input.isEditable().catch(() => false))) typed = false;
    else await input.fill(part, { timeout: 3000 }).catch(() => { typed = false; });
    await page.waitForTimeout(400);
    const narrowed = typed ? await page.locator('[role="option"]').allInnerTexts() : all;
    check(`${name}: typing "${part}" narrows the list`, typed && narrowed.length < all.length && narrowed.every((t) => t.toLowerCase().includes(part.toLowerCase())), `(${all.length} → ${narrowed.length})`);
    if (typed && narrowed.includes(target)) {
      await page.locator('[role="option"]', { hasText: target }).first().click();
      await page.waitForTimeout(800);
      check(`${name}: the choice found by typing is applied`, (await input.inputValue()) === target, `(shows "${await input.inputValue()}")`);
    }
    await page.keyboard.press('Escape');
    // Put the view back for the next picker.
    if (testId === 'view-as-picker') await page.evaluate(() => { localStorage.removeItem('viewAsRole'); });
  }
  check('the browser logged no page error', errors.length === 0, errors.slice(0, 2).join(' | '));
  await browser.close();
  console.log(`view controls: ${passed} passed, ${failed.length} failed`);
  process.exit(failed.length ? 1 : 0);
})();
