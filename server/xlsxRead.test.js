// The server's workbook reader (server/xlsxRead.js) and the template layout's reading (statements/upload-layout.js), on
// workbooks built by hand in this test (a minimal zip writer below), so every cell form and every limit is exercised:
// shared strings (rich runs, phonetic runs left out), inline strings, cached formula values, numbers stored as text
// (thousand separators, parentheses, minus signs, a dollar sign, percentages, a printed dash), blanks, booleans, errors,
// the 1900 and 1904 date systems, rows and cells without addresses; and the refusals: not a zip, too large, too many
// entries, a zip bomb, a DTD or an entity, an encrypted entry, ZIP64, an external sheet target. Synthetic data only.
// Run: node server/xlsxRead.test.js
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { readWorkbook, workbookParts, XLSX_LIMITS, XlsxError, decode } from './xlsxRead.js';
import { numberOf, dateOf, templateFromWorkbook, NOT_THE_TEMPLATE, MOVED, VERSION_CELL, LINE_ROWS, SHEETS } from '../statements/upload-layout.js';
import { workbookBuffer } from '../scripts/lib/upload-template-xlsx.mjs';
import { STATUS } from '../statements/upload-template.js';

const out = process.stdout.write.bind(process.stdout);
let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); passed++; out(`  ✓ ${name}\n`); }
  catch (e) { failed++; out(`  ✗ ${name}\n      ${String(e.message).split('\n').slice(0, 8).join('\n      ')}\n`); }
}
// a minimal zip writer: [{ name, data, method = 8, flags = 0 }]
function zip(files, { eocd = {} } = {}) {
  const locals = [], centrals = [];
  let offset = 0;
  for (const f of files) {
    const raw = Buffer.from(f.data), method = f.method ?? 8;
    const data = method === 8 ? zlib.deflateRawSync(raw) : raw;
    const name = Buffer.from(f.name), crc = zlib.crc32(raw);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(f.flags ?? 0, 6); lh.writeUInt16LE(method, 8);
    lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(data.length, 18); lh.writeUInt32LE(raw.length, 22); lh.writeUInt16LE(name.length, 26);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(f.flags ?? 0, 8); ch.writeUInt16LE(method, 10);
    ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(data.length, 20); ch.writeUInt32LE(raw.length, 24); ch.writeUInt16LE(name.length, 28); ch.writeUInt32LE(offset, 42);
    locals.push(lh, name, data); centrals.push(ch, name);
    offset += 30 + name.length + data.length;
  }
  const cd = Buffer.concat(centrals), e = Buffer.alloc(22);
  e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(eocd.count ?? files.length, 8); e.writeUInt16LE(eocd.count ?? files.length, 10);
  e.writeUInt32LE(cd.length, 12); e.writeUInt32LE(eocd.offset ?? offset, 16);
  return Buffer.concat([...locals, cd, e]);
}
const WB = (sheets, pr = '') => `<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">${pr}<sheets>${sheets.map((s, k) => `<sheet name="${s}" sheetId="${k + 1}" r:id="rId${k + 1}"/>`).join('')}</sheets></workbook>`;
const RELS = (targets) => `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${targets.map((t, k) => `<Relationship Id="rId${k + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="${t}"/>`).join('')}</Relationships>`;
const SHEET = (rows) => `<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rows}</sheetData></worksheet>`;
const book = ({ sheet, shared = '<sst/>', pr = '', extra = [] }) => zip([
  { name: 'xl/workbook.xml', data: WB(['S'], pr) }, { name: 'xl/_rels/workbook.xml.rels', data: RELS(['worksheets/sheet1.xml']) },
  { name: 'xl/sharedStrings.xml', data: shared }, { name: 'xl/worksheets/sheet1.xml', data: SHEET(sheet) }, ...extra
]);
const refusedWith = (fn, code) => assert.throws(fn, (e) => e instanceof XlsxError && e.code === code, `expected ${code}`);

out('workbook reader: cells, numbers as text, dates, limits, refusals\n');

await test('cells: shared strings (rich runs; phonetic runs left out), inline strings, cached formula values, numbers, booleans, errors, blanks', () => {
  const shared = '<sst><si><t>plain</t></si><si/><si><r><t>ri</t></r><r><rPr><b/></rPr><t xml:space="preserve">ch &amp; more</t></r><rPh><t>PHON</t></rPh></si></sst>';
  const sheet = '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c></row>'
    + '<row r="2"><c r="A2" t="inlineStr"><is><t>inline_x000D_</t></is></c><c r="B2"><f>1+1</f><v>2</v></c><c r="C2" t="str"><f>A1</f><v>plain</v></c><c r="D2" t="b"><v>1</v></c><c r="E2" t="e"><v>#REF!</v></c><c r="F2"/><c r="G2"><v>-1234.5</v></c></row>';
  const s = readWorkbook(book({ sheet, shared })).sheets.S;
  assert.deepEqual(s.A1, { t: 's', v: 'plain' });
  assert.deepEqual(s.B1, { t: 's', v: '' }, 'an empty shared string does not swallow the next');
  assert.deepEqual(s.C1, { t: 's', v: 'rich & more' });
  assert.deepEqual(s.A2, { t: 's', v: 'inline\r' });
  assert.deepEqual(s.B2, { t: 'n', v: 2 }, 'a formula: its saved value');
  assert.deepEqual(s.C2, { t: 's', v: 'plain' });
  assert.deepEqual(s.D2, { t: 'b', v: true });
  assert.deepEqual(s.E2, { t: 'e', v: '#REF!' });
  assert.equal(s.F2, undefined, 'a blank cell');
  assert.deepEqual(s.G2, { t: 'n', v: -1234.5 });
});
await test('rows and cells without addresses take the next row and column; prefixed elements are read', () => {
  const sheet = '<row><c t="inlineStr"><is><t>a</t></is></c><c><v>5</v></c></row><row><c/><c><v>7</v></c></row>';
  const s = readWorkbook(book({ sheet })).sheets.S;
  assert.deepEqual([s.A1?.v, s.B1?.v, s.B2?.v], ['a', 5, 7]);
  const pre = zip([{ name: 'xl/workbook.xml', data: '<x:workbook xmlns:x="m" xmlns:r="r"><x:sheets><x:sheet name="S" sheetId="1" r:id="rId1"/></x:sheets></x:workbook>' },
    { name: 'xl/_rels/workbook.xml.rels', data: RELS(['/xl/worksheets/sheet1.xml']) }, { name: 'xl/worksheets/sheet1.xml', data: '<x:worksheet xmlns:x="m"><x:sheetData><x:row r="3"><x:c r="C3"><x:v>9</x:v></x:c></x:row></x:sheetData></x:worksheet>', method: 0 }]);
  assert.deepEqual(readWorkbook(pre).sheets.S.C3, { t: 'n', v: 9 });
});
await test('numbers stored as text: separators, parentheses, minus signs, a dollar sign, percentages, a printed dash; anything else is refused', () => {
  const n = (v, t = 's') => numberOf({ t, v });
  assert.deepEqual(n('1,234,567'), { value: 1234567 });
  assert.deepEqual(n('(1,234)'), { value: -1234 });
  assert.deepEqual(n('-1,234.50'), { value: -1234.5 });
  assert.deepEqual(n('−1,234'), { value: -1234 }, 'the minus sign');
  assert.deepEqual(n('$1,234'), { value: 1234 });
  assert.deepEqual(n('-$1,234'), { value: -1234 });
  assert.deepEqual(n('($1,234)'), { value: -1234 });
  assert.deepEqual(n('$-1,234'), { value: -1234 });
  assert.deepEqual(n(' 12.5% '), { value: 0.125 });
  assert.deepEqual(n('—'), { value: 0 }, 'a dash alone: nil as printed');
  assert.deepEqual(n('1 234 567'), { value: 1234567 }, 'spaces as thousand separators');
  assert.deepEqual(n(''), { value: null });
  assert.deepEqual(n(42, 'n'), { value: 42 });
  for (const bad of ['1,23', '12a', '1.2.3', 'n/a', '--5', '(-5)', '-$-5', '$']) assert.ok(n(bad).error, bad);
  assert.equal(numberOf({ t: 'e', v: '#DIV/0!' }).error, 'the cell shows an error (#DIV/0!)');
});
await test('dates: the 1900 and 1904 systems, ISO and month/day/year text; an impossible date is refused', () => {
  assert.deepEqual(dateOf({ t: 'n', v: 45657 }), { value: '2024-12-31' });
  assert.deepEqual(dateOf({ t: 'n', v: 44195 }, { date1904: true }), { value: '2024-12-31' });
  assert.deepEqual(dateOf({ t: 's', v: '2025-12-31' }), { value: '2025-12-31' });
  assert.deepEqual(dateOf({ t: 's', v: '12/31/2025' }), { value: '2025-12-31' });
  assert.ok(dateOf({ t: 's', v: '2025-02-30' }).error);
  assert.ok(dateOf({ t: 's', v: '31.12.2025' }).error);
  const wb = readWorkbook(book({ sheet: '', pr: '<workbookPr date1904="1"/>' }));
  assert.equal(wb.date1904, true);
});
await test('entities: the five predefined and numeric references only', () => {
  assert.equal(decode('&lt;a&gt; &amp; &quot;&apos; &#65;&#x42;'), '<a> & "\' AB');
  assert.equal(decode('&nbsp;'), '&nbsp;', 'no other entity is expanded');
});
await test('refused: a DTD or an entity declaration, anywhere in a part read', () => {
  const dtd = '<?xml version="1.0"?><!DOCTYPE x [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;">]><sst><si><t>&b;</t></si></sst>';
  refusedWith(() => readWorkbook(book({ sheet: '', shared: dtd })), 'dtd');
  refusedWith(() => readWorkbook(book({ sheet: '<!ENTITY x SYSTEM "file:///etc/passwd">' })), 'dtd');
});
await test('refused: not a zip, a file over the size limit, too many entries, ZIP64, an encrypted entry, an unknown method', () => {
  refusedWith(() => readWorkbook(Buffer.from('not a workbook at all, just text')), 'not-zip');
  refusedWith(() => readWorkbook(Buffer.alloc(XLSX_LIMITS.fileBytes + 1)), 'file-size');
  refusedWith(() => readWorkbook(zip(Array.from({ length: XLSX_LIMITS.entries + 1 }, (_, k) => ({ name: `f${k}`, data: 'x', method: 0 })))), 'entries');
  refusedWith(() => readWorkbook(zip([{ name: 'xl/workbook.xml', data: WB([]) }], { eocd: { count: 0xffff } })), 'zip64');
  refusedWith(() => readWorkbook(zip([{ name: 'xl/workbook.xml', data: WB([]), flags: 1 }])), 'encrypted');
  const b = zip([{ name: 'xl/workbook.xml', data: WB([]), method: 0 }]);
  const i = b.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02])); b.writeUInt16LE(12, i + 10);   // bzip2 in the central directory
  refusedWith(() => readWorkbook(b), 'method');
  refusedWith(() => readWorkbook(zip([{ name: 'other.xml', data: '<x/>' }])), 'not-xlsx');
});
await test('a zip bomb stops at the limit: an entry inflating past it is refused without inflating further', () => {
  const bomb = Buffer.alloc(XLSX_LIMITS.entryBytes + 1024 * 1024, 0x20);   // spaces: compresses about 1000:1
  const z = book({ sheet: '', extra: [] });
  const withBomb = zip([{ name: 'xl/workbook.xml', data: WB(['S']) }, { name: 'xl/_rels/workbook.xml.rels', data: RELS(['worksheets/sheet1.xml']) }, { name: 'xl/worksheets/sheet1.xml', data: bomb }]);
  assert.ok(withBomb.length < XLSX_LIMITS.fileBytes, `the bomb is ${withBomb.length} bytes compressed`);
  refusedWith(() => readWorkbook(withBomb), 'too-large');
  assert.ok(z.length > 0);
});
await test('the total decompressed size is bounded across entries', () => {
  const big = Buffer.alloc(XLSX_LIMITS.entryBytes - 1024, 0x20);
  const sheets = Array.from({ length: Math.ceil(XLSX_LIMITS.totalBytes / big.length) + 1 }, (_, k) => `S${k}`);
  const z = zip([{ name: 'xl/workbook.xml', data: WB(sheets) }, { name: 'xl/_rels/workbook.xml.rels', data: RELS(sheets.map((_, k) => `worksheets/s${k}.xml`)) },
    ...sheets.map((_, k) => ({ name: `xl/worksheets/s${k}.xml`, data: big }))]);
  refusedWith(() => readWorkbook(z), 'too-large');
});
await test('an external sheet target is never followed', () => {
  const z = zip([{ name: 'xl/workbook.xml', data: WB(['S']) }, { name: 'xl/_rels/workbook.xml.rels', data: RELS(['https://example.invalid/sheet.xml']) }]);
  assert.deepEqual(readWorkbook(z).sheets, {});
});
await test('the template: a workbook without the version marker is refused; a moved row is refused', async () => {
  const blank = readWorkbook(await workbookBuffer());
  assert.deepEqual(templateFromWorkbook(blank).errors, [], 'the blank template reads with no error');
  const noMarker = structuredClone(blank); delete noMarker.sheets[VERSION_CELL.sheet][VERSION_CELL.cell];
  assert.deepEqual(templateFromWorkbook(noMarker), { template: null, errors: [NOT_THE_TEMPLATE] });
  const old = structuredClone(blank); old.sheets[VERSION_CELL.sheet][VERSION_CELL.cell] = { t: 's', v: 'KEEN-UPLOAD-0' };
  assert.deepEqual(templateFromWorkbook(old).errors, [NOT_THE_TEMPLATE]);
  const moved = structuredClone(blank); const r = LINE_ROWS[3]; moved.sheets[r.sheet][`A${r.row}`] = { t: 's', v: 'balance.somethingElse' };
  assert.deepEqual(templateFromWorkbook(moved), { template: null, errors: [MOVED] });
  assert.deepEqual(templateFromWorkbook(readWorkbook(book({ sheet: '' }))).errors, [NOT_THE_TEMPLATE], 'any other workbook');
});
await test('the template: unreadable cells are named; a figure without a status is as printed; a blank keeps its status', async () => {
  const wb = readWorkbook(await workbookBuffer());
  const rev = LINE_ROWS.find((r) => r.key === 'income.revenue'), inv = LINE_ROWS.find((r) => r.key === 'balance.inventory');
  wb.sheets[rev.sheet][`C${rev.row}`] = { t: 's', v: '48,000' };
  wb.sheets[inv.sheet][`D${inv.row}`] = { t: 's', v: 'None' };
  wb.sheets[SHEETS.company].C10 = { t: 's', v: 'Billions' };
  const r = templateFromWorkbook(wb);
  assert.deepEqual(r.template.current['income.revenue'], { value: 48000, status: STATUS.value });
  assert.deepEqual(r.template.current['balance.inventory'], { value: null, status: STATUS.none });
  assert.deepEqual(r.errors, ['Units of every figure in this workbook: "Billions" is not one of: Dollars, Thousands, Millions.']);
});
await test('workbookParts lists every part as text, under the same limits', async () => {
  const parts = workbookParts(await workbookBuffer());
  assert.ok(parts['xl/workbook.xml'] && parts['[Content_Types].xml']);
  refusedWith(() => workbookParts(Buffer.alloc(XLSX_LIMITS.fileBytes + 1)), 'file-size');
});
out(`\n${passed} passed, ${failed} failed\n`);
if (failed) process.exit(1);
