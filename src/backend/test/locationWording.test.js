// "Location", never "branch", wherever a person reads it (owner, 2026-12-08: "Alro uses the term location not branch").
// qa/tools/wording-check.mjs reads every string and JSX text of the screens and the server; it must find none.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BUILTIN_DEFAULTS } from '../src/lib/builtinRoleDefaults.js';
import { revenue, grossMargin } from '../src/services/ledgerReports.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const tool = path.join(here, '..', '..', '..', 'qa', 'tools', 'wording-check.mjs');

test('no screen, message, report or assistant text says "branch"', () => {
  let out = '';
  try { out = execFileSync(process.execPath, [tool, '--json'], { encoding: 'utf8' }); } catch (e) { out = e.stdout || String(e); }
  const r = JSON.parse(out);
  assert.equal(r.branchWording, 0, r.found.map((f) => `${f.file}:${f.line} ${f.text}`).join('\n'));
});

test('the built-in manager role reads "Location Manager" and keeps its code', () => {
  assert.equal(BUILTIN_DEFAULTS.BRANCH_MANAGER.displayName, 'Location Manager');
});

test('the finance reports refuse an unknown grouping in the new words', async () => {
  await assert.rejects(revenue({ by: 'region' }), /by must be location, division, customer or product/);
  await assert.rejects(grossMargin({ by: 'customer' }), /by must be location or division/);
});
