// Boot check (2026-12-02): loads the built app (vite preview) with every /api call stubbed and fails if the
// app shell crashes, as it did when the robot window used its messages before declaring them.
// Usage: (cd src/frontend && npx vite build && npx vite preview --port 4789) then node qa/tools/app-boot-check.cjs http://localhost:4789
const { chromium } = require('playwright');
(async () => {
  const base = process.argv[2];
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/api/**', (route) => {
    const u = route.request().url();
    if (u.includes('/auth/me')) return route.fulfill({ json: { user: { id: 'u1', email: 'a@qa.test', role: 'SUPER_ADMIN', firstName: 'Q', lastName: 'A' } } });
    return route.fulfill({ json: [] });
  });
  await page.addInitScript(() => {
    localStorage.setItem('token', 'qa-not-real');
    localStorage.setItem('user', JSON.stringify({ id: 'u1', email: 'a@qa.test', role: 'SUPER_ADMIN', firstName: 'Q', lastName: 'A' }));
  });
  await page.goto(base + '/', { waitUntil: 'networkidle' }).catch(() => {});
  await page.waitForTimeout(2500);
  const text = await page.evaluate(() => document.body.innerText.slice(0, 400));
  const crashed = /Something went wrong|before initialization/.test(text) || errors.some((e) => /before initialization/.test(e));
  const robot = await page.locator('[aria-label*="AI" i], [aria-label*="assistant" i]').count();
  console.log(JSON.stringify({ crashed, robotButtons: robot, errors: errors.slice(0, 3), text: text.slice(0, 160) }));
  await browser.close();
  process.exit(crashed ? 1 : 0);
})();
