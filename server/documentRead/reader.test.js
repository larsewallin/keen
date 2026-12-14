// The any-format reader (build PR 3; server/documentRead/): the PDF layer, page selection, verification, the reading
// guide's checks, the notes pass, the second reading and the proposal, on Apple's FY2025 10-K printed to PDF
// (statements/fixtures/documents/aapl-20250927.pdf) with the answer the model gave in the step 0's run 2 (recorded, a
// fake client: no live call in npm test).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { pdfPages, pdfSubset, PDF_LIMITS, PDF_OPEN_OPTIONS, isScanned, imageToPdf } from './pdf.js';
import { PDFDocument, PDFName, PDFString, StandardFonts } from 'pdf-lib';
import { selectPages, notePagesFor } from './select.js';
import { readPdf, readGrid, totalChecks, ReaderError } from './reader.js';
import { workbookPages, csvPages, docxPages, gridKind, csvRows } from './grid.js';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { SYSTEM_PROMPT, OUTPUT_SCHEMA } from './prompt.js';
import { printedNumber, lineDollars } from './amounts.js';
import { LINES } from '../../statements/reading-guide.js';
import { createAi } from '../ai.js';
import { createMemoryDb } from '../memoryDb.js';
import { fromCompanyFacts } from '../../statements/sec-adapter.js';
import { templateFromStatements } from '../../statements/upload-template.js';
import { fromTemplate } from '../../statements/upload-adapter.js';
import { calculateFullScore, detectIndustry } from '../../scoring-engine/index.js';
import { INDUSTRY_CHOICES } from '../../statements/sic.js';

globalThis.fetch = () => { throw new Error('live network call in a test'); };
const out = process.stdout.write.bind(process.stdout);
let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); passed++; out(`  ✓ ${name}\n`); }
  catch (e) { failed++; out(`  ✗ ${name}\n      ${String(e.stack || e.message).split('\n').slice(0, 8).join('\n      ')}\n`); }
}
const quiet = (fn) => { const { log, warn, info } = console; console.log = console.warn = console.info = () => {}; try { return fn(); } finally { Object.assign(console, { log, warn, info }); } };
const PDF = fs.readFileSync(new URL('../../statements/fixtures/documents/aapl-20250927.pdf', import.meta.url));
const REC = JSON.parse(fs.readFileSync(new URL('./fixtures/aapl-reading-step0-r2.json', import.meta.url), 'utf8'));
const GOLD = JSON.parse(fs.readFileSync(new URL('../../statements/fixtures/gold/AAPL.json', import.meta.url), 'utf8'));
const ORG = '11111111-1111-4111-8111-111111111111', DOC = '22222222-2222-4222-8222-222222222222';
const ctx = { org: { org_id: ORG }, user: { id: 'u-1' } };

// a fake client answering from scripted outputs: the first reading, the notes pass, the second reading
function fakeClient(script) {
  const sent = [];
  const answer = (params) => {
    sent.push(params);
    const ask = params.messages[0].content.at(-1).text;
    const kind = /notes the first reading asked for/.test(ask) ? 'notes' : /A check failed/.test(ask) ? 'again' : 'first';
    const output = script[kind]?.(params);
    if (!output) throw new Error(`no scripted answer for ${kind}`);
    return { model: 'claude-opus-5-5', stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(output) }], usage: kind === 'first' ? REC.usage : { input_tokens: 5000, output_tokens: 500 } };
  };
  return { sent, messages: { create: async (p) => answer(p), stream: (p) => ({ finalMessage: async () => answer(p) }) } };
}
const recorded = (extra = {}) => ({ ...structuredClone(REC.output), notesWanted: [], ...extra });
const meta = { companyName: 'Apple Inc.', fiscalYearEnd: '2025-09-27', priorYearEnd: '2024-09-28', framework: 'US GAAP', currency: 'USD', goingConcernDoubt: 'no', notesWanted: [] };
const run = async (script, { env = { FILE_AI: 'on' } } = {}) => {
  const db = createMemoryDb(), client = fakeClient(script);
  const ai = createAi(env, { db, client });
  const r = await readPdf({ bytes: PDF, ai, ctx, documentId: DOC });
  return { r, db, client };
};
// the SEC read's answers (industry choice, history, bankruptcy) with the reader's template, as the flow will combine them
const sec = quiet(() => fromCompanyFacts(GOLD.companyfacts, { submissions: GOLD.submissions, ticker: 'AAPL', fetchedAt: '2026-10-14T00:00:00.000Z', faceTags: GOLD.faceTags || null }));
const choice = INDUSTRY_CHOICES.find((c) => c.sector === sec.profile.sector && c.industry === sec.profile.industry) ?? INDUSTRY_CHOICES.find((c) => !c.refused && detectIndustry(c.sector, c.industry) === detectIndustry(sec.profile.sector, sec.profile.industry));
const withAnswers = (t) => { const base = templateFromStatements(sec, { answers: { industry: { choice: choice.id } } }); return { ...t, answers: { ...base.answers, ...Object.fromEntries(Object.entries(t.answers).filter(([, v]) => v != null)), goingConcern: { stated: false }, yearsOfAccounts: 10 } }; };
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

out('the any-format reader: text PDFs\n');
const pdf = await pdfPages(PDF);
await test('the PDF layer: every page\'s text and words with positions; not a PDF, empty or too large refused', async () => {
  assert.equal(pdf.pages, 77);
  assert.ok(pdf.lines[42].some((l) => /CONSOLIDATED BALANCE SHEETS/i.test(l)), 'the balance sheet on page 42');
  assert.ok(pdf.words[42].some((w) => w[4] === '78,328' && w[0] > 0 && w[1] > 0 && w[2] > w[0] && w[3] > w[1]));
  await assert.rejects(pdfPages(Buffer.from('PK\x03\x04 not a pdf')), (e) => e.code === 'pdf-not-pdf');
  await assert.rejects(pdfPages(Buffer.alloc(0)), (e) => e.code === 'pdf-empty');
  await assert.rejects(pdfPages(Buffer.concat([Buffer.from('%PDF-'), Buffer.alloc(PDF_LIMITS.maxBytes)])), (e) => e.code === 'pdf-too-large');
  await assert.rejects(pdfPages(Buffer.from('%PDF-1.7\n garbage')), (e) => e.code === 'pdf-unreadable');
  const sub = await pdfSubset(PDF, [42, 56]);
  assert.equal((await pdfPages(sub)).pages, 2);
});
await test('locked down (owner, 2026-10-22): no eval, no XFA, no fonts; a PDF\'s JavaScript is never run; limits on the copy; versions pinned', async () => {
  assert.equal(PDF_OPEN_OPTIONS.isEvalSupported, false);
  assert.equal(PDF_OPEN_OPTIONS.enableXfa, false);
  assert.equal(PDF_OPEN_OPTIONS.disableFontFace, true);
  assert.ok(!('enableScripting' in PDF_OPEN_OPTIONS));
  const d = await PDFDocument.create();
  d.addPage([300, 200]).drawText('Total revenue 1,234', { x: 20, y: 100, size: 12, font: await d.embedFont(StandardFonts.Helvetica) });
  const js = d.context.obj({ Type: 'Action', S: 'JavaScript', JS: PDFString.of('globalThis.__keenPdfRan = 1;') });
  d.catalog.set(PDFName.of('OpenAction'), d.context.register(js));
  const withJs = Buffer.from(await d.save());
  const read = await pdfPages(withJs);
  assert.deepEqual(read.lines[1], ['Total revenue 1,234']);
  assert.equal((await pdfPages(await pdfSubset(withJs, [1]))).pages, 1);
  assert.equal(globalThis.__keenPdfRan, undefined, 'the document\'s script was not run');
  await assert.rejects(pdfSubset(Buffer.alloc(0), [1]), (e) => e.code === 'pdf-empty');
  await assert.rejects(pdfSubset(Buffer.alloc(PDF_LIMITS.maxBytes + 1), [1]), (e) => e.code === 'pdf-too-large');
  await assert.rejects(pdfSubset(PDF, []), (e) => e.code === 'pdf-too-many-pages');
  const pkg = JSON.parse(fs.readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
  for (const name of ['pdfjs-dist', 'pdf-lib']) assert.match(pkg.dependencies[name], /^\d+\.\d+\.\d+$/, `${name} pinned to an exact version`);
});
const selection = selectPages(pdf);
await test('page selection: the statements, the auditor\'s report and the note pages; every page the recorded reading cites is selected', async () => {
  assert.ok([40, 42, 43, 45].every((p) => selection.statements.includes(p)), JSON.stringify(selection));
  assert.deepEqual(selection.auditor, [65]);
  const cited = [...new Set(REC.output.lines.flatMap((l) => l.parts.map((p) => p.page)))];
  assert.deepEqual(cited.filter((p) => !selection.selected.includes(p)), []);
});
await test('a note the reading names is found by its heading after the statements (Apple\'s leases note, page 56)', async () => {
  assert.ok(notePagesFor(pdf, ['Note 8 – Leases'], selection.selected, { after: selection.statements[0] }).includes(56));
});
await test('the instructions are built from the reading guide: every definition, and the answer shape asks for the notes wanted', async () => {
  for (const d of LINES) assert.ok(SYSTEM_PROMPT.includes(`${d.line}: ${d.definition}`), d.line);
  assert.ok(OUTPUT_SCHEMA.required.includes('notesWanted'));
});
await test('amounts are rebuilt from the printed strings, never the model\'s arithmetic', async () => {
  assert.equal(printedNumber('(1,234.5)'), -1234.5); assert.equal(printedNumber('—'), 0); assert.ok(Number.isNaN(printedNumber('12 million')));
  assert.equal(lineDollars([{ printed: '(2,821)', units: 'millions', sign: 1 }, { printed: '(1,465)', units: 'millions', sign: 1 }], 'outflow'), 4286e6);
  assert.equal(lineDollars([{ printed: '100,090', units: 'millions', sign: 1 }, { printed: '5,980', units: 'millions', sign: -1 }], 'any'), 94110e6);
});

await test('switched off: no reading and no call without FILE_AI=on', async () => {
  const client = fakeClient({ first: () => recorded() });
  await assert.rejects(readPdf({ bytes: PDF, ai: createAi({}, { db: createMemoryDb(), client }), ctx, documentId: DOC }), (e) => e instanceof ReaderError && e.code === 'ai-off');
  assert.equal(client.sent.length, 0);
});

const base = await run({ first: () => recorded() });
await test('the recorded reading: one call, logged and counted as one document; the selected pages sent as one PDF', async () => {
  assert.equal(base.r.calls, 1);
  assert.deepEqual(base.db._aiCalls.map((c) => [c.purpose, c.counts_document, c.document_id, c.input_tokens]), [['document-read', true, DOC, REC.usage.input_tokens]]);
  const doc = base.client.sent[0].messages[0].content.find((c) => c.type === 'document');
  assert.equal(doc.source.media_type, 'application/pdf');
  assert.equal(base.client.sent[0].model, 'claude-opus-5-5');
});
await test('every cited part verified on its page (as measured in step 0); a verified, unflagged line can be confirmed in bulk', async () => {
  const parts = Object.values(base.r.proposal.lines).flatMap((l) => (l.status === 'value' ? l.parts : []));
  const ok = parts.filter((p) => p.ok).length;
  assert.ok(ok / parts.length >= 0.99, `${ok} of ${parts.length} verified`);
  const rev = base.r.proposal.lines['current.income.revenue'];
  assert.equal(rev.value, 416161e6); assert.equal(rev.confirm, 'bulk');
});
await test('question 2: the finance-lease part the pages do not show is None with a flag, and needs its own confirmation', async () => {
  const fl = base.r.proposal.lines['current.balance.currentFinanceLeaseLiabilities'];
  assert.equal(fl.status, 'none'); assert.ok(fl.flags.includes('not-shown')); assert.equal(fl.confirm, 'line');
});
await test('the proposal goes through the upload adapter: statements, the gold lines within half a printed unit, and a score', async () => {
  const r = fromTemplate(withAnswers(base.r.template), { uploadedAt: '2026-10-22T00:00:00.000Z' });
  assert.equal(r.outcome, 'statements', `${r.outcome}: ${r.message}`);
  const st = r.statements, wrong = [];
  for (const [p, g] of Object.entries(GOLD.lines)) {
    if (!isNum(g.gold) || !['line', 'sum'].includes(g.how)) continue;
    const [s, k] = p.split('.'); const v = st[s]?.[k];
    if (!(isNum(v) && Math.abs(v - g.gold) <= 0.51e6 * (g.lines?.length || 1))) wrong.push(p);
  }
  // as in step 0's run 2: long-term debt without the leases note's 692 and short-term debt without its 538 (the note page was not sent)
  assert.deepEqual(wrong.sort(), ['balance.longTermDebt', 'balance.shortTermDebt']);
  assert.ok(isNum(quiet(() => calculateFullScore(structuredClone(st), detectIndustry(st.profile?.sector, st.profile?.industry))).total));
});
await test('the notes pass: a line the reading marks not provided, naming a note, is read from that note\'s pages (not counted as a new document)', async () => {
  const want = [{ key: 'balance.currentFinanceLeaseLiabilities', column: 'current', note: 'Note 8 – Leases' }];
  const { r, db, client } = await run({
    first: () => recorded({ notesWanted: want }),
    notes: () => ({ ...meta, lines: [{ key: 'balance.currentFinanceLeaseLiabilities', column: 'current', status: 'value', parts: [{ page: 56, label: 'Finance leases Other current liabilities', printed: '538', units: 'millions', periodEnd: '2025-09-27', sign: 1 }] }] })
  });
  assert.equal(r.calls, 2);
  assert.ok(r.proposal.notesPass.pages.includes(56));
  const fl = r.proposal.lines['current.balance.currentFinanceLeaseLiabilities'];
  assert.equal(fl.value, 538e6); assert.ok(fl.verified); assert.ok(fl.flags.includes('from-notes'));
  assert.deepEqual(db._aiCalls.map((c) => c.counts_document), [true, false]);
  assert.match(client.sent[1].messages[0].content.at(-1).text, /balance\.currentFinanceLeaseLiabilities \(current\)/);
  const st = fromTemplate(withAnswers(r.template), { uploadedAt: '2026-10-22T00:00:00.000Z' }).statements;
  assert.equal(st.balance.shortTermDebt, 20867e6, 'short-term debt now as printed: term debt 12,350 + commercial paper 7,979 + finance leases 538');
});
await test('question 3: a total that fails gets one second reading of its lines; where the readings disagree the line is flagged for confirmation', async () => {
  const bad = recorded();
  const ca = bad.lines.find((l) => l.key === 'balance.totalCurrentAssets' && l.column === 'current');
  const good = structuredClone(ca);
  ca.parts = [{ ...ca.parts[0], printed: '1,000' }];   // a misread total: the parts add up to more than it
  const { r, client } = await run({ first: () => bad, again: () => ({ ...meta, lines: [good] }) });
  assert.equal(r.calls, 2);
  assert.match(client.sent[1].messages[0].content.at(-1).text, /A check failed: Cash, short-term investments, receivables and inventory add up to more than total current assets/);
  const l = r.proposal.lines['current.balance.totalCurrentAssets'];
  assert.equal(l.value, lineDollars(good.parts)); assert.ok(l.flags.includes('readings-disagree')); assert.equal(l.confirm, 'line');
  assert.deepEqual(r.proposal.totals, [], 'the totals fit after the second reading');
});
await test('the reading guide\'s checks: a label without the line\'s words, another period or an unverified figure needs its own confirmation', async () => {
  const o = recorded();
  const rev = o.lines.find((l) => l.key === 'income.revenue' && l.column === 'current');
  rev.parts = [{ ...rev.parts[0], label: 'Total' }];
  const ni = o.lines.find((l) => l.key === 'income.netIncome' && l.column === 'current');
  ni.parts = [{ ...ni.parts[0], periodEnd: '2023-09-30' }];
  const cash = o.lines.find((l) => l.key === 'balance.cashAndCashEquivalents' && l.column === 'current');
  cash.parts = [{ ...cash.parts[0], printed: '99,999' }];
  const { r } = await run({ first: () => o });
  assert.ok(r.proposal.lines['current.income.revenue'].flags.includes('not-cited-by-name'));
  assert.ok(r.proposal.lines['current.income.netIncome'].flags.includes('other-period'));
  const c = r.proposal.lines['current.balance.cashAndCashEquivalents'];
  assert.ok(c.flags.includes('unverified') && !c.verified && c.confirm === 'line');
});
await test('totals: synthetic lines that fit pass; a current-liabilities total below its parts fails', async () => {
  const L = (value) => ({ status: 'value', value, parts: [{ printed: String(value / 1e6), units: 'millions', sign: 1 }] });
  assert.deepEqual(totalChecks({ 'current.balance.totalCurrentLiabilities': L(100e6), 'current.balance.accountPayables': L(60e6), 'current.balance.shortTermBorrowings': L(30e6) }), []);
  assert.deepEqual(totalChecks({ 'current.balance.totalCurrentLiabilities': L(80e6), 'current.balance.accountPayables': L(60e6), 'current.balance.shortTermBorrowings': L(30e6) }).map((f) => f.id), ['current.current-liabilities']);
});
// ---- scans (build PR 6): three pages of the same 10-K as page images, no text layer ----
const SCANPDF = fs.readFileSync(new URL('../../statements/fixtures/documents/aapl-scan-3p.pdf', import.meta.url));
const SCAN_PAGE = { 40: 1, 42: 2, 45: 3 };
const scanReading = () => { const o = recorded(); o.lines = o.lines.filter((l) => l.parts.every((p) => SCAN_PAGE[p.page])).map((l) => ({ ...l, parts: l.parts.map((p) => ({ ...p, page: SCAN_PAGE[p.page] })) })); return o; };
// a faithful transcription: the text PDF's own lines of those pages (what a correct reading of the images gives)
const transcription = { pages: Object.entries(SCAN_PAGE).map(([orig, n]) => ({ page: n, lines: pdf.lines[orig] })) };
const scanClient = (second = scanReading) => {
  const sent = [];
  const answer = (params) => {
    sent.push(params);
    const output = /transcribe/i.test(params.system) ? transcription : sent.filter((x) => !/transcribe/i.test(x.system)).length === 1 ? scanReading() : second();
    return { model: 'claude-opus-5-5', stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(output) }], usage: { input_tokens: 4000, output_tokens: 3000 } };
  };
  return { sent, messages: { create: async (p) => answer(p), stream: (p) => ({ finalMessage: async () => answer(p) }) } };
};
await test('a scan is recognised (no text layer) and sent whole', async () => {
  const sp = await pdfPages(SCANPDF);
  assert.equal(sp.pages, 3); assert.equal(isScanned(sp), true); assert.equal(isScanned(pdf), false);
});
await test('questions 3 and 6: a scan is read twice and its cited pages transcribed by a third, lighter call; parts verified on the transcription', async () => {
  const db = createMemoryDb(), client = scanClient();
  const r = await readPdf({ bytes: SCANPDF, ai: createAi({ FILE_AI: 'on' }, { db, client }), ctx, documentId: DOC });
  assert.equal(r.calls, 3);
  assert.deepEqual(db._aiCalls.map((c) => c.counts_document), [true, false, false], 'one document');
  assert.deepEqual(r.selection.selected, [1, 2, 3]); assert.equal(r.selection.scanned, true);
  const tr = client.sent.find((p) => /transcribe/i.test(p.system));
  assert.equal(tr.output_config.effort, 'low');
  const parts = Object.values(r.proposal.lines).flatMap((l) => (l.status === 'value' ? l.parts : []));
  assert.ok(parts.length > 30 && parts.filter((p) => p.ok).length / parts.length >= 0.99, `${parts.filter((p) => p.ok).length} of ${parts.length}`);
  assert.equal(r.proposal.lines['current.income.revenue'].confirm, 'bulk');
  assert.deepEqual(r.proposal.secondReading.disagree, []);
  assert.ok(r.pageText[2].some((l) => /Total assets/.test(l)), 'the transcription is kept (verification is reproducible)');
});
await test('a line the two readings of a scan read differently is flagged for its own confirmation', async () => {
  const other = () => { const o = scanReading(); const l = o.lines.find((x) => x.key === 'income.revenue' && x.column === 'current'); l.parts = [{ ...l.parts[0], printed: '416,116' }]; return o; };
  const r = await readPdf({ bytes: SCANPDF, ai: createAi({ FILE_AI: 'on' }, { db: createMemoryDb(), client: scanClient(other) }), ctx, documentId: DOC });
  const rev = r.proposal.lines['current.income.revenue'];
  assert.ok(rev.flags.includes('readings-disagree')); assert.equal(rev.confirm, 'line');
  assert.equal(rev.value, 416161e6, 'the reading verified on the transcription is kept');
});
await test('a scan of more than 40 pages is refused with what to upload instead; photos become a one-page PDF', async () => {
  const d = await PDFDocument.create(); for (let i = 0; i < 41; i++) d.addPage([612, 792]);
  const client = scanClient();
  await assert.rejects(readPdf({ bytes: Buffer.from(await d.save()), ai: createAi({ FILE_AI: 'on' }, { db: createMemoryDb(), client }), ctx, documentId: DOC }), (e) => e.code === 'scan-too-long');
  assert.equal(client.sent.length, 0);
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  const one = await pdfPages(await imageToPdf(png));
  assert.equal(one.pages, 1); assert.equal(isScanned(one), true);
  await assert.rejects(imageToPdf(Buffer.from('GIF89a')), (e) => e.code === 'image-type');
});
// ---- workbooks in any layout, CSV and Word (build PR 7): the same three statement pages as a company's own files ----
// each printed line as a row: the label, then its figures (as numbers, parentheses negative)
const rowsOf = (orig) => pdf.lines[orig].map((l) => {
  const nums = [...l.matchAll(/\(\s?[\d,]+(?:\.\d+)?\s?\)|-?\d{1,3}(?:,\d{3})+(?:\.\d+)?|\b\d+(?:\.\d+)?\b/g)];
  const label = (nums.length ? l.slice(0, nums[0].index) : l).replace(/\$/g, '').trim();
  return [label, ...nums.map((m) => { const t = m[0].replace(/[\s,]/g, ''); return /^\(/.test(t) ? -Number(t.replace(/[()]/g, '')) : Number(t); })];
});
const SHEETS = [['Income', 40], ['Balance sheet', 42], ['Cash flows', 45]];
const wbBuf = async () => { const wb = new ExcelJS.Workbook(); for (const [name, orig] of SHEETS) { const ws = wb.addWorksheet(name); ws.addRow(['Apple Inc. (in millions)']); for (const r of rowsOf(orig)) ws.addRow(r); } return Buffer.from(await wb.xlsx.writeBuffer()); };
const gridClient = () => { const sent = []; const answer = (p) => { sent.push(p); return { model: 'claude-opus-5-5', stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(scanReading()) }], usage: { input_tokens: 3000, output_tokens: 3000 } }; };
  return { sent, messages: { create: async (p) => answer(p), stream: (p) => ({ finalMessage: async () => answer(p) }) } }; };
const verifiedShare = (r) => { const ps = Object.values(r.proposal.lines).flatMap((l) => (l.status === 'value' ? l.parts : [])); return [ps.filter((p) => p.ok).length, ps.length]; };
await test('a workbook in any layout: a page per sheet, each row a line with its cell addresses; read as text, every page sent, parts verified on the cells', async () => {
  const doc = workbookPages(await wbBuf());
  assert.equal(doc.pages, 3); assert.equal(doc.lines[1][0], 'Sheet: Income');
  assert.ok(doc.lines[1].some((l) => /^A\d+ Total net sales \| B\d+ 416161 \|/.test(l)), doc.lines[1].slice(0, 6).join(' / '));
  const client = gridClient();
  const r = await readGrid({ doc, kind: 'xlsx', ai: createAi({ FILE_AI: 'on' }, { db: createMemoryDb(), client }), ctx, documentId: DOC });
  assert.equal(r.calls, 1);
  assert.ok(!client.sent[0].messages[0].content.some((c) => c.type === 'document'), 'sent as text, not a PDF');
  const [ok, n] = verifiedShare(r);
  assert.ok(n > 30 && ok / n >= 0.95, `${ok} of ${n}`);
  assert.equal(r.proposal.lines['current.income.revenue'].value, 416161e6);
});
await test('a CSV: one page, quotes and separators read as RFC 4180', async () => {
  assert.deepEqual(csvRows('a,"b, c","d ""e"""\n1;2\t3\r\n'), [['a', 'b, c', 'd "e"'], ['1', '2', '3']]);
  const csv = rowsOf(40).map((r) => r.map((c) => (typeof c === 'string' && /[,"]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(',')).join('\n');
  const doc = csvPages(Buffer.from(`Apple Inc. (in millions)\n${csv}\n`));
  assert.equal(doc.pages, 1); assert.ok(doc.lines[1].some((l) => /Total net sales \| B\d+ 416161/.test(l)));
  assert.throws(() => csvPages(Buffer.from([0, 1, 2, 3, 65])), (e) => e.code === 'csv-binary');
});
await test('a Word document: paragraphs and table rows, pages at page breaks; not a zip or a DTD refused', async () => {
  const esc = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const para = (t, brk = false) => `<w:p>${brk ? '<w:r><w:br w:type="page"/></w:r>' : ''}<w:r><w:t xml:space="preserve">${esc(t)}</w:t></w:r></w:p>`;
  const table = (rows) => `<w:tbl>${rows.map((r) => `<w:tr>${r.map((c) => `<w:tc>${para(c)}</w:tc>`).join('')}</w:tr>`).join('')}</w:tbl>`;
  const bodyXml = SHEETS.map(([name, orig], i) => para(`${name} (in millions)`, i > 0) + table(rowsOf(orig).map((r) => r.map((c) => (typeof c === 'number' ? c.toLocaleString('en-US') : c))))).join('');
  const zip = new JSZip();
  zip.file('[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>');
  zip.file('word/document.xml', `<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${bodyXml}</w:body></w:document>`);
  const buf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  assert.equal(gridKind(buf, 'statements.docx'), 'docx'); assert.equal(gridKind(buf, 'statements.xlsx'), 'xlsx'); assert.equal(gridKind(Buffer.from('a,b'), 'x.csv'), 'csv');
  const doc = docxPages(buf);
  assert.equal(doc.pages, 3); assert.ok(doc.lines[1].some((l) => /^Total net sales \| 416,161 \|/.test(l)), doc.lines[1].slice(0, 4).join(' / '));
  const r = await readGrid({ doc, kind: 'docx', ai: createAi({ FILE_AI: 'on' }, { db: createMemoryDb(), client: gridClient() }), ctx, documentId: DOC });
  const [ok, n] = verifiedShare(r);
  assert.ok(ok / n >= 0.95, `${ok} of ${n}`);
  const evil = new JSZip(); evil.file('word/document.xml', '<?xml version="1.0"?><!DOCTYPE x [<!ENTITY a "b">]><w:document/>');
  const evilBuf = await evil.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  assert.throws(() => docxPages(evilBuf), (e) => e.code === 'docx-dtd');
  assert.throws(() => docxPages(Buffer.from('not a zip')), (e) => e.code === 'docx-not-zip');
});
await test('determinism: nothing in the scoring engine reaches the AI or the reader', async () => {
  for (const f of fs.readdirSync(new URL('../../scoring-engine/', import.meta.url)).filter((x) => x.endsWith('.js'))) {
    const src = fs.readFileSync(new URL(`../../scoring-engine/${f}`, import.meta.url), 'utf8');
    assert.ok(!/server\/|documentRead|@anthropic-ai|pdfjs|pdf-lib/.test(src), f);
  }
});
out(`\n${passed} passed, ${failed} failed\n`);
if (failed) process.exit(1);
