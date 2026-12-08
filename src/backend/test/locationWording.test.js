// "Location", never "branch", wherever a person reads it (owner, 2026-12-08: "Alro uses the term location not branch").
// The wording itself is checked by qa/tools/wording-check.mjs, which needs a JavaScript parser the server does not
// install: CI runs it in the frontend job and qa/tools/run-gates.sh runs it in every gate.
import test from 'node:test';
import assert from 'node:assert/strict';
import { BUILTIN_DEFAULTS } from '../src/lib/builtinRoleDefaults.js';
import { revenue, grossMargin } from '../src/services/ledgerReports.js';


test('the built-in manager role reads "Location Manager" and keeps its code', () => {
  assert.equal(BUILTIN_DEFAULTS.BRANCH_MANAGER.displayName, 'Location Manager');
});

test('the finance reports refuse an unknown grouping in the new words', async () => {
  await assert.rejects(revenue({ by: 'region' }), /by must be location, division, customer or product/);
  await assert.rejects(grossMargin({ by: 'customer' }), /by must be location or division/);
});
