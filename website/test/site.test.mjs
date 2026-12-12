// Smoke test for the SteelWise website. Run after `npm run build`: `npm test`.
// Starts the built site on a free port, with a test admin password and the local data/ folder for demo requests.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const port = 3900 + Math.floor(Math.random() * 90);
const base = `http://127.0.0.1:${port}`;
let server;
let workDir;

before(async () => {
  workDir = mkdtempSync(path.join(tmpdir(), 'stw-site-'));
  const env = { ...process.env, PORT: String(port), ADMIN_PASSWORD: 'test-only-password-123', BLOB_READ_WRITE_TOKEN: '' };
  delete env.NEXT_PUBLIC_CONTACT_PHONE;
  server = spawn(process.execPath, [path.join(root, 'node_modules/next/dist/bin/next'), 'start', '-p', String(port), '-H', '127.0.0.1'], {
    cwd: root,
    env,
    stdio: 'ignore',
  });
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(base + '/')).ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('the site did not start');
});

after(() => {
  server?.kill();
  rmSync(workDir, { recursive: true, force: true });
});

const page = async (p) => {
  const res = await fetch(base + p);
  return { status: res.status, html: await res.text() };
};

test('public pages load without signing in and carry no SignWise text', async () => {
  for (const p of ['/', '/features', '/contact']) {
    const { status, html } = await page(p);
    assert.equal(status, 200, p);
    assert.match(html, /SteelWise/, p);
    assert.doesNotMatch(html, /signwise|owl\.webp/i, p);
  }
});

test('home page has Book a demo and Sign in calls to action', async () => {
  const { html } = await page('/');
  assert.match(html, /href="\/contact#demo"[^>]*>Book a demo/);
  assert.match(html, /href="https:\/\/[^"]+\/login"[^>]*>Sign in/);
  assert.match(html, /The life of an order/);
});

test('no phone number is shown when none is set', async () => {
  const { html } = await page('/contact');
  assert.doesNotMatch(html, /href="tel:/);
});

test('a demo request is saved, and one with no way to reach the person is refused', async () => {
  const post = (body) =>
    fetch(base + '/api/demo', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const bad = await post({ name: 'Test Person' });
  assert.equal(bad.status, 400);
  const ok = await post({ name: 'Test Person', company: 'Test Steel', email: 'test@example.com', processes: 'Plate', branches: '2' });
  assert.equal(ok.status, 200, await ok.text());
  const cross = await fetch(base + '/api/demo', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' },
    body: JSON.stringify({ name: 'x', email: 'x@example.com' }),
  });
  assert.equal(cross.status, 403);
});

test('the admin page and lead list need the admin password', async () => {
  const res = await fetch(base + '/admin', { redirect: 'manual' });
  assert.ok([302, 303, 307, 308].includes(res.status), `status ${res.status}`);
  assert.match(res.headers.get('location') || '', /\/admin\/login/);
  const leads = await fetch(base + '/api/admin/leads', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(leads.status, 401);
  const media = await fetch(base + '/api/admin/media');
  assert.equal(media.status, 401);
  const wrong = await fetch(base + '/api/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'wrong' }) });
  assert.notEqual(wrong.status, 200);
});
