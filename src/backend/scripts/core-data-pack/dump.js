/**
 * Writes what the application recorded during the generate stage as SQL for the Supabase SQL Editor
 * (the "dump" stage of scripts/build-core-data-pack.js).
 *
 *   core-business.sql          everything, one transaction. Run twice: the second run changes nothing.
 *   core-business-parts/       the same in parts of about 90 KB, for an editor that will not take the whole file.
 *   remove-core-business.sql   takes the pack out again.
 *   check-core-business.sql    reads back what was loaded: counts, and the books.
 *
 * How a row becomes SQL:
 *   - a row the pack created keeps its own id;
 *   - anything it points at that was already on the site (a branch, a product, a stock item, a heat, a mill, a
 *     machine, a ledger account) is found again by its code, never by an id from the QA database;
 *   - every time is moved from the moment the generator ran to the business moment the step stood for, and then,
 *     when the file is run, forward by whole working days so the 90 days always end on the last working day;
 *   - a stock balance that was already there is changed by the amount the pack moved, not overwritten.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { q, localDay, zoned } from './lib.js';
import { STAFF, PORTAL_LOGINS, CUSTOMERS } from './world.js';
import { BASE_ADMIN } from './generate.js';

export const MARKER = 'datapack.core-business';
const ZONE = 'America/Detroit';
const SKIP = new Set(['DocumentCounter', 'LedgerPeriod', '_cb_log', '_cb_step', '_cb_steps']);
const LEDGER = new Set(['JournalEntry', 'JournalLine', 'LedgerEvent']);
const WALK_IN = 'WALK-IN';
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|\bc[a-z0-9]{24}\b/g;
const ISO = /\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z/g;
const qs = (s) => `'${String(s).replace(/'/g, "''")}'`;
const qi = (s) => `"${s}"`;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

async function catalog() {
  const cols = {};
  for (const c of await q(`SELECT table_name AS t, column_name AS c, udt_name AS udt, data_type AS dt, is_nullable = 'YES' AS nullable FROM information_schema.columns WHERE table_schema = 'public' ORDER BY table_name, ordinal_position`)) {
    (cols[c.t] ||= []).push({ name: c.c, udt: c.udt, dt: c.dt, nullable: c.nullable });
  }
  const pk = {};
  for (const r of await q(`SELECT t.relname AS t, a.attname AS c FROM pg_index ix JOIN pg_class t ON t.oid = ix.indrelid JOIN pg_namespace n ON n.oid = t.relnamespace JOIN unnest(ix.indkey) WITH ORDINALITY k(attnum, ord) ON true JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = k.attnum WHERE ix.indisprimary AND n.nspname = 'public' ORDER BY t.relname, k.ord`)) {
    (pk[r.t] ||= []).push(r.c);
  }
  const fks = await q(`SELECT c.conrelid::regclass::text AS t, a.attname AS c, c.confrelid::regclass::text AS ft FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1] WHERE c.contype = 'f' AND array_length(c.conkey, 1) = 1`);
  const clean = (s) => s.replace(/^public\./, '').replace(/"/g, '');
  const uniques = await q(`SELECT t.relname AS t, array_agg(a.attname ORDER BY k.ord) AS cols FROM pg_index ix JOIN pg_class t ON t.oid = ix.indrelid JOIN pg_namespace n ON n.oid = t.relnamespace JOIN unnest(ix.indkey) WITH ORDINALITY k(attnum, ord) ON true JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = k.attnum WHERE ix.indisunique AND NOT ix.indisprimary AND n.nspname = 'public' AND ix.indpred IS NULL GROUP BY t.relname, ix.indexrelid`);
  return { cols, pk, fks: fks.map((f) => ({ t: clean(f.t), c: f.c, ft: clean(f.ft) })), uniques };
}

export async function dump({ outDir, partBytes = 90_000, allowFailed = false, log = console.log }) {
  const cat = await catalog();
  const steps = new Map((await q(`SELECT id, label, target, real_start, real_end, ok, pack FROM "_cb_steps" ORDER BY id`)).map((s) => [s.id, s]));
  const failed = [...steps.values()].filter((s) => s.ok === false);
  if (failed.length && !allowFailed) throw new Error(`${failed.length} steps failed during generation (first: ${failed[0].label}). Fix them and generate again.`);
  const entries = await q(`SELECT seq, step, tbl, op, new, old FROM "_cb_log" ORDER BY seq`);

  // ── replay: the final state of every row, and the step that last wrote each column ──────────────────
  const recs = new Map();
  const keyOf = (tbl, row) => `${tbl}\u0001${(cat.pk[tbl] || ['id']).map((c) => row[c]).join('\u0001')}`;
  const outside = { n: 0, tables: new Set() };
  for (const e of entries) {
    if (SKIP.has(e.tbl)) continue;
    const st = steps.get(e.step);
    if (!st) { outside.n += 1; outside.tables.add(e.tbl); continue; }
    if (!st.pack) continue;
    const row = e.new || e.old;
    const key = keyOf(e.tbl, row);
    let r = recs.get(key);
    if (e.op === 'INSERT') {
      r = { tbl: e.tbl, key, born: e.step, seq: e.seq, row: e.new, base: null, colStep: {}, deleted: false };
      for (const c of Object.keys(e.new)) r.colStep[c] = e.step;
      recs.set(key, r);
    } else if (e.op === 'UPDATE') {
      if (!r) { r = { tbl: e.tbl, key, born: null, seq: e.seq, row: e.old, base: e.old, colStep: {}, deleted: false }; recs.set(key, r); }
      for (const c of Object.keys(e.new)) if (!same(e.new[c], e.old[c])) r.colStep[c] = e.step;
      r.row = e.new;
    } else if (e.op === 'DELETE') {
      if (!r) throw new Error(`The pack deleted a row of ${e.tbl} that was already on file: ${JSON.stringify(e.old).slice(0, 200)}`);
      if (r.born === null) throw new Error(`The pack deleted a row of ${e.tbl} that was already on file`);
      recs.delete(key);
    }
  }
  const born = [...recs.values()].filter((r) => r.born !== null);
  const touched = [...recs.values()].filter((r) => r.born === null);
  const packIds = new Set();
  for (const r of born) if (r.row.id) packIds.add(r.row.id);

  // ── what was already on file, found again by its code ───────────────────────────────────────────────
  const baseExpr = new Map();
  const reg = async (sql, fn) => { for (const row of await q(sql)) if (!packIds.has(row.id)) baseExpr.set(row.id, fn(row)); };
  await reg(`SELECT id, code FROM "Location"`, (r) => `pg_temp.loc(${qs(r.code)})`);
  await reg(`SELECT id, sku AS code FROM "Product"`, (r) => `pg_temp.product(${qs(r.code)})`);
  await reg(`SELECT id, "coilNumber" AS code FROM "Coil"`, (r) => `pg_temp.coil(${qs(r.code)})`);
  await reg(`SELECT i.id, c."coilNumber" AS code FROM "Inventory" i JOIN "Coil" c ON c.id = i."coilId"`, (r) => `pg_temp.inv(${qs(r.code)})`);
  await reg(`SELECT id, "heatNumber" AS code FROM "Heat"`, (r) => `pg_temp.heat(${qs(r.code)})`);
  await reg(`SELECT id, code FROM "Grade"`, (r) => `pg_temp.grade(${qs(r.code)})`);
  await reg(`SELECT id, code FROM "Organization"`, (r) => `pg_temp.org(${qs(r.code)})`);
  // A machine is found by its branch, its kind and its place among the branch's machines of that kind: the codes differ
  // between sites (a branch whose machines came from the first set-up keeps those codes).
  await reg(`SELECT w.id, l.code || '/' || w.type || '/' || row_number() OVER (PARTITION BY w."locationId", w.type ORDER BY w.code) AS code FROM "WorkCenter" w JOIN "Location" l ON l.id = w."locationId" WHERE w."isActive"`, (r) => `pg_temp.wc(${qs(r.code)})`);
  await reg(`SELECT id, name AS code FROM "Role"`, (r) => `pg_temp.role(${qs(r.code)})`);
  await reg(`SELECT id, code FROM "LedgerAccount"`, (r) => `pg_temp.acct(${qs(r.code)})`);
  const admin = (await q(`SELECT id, "organizationId" FROM "User" WHERE email = $1`, [BASE_ADMIN]))[0];
  const house = (await q(`SELECT "ownerId" FROM "Location" WHERE code = 'JX'`))[0];
  if (admin?.organizationId) baseExpr.set(admin.organizationId, 'pg_temp.staff_org()');
  if (house?.ownerId) baseExpr.set(house.ownerId, 'pg_temp.house_org()');
  // What the set-up account did on the QA database was done, in the pack, by the vice president of operations.
  const coo = born.find((r) => r.tbl === 'User' && r.row.email === STAFF.find((s) => s.key === 'coo').email);
  if (!coo) throw new Error('The pack has no vice president of operations');
  const literalSwap = new Map([[admin.id, coo.row.id]]);
  // The walk-in account is one per site: made if it is not there, used if it is.
  const walkIn = born.find((r) => r.tbl === 'Organization' && r.row.code === WALK_IN);
  if (walkIn) { packIds.delete(walkIn.row.id); baseExpr.set(walkIn.row.id, `pg_temp.org(${qs(WALK_IN)})`); }
  const allIds = new Map();
  for (const t of Object.keys(cat.cols)) {
    if (!cat.cols[t].some((c) => c.name === 'id' && c.udt === 'text') || t.startsWith('_')) continue;
    for (const row of await q(`SELECT id FROM ${qi(t)}`)) if (!packIds.has(row.id) && !baseExpr.has(row.id)) allIds.set(row.id, t);
  }

  // ── time ─────────────────────────────────────────────────────────────────────────────────────────────
  const stepList = [...steps.values()];
  const winStart = stepList[0].real_start.getTime();
  const winEnd = (stepList[stepList.length - 1].real_end || stepList[stepList.length - 1].real_start).getTime() + 2000;
  const starts = stepList.map((s) => s.real_start.getTime());
  const deltaOf = (s) => s.target.getTime() - s.real_start.getTime();
  /** The step that was running at a real moment of the generation. */
  function stepAt(ms) {
    let lo = 0; let hi = starts.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid] <= ms) lo = mid; else hi = mid - 1; }
    return stepList[lo];
  }
  /** A real moment becomes the business moment: by the step it happened in, or by the step that wrote it. */
  function businessTime(ms, stepId) {
    const s = ms >= winStart && ms <= winEnd ? stepAt(ms) : steps.get(stepId);
    return new Date(ms + deltaOf(s));
  }
  const tsText = (d) => d.toISOString().replace('T', ' ').replace('Z', '');
  const dayNumber = (d) => { const p = localDay(d); return Math.round(Date.UTC(p.y, p.m - 1, p.d) / 86_400_000); };
  function businessDate(text, stepId) {
    const s = steps.get(stepId);
    const shift = dayNumber(s.target) - dayNumber(s.real_start);
    const [y, m, d] = text.slice(0, 10).split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d + shift)).toISOString().slice(0, 10);
  }
  let latest = 0;
  for (const s of stepList) if (s.pack && s.target.getTime() > latest) latest = s.target.getTime();
  const latestDay = localDay(new Date(latest));
  const genDay = `${latestDay.y}-${String(latestDay.m).padStart(2, '0')}-${String(latestDay.d).padStart(2, '0')}`;
  const genClock = `${String(latestDay.hour).padStart(2, '0')}:${String(latestDay.minute).padStart(2, '0')}`;

  // ── values ───────────────────────────────────────────────────────────────────────────────────────────
  const unresolved = new Map();
  const used = { coil: new Set(), product: new Set(), heat: new Set(), grade: new Set(), org: new Set(), wc: new Set(), loc: new Set(), role: new Set(), acct: new Set() };
  const noteUse = (expr) => { const m = /^pg_temp\.(\w+)\('(.*)'\)$/.exec(expr); if (m && used[m[1]]) used[m[1]].add(m[2].replace(/''/g, "'")); };
  function idExpr(v) {
    if (literalSwap.has(v)) return qs(literalSwap.get(v));
    if (packIds.has(v)) return qs(v);
    if (baseExpr.has(v)) { noteUse(baseExpr.get(v)); return baseExpr.get(v); }
    return null;
  }
  /** A text value: ids of things already on file become look-ups, and times written inside text move with the rest. */
  function textExpr(str, stepId, where) {
    const whole = idExpr(str);
    if (whole) return whole;
    const swaps = [];
    for (const tok of new Set(str.match(UUID) || [])) {
      if (packIds.has(tok)) continue;
      if (literalSwap.has(tok)) { swaps.push([tok, qs(literalSwap.get(tok))]); continue; }
      if (baseExpr.has(tok)) { noteUse(baseExpr.get(tok)); swaps.push([tok, baseExpr.get(tok)]); continue; }
      if (allIds.has(tok)) { const k = `${where} -> ${allIds.get(tok)}`; unresolved.set(k, (unresolved.get(k) || 0) + 1); }
    }
    for (const iso of new Set(str.match(ISO) || [])) {
      const ms = Date.parse(iso);
      if (!Number.isFinite(ms) || Math.abs(ms - winStart) > 500 * 86_400_000) continue;
      swaps.push([iso, `pg_temp.iso(${qs(tsText(businessTime(ms, stepId)))})`]);
    }
    let out = qs(str);
    for (const [tok, expr] of swaps) out = `replace(${out}, ${qs(tok)}, ${expr})`;
    return out;
  }
  function value(tbl, col, v, stepId) {
    if (v === null || v === undefined) return 'NULL';
    switch (col.udt) {
      case 'bool': return v ? 'true' : 'false';
      case 'int2': case 'int4': case 'int8': case 'numeric': case 'float4': case 'float8': return String(v);
      case 'timestamp': case 'timestamptz': return `pg_temp.t(${qs(tsText(businessTime(Date.parse(/Z|[+-]\d\d:?\d\d$/.test(v) ? v : `${v}Z`), stepId)))})`;
      case 'date': return `pg_temp.d(${qs(businessDate(v, stepId))})`;
      case 'jsonb': case 'json': return `${textExpr(JSON.stringify(v), stepId, `${tbl}.${col.name}`)}::jsonb`;
      case 'text': case 'varchar': return textExpr(String(v), stepId, `${tbl}.${col.name}`);
      default:
        if (col.dt === 'USER-DEFINED') return `${qs(v)}::${qi(col.udt)}`;
        if (col.dt === 'ARRAY') return `ARRAY[${v.map((x) => qs(x)).join(', ')}]::${qi(col.udt.replace(/^_/, ''))}[]`;
        throw new Error(`No rule for column ${tbl}.${col.name} of type ${col.udt}`);
    }
  }

  // ── rows the pack does not carry as they are ──────────────────────────────────────────────────────────
  const lockedHash = () => `!locked-${crypto.randomBytes(18).toString('hex')}`;
  for (const r of born) {
    if (r.tbl === 'User') { r.row = { ...r.row, passwordHash: lockedHash(), tokensValidAfter: null }; }
  }

  // ── order of the tables ──────────────────────────────────────────────────────────────────────────────
  const byTable = new Map();
  for (const r of born) { if (r === walkIn) continue; (byTable.get(r.tbl) || byTable.set(r.tbl, []).get(r.tbl)).push(r); }
  for (const rows of byTable.values()) rows.sort((a, b) => a.seq - b.seq);
  const tables = [...byTable.keys()];
  const colOf = (t, c) => cat.cols[t].find((x) => x.name === c);
  const edges = cat.fks.filter((f) => byTable.has(f.t) && byTable.has(f.ft) && byTable.get(f.t).some((r) => r.row[f.c] != null && packIds.has(r.row[f.c])));
  const deferred = new Set(); // "Table.column": written after every row exists
  for (const e of edges) if (e.t === e.ft) deferred.add(`${e.t}.${e.c}`);
  const order = [];
  const left = new Set(tables);
  while (left.size) {
    const ready = [...left].filter((t) => !edges.some((e) => e.t === t && e.ft !== t && left.has(e.ft) && !deferred.has(`${e.t}.${e.c}`)));
    if (ready.length) { for (const t of ready.sort()) { order.push(t); left.delete(t); } continue; }
    // A circle: put off a column that may be empty.
    const pick = edges.find((e) => left.has(e.t) && left.has(e.ft) && e.t !== e.ft && !deferred.has(`${e.t}.${e.c}`) && colOf(e.t, e.c).nullable);
    if (!pick) throw new Error(`Tables point at each other with no column that may be empty: ${[...left].join(', ')}`);
    deferred.add(`${pick.t}.${pick.c}`);
  }
  // The journal is written as drafts, then its lines, then posted: the database allows no other way.
  const ledgerOrder = order.filter((t) => LEDGER.has(t));
  const mainOrder = order.filter((t) => !LEDGER.has(t));

  // ── statements ───────────────────────────────────────────────────────────────────────────────────────
  const counts = {};
  function insertsFor(t) {
    const rows = byTable.get(t);
    const cols = cat.cols[t];
    const out = [];
    const later = [];
    let batch = []; let size = 0;
    const head = `INSERT INTO ${qi(t)} (${cols.map((c) => qi(c.name)).join(', ')}) VALUES\n`;
    const flush = () => { if (batch.length) out.push(`${head}${batch.join(',\n')};`); batch = []; size = 0; };
    for (const r of rows) {
      const vals = cols.map((c) => {
        const v = r.row[c.name];
        if (deferred.has(`${t}.${c.name}`) && v != null) { later.push([r, c]); return 'NULL'; }
        if (t === 'JournalEntry') {
          if (c.name === 'status') return qs('DRAFT');
          if (c.name === 'postedAt' || c.name === 'postedById') return 'NULL';
          if (c.name === 'entryNumber') return `pg_temp.je()`;
          if (c.name === 'periodId') return `pg_temp.period(pg_temp.d(${qs(businessDate(r.row.entryDate, r.colStep.entryDate))}))`;
        }
        return value(t, c, v, r.colStep[c.name] ?? r.born);
      });
      const line = `(${vals.join(', ')})`;
      if (size + line.length > 60_000 || batch.length >= 400) flush();
      batch.push(line); size += line.length;
    }
    flush();
    counts[t] = rows.length;
    const after = [];
    const byCol = new Map();
    for (const [r, c] of later) (byCol.get(c.name) || byCol.set(c.name, []).get(c.name)).push(r);
    for (const [c, list] of byCol) {
      for (let i = 0; i < list.length; i += 500) {
        after.push(`UPDATE ${qi(t)} AS x SET ${qi(c)} = v.ref FROM (VALUES\n${list.slice(i, i + 500).map((r) => `(${qs(r.row.id)}, ${idExpr(r.row[c])})`).join(',\n')}) AS v(id, ref) WHERE x.id = v.id;`);
      }
    }
    return { out, after };
  }
  const main = []; const mainAfter = [];
  if (walkIn) {
    const w = walkIn.row;
    main.push(`INSERT INTO "Organization" (id, code, name, type, "isActive", "createdAt", "updatedAt") VALUES (${qs(w.id)}, ${qs(w.code)}, ${qs(w.name)}, ${qs(w.type)}::"OrgType", true, pg_temp.t(${qs(tsText(businessTime(Date.parse(`${w.createdAt}Z`), walkIn.born)))}), pg_temp.t(${qs(tsText(businessTime(Date.parse(`${w.createdAt}Z`), walkIn.born)))})) ON CONFLICT (code) DO NOTHING;`);
  }
  for (const t of mainOrder) { const { out, after } = insertsFor(t); main.push(...out); mainAfter.push(...after); }
  main.push(...mainAfter);

  // Rows that were already there and the pack changed.
  const baseUpdates = []; const undo = []; const stockNeeds = []; const skippedBase = {};
  const QTY = ['qtyOnHand', 'qtyAvailable', 'qtyAllocated', 'qtyOnHold', 'qtyInTransit'];
  for (const r of touched.sort((a, b) => a.seq - b.seq)) {
    const changed = Object.keys(r.colStep).filter((c) => !same(r.row[c], r.base[c]));
    if (!changed.length) continue;
    if (r.tbl === 'User' || r.tbl === 'AppSetting' || r.tbl === 'LedgerAccount' || r.tbl === 'LedgerMapping') { skippedBase[r.tbl] = (skippedBase[r.tbl] || 0) + 1; continue; }
    const whereId = r.tbl === 'Inventory' ? null : idExpr(r.row.id);
    if (r.tbl !== 'Inventory' && (!whereId || whereId.startsWith("'"))) throw new Error(`The pack changed a ${r.tbl} row that was already on file and cannot be found again by a code: ${JSON.stringify(r.base).slice(0, 200)}`);
    const sets = []; const back = [];
    for (const c of changed) {
      const col = colOf(r.tbl, c);
      if (r.tbl === 'Inventory' && QTY.includes(c)) {
        const delta = Math.round((Number(r.row[c]) - Number(r.base[c])) * 1e6) / 1e6;
        if (!delta) continue;
        sets.push(`${qi(c)} = ${qi(c)} + (${delta})`); back.push(`${qi(c)} = ${qi(c)} - (${delta})`);
      } else {
        sets.push(`${qi(c)} = ${value(r.tbl, col, r.row[c], r.colStep[c])}`);
        if (!['updatedAt', 'lastMovement'].includes(c)) back.push(`${qi(c)} = ${col.udt === 'timestamp' ? (r.base[c] == null ? 'NULL' : qs(r.base[c].replace('T', ' '))) : value(r.tbl, col, r.base[c], stepList[0].id)}`);
      }
    }
    if (!sets.length) continue;
    let where;
    if (r.tbl === 'Inventory') {
      const coilExpr = idExpr(r.row.coilId);
      where = `"coilId" = ${coilExpr}`;
      const tag = /^pg_temp\.coil\('(.*)'\)$/.exec(coilExpr)?.[1];
      if (tag) stockNeeds.push({ tag, loc: /'(.*)'/.exec(baseExpr.get(r.base.locationId) || '')?.[1] || null, onHand: Number(r.base.qtyOnHand), available: Number(r.base.qtyAvailable), minAvailable: r.minAvailable });
    } else where = `id = ${whereId}`;
    baseUpdates.push(`UPDATE ${qi(r.tbl)} SET ${sets.join(', ')} WHERE ${where};`);
    if (back.length) undo.push(`UPDATE ${qi(r.tbl)} SET ${back.join(', ')} WHERE ${where};`);
    counts[`${r.tbl} (already on file, changed)`] = (counts[`${r.tbl} (already on file, changed)`] || 0) + 1;
  }
  main.push(...baseUpdates);
  for (const c of await q(`SELECT series, "lastNumber" FROM "DocumentCounter" ORDER BY series`)) {
    main.push(`INSERT INTO "DocumentCounter" (series, "lastNumber", "updatedAt") VALUES (${qs(c.series)}, ${c.lastNumber}, now()) ON CONFLICT (series) DO UPDATE SET "lastNumber" = GREATEST("DocumentCounter"."lastNumber", EXCLUDED."lastNumber"), "updatedAt" = now();`);
  }

  // The journal.
  const ledger = [];
  for (const t of ledgerOrder) { const { out, after } = insertsFor(t); ledger.push(...out, ...after); }
  const posted = (byTable.get('JournalEntry') || []).filter((r) => r.row.status === 'POSTED');
  for (let i = 0; i < posted.length; i += 300) {
    ledger.push(`UPDATE "JournalEntry" AS x SET status = 'POSTED', "postedAt" = v.at, "postedById" = v.by FROM (VALUES\n${posted.slice(i, i + 300).map((r) => `(${qs(r.row.id)}, ${value('JournalEntry', colOf('JournalEntry', 'postedAt'), r.row.postedAt, r.colStep.postedAt)}, ${r.row.postedById ? idExpr(r.row.postedById) || qs(r.row.postedById) : 'NULL::text'})`).join(',\n')}) AS v(id, at, by) WHERE x.id = v.id;`);
  }

  // ── checks made before anything is written ───────────────────────────────────────────────────────────
  used.org.delete(WALK_IN);
  const firstJe = (byTable.get('JournalEntry') || [])[0]?.row.id;
  const list = (set) => [...set].sort().map((x) => `(${qs(x)})`).join(', ');
  const need = (label, set, table, column) => (set.size ? `  SELECT string_agg(x, ', ') INTO missing FROM (SELECT x FROM (VALUES ${list(set)}) v(x) WHERE NOT EXISTS (SELECT 1 FROM ${qi(table)} WHERE ${qi(column)} = v.x) LIMIT 12) m;\n  IF missing IS NOT NULL THEN RAISE EXCEPTION 'The core business data pack needs % that are not on file: %. Load the working inventory first. Nothing was changed.', ${qs(label)}, missing; END IF;` : '');
  const taken = [];
  const BUSINESS_KEYS = [['Order', 'orderNumber'], ['Invoice', 'invoiceNumber'], ['Shipment', 'shipmentNumber'], ['RFQ', 'rfqNumber'], ['Quote', 'quoteNumber'], ['Job', 'jobNumber'], ['Coil', 'coilNumber'], ['Heat', 'heatNumber'], ['User', 'email'], ['Organization', 'code'], ['Package', 'packageId'], ['DropTag', 'dropTagId'], ['OnlineOrder', 'externalOrderId'], ['Operator', 'employeeCode'], ['StockTransfer', 'transferNumber'], ['JobInspection', 'inspectionNumber']];
  for (const [t, c] of BUSINESS_KEYS) {
    if (!byTable.has(t) || !colOf(t, c)) continue;
    const vals = new Set(byTable.get(t).map((r) => r.row[c]).filter((v) => v != null));
    if (!vals.size) continue;
    taken.push(`  SELECT string_agg(x, ', ') INTO missing FROM (SELECT x FROM (VALUES ${list(vals)}) v(x) WHERE EXISTS (SELECT 1 FROM ${qi(t)} WHERE ${qi(c)} = v.x) LIMIT 12) m;\n  IF missing IS NOT NULL THEN RAISE EXCEPTION 'The core business data pack cannot be loaded: these % numbers are already in use: %. Nothing was changed.', ${qs(t)}, missing; END IF;`);
  }
  const stock = stockNeeds.length ? `  SELECT string_agg(v.tag, ', ') INTO missing FROM (VALUES ${stockNeeds.map((s) => `(${qs(s.tag)}, ${s.onHand}, ${s.available}, ${s.loc ? qs(s.loc) : 'NULL'})`).join(', ')}) v(tag, onhand, available, loc)
    WHERE NOT EXISTS (SELECT 1 FROM "Coil" c JOIN "Inventory" i ON i."coilId" = c.id JOIN "Location" l ON l.id = i."locationId" WHERE c."coilNumber" = v.tag AND l.code = v.loc AND abs(i."qtyOnHand" - v.onhand) < 0.01 AND abs(i."qtyAvailable" - v.available) < 0.01);
  IF missing IS NOT NULL THEN RAISE EXCEPTION 'The core business data pack moves stock items that are no longer as the working inventory loaded them (sold, moved or reserved since): %. Nothing was changed.', left(missing, 600); END IF;` : '';
  const preflight = `DO $cb_check$
DECLARE missing text;
BEGIN
${[need('branches', used.loc, 'Location', 'code'), need('products', used.product, 'Product', 'sku'), need('stock items', used.coil, 'Coil', 'coilNumber'), need('heats', used.heat, 'Heat', 'heatNumber'), need('grades', used.grade, 'Grade', 'code'), need('mills', used.org, 'Organization', 'code'), need('roles', used.role, 'Role', 'name')].filter(Boolean).join('\n')}
${used.wc.size ? `  SELECT string_agg(x, ', ') INTO missing FROM (SELECT x FROM (VALUES ${list(used.wc)}) v(x) WHERE pg_temp.wc_or_null(v.x) IS NULL LIMIT 12) m;
  IF missing IS NOT NULL THEN RAISE EXCEPTION 'The core business data pack needs machines that are not on file (branch/kind/number): %. Nothing was changed.', missing; END IF;` : ''}
${taken.join('\n')}
${firstJe ? `  IF EXISTS (SELECT 1 FROM "JournalEntry" WHERE id = ${qs(firstJe)}) THEN RAISE EXCEPTION 'The core business data pack was loaded and removed on this site before, while the books were running. Its journal entries stay in the books with their reversals (a journal is never deleted from), so the pack cannot be loaded a second time here. Nothing was changed.'; END IF;` : ''}
${stock}
END $cb_check$;`;

  // ── the files ────────────────────────────────────────────────────────────────────────────────────────
  const prelude = preludeSql({ genDay, genClock });
  const wrapLedger = (stmts) => chunk(stmts, 55_000).map((c) => `DO $cb_ledger$ BEGIN IF pg_temp.ledger_on() THEN\n${c.join('\n')}\nEND IF; END $cb_ledger$;`);
  const ledgerStmts = wrapLedger(ledger);
  const taxRates = `INSERT INTO "SalesTaxRate" (state, rate, "updatedAt") VALUES ('MI', 0.06, now()), ('OH', 0.0575, now()), ('IN', 0.07, now()) ON CONFLICT (state) DO NOTHING;`;
  const all = [taxRates, ...main, ...ledgerStmts];
  const rowTotal = Object.entries(counts).filter(([k]) => !k.includes('(')).reduce((s, [, n]) => s + n, 0);
  const header = (what) => `-- STEELWISE core business data pack${what}.
-- Paste all of this into the Supabase SQL Editor (New query) and click Run.
-- It runs as one transaction: if anything fails, nothing changes. Run it twice: the second run changes nothing.
-- Needs the five branches and the working inventory (database updates 20261122100000 and 20261126090000 to 20261126090900).
-- ${rowTotal} rows: customers, staff, quotes, orders, jobs, packages, shipments, invoices, payments, purchase orders, receipts,
-- transfers and the journal, covering the 90 days up to the last working day before it is run.
-- Made by src/backend/scripts/build-core-data-pack.js. Do not edit by hand.
`;
  const guard = (marker, body, { first = false, requires = null, done = '' } = {}) => `DO $cb_pack$
BEGIN
  IF EXISTS (SELECT 1 FROM "AppSetting" WHERE key IN (${qs(marker)}, ${qs(MARKER)})) THEN
    RAISE NOTICE 'The core business data pack is already loaded (%). Nothing was changed.', ${qs(marker)};
    RETURN;
  END IF;
${requires ? `  IF NOT EXISTS (SELECT 1 FROM "AppSetting" WHERE key = ${qs(requires)}) THEN RAISE EXCEPTION 'Run the parts in order: % has not been run yet. Nothing was changed.', ${qs(requires)}; END IF;\n` : ''}${first ? '  PERFORM pg_temp.cb_begin();\n' : ''}  EXECUTE $cb_body$
${body}
$cb_body$;
  ${done}
  INSERT INTO "AppSetting" (key, value, "updatedAt") VALUES (${qs(marker)}, jsonb_build_object('loadedAt', now(), 'shiftDays', (SELECT n FROM cb_cfg), 'ledger', pg_temp.ledger_on(), 'generatedFor', ${qs(genDay)}, 'rows', ${rowTotal}), now());
END $cb_pack$;`;

  fs.mkdirSync(outDir, { recursive: true });
  const single = `${header('')}\nBEGIN;\n\n${prelude}\n\n${guard(MARKER, `${preflight}\n\n${all.join('\n\n')}`, { first: true })}\n\nCOMMIT;\n`;
  fs.writeFileSync(path.join(outDir, 'core-business.sql'), single);

  const partsDir = path.join(outDir, 'core-business-parts');
  fs.rmSync(partsDir, { recursive: true, force: true });
  fs.mkdirSync(partsDir, { recursive: true });
  const partChunks = chunk([preflight, ...all], partBytes);
  const partName = (i) => `core-business-part-${String(i + 1).padStart(2, '0')}-of-${String(partChunks.length).padStart(2, '0')}.sql`;
  partChunks.forEach((c, i) => {
    const last = i === partChunks.length - 1;
    const marker = last ? MARKER : `${MARKER}.part-${String(i + 1).padStart(2, '0')}`;
    const requires = i === 0 ? null : `${MARKER}.part-${String(i).padStart(2, '0')}`;
    const done = last ? `DELETE FROM "AppSetting" WHERE key LIKE ${qs(`${MARKER}.part-%`)};` : '';
    fs.writeFileSync(path.join(partsDir, partName(i)), `${header(`, part ${i + 1} of ${partChunks.length}. Run the parts in order`)}\nBEGIN;\n\n${prelude}\n\n${guard(marker, c.join('\n\n'), { first: i === 0, requires, done })}\n\nCOMMIT;\n`);
  });

  // ── remove ───────────────────────────────────────────────────────────────────────────────────────────
  const idList = (rows) => rows.map((r) => qs(r.row.id)).join(', ');
  const del = [];
  for (const key of deferred) {
    const [t, c] = key.split('.');
    if (LEDGER.has(t) || !colOf(t, c).nullable) continue;
    const rows = byTable.get(t).filter((r) => r.row[c] != null);
    for (let i = 0; i < rows.length; i += 800) del.push(`UPDATE ${qi(t)} SET ${qi(c)} = NULL WHERE id IN (${idList(rows.slice(i, i + 800))});`);
  }
  for (const t of [...mainOrder].reverse()) {
    const rows = byTable.get(t);
    const pk = cat.pk[t] || ['id'];
    for (let i = 0; i < rows.length; i += 800) {
      const part = rows.slice(i, i + 800);
      del.push(pk.length === 1 ? `DELETE FROM ${qi(t)} WHERE ${qi(pk[0])} IN (${part.map((r) => qs(r.row[pk[0]])).join(', ')});` : `DELETE FROM ${qi(t)} WHERE (${pk.map(qi).join(', ')}) IN (${part.map((r) => `(${pk.map((c) => idExpr(r.row[c]) || qs(r.row[c])).join(', ')})`).join(', ')});`);
    }
  }
  const jeIds = (byTable.get('JournalEntry') || []).map((r) => qs(r.row.id));
  const eventRows = byTable.get('LedgerEvent') || [];
  const removeSql = `-- STEELWISE core business data pack: REMOVE.
-- Paste all of this into the Supabase SQL Editor and click Run. One transaction: if anything fails, nothing changes.
-- Takes out every row the pack added and puts the stock balances it moved back. Document numbers are not reused.
-- It is refused (nothing changes) when work entered since then is built on the pack's rows, for example a new order
-- for one of its customers: remove that work first, or keep the pack.
-- The journal cannot be deleted from: each of the pack's journal entries is reversed with a new entry dated today.

BEGIN;

${prelude}

DO $cb_remove$
DECLARE e record; rid text; today date := (now() AT TIME ZONE '${ZONE}')::date; n int := 0;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "AppSetting" WHERE key LIKE ${qs(`${MARKER}%`)}) THEN
    RAISE NOTICE 'The core business data pack is not loaded. Nothing was changed.';
    RETURN;
  END IF;
  PERFORM pg_temp.cb_begin();
${jeIds.length ? `  FOR e IN SELECT j.* FROM "JournalEntry" j WHERE j.id IN (${jeIds.join(', ')}) AND j.status = 'POSTED' AND NOT EXISTS (SELECT 1 FROM "JournalEntry" r WHERE r."reversesEntryId" = j.id AND r.memo LIKE 'Core business data pack removed%') ORDER BY j."entryNumber" LOOP
    rid := gen_random_uuid()::text;
    INSERT INTO "JournalEntry" (id, "entryNumber", "entryDate", "periodId", status, kind, "eventKind", "sourceType", "sourceId", "ruleVersion", currency, "locationId", "legalEntityId", memo, "reversesEntryId", "createdByService", "createdAt")
    VALUES (rid, pg_temp.je(), today, pg_temp.period(today), 'DRAFT', 'REVERSAL', e."eventKind", e."sourceType", e."sourceId", e."ruleVersion", e.currency, e."locationId", e."legalEntityId", 'Core business data pack removed: reversal of ' || e."entryNumber", e.id, 'data-pack', now());
    INSERT INTO "JournalLine" (id, "entryId", "lineNumber", "accountId", debit, credit, "locationId", division, "customerId", "supplierId", "productId", "coilId", jurisdiction, memo)
    SELECT gen_random_uuid()::text, rid, l."lineNumber", l."accountId", l.credit, l.debit, l."locationId", l.division, l."customerId", l."supplierId", l."productId", l."coilId", l.jurisdiction, l.memo FROM "JournalLine" l WHERE l."entryId" = e.id;
    UPDATE "JournalEntry" SET status = 'POSTED', "postedAt" = now() WHERE id = rid;
    n := n + 1;
  END LOOP;
  RAISE NOTICE 'Journal entries reversed: %', n;
` : ''}${eventRows.length ? chunk(eventRows.map((r) => qs(r.row.id)), 30_000, ', ').map((ids) => `  DELETE FROM "LedgerEvent" WHERE id IN (${ids});`).join('\n') : ''}
  EXECUTE $cb_body$
${del.join('\n')}
${undo.join('\n')}
$cb_body$;
  DELETE FROM "AppSetting" WHERE key LIKE ${qs(`${MARKER}%`)};
END $cb_remove$;

COMMIT;
`;
  fs.writeFileSync(path.join(outDir, 'remove-core-business.sql'), removeSql);

  // ── check ────────────────────────────────────────────────────────────────────────────────────────────
  const checkTables = ['Organization', 'User', 'Operator', 'Address', 'RFQ', 'Quote', 'Order', 'OrderLine', 'Job', 'DispatchTimeLog', 'Package', 'DropTag', 'Shipment', 'ShipmentStop', 'Invoice', 'Payment', 'MaterialMovement', 'Coil', 'Heat', 'StockTransfer', 'OnlineOrder', 'PosSession', 'JournalEntry'].filter((t) => byTable.has(t));
  const groupBy = { Order: ['orderType', 'status'], Job: ['status'], Shipment: ['status'], Invoice: ['kind', 'status'], Quote: ['status'], RFQ: ['status'], Organization: ['type'] };
  const sel = [];
  for (const t of checkTables) {
    const rows = byTable.get(t);
    const ids = `(${idList(rows)})`;
    const ledgerNote = LEDGER.has(t) ? ` || CASE WHEN (SELECT (value->>'ledger')::boolean FROM "AppSetting" WHERE key = ${qs(MARKER)}) THEN '' ELSE ' (the books were not started when the pack was loaded: none expected)' END` : '';
    sel.push(`SELECT ${sel.length + 1} AS n, 'rows' AS section, ${qs(t)}${ledgerNote} AS item, ${LEDGER.has(t) ? `CASE WHEN (SELECT (value->>'ledger')::boolean FROM "AppSetting" WHERE key = ${qs(MARKER)}) THEN ${rows.length} ELSE 0 END` : rows.length}::text AS expected, (SELECT count(*) FROM ${qi(t)} WHERE id IN ${ids})::text AS found`);
    if (groupBy[t]) {
      const g = groupBy[t];
      const tally = new Map();
      for (const r of rows) { const k = g.map((c) => r.row[c]).join(' / '); tally.set(k, (tally.get(k) || 0) + 1); }
      for (const [k, n] of [...tally].sort()) {
        sel.push(`SELECT ${sel.length + 1}, ${qs(`${t} by ${g.join(', ')}`)}, ${qs(k)}, ${n}::text, (SELECT count(*) FROM ${qi(t)} WHERE id IN ${ids} AND ${g.map((c, i) => `${qi(c)}::text = ${qs(k.split(' / ')[i])}`).join(' AND ')})::text`);
      }
    }
  }
  const checkSql = `-- STEELWISE core business data pack: CHECK. Read-only: it changes nothing.
-- Paste into the Supabase SQL Editor and click Run. Every line should say "yes" in the last column.

WITH checks AS (
${sel.join('\nUNION ALL ')}
UNION ALL SELECT 9000, 'pack', 'loaded', 'yes', CASE WHEN EXISTS (SELECT 1 FROM "AppSetting" WHERE key = ${qs(MARKER)}) THEN 'yes' ELSE 'no' END
UNION ALL SELECT 9001, 'books', 'trial balance: debits equal credits (posted entries)', '0.00', (SELECT COALESCE(sum(l.debit) - sum(l.credit), 0)::numeric(18,2)::text FROM "JournalLine" l JOIN "JournalEntry" j ON j.id = l."entryId" WHERE j.status = 'POSTED')
UNION ALL SELECT 9002, 'books', 'receivables in the ledger equal the open invoices (when the books are started)',
  (SELECT COALESCE(sum("totalAmount" - "paidAmount"), 0)::numeric(18,2)::text FROM "Invoice" WHERE status NOT IN ('CANCELLED', 'DRAFT')),
  CASE WHEN EXISTS (SELECT 1 FROM "AppSetting" WHERE key = 'ledger.activation' AND value->>'active' = 'true')
       THEN (SELECT COALESCE(sum(l.debit) - sum(l.credit), 0)::numeric(18,2)::text FROM "JournalLine" l JOIN "JournalEntry" j ON j.id = l."entryId" JOIN "LedgerAccount" a ON a.id = l."accountId" JOIN "LedgerMapping" m ON m."accountCode" = a.code WHERE j.status = 'POSTED' AND m.key = 'RECEIVABLES')
       ELSE (SELECT COALESCE(sum("totalAmount" - "paidAmount"), 0)::numeric(18,2)::text FROM "Invoice" WHERE status NOT IN ('CANCELLED', 'DRAFT')) END
UNION ALL SELECT 9003, 'stock', 'every balance adds up: on hand = available + reserved + on hold + in transit', '0', (SELECT count(*)::text FROM "Inventory" WHERE abs("qtyOnHand" - "qtyAvailable" - "qtyAllocated" - "qtyOnHold" - "qtyInTransit") > 0.01)
UNION ALL SELECT 9004, 'stock', 'reserved on each stock item equals the reservations on file', '0', (SELECT count(*)::text FROM "Inventory" i WHERE abs(i."qtyAllocated" - COALESCE((SELECT sum(a."qtyAllocated") FROM "OrderLineAllocation" a WHERE a."coilId" = i."coilId"), 0)) > 0.01)
UNION ALL SELECT 9005, 'time', 'nothing the pack did is dated in the future', '0', (SELECT count(*)::text FROM "Order" WHERE id IN (${idList(byTable.get('Order') || [])}) AND "createdAt" > now())
)
SELECT section, item, expected, found, CASE WHEN expected = found THEN 'yes' ELSE 'NO' END AS ok FROM checks ORDER BY n;
`;
  fs.writeFileSync(path.join(outDir, 'check-core-business.sql'), checkSql);

  const summary = {
    files: { 'core-business.sql': single.length, parts: partChunks.length, 'remove-core-business.sql': removeSql.length, 'check-core-business.sql': checkSql.length },
    rows: rowTotal, tables: counts, order, deferred: [...deferred], generatedFor: genDay, latest: `${genDay} ${genClock}`,
    outsideSteps: { n: outside.n, tables: [...outside.tables] }, skippedBase, unresolved: Object.fromEntries(unresolved),
  };
  fs.writeFileSync(path.join(outDir, 'core-business.manifest.json'), `${JSON.stringify({ rows: rowTotal, tables: counts, generatedFor: genDay, parts: partChunks.length, staff: STAFF.length, customers: CUSTOMERS.length, storeLogins: PORTAL_LOGINS.length }, null, 1)}\n`);
  if (unresolved.size) log(`  ! ids of rows already on file that the pack cannot find again by a code: ${JSON.stringify(Object.fromEntries(unresolved))}`);
  return summary;
}

function chunk(stmts, bytes, joiner = null) {
  const out = []; let cur = []; let size = 0;
  for (const s of stmts) {
    if (cur.length && size + s.length > bytes) { out.push(cur); cur = []; size = 0; }
    cur.push(s); size += s.length;
  }
  if (cur.length) out.push(cur);
  return joiner === null ? out : out.map((c) => c.join(joiner));
}

/** The helpers every part starts with: look-ups by code, and the move of every time to the day the file is run. */
function preludeSql({ genDay, genClock }) {
  const find = (name, table, column, what) => `CREATE OR REPLACE FUNCTION pg_temp.${name}(k text) RETURNS text LANGUAGE plpgsql STABLE AS $f$
DECLARE r text;
BEGIN
  SELECT id INTO r FROM ${qi(table)} WHERE ${qi(column)} = k;
  IF r IS NULL THEN RAISE EXCEPTION 'The core business data pack needs ${what} % and it is not on file. Nothing was changed.', k; END IF;
  RETURN r;
END $f$;`;
  return `CREATE TEMP TABLE IF NOT EXISTS cb_cfg (one boolean PRIMARY KEY DEFAULT true, n int NOT NULL);
${find('loc', 'Location', 'code', 'branch')}
${find('product', 'Product', 'sku', 'product')}
${find('coil', 'Coil', 'coilNumber', 'stock item')}
${find('heat', 'Heat', 'heatNumber', 'heat')}
${find('grade', 'Grade', 'code', 'grade')}
${find('org', 'Organization', 'code', 'company')}
CREATE OR REPLACE FUNCTION pg_temp.wc_or_null(k text) RETURNS text LANGUAGE sql STABLE AS $f$
  SELECT x.id FROM (SELECT w.id, row_number() OVER (ORDER BY w.code) AS n FROM "WorkCenter" w JOIN "Location" l ON l.id = w."locationId"
                     WHERE w."isActive" AND l.code = split_part(k, '/', 1) AND w.type = split_part(k, '/', 2)) x WHERE x.n = split_part(k, '/', 3)::int $f$;
CREATE OR REPLACE FUNCTION pg_temp.wc(k text) RETURNS text LANGUAGE plpgsql STABLE AS $f$
DECLARE r text := pg_temp.wc_or_null(k);
BEGIN
  IF r IS NULL THEN RAISE EXCEPTION 'The core business data pack needs machine % (branch/kind/number) and it is not on file. Nothing was changed.', k; END IF;
  RETURN r;
END $f$;
${find('role', 'Role', 'name', 'role')}
${find('acct', 'LedgerAccount', 'code', 'ledger account')}
CREATE OR REPLACE FUNCTION pg_temp.inv(k text) RETURNS text LANGUAGE sql STABLE AS $f$ SELECT i.id FROM "Inventory" i JOIN "Coil" c ON c.id = i."coilId" WHERE c."coilNumber" = k $f$;
-- The company the branches belong to, and the company the staff sign in under (the same one on most sites).
CREATE OR REPLACE FUNCTION pg_temp.house_org() RETURNS text LANGUAGE plpgsql STABLE AS $f$
DECLARE r text;
BEGIN
  SELECT "ownerId" INTO r FROM "Location" WHERE code = 'JX';
  IF r IS NULL THEN SELECT "organizationId" INTO r FROM "User" WHERE "isActive" AND "customerId" IS NULL GROUP BY 1 ORDER BY count(*) DESC, 1 LIMIT 1; END IF;
  IF r IS NULL THEN RAISE EXCEPTION 'The core business data pack cannot tell which company owns the branches. Nothing was changed.'; END IF;
  RETURN r;
END $f$;
CREATE OR REPLACE FUNCTION pg_temp.staff_org() RETURNS text LANGUAGE plpgsql STABLE AS $f$
DECLARE r text;
BEGIN
  SELECT u."organizationId" INTO r FROM "User" u WHERE u."isActive" AND u."customerId" IS NULL AND u."organizationId" IS NOT NULL AND u.email NOT LIKE '%@steelwise-staff.com' GROUP BY 1 ORDER BY count(*) DESC, 1 LIMIT 1;
  RETURN COALESCE(r, pg_temp.house_org());
END $f$;
CREATE OR REPLACE FUNCTION pg_temp.ledger_on() RETURNS boolean LANGUAGE sql STABLE AS $f$
  SELECT COALESCE((SELECT (value->>'ledger')::boolean FROM "AppSetting" WHERE key LIKE '${MARKER}%' ORDER BY key DESC LIMIT 1),
                  EXISTS (SELECT 1 FROM "AppSetting" WHERE key = 'ledger.activation' AND value->>'active' = 'true')) $f$;
-- Working days: a date moves forward by n working days and keeps its day of the week pattern (a weekend date goes with its Friday).
CREATE OR REPLACE FUNCTION pg_temp.bd(d date, n int) RETURNS date LANGUAGE sql IMMUTABLE AS $f$
  SELECT (b.fri - (b.dow - 1) + ((b.dow - 1 + n) - (((b.dow - 1 + n) % 5) + 5) % 5) / 5 * 7 + (((b.dow - 1 + n) % 5) + 5) % 5 + b.extra)::date
    FROM (SELECT CASE WHEN extract(isodow FROM d)::int > 5 THEN d - (extract(isodow FROM d)::int - 5) ELSE d END AS fri,
                 LEAST(extract(isodow FROM d)::int, 5) AS dow,
                 GREATEST(extract(isodow FROM d)::int - 5, 0) AS extra) b $f$;
CREATE OR REPLACE FUNCTION pg_temp.t(x text) RETURNS timestamp LANGUAGE sql STABLE AS $f$ SELECT pg_temp.bd(x::timestamp::date, (SELECT n FROM cb_cfg)) + x::timestamp::time $f$;
CREATE OR REPLACE FUNCTION pg_temp.d(x text) RETURNS date LANGUAGE sql STABLE AS $f$ SELECT pg_temp.bd(x::date, (SELECT n FROM cb_cfg)) $f$;
CREATE OR REPLACE FUNCTION pg_temp.iso(x text) RETURNS text LANGUAGE sql STABLE AS $f$ SELECT to_char(pg_temp.t(x), 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') $f$;
CREATE OR REPLACE FUNCTION pg_temp.je() RETURNS text LANGUAGE sql VOLATILE AS $f$ SELECT 'JE-' || lpad(nextval('"JournalEntry_number_seq"')::text, 8, '0') $f$;
CREATE OR REPLACE FUNCTION pg_temp.period(d date) RETURNS text LANGUAGE plpgsql VOLATILE AS $f$
DECLARE r text; y int := extract(year FROM d)::int; m int := extract(month FROM d)::int;
BEGIN
  SELECT id INTO r FROM "LedgerPeriod" WHERE year = y AND month = m;
  IF r IS NULL THEN
    r := gen_random_uuid()::text;
    INSERT INTO "LedgerPeriod" (id, year, month, "startsOn", "endsOn", status, "createdAt", "updatedAt")
    VALUES (r, y, m, make_date(y, m, 1), (make_date(y, m, 1) + interval '1 month' - interval '1 day')::date, 'OPEN', now(), now());
  END IF;
  RETURN r;
END $f$;
-- How many working days to move everything: the pack was made for ${genDay} (its last entry is at ${genClock} Michigan time).
-- It lands on today when today is a working day and that time has passed, otherwise on the working day before.
CREATE OR REPLACE FUNCTION pg_temp.cb_begin() RETURNS void LANGUAGE plpgsql AS $f$
DECLARE here timestamp := now() AT TIME ZONE '${ZONE}'; last date; n int; stored int;
BEGIN
  SELECT (value->>'shiftDays')::int INTO stored FROM "AppSetting" WHERE key LIKE '${MARKER}%' ORDER BY key LIMIT 1;
  IF stored IS NOT NULL THEN n := stored;
  ELSE
    last := here::date;
    IF extract(isodow FROM last)::int > 5 OR here::time < time '${genClock}' + interval '10 minutes' THEN
      last := last - 1;
      WHILE extract(isodow FROM last)::int > 5 LOOP last := last - 1; END LOOP;
    END IF;
    SELECT count(*) INTO n FROM generate_series(date '${genDay}' + 1, last, interval '1 day') g WHERE extract(isodow FROM g)::int <= 5;
    n := GREATEST(COALESCE(n, 0), 0);
  END IF;
  DELETE FROM cb_cfg;
  INSERT INTO cb_cfg (one, n) VALUES (true, n);
END $f$;
SELECT pg_temp.cb_begin();`;
}

export { zoned };
