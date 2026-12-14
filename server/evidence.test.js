// Tests for evidence documents (Workstream 4 step 3): the rules and checks (server/evidence.js), the server's operations
// on the in-memory database and bucket (server/fileService.js, server/memoryDb.js), and the contract's documents
// (src/lib/fileContract.js). The live bucket, RLS and signed URLs are tested by scripts/rls-live-test.mjs after the
// migration. Run: node server/evidence.test.js
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { EVIDENCE_RULES, EVIDENCE_MEDIA_TYPES, sniffType, checkDeclared, checkArrived, cleanName, cleanPageRef, cleanAccession, zipNames, storagePath, filingIndexUrl } from './evidence.js';
import { createFileService, BETA_TERMS_VERSION } from './fileService.js';
import { createMemoryDb } from './memoryDb.js';
import { createFilingCheck } from './secShared.js';
import { fromCompanyFacts } from '../statements/sec-adapter.js';
import * as C from '../src/lib/fileContract.js';

console.log = console.warn = () => {};
const out = process.stdout.write.bind(process.stdout);
let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); passed++; out(`  ✓ ${name}\n`); }
  catch (e) { failed++; out(`  ✗ ${name}\n      ${String(e.message).split('\n').slice(0, 4).join('\n      ')}\n`); }
}
const fx = JSON.parse(fs.readFileSync(new URL('../statements/fixtures/MCD.json', import.meta.url), 'utf8'));
const MCD = fromCompanyFacts(fx.companyfacts, { submissions: fx.submissions, ticker: 'MCD', fetchedAt: '2026-10-12T08:00:00.000Z' });
const ACC = MCD.period.accession;   // the 10-K the file is scored on

// A zip with these (empty, stored) entries: local headers, central directory, end record.
function zip(names) {
  const locals = [], centrals = [];
  let offset = 0;
  for (const n of names) {
    const name = Buffer.from(n);
    const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46); central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(name.length, 28); central.writeUInt32LE(offset, 42);
    locals.push(local, name); centrals.push(central, name);
    offset += 30 + name.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(names.length, 8); end.writeUInt16LE(names.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}
const PDF = Buffer.from('%PDF-1.7\n1 0 obj << >> endobj\n%%EOF\n');
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46]);
const CSV = Buffer.from('line,value\nrevolver,4000000000\n');
const XLSX = fs.readFileSync(new URL('../templates/keen-upload-template-2.xlsx', import.meta.url));

out('\nevidence: the rules and the checks\n');
await test('the accepted types by their first bytes: PDF, PNG, JPEG, an xlsx workbook, CSV text', () => {
  assert.deepEqual([PDF, PNG, JPEG, XLSX, CSV].map(sniffType), ['pdf', 'png', 'jpeg', 'xlsx', 'csv']);
  assert.equal(EVIDENCE_MEDIA_TYPES.length, 5);
});
await test('refused by content: HTML, SVG, a macro workbook, a zip that is not a workbook, binary, an empty file', () => {
  assert.equal(sniffType(Buffer.from('<!doctype html><script>x()</script>')), null);
  assert.equal(sniffType(Buffer.from('\uFEFF  <svg xmlns="http://www.w3.org/2000/svg"></svg>')), null);
  assert.equal(sniffType(zip(['[Content_Types].xml', 'xl/workbook.xml', 'xl/vbaProject.bin'])), null, 'macro-enabled');
  assert.equal(sniffType(zip(['[Content_Types].xml', 'xl/workbook.xml'])), 'xlsx', 'the zip helper builds a readable workbook shape');
  assert.equal(sniffType(zip(['readme.txt', 'run.exe'])), null, 'an archive');
  assert.equal(sniffType(Buffer.from([0x4d, 0x5a, 0, 0x90])), null, 'binary with NUL bytes');
  assert.equal(sniffType(Buffer.from([0xc3, 0x28])), null, 'not UTF-8');
  assert.equal(sniffType(Buffer.alloc(0)), null);
  assert.deepEqual(zipNames(zip(['a', 'b/c'])), ['a', 'b/c']);
});
await test('names: no path or control characters, an accepted extension, a length limit; the media type must match the name', () => {
  assert.deepEqual(cleanName('C:\\Users\\x\\Facility "agreement".PDF'), { name: 'Facility agreement.PDF', type: 'pdf' });
  assert.deepEqual(cleanName('../../etc/bank letter.jpeg'), { name: 'bank letter.jpeg', type: 'jpeg' });
  for (const bad of ['', 'notes.html', 'image.svg', 'book.xlsm', 'archive.zip', 'x'.repeat(201) + '.pdf']) assert.throws(() => cleanName(bad), bad);
  assert.throws(() => checkDeclared({ name: 'a.pdf', mediaType: 'text/html', bytes: 10 }), /must be sent as application\/pdf/);
  assert.throws(() => checkDeclared({ name: 'a.pdf', mediaType: 'application/pdf', bytes: EVIDENCE_RULES.maxBytes + 1 }), /larger than 10 MB/);
  assert.throws(() => checkDeclared({ name: 'a.pdf', mediaType: 'application/pdf', bytes: 0 }), /empty/);
  assert.equal(checkDeclared({ name: 'a.csv', mediaType: 'text/csv', bytes: 10 }).type, 'csv');
});
await test('arrived: the content must be the type the name says, within the size limit', () => {
  assert.equal(checkArrived(PDF, { type: 'pdf' }).mediaType, 'application/pdf');
  assert.throws(() => checkArrived(PNG, { type: 'pdf' }), /content is a PNG image, but its name says PDF/);
  assert.throws(() => checkArrived(Buffer.from('<html>'), { type: 'csv' }), /not an accepted type/);
  assert.throws(() => checkArrived(Buffer.alloc(EVIDENCE_RULES.maxBytes + 1, 0x41), { type: 'csv' }), /larger/);
});
await test('a page reference is required when citing; accession numbers as SEC prints them; paths and SEC links', () => {
  assert.equal(cleanPageRef('  p. 47,\n note 9 '), 'p. 47, note 9');
  assert.throws(() => cleanPageRef(' '), /required/);
  assert.equal(cleanAccession(' 0000063908-26-000035 '), '0000063908-26-000035');
  assert.throws(() => cleanAccession('000006390826000035'), /accession number/);
  assert.equal(storagePath('o', 'f', 'e'), 'o/f/e');
  assert.equal(filingIndexUrl('0000063908', '0000063908-26-000035'), 'https://www.sec.gov/Archives/edgar/data/63908/000006390826000035/0000063908-26-000035-index.htm');
});

// ---------- the server, on the in-memory database and bucket ----------
const filings = new Set([`0000063908:${ACC}`]);
const filingCalls = [];
const filingExists = async (cik, acc) => { filingCalls.push([cik, acc]); return filings.has(`${String(cik).padStart(10, '0')}:${acc}`); };
const db = createMemoryDb();
const svc = createFileService({ db, evidence: { enabled: true }, filingExists, secStatements: async () => ({ statements: structuredClone(MCD), fetchedAt: MCD.fetchedAt, origin: 'sec' }) });
const off = createFileService({ db, secStatements: async () => ({ statements: structuredClone(MCD), fetchedAt: MCD.fetchedAt, origin: 'sec' }) });
const A = { id: 'user-a', email: 'a@test.example' }, A2 = { id: 'user-a2', email: 'a2@test.example' }, B = { id: 'user-b', email: 'b@test.example' }, R = { id: 'req-1', email: 'buyer@test.example' };
db._addOrg('org-a', 'Test org A'); db._addMember('org-a', A.id); db._addMember('org-a', A2.id);
db._addOrg('org-b', 'Test org B'); db._addMember('org-b', B.id);
const call = (user, op, args) => svc.handle({ user, op, args });
for (const u of [A, A2, B, R]) await call(u, 'acceptBetaTerms', { version: BETA_TERMS_VERSION });
const fileA = (await call(A, 'openFile', { ticker: 'MCD' })).file_id;
const fileB = (await call(B, 'openFile', { ticker: 'MCD' })).file_id;
db._share(fileA, R, 'customer');
// The browser's three steps: a signed URL, the bytes put there, finalise.
async function upload(user, fileId, name, bytes, mediaType = EVIDENCE_RULES.types[cleanName(name).type].mediaType, description = null) {
  const u = await call(user, 'evidenceUploadUrl', { fileId, name, mediaType, bytes: bytes.length });
  db._upload(u.token, bytes);
  return (await call(user, 'evidenceFinalise', { fileId, evidenceId: u.evidenceId, name, description })).document;
}
const RAISE = (documents) => ({ input: 'correction', corrections: [{ field: 'income.operatingIncome', value: MCD.income.operatingIncome * 1.2 }], reason: 'restated in the 10-K/A', documents });

out('\nevidence: the server\n');
let doc;
await test('an upload: a signed URL for one new path, the bytes put there by the browser, finalised with its SHA-256; audited by ids only', async () => {
  const u = await call(A, 'evidenceUploadUrl', { fileId: fileA, name: 'Facility agreement.pdf', mediaType: 'application/pdf', bytes: PDF.length });
  assert.match(u.path, new RegExp(`^org-a/${fileA.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/[0-9a-f-]{36}$`));
  db._upload(u.token, PDF);
  assert.throws(() => db._upload(u.token, PNG), /already exists/, 'an uploaded object cannot be replaced');
  doc = (await call(A, 'evidenceFinalise', { fileId: fileA, evidenceId: u.evidenceId, name: 'Facility agreement.pdf', description: 'The $4.0B revolver' })).document;
  assert.equal(doc.sha256, crypto.createHash('sha256').update(PDF).digest('hex'));
  assert.equal(doc.mediaType, 'application/pdf');
  assert.equal(db._evidence.length, 1);
  const a = db._audit.find((x) => x.action === 'evidence uploaded');
  assert.deepEqual(Object.keys(a.detail).sort(), ['bytes', 'evidence_id', 'media_type']);
  await assert.rejects(call(A, 'evidenceFinalise', { fileId: fileA, evidenceId: u.evidenceId, name: 'Facility agreement.pdf' }), (e) => e.status === 409, 'finalised once');
});
await test('refused at finalise: the content is not what the name says (the object is deleted), or nothing arrived', async () => {
  const u = await call(A, 'evidenceUploadUrl', { fileId: fileA, name: 'letter.pdf', mediaType: 'application/pdf', bytes: 20 });
  db._upload(u.token, Buffer.from('<html><script>alert(1)</script></html>'));
  await assert.rejects(call(A, 'evidenceFinalise', { fileId: fileA, evidenceId: u.evidenceId, name: 'letter.pdf' }), (e) => e.status === 400 && /not an accepted type/.test(e.message));
  assert.equal(await db.storageRead(u.path), null, 'deleted from the bucket');
  const v = await call(A, 'evidenceUploadUrl', { fileId: fileA, name: 'scan.pdf', mediaType: 'application/pdf', bytes: 20 });
  await assert.rejects(call(A, 'evidenceFinalise', { fileId: fileA, evidenceId: v.evidenceId, name: 'scan.pdf' }), (e) => e.status === 404);
  await assert.rejects(call(A, 'evidenceUploadUrl', { fileId: fileA, name: 'page.html', mediaType: 'text/html', bytes: 20 }), (e) => e.status === 400);
  await assert.rejects(call(A, 'evidenceFinalise', { fileId: fileA, evidenceId: '../../org-b/x', name: 'a.pdf' }), (e) => e.status === 400, 'ids are UUIDs only');
  assert.equal(db._evidence.length, 1);
});
await test('another organisation: no upload URL, list, download or citation of A\'s file or documents', async () => {
  await assert.rejects(call(B, 'evidenceUploadUrl', { fileId: fileA, name: 'x.pdf', mediaType: 'application/pdf', bytes: 9 }), (e) => e.status === 404);
  await assert.rejects(call(B, 'evidenceList', { fileId: fileA }), (e) => e.status === 404);
  await assert.rejects(call(B, 'evidenceDownloadUrl', { fileId: fileA, evidenceId: doc.evidence_id }), (e) => e.status === 404);
  await assert.rejects(call(B, 'evidenceDownloadUrl', { fileId: fileB, evidenceId: doc.evidence_id }), (e) => e.status === 404);
  await assert.rejects(call(B, 'enter', { fileId: fileB, args: RAISE([{ kind: 'upload', evidence_id: doc.evidence_id, pageRef: 'p. 1' }]) }), (e) => e.status === 400 && /Unknown document/.test(e.message));
});
await test('a member downloads through a 60-second signed URL as an attachment; every opening is audited', async () => {
  const d = await call(A2, 'evidenceDownloadUrl', { fileId: fileA, evidenceId: doc.evidence_id });
  assert.equal(d.expiresIn, 60);
  assert.match(d.url, /expires=60&name=Facility%20agreement\.pdf/);
  assert.equal(db._audit.filter((x) => x.action === 'evidence viewed' && x.user_id === A2.id).length, 1);
  const list = (await call(A2, 'evidenceList', { fileId: fileA })).documents;
  assert.deepEqual(list.map((x) => [x.name, x.uploadedByYou, x.removed]), [['Facility agreement.pdf', false, null]]);
  assert.ok(!('storage_path' in list[0]) && !('org_id' in list[0]));
});
await test('an entry cites the document by page: the server builds the citation from its own record (a SHA-256 the browser sent is ignored)', async () => {
  const r = await call(A, 'enter', { fileId: fileA, args: RAISE([{ kind: 'upload', evidence_id: doc.evidence_id, pageRef: 'p. 47', sha256: 'f'.repeat(64), name: 'forged.pdf' }]) });
  const p = r.records[0].proposals.at(-1);
  assert.equal(p.documents.length, 1);
  assert.deepEqual({ ...p.documents[0], attachedAt: null }, { kind: 'upload', evidence_id: doc.evidence_id, sha256: doc.sha256, name: 'Facility agreement.pdf', mediaType: 'application/pdf', bytes: PDF.length, pageRef: 'p. 47', attachedBy: A.email, attachedAt: null });
  assert.equal(C.isDocumented(p), true);
  await assert.rejects(call(A, 'enter', { fileId: fileA, args: RAISE([{ kind: 'upload', evidence_id: doc.evidence_id }]) }), (e) => e.status === 400 && /page/.test(e.message), 'the page is required');
  await assert.rejects(call(A, 'enter', { fileId: fileA, args: RAISE([{ kind: 'note', text: 'trust me', pageRef: '1' }]) }), (e) => e.status === 400, 'a note is not a document');
});
await test('a cited filing counts when SEC has it under the company\'s CIK; an unknown accession is refused', async () => {
  const r = await call(A, 'enter', { fileId: fileA, args: { input: 'additional', items: [{ field: 'balance.undrawnCommittedFacilities', value: 4e9, committedBeyond12Months: true }], reason: 'revolver', documents: [{ kind: 'filing', accession: ACC, pageRef: 'note 9, p. 61' }] } });
  const d = r.records[0].proposals.at(-1).documents[0];
  assert.equal(d.kind, 'filing'); assert.equal(d.cik, '0000063908'); assert.equal(d.accession, ACC); assert.ok(d.checkedAt);
  assert.deepEqual(filingCalls.at(-1), ['0000063908', ACC]);
  await assert.rejects(call(A, 'enter', { fileId: fileA, args: RAISE([{ kind: 'filing', accession: '0000063908-25-999999', pageRef: '1' }]) }), (e) => e.status === 400 && /no filing/.test(e.message));
});
await test('documents attached later to a request, and on a payment entry (a new version, figures unchanged); at most 5 per entry', async () => {
  const before = (await call(A, 'file', { fileId: fileA })).record;
  const plain = before.proposals.find((p) => !p.documents.length && C.requestState(p) === 'accepted') ?? (await call(A, 'enter', { fileId: fileA, args: { reason: 'as observed', input: 'additional', items: [{ field: 'obligations.next12Months', type: 'settlement', amount: 1e8 }] } })).records[0].proposals.at(-1);
  const after = (await call(A, 'attachEvidence', { fileId: fileA, requestId: plain.proposal_id, documents: [{ kind: 'upload', evidence_id: doc.evidence_id, pageRef: 'schedule 2' }] })).records[0];
  assert.equal(C.isDocumented(after.proposals.find((p) => p.proposal_id === plain.proposal_id)), true);
  assert.ok(db._audit.some((x) => x.action === 'attach evidence'));
  const pay = await call(A, 'enterPayment', { fileId: fileA, entry: { observedAt: '2026-09-01', daysBeyondTerms: 4 }, reason: 'as observed', documents: [{ kind: 'upload', evidence_id: doc.evidence_id, pageRef: 'ledger p. 2' }] });
  assert.equal(pay.entry.documents.length, 1);
  const png = await upload(A, fileA, 'remittance.png', PNG);
  const att = await call(A, 'attachEvidence', { fileId: fileA, entryId: pay.entry.entry_id, documents: [{ kind: 'upload', evidence_id: png.evidence_id, pageRef: 'whole image' }] });
  const v = att.payments.versions.filter((x) => x.entry_id === pay.entry.entry_id);
  assert.deepEqual(v.map((x) => [x.version, x.documents.length, x.daysBeyondTerms]), [[1, 1, 4], [2, 2, 4]]);
  const six = Array.from({ length: 6 }, (_, i) => ({ kind: 'filing', accession: ACC, pageRef: `p. ${i + 1}` }));
  await assert.rejects(call(A, 'enter', { fileId: fileA, args: RAISE(six) }), (e) => e.status === 400 && /at most 5/.test(e.message));
});
await test('documents never change a score (step 3: the cap on undocumented uplift is step 4)', async () => {
  const mem = new (await import('../src/lib/storage.js')).MemoryStore();
  const { useStore } = await import('../src/lib/storage.js');
  useStore(mem);
  try {
    const f = await C.openFile('MCD', { source: 'sec', statements: structuredClone(MCD), fetchedAt: MCD.fetchedAt });
    const g = await C.openFile('MCD', { source: 'sec', statements: structuredClone(MCD), fetchedAt: MCD.fetchedAt });
    const docs = [{ kind: 'filing', accession: ACC, cik: '0000063908', pageRef: 'p. 1' }];
    C.enter(f.file_id, { by: 'x', ...RAISE(docs) });
    C.enter(g.file_id, { by: 'x', ...RAISE([]) });
    assert.equal(C.adjustedScore(f.file_id).total, C.adjustedScore(g.file_id).total);
  } finally { useStore(null); }
});
await test('a requester uploads to the shared file and cites only their own uploads; sees only their own documents', async () => {
  const mine = await upload(R, fileA, 'our bank letter.jpeg', JPEG);
  const listR = (await call(R, 'evidenceList', { fileId: fileA })).documents;
  assert.deepEqual(listR.map((x) => x.evidence_id), [mine.evidence_id]);
  await assert.rejects(call(R, 'evidenceDownloadUrl', { fileId: fileA, evidenceId: doc.evidence_id }), (e) => e.status === 404, "never the organisation's documents");
  await assert.rejects(call(R, 'request', { fileId: fileA, args: { input: 'ebitda', amount: 1e8, cash: false, reason: 'one-off', evidence: {}, documents: [{ kind: 'upload', evidence_id: doc.evidence_id, pageRef: '1' }] } }), (e) => e.status === 400);
  const ok = await call(R, 'request', { fileId: fileA, args: { input: 'ebitda', amount: 1e8, cash: false, reason: 'one-off', evidence: {}, documents: [{ kind: 'upload', evidence_id: mine.evidence_id, pageRef: 'p. 1' }] } });
  assert.ok(ok.request.proposal_id);
  assert.equal(db._files.get(fileA).record.proposals.at(-1).documents[0].evidence_id, mine.evidence_id);
  // the organisation sees the requester's upload too
  assert.ok((await call(A, 'evidenceList', { fileId: fileA })).documents.some((x) => x.evidence_id === mine.evidence_id));
});
await test("a removal on the organisation's request: the object goes, the hash and the record stay, citations are marked removed (requests and payment entries)", async () => {
  const r = await svc.removeEvidence({ orgId: 'org-a', evidenceId: doc.evidence_id, reason: 'the organisation asked (support case 1)', by: 'owner (script)' });
  assert.ok(r.marked >= 3, `marked ${r.marked}`);
  assert.equal(await db.storageRead(storagePath('org-a', fileA, doc.evidence_id)), null);
  assert.ok(db._evidence.some((x) => x.evidence_id === doc.evidence_id && x.sha256 === doc.sha256), 'the metadata row and hash stay');
  const rec = db._files.get(fileA).record;
  const cites = rec.proposals.flatMap((p) => p.documents).filter((d) => d.evidence_id === doc.evidence_id);
  assert.ok(cites.length >= 2 && cites.every((d) => d.removed?.by === 'owner (script)'));
  const pays = await db.listPayments('org-a', C.counterpartyKeyOfRecord(rec));
  const latest = pays.filter((v) => (v.documents || []).some((d) => d.evidence_id === doc.evidence_id)).at(-1);
  assert.ok(latest.documents.find((d) => d.evidence_id === doc.evidence_id).removed, 'a new payment version with the document marked removed');
  assert.deepEqual((await call(A, 'evidenceList', { fileId: fileA })).documents.find((x) => x.evidence_id === doc.evidence_id).removed.reason, 'the organisation asked (support case 1)');
  await assert.rejects(call(A, 'evidenceDownloadUrl', { fileId: fileA, evidenceId: doc.evidence_id }), (e) => e.status === 410);
  await assert.rejects(call(A, 'enter', { fileId: fileA, args: RAISE([{ kind: 'upload', evidence_id: doc.evidence_id, pageRef: '1' }]) }), (e) => e.status === 409);
  const again = await svc.removeEvidence({ orgId: 'org-a', evidenceId: doc.evidence_id, reason: 'again', by: 'owner (script)' });
  assert.equal(again.marked, 0, 'running it again changes nothing');
  assert.ok(db._audit.some((x) => x.action === 'evidence removed' && x.detail.evidence_id === doc.evidence_id));
  assert.equal(JSON.stringify(db._audit).includes('support case'), false, 'the reason is not in the audit log');
});
await test('switched off (FILE_EVIDENCE not on): whoami says so; every evidence operation and any document on an entry is refused', async () => {
  const offCall = (op, args) => off.handle({ user: A, op, args });
  assert.deepEqual((await offCall('whoami')).evidence, { enabled: false });
  assert.equal((await call(A, 'whoami')).evidence.rules.maxPerEntry, 5);
  for (const op of ['evidenceUploadUrl', 'evidenceFinalise', 'evidenceList', 'evidenceDownloadUrl']) await assert.rejects(offCall(op, { fileId: fileA }), (e) => e.code === 'evidence-off', op);
  await assert.rejects(offCall('enter', { fileId: fileA, args: RAISE([{ kind: 'filing', accession: ACC, pageRef: '1' }]) }), (e) => e.code === 'evidence-off');
  const plain = await offCall('enter', { fileId: fileA, args: RAISE([]) });
  assert.deepEqual(plain.records[0].proposals.at(-1).documents, [], 'entries without documents work as before');
});

out('\nevidence: the contract\n');
await test('documents: shape checked, each once, stamped; removed ones do not count as documented', () => {
  assert.throws(() => C.normalizeDocuments([{ kind: 'upload', evidence_id: 'x', sha256: 'nothex', name: 'a', mediaType: 'b', pageRef: '1' }]), /SHA-256/);
  assert.throws(() => C.normalizeDocuments([{ kind: 'filing', accession: ACC }]), /page/);
  assert.deepEqual(C.normalizeDocuments(null), []);
  assert.equal(C.isDocumented({ documents: [{ kind: 'filing', removed: { at: 'x' } }] }), false);
  assert.equal(C.isDocumented({}), false);
  assert.equal(C.MAX_DOCUMENTS_PER_ENTRY, EVIDENCE_RULES.maxPerEntry);
});

out('\nevidence: the SEC filing check\n');
await test("one request to the filing's EDGAR folder through the shared limiter; a found filing is remembered, a miss asked again; SEC busy is an error, never a no", async () => {
  const mdb = createMemoryDb();
  const seen = [];
  const fetchImpl = async (url, opts) => { seen.push([url, opts.headers['User-Agent']]); return { status: url.includes('999999') ? 404 : url.includes('000001') ? 503 : 200, ok: !url.includes('999999') && !url.includes('000001') }; };
  const check = createFilingCheck({ db: mdb, userAgent: 'Keen test', fetchImpl });
  assert.equal(await check('0000063908', ACC), true);
  assert.equal(seen[0][0], `https://www.sec.gov/Archives/edgar/data/63908/${ACC.replace(/-/g, '')}/index.json`);
  assert.equal(seen[0][1], 'Keen test');
  assert.equal(await check('63908', ACC), true);
  assert.equal(seen.length, 1, 'remembered');
  assert.equal(await check('0000063908', '0000063908-25-999999'), false);
  assert.equal(await check('0000063908', '0000063908-25-999999'), false);
  assert.equal(seen.length, 3, 'a miss is asked again');
  await assert.rejects(check('0000063908', '0000063908-25-000001'), (e) => e.code === 'sec-busy');
});

out(`\n${passed} passed, ${failed} failed\n`);
if (failed) process.exit(1);
