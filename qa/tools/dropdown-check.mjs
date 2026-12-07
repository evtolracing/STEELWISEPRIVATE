// Every dropdown that picks a record opens with the list showing, scrolls, and has a search box at the top
// (owner, 2026-12-05: "any drop downs such as customers, materials etc anywhere in the system should populate ... in a
// drop down to scroll and include search at top"). Those dropdowns use SearchableTextField or SearchableSelect from
// components/common/SearchableSelect.jsx. This check reads every screen and counts a plain <TextField select> or
// <Select> whose items come from a list of records (customers, suppliers, grades, branches, machines, people and the
// rest). The count must be 0. Short fixed lists (status, priority, severity, unit) stay plain and are not counted.
//   node qa/tools/dropdown-check.mjs [--json]
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(path.join(root, 'package.json'));
const espree = require('espree');
const src = path.join(root, 'src/frontend/src');

// A list is a list of records when the name it is drawn from says so. Constants in capitals (US_STATES, PRIORITIES)
// are fixed lists and are judged by length below.
const RECORDS = /(customer|supplier|vendor|seller|material|grade|product|location|branch|site|workcenter|work_center|wctypes|wc\b|filteredwc|machine|operator|people|person|staff|user|owner|inspector|host|worker|asset|job|stock|coil|unit|account|role|compan|course|mill|claim|invoice|shipment|division|plan|defectcode|categor|cutoffrule|csr|lines?\b|items\b|order)/i;
const FIXED_LONG = 12; // a fixed list longer than this also gets search (states, time zones)

const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? (['mocks', 'node_modules'].includes(e.name) ? [] : walk(path.join(dir, e.name))) : /\.jsx$/.test(e.name) ? [path.join(dir, e.name)] : []));

// Only screens the app can reach count: follow the imports from main.jsx.
const reach = new Set();
const resolve = (from, spec) => { if (!spec.startsWith('.')) return null; const b = path.resolve(path.dirname(from), spec); for (const c of [b, `${b}.jsx`, `${b}.js`, `${b}/index.jsx`, `${b}/index.js`]) if (fs.existsSync(c) && fs.statSync(c).isFile()) return c; return null; };
const follow = (f) => { if (reach.has(f)) return; reach.add(f); for (const m of fs.readFileSync(f, 'utf8').matchAll(/(?:from\s+|import\s*\(\s*|import\s+)['"]([^'"]+)['"]/g)) { const r = resolve(f, m[1]); if (r) follow(r); } };
follow(path.join(src, 'main.jsx'));

// How many entries a fixed list declared in the same file has (const NAME = [ ... ]).
const constLength = (ast, name) => {
  let n = 0;
  const visit = (node) => {
    if (!node || typeof node.type !== 'string' || n) return;
    if (node.type === 'VariableDeclarator' && node.id?.name === name && node.init?.type === 'ArrayExpression') { n = node.init.elements.length; return; }
    for (const k of Object.keys(node)) { const v = node[k]; if (Array.isArray(v)) v.forEach((c) => c && typeof c.type === 'string' && visit(c)); else if (v && typeof v.type === 'string') visit(v); }
  };
  visit(ast);
  return n;
};

const plain = [];
let searchable = 0;
for (const file of walk(src).filter((f) => reach.has(f))) {
  const text = fs.readFileSync(file, 'utf8');
  let ast;
  try { ast = espree.parse(text, { ecmaVersion: 'latest', sourceType: 'module', ecmaFeatures: { jsx: true }, loc: true, range: true }); } catch (e) { plain.push(`${path.relative(root, file)} could not be read: ${e.message}`); continue; }
  const s = (n) => text.slice(n.range[0], n.range[1]);
  const visit = (n) => {
    if (!n || typeof n.type !== 'string') return;
    if (n.type === 'JSXElement') {
      const o = n.openingElement;
      const name = s(o.name);
      const attrs = o.attributes.filter((a) => a.type === 'JSXAttribute').map((a) => a.name.name);
      if (name === 'SearchableTextField' || name === 'SearchableSelect') searchable += 1;
      const isSelect = name === 'Select' || (name === 'TextField' && attrs.includes('select'));
      if (isSelect && !attrs.includes('native')) {
        const body = s(n);
        const sources = [...body.matchAll(/([\w.$?[\]]+)\s*(?:\|\|\s*\[\]\s*\))?\s*\??\.(?:filter\([^)]*\)\s*\.)?map\(/g)].map((m) => m[1].replace(/^\(+/, ''));
        const label = (o.attributes.find((a) => a.type === 'JSXAttribute' && a.name.name === 'label')?.value);
        const labelText = label ? s(label).replace(/^["'{]|["'}]$/g, '') : '';
        const reasons = [];
        for (const src0 of sources) {
          const last = src0.split('.').filter(Boolean).pop() || '';
          if (/^[A-Z][A-Z0-9_]+$/.test(last)) { if (constLength(ast, last) > FIXED_LONG) reasons.push(`${last} (long fixed list)`); continue; }
          if (RECORDS.test(last)) reasons.push(last);
        }
        if (reasons.length) plain.push(`${path.relative(root, file)}:${n.loc.start.line} ${labelText ? `"${labelText}" ` : ''}from ${reasons.join(', ')}`);
      }
    }
    for (const k of Object.keys(n)) { const v = n[k]; if (Array.isArray(v)) v.forEach((c) => c && typeof c.type === 'string' && visit(c)); else if (v && typeof v.type === 'string') visit(v); }
  };
  visit(ast);
}

if (process.argv.includes('--json')) console.log(JSON.stringify({ plain, searchable }));
else {
  console.log(`record dropdowns with search at the top: ${searchable}`);
  console.log(`record dropdowns with no search: ${plain.length} (must be 0)`);
  for (const p of plain) console.log(`  no search: ${p}`);
}
process.exit(plain.length ? 1 : 0);
