// Tests for the cap on undocumented uplift (Workstream 4 step 4; src/lib/governance.js, fileContract.js). Run: node src/lib/governance.test.js
// Synthetic and offline only: the FMP-shaped batch fixtures, an in-memory localStorage, no network.
import assert from 'node:assert/strict';

const mem = new Map();
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, String(v)),
    removeItem: (k) => mem.delete(k),
    clear: () => mem.clear(),
    key: (i) => [...mem.keys()][i] ?? null,
    get length() { return mem.size; }
  }
});
globalThis.fetch = () => { throw new Error('network access in a test'); };

const { GOVERNANCE_RULES, undocumentedCeiling, capUndocumented, approvalNeed, configureGovernance, governanceFromEnv, governanceSettings } = await import('./governance.js');
// these tests are of the two rules themselves: both settings on (the beta runs with both off: the last tests here)
configureGovernance({ undocumentedLimit: true, approval: true });
const C = await import('./fileContract.js');
const { BATCH_FIXTURES } = await import('../../scoring-engine/fixtures/batch-fixtures.js');
const { SCORE_LABELS } = await import('../content/scoreLabels.js');

console.log = console.warn = () => {};   // the engine's debug output
const out = process.stdout.write.bind(process.stdout);
let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); passed++; out(`  ✓ ${name}\n`); }
  catch (e) { failed++; out(`  ✗ ${name}\n      ${String(e.message).split('\n').slice(0, 4).join('\n      ')}\n`); }
}

const DOC = [{ kind: 'filing', accession: '0000018230-26-000010', pageRef: 'p. 47' }];
const B = 1e9;
let n = 0;
const open = async (t) => C.openFile(`G${t}${++n}`, { source: 'fmp', raw: structuredClone(BATCH_FIXTURES[t]) });
const filing = (id, field) => C.correctableInputs(id).find((i) => i.field === field).filing ?? 0;
const cashUp = (id, documents) => C.enter(id, { by: 'Pat', input: 'correction', corrections: [{ field: 'balance.cashAndCashEquivalents', value: filing(id, 'balance.cashAndCashEquivalents') * 2 + 1e8 }], reason: 'cash per the bank letter', ...(documents ? { documents } : {}) });
const opiUp = (id, documents) => C.enter(id, { by: 'Pat', input: 'correction', corrections: [{ field: 'income.operatingIncome', value: Math.abs(filing(id, 'income.operatingIncome')) * 1.5 + 1e8 }], reason: 'restated in the 10-K/A', ...(documents ? { documents } : {}) });
const lastId = (id) => C.getFile(id).proposals.at(-1).proposal_id;
const shown = (id) => C.adjustedScore(id)?.total ?? C.getFile(id).baseScore.total;
const capOf = (id) => C.adjustedScore(id).record.governance.undocumentedCap;

out('the cap on undocumented uplift (Workstream 4 step 4)\n');

await test('the rule: 5 points and the top of the label of the score without them, the lower binds (decision 2, option D)', () => {
  assert.equal(GOVERNANCE_RULES.undocumentedCap.points, 5);
  assert.equal(undocumentedCeiling(74), 79, 'Strong: 5 points');
  assert.equal(undocumentedCeiling(67), 69, 'Adequate tops out at 69');
  assert.equal(undocumentedCeiling(84), 84, 'at the top of a label: no undocumented uplift');
  assert.equal(undocumentedCeiling(98), 100);
  for (const b of SCORE_LABELS.bands) assert.equal(undocumentedCeiling(b.max), b.max, `the top of ${b.label}`);
  assert.deepEqual(capUndocumented(84, 74), { adjusted: 79, ceiling: 79, applied: true });
  assert.deepEqual(capUndocumented(77, 74), { adjusted: 77, ceiling: 79, applied: false }, 'inside the cap: not applied');
});

await test('an undocumented raising entry counts up to the cap, shown with the score it would otherwise be; documented, it counts in full', async () => {
  const { file_id, score } = await open('CAT');
  const preview = C.previewCorrections(file_id, [{ field: 'balance.cashAndCashEquivalents', value: filing(file_id, 'balance.cashAndCashEquivalents') * 2 + 1e8 }]);
  assert.ok(preview.after.total > score.total + 5, 'the probe raises by more than 5');
  assert.deepEqual(preview.cap, { before: score.total, undocumented: score.total + 5, documented: preview.after.total });
  cashUp(file_id);
  const a = C.adjustedScore(file_id);
  assert.equal(a.total, score.total + 5);
  assert.equal(capOf(file_id).withEntries, preview.after.total);
  assert.equal(capOf(file_id).withoutUndocumented, score.total);
  assert.deepEqual(capOf(file_id).undocumented, [{ kind: 'request', id: lastId(file_id) }]);
  assert.equal(a.score.ruleEffects.undocumentedCap.before, preview.after.total, 'in ruleEffects, never silent');
  assert.equal(C.getFile(file_id).baseScore.total, score.total, 'the Filed score never changes');
  C.attachDocuments(file_id, { requestId: lastId(file_id) }, DOC, { by: 'Pat' });
  assert.equal(C.adjustedScore(file_id).total, preview.after.total, 'documented: in full');
  assert.equal(capOf(file_id).applied, false);
});

// AAPL-shaped since revision 45's stricter debt / EBITDA rows (SHAK's fixture fell from 67 to 64, and no Adequate fixture
// crosses into Strong with one entry): the same rule one label up
await test('never into a higher label without a document (Strong stays Strong; revision 99: the 83 fixture, AAPL 82 until revision 98)', async () => {
  const { file_id, score } = await open('STRESS_WC_BLACKOUT');
  assert.equal(score.total, 83);
  cashUp(file_id);
  assert.equal(capOf(file_id).withEntries, 85);   // revision 115: 85 (86 in revisions 99-114)
  assert.equal(C.adjustedScore(file_id).total, 84, 'the top of Strong, not 86 or 87');
});

await test('leave-one-out: splitting the uplift into several entries, or changing their order, gains nothing', async () => {
  const one = await open('CAT'), two = await open('CAT');
  opiUp(one.file_id); cashUp(one.file_id);
  cashUp(two.file_id); opiUp(two.file_id);
  assert.equal(shown(one.file_id), shown(two.file_id));
  assert.equal(shown(one.file_id), one.score.total + 5);
  assert.equal(capOf(one.file_id).undocumented.length, 2);
  C.attachDocuments(one.file_id, { requestId: C.getFile(one.file_id).proposals[0].proposal_id }, DOC, { by: 'Pat' });
  const docOne = capOf(one.file_id);
  assert.equal(docOne.undocumented.length, 1, 'the documented entry counts in S_doc');
  assert.equal(C.adjustedScore(one.file_id).total, Math.min(docOne.withEntries, docOne.withoutUndocumented + 5));
});

await test('an undocumented restatement is capped; it falls back to the latest earlier documented restatement, else to none', async () => {
  const { file_id, score } = await open('BA');
  const base = C.restatementBase(file_id).ebitda;
  C.enter(file_id, { by: 'Pat', input: 'ebitda', amount: Math.abs(base) + 1 * B, cash: false, reason: 'one-off write-down', documents: DOC });
  const documented = shown(file_id);
  assert.ok(documented > score.total, 'the documented restatement counts in full');
  C.enter(file_id, { by: 'Pat', input: 'ebitda', amount: Math.abs(base) * 5 + 1 * B, cash: false, reason: 'a bigger one-off' });
  // revision 44 (the leverage tail from the poor point): x 5, since x 3 no longer raises BA past the cap
  assert.ok(capOf(file_id).withEntries > undocumentedCeiling(documented), 'the probe raises past the cap');
  const cap = capOf(file_id);
  assert.equal(cap.withoutUndocumented, documented, 'S_doc: the earlier documented restatement');
  assert.equal(C.adjustedScore(file_id).total, undocumentedCeiling(documented));
  const { file_id: g, score: filed } = await open('BA');
  C.enter(g, { by: 'Pat', input: 'ebitda', amount: Math.abs(base) * 5 + 1 * B, cash: false, reason: 'one-off' });
  assert.equal(capOf(g).withoutUndocumented, filed.total, 'no documented restatement: S_doc is without one');
});

await test('payment experience: removing or disputing a default without a document counts up to the cap; with one, in full', async () => {
  const { file_id, score } = await open('CAT');
  const day = (k) => new Date(Date.now() - k * 864e5).toISOString().slice(0, 10);
  const e = C.enterPayment(file_id, { observedAt: day(10), daysPastDue: 100, nature: 'credit' }, { by: 'Pat', reason: 'as observed' });
  const capped = shown(file_id);
  assert.ok(capped < score.total, 'the default caps');
  const preview = C.previewPayment(file_id, { observedAt: day(10), daysPastDue: 100, nature: 'dispute' }, { entryId: e.entry_id });
  assert.equal(preview.cap.undocumented, undocumentedCeiling(capped));
  assert.equal(preview.cap.documented, score.total);
  C.editPayment(file_id, e.entry_id, { observedAt: day(10), daysPastDue: 100, nature: 'dispute' }, { by: 'Pat', reason: 'disputed invoice' });
  assert.equal(shown(file_id), undocumentedCeiling(capped), 'an undocumented dispute');
  C.editPayment(file_id, e.entry_id, { observedAt: day(9), daysPastDue: 100, nature: 'dispute' }, { by: 'Pat', reason: 'as observed' });
  assert.equal(shown(file_id), undocumentedCeiling(capped), 'a later undocumented edit does not launder the earlier one');
  C.removePayment(file_id, e.entry_id, { by: 'Pat', reason: 'paid in full, remittance on file', documents: DOC });
  assert.equal(C.adjustedScore(file_id), null, 'a documented removal: nothing counts');
});

await test('a document removed at the organisation\'s request makes the entry undocumented again, which can only lower the score', async () => {
  const { file_id, score } = await open('CAT');
  const doc = [{ kind: 'upload', evidence_id: 'ev-1', sha256: 'a'.repeat(64), name: 'bank.pdf', mediaType: 'application/pdf', bytes: 10, pageRef: 'p. 1' }];
  cashUp(file_id, doc);
  const full = shown(file_id);
  assert.ok(full > score.total + 5);
  C.markDocumentRemoved(file_id, 'ev-1', { by: 'owner' });
  assert.equal(shown(file_id), score.total + 5);
});

await test('sweep: documenting never lowers the score; entering a lowering entry never raises it (8 fixtures, every documented subset)', async () => {
  const lowering = [
    { field: 'obligations.next12Months', type: 'settlement', amount: 0.5 * B },
    { field: 'balance.additionalDebt', type: 'other', amount: 0.5 * B, dueWithin12Months: 0.2 * B }
  ];
  let checks = 0;
  for (const t of ['CAT', 'SHAK', 'BA', 'NEE', 'WMT', 'STRESS_HIGH_YIELD', 'ZERO_INT_NEG_EBITDA', 'DAL']) {
    for (let mask = 0; mask < 4; mask++) {
      const { file_id, score } = await open(t);
      opiUp(file_id, mask & 1 ? DOC : null);
      cashUp(file_id, mask & 2 ? DOC : null);
      const s = shown(file_id);
      assert.ok(s >= score.total || C.adjustedScore(file_id).record.governance.undocumentedCap.withEntries < score.total, `${t}: raising entries never end below Filed through the cap`);
      // documenting one more entry never lowers it
      for (const [bit, i] of [[1, 0], [2, 1]]) {
        if (mask & bit) continue;
        const { file_id: g } = await open(t);
        opiUp(g, mask & 1 ? DOC : null); cashUp(g, mask & 2 ? DOC : null);
        C.attachDocuments(g, { requestId: C.getFile(g).proposals[i].proposal_id }, DOC, { by: 'Pat' });
        assert.ok(shown(g) >= s, `${t} mask ${mask}: documenting entry ${i + 1} lowered ${s} -> ${shown(g)}`);
        checks++;
      }
      for (const item of lowering) {
        const { file_id: h } = await open(t);
        opiUp(h, mask & 1 ? DOC : null); cashUp(h, mask & 2 ? DOC : null);
        const before = shown(h);
        C.enter(h, { by: 'Pat', reason: 'as observed', input: 'additional', items: [item] });
        assert.ok(shown(h) <= before, `${t} mask ${mask}: ${item.type} raised ${before} -> ${shown(h)}`);
        checks++;
      }
    }
  }
  assert.ok(checks >= 80, `${checks} checks`);
});

await test('Signed scores: signed under the rules carry the version and the documented set; attaching a document after signing shows "changed since signed"', async () => {
  const { file_id, score } = await open('CAT');
  cashUp(file_id);
  const s = C.signScore(file_id, 'Pat').signedScore;
  assert.equal(s.governanceRules, GOVERNANCE_RULES.version);
  assert.equal(s.score.total, score.total + 5, 'signed at the capped figure');
  assert.deepEqual(s.documentedRequests, []);
  assert.equal(C.signedScoreStatus(C.getFile(file_id)).beforeEvidenceRules, undefined);
  assert.equal(C.changedSinceSigned(C.getFile(file_id)), false);
  C.attachDocuments(file_id, { requestId: lastId(file_id) }, DOC, { by: 'Pat' });
  assert.equal(C.changedSinceSigned(C.getFile(file_id)), true);
  assert.equal(C.getFile(file_id).signedScore.score.total, score.total + 5, 'the signed figure stays until signed again');
});

await test('Signed scores from before the evidence rules stay as signed, marked, with the capped figure beside them; a recompute applies the cap (decision 3)', async () => {
  const { file_id, score } = await open('CAT');
  cashUp(file_id);
  C.attachDocuments(file_id, { requestId: lastId(file_id) }, DOC, { by: 'Pat' });
  C.signScore(file_id, 'Pat');
  const key = `pulse.file.v1:${file_id}`;
  const rec = JSON.parse(mem.get(key));
  // as signed before step 4: no rules stamp, no documents, the full figure
  delete rec.signedScore.governanceRules; delete rec.signedScore.documentedRequests; delete rec.signedScore.governance;
  rec.proposals.at(-1).documents = [];
  mem.set(key, JSON.stringify(rec));
  const full = rec.signedScore.score.total;
  assert.ok(full > score.total + 5);
  const f = C.getFile(file_id);
  assert.equal(C.signedScoreStatus(f).beforeEvidenceRules, true);
  assert.equal(C.signedScoreStatus(f).stale, false, 'not stale: kept as signed');
  assert.equal(f.signedScore.score.total, full, 'never rewritten');
  assert.deepEqual(C.signedCapView(file_id), { signed: full, capped: score.total + 5, cap: C.signedCapView(file_id).cap });
  rec.signedScore.scoringRevision = C.SCORING_REVISION - 1;
  mem.set(key, JSON.stringify(rec));
  const fixed = C.recomputeSignedScore(file_id).signedScore;
  assert.equal(fixed.score.total, score.total + 5, 'the recompute applies the cap');
  assert.equal(fixed.governanceRules, GOVERNANCE_RULES.version);
  assert.equal(C.signedCapView(file_id), null);
});

await test('lowering entries are never capped and a file with only documented or lowering entries is unchanged by the cap', async () => {
  const { file_id, score } = await open('CAT');
  C.enter(file_id, { by: 'Pat', reason: 'as observed', input: 'additional', items: [{ field: 'obligations.next12Months', type: 'settlement', amount: 3 * B }] });
  const a = C.adjustedScore(file_id);
  assert.ok(a.total <= score.total);
  assert.equal(a.record.governance.undocumentedCap.applied, false);
  assert.deepEqual(a.record.governance.undocumentedCap.undocumented, []);
});

out('\nsecond-person approval (Workstream 4 step 5)\n');

await test('the rule: 10 points or more over the Filed score, or a higher label; the headline is Filed + 9 within the Filed label (decisions 4 and 5)', () => {
  assert.equal(GOVERNANCE_RULES.approval.upliftPoints, 10);
  assert.equal(approvalNeed(80, 71), null, '9 points inside Strong: none');
  assert.deepEqual(approvalNeed(81, 71), { uplift: 10, byPoints: true, byLabel: false, headline: 80, fromLabel: 'Strong', toLabel: 'Strong' });
  assert.deepEqual(approvalNeed(70, 68), { uplift: 2, byPoints: false, byLabel: true, headline: 69, fromLabel: 'Adequate', toLabel: 'Strong' }, 'a label change alone');
  assert.equal(approvalNeed(87, 72).headline, 81);
  assert.equal(approvalNeed(60, 75), null, 'a lowering Signed score never needs approval');
  assert.equal(approvalNeed(72, 72), null);
});

await test('in the browser contract: the status, the headline in the files list, and a recompute needing a new approval', async () => {
  const { file_id, score } = await open('STRESS_WC_BLACKOUT');   // 83, Strong (revision 99; AAPL at 82 until revision 98, SHAK until revision 45's debt / EBITDA rows)
  cashUp(file_id, DOC);
  C.signScore(file_id, 'Pat');
  const f = C.getFile(file_id);
  const st = C.approvalStatus(f);
  assert.equal(f.signedScore.score.total, 85);
  assert.deepEqual([st.state, st.headline, st.byLabel], ['awaiting', 84, true]);
  const row = C.listFiles().find((x) => x.file_id === file_id);
  assert.deepEqual(row.signed.approval, { state: 'awaiting', headline: 84 });
  assert.deepEqual(C.approvalRefusals(f, { email: 'pat' }), ['you signed it', 'you entered or decided an entry that raises it'], 'local names compare without case');
  assert.throws(() => C.decideApproval(file_id, { decision: 'approve', by: 'Pat' }), /you signed it/);
  C.decideApproval(file_id, { decision: 'approve', by: 'Sam' });
  assert.equal(C.approvalStatus(C.getFile(file_id)).state, 'approved');
  assert.equal(C.listFiles().find((x) => x.file_id === file_id).signed.approval.headline, 85);
  const key = `pulse.file.v1:${file_id}`;
  const rec = JSON.parse(mem.get(key));
  rec.signedScore.scoringRevision = C.SCORING_REVISION - 1;
  mem.set(key, JSON.stringify(rec));
  C.recomputeSignedScore(file_id);
  assert.equal(C.approvalStatus(C.getFile(file_id)).state, 'awaiting', 'a recompute is a new figure: approve again');
  assert.equal(score.total, 83);
});

out('\nthe beta settings (owner, 2026-10-22): the limit and approval each behind a setting, both off in production\n');

await test('the settings: off unless "on" (FILE_UNDOCUMENTED_LIMIT, FILE_SECOND_APPROVAL), each on its own', () => {
  assert.deepEqual(governanceFromEnv({}), { undocumentedLimit: false, approval: false });
  assert.deepEqual(governanceFromEnv({ FILE_UNDOCUMENTED_LIMIT: 'on' }), { undocumentedLimit: true, approval: false });
  assert.deepEqual(governanceFromEnv({ FILE_SECOND_APPROVAL: 'on', FILE_UNDOCUMENTED_LIMIT: 'yes' }), { undocumentedLimit: false, approval: true });
  configureGovernance({});
  assert.deepEqual(governanceSettings(), { undocumentedLimit: false, approval: false });
  assert.deepEqual(capUndocumented(84, 74), { adjusted: 84, ceiling: null, applied: false }, 'limit off: in full');
  assert.equal(approvalNeed(90, 60), null, 'approval off: none needed');
});
await test('both off: an undocumented raising entry counts in full; a Signed score far above the Filed score has no "not approved" state', async () => {
  configureGovernance({});
  const { file_id, score } = await open('SHAK');   // 67, Adequate
  const preview = C.previewCorrections(file_id, [{ field: 'balance.cashAndCashEquivalents', value: filing(file_id, 'balance.cashAndCashEquivalents') * 2 + 1e8 }]);
  cashUp(file_id);
  assert.equal(C.adjustedScore(file_id).total, preview.after.total, 'the full effect');
  assert.equal(capOf(file_id).applied, false);
  C.signScore(file_id, 'Pat');
  const f = C.getFile(file_id);
  assert.ok(f.signedScore.score.total > score.total);
  assert.equal(C.approvalStatus(f), null);
  assert.equal(C.listFiles().find((x) => x.file_id === file_id).signed.approval, undefined, 'the files list shows the Signed score as signed');
});
await test('limit on, approval off (and the reverse): each setting acts alone', async () => {
  configureGovernance({ undocumentedLimit: true });
  const a = await open('CAT');
  cashUp(a.file_id);
  assert.equal(C.adjustedScore(a.file_id).total, a.score.total + 5, 'the limit alone');
  configureGovernance({ approval: true });
  const b = await open('STRESS_WC_BLACKOUT');   // revision 99 (AAPL until revision 98): Strong into Very strong
  cashUp(b.file_id);
  C.signScore(b.file_id, 'Pat');
  assert.equal(C.approvalStatus(C.getFile(b.file_id)).state, 'awaiting', 'approval alone');
  configureGovernance({});
});
await test('every entry is listed on the score: "entered by {user}, {date}: {reason}; not documented" (or documented)', async () => {
  configureGovernance({});
  const { file_id } = await open('CAT');
  cashUp(file_id);
  opiUp(file_id, DOC);
  const day = (k) => new Date(Date.now() - k * 864e5).toISOString().slice(0, 10);
  C.enterPayment(file_id, { observedAt: day(3), daysBeyondTerms: 4 }, { by: 'Sam', reason: 'two invoices paid late' });
  const list = C.entriesOnScore(file_id);
  const today = new Date().toISOString().slice(0, 10);
  assert.deepEqual(list.map((e) => e.text), [
    `Correction: entered by Pat, ${today}: cash per the bank letter; not documented`,
    `Correction: entered by Pat, ${today}: restated in the 10-K/A; documented`,
    `Payment experience: entered by Sam, ${today}: two invoices paid late; not documented`]);
  assert.throws(() => C.enterPayment(file_id, { observedAt: day(3), daysBeyondTerms: 4 }, { by: 'Sam' }), /reason/, 'a reason is required for every entry');
});
out(`\n${passed} passed, ${failed} failed\n`);
if (failed) process.exit(1);
