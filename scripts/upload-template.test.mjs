// The Excel upload template's drift test (Workstream 3 release 1, PR 2): the committed template and filled fixture are
// what scripts/upload-template-build.mjs builds today from statements/upload-layout.js and statements/upload-template.js
// (and so from canonical.js), part by part (the zip's own timestamps differ between builds); the layout puts every template
// line and question in one cell; and the filled fixture re-saved by Excel, Google Sheets and Numbers reads back
// to exactly the template values it was filled with (statements/fixtures/upload-xlsx/; a re-save not yet made is listed as
// pending, never failed; LibreOffice is not tested, owner 2026-10-21). Run: node scripts/upload-template.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { workbookBuffer } from './lib/upload-template-xlsx.mjs';
import { FIXTURE_TEMPLATE } from './lib/upload-fixture.mjs';
import { readWorkbook, workbookParts } from '../server/xlsxRead.js';
import { templateFromWorkbook, TEMPLATE_FILE, LINE_ROWS, QUESTIONS, SHEETS, INDUSTRY_LABELS, VERSION_CELL, NOT_THE_TEMPLATE } from '../statements/upload-layout.js';
import { TEMPLATE_LINES, TEMPLATE_VERSION } from '../statements/upload-template.js';
import { CANONICAL_FIELDS } from '../statements/canonical.js';
import { fromTemplate } from '../statements/upload-adapter.js';

const out = process.stdout.write.bind(process.stdout);
let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); passed++; out(`  ✓ ${name}\n`); }
  catch (e) { failed++; out(`  ✗ ${name}\n      ${String(e.message).split('\n').slice(0, 8).join('\n      ')}\n`); }
}
const ROOT = new URL('../', import.meta.url);
const read = (p) => fs.readFileSync(new URL(p, ROOT));
const FIXTURE_DIR = 'statements/fixtures/upload-xlsx/';
// the re-saves of filled-keen.xlsx (owner, 2026-10-21): each opened in the application and saved as .xlsx. Version 2:
// Numbers only (15.1); the Excel and Google Sheets re-saves were not repeated (owner, 2026-10-21): the reader is
// unchanged and the version-1 re-saves (statements/fixtures/upload-xlsx/v1/) showed both apps change only the Checks
// sheet's formula results. A file of theirs added later is tested like the others.
const RESAVES = { numbers: 'Apple Numbers' };
const NOT_REPEATED = { excel: 'Microsoft Excel', 'google-sheets': 'Google Sheets' };
// re-saves the owner chose not to make (2026-10-21): listed as not tested, never failed or pending
const NOT_TESTED = ['LibreOffice Calc'];
const stale = 'run node scripts/upload-template-build.mjs';

out('upload template: the committed file, the layout, the re-saved fixtures\n');
await test(`the committed template (${TEMPLATE_FILE}) is the build of today's layout, part by part`, async () => {
  assert.deepEqual(workbookParts(read(TEMPLATE_FILE)), workbookParts(await workbookBuffer()), stale);
});
await test('the committed filled fixture is the build of scripts/lib/upload-fixture.mjs, part by part', async () => {
  assert.deepEqual(workbookParts(read(`${FIXTURE_DIR}filled-keen.xlsx`)), workbookParts(await workbookBuffer({ fill: FIXTURE_TEMPLATE })), stale);
});
await test('the template carries every canonical line (from canonical.js) and every non-scoring line, each in one row', () => {
  assert.deepEqual(LINE_ROWS.map((r) => r.key), TEMPLATE_LINES.map((l) => l.key));
  // every standard line is a scored template line (the operating lease lines keep their own rows, wherever canonical.js lists them)
  assert.deepEqual(TEMPLATE_LINES.filter((l) => l.scored).map((l) => l.key).sort(), Object.entries(CANONICAL_FIELDS).flatMap(([s, ks]) => ks.map((k) => `${s}.${k}`)).sort());
  const cells = LINE_ROWS.map((r) => `${r.sheet}!${r.row}`);
  assert.equal(new Set(cells).size, cells.length, 'two lines share a row');
  assert.equal(new Set(QUESTIONS.map((q) => q.cell)).size, QUESTIONS.length);
});
await test('the committed template: the version marker, the key column, the industry list; it reads as a blank template', () => {
  const wb = readWorkbook(read(TEMPLATE_FILE));
  assert.equal(wb.sheets[VERSION_CELL.sheet][VERSION_CELL.cell].v, TEMPLATE_VERSION);
  for (const r of LINE_ROWS) assert.equal(wb.sheets[r.sheet][`A${r.row}`]?.v, r.key, `${r.sheet} row ${r.row}`);
  assert.deepEqual(Object.keys(wb.sheets[SHEETS.lists]).sort((a, b) => Number(a.slice(1)) - Number(b.slice(1))).map((k) => wb.sheets[SHEETS.lists][k].v), INDUSTRY_LABELS);
  const r = templateFromWorkbook(wb);
  assert.deepEqual(r.errors, []);
  assert.ok(Object.values(r.template.current).every((c) => c.value === null && c.status === null), 'a blank template has no figure and no status');
  assert.deepEqual(r.template.prior, {});
});
await test('the filled fixture reads back to its template values, and the adapter accepts it', () => {
  const r = templateFromWorkbook(readWorkbook(read(`${FIXTURE_DIR}filled-keen.xlsx`)));
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.template, JSON.parse(JSON.stringify(FIXTURE_TEMPLATE)));
  const u = fromTemplate(r.template, { uploadedAt: '2026-03-31T00:00:00.000Z' });
  assert.equal(u.outcome, 'statements', u.message);
  assert.deepEqual(u.flagged, []);
});
// version 1 (until 2026-10-21): its template and the owner's re-saves are kept (statements/fixtures/upload-xlsx/v1/) to
// show a version-1 workbook is refused with "download the current template" (owner, 2026-10-21, on #177: version 2 now,
// before any outside user had a version-1 file)
await test('a version-1 workbook (the template and the Excel, Google Sheets and Numbers re-saves) is refused: download the current template', () => {
  for (const f of ['keen-upload-template-1', 'excel', 'google-sheets', 'numbers']) {
    const r = templateFromWorkbook(readWorkbook(read(`${FIXTURE_DIR}v1/${f}.xlsx`)));
    assert.equal(r.template, null, f);
    assert.deepEqual(r.errors, [NOT_THE_TEMPLATE], f);
  }
});
await test('the operating lease lines (version 2): carried in statements.balance; None a true zero; not provided left out', () => {
  const r = templateFromWorkbook(readWorkbook(read(`${FIXTURE_DIR}filled-keen.xlsx`)));
  const u = fromTemplate(r.template, { uploadedAt: '2026-03-31T00:00:00.000Z' });
  assert.equal(u.statements.balance.operatingLeaseLiabilities, 3100e3);
  assert.equal(u.statements.balance.operatingLeaseLiabilitiesCurrent, 700e3);
  const t = JSON.parse(JSON.stringify(r.template));
  t.current['balance.operatingLeaseLiabilities'] = { value: null, status: 'none' };
  t.current['balance.operatingLeaseLiabilitiesCurrent'] = { value: null, status: 'notProvided' };
  const n = fromTemplate(t, { uploadedAt: '2026-03-31T00:00:00.000Z' });
  assert.equal(n.statements.balance.operatingLeaseLiabilities, 0);
  assert.ok(!Number.isFinite(n.statements.balance.operatingLeaseLiabilitiesCurrent), 'not provided: no figure');
});
const notRepeated = [];
for (const [file, app] of Object.entries({ ...RESAVES, ...NOT_REPEATED })) {
  const p = `${FIXTURE_DIR}${file}.xlsx`;
  if (!fs.existsSync(new URL(p, ROOT))) {
    if (NOT_REPEATED[file]) { notRepeated.push(app); continue; }
    await test(`re-saved by ${app} (${p}): the file is there`, () => assert.fail(`missing: ${p}`));
    continue;
  }
  await test(`re-saved by ${app} (${p}): the same template values`, () => {
    const r = templateFromWorkbook(readWorkbook(read(p)));
    assert.deepEqual(r.errors, []);
    assert.deepEqual(r.template, JSON.parse(JSON.stringify(FIXTURE_TEMPLATE)));
  });
}
if (notRepeated.length) out(`  - version 2 not re-saved (owner, 2026-10-21: the reader is unchanged; version 1 changed only the Checks sheet's formula results): ${notRepeated.join(', ')}\n`);
out(`  - not tested (owner, 2026-10-21): ${NOT_TESTED.join(', ')}\n`);
out(`\n${passed} passed, ${failed} failed\n`);
if (failed) process.exit(1);
