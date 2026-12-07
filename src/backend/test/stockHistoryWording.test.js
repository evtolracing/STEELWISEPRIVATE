// Ticket D-004 (2026-12-06): stock history must not read as demonstration data.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const prisma = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'prisma');
const OLD = 'Demo stock taken off the shelf: replaced by the working inventory (2026-11-26).';

test('a database update rewords the note on stock retired by the working inventory, and only the note', () => {
  const sql = fs.readFileSync(path.join(prisma, 'migrations', '20261206210000_stock_history_wording', 'migration.sql'), 'utf8');
  const statements = sql.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');
  assert.match(statements, /UPDATE "MaterialMovement"\s+SET "notes" = 'Earlier stock taken off the shelf/);
  assert.ok(statements.includes(`"notes" = '${OLD}'`), 'changes only rows that still carry the old words, so it is safe to run again');
  assert.match(statements, /"reasonCode" = 'DEMO_RETIRED'/);
  assert.doesNotMatch(statements, /AuditLog|DELETE|"qtyMoved"|"unitCost"/, 'quantities, costs and the audit log stay as recorded');
  const newWords = statements.match(/SET "notes" = '([^']+)'/)[1];
  assert.doesNotMatch(newWords, /demo/i);
});

test('the SQL Editor file for it exists and carries the same statement', () => {
  const file = fs.readFileSync(path.join(prisma, 'upgrades', 'sql-editor', '20261206210000_stock_history_wording.sql'), 'utf8');
  assert.match(file, /Earlier stock taken off the shelf/);
});
