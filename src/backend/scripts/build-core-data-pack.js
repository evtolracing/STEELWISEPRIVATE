/**
 * Builds the core business data pack: prisma/data-pack/core-business.sql and its remove and check files.
 *
 *   1. generate: runs 90 days of business through the application's own API on a local QA database that is set up
 *      like the live site (qa/sim/db-core-data-base.sh), with a QA server on it (qa/tools/start-qa-server.sh);
 *   2. dump: writes what the application recorded as one SQL file that can be pasted into the SQL Editor.
 *
 *   DATABASE_URL=postgresql://postgres:password@localhost:5432/steelwise_qa_core_data \
 *     node scripts/build-core-data-pack.js all --api http://localhost:3471
 *
 * Only ever runs on a local database with "qa" in its name.
 */
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { assertQaDatabase, closeDb } from './core-data-pack/lib.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const mode = args[0] || 'all';
const opt = (name, fallback) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : fallback; };
const api = opt('api', process.env.CORE_DATA_API || 'http://localhost:3471');
const outDir = path.resolve(opt('out', path.join(here, '..', 'prisma', 'data-pack')));

assertQaDatabase();
try {
  if (mode === 'generate' || mode === 'all') {
    const { generate } = await import('./core-data-pack/generate.js');
    const report = await generate({ base: api, seed: Number(opt('seed', 20261130)) });
    fs.mkdirSync(outDir, { recursive: true });
    console.log(JSON.stringify({ ...report, failures: report.failures.slice(0, 40), warnings: report.warnings.slice(0, 40) }, null, 1));
    if (report.stats.failed > Number(opt('max-failures', 0))) { console.error(`generate: ${report.stats.failed} steps failed`); process.exitCode = 1; }
  }
  if ((mode === 'dump' || mode === 'all') && !process.exitCode) {
    const { dump } = await import('./core-data-pack/dump.js');
    const out = await dump({ outDir });
    console.log(JSON.stringify(out, null, 1));
  }
} finally { await closeDb(); }
