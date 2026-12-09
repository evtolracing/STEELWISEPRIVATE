// "Location", never "branch" (owner, 2026-12-08: "change the terminology in all areas of the system that refer to
// branches to locations. Alro uses the term location not branch"). This check reads every screen, server message, report
// and assistant text in src/frontend/src and src/backend/src and counts the words a person can read: text between JSX
// tags and string or template text. A word "branch" or "branches" there must be 0.
// Code names stay as they are (branchScope, BRANCH_MANAGER, isBranch, /api/ecom/branches, data-testid values): a
// string with no space in it is a code value, not wording, unless it is the bare word "Branch" or "Branches".
// Comments are not read. A place name such as "Branch County" is allowed below.
//
// "Coil" only for material that comes on a coil (owner, 2026-12-08: "many materials come in coils but [the word is]
// being used wrong ... bring to industry standards"). The stock record is called Coil in code, so the word is easy to
// leak onto a screen about plate or bar. Every text a person reads that says "coil" or "coils" must be on the reviewed
// list below (COIL_REVIEWED): each one there is about real coils (the coil form, slitting, coil diameters, strapping).
// A new one fails until someone checks it says coil only where the material is on a coil. The bare code value "COIL"
// is a form code, not wording. The terms are in src/frontend/src/constants/stockForms.js.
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
const COIL = /\bcoils?\b/i;
const COIL_CODE = /^COILS?$/; // the form code
// file -> the texts in it that say coil and were checked to be about material that really is on a coil.
const COIL_REVIEWED = {
  'src/frontend/src/components/ecommerce/ProductFiltersDrawer.jsx': ['Coil'],
  'src/frontend/src/components/inventory/InventoryUpload.jsx': ['Coils (master and slit)', /^Only for flat-rolled material wound on a coil\./, /^For drops and remnants cut from an item on file\./, /^The form column says what each item is/],
  'src/frontend/src/components/jobs/JobPlanningDialog.jsx': ['Slit Coil'],
  'src/frontend/src/components/orders/MaterialPicker.jsx': ['Coil'],
  'src/frontend/src/constants/materials.js': ['Coil', 'Slit Coil'],
  'src/frontend/src/constants/processingTypes.js': ['Slit coil to narrower widths', 'Cut coil into flat sheets'],
  'src/frontend/src/constants/stockForms.js': ['Coil', /^Flat-rolled strip wound on a coil/, /^Wire, on a coil or spool/],
  'src/frontend/src/help/manualContent.js': [/^Inventory lists every stock item the company holds: each coil, sheet, plate, bar or bundle/, /^Type the item number \(tag\) and choose the form: coil, sheet, plate/, /^Click Upload file and pick the kind of stock: coils, sheets, plates/],
  'src/frontend/src/pages/ModernOrderBoardPage.jsx': [/^e\.g\., HR Coil 0\.125/],
  'src/frontend/src/pages/ReceivingPage.jsx': ['Coil', 'Coil only for material wound on a coil'],
  'src/frontend/src/pages/SQM/InboundReceivingPage.jsx': ['One for a coil. For bundles, the number of bars, plates or sheets.'],
  'src/frontend/src/pages/SQM/SupplierListPage.jsx': ['For example: plate, sheet, coil'],
  'src/frontend/src/pages/WorkOrders/WorkOrderCreatePage.jsx': [/^Nothing matches\. Try the stock number, material, grade, form \(plate, sheet, coil\)/, /Every form is listed: coil, sheet, plate, bar and the rest\./],
  'src/frontend/src/pages/WorkOrders/sourceStock.js': ['Coil'],
  'src/backend/src/data/dispatchData.js': ['Coil slitting lines', 'Cut-to-length lines for coil processing'],
  'src/backend/src/lib/receivingRules.js': [/^The form \(sheet, plate, bar, tube, coil and so on\) is required/, /^A coil has no cut length\./],
  'src/backend/src/lib/assistantInput.js': [/^Stock records are stored under the code name coil/],
  'src/backend/src/routes/aiAssistant.js': [/^You are SteelWise AI/],
  'src/backend/src/routes/qcRoutes.js': ['Coil ID/OD within spec'],
  'src/backend/src/services/ai/assistantAgent.js': [/^Company overview: \/api\/dashboard/],
  'src/backend/src/routes/inventoryV1.js': [/\(GET \/api\/coils/],
  'src/backend/src/seeds/inventory/products.js': ['Carbon Sheet & Coil', 'Coil', /Stainless Coil 2B/],
  'src/backend/src/seeds/inventory/supplies.js': [/^Steel Strapping .*1 coil$/],
  'src/backend/src/seeds/supabaseSeed.js': [/^inventory items \(coils, sheets, plates, bars, tubes, beams\)/, /^items across COIL\/SHEET/],
};
// Code values that read "Coil" but are record types in the history, never shown as words.
const COIL_RESOURCE = /^Coil$/;
const coilReviewed = (file, value) => (COIL_REVIEWED[file] || []).some((a) => (typeof a === 'string' ? a === value.trim() : a.test(value.trim())));

const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory()
  ? (['node_modules', 'mocks', '__mocks__'].includes(e.name) ? [] : walk(path.join(dir, e.name)))
  : /\.(jsx?|mjs|cjs)$/.test(e.name) ? [path.join(dir, e.name)] : []));

const found = [];
const coilFound = [];
for (const file of DIRS.flatMap((d) => walk(path.join(root, d)))) {
  const text = fs.readFileSync(file, 'utf8');
  if (!WORD.test(text) && !COIL.test(text)) continue;
  const rel = path.relative(root, file);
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
    if (value && COIL.test(value) && !COIL_CODE.test(value.trim()) && !coilReviewed(rel, value)) {
      const resourceType = COIL_RESOURCE.test(value.trim()) && parent && parent.type === 'Property' && ['resourceType'].includes(parent.key?.name);
      const words = node.type === 'JSXText' || /\s/.test(value.trim()) || /^Coils?[.:!?#]?$/.test(value.trim());
      const attr = parent && parent.type === 'JSXAttribute' && ['id', 'name', 'labelId', 'data-testid', 'htmlFor', 'key', 'className', 'value'].includes(parent.name?.name);
      if (words && !attr && !resourceType && !(node.type === 'TemplateElement' && SQL.test(value))) coilFound.push({ file: rel, line: node.loc.start.line, text: value.trim().slice(0, 140) });
    }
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

if (process.argv.includes('--json')) console.log(JSON.stringify({ branchWording: found.length, found, coilWording: coilFound.length, coilFound }, null, 1));
else {
  for (const f of found) console.log(`${f.file}:${f.line}  ${JSON.stringify(f.text)}`);
  console.log(`texts that say "branch" where a person reads them: ${found.length} (must be 0)`);
  for (const f of coilFound) console.log(`${f.file}:${f.line}  ${JSON.stringify(f.text)}`);
  console.log(`texts that say "coil" where a person reads them and are not on the reviewed list: ${coilFound.length} (must be 0)`);
}
process.exit(found.length || coilFound.length ? 1 : 0);
