// Tests for the server-side file contract (server/fileService.js) on the in-memory database. Run: node server/fileService.test.js
// The same rules are tested against the live project's row-level security by scripts/rls-live-test.mjs.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createFileService, requesterView, BETA_TERMS_VERSION } from './fileService.js';
import { createMemoryDb } from './memoryDb.js';
import { uploadOrgs, uploadsEnabled } from './uploads.js';
import { fromCompanyFacts } from '../statements/sec-adapter.js';
import { calculateFullScore, detectIndustry } from '../scoring-engine/index.js';
import { MemoryStore, useStore } from '../src/lib/storage.js';
import * as C from '../src/lib/fileContract.js';
import { readWorkbook } from './xlsxRead.js';
import { templateFromWorkbook } from '../statements/upload-layout.js';
import { scoreUpload } from '../statements/upload-rules.js';
import { demoKeyOf } from './demo.js';

console.log = console.warn = () => {};
const out = process.stdout.write.bind(process.stdout);
let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); passed++; out(`  ✓ ${name}\n`); }
  catch (e) { failed++; out(`  ✗ ${name}\n      ${String(e.message).split('\n').slice(0, 4).join('\n      ')}\n`); }
}
const fx = JSON.parse(fs.readFileSync(new URL('../statements/fixtures/MCD.json', import.meta.url), 'utf8'));
const MCD = fromCompanyFacts(fx.companyfacts, { submissions: fx.submissions, ticker: 'MCD', fetchedAt: '2026-10-12T08:00:00.000Z' });

const db = createMemoryDb();
const svc = createFileService({ db, secStatements: async () => ({ statements: structuredClone(MCD), fetchedAt: MCD.fetchedAt ?? '2026-10-12T08:00:00.000Z', origin: 'sec' }) });
const A = { id: 'user-a', email: 'a@test.example' }, B = { id: 'user-b', email: 'b@test.example' };
const R = { id: 'req-1', email: 'buyer@test.example' }, ADMIN = { id: 'admin-1', email: 'admin@test.example' };
db._addOrg('org-a', 'Test org A'); db._addMember('org-a', A.id);
db._addOrg('org-b', 'Test org B'); db._addMember('org-b', B.id);
db._addOrg('org-adm', 'Admin org'); db._addMember('org-adm', ADMIN.id); db._addAdmin(ADMIN.id);
const call = (user, op, args) => svc.handle({ user, op, args });

out('\nserver contract: V1 beta terms\n');
await test('until a user accepts the beta terms only whoami and accepting work; the acceptance is recorded per user and version, and audited', async () => {
  const w = await call(A, 'whoami');
  assert.deepEqual(w.betaTerms, { version: BETA_TERMS_VERSION, acceptedAt: null });
  await assert.rejects(call(A, 'state'), (e) => e.status === 403 && e.code === 'beta-terms');
  await assert.rejects(call(A, 'acceptBetaTerms', { version: BETA_TERMS_VERSION - 1 }), (e) => e.status === 409);
  const r = await call(A, 'acceptBetaTerms', { version: BETA_TERMS_VERSION });
  assert.ok(r.betaTerms.acceptedAt);
  assert.ok((await call(A, 'whoami')).betaTerms.acceptedAt, 'recorded');
  await call(A, 'acceptBetaTerms', { version: BETA_TERMS_VERSION });
  assert.equal(db._betaTerms.filter((b) => b.user_id === A.id).length, 1, 'once per user and version');
  assert.ok(db._audit.some((x) => x.user_id === A.id && x.action === 'beta terms accepted'));
  assert.deepEqual((await call(B, 'whoami')).betaTerms.acceptedAt, null, 'per user');
  for (const u of [B, R, ADMIN]) await call(u, 'acceptBetaTerms', { version: BETA_TERMS_VERSION });
});
const EV = { level: 'signed-document', text: '10-K note 4' };
const restatement = (by = 'Acme', role = 'customer') => ({ input: 'ebitda', amount: 3e8, cash: false, reason: 'One-off', requester: { name: by, role }, evidence: EV });

out('\nserver contract: organisations\n');
let fileA;
await test('a user opens a file in their organisation; it is stored with a version row and an audit entry', async () => {
  const r = await call(A, 'openFile', { ticker: 'MCD' });
  fileA = r.file_id;
  assert.equal(db._files.get(fileA).org_id, 'org-a');
  assert.equal(db._files.get(fileA).record.dataSource, 'sec');
  assert.ok(db._files.get(fileA).record.statements, 'the statements are kept on the record');
  assert.equal(db._versions.filter((v) => v.file_id === fileA).length, 1);
  assert.ok(db._audit.some((x) => x.file_id === fileA && /open file/.test(x.action)));
});
await test('the Filed score is identical to the local contract on the same statements', async () => {
  const expected = calculateFullScore(structuredClone(MCD), detectIndustry(MCD.profile.sector, MCD.profile.industry));
  assert.deepEqual(C.getFile.length >= 0 && JSON.parse(JSON.stringify(db._files.get(fileA).record.baseScore)).total, expected.total);
  useStore(new MemoryStore([[`pulse.file.v1:${fileA}`, JSON.stringify(db._files.get(fileA).record)]]));
  try { assert.deepEqual(C.getFile(fileA).baseScore, expected); } finally { useStore(null); }
});
await test('a user of another organisation can never read or change the file (state, file, request, decide, sign, delete)', async () => {
  assert.deepEqual((await call(B, 'state')).records, []);
  for (const [op, args] of [['file', { fileId: fileA }], ['request', { fileId: fileA, args: restatement() }], ['decide', { fileId: fileA, requestId: `${fileA}/p1`, options: { decision: 'accept', by: 'B' } }],
    ['signScore', { fileId: fileA, by: 'B' }], ['recomputeSignedScore', { fileId: fileA }], ['deleteFile', { fileId: fileA }]]) {
    await assert.rejects(call(B, op, args), (e) => e.status === 404, `${op} must be refused`);
  }
  assert.equal(db._files.get(fileA).version, 1, 'nothing changed');
});
await test('request -> decide -> sign through the server gives the same Signed score as the local contract', async () => {
  const r = await call(A, 'request', { fileId: fileA, args: restatement('Acme Ltd') });
  await call(A, 'decide', { fileId: fileA, requestId: r.request.proposal_id, options: { decision: 'accept', by: 'Jane' } });
  const signed = (await call(A, 'signScore', { fileId: fileA, by: 'Jane' })).records[0].signedScore;
  // the same steps locally
  const mem = new MemoryStore(); useStore(mem);
  try {
    const f = await C.openFile('MCD', { source: 'sec', statements: structuredClone(MCD), fetchedAt: MCD.fetchedAt });
    const p = C.request(f.file_id, restatement('Acme Ltd'));
    C.decide(f.file_id, p.proposal_id, { decision: 'accept', by: 'Jane' });
    assert.deepEqual(JSON.parse(JSON.stringify(C.signScore(f.file_id, 'Jane').signedScore.score)), JSON.parse(JSON.stringify(signed.score)));
  } finally { useStore(null); }
  assert.equal(db._files.get(fileA).version, 4, 'one version per save');
});
await test('decide and sign are recorded under the signed-in account; a typed name (or user id) from the browser is ignored', async () => {
  const rec = db._files.get(fileA).record;
  const p = rec.proposals.at(-1);
  assert.deepEqual({ by: p.status.by, id: p.status.byUserId, dby: p.decision.by, did: p.decision.byUserId }, { by: A.email, id: A.id, dby: A.email, did: A.id });
  assert.deepEqual({ by: rec.signedScore.signedBy, id: rec.signedScore.signedByUserId }, { by: A.email, id: A.id });
  assert.deepEqual(p.recordedBy, { name: A.email, userId: A.id }, 'the account that recorded the customer\'s request');
  assert.equal(p.requester.name, 'Acme Ltd', 'a customer\'s name the user typed stays as typed');
  const r = await call(A, 'request', { fileId: fileA, args: restatement('Typed Name', 'user') });
  assert.equal(r.request.requester.name, A.email, 'a request the user records for themselves is under the account');
  await call(A, 'decide', { fileId: fileA, requestId: r.request.proposal_id, options: { decision: 'reject', by: 'Mallory', byUserId: B.id, reason: 'test' } });
  const q = db._files.get(fileA).record.proposals.find((x) => x.proposal_id === r.request.proposal_id);
  assert.deepEqual({ by: q.status.by, id: q.status.byUserId }, { by: A.email, id: A.id });
  const signed = (await call(A, 'signScore', { fileId: fileA, by: 'Mallory' })).records[0].signedScore;
  assert.equal(signed.signedBy, A.email);
  assert.ok(db._audit.filter((x) => x.file_id === fileA && x.action === 'sign').every((x) => x.user_id === A.id));
});
await test('enter (V1 single user): the account is the requester and the decider, never a typed name; a requester cannot enter', async () => {
  const r = await call(A, 'enter', { fileId: fileA, args: { by: 'Someone Else', reason: 'as observed', input: 'additional', items: [{ field: 'obligations.next12Months', type: 'settlement', amount: 1e8 }] } });
  const p = r.records[0].proposals.at(-1);
  assert.deepEqual({ name: p.requester.name, role: p.requester.role, by: p.status.by, state: p.status.state }, { name: A.email, role: 'user', by: A.email, state: 'accepted' });
  await assert.rejects(() => call(B, 'enter', { fileId: fileA, args: { reason: 'as observed', input: 'additional', items: [{ field: 'obligations.next12Months', type: 'settlement', amount: 1e8 }] } }));
});
await test('feedback on a file (beta readiness): stored with organisation, file, ticker and scoring revision, no user id or email; checked input; users only', async () => {
  const r = await call(A, 'sendFeedback', { fileId: fileA, kind: 'score_wrong', message: '  Coverage looks too low for MCD.  ' });
  assert.equal(r.sent.ticker, 'MCD'); assert.equal(r.sent.scoring_revision, C.SCORING_REVISION);
  const row = db._feedback.at(-1);
  assert.deepEqual(Object.keys(row).sort(), ['created_at', 'file_id', 'id', 'kind', 'message', 'org_id', 'scoring_revision', 'ticker']);
  assert.equal(row.org_id, 'org-a'); assert.equal(row.message, 'Coverage looks too low for MCD.');
  assert.ok(!JSON.stringify(row).includes('@'), 'no email in the record');
  assert.ok(db._audit.some((x) => x.action === 'feedback' && x.file_id === fileA));
  await assert.rejects(call(A, 'sendFeedback', { fileId: fileA, kind: 'other', message: 'x' }), (e) => e.status === 400);
  await assert.rejects(call(A, 'sendFeedback', { fileId: fileA, kind: 'unclear', message: '   ' }), (e) => e.status === 400);
  await assert.rejects(call(A, 'sendFeedback', { fileId: fileA, kind: 'unclear', message: 'x'.repeat(2001) }), (e) => e.status === 400);
  await assert.rejects(call(B, 'sendFeedback', { fileId: fileA, kind: 'unclear', message: 'not mine' }), (e) => e.status === 404, 'another organisation\'s file');
  const n = db._feedback.length;
  await assert.rejects(call(R, 'sendFeedback', { fileId: fileA, kind: 'unclear', message: 'from a requester' }), (e) => e.status === 403 || e.status === 404);
  assert.equal(db._feedback.length, n, 'nothing stored on a refusal');
});
await test('a stale version is refused (a concurrent change is never merged silently)', async () => {
  const row = await db.getFile(fileA);
  await assert.rejects(db.commit('org-a', A.id, { changes: [{ kind: 'update', file_id: fileA, record: row.record, version: row.version - 1 }], action: 'x' }), /changed meanwhile/);
});
await test('a save is all or nothing: one refused change leaves no file, version, payment or audit row written', async () => {
  const row = await db.getFile(fileA);
  const counts = () => [db._versions.length, db._audit.length, db._payments.length, db._files.size, db._files.get(fileA).version];
  const before = counts();
  const fresh = { kind: 'insert', file_id: 'file_X_atomic', record: { ticker: 'X', proposals: [] } };
  const good = { kind: 'update', file_id: fileA, record: { ...row.record, marker: 1 }, version: row.version };
  const stale = { kind: 'update', file_id: fileA, record: row.record, version: row.version - 1 };
  const pay = [{ key: '0000063908', versions: [{ entry_id: 'pay_atomic', version: 1, state: 'active' }] }];
  const audits = [{ file_id: fileA, action: 'x', detail: {} }];
  await assert.rejects(db.commit('org-a', A.id, { changes: [fresh, good, { ...stale, file_id: 'file_missing' }], action: 'x', payments: pay, audits }), /changed meanwhile/);
  await assert.rejects(db.commit('org-a', A.id, { changes: [good, good], action: 'x', audits }), /changed meanwhile/, 'the same file twice in one save');
  await assert.rejects(db.commit('org-a', A.id, { changes: [good], action: 'x', payments: [{ key: 'k', versions: [pay[0].versions[0], pay[0].versions[0]] }], audits }), /already exists/);
  await assert.rejects(db.commit('org-b', B.id, { changes: [good], action: 'x', audits }), /changed meanwhile/, 'another organisation\'s file');
  assert.deepEqual(counts(), before);
  assert.equal(db._files.get(fileA).record.marker, undefined);
});

out('\nserver contract: requesters\n');
await test('a requester never decides, signs, recomputes, deletes, opens, imports or lists', async () => {
  db._share(fileA, R, 'customer');
  for (const [op, args] of [['decide', { fileId: fileA, requestId: `${fileA}/p1`, options: { decision: 'accept', by: R.email } }],
    ['signScore', { fileId: fileA, by: R.email }], ['recomputeSignedScore', { fileId: fileA }], ['deleteFile', { fileId: fileA }],
    ['openFile', { ticker: 'MCD' }], ['import', { records: [] }], ['state', {}]]) {
    await assert.rejects(call(R, op, args), (e) => e.status === 403 || e.status === 404, `${op} must be refused`);
  }
  assert.equal(db._files.get(fileA).record.signedScore.signedBy, A.email, 'the Signed score is untouched');
});
await test('a requester sees the Filed score and only their own requests with outcomes; never the Adjusted or Signed score', async () => {
  const { view } = await call(R, 'file', { fileId: fileA });
  assert.equal(view.baseScore.total, db._files.get(fileA).record.baseScore.total);
  assert.equal(view.signedScore, undefined); assert.equal(view.adjusted, undefined);
  assert.deepEqual(view.requests, [], 'the user\'s and other requesters\' requests are not shown');
  const text = JSON.stringify(view);
  assert.ok(!/signedScore|signedBy|decision/.test(text), 'no Signed score or decision details in the view');
});
await test('a requester submits a request under their own name and share role, whatever the body says; the outcome is shown when decided', async () => {
  const r = await call(R, 'request', { fileId: fileA, args: { ...restatement('Someone else', 'user') } });
  const p = db._files.get(fileA).record.proposals.find((x) => x.proposal_id === r.request.proposal_id);
  assert.deepEqual(p.requester, { name: R.email, role: 'customer', userId: R.id });
  await call(A, 'decide', { fileId: fileA, requestId: p.proposal_id, options: { decision: 'reject', by: 'Jane', reason: 'Recurs every year' } });
  const { view } = await call(R, 'file', { fileId: fileA });
  assert.deepEqual(view.requests.map((x) => x.outcome), [{ state: 'rejected', at: view.requests[0].outcome.at, reason: 'Recurs every year' }]);
});
await test('an expired or revoked share gives no access', async () => {
  const R2 = { id: 'req-2', email: 'old@test.example' };
  for (const u of [R2, { id: 'req-3' }]) await call(u, 'acceptBetaTerms', { version: BETA_TERMS_VERSION });   // past the beta gate: the share is what is tested
  db._share(fileA, R2, 'customer', { expires_at: '2020-01-01T00:00:00.000Z' });
  await assert.rejects(call(R2, 'file', { fileId: fileA }), (e) => e.status === 404);
  const R3 = { id: 'req-3', email: 'gone@test.example' };
  db._share(fileA, R3, 'customer-agent', { revoked_at: '2026-10-01T00:00:00.000Z' });
  await assert.rejects(call(R3, 'request', { fileId: fileA, args: restatement() }), (e) => e.status === 404);
});
await test('only an admin may open a file on provided (snapshot) statements', async () => {
  await assert.rejects(call(A, 'openFile', { ticker: 'MCD', statements: MCD }), (e) => e.status === 403);
  const r = await call(ADMIN, 'openFile', { ticker: 'MCD', statements: structuredClone(MCD), fetchedAt: MCD.fetchedAt });
  assert.equal(db._files.get(r.file_id).record.dataSource, 'snapshot');
});
await test('signed out: every operation is refused', async () => {
  await assert.rejects(call(null, 'state'), (e) => e.status === 401);
});

out('\nserver contract: the one-time browser import\n');
// Browser records made by the local contract (as a browser holds them), plus its statements cache.
const browser = new MemoryStore(); useStore(browser);
const opened = await C.openFile('MCD', { source: 'sec', statements: structuredClone(MCD), fetchedAt: MCD.fetchedAt });
const pb = C.request(opened.file_id, restatement('Acme Ltd'));
C.decide(opened.file_id, pb.proposal_id, { decision: 'accept', by: 'Jane' });
C.signScore(opened.file_id, 'Jane');
const browserRecord = JSON.parse(browser.getItem(`pulse.file.v1:${opened.file_id}`));
useStore(null);
await test('a browser file is imported with the same numbers: statements verified by fingerprint, Filed score recomputed identical', async () => {
  const withoutStatements = { ...browserRecord }; delete withoutStatements.statements;
  const r = await call(A, 'import', { records: [withoutStatements], caches: { statements: { MCD: { fetchedAt: MCD.fetchedAt, statements: MCD } } } });
  assert.equal(r.results[0].status, 'imported');
  assert.equal(r.results[0].check.filed, 'identical');
  const stored = db._files.get(opened.file_id).record;
  assert.deepEqual(stored.baseScore, browserRecord.baseScore);
  assert.deepEqual(stored.signedScore, browserRecord.signedScore, 'the Signed score is carried across unchanged');
  assert.equal(stored.imported.verified, true);
  assert.equal(db._files.get(opened.file_id).org_id, 'org-a');
});
await test('importing the same file again is skipped; a file whose statements are gone is imported read-only and refuses changes', async () => {
  assert.equal((await call(A, 'import', { records: [browserRecord] })).results[0].status, 'skipped');
  const orphan = { ...browserRecord, file_id: 'file_MCD_orphan' }; delete orphan.statements;
  const r = await call(A, 'import', { records: [orphan], caches: {} });
  assert.equal(r.results[0].status, 'imported read-only');
  await assert.rejects(call(A, 'request', { fileId: 'file_MCD_orphan', args: restatement() }), (e) => e.status === 409);
});
await test('an FMP-connector file: scores only, read-only, its raw FMP data is not uploaded', async () => {
  const fmp = { file_id: 'file_X_fmp', ticker: 'X', statementSource: 'FMP', baseScore: browserRecord.baseScore, raw: { secret: 'fmp data' }, proposals: [] };
  const r = await call(A, 'import', { records: [fmp] });
  assert.equal(r.results[0].status, 'imported read-only');
  assert.equal(db._files.get('file_X_fmp').record.raw, undefined);
});


out('\nserver contract: payment experience per company (V1 build step 4)\n');
{
  const day = (n) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
  let entry;
  await test('a user enters payment experience on their file: stored per company (CIK) as version 1, by the account, audited', async () => {
    const r = await call(A, 'enterPayment', { fileId: fileA, entry: { observedAt: day(3), daysPastDue: 120, nature: 'credit', note: 'two invoices unpaid' }, reason: 'as observed' });
    entry = r.entry;
    assert.equal(entry.version, 1);
    assert.equal(entry.enteredBy, A.email, 'the account, never a typed name');
    const row = db._payments.find((p) => p.entry_id === entry.entry_id);
    assert.equal(row.org_id, 'org-a');
    assert.match(row.counterparty, /^\d{10}$/, 'keyed on the CIK');
    assert.equal(r.payments.versions.length, 1);
    assert.ok(db._audit.some((x) => x.action === 'payment entry entered' && x.detail.entry_id === entry.entry_id));
    const f = await call(A, 'file', { fileId: fileA });
    assert.equal(f.payments.versions.length, 1, 'the file comes with its company\'s entries');
  });
  await test('another file of the same company sees the entry; the Signed score through the server stores the version it counted', async () => {
    const second = (await call(A, 'openFile', { ticker: 'MCD' })).file_id;
    assert.equal((await call(A, 'file', { fileId: second })).payments.versions.length, 1);
    await call(A, 'signScore', { fileId: second, by: 'Jane' });
    const signed = db._files.get(second).record.signedScore;
    assert.deepEqual(signed.paymentEntries, [{ entry_id: entry.entry_id, version: 1 }]);
    assert.ok(signed.score.total <= 25, 'the credit-related default caps the Signed score');
  });
  await test('edit and removal add versions; earlier rows never change', async () => {
    const before = JSON.stringify(db._payments.filter((p) => p.entry_id === entry.entry_id));
    await assert.rejects(call(A, 'editPayment', { fileId: fileA, entryId: entry.entry_id, entry: { observedAt: day(3), daysPastDue: 120, nature: 'dispute' } }), /type a one-line reason/);   // QA Q4
    await call(A, 'editPayment', { fileId: fileA, entryId: entry.entry_id, entry: { observedAt: day(3), daysPastDue: 120, nature: 'dispute' }, reason: 'the customer disputes the invoice' });
    await assert.rejects(call(A, 'removePayment', { fileId: fileA, entryId: entry.entry_id }), /reason/);
    await call(A, 'removePayment', { fileId: fileA, entryId: entry.entry_id, reason: 'Wrong company' });
    const rows = db._payments.filter((p) => p.entry_id === entry.entry_id);
    assert.deepEqual(rows.map((r) => r.version), [1, 2, 3]);
    assert.equal(JSON.stringify(rows.slice(0, 1)), before, 'version 1 unchanged');
    assert.equal(rows[2].entry.state, 'removed');
  });
  await test('another organisation never reads or writes them; its own file of the same company starts empty', async () => {
    await assert.rejects(call(B, 'enterPayment', { fileId: fileA, entry: { observedAt: day(1), daysBeyondTerms: 5 }, reason: 'as observed' }), (e) => e.status === 404);
    await assert.rejects(call(B, 'editPayment', { fileId: fileA, entryId: entry.entry_id, entry: { observedAt: day(1), daysBeyondTerms: 5 } }), (e) => e.status === 404);
    const fb = (await call(B, 'openFile', { ticker: 'MCD' })).file_id;
    assert.equal((await call(B, 'file', { fileId: fb })).payments.versions.length, 0);
  });
  await test('a requester can neither read nor write payment experience', async () => {
    db._share(fileA, R, 'customer');
    const v = await call(R, 'file', { fileId: fileA });
    assert.ok(v.view && !('payments' in v), 'the requester view holds no payment entries');
    await assert.rejects(call(R, 'enterPayment', { fileId: fileA, entry: { observedAt: day(1), daysBeyondTerms: 5 }, reason: 'as observed' }), (e) => e.status === 403);
  });
  await test('a version written twice (a concurrent edit) is refused, never merged', async () => {
    const v = db._payments.find((p) => p.entry_id === entry.entry_id).entry;
    await assert.rejects(db.commit('org-a', A.id, { action: 'payment entry', payments: [{ key: '0000063908', versions: [v] }] }), (e) => e.status === 409);
  });
}

// ---------- AI summary (docs/ai-summary-plan-2026-10.md), with a fake Claude client ----------
out('\nserver contract: AI summary\n');
{
  const { createSummarizer } = await import('./aiSummary.js');
  const { createAi } = await import('./ai.js');
  const sdb = createMemoryDb();
  const U = { id: 'user-s', email: 's@test.example' }, Q = { id: 'req-s', email: 'q@test.example' };
  sdb._addOrg('org-s', 'Summary org'); sdb._addMember('org-s', U.id);
  const calls = [];
  let mode = 'good';
  const fake = { beta: { messages: { create: async (params) => {
    calls.push(params);
    const { findings } = JSON.parse(params.messages[0].content);
    if (mode === 'refusal') return { stop_reason: 'refusal', stop_details: { category: null }, content: [], usage: {} };
    // notes written straight from the findings (as a correct model writes them); 'wrong' changes one number
    const notes = findings.slice(0, 8).map((f) => ({ section: f.section, finding: f.id,
      text: f.ranking ? `By points lost, ${f.facts[0]}.` : f.facts.length && /up to/.test(f.facts[0]) ? `${f.title}: ${f.facts[0]}.` : `${f.title}.`, sources: f.rows }));
    while (notes.length < 4) notes.push({ ...notes[notes.length - 1], text: 'See the rows of this finding.' });
    if (mode === 'wrong') { const k = notes.findIndex((x) => /lost [\d.]+ (?:of|points)/.test(x.text)); notes[k].text = notes[k].text.replace(/lost [\d.]+/, 'lost 65'); }
    const output = { notes };
    return { stop_reason: 'end_turn', model: 'claude-opus-5-5', content: [{ type: 'text', text: JSON.stringify(output) }], usage: { input_tokens: 3000, output_tokens: 400 } };
  } } } };
  const mk = (env) => createFileService({ db: sdb, summarizer: createSummarizer(env, { ai: createAi(env, { client: fake, db: sdb }) }), secStatements: async () => ({ statements: structuredClone(MCD), fetchedAt: '2026-10-12T08:00:00.000Z', origin: 'sec' }) });
  const off = createFileService({ db: sdb, secStatements: async () => ({ statements: structuredClone(MCD), fetchedAt: '2026-10-12T08:00:00.000Z', origin: 'sec' }) });
  const on = mk({ FILE_AI: 'on', FILE_AI_SUMMARY: 'on' });
  const keyOnly = mk({});
  const aiOff = mk({ FILE_AI_SUMMARY: 'on' });   // the one AI switch off: no summary even with FILE_AI_SUMMARY=on
  const scall = (svc2, user, op, args) => svc2.handle({ user, op, args });
  for (const u of [U, Q]) await scall(on, u, 'acceptBetaTerms', { version: BETA_TERMS_VERSION });
  const { file_id } = await scall(on, U, 'openFile', { ticker: 'MCD' });

  await test('switched off (no key, the key without FILE_AI_SUMMARY=on, or FILE_AI off): whoami says so, writeSummary is refused, no call', async () => {
    assert.equal((await scall(off, U, 'whoami')).aiSummary.enabled, false);
    assert.equal((await scall(keyOnly, U, 'whoami')).aiSummary.enabled, false);
    assert.equal((await scall(aiOff, U, 'whoami')).aiSummary.enabled, false);
    assert.equal((await scall(aiOff, U, 'whoami')).ai.enabled, false);
    await assert.rejects(scall(aiOff, U, 'writeSummary', { fileId: file_id }), (e) => e.code === 'ai-summary-off');
    await assert.rejects(scall(off, U, 'writeSummary', { fileId: file_id }), (e) => e.status === 409 && e.code === 'ai-summary-off');
    await assert.rejects(scall(keyOnly, U, 'writeSummary', { fileId: file_id }), (e) => e.code === 'ai-summary-off');
    assert.equal(calls.length, 0);
    assert.equal((await scall(on, U, 'whoami')).aiSummary.enabled, true);
  });
  await test('written once after scoring: shown when the fact check passes, stored with model, prompt version and input hash; audited; the score is untouched', async () => {
    const before = JSON.stringify((await sdb.getFile(file_id)).record.baseScore);
    const r = await scall(on, U, 'writeSummary', { fileId: file_id });
    const s = r.records[0].aiSummary;
    assert.equal(s.state, 'shown'); assert.ok(s.notes.length >= 4); assert.equal(s.model, 'claude-opus-5-5'); assert.equal(s.promptVersion, 'ai-summary-4');
    assert.ok(s.findings.length && s.findings.every((f) => f.id && f.rule && f.section), 'the findings it was written from are stored');
    assert.match(s.inputHash, /^[0-9a-f]{64}$/); assert.equal(s.mode, 'auto'); assert.equal(s.check.pass, true);
    assert.ok(Object.keys(s.sourceLabels).length > 0);
    assert.equal(JSON.stringify((await sdb.getFile(file_id)).record.baseScore), before, 'the Filed score never changes');
    assert.ok(sdb._audit.some((a) => a.action === 'ai summary written' && a.file_id === file_id));
    const logged = sdb._aiCalls.at(-1);
    assert.deepEqual({ org: logged.org_id, user: logged.user_id, purpose: logged.purpose, model: logged.model, inTok: logged.input_tokens, outTok: logged.output_tokens, cost: logged.cost_usd, counts: logged.counts_document },
      { org: 'org-s', user: U.id, purpose: 'review-notes', model: 'claude-opus-5-5', inTok: 3000, outTok: 400, cost: 0.025, counts: false }, 'the call is logged for the organisation with its tokens and cost');
    const p = calls.at(-1);
    assert.equal(p.model, 'claude-opus-5-5'); assert.equal(p.fallbacks, 'default'); assert.deepEqual(p.betas, ['server-side-fallback-2026-07-01']);
    assert.equal(p.output_config.effort, 'low'); assert.equal(p.output_config.format.type, 'json_schema');
    const sentBody = JSON.parse(p.messages[0].content);
    assert.ok(sentBody.rows.every((x) => Object.keys(x).join() === 'key,label,value'), 'only key, label, value are sent');
    assert.ok(sentBody.findings.length && sentBody.findings.every((f) => f.id && f.section && Array.isArray(f.rows)), 'the findings are sent');
  });
  await test('never rewritten silently: asking again without "again" returns nothing new and makes no call', async () => {
    const n = calls.length;
    const r = await scall(on, U, 'writeSummary', { fileId: file_id });
    assert.deepEqual(r.records, []); assert.equal(calls.length, n);
  });
  await test('a summary that fails the fact check is not shown; the problems are logged (no text in the audit)', async () => {
    mode = 'wrong';
    const s = (await scall(on, U, 'writeSummary', { fileId: file_id, again: true })).records[0].aiSummary;
    assert.equal(s.state, 'failed'); assert.equal(s.notes, undefined); assert.ok(s.rejected);
    const a = sdb._audit.filter((x) => x.action === 'ai summary check failed').at(-1);
    assert.ok(a.detail.problems.some((x) => /^number: 65 /.test(x)), JSON.stringify(a.detail));
    assert.ok(a.detail.problems.every((x) => !x.includes('"')), 'no summary text in the audit');
    const rec = (await sdb.getFile(file_id)).record;
    assert.equal(rec.aiSummaries.length, 1, 'the earlier summary is kept');
  });
  await test('a refusal or API error: no summary, the error is stored and logged', async () => {
    mode = 'refusal';
    const s = (await scall(on, U, 'writeSummary', { fileId: file_id, again: true })).records[0].aiSummary;
    assert.equal(s.state, 'error'); assert.equal(s.error, 'refusal');
    assert.ok(sdb._audit.some((x) => x.action === 'ai summary error' && x.detail.error === 'refusal'));
    mode = 'good';
  });
  await test('"Write again" is limited to 5 per file per day', async () => {
    let n = 2;   // two "again" so far today
    while (n < 5) { await scall(on, U, 'writeSummary', { fileId: file_id, again: true }); n++; }
    await assert.rejects(scall(on, U, 'writeSummary', { fileId: file_id, again: true }), (e) => e.status === 429 && e.code === 'ai-summary-limit');
  });
  await test('200 per organisation per day: refused once the organisation has written that many', async () => {
    const realCount = sdb.countAudit;
    sdb.countAudit = async (org, action) => (action === 'ai summary written' ? 200 : 0);
    try {
      const { file_id: other } = await scall(on, U, 'openFile', { ticker: 'MCD' });
      await assert.rejects(scall(on, U, 'writeSummary', { fileId: other }), (e) => e.status === 429 && /organisation/.test(e.message));
    } finally { sdb.countAudit = realCount; }
  });
  await test('requesters never write or see summaries; the signed score keeps a reference to the summary shown', async () => {
    await assert.rejects(scall(on, Q, 'writeSummary', { fileId: file_id }), (e) => e.status === 403 || e.status === 404);
    const rec = (await sdb.getFile(file_id)).record;
    assert.equal('aiSummary' in requesterView(rec, Q.email), false);
    const shown = rec.aiSummary;
    assert.equal(shown.state, 'shown');
    const signed = (await scall(on, U, 'signScore', { fileId: file_id, by: 'S' })).records.find((x) => x.file_id === file_id).signedScore;
    assert.deepEqual(signed.aiSummaryRef, { generatedAt: shown.generatedAt, inputHash: shown.inputHash, model: shown.model, promptVersion: shown.promptVersion });
  });
  await test('payment entries reach the model as structured fields only, never the typed note', async () => {
    await scall(on, U, 'enterPayment', { fileId: file_id, entry: { observedAt: '2026-09-30', daysBeyondTerms: 12, note: 'PRIVATE NOTE: chased them twice' }, reason: 'as observed' });
    await scall(on, U, 'writeSummary', { fileId: file_id, again: true }).catch(() => {});   // may hit the per-file limit
    const { file_id: f2 } = await scall(on, U, 'openFile', { ticker: 'MCD' });
    await scall(on, U, 'writeSummary', { fileId: f2 });
    const sent = calls.at(-1).messages[0].content;
    assert.ok(/12 days beyond terms/.test(sent), 'the entry is sent');
    assert.ok(!/PRIVATE NOTE|chased/.test(sent), 'the note is not');
  });
}

out('\nserver contract: second-person approval (Workstream 4 step 5)\n');
{
  const { configureGovernance } = await import('../src/lib/governance.js');
  configureGovernance({ undocumentedLimit: true, approval: true });   // the rule itself: switched on for these tests (off in the beta)
  const adb = createMemoryDb();
  // WMT with two earlier profitable years on file (so the profit ceilings do not hold it at 69): Filed in Strong, and a
  // documented cash correction lifts the Signed score into Very strong by more than 10 points. MCD served until revision 61
  // (Restaurants' weights put its Filed score at 69, in Adequate, so it crossed another boundary; owner, 2026-10-23)
  const fxW = JSON.parse(fs.readFileSync(new URL('../statements/fixtures/WMT.json', import.meta.url), 'utf8'));
  const WMT = fromCompanyFacts(fxW.companyfacts, { submissions: fxW.submissions, ticker: 'WMT', fetchedAt: '2026-10-12T08:00:00.000Z' });
  const withHistory = () => ({ ...structuredClone(WMT), history: [{ periodEnd: '2024-12-31', operatingIncome: 11e9, operatingCashFlow: 9e9 }, { periodEnd: '2023-12-31', operatingIncome: 11e9, operatingCashFlow: 9e9 }] });
  const asvc = createFileService({ db: adb, evidence: { enabled: true }, filingExists: async () => true, secStatements: async () => ({ statements: withHistory(), fetchedAt: '2026-10-12T08:00:00.000Z', origin: 'sec' }) });
  const S = { id: 'ap-signer', email: 'signer@test.example' }, E = { id: 'ap-entrant', email: 'entrant@test.example' };
  const AP = { id: 'ap-only', email: 'approver@test.example' }, V = { id: 'ap-user', email: 'colleague@test.example' }, O = { id: 'ap-other', email: 'other@test.example' };
  adb._addOrg('org-ap', 'Approval org'); adb._addMember('org-ap', S.id); adb._addMember('org-ap', E.id, { canApprove: true });
  adb._addMember('org-ap', AP.id, { role: 'approver', canApprove: true }); adb._addMember('org-ap', V.id);
  adb._addOrg('org-ap2', 'Other org'); adb._addMember('org-ap2', O.id, { role: 'approver', canApprove: true });
  const acall = (user, op, args) => asvc.handle({ user, op, args });
  for (const u of [S, E, AP, V, O]) await acall(u, 'acceptBetaTerms', { version: BETA_TERMS_VERSION });
  let fid;
  const docs = [{ kind: 'filing', accession: WMT.period.accession, pageRef: 'p. 52' }];
  await test('an approver-only seat reads the organisation\'s files and changes nothing; whoami says who may approve', async () => {
    fid = (await acall(S, 'openFile', { ticker: 'WMT' })).file_id;
    assert.equal(adb._files.get(fid).record.baseScore.total, 72, 'Filed: Strong');   // revision 115 (70 in revisions 99-114, 71 until revision 98)
    const who = await acall(AP, 'whoami');
    assert.equal(who.role, 'approver'); assert.equal(who.canApprove, true);
    assert.equal((await acall(S, 'whoami')).canApprove, false);
    assert.equal((await acall(E, 'whoami')).canApprove, true, 'a user with approval rights');
    assert.ok((await acall(AP, 'state')).records.some((r) => r.file_id === fid), 'reads the files');
    assert.ok((await acall(AP, 'file', { fileId: fid })).record);
    for (const [op, args] of [['openFile', { ticker: 'WMT' }], ['enter', { fileId: fid, args: { reason: 'as observed', input: 'additional', items: [{ field: 'obligations.next12Months', type: 'settlement', amount: 1e9 }] } }], ['signScore', { fileId: fid }], ['deleteFile', { fileId: fid }],
      ['evidenceUploadUrl', { fileId: fid, name: 'a.pdf', mediaType: 'application/pdf', bytes: 10 }]]) {
      await assert.rejects(acall(AP, op, args), (e) => e.status === 403, `${op} refused`);
    }
  });
  await test('a Signed score 10 or more above the Filed score, or in a higher label, waits for a second approval; its headline is the highest score that needs none', async () => {
    const filedCash = adb._files.get(fid).record.statements.balance.cashAndCashEquivalents;
    await acall(E, 'enter', { fileId: fid, args: { input: 'correction', corrections: [{ field: 'balance.cashAndCashEquivalents', value: filedCash * 10 }], reason: 'cash per the bank letter', documents: docs } });
    await acall(S, 'signScore', { fileId: fid });
    const rec = adb._files.get(fid).record;
    assert.equal(rec.signedScore.score.total, 92, 'documented: counted in full');   // revision 99 (93 until revision 98)
    const st = C.approvalStatus(rec);
    assert.deepEqual([st.state, st.headline, st.uplift, st.byPoints, st.byLabel, st.fromLabel, st.toLabel], ['awaiting', 81, 20, true, true, 'Strong', 'Very strong']);   // revision 115 (79 and 22 in revisions 99-114)
  });
  await test('nobody approves their own signature or entries; a user without approval rights and another organisation are refused', async () => {
    await assert.rejects(acall(S, 'decideApproval', { fileId: fid, decision: 'approve' }), (e) => e.status === 403, 'the signer has no approval rights');
    await assert.rejects(acall(V, 'decideApproval', { fileId: fid, decision: 'approve' }), (e) => e.status === 403, 'a user without approval rights');
    await assert.rejects(acall(E, 'decideApproval', { fileId: fid, decision: 'approve' }), (e) => /entered or decided an entry that raises it/.test(e.message), 'the entrant, though an approver');
    await assert.rejects(acall(O, 'decideApproval', { fileId: fid, decision: 'approve' }), (e) => e.status === 404, 'another organisation');
    await assert.rejects(acall(AP, 'decideApproval', { fileId: fid, decision: 'reject' }), (e) => /reason/.test(e.message), 'a rejection needs a reason');
    assert.equal(C.approvalStatus(adb._files.get(fid).record).state, 'awaiting', 'nothing recorded');
  });
  await test('an approval is recorded on the record with its file version and audit row in one save; a new signature needs a new one', async () => {
    const versions = adb._versions.filter((v) => v.file_id === fid).length;
    await acall(AP, 'decideApproval', { fileId: fid, decision: 'approve' });
    let rec = adb._files.get(fid).record;
    const st = C.approvalStatus(rec);
    assert.deepEqual([st.state, st.headline, st.decision.by, st.decision.byUserId], ['approved', 92, AP.email, AP.id]);
    assert.equal(adb._versions.filter((v) => v.file_id === fid).length, versions + 1);
    assert.ok(adb._audit.some((a) => a.file_id === fid && a.action === 'approved' && a.user_id === AP.id));
    await assert.rejects(acall(AP, 'decideApproval', { fileId: fid, decision: 'approve' }), /already approved/);
    await acall(S, 'enter', { fileId: fid, args: { reason: 'as observed', input: 'additional', items: [{ field: 'obligations.next12Months', type: 'settlement', amount: 1e8 }] } });
    await acall(S, 'signScore', { fileId: fid });
    rec = adb._files.get(fid).record;
    assert.equal(C.approvalStatus(rec).state, 'awaiting', 'the new signature waits again');
    await acall(AP, 'decideApproval', { fileId: fid, decision: 'reject', reason: 'the bank letter is not dated' });
    const r = C.approvalStatus(adb._files.get(fid).record);
    assert.deepEqual([r.state, r.headline < r.signed, r.decision.reason], ['rejected', true, 'the bank letter is not dated']);
    assert.ok(adb._audit.some((a) => a.file_id === fid && a.action === 'approval rejected'));
  });
}

(await import('../src/lib/governance.js')).configureGovernance({});   // back to the beta's settings
out('\nserver: the beta governance settings (owner, 2026-10-22)\n');
{
  const g = await import('../src/lib/governance.js');
  const gdb = createMemoryDb(); gdb._addOrg('org-g', 'G'); const GU = { id: 'g-user', email: 'g@test.example' }; gdb._addMember('org-g', GU.id);
  const svc = createFileService({ db: gdb, secStatements: async () => { throw new Error('not used'); } });
  await test('whoami carries the settings, so the browser shows the same scores: both off by default, each on with its own setting', async () => {
    assert.deepEqual((await svc.handle({ user: GU, op: 'whoami' })).governance, { undocumentedLimit: false, approval: false });
    g.configureGovernance(g.governanceFromEnv({ FILE_UNDOCUMENTED_LIMIT: 'on', FILE_SECOND_APPROVAL: 'on' }));
    assert.deepEqual((await svc.handle({ user: GU, op: 'whoami' })).governance, { undocumentedLimit: true, approval: true });
    g.configureGovernance({});
  });
}
out('\nserver contract: the upload route (Workstream 3 release 1)\n');
{
  const udb = createMemoryDb();
  const on = createFileService({ db: udb, uploads: { enabled: true, orgs: ['org-up', 'org-up2'] }, secStatements: async () => { throw new Error('no SEC request on the upload route'); } });
  const off = createFileService({ db: udb, secStatements: async () => { throw new Error('not used'); } });
  const U = { id: 'up-user', email: 'uploader@test.example' }, W = { id: 'up-other', email: 'other-org@test.example' };
  udb._addOrg('org-up', 'Upload org'); udb._addMember('org-up', U.id);
  udb._addOrg('org-up2', 'Other upload org'); udb._addMember('org-up2', W.id);
  const ucall = (user, op, args, svc = on) => svc.handle({ user, op, args });
  for (const u of [U, W]) await ucall(u, 'acceptBetaTerms', { version: BETA_TERMS_VERSION });
  const XLSX = fs.readFileSync(new URL('../statements/fixtures/upload-xlsx/filled-keen.xlsx', import.meta.url));
  const put = async (user, buf, name = 'keen.xlsx') => {
    const u = await ucall(user, 'statementUploadUrl', { name, bytes: buf.length });
    udb._upload(u.token, buf);
    return u.uploadId;
  };
  let first, company;
  await test('off unless FILE_UPLOADS=on; whoami says so', async () => {
    await assert.rejects(ucall(U, 'statementUploadUrl', { name: 'keen.xlsx', bytes: 10 }, off), (e) => e.status === 409 && e.code === 'uploads-off');
    assert.equal((await ucall(U, 'whoami', {}, off)).uploads.enabled, false);
    assert.equal((await ucall(U, 'whoami')).uploads.enabled, true);
  });
  await test('on only for the organisations in FILE_UPLOADS_ORGS: everyone else sees "not switched on"; no list, no organisation', async () => {
    const sec = async () => { throw new Error('not used'); };
    const listed = createFileService({ db: udb, uploads: { enabled: true, orgs: ['ORG-UP'] }, secStatements: sec });
    assert.equal((await ucall(U, 'whoami', {}, listed)).uploads.enabled, true, 'listed (case does not matter)');
    assert.equal((await ucall(W, 'whoami', {}, listed)).uploads.enabled, false, 'not listed');
    for (const op of [['statementUploadUrl', { name: 'keen.xlsx', bytes: 10 }], ['readStatementUpload', { uploadId: '00000000-0000-4000-8000-000000000000' }], ['openStatementUpload', { uploadId: '00000000-0000-4000-8000-000000000000', company: { name: 'X' } }]]) {
      await assert.rejects(ucall(W, op[0], op[1], listed), (e) => e.status === 409 && e.code === 'uploads-off', `${op[0]} refused outside the list`);
    }
    const u = await ucall(U, 'statementUploadUrl', { name: 'keen.xlsx', bytes: 10 }, listed);
    assert.ok(u.uploadId, 'a listed organisation gets its upload URL');
    for (const [uploads, why] of [[{ enabled: true }, 'no list'], [{ enabled: true, orgs: [] }, 'an empty list'], [{ enabled: false, orgs: ['org-up'] }, 'FILE_UPLOADS not on']]) {
      const svc = createFileService({ db: udb, uploads, secStatements: sec });
      assert.equal((await ucall(U, 'whoami', {}, svc)).uploads.enabled, false, why);
      await assert.rejects(ucall(U, 'statementUploadUrl', { name: 'keen.xlsx', bytes: 10 }, svc), (e) => e.code === 'uploads-off', why);
    }
    const R = { id: 'up-requester', email: 'requester@test.example' };
    assert.equal((await ucall(R, 'whoami', {}, listed)).uploads.enabled, false, 'no organisation, no uploads');
  });
  await test('fails closed: FILE_UPLOADS=on with FILE_UPLOADS_ORGS empty, missing or unparseable gives no organisation uploads', async () => {
    const sec = async () => { throw new Error('not used'); };
    for (const [env, why] of [[{ FILE_UPLOADS: 'on', FILE_UPLOADS_ORGS: '' }, 'empty'], [{ FILE_UPLOADS: 'on' }, 'missing'], [{ FILE_UPLOADS: 'on', FILE_UPLOADS_ORGS: '   ' }, 'blank'],
      [{ FILE_UPLOADS: 'on', FILE_UPLOADS_ORGS: 'org-up, Upload org, *, all, 3f1c2b9e-0d4a' }, 'unparseable']]) {
      const svc = createFileService({ db: udb, uploads: { enabled: uploadsEnabled(env), orgs: uploadOrgs(env) }, secStatements: sec });
      for (const user of [U, W]) {
        assert.equal((await ucall(user, 'whoami', {}, svc)).uploads.enabled, false, `${why}: whoami off`);
        await assert.rejects(ucall(user, 'statementUploadUrl', { name: 'keen.xlsx', bytes: 10 }, svc), (e) => e.status === 409 && e.code === 'uploads-off', `${why}: refused`);
      }
    }
  });
  await test('FILE_UPLOADS_ORGS: ids separated by commas or spaces, lowercased, de-duplicated; anything else ignored; unset is empty', () => {
    const a = '3f1c2b9e-0d4a-4c1e-9b7a-1a2b3c4d5e6f', b = '0a0b0c0d-1e1f-4a2b-8c3d-4e5f60718293';
    assert.deepEqual(uploadOrgs({ FILE_UPLOADS_ORGS: ` ${a.toUpperCase()}, ${b}\n${a} ; not-an-id ` }), [a, b]);
    assert.deepEqual(uploadOrgs({}), []);
    assert.deepEqual(uploadOrgs({ FILE_UPLOADS_ORGS: '' }), []);
    assert.deepEqual(uploadOrgs({ FILE_UPLOADS_ORGS: 'Keen Ltd' }), [], 'an organisation name is not an id');
  });
  await test('a workbook is uploaded to a signed URL, read back and recorded once (append-only, hashed); the checks and the score come back as a preview', async () => {
    first = await put(U, XLSX);
    const r = await ucall(U, 'readStatementUpload', { uploadId: first, name: 'keen.xlsx' });
    const row = udb._statementUploads.find((x) => x.upload_id === first);
    // the expected preview score from the engine on the same workbook and upload time (no typed score: it moves with each revision)
    const expected = scoreUpload(templateFromWorkbook(readWorkbook(XLSX)).template, { uploadedAt: row.uploaded_at, by: U.email });
    assert.equal(expected.outcome, 'scored');
    assert.deepEqual([r.outcome, r.score.total, r.companyName, r.periodEnd, r.companies.length], ['scored', expected.score.total, 'Example Supply Co. (synthetic)', '2025-12-31', 0]);
    assert.equal(row.storage_path, `org-up/uploads/${first}`);
    assert.match(row.sha256, /^[0-9a-f]{64}$/);
    assert.equal(row.original_name, 'keen.xlsx');
    await ucall(U, 'readStatementUpload', { uploadId: first });
    assert.equal(udb._statementUploads.filter((x) => x.upload_id === first).length, 1, 'recorded once');
    assert.ok(udb._audit.some((a) => a.action === 'statements uploaded' && a.detail.upload_id === first && !JSON.stringify(a.detail).includes('Example')), 'audited by id only');
    assert.equal(udb._files.size, 0, 'a read opens no file');
  });
  await test('anything but an xlsx workbook is refused and deleted; other names and sizes are refused before the upload', async () => {
    const html = await put(U, Buffer.from('<html><script>alert(1)</script></html>'), 'keen.xlsx');
    await assert.rejects(ucall(U, 'readStatementUpload', { uploadId: html }), (e) => e.status === 400 && /not an Excel workbook/.test(e.message));
    assert.equal(udb._objects.has(`org-up/uploads/${html}`), false, 'deleted');
    assert.equal(udb._statementUploads.some((x) => x.upload_id === html), false);
    await assert.rejects(ucall(U, 'statementUploadUrl', { name: 'keen.pdf', bytes: 10 }), (e) => e.status === 400);
    await assert.rejects(ucall(U, 'statementUploadUrl', { name: 'keen.xlsx', bytes: 6 * 1024 * 1024 }), (e) => e.status === 400);
  });
  await test('opening creates the organisation\'s company (PRIVATE:<id>, shown by its name) and its file through file_commit; no SEC request', async () => {
    const r = await ucall(U, 'openStatementUpload', { uploadId: first, company: { name: 'Example Supply Co.' } });
    company = r.company;
    const rec = udb._files.get(r.file_id).record;
    assert.equal(rec.ticker, `PRIVATE:${company.id}`);
    assert.match(r.file_id, /^file_PRIVATE-[0-9a-f]{8}_/);
    assert.deepEqual([rec.statementSource, rec.display.companyName, rec.privateCompany.name, rec.baseScore.total, rec.upload.uploadId], ['upload', 'Example Supply Co.', 'Example Supply Co.', 65, first]);
    assert.equal(udb._files.get(r.file_id).org_id, 'org-up');
    assert.ok(udb._versions.some((v) => v.file_id === r.file_id) && udb._audit.some((a) => a.file_id === r.file_id && /open file \(upload\)/.test(a.action)));
  });
  await test('the duplicate check: a new company whose name closely matches asks "Is this the same company?"; choosing it from the list adds a file to it', async () => {
    const second = await put(U, XLSX);
    const read = await ucall(U, 'readStatementUpload', { uploadId: second });
    assert.deepEqual(read.companies.map((c) => c.id), [company.id]);
    assert.deepEqual(read.similar.map((c) => c.id), [company.id], 'the workbook\'s own name matches');
    await assert.rejects(ucall(U, 'openStatementUpload', { uploadId: second, company: { name: 'EXAMPLE SUPPLY COMPANY' } }), (e) => e.status === 409 && e.code === 'same-company' && e.detail.similar[0].id === company.id);
    const same = await ucall(U, 'openStatementUpload', { uploadId: second, company: { id: company.id } });
    assert.equal(udb._files.get(same.file_id).record.ticker, `PRIVATE:${company.id}`);
    const third = await put(U, XLSX);
    const other = await ucall(U, 'openStatementUpload', { uploadId: third, company: { name: 'Example Supply West', sameAsNone: true } });
    assert.notEqual(other.company.id, company.id, 'a different company when the user says so');
  });
  await test('companies are private to their organisation: another organisation neither lists nor uses them, nor reads the upload', async () => {
    const w = await put(W, XLSX);
    const read = await ucall(W, 'readStatementUpload', { uploadId: w });
    assert.deepEqual(read.companies, [], 'its own list is empty');
    assert.deepEqual(read.similar, []);
    await assert.rejects(ucall(W, 'openStatementUpload', { uploadId: w, company: { id: company.id } }), (e) => e.status === 404);
    await assert.rejects(ucall(W, 'readStatementUpload', { uploadId: first }), (e) => e.status === 404, 'another organisation\'s upload is not there');
    const mine = await ucall(W, 'openStatementUpload', { uploadId: w, company: { name: 'Example Supply Co.' } });
    assert.notEqual(mine.company.id, company.id, 'the same name in another organisation is another company');
  });
  await test('no file is opened by a PRIVATE: ticker through openFile', async () => {
    await assert.rejects(ucall(U, 'openFile', { ticker: `PRIVATE:${company.id}` }), (e) => e.status === 400 && e.code === 'private-company');
  });
}

// ---------- documents in any format (build PR 5): the upload, the reading, the review, the file ----------
out('\nserver contract: documents (the any-format reader)\n');
{
  const { createAi } = await import('./ai.js');
  const { INDUSTRY_CHOICES } = await import('../statements/sic.js');
  const { detectIndustry } = await import('../scoring-engine/index.js');
  const ddb = createMemoryDb();
  const PDFB = fs.readFileSync(new URL('../statements/fixtures/documents/aapl-20250927.pdf', import.meta.url));
  const REC = JSON.parse(fs.readFileSync(new URL('./documentRead/fixtures/aapl-reading-step0-r2.json', import.meta.url), 'utf8'));
  const sent = [];
  const answer = (p) => { sent.push(p); return { model: 'claude-opus-5-5', stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({ ...REC.output, notesWanted: [] }) }], usage: REC.usage }; };
  const client = { messages: { create: async (p) => answer(p), stream: (p) => ({ finalMessage: async () => answer(p) }) } };
  const ORG = '33333333-3333-4333-8333-333333333333', ORG2 = '44444444-4444-4444-8444-444444444444';
  const ai = createAi({ FILE_AI: 'on' }, { db: ddb, client });
  const sec = async () => { throw new Error('no SEC request for a document'); };
  const mk = (documents, aiX = ai) => createFileService({ db: ddb, ai: aiX, uploads: { enabled: true, orgs: [ORG, ORG2] }, documents, secStatements: sec });
  const on = mk({ enabled: true, confirmAllOrgs: [ORG] });
  const D = { id: 'doc-user', email: 'doc@test.example' }, E = { id: 'doc-other', email: 'doc2@test.example' };
  ddb._addOrg(ORG, 'Document org'); ddb._addMember(ORG, D.id);
  ddb._addOrg(ORG2, 'Second org'); ddb._addMember(ORG2, E.id);
  const dcall = (user, op, args, svc = on) => svc.handle({ user, op, args });
  for (const u of [D, E]) await dcall(u, 'acceptBetaTerms', { version: BETA_TERMS_VERSION });
  const put = async (user, buf, name = 'aapl-10k.pdf', svc = on) => { const u = await dcall(user, 'documentUploadUrl', { name, bytes: buf.length }, svc); ddb._upload(u.token, buf); return u.uploadId; };
  const who = { relationship: 'supplier', source: 'public-filing' };
  const choice = INDUSTRY_CHOICES.find((c) => c.sector === 'Technology' && !c.refused) ?? INDUSTRY_CHOICES.find((c) => !c.refused && detectIndustry(c.sector, c.industry) === 'technology');
  const answers = { industry: { choice: choice.id }, basis: 'audited', takesDeposits: false, yearsOfAccounts: 10, bankruptcy: { answer: 'unknown' } };
  let up, read;
  await test('off unless uploads, FILE_PDF_READ and AI are all on for the organisation; whoami says so', async () => {
    for (const svc of [mk({ enabled: false }), mk({ enabled: true }, createAi({}, { db: ddb, client }))]) {
      assert.equal((await dcall(D, 'whoami', {}, svc)).documents.enabled, false);
      await assert.rejects(dcall(D, 'documentUploadUrl', { name: 'a.pdf', bytes: 10 }, svc), (e) => e.status === 409 && e.code === 'documents-off');
    }
    const w = await dcall(D, 'whoami');
    assert.deepEqual(w.documents, { enabled: true, confirmAll: true });
    assert.deepEqual((await dcall(E, 'whoami')).documents, { enabled: true, confirmAll: false }, '"Confirm all" only for the listed organisation');
  });
  await test('a PDF, a photo, a workbook, a CSV or a Word document, at most 25 MB; something else that arrives is refused and removed', async () => {
    await assert.rejects(dcall(D, 'documentUploadUrl', { name: 'statements.exe', bytes: 10 }), (e) => e.code === 'upload-refused');
    await assert.rejects(dcall(D, 'documentUploadUrl', { name: 'old.xls', bytes: 10 }), (e) => /\.xlsx or \.docx/.test(e.message));
    for (const [n, t] of [['a.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'], ['a.csv', 'text/csv'], ['a.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document']]) assert.equal((await dcall(D, 'documentUploadUrl', { name: n, bytes: 10 })).mediaType, t);
    await assert.rejects(dcall(D, 'documentUploadUrl', { name: 'a.pdf', bytes: 26 * 1024 * 1024 }), (e) => e.code === 'upload-refused');
    const id = await put(D, Buffer.from('PK\x03\x04 not a pdf'));
    await assert.rejects(dcall(D, 'readDocumentUpload', { uploadId: id, uploader: who }), (e) => e.code === 'upload-refused' && /not a PDF/.test(e.message));
    assert.equal(await ddb.statementUploadGet(ORG, id), null, 'not recorded');
  });
  await test('a photo (PNG or JPEG) is taken and read as a one-page scan; HEIC asks for a JPEG', async () => {
    await assert.rejects(dcall(D, 'documentUploadUrl', { name: 'IMG_0001.HEIC', bytes: 10 }), (e) => /JPEG/.test(e.message));
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
    const u = await dcall(D, 'documentUploadUrl', { name: 'statements.png', bytes: png.length });
    assert.equal(u.mediaType, 'image/png');
    ddb._upload(u.token, png);
    const n = sent.length;
    const r = await dcall(D, 'readDocumentUpload', { uploadId: u.uploadId, uploader: who });
    assert.equal((await ddb.statementUploadGet(ORG, u.uploadId)).media_type, 'image/png');
    assert.equal(r.pagesTotal, 1); assert.ok(sent.length - n >= 2, 'read twice, as a scan');
    sent.length = n; ddb._aiCalls.length = 0; ddb._extractions.length = 0;   // the rest of these tests count from here
  });
  await test('a CSV is read as text (no PDF sent) and stored with its type', async () => {
    const csv = Buffer.from('Apple Inc. (in millions)\nTotal net sales,416161,391035\n');
    const u = await dcall(D, 'documentUploadUrl', { name: 'statements.csv', bytes: csv.length });
    ddb._upload(u.token, csv);
    const n = sent.length;
    const r = await dcall(D, 'readDocumentUpload', { uploadId: u.uploadId, uploader: who, name: 'statements.csv' });
    assert.equal((await ddb.statementUploadGet(ORG, u.uploadId)).media_type, 'text/csv');
    assert.equal(r.pagesTotal, 1); assert.equal(sent.length, n + 1);
    assert.ok(!sent.at(-1).messages[0].content.some((c) => c.type === 'document'));
    sent.length = n; ddb._aiCalls.length = 0; ddb._extractions.length = 0;
  });
  await test('"Who is uploading?" is required with the first read', async () => {
    up = await put(D, PDFB);
    await assert.rejects(dcall(D, 'readDocumentUpload', { uploadId: up }), (e) => e.status === 400 && e.code === 'uploader');
    await assert.rejects(dcall(D, 'readDocumentUpload', { uploadId: up, uploader: { relationship: 'other', source: 'company' } }), (e) => e.code === 'uploader');
    assert.equal(sent.length, 0);
  });
  await test('the read: recorded once with who is uploading, read once, the reading stored; every line with its sources for review', async () => {
    read = await dcall(D, 'readDocumentUpload', { uploadId: up, name: 'aapl-10k.pdf', uploader: who });
    const row = await ddb.statementUploadGet(ORG, up);
    assert.deepEqual([row.kind, row.media_type, row.uploader_relationship, row.document_source], ['document', 'application/pdf', 'supplier', 'public-filing']);
    assert.equal(sent.length, 1);
    assert.equal(ddb._extractions.length, 1); assert.equal(ddb._extractions[0].sha256, row.sha256);
    const rev = read.lines['current.income.revenue'];
    assert.equal(rev.value, 416161e6); assert.equal(rev.confirm, 'bulk'); assert.ok(rev.parts[0].context.includes('416,161'), 'the printed line beside the figure');
    assert.equal(read.canConfirmAll, true); assert.equal(read.answers.companyName, 'Apple Inc.');
    assert.ok(ddb._audit.some((a) => a.action === 'document read' && a.detail.extraction_id === read.extractionId));
  });
  await test('reading again only when asked: a new reading, not counted as a new document', async () => {
    const same = await dcall(D, 'readDocumentUpload', { uploadId: up });
    assert.equal(same.extractionId, read.extractionId); assert.equal(sent.length, 1);
    const again = await dcall(D, 'readDocumentUpload', { uploadId: up, again: true });
    assert.notEqual(again.extractionId, read.extractionId); assert.equal(sent.length, 2);
    assert.deepEqual(ddb._aiCalls.map((c) => c.counts_document), [true, false]);
    read = again;
  });
  await test('no score until every line is decided: the flagged ones one by one, the rest one by one or with "Confirm all"', async () => {
    await assert.rejects(dcall(D, 'previewDocument', { extractionId: read.extractionId, answers }), (e) => e.status === 409 && e.code === 'unconfirmed' && e.detail.lines.length > 0);
    const own = Object.entries(read.lines).filter(([, l]) => (l.status === 'value' || l.status === 'none') && l.confirm === 'line').map(([id]) => id);
    assert.ok(own.includes('current.balance.currentFinanceLeaseLiabilities'), 'the part not shown needs its own decision');
    await assert.rejects(dcall(D, 'previewDocument', { extractionId: read.extractionId, answers, confirmAll: true }), (e) => e.code === 'unconfirmed' && e.detail.lines.every((x) => own.includes(x)));
  });
  const ownLines = () => Object.entries(read.lines).filter(([, l]) => (l.status === 'value' || l.status === 'none') && l.confirm === 'line').map(([id]) => id);
  const decisions = () => ({ ...Object.fromEntries(ownLines().map((id) => [id, { confirm: true }])), 'current.balance.currentFinanceLeaseLiabilities': { value: 538e6, status: 'value' } });
  await test('the preview: scored from the confirmed figures, with each correction counted', async () => {
    const p = await dcall(D, 'previewDocument', { extractionId: read.extractionId, answers, decisions: decisions(), confirmAll: true });
    assert.equal(p.outcome, 'scored', p.message); assert.ok(p.score.total > 0); assert.equal(p.corrections, 1);
  });
  await test('"Confirm all" is refused for an organisation that does not have it', async () => {
    const u2 = await put(E, PDFB);
    const r2 = await dcall(E, 'readDocumentUpload', { uploadId: u2, uploader: { relationship: 'lender', source: 'company' } });
    await assert.rejects(dcall(E, 'previewDocument', { extractionId: r2.extractionId, answers, confirmAll: true }), (e) => e.code === 'confirm-all');
    await assert.rejects(dcall(E, 'previewDocument', { extractionId: read.extractionId, answers, confirmAll: false }), (e) => e.status === 404, 'never another organisation\'s reading');
  });
  await test('opening the file: the reading it was confirmed from, who uploaded it, the answers, who confirmed it and every correction; no further AI call', async () => {
    const n = sent.length;
    const r = await dcall(D, 'openDocument', { extractionId: read.extractionId, answers, decisions: decisions(), confirmAll: true, company: { name: 'Apple Inc.' } });
    const rec = r.records[0];
    assert.equal(rec.statementSource, 'upload'); assert.match(rec.ticker, /^PRIVATE:/);
    const u = rec.upload;
    assert.deepEqual([u.kind, u.extractionId, u.uploader.relationship, u.documentSource, u.confirmedBy, u.corrections.length, u.answers.bankruptcy.answer, u.answers.goingConcern.answer],
      ['document', read.extractionId, 'supplier', 'public-filing', D.email, 1, 'unknown', 'no']);
    assert.ok(u.bulkConfirmed > 0);
    assert.equal(rec.statements.upload.notChecked.bankruptcy, true, 'question 7: bankruptcy unknown, a flag on the score');
    assert.equal(rec.statements.bankruptcyFiled ?? null, null, 'and counted as no filing');
    assert.equal(sent.length, n, 'the score comes from the confirmed figures: the document is not read again');
  });
  await test('removal on the organisation\'s request: the object and the readings\' copied text go; the upload row, hash, confirmed figures and citations stay; the file is marked; the document cannot be read or used again', async () => {
    const mine = () => ddb._extractions.filter((e) => e.upload_id === up);
    // a text PDF's reading keeps no page text (its citations are in lines); a scan's (the transcription) and a workbook's,
    // CSV's or Word document's (the text pages) do: one reading is given a transcription here, as readScan stores it
    assert.ok(mine().length >= 2 && mine().every((e) => e.page_text === null), 'a text PDF\'s readings keep no page text');
    mine()[0].page_text = { 2: ['Total assets 364,980'] };
    const kept = mine().map((e) => JSON.stringify({ lines: e.lines, template: e.template, sha256: e.sha256, pages_sent: e.pages_sent }));
    await assert.rejects(ddb.removalClearText(ORG, up), 'the text is not cleared without a recorded removal');
    await assert.rejects(on.removeDocumentUpload({ orgId: ORG, uploadId: up, reason: ' ', by: 'Keen' }), (e) => e.status === 400);
    await assert.rejects(on.removeDocumentUpload({ orgId: ORG2, uploadId: up, reason: 'asked', by: 'Keen' }), (e) => e.status === 404, 'never another organisation\'s');
    const r = await on.removeDocumentUpload({ orgId: ORG, uploadId: up, reason: 'the company asked', by: 'Keen (on the organisation\'s request)' });
    assert.equal(r.marked, 1);
    assert.equal(await ddb.storageRead(`${ORG}/uploads/${up}`), null, 'the object is deleted');
    assert.ok(await ddb.statementUploadGet(ORG, up), 'the upload row and its hash stay');
    assert.ok(ddb._extractions.some((e) => e.upload_id === up), 'the readings stay');
    assert.equal(r.textCleared, 1, 'the one reading with copied text');
    assert.ok(mine().every((e) => e.page_text === null), 'the copied text (page text, a scan\'s transcription) is cleared');
    assert.deepEqual(mine().map((e) => JSON.stringify({ lines: e.lines, template: e.template, sha256: e.sha256, pages_sent: e.pages_sent })), kept, 'the confirmed figures, citations and fingerprint stay');
    assert.ok(mine().every((e) => Object.values(e.lines).some((l) => l.parts?.some((q) => q.page))), 'page citations kept');
    const f = (await ddb.listFiles(ORG)).find((x) => x.record.upload?.uploadId === up);
    assert.ok(f.record.upload.removed?.at, 'the file says so');
    await assert.rejects(dcall(D, 'readDocumentUpload', { uploadId: up }), (e) => e.status === 410 && e.code === 'removed');
    await assert.rejects(dcall(D, 'previewDocument', { extractionId: read.extractionId, answers, decisions: decisions(), confirmAll: true }), (e) => e.status === 410);
    const again = await on.removeDocumentUpload({ orgId: ORG, uploadId: up, reason: 'the company asked', by: 'Keen' });
    assert.deepEqual([again.marked, again.textCleared], [0, 0], 'a re-run finishes, marking and clearing nothing twice');
  });
}

// ---------- document readings (20261023130000_document_reading.sql), the in-memory database's rules ----------
out('\nserver: document readings (statement_extractions)\n');
{
  const xdb = createMemoryDb();
  const up = { upload_id: 'up-1', org_id: 'org-x', storage_path: 'org-x/uploads/up-1', sha256: 'a'.repeat(64), bytes: 10, media_type: 'application/pdf', original_name: 'x.pdf', kind: 'document', uploader_relationship: 'supplier', document_source: 'company' };
  await xdb.statementUploadAdd(up);
  const ext = { extraction_id: 'ex-1', upload_id: 'up-1', org_id: 'org-x', model: 'claude-opus-5-5', prompt_version: 'reader-1', pages_total: 3, pages_sent: [1], selection: {}, template: {}, lines: {}, sha256: 'a'.repeat(64), calls: 1, usage: {} };
  await test('a reading is recorded once, for a document upload of the same organisation and SHA-256, and listed for its upload', async () => {
    await xdb.extractionAdd(ext);
    await assert.rejects(xdb.extractionAdd(ext), (e) => e.code === 'conflict');
    await assert.rejects(xdb.extractionAdd({ ...ext, extraction_id: 'ex-2', sha256: 'b'.repeat(64) }));
    await assert.rejects(xdb.extractionAdd({ ...ext, extraction_id: 'ex-3', org_id: 'org-y' }));
    assert.deepEqual((await xdb.extractionsForUpload('org-x', 'up-1')).map((e) => e.extraction_id), ['ex-1']);
    assert.equal(await xdb.extractionGet('org-y', 'ex-1'), null, 'never another organisation\'s');
  });
}

// ---------- Keen's AI usage (server/ai.js; owner, 2026-10-22) ----------
out('\nserver: AI usage (one module, one switch, the log, the monthly cap)\n');
{
  const { createAi, aiSettings, costOf, AI_DEFAULTS } = await import('./ai.js');
  const adb = createMemoryDb();
  const OWNER = '11111111-1111-4111-8111-111111111111', OTHER = '22222222-2222-4222-8222-222222222222';
  const sent = [];
  let fail = false;
  const msg = (params) => { sent.push(params); if (fail) { const e = new (class APIError extends Error {})('boom secret-request-detail'); e.status = 500; throw e; }
    return { model: params.model, stop_reason: 'end_turn', content: [{ type: 'text', text: '{}' }], usage: { input_tokens: 100000, output_tokens: 10000 } }; };
  const client = { messages: { create: async (p) => msg(p), stream: (p) => ({ finalMessage: async () => msg(p) }) }, beta: { messages: { create: async (p) => msg(p) } } };
  const env = { FILE_AI: 'on', FILE_AI_MONTHLY_DOCUMENTS: '2', FILE_AI_UNCAPPED_ORGS: `${OWNER}, not-an-id` };
  const ctxOf = (org) => ({ org: { org_id: org }, user: { id: 'u-1' } });
  const read = (ai, org, id, counts = true) => ai.call(ctxOf(org), { purpose: 'document-read', stream: true, params: { max_tokens: 10, messages: [] }, document: { id, counts } });

  await test('one switch: without FILE_AI=on no call is made by anything (and no key or no log means off too)', async () => {
    for (const e of [{}, { FILE_AI: 'off' }, { FILE_AI: 'yes' }]) {
      const ai = createAi(e, { client, db: adb });
      assert.equal(ai.on, false);
      await assert.rejects(read(ai, OTHER, 'd0'), (x) => x.status === 409 && x.code === 'ai-off');
    }
    assert.equal(createAi({ FILE_AI: 'on' }, { db: adb }).on, false, 'no key');
    assert.equal(createAi({ FILE_AI: 'on' }, { client }).on, false, 'no log');
    assert.equal(sent.length, 0);
  });
  await test('the model in one setting (FILE_AI_MODEL), the default the measured one; the price for the cost', async () => {
    assert.equal(aiSettings({}).model, AI_DEFAULTS.model);
    assert.equal(aiSettings({ FILE_AI_MODEL: ' claude-sonnet-5-5 ' }).model, 'claude-sonnet-5-5');
    assert.equal(aiSettings({ FILE_AI_MODEL: 'claude-sonnet-5-5' }).price, null, 'an unmeasured model has no price: cost logged as null');
    assert.deepEqual(aiSettings({ FILE_AI_PRICE: '4, 20' }).price, [4, 20]);
    assert.equal(costOf({ input_tokens: 100000, output_tokens: 10000 }, [5, 25]), 0.75);
    const ai = createAi({ ...env, FILE_AI_MODEL: 'claude-sonnet-5-5' }, { client, db: adb });
    await ai.call(ctxOf(OTHER), { purpose: 'review-notes', params: { max_tokens: 10, messages: [], model: 'ignored' } });
    assert.equal(sent.at(-1).model, 'claude-sonnet-5-5', 'every call uses the setting');
    assert.equal(adb._aiCalls.at(-1).cost_usd, null);
  });
  await test('every call logged per organisation: purpose, model, tokens, cost, document, outcome; never the prompt or the answer', async () => {
    const ai = createAi(env, { client, db: adb });
    await read(ai, OTHER, '33333333-3333-4333-8333-333333333333');
    const r = adb._aiCalls.at(-1);
    assert.deepEqual({ org: r.org_id, user: r.user_id, purpose: r.purpose, model: r.model, inTok: r.input_tokens, outTok: r.output_tokens, cost: r.cost_usd, doc: r.document_id, counts: r.counts_document, outcome: r.outcome },
      { org: OTHER, user: 'u-1', purpose: 'document-read', model: 'claude-opus-5-5', inTok: 100000, outTok: 10000, cost: 0.75, doc: '33333333-3333-4333-8333-333333333333', counts: true, outcome: 'end_turn' });
    assert.deepEqual(Object.keys(r).filter((k) => /prompt|message|content|text|system/.test(k)), []);
    assert.equal((await ai.usage(OTHER)).documents, 1);
  });
  await test('the monthly cap: documents read per organisation (2 here; 50 by default); a second reading of a document does not count; the owner\'s organisation uncapped', async () => {
    assert.equal(aiSettings({}).monthlyDocuments, 50);
    const ai = createAi(env, { client, db: adb });
    await read(ai, OTHER, '33333333-3333-4333-8333-333333333333', false);   // the same document again: free
    await read(ai, OTHER, '44444444-4444-4444-8444-444444444444');
    const n = sent.length;
    await assert.rejects(read(ai, OTHER, '55555555-5555-4555-8555-555555555555'), (x) => x.status === 429 && x.code === 'ai-cap' && /2 documents this month, the limit is 2/.test(x.message));
    assert.equal(sent.length, n, 'no call past the cap');
    const u = await ai.usage(OTHER);
    assert.deepEqual([u.documents, u.limit, u.remaining], [2, 2, 0]);
    for (let i = 0; i < 4; i++) await read(ai, OWNER, `6666666${i}-6666-4666-8666-666666666666`);
    assert.deepEqual([(await ai.usage(OWNER)).documents, (await ai.usage(OWNER)).limit], [4, null], 'uncapped');
  });
  await test('the cap resets each calendar month (UTC)', async () => {
    const later = createAi(env, { client, db: adb, now: () => new Date('2099-01-01T00:00:01Z') });
    assert.equal((await later.usage(OTHER)).documents, 0);
  });
  await test('fails closed: when the log cannot be read no call is made; when it cannot be written the call is refused as an error', async () => {
    const ai = createAi(env, { client, db: adb });
    const n = sent.length;
    adb._failAi = 'all';
    await assert.rejects(read(ai, OWNER, 'x'), (x) => x.code === 'ai-log');
    assert.equal(sent.length, n);
    adb._failAi = 'write';
    await assert.rejects(read(ai, OWNER, 'y'), (x) => x.code === 'ai-log');
    adb._failAi = null;
  });
  await test('an API error is logged with its class name only and rethrown (no request detail)', async () => {
    const ai = createAi(env, { client, db: adb });
    fail = true;
    await assert.rejects(read(ai, OWNER, '77777777-7777-4777-8777-777777777777'), (x) => x.status === 502 && x.code === 'ai-api' && !/secret/.test(x.message));
    fail = false;
    const r = adb._aiCalls.at(-1);
    assert.deepEqual([r.outcome, r.error, r.counts_document], ['error', 'APIError (HTTP 500)', false], 'a failed read does not count against the cap');
  });
  await test('the key stays on the server: no FILE_AI or key setting is bundled (vite.config.js SERVER_KEYS)', async () => {
    const cfg = fs.readFileSync(new URL('../vite.config.js', import.meta.url), 'utf8');
    for (const k of ['FILE_ANTHROPIC_API_KEY', 'FILE_AI', 'FILE_AI_MODEL', 'FILE_AI_MONTHLY_DOCUMENTS', 'FILE_AI_UNCAPPED_ORGS', 'FILE_AI_PRICE']) assert.ok(cfg.includes(`'${k}'`), k);
  });
}

out('\nserver contract: the demo reset (owner, 2026-10-28)\n');
{
  // WMT scored by a tester with a payment entry, a correction and a signature; the demo reset; WMT scored again. Payment
  // entries are kept per company across scores, so hiding the old rows (deleting the score, removing the entry) is not
  // enough: the removed entry still comes back with the company's next score. The reset gives the demo user a fresh demo
  // organisation instead (demo_new_organisation()), and the old rows become unreachable.
  const wfx = JSON.parse(fs.readFileSync(new URL('../statements/fixtures/WMT.json', import.meta.url), 'utf8'));
  const WMT = fromCompanyFacts(wfx.companyfacts, { submissions: wfx.submissions, ticker: 'WMT', fetchedAt: '2026-10-12T08:00:00.000Z' });
  const ddb = createMemoryDb();
  const dsvc = createFileService({ db: ddb, secStatements: async () => ({ statements: structuredClone(WMT), fetchedAt: WMT.fetchedAt, origin: 'sec' }), demo: { email: 'try@demo.example', dailyCap: 200 } });
  const DEMO = { id: 'demo-user', email: 'demo-account@test.example', sessionId: 'demo-session-1' };
  ddb._addOrg('demo-org-0', 'Keen demo', { demo: true }); ddb._addMember('demo-org-0', DEMO.id);
  const dcall = (op, args) => dsvc.handle({ user: DEMO, op, args, meta: { demoKey: demoKeyOf('try@demo.example', DEMO.sessionId) } });
  await dcall('acceptBetaTerms', { version: BETA_TERMS_VERSION });
  const tester = async () => {
    const f = await dcall('openFile', { ticker: 'WMT' });
    await dcall('enterPayment', { fileId: f.file_id, entry: { observedAt: '2026-10-01', daysPastDue: 120, nature: 'credit', note: 'a tester entry' }, reason: 'as observed' });
    await dcall('enter', { fileId: f.file_id, args: { input: 'correction', corrections: [{ field: 'balance.cashAndCashEquivalents', value: 1e9 }], reason: 'a tester correction' } });
    await dcall('signScore', { fileId: f.file_id, by: 'tester' });
    const v = await dcall('file', { fileId: f.file_id });
    assert.ok(v.record.proposals.length > 0 && v.record.signedScore && v.payments.versions.some((x) => x.state === 'active'), 'the tester\'s entry, correction and signature are there');
    return f.file_id;
  };
  const scoredAgain = async () => { const f = await dcall('openFile', { ticker: 'WMT' }); return dcall('file', { fileId: f.file_id }); };
  await test('hiding is not enough: after deleting the score and removing the payment entry, WMT scored again still brings the entry back (kept per company)', async () => {
    const old = await tester();
    const pays = (await dcall('file', { fileId: old })).payments.versions;
    for (const e of pays) await dcall('removePayment', { fileId: old, entryId: e.entry_id, reason: 'reset' });
    await dcall('deleteFile', { fileId: old });
    const again = await scoredAgain();
    assert.equal(again.record.proposals.length, 0);
    assert.equal(again.record.signedScore ?? null, null);
    assert.deepEqual(again.payments.versions.map((x) => x.state), ['active', 'removed'], 'the old entry and its removal are shown with the new score');
  });
  await test('the demo reset (a fresh demo organisation): WMT scored again shows none of the old entries, corrections, signatures or payment entries, and the old score is unreachable', async () => {
    const old = await tester();
    const before = ddb._payments.length;
    const fresh = await ddb.demoNewOrganisation(DEMO.id, 'Keen demo');
    assert.deepEqual((await ddb.whoami(DEMO)).orgs.map((o) => o.org_id), [fresh], 'one membership, in the new demo organisation');
    const again = await scoredAgain();
    assert.equal(again.record.proposals.length, 0, 'no entries or corrections');
    assert.equal(again.record.signedScore ?? null, null, 'no signature');
    assert.deepEqual(again.payments.versions, [], 'no payment entry, though entries are kept per company');
    await assert.rejects(dcall('file', { fileId: old }), (e) => e.status === 404, 'the old score is not reachable');
    assert.equal((await dcall('state')).records.filter((r) => r.file_id === old).length, 0, 'and not listed');
    assert.equal(ddb._payments.length, before, 'nothing was deleted: the old rows stay, unreachable');
    assert.equal(ddb._files.get(old).deleted_at ?? null, null, 'the old score is untouched, not even soft-deleted');
  });
  await test('the demo reset refuses an admin and a member of an organisation that is not a demo one', async () => {
    ddb._addOrg('normal-org', 'A customer'); ddb._addMember('normal-org', 'customer-user');
    await assert.rejects(ddb.demoNewOrganisation('customer-user', 'Keen demo'), (e) => e.status === 409);
    ddb._addAdmin('an-admin');
    await assert.rejects(ddb.demoNewOrganisation('an-admin', 'Keen demo'), (e) => e.status === 409);
    assert.deepEqual((await ddb.whoami({ id: 'customer-user' })).orgs.map((o) => o.org_id), ['normal-org'], 'its membership unchanged');
  });
}

out(`\n${passed} passed, ${failed} failed\n`);
if (failed) process.exit(1);
