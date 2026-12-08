// "Location", never "branch" (owner, 2026-12-08: "change the terminology in all areas of the system that refer to
// branches to locations. Alro uses the term location not branch"). This check reads every screen, server message, report
// and assistant text in src/frontend/src and src/backend/src and counts the words a person can read: text between JSX
// tags and string or template text. A word "branch" or "branches" there must be 0.
// Code names stay as they are (branchScope, BRANCH_MANAGER, isBranch, /api/ecom/branches, data-testid values): a
// string with no space in it is a code value, not wording, unless it is the bare word "Branch" or "Branches".
// Comments are not read. A place name such as "Branch County" is allowed below.
//   node qa/tools/wording-check.mjs [--json]
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
// espree comes with eslint: from the repository root, or from src/frontend where CI installs only that.
const espree = (() => {
  for (const at of ['package.json', 'src/frontend/package.json']) {
    try { return createRequire(path.join(root, at))('espree'); } catch { /* try the next */ }
  }
  throw new Error('espree is not installed: run npm ci in the repository root or in src/frontend');
})();
const DIRS = ['src/frontend/src', 'src/backend/src'];
const WORD = /\bbranch(es)?\b/i;
const ALLOWED = [/\bBranch County\b/]; // a real county in Michigan, part of a customer's name
const CODE = /^(Branch|Branches)[.:!?]?$/; // the bare word is a label, even with no space
const SQL = /\b(SELECT|FROM|WHERE|JOIN|INSERT|UPDATE)\b/;

const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory()
  ? (['node_modules', 'mocks', '__mocks__'].includes(e.name) ? [] : walk(path.join(dir, e.name)))
  : /\.(jsx?|mjs|cjs)$/.test(e.name) ? [path.join(dir, e.name)] : []));

const found = [];
for (const file of DIRS.flatMap((d) => walk(path.join(root, d)))) {
  const text = fs.readFileSync(file, 'utf8');
  if (!WORD.test(text)) continue;
  let ast;
  try { ast = espree.parse(text, { ecmaVersion: 'latest', sourceType: 'module', ecmaFeatures: { jsx: true }, loc: true }); } catch { continue; }
  const say = (node, value) => found.push({ file: path.relative(root, file), line: node.loc.start.line, text: value.trim().slice(0, 140) });
  const visit = (node, parent) => {
    if (!node || typeof node.type !== 'string') return;
    if (['ImportDeclaration', 'ExportAllDeclaration'].includes(node.type)) return;
    const keyOf = parent && parent.type === 'Property' && parent.key === node && !parent.computed;
    let value = null;
    if (node.type === 'Literal' && typeof node.value === 'string' && !keyOf) value = node.value;
    else if (node.type === 'TemplateElement') value = node.value.raw;
    else if (node.type === 'JSXText') value = node.value;
    if (value && WORD.test(value) && !ALLOWED.some((a) => a.test(value))) {
      const words = node.type === 'JSXText' || /\s/.test(value.trim()) || CODE.test(value.trim());
      const attr = parent && parent.type === 'JSXAttribute' && ['id', 'name', 'labelId', 'data-testid', 'htmlFor', 'key', 'className', 'value'].includes(parent.name?.name);
      if (words && !attr && !(node.type === 'TemplateElement' && SQL.test(value))) say(node, value);
    }
    for (const k of Object.keys(node)) {
      if (k === 'parent' || k === 'loc' || k === 'range') continue;
      const v = node[k];
      if (Array.isArray(v)) v.forEach((c) => c && typeof c.type === 'string' && visit(c, node));
      else if (v && typeof v.type === 'string') visit(v, node);
    }
  };
  visit(ast, null);
}

if (process.argv.includes('--json')) console.log(JSON.stringify({ branchWording: found.length, found }, null, 1));
else {
  for (const f of found) console.log(`${f.file}:${f.line}  ${JSON.stringify(f.text)}`);
  console.log(`texts that say "branch" where a person reads them: ${found.length} (must be 0)`);
}
process.exit(found.length ? 1 : 0);
