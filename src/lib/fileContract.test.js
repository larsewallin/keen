// Tests for fileContract.js. Run: node src/lib/fileContract.test.js  (npm run test:contract)
// Plain node:assert like the scoring-engine tests. localStorage is replaced by an in-memory
// shim, and the Admin cache is seeded with offline fixtures, so no FMP calls are made.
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

const { openFile: openFileAny, listFiles, deleteFile, request, decide, signScore, getFile, getFinancials, rescoreBase, MAX_FILES, SCORING_REVISION, signedScoreStatus, recomputeSignedScore,
  correctableInputs, previewCorrections, correctionDetail, requestState, newRequestsSinceSigned, periodStatus, adjustedScore, ifAccepted, changedSinceSigned, signatureOf, requestedBy, enter, previewEntry, enterPayment, editPayment, removePayment, attachDocuments, paymentHistory, previewPayment, counterpartyKey, loadPayments, leaseEntryIgnoredOn } = await import('./fileContract.js');
const { saveCached } = await import('./fmpCache.js');
const { normalizeRaw } = await import('./fmp.js');
const { scoreWithEbitdaOverride, scoreWithCorrections, detectIndustry, calculateFullScore: calculateFullScoreRef, applyCorrections, ebitdaOf, diffBreakdowns, applyAdditionalData, ADDITIONAL_DATA_RULES } = await import('../../scoring-engine/index.js');
const { richCompany } = await import('../../scoring-engine/fixtures/rich-company.js');
const { BATCH_FIXTURES } = await import('../../scoring-engine/fixtures/batch-fixtures.js');

console.log = console.warn = () => {}; // engine emits verbose debug logging
// These tests exercise the contract through the FMP connector (the offline FMP-shaped fixtures); the SEC path
// (the default since revision 14) is tested at the end with recorded SEC statements.
const openFile = (ticker, options = {}) => openFileAny(ticker, { source: 'fmp', ...options });
const out = process.stdout.write.bind(process.stdout);
let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); passed++; out(`  ✓ ${name}\n`); }
  catch (e) { failed++; out(`  ✗ ${name}\n      ${String(e.message).split('\n').slice(0, 4).join('\n      ')}\n`); }
}
const B = 1e9;
// The fixtures are already in the engine's shape; normalizeRaw leaves them unchanged.
saveCached('CAT', structuredClone(BATCH_FIXTURES.CAT));
// EBITDA/Interest = Infinity: no interest expense and no long-term borrowings (a defined zero)
// no borrowings at all (revision 41: short-term debt counts as borrowings too), so EBITDA / interest is Infinity, stored
saveCached('AAPL', (() => { const f = structuredClone(BATCH_FIXTURES.ZERO_INT_POS_EBITDA); f.balance.longTermDebt = 0; f.balance.shortTermDebt = 0; f.balance.totalDebt = 0; return f; })());
saveCached('RICH', richCompany());   // every statement line present, for corrections
const proposal = (value, party = 'seller', reason = 'Normalised for one-off restructuring', cash = false) =>
  ({ input: 'ebitda', value, reason, party, cash });
// Requests and signing: a requester (here the `party` name, role customer) requests with evidence; the user decides and signs.
const EV = { level: 'signed-document', text: 'Test evidence: 10-K note' };
// A cited filing (Workstream 4 step 3): an entry that cites it is documented, so the cap on undocumented uplift (step 4)
// does not limit it.
const DOC = [{ kind: 'filing', accession: '0000018230-26-000010', pageRef: 'p. 47' }];
const req = (fileId, args) => request(fileId, { requester: { name: args.party ?? 'customer', role: 'customer' }, evidence: EV, ...args });
const accept = (fileId, id, by = 'user', change) => decide(fileId, id, { decision: 'accept', by, ...(change ? { change } : {}) });
const reject = (fileId, id, reason = 'Not supported by the filing', by = 'user') => decide(fileId, id, { decision: 'reject', by, reason });
const acceptAndSign = (fileId, id, by = 'user') => { accept(fileId, id); return signScore(fileId, by); };
// Rewrites a stored record into the two-party shape older records have: accepted -> locked with two signatures, no
// requester / evidence / decision / status, and a signed score without a signer.
const toLegacy = (rec) => {
  for (const q of rec.proposals) {
    const accepted = q.status?.state === 'accepted';
    q.signatures = accepted ? [{ party: q.party, signedAt: q.status.at }, { party: 'counterparty', signedAt: q.status.at }] : [];
    q.locked = accepted; q.lockedAt = accepted ? q.status.at : null;
    delete q.requester; delete q.evidence; delete q.decision; delete q.status;
  }
  if (rec.signedScore) {
    delete rec.signedScore.signedBy; delete rec.signedScore.signedAt; delete rec.signedScore.seq;
    const locker = rec.proposals.find((q) => q.proposal_id === rec.signedScore.proposal_id);
    if (locker?.lockedAt) rec.signedScore.lockedAt = locker.lockedAt;   // the lock and the signature were one event
  }
  return rec;
};

out('\nopenFile\n');
await test('returns file_id, score, the drivers and every ratio with value/band/points/tag', async () => {
  const f = await openFile('cat');
  assert.match(f.file_id, /^file_CAT_[0-9a-f-]{36}$/);
  assert.equal(typeof f.score.total, 'number');
  assert.ok(f.score.total >= 0 && f.score.total <= 100);
  assert.deepEqual(f.drivers.map((d) => d.key), ['liquidity', 'financialStrength'], 'Receivables left the score in revision 18');
  for (const d of f.drivers) for (const k of ['rawSum', 'cappedPoints', 'maxPoints', 'label']) assert.ok(k in d, k);
  assert.equal(f.ratios.length, 14);   // 13 scored ratios + Scale (revision 21: the turnovers and net debt / EBITDA are information; revision 115: ROE, operating margin, WC / assets)
  assert.equal(f.score.maxTotal, 100, 'the file is scored out of 100');
  assert.ok(Math.abs(f.ratios.reduce((s, r) => s + r.maxPoints, 0) - 100) < 1e-9, 'every ratio\'s maxPoints + Scale = 100');
  for (const r of f.ratios) {
    for (const k of ['key', 'category', 'value', 'band', 'points', 'maxPoints', 'tag']) assert.ok(k in r, `${r.key}.${k}`);
    assert.equal(typeof r.band, 'string');
    assert.ok(r.category, `${r.key} has a category`);
  }
  assert.deepEqual(f.ratios.filter((r) => r.tag === 'ebitda').map((r) => r.key).sort(),
    ['debtToEBITDA', 'ebitdaToInterest']);
  assert.ok(f.ratios.filter((r) => r.tag !== 'ebitda').every((r) => r.tag === null));
});
await test('openFile returns each ratio\'s input state and sources, and coverage', async () => {
  const f = await openFile('CAT');
  for (const r of f.ratios) {
    assert.ok(['ok', 'derivable', 'defined zero', 'not applicable', 'missing'].includes(r.state), r.key);
    assert.ok(Array.isArray(r.inputs) && r.inputs.every((x) => x.field && x.source), r.key);
  }
  assert.equal(f.ratios.find((r) => r.key === 'currentRatio').inputs[0].source, 'filing (annual)');
  assert.equal(f.coverage.outOf, 100);
  assert.ok(f.coverage.pointsWithInput > 0 && f.coverage.pointsWithInput <= 100);
});
await test('file_id is usable: the stored record matches and two opens get distinct ids', async () => {
  const a = await openFile('CAT'), b = await openFile('CAT');
  assert.notEqual(a.file_id, b.file_id);
  const stored = getFile(a.file_id);
  assert.equal(stored.ticker, 'CAT');
  assert.deepEqual(stored.baseScore, a.score);
  assert.deepEqual(stored.proposals, []);
  assert.equal(stored.signedScore, null);
  assert.equal(stored.dataSource, 'cache');
});
await test('Infinity ratio values survive storage (EBITDA/Interest with no interest expense)', async () => {
  const f = await openFile('AAPL');
  assert.equal(f.score.scores.ebitdaToInterest.value, Infinity);
  assert.deepEqual(getFile(f.file_id).baseScore, f.score);
});
await test('options.raw (Admin handoff) is used as-is: no cache lookup, no network', async () => {
  const before = mem.size;
  const f = await openFile('NOCACHE', { raw: structuredClone(BATCH_FIXTURES.PFE) });   // fetch throws if called
  const stored = getFile(f.file_id);
  assert.equal(stored.dataSource, 'provided');
  assert.equal(mem.size, before + 1, 'only the file record was written (no cache entry)');
  assert.equal(f.score.total, (await openFile('PFE2', { raw: structuredClone(BATCH_FIXTURES.PFE) })).score.total);
});
await test('unknown ticker with no cache and no key fails clearly', async () => {
  await assert.rejects(openFile('NOPE'), /No cached data for NOPE and no FMP API key/);
});

out('\nrequest\n');
await test('rejects any input other than "ebitda"', async () => {
  const { file_id } = await openFile('CAT');
  for (const input of ['revenue', 'EBITDA', 'debt', undefined]) {
    assert.throws(() => req(file_id, { ...proposal(20 * B), input }), /only "ebitda", "correction", "additional", "confirmation" can be requested/);
  }
  assert.throws(() => req(file_id, proposal(NaN)), /finite number/);
  assert.throws(() => req(file_id, proposal(20 * B, '')), /requester name/);
  assert.throws(() => request(file_id, { ...proposal(20 * B), requester: { name: 'Acme', role: 'buyer' }, evidence: EV }), /requester role must be one of customer, customer-agent, user/);
  assert.throws(() => request(file_id, { ...proposal(20 * B), requester: { name: 'Acme', role: 'customer' }, evidence: { level: 'rumour', text: 'x' } }), /evidence level must be one of/);
  assert.throws(() => req(file_id, proposal(20 * B, 'seller', ' ')), /reason/);
  assert.throws(() => req('file_X_missing', proposal(20 * B)), /Unknown file_id/);
  assert.equal(getFile(file_id).proposals.length, 0, 'nothing stored by a refused proposal');
  // EBITDA 0 is a real value now (EBITDA = operating income + D&A, no engine fallback): accepted
  assert.equal(req(file_id, proposal(0)).value, 0);
});
await test('a value typed as "7359" in the $M field is stored as 7,359,000,000', async () => {
  const { millionsToRaw } = await import('./scoreView.js');
  const { file_id } = await openFile('CAT');
  const p = req(file_id, proposal(millionsToRaw('7359')));   // exactly what the Score page submits
  assert.equal(p.value, 7359000000);
  assert.equal(getFile(file_id).proposals[0].value, 7359000000);
  assert.notEqual(p.value, 7359000000000000);
});
await test('cash is required and stored; a proposal that could never lock is refused up front', async () => {
  const { file_id } = await openFile('CAT');
  for (const cash of [undefined, 'yes', 1, null]) {
    assert.throws(() => req(file_id, { ...proposal(20 * B), cash }), /cash is required/);
  }
  assert.equal(req(file_id, proposal(20 * B, 'seller', 'r', true)).cash, true);
  assert.equal(req(file_id, proposal(20 * B, 'seller', 'r', false)).cash, false);
  const noRev = await openFile('NOREV', { raw: structuredClone(BATCH_FIXTURES.SCALE_MISSING_REVENUE) });
  assert.throws(() => req(noRev.file_id, proposal(20 * B)), /EBITDA restatement: .*income\.revenue/);
  assert.equal(getFile(noRev.file_id).proposals.length, 0, 'nothing stored');
});
await test('cash and non-cash proposals lock to their own restatements', async () => {
  const { file_id } = await openFile('CAT');
  const ind = getFile(file_id).industry;
  for (const cash of [false, true]) {
    const p = req(file_id, proposal(20 * B, 'seller', 'r', cash));
    const f = acceptAndSign(file_id, p.proposal_id);
    assert.equal(f.signedScore.cash, cash);
    assert.equal(f.signedScore.restatement.cash, cash);
    assert.deepEqual(f.signedScore.score, scoreWithEbitdaOverride(normalizeRaw(BATCH_FIXTURES.CAT), 20 * B, ind, { cash }).after);
  }
});
await test('stores the request (requester, role, evidence, date) without changing the file score', async () => {
  const { file_id, score } = await openFile('CAT');
  const p = req(file_id, proposal(20 * B, 'Acme Ltd'));
  assert.equal(p.proposal_id, `${file_id}/p1`);
  assert.deepEqual(p.requester, { name: 'Acme Ltd', role: 'customer' });
  assert.deepEqual(p.evidence, EV);
  assert.equal(requestState(p), 'requested');
  assert.ok(p.proposedAt);
  const stored = getFile(file_id);
  assert.deepEqual(stored.baseScore, score);
  assert.equal(stored.signedScore, null);
  assert.deepEqual(stored.proposals, [p]);
});

out('\ndecide and sign\n');
await test('accepting changes the Adjusted score, not the Signed score; nothing is signed until the user signs', async () => {
  const { file_id, score } = await openFile('CAT');
  const p = req(file_id, proposal(20 * B));
  const f = accept(file_id, p.proposal_id, 'Credit manager');
  assert.equal(requestState(f.proposals[0]), 'accepted');
  assert.equal(f.proposals[0].decision.by, 'Credit manager');
  assert.equal(f.signedScore, null);
  const expected = scoreWithEbitdaOverride(structuredClone(BATCH_FIXTURES.CAT), 20 * B, detectIndustry('Industrials', BATCH_FIXTURES.CAT.profile.industry), { cash: false });
  assert.deepEqual(adjustedScore(file_id).score, expected.after);
  assert.deepEqual(f.baseScore, score, 'the Filed score is untouched');
});
await test('the user signs the accepted set: one signature with name and date; the Signed score is the Adjusted score', async () => {
  const { file_id } = await openFile('CAT');
  const p = req(file_id, proposal(20 * B));
  accept(file_id, p.proposal_id);
  const f = signScore(file_id, 'Jane Credit');
  assert.equal(f.signedScore.signedBy, 'Jane Credit');
  assert.ok(f.signedScore.signedAt);
  assert.deepEqual(signatureOf(f), { by: 'Jane Credit', at: f.signedScore.signedAt });
  assert.deepEqual(f.signedScore.score, adjustedScore(file_id).score);
  assert.equal(f.signedScore.value, 20 * B);
  assert.equal(f.signedScore.score.scores.debtToEBITDA.value, BATCH_FIXTURES.CAT.balance.totalDebt / (20 * B));
  assert.equal(changedSinceSigned(f), false);
  // with nothing accepted, signing is a recorded review: the Signed score equals the Filed score
  const empty = await openFile('CAT');
  const review = signScore(empty.file_id, 'Jane');
  assert.equal(review.signedScore.kind, 'none');
  assert.deepEqual(review.signedScore.score, review.baseScore);
  assert.deepEqual(signatureOf(review), { by: 'Jane', at: review.signedScore.signedAt, none: true });
  assert.deepEqual(review.signedScore.layers, []);
  assert.throws(() => signScore(file_id, ' '), /your name/);
});
await test('accept with a changed amount: the accepted figure counts, the requested one is kept', async () => {
  const { file_id } = await openFile('CAT');
  const p = req(file_id, proposal(20 * B));
  const f = accept(file_id, p.proposal_id, 'user', { value: 18 * B });
  assert.equal(f.proposals[0].value, 20 * B, 'requested value kept');
  assert.equal(f.proposals[0].decision.changed.value, 18 * B);
  const s = signScore(file_id, 'user');
  assert.equal(s.signedScore.value, 18 * B);
  assert.deepEqual(s.signedScore.score, scoreWithEbitdaOverride(structuredClone(BATCH_FIXTURES.CAT), 18 * B, s.industry, { cash: false }).after);
});
await test('reject needs a reason; a rejected request stays in the history and can no longer be decided', async () => {
  const { file_id } = await openFile('CAT');
  const p = req(file_id, proposal(20 * B));
  assert.throws(() => decide(file_id, p.proposal_id, { decision: 'reject', by: 'user' }), /reason \(required to reject\)/);
  const f = reject(file_id, p.proposal_id, 'The charge recurs every year');
  assert.deepEqual([requestState(f.proposals[0]), f.proposals[0].status.reason], ['rejected', 'The charge recurs every year']);
  assert.throws(() => accept(file_id, p.proposal_id), /is rejected \(The charge recurs every year\); only a requested adjustment can be decided/);
  assert.throws(() => decide(file_id, p.proposal_id, { decision: 'maybe', by: 'user' }), /is rejected/);
  assert.equal(adjustedScore(file_id), null);
});
await test('a decision after signing leaves the Signed score as it was and shows "changed since signed" until signed again', async () => {
  const { file_id } = await openFile('CAT');
  const a = req(file_id, proposal(20 * B));
  accept(file_id, a.proposal_id);
  const signed = structuredClone(signScore(file_id, 'user').signedScore);
  const b = req(file_id, proposal(22 * B));
  accept(file_id, b.proposal_id);
  let f = getFile(file_id);
  assert.deepEqual(f.signedScore, signed, 'Signed score as it was');
  assert.equal(changedSinceSigned(f), true);
  assert.equal(adjustedScore(file_id).score.total, scoreWithEbitdaOverride(structuredClone(BATCH_FIXTURES.CAT), 22 * B, f.industry, { cash: false }).after.total, 'the latest restatement wins');
  f = signScore(file_id, 'user');
  assert.equal(changedSinceSigned(f), false);
  const c = req(file_id, proposal(25 * B));
  const d = req(file_id, proposal(26 * B));
  assert.equal(changedSinceSigned(getFile(file_id)), false, 'a new request does not change the accepted set');
  assert.equal(newRequestsSinceSigned(getFile(file_id)), 2, 'N new requests since signed');
  reject(file_id, c.proposal_id, 'withdrawn by the customer');
  assert.equal(changedSinceSigned(getFile(file_id)), false, 'a rejection does not change the accepted set');
  assert.equal(newRequestsSinceSigned(getFile(file_id)), 1);
  accept(file_id, d.proposal_id, 'user', { value: 25.5 * B });
  assert.equal(changedSinceSigned(getFile(file_id)), true, 'an accept with a change does');
});
await test('a review signature (nothing accepted) recomputes on the statements after a revision change, and later accepts show changed since signed', async () => {
  const { file_id } = await openFile('CAT');
  signScore(file_id, 'Jane');
  const key = `pulse.file.v1:${file_id}`;
  const rec = JSON.parse(mem.get(key));
  rec.signedScore.scoringRevision = SCORING_REVISION - 1; rec.signedScore.score.total -= 2;
  mem.set(key, JSON.stringify(rec));
  const fixed = recomputeSignedScore(file_id);
  assert.deepEqual(fixed.signedScore.score, fixed.baseScore);
  assert.equal(fixed.signedScore.signedBy, 'Jane');
  accept(file_id, req(file_id, proposal(20 * B)).proposal_id);
  assert.equal(changedSinceSigned(getFile(file_id)), true);
});
await test('determinism: the same request, decision and signature give the same Signed score on another file', async () => {
  const { file_id } = await openFile('CAT');
  const s1 = acceptAndSign(file_id, req(file_id, proposal(20 * B)).proposal_id).signedScore;
  const other = await openFile('CAT');
  const s2 = acceptAndSign(other.file_id, req(other.file_id, proposal(20 * B, 'x')).proposal_id).signedScore;
  assert.deepEqual(s2.score, s1.score);
  assert.deepEqual(scoreWithEbitdaOverride(structuredClone(BATCH_FIXTURES.CAT), 20 * B, getFile(file_id).industry, { cash: false }).after, s1.score);
  assert.deepEqual(rescoreBase(file_id), getFile(file_id).baseScore);
});
await test('unknown request and empty names are refused; a withdrawal is recorded as a rejection with that reason', async () => {
  const { file_id } = await openFile('CAT');
  assert.throws(() => accept(file_id, `${file_id}/p9`), /Unknown request/);
  const p = req(file_id, proposal(20 * B));
  assert.throws(() => accept(file_id, p.proposal_id, ''), /your name/);
  const f = reject(file_id, p.proposal_id, 'Withdrawn by the customer');
  assert.deepEqual([requestState(f.proposals[0]), f.proposals[0].status.reason], ['rejected', 'Withdrawn by the customer']);
  assert.throws(() => accept(file_id, p.proposal_id), /is rejected/);
});

out('\nstorage: no duplicated financials\n');
const CACHE_CAT = 'pulse.fmpCache.v1:CAT';
const fileKeys = () => [...mem.keys()].filter((k) => k.startsWith('pulse.file.v1:'));
const lockWith = (fileId, value = 20 * B) => {
  const p = req(fileId, proposal(value));
  return { p, file: acceptAndSign(fileId, p.proposal_id) };
};
await test('a cached ticker\'s file record holds no financials, only a fingerprint', async () => {
  const { file_id } = await openFile('CAT');
  const text = mem.get(`pulse.file.v1:${file_id}`);
  const stored = getFile(file_id);
  assert.ok(!('raw' in stored), 'no raw copy on the record');
  assert.match(stored.dataFingerprint, /^[0-9a-f]{14}$/);
  for (const field of ['totalCurrentLiabilities', 'cashConversionCycleTTM', 'depreciationAndAmortization']) {
    assert.ok(!text.includes(`"${field}"`), `${field} is not stored on the record`);
  }
  assert.ok(text.length < mem.get(CACHE_CAT).length + 9000, 'record is about the size of the score, not score + financials');
  assert.deepEqual(getFinancials(file_id), normalizeRaw(BATCH_FIXTURES.CAT, { fetchedAt: stored.dataFetchedAt }));
  assert.equal(getFinancials(file_id).sources.fetchedAt, stored.dataFetchedAt, 'fetch time carried into the sources');
});
await test('signScore() uses the financials read back from the FMP cache', async () => {
  const { file_id } = await openFile('CAT');
  const { file } = lockWith(file_id);
  const expected = scoreWithEbitdaOverride(normalizeRaw(BATCH_FIXTURES.CAT), 20 * B, file.industry, { cash: false });
  assert.deepEqual(file.signedScore.score, expected.after);
  assert.ok(!('raw' in getFile(file_id)));
});
await test('cache entry gone: accepting and signing refuse with a clear error, nothing recorded', async () => {
  const { file_id } = await openFile('CAT');
  const p = req(file_id, proposal(20 * B));
  const saved = mem.get(CACHE_CAT);
  mem.delete(CACHE_CAT);
  try {
    assert.throws(() => accept(file_id, p.proposal_id), /no longer cached in this browser/);
    assert.equal(requestState(getFile(file_id).proposals[0]), 'requested');
  } finally { mem.set(CACHE_CAT, saved); }
  accept(file_id, p.proposal_id);
  mem.delete(CACHE_CAT);
  try {
    assert.throws(() => signScore(file_id, 'user'), /no longer cached in this browser/);
    assert.equal(getFile(file_id).signedScore, null);
  } finally { mem.set(CACHE_CAT, saved); }
  assert.ok(signScore(file_id, 'user').signedScore, 'works again once the data is back');
});
await test('cache refreshed with different financials: the fingerprint re-check refuses to sign on the new data', async () => {
  const { file_id } = await openFile('CAT');
  const p = req(file_id, proposal(20 * B));
  accept(file_id, p.proposal_id);
  const saved = mem.get(CACHE_CAT);
  const changed = structuredClone(BATCH_FIXTURES.CAT);
  changed.balance.totalDebt *= 2;
  saveCached('CAT', changed);
  try {
    assert.throws(() => signScore(file_id, 'user'), /changed since score .* was opened/);
    assert.equal(getFile(file_id).signedScore, null);
  } finally { mem.set(CACHE_CAT, saved); }
});
await test('provided data that is not in the cache is kept on the record so signing still works', async () => {
  const { file_id } = await openFile('PRIVATE1', { raw: structuredClone(BATCH_FIXTURES.PFE) });
  assert.ok('raw' in getFile(file_id));
  const { file } = lockWith(file_id, 5 * B);
  assert.deepEqual(file.signedScore.score, scoreWithEbitdaOverride(normalizeRaw(BATCH_FIXTURES.PFE), 5 * B, file.industry, { cash: false }).after);
});
await test('Admin-style handoff of the cached entry stores no copy', async () => {
  const { file_id } = await openFile('CAT', { raw: JSON.parse(mem.get(CACHE_CAT)).raw });
  assert.ok(!('raw' in getFile(file_id)));
});

out('\nstale signed scores (pre-fix scoring revision)\n');
// Rewrites a stored signed score as if it had been locked before SCORING_REVISION 2: no revision
// field, and (like the live Boeing case) a total one point below what the fixed logic gives.
function makePreFix(fileId) {
  const key = `pulse.file.v1:${fileId}`;
  const rec = JSON.parse(mem.get(key));
  delete rec.signedScore.scoringRevision;
  rec.signedScore.score.total -= 1;
  mem.set(key, JSON.stringify(rec));
  return rec.signedScore.score.total;
}
await test('new locks are stamped with the current revision and are not stale', async () => {
  const { file_id } = await openFile('CAT');
  const { file } = lockWith(file_id);
  assert.equal(file.signedScore.scoringRevision, SCORING_REVISION);
  assert.deepEqual(signedScoreStatus(file), { revision: SCORING_REVISION, current: SCORING_REVISION, stale: false });
  assert.equal(signedScoreStatus(getFile((await openFile('CAT')).file_id)), null, 'nothing signed -> null');
});
await test('a signed score without a revision is flagged stale, and recompute fixes and logs it', async () => {
  const { file_id } = await openFile('CAT');
  const { file: locked } = lockWith(file_id);
  const correct = locked.signedScore.score;
  const oldTotal = makePreFix(file_id);
  assert.equal(signedScoreStatus(getFile(file_id)).stale, true);
  assert.equal(signedScoreStatus(getFile(file_id)).revision, 1);
  const fixed = recomputeSignedScore(file_id);
  assert.deepEqual(fixed.signedScore.score, correct, 'same financials + same value -> the current-logic score');
  assert.equal(fixed.signedScore.scoringRevision, SCORING_REVISION);
  assert.equal(fixed.signedScore.value, 20 * B, 'the signed EBITDA value itself is untouched');
  assert.deepEqual(fixed.signedScore.recomputations.map(({ fromRevision, toRevision, previousTotal, newTotal }) =>
    ({ fromRevision, toRevision, previousTotal, newTotal })), [{ fromRevision: 1, toRevision: SCORING_REVISION, previousTotal: oldTotal, newTotal: correct.total }]);
  assert.deepEqual(fixed.proposals, locked.proposals, 'signatures and lock untouched');
  // second call: no-op, no extra log entry, no drift
  const again = recomputeSignedScore(file_id);
  assert.deepEqual(again, fixed);
});
await test('recompute refuses a signed proposal from before the cash flag (revision 2), changing nothing', async () => {
  const { file_id } = await openFile('CAT');
  lockWith(file_id);
  const key = `pulse.file.v1:${file_id}`;
  const rec = JSON.parse(mem.get(key));
  rec.signedScore.scoringRevision = 2;
  delete rec.proposals[0].cash;
  delete rec.signedScore.cash;
  mem.set(key, JSON.stringify(rec));
  assert.equal(signedScoreStatus(getFile(file_id)).stale, true);
  assert.throws(() => recomputeSignedScore(file_id), /predates the cash \/ non-cash field/);
  assert.equal(mem.get(key), JSON.stringify(rec));
});
await test('recompute refuses (and changes nothing) if the cached financials are gone', async () => {
  const { file_id } = await openFile('CAT');
  lockWith(file_id);
  makePreFix(file_id);
  const before = mem.get(`pulse.file.v1:${file_id}`);
  const saved = mem.get(CACHE_CAT);
  mem.delete(CACHE_CAT);
  try {
    assert.throws(() => recomputeSignedScore(file_id), /no longer cached/);
    assert.equal(mem.get(`pulse.file.v1:${file_id}`), before);
  } finally { mem.set(CACHE_CAT, saved); }
  const unsigned = (await openFile('CAT')).file_id;
  assert.throws(() => recomputeSignedScore(unsigned), /no signed score/);
});

out('\ndata corrections\n');
const B9 = 1e9;
const fix = (corrections, party = 'lender', reason = 'FMP scraped the wrong line') => ({ input: 'correction', corrections, reason, party });
const signBoth = (fileId, id) => acceptAndSign(fileId, id);
const RICH_IND = () => detectIndustry('Industrials', 'Specialty Industrial Machinery');
await test('propose a correction: a reason when it raises the score, party and fields required; stores only the corrected fields', async () => {
  const { file_id } = await openFile('RICH');
  assert.throws(() => req(file_id, fix([])), /non-empty array/);
  // a reason is required only when the entry raises the score (2026-10-15): more cash raises it, less does not
  assert.throws(() => req(file_id, { ...fix([{ field: 'balance.cashAndCashEquivalents', value: 40 * B9 }]), reason: ' ' }), /raises the score from \d+ to \d+: type a one-line reason/);
  assert.throws(() => req(file_id, { ...fix([{ field: 'income.revenue', value: 46 * B9 }]), party: '' }), /requester name/);
  const p = req(file_id, fix([{ field: 'income.revenue', value: 46 * B9 }, { field: 'balance.cashAndCashEquivalents', value: 5 * B9 }]));
  assert.equal(p.input, 'correction');
  assert.deepEqual(p.corrections, [
    { field: 'income.revenue', label: 'Revenue', filing: 40 * B9, corrected: 46 * B9 },
    { field: 'balance.cashAndCashEquivalents', label: 'Cash and equivalents', filing: 4 * B9, corrected: 5 * B9 }
  ]);
  const text = mem.get(`pulse.file.v1:${file_id}`);
  assert.ok(!text.includes('"totalCurrentLiabilities"') && !text.includes('"operatingCashFlow"'), 'no financials copied into the record');
});
const extraData = (items, party = 'lender', reason = 'Committed revolver not in the statements') => ({ input: 'additional', items, reason, party });
await test('undrawn credit lines are additional data (evidence optional since 2026-10-15, kept when given); a correction with the field is refused with a hint', async () => {
  const { file_id } = await openFile('RICH');
  const U = 'balance.undrawnCommittedFacilities';
  const ev = '10-K FY2025, note 9: $4.0B revolver, $3.6B undrawn, matures 2029';
  assert.throws(() => req(file_id, fix([{ field: U, value: 3.6 * B9, evidence: ev, committedBeyond12Months: true }])), /request it as additional data/);
  assert.throws(() => req(file_id, extraData([{ field: 'income.revenue', value: 41 * B9 }])), /is not additional data/);
  assert.equal(getFile(file_id).proposals.length, 0, 'nothing stored on a refusal');
  const p = req(file_id, extraData([{ field: U, value: 3.6 * B9, evidence: ev, committedBeyond12Months: true }]));
  assert.equal(p.input, 'additional');
  assert.deepEqual(p.items, [{ field: U, label: 'Undrawn committed credit lines', filing: null, corrected: 3.6 * B9, filledIn: true,
    evidence: ev, committedBeyond12Months: true }]);
  const f = signBoth(file_id, p.proposal_id);
  assert.equal(f.signedScore.corrections[0].evidence, ev);
  assert.equal(f.signedScore.corrections[0].committedBeyond12Months, true);
  assert.deepEqual(f.signedScore.score, scoreWithCorrections(richCompany(), [{ field: U, value: 3.6 * B9, evidence: ev, committedBeyond12Months: true }], RICH_IND()).after,
    'the same numbers as the earlier fill-in path');
  const text = mem.get(`pulse.file.v1:${file_id}`);
  assert.ok(text.includes(ev) && !text.includes('"totalCurrentLiabilities"') && !text.includes('"operatingCashFlow"'), 'evidence stored; no financials');
  assert.equal(correctionDetail(file_id).corrections[0].evidence, ev, 'the recomputed detail carries it too');
});
await test('compatibility: a correction agreed before step 3 that holds undrawn credit lines still counts and recomputes identically', async () => {
  const { file_id } = await openFile('RICH');
  const U = 'balance.undrawnCommittedFacilities';
  const ev = '10-K FY2025, note 9';
  const p = req(file_id, extraData([{ field: U, value: 2 * B9, evidence: ev, committedBeyond12Months: true }]));
  signBoth(file_id, p.proposal_id);
  const key = `pulse.file.v1:${file_id}`;
  const rec = JSON.parse(mem.get(key));   // rewrite it into the pre-step-3 shape: a correction proposal, no status
  toLegacy(rec);
  const q = rec.proposals[0]; q.input = 'correction'; q.corrections = q.items; delete q.items;
  rec.signedScore.kind = 'correction'; delete rec.signedScore.layers;
  const total = rec.signedScore.score.total;
  rec.signedScore.scoringRevision = SCORING_REVISION - 1;
  mem.set(key, JSON.stringify(rec));
  const fixed = recomputeSignedScore(file_id);
  assert.equal(fixed.signedScore.score.total, total);
  assert.equal(correctableInputs(file_id).find((x) => x.field === U).corrected, 2 * B9);
});
await test('a blank FMP field can be filled in: stored with filing null and filledIn, and it locks', async () => {
  const { file_id } = await openFile('MISSINT', { raw: structuredClone(BATCH_FIXTURES.MISSING_INT_POS_EBITDA) });
  const p = req(file_id, fix([{ field: 'income.interestExpense', value: 2 * B9 }]));
  assert.deepEqual(p.corrections, [{ field: 'income.interestExpense', label: 'Interest expense', filing: null, corrected: 2 * B9, filledIn: true }]);
  const f = signBoth(file_id, p.proposal_id);
  assert.equal(f.signedScore.corrections[0].filledIn, true);
  assert.equal(f.signedScore.score.scores.ebitdaToInterest.value, BATCH_FIXTURES.MISSING_INT_POS_EBITDA.income.ebitda / (2 * B9));
});
await test('a correction that could never lock is refused up front and nothing is stored', async () => {
  const { file_id } = await openFile('RICH');
  assert.throws(() => req(file_id, fix([{ field: 'income.ebitda', value: 9 * B9 }])), /derived/);
  assert.throws(() => req(file_id, fix([{ field: 'balance.inventory', value: -1 }])), /can't be negative/);
  assert.throws(() => req(file_id, fix([{ field: 'income.revenue', value: 40000 }])), /millions \/ dollars/);
  assert.equal(getFile(file_id).proposals.length, 0);
});
await test('an accepted correction counts only once signed; the Signed score is the corrected score', async () => {
  const { file_id, score } = await openFile('RICH');
  const corr = [{ field: 'balance.longTermDebt', value: 20 * B9 }, { field: 'income.interestExpense', value: 0.9 * B9 }];
  const p = req(file_id, fix(corr));
  let f = accept(file_id, p.proposal_id);
  assert.equal(f.signedScore, null);
  f = signScore(file_id, 'user');
  assert.equal(f.signedScore.kind, 'correction');
  assert.equal(f.signedScore.scoringRevision, SCORING_REVISION);
  const expected = scoreWithCorrections(richCompany(), corr, RICH_IND());
  assert.deepEqual(f.signedScore.score, expected.after);
  assert.deepEqual(f.signedScore.corrections, expected.corrections);
  assert.deepEqual(f.baseScore, score, 'filing score untouched');
});
await test('locked corrections stack in lock order; the latest locked value wins per field', async () => {
  const { file_id } = await openFile('RICH');
  const p1 = req(file_id, fix([{ field: 'balance.cashAndCashEquivalents', value: 5 * B9 }]));
  const p2 = req(file_id, fix([{ field: 'balance.cashAndCashEquivalents', value: 6 * B9 }, { field: 'income.revenue', value: 46 * B9 }]));
  const p3 = req(file_id, fix([{ field: 'balance.cashAndCashEquivalents', value: 4.5 * B9 }]));
  signBoth(file_id, p2.proposal_id);           // locks first
  signBoth(file_id, p1.proposal_id);           // locks second: cash 5B wins over p2's 6B
  let f = getFile(file_id);
  const eff = (file) => Object.fromEntries(file.signedScore.corrections.map((c) => [c.field, c.corrected]));
  assert.deepEqual(eff(f), { 'balance.cashAndCashEquivalents': 5 * B9, 'income.revenue': 46 * B9 });
  assert.deepEqual(f.signedScore.proposal_ids, [p2.proposal_id, p1.proposal_id]);
  f = signBoth(file_id, p3.proposal_id);
  assert.deepEqual(eff(f), { 'balance.cashAndCashEquivalents': 4.5 * B9, 'income.revenue': 46 * B9 });
  assert.deepEqual(f.signedScore.score, scoreWithCorrections(richCompany(),
    [{ field: 'balance.cashAndCashEquivalents', value: 4.5 * B9 }, { field: 'income.revenue', value: 46 * B9 }], RICH_IND()).after);
  // correctableInputs shows filing and the locked corrected value
  const rev = correctableInputs(file_id).find((x) => x.field === 'income.revenue');
  assert.deepEqual([rev.filing, rev.corrected], [40 * B9, 46 * B9]);
  assert.ok(correctionDetail(file_id).trace.some((t) => t.field === 'balance.totalStockholdersEquity'));
});
await test('preview shows the effect on top of locked corrections and stores nothing', async () => {
  const { file_id } = await openFile('RICH');
  const before = mem.get(`pulse.file.v1:${file_id}`);
  const r = previewCorrections(file_id, [{ field: 'income.interestExpense', value: 0.9 * B9 }]);
  assert.ok(r.diff.ratios.ebitdaToInterest.valueChanged);
  assert.equal(mem.get(`pulse.file.v1:${file_id}`), before);
});
await test('layered: a restatement on a corrected file is a one-time amount on top; the corrected operating income is kept', async () => {
  const { file_id } = await openFile('RICH');
  const corr = [{ field: 'income.operatingIncome', value: 5 * B9 }];
  signBoth(file_id, req(file_id, fix(corr)).proposal_id);
  const corrected = applyCorrections(richCompany(), corr).financials;
  const p = req(file_id, { input: 'ebitda', amount: 0.8 * B9, cash: false, reason: 'Plant closure, one-off', party: 'seller' });
  assert.equal(p.baseEbitda, ebitdaOf(corrected), 'proposed on the corrected base');
  assert.equal(p.value, ebitdaOf(corrected) + 0.8 * B9);
  const f = acceptAndSign(file_id, p.proposal_id);
  const expected = scoreWithEbitdaOverride(corrected, null, RICH_IND(), { cash: false, amount: 0.8 * B9 });
  assert.equal(f.signedScore.kind, 'layered');
  assert.deepEqual(f.signedScore.score, expected.after);
  assert.equal(f.signedScore.override.before, ebitdaOf(corrected), 'the correction to operating income is not overwritten');
  assert.deepEqual(f.signedScore.layers.map((l) => l.input), ['correction', 'ebitda']);
  assert.equal(f.signedScore.carriedOver, undefined);
  assert.deepEqual(f.signedScore.diff, diffBreakdowns(f.baseScore, expected.after), 'the diff is against the filed score');
});
await test('layered: a correction agreed after a restatement carries it over by its amount, with a note; order does not matter', async () => {
  const corr = [{ field: 'balance.cashAndCashEquivalents', value: 6 * B9 }, { field: 'income.operatingIncome', value: 5.5 * B9 }];
  const filedEbitda = ebitdaOf(richCompany());
  const a = await openFile('RICH');   // restatement first (by value, as the UI proposes it), then the correction
  signBoth(a.file_id, req(a.file_id, proposal(filedEbitda + 0.7 * B9, 'lender', 'one-off', true)).proposal_id);
  const fa = signBoth(a.file_id, req(a.file_id, fix(corr)).proposal_id);
  const b = await openFile('RICH');   // correction first, then the restatement by the same amount
  signBoth(b.file_id, req(b.file_id, fix(corr)).proposal_id);
  const fb = signBoth(b.file_id, req(b.file_id, { input: 'ebitda', amount: 0.7 * B9, cash: true, reason: 'one-off', party: 'lender' }).proposal_id);
  assert.equal(fa.signedScore.carriedOver, true);
  assert.equal(fb.signedScore.carriedOver, undefined);
  assert.deepEqual(fa.signedScore.score, fb.signedScore.score);
  assert.equal(fa.signedScore.amount, fb.signedScore.amount);
});
await test('layered: a correction proposed on a restated file previews with the restatement carried over', async () => {
  const { file_id } = await openFile('RICH');
  signBoth(file_id, req(file_id, proposal(ebitdaOf(richCompany()) + 0.5 * B9, 'lender', 'one-off', false)).proposal_id);
  const pv = previewCorrections(file_id, [{ field: 'balance.cashAndCashEquivalents', value: 6 * B9 }]);
  assert.equal(pv.restatementCarriedOver, true);
  const corrected = applyCorrections(richCompany(), [{ field: 'balance.cashAndCashEquivalents', value: 6 * B9 }]).financials;
  assert.deepEqual(pv.after, scoreWithEbitdaOverride(corrected, null, RICH_IND(), { cash: false, amount: 0.5 * B9 }).after);
});
await test('layered monotonicity: on every fixture x correction set, the total never falls as the restatement amount rises', async () => {
  const sets = [
    (d) => [{ field: 'balance.cashAndCashEquivalents', value: (d.balance.cashAndCashEquivalents || 0) * 1.2 + 1e8 }],
    (d) => [{ field: 'income.operatingIncome', value: d.income.operatingIncome * 0.8 }],
    (d) => [{ field: 'cashFlow.depreciationAndAmortization', value: Math.abs(d.cashFlow.depreciationAndAmortization) * 1.1 + 1e7 }]
  ];
  let runs = 0;
  for (const [name, d] of Object.entries(BATCH_FIXTURES)) {
    if (!(d.income?.revenue > 0) || ebitdaOf(d) === null) continue;
    const ind = detectIndustry(d.profile.sector, d.profile.industry);
    for (const make of sets) {
      let corrected;
      try { corrected = applyCorrections(d, make(d)).financials; } catch { continue; }   // a refused correction: nothing to layer
      const span = Math.max(Math.abs(ebitdaOf(corrected)), 1e8);
      let prev = -Infinity;
      for (let i = -10; i <= 10; i++) {
        const t = scoreWithEbitdaOverride(corrected, null, ind, { cash: true, amount: i * span * 0.1 }).after.total;
        assert.ok(t >= prev, `${name}: amount step ${i}: ${prev} -> ${t}`);
        prev = t;
      }
      runs++;
    }
  }
  assert.ok(runs > 30, `enough layered sweeps ran (${runs})`);
});
await test('compatibility: a restatement stored before step 3 (value only, no amount) re-scores exactly as before', async () => {
  const { file_id } = await openFile('RICH');
  const p = req(file_id, proposal(9 * B9, 'seller', 'one-off', true));
  acceptAndSign(file_id, p.proposal_id);
  const key = `pulse.file.v1:${file_id}`;
  const rec = JSON.parse(mem.get(key));
  toLegacy(rec);
  for (const q of rec.proposals) { delete q.amount; delete q.baseEbitda; }
  rec.signedScore.scoringRevision = SCORING_REVISION - 1;
  mem.set(key, JSON.stringify(rec));
  const fixed = recomputeSignedScore(file_id);
  assert.deepEqual(fixed.signedScore.score, scoreWithEbitdaOverride(richCompany(), 9 * B9, RICH_IND(), { cash: true }).after);
  assert.equal(fixed.signedScore.kind, 'restatement');
});
await test('fingerprint re-check: refreshed financials stop a correction from being accepted or signed', async () => {
  const { file_id } = await openFile('RICH');
  const p = req(file_id, fix([{ field: 'income.interestExpense', value: 0.9 * B9 }]));
  const saved = mem.get('pulse.fmpCache.v1:RICH');
  saveCached('RICH', richCompany({ income: { revenue: 41 * B9, grossProfit: 13.4 * B9 } }));
  try {
    assert.throws(() => accept(file_id, p.proposal_id), /changed since score/);
    assert.equal(requestState(getFile(file_id).proposals[0]), 'requested');
  } finally { mem.set('pulse.fmpCache.v1:RICH', saved); }
});
await test('revision 5: older signed corrections and restatements are stale and recompute; a missing proposal says so', async () => {
  const { file_id } = await openFile('RICH');
  signBoth(file_id, req(file_id, fix([{ field: 'balance.longTermDebt', value: 20 * B9 }])).proposal_id);
  const key = `pulse.file.v1:${file_id}`;
  const rec = JSON.parse(mem.get(key));
  rec.signedScore.scoringRevision = 4;
  rec.signedScore.score.total -= 3;
  mem.set(key, JSON.stringify(rec));
  assert.equal(signedScoreStatus(getFile(file_id)).stale, true);
  const fixed = recomputeSignedScore(file_id);
  assert.equal(fixed.signedScore.scoringRevision, SCORING_REVISION);
  assert.equal(fixed.signedScore.recomputations.at(-1).previousTotal, rec.signedScore.score.total);
  assert.deepEqual(fixed.signedScore.score, scoreWithCorrections(richCompany(), [{ field: 'balance.longTermDebt', value: 20 * B9 }], RICH_IND()).after);
  // a signed correction whose proposal is gone can't be recomputed
  const broken = JSON.parse(mem.get(key));
  broken.signedScore.scoringRevision = 4;
  broken.proposals = [];
  mem.set(key, JSON.stringify(broken));
  assert.throws(() => recomputeSignedScore(file_id), /can't be recomputed: proposal\(s\) .* missing/);
  // an EBITDA restatement signed under revision 4 (no `kind`) is stale and recomputes as before
  const other = await openFile('CAT');
  const { file } = lockWith(other.file_id);
  const k2 = `pulse.file.v1:${other.file_id}`;
  const r2 = JSON.parse(mem.get(k2));
  r2.signedScore.scoringRevision = 4;
  delete r2.signedScore.kind;
  mem.set(k2, JSON.stringify(r2));
  assert.equal(signedScoreStatus(getFile(other.file_id)).stale, true);
  assert.deepEqual(recomputeSignedScore(other.file_id).signedScore.score, file.signedScore.score);
});

out(`\nfile cap (MAX_FILES = ${MAX_FILES})\n`);
const tick = () => new Promise((r) => setTimeout(r, 2));   // distinct createdAt per file
await test('opening past the cap evicts oldest first and keeps the count <= cap', async () => {
  for (const k of fileKeys()) mem.delete(k);
  const keeper = await openFile('CAT'); await tick();                      // oldest, but has an open proposal
  req(keeper.file_id, proposal(20 * B));
  const recent = await openFile('CAT'); await tick();                      // second oldest, recently locked
  lockWith(recent.file_id);
  const ids = [];
  for (let i = 0; i < MAX_FILES + 5; i++) { ids.push((await openFile('CAT')).file_id); await tick(); }
  assert.equal(fileKeys().length, MAX_FILES);
  const exists = (id) => mem.has(`pulse.file.v1:${id}`);
  assert.ok(exists(keeper.file_id), 'file with an open proposal survives');
  assert.ok(exists(recent.file_id), 'file with a recently locked proposal survives');
  assert.ok(ids.slice(0, 7).every((id) => !exists(id)), 'the 7 oldest unprotected files were evicted');
  assert.ok(ids.slice(7).every(exists), 'everything newer is still there');
  // surviving files still work end to end
  const last = ids[ids.length - 1];
  assert.equal(requestState(lockWith(last).file.proposals[0]), 'accepted');
  const k2 = accept(keeper.file_id, getFile(keeper.file_id).proposals[0].proposal_id);
  assert.equal(requestState(k2.proposals[0]), 'accepted');
});
await test('cap is a hard ceiling: if every file is protected, the oldest protected one goes', async () => {
  for (const k of fileKeys()) mem.delete(k);
  const ids = [];
  for (let i = 0; i < MAX_FILES; i++) {
    const { file_id } = await openFile('CAT'); await tick();
    req(file_id, proposal(20 * B));
    ids.push(file_id);
  }
  await openFile('CAT');
  assert.equal(fileKeys().length, MAX_FILES);
  assert.ok(!mem.has(`pulse.file.v1:${ids[0]}`), 'oldest protected file evicted');
  assert.ok(mem.has(`pulse.file.v1:${ids[1]}`));
});

out('\nSEC statements (default source, revision 14)\n');
{
  const fs = await import('node:fs');
  const { fromCompanyFacts } = await import('../../statements/sec-adapter.js');
  const { saveCachedStatements, loadCachedStatements } = await import('./statementsSource.js');
  const fx = JSON.parse(fs.readFileSync(new URL('../../statements/fixtures/MCD.json', import.meta.url), 'utf8'));
  const mcd = fromCompanyFacts(fx.companyfacts, { submissions: fx.submissions, ticker: 'MCD', fetchedAt: '2026-10-12T08:00:00.000Z' });
  // The statements cache is fresh for 24 hours from fetchedAt: pin the clock an hour after it, so this block does not
  // depend on the day it runs (restored at the end of the block).
  const realNow = Date.now;
  Date.now = () => Date.parse('2026-10-12T09:00:00.000Z');
  let calls = 0;
  const api = (status, body) => async (url) => { calls++; assert.match(url, /^\/api\/statements\?ticker=MCD$/); return { ok: status === 200, status, json: async () => body }; };

  await test('openFile defaults to SEC: fetches /api/statements once, caches it, scores the statements', async () => {
    calls = 0;
    const f = await openFileAny('MCD', { fetchImpl: api(200, { statements: mcd }) });
    assert.equal(calls, 1);
    const rec = getFile(f.file_id);
    assert.equal(rec.statementSource, 'SEC');
    assert.ok(!('statements' in rec), 'statements live in the cache, not on the record');
    assert.equal(loadCachedStatements('MCD').statements.period.accession, mcd.period.accession);
    assert.deepEqual(f.score, calculateWith(mcd));
    await openFileAny('MCD', { fetchImpl: api(200, { statements: mcd }) });
    assert.equal(calls, 1, 'a fresh cache entry is used, no second request');
  });
  await test('runtime data checks: the record carries the statements\' checks; the fingerprint ignores them', async () => {
    const f = await openFileAny('MCD');
    const rec = getFile(f.file_id);
    assert.deepEqual(rec.dataChecks, mcd.dataChecks);
    assert.ok(rec.dataChecks.passed > 0);
    const { dataFingerprint } = await import('./fileContract.js');
    const { dataChecks: _omit, ...without } = mcd;
    assert.equal(dataFingerprint(without), dataFingerprint(mcd), 'files from before the checks still verify');
  });
  await test('non-scoring standard lines (extraLines, prior; brief 2.4): statements with and without them fingerprint the same', async () => {
    const { dataFingerprint } = await import('./fileContract.js');
    const withLines = { ...mcd, extraLines: { propertyPlantEquipmentNet: 37e9, depreciation: 1.9e9, origin: { depreciation: 'tag Depreciation' } },
      prior: { periodEnd: '2024-12-31', balance: { totalAssets: 55e9, propertyPlantEquipmentNet: 36e9 }, source: 'the 10-K\'s comparative column (its own facts)' } };
    assert.equal(dataFingerprint(withLines), dataFingerprint(mcd), 'files opened before the lines still verify');
    assert.notEqual(dataFingerprint({ ...mcd, balance: { ...mcd.balance, propertyPlantEquipmentNet: 37e9 } }), dataFingerprint(mcd), 'inside the scored statement a line would change it');
  });
  await test('going-concern finding: carried on the record, outside the fingerprint (files from before it still verify)', async () => {
    const { dataFingerprint } = await import('./fileContract.js');
    const withGc = { ...mcd, goingConcern: { checked: true, stated: true, sentence: 'There is substantial doubt about our ability to continue as a going concern.', location: 'notes to the financial statements' } };
    assert.equal(dataFingerprint(withGc), dataFingerprint(mcd));
    const rec = getFile((await openFileAny('MCD')).file_id);
    assert.ok('goingConcern' in rec);
  });
  await test('a signed score carries the SEC data-source stamp (form, accession, period end, fetch time)', async () => {
    const f = await openFileAny('MCD');
    const p = req(f.file_id, { input: 'ebitda', value: 15.5 * B, reason: 'one-off', party: 'seller', cash: false });
    acceptAndSign(f.file_id, p.proposal_id);
    const ds = getFile(f.file_id).signedScore.dataSource;
    assert.deepEqual(ds, { source: 'SEC', form: '10-K', accession: mcd.period.accession, periodEnd: '2025-12-31', filed: mcd.period.filed, fetchedAt: '2026-10-12T08:00:00.000Z' });
    assert.equal(getFile(f.file_id).signedScore.scoringRevision, SCORING_REVISION);
  });
  await test('an FMP-connector file is stamped FMP', async () => {
    const f = await openFile('RICH');
    const p = req(f.file_id, { input: 'ebitda', value: 7 * B, reason: 'one-off', party: 'seller', cash: false });
    acceptAndSign(f.file_id, p.proposal_id);
    assert.equal(getFile(f.file_id).signedScore.dataSource.source, 'FMP');
  });
  await test('statements refetched with different data: accepting refuses with a clear error, nothing changed', async () => {
    const f = await openFileAny('MCD');
    const p = req(f.file_id, { input: 'ebitda', value: 15.5 * B, reason: 'one-off', party: 'seller', cash: false });
    const changed = structuredClone(mcd); changed.income.revenue += 1;
    saveCachedStatements('MCD', changed);
    assert.throws(() => accept(f.file_id, p.proposal_id), /cached statements for MCD changed/);
    assert.equal(requestState(getFile(f.file_id).proposals[0]), 'requested');
    saveCachedStatements('MCD', mcd);
  });
  await test('provided statements (Admin snapshot handoff) are kept on the record; no request', async () => {
    const f = await openFileAny('ZZZ', { statements: mcd, fetchImpl: () => { throw new Error('no request expected'); } });
    assert.ok(getFile(f.file_id).statements);
    assert.equal(getFile(f.file_id).dataSource, 'provided');
  });
  await test('no statements, no score: the service\'s refusal reaches the caller; SEC busy falls back to a stale cache entry', async () => {
    await assert.rejects(openFileAny('XXX', { fetchImpl: async () => ({ ok: false, status: 422, json: async () => ({ error: { code: 'foreign-filer', message: 'XXX: reports under IFRS' } }) }) }),
      (e) => e.code === 'foreign-filer' && /IFRS/.test(e.message));
    mem.set('pulse.statements.v1:MCD', JSON.stringify({ fetchedAt: '2020-01-01T00:00:00.000Z', statements: mcd }));
    const f = await openFileAny('MCD', { fetchImpl: async () => ({ ok: false, status: 503, json: async () => ({ error: { code: 'sec-busy', message: 'SEC is busy, try again' } }) }) });
    assert.equal(getFile(f.file_id).dataSource, 'cache (stale)');
  });
  Date.now = realNow;
}
function calculateWith(st) { const s = structuredClone(st); return calculateFullScoreRef(s, detectIndustry(s.profile.sector, s.profile.industry)); }

out('\nYour files (browser-local list)\n');
await test('new records carry a display summary and the scoring revision; listFiles lists them newest first', async () => {
  const f = await openFile('RICH');
  const rec = getFile(f.file_id);
  assert.equal(rec.scoringRevision, SCORING_REVISION);
  assert.deepEqual(Object.keys(rec.display).sort(), ['accession', 'companyName', 'fiscalYear', 'form', 'industry', 'periodEnd']);
  assert.equal(rec.display.companyName, 'Rich Industrial');
  const list = listFiles();
  assert.equal(list[0].file_id, f.file_id, 'newest first');
  const row = list[0];
  assert.equal(row.ticker, 'RICH'); assert.equal(row.filedTotal, f.score.total); assert.equal(row.signed, null);
  assert.equal(row.statementSource, 'FMP');
  for (let i = 1; i < list.length; i++) assert.ok((list[i - 1].createdAt || '') >= (list[i].createdAt || ''));
});
await test('a signed file reports its agreed score, kind and locked proposals', async () => {
  const f = await openFile('RICH');
  const p = req(f.file_id, { input: 'ebitda', value: 7 * B, reason: 'one-off', party: 'seller', cash: false });
  acceptAndSign(f.file_id, p.proposal_id);
  const row = listFiles().find((r) => r.file_id === f.file_id);
  assert.equal(row.signed.kind, 'restatement'); assert.equal(row.signed.stale, false); assert.equal(row.lockedProposals, 1);
});
await test('an older record without display or revision still lists, falling back to the ticker', async () => {
  const f = await openFile('RICH');
  const rec = getFile(f.file_id); delete rec.display; delete rec.scoringRevision;
  mem.set(`pulse.file.v1:${f.file_id}`, JSON.stringify(rec));
  const row = listFiles().find((r) => r.file_id === f.file_id);
  assert.equal(row.display, null); assert.equal(row.scoringRevision, null); assert.equal(row.ticker, 'RICH');
});
await test('deleteFile removes one record and nothing else', async () => {
  for (const k of [...mem.keys()]) if (k.startsWith('pulse.file.v1:')) mem.delete(k);   // earlier tests fill the 100-file cap
  const a = await openFile('RICH'), b = await openFile('RICH');
  const before = listFiles().length;
  assert.equal(deleteFile(a.file_id), true);
  assert.equal(listFiles().length, before - 1);
  assert.throws(() => getFile(a.file_id), /Unknown file_id/);
  assert.ok(getFile(b.file_id));
  assert.equal(deleteFile(a.file_id), false, 'already gone');
});

out('\nrequest states and older records\n');
await test('older two-party records are read as they are: locked -> accepted and signed (signer = the second signature), declined -> rejected', async () => {
  const { file_id } = await openFile('CAT');
  const a = req(file_id, proposal(20 * B, 'seller'));
  acceptAndSign(file_id, a.proposal_id);
  const open = req(file_id, proposal(21 * B, 'seller'));
  const key = `pulse.file.v1:${file_id}`;
  const before = structuredClone(getFile(file_id).signedScore);
  const rec = toLegacy(JSON.parse(mem.get(key)));
  rec.proposals.push({ ...structuredClone(rec.proposals[1]), proposal_id: `${file_id}/p3`, status: { state: 'declined', by: 'buyer', at: '2026-10-12T10:00:00.000Z', reason: 'recurs' } });
  rec.proposals.push({ ...structuredClone(rec.proposals[1]), proposal_id: `${file_id}/p4`, status: { state: 'withdrawn', by: 'seller', at: '2026-10-12T10:00:00.000Z' } });
  rec.proposals.push({ ...structuredClone(rec.proposals[1]), proposal_id: `${file_id}/p5`, status: { state: 'agreed', by: 'buyer', at: '2026-10-12T10:00:00.000Z' }, locked: true });
  mem.set(key, JSON.stringify(rec));
  const text = mem.get(key);
  const f = getFile(file_id);
  assert.deepEqual(f.proposals.map(requestState), ['accepted', 'requested', 'rejected', 'withdrawn', 'accepted']);
  assert.deepEqual(requestedBy(f.proposals[0]), { name: 'seller', role: null }, 'role not recorded');
  assert.deepEqual(signatureOf(f), { by: 'counterparty', at: f.proposals[0].lockedAt });
  assert.deepEqual(f.signedScore.score, before.score, 'the Signed score reads back unchanged');
  assert.equal(changedSinceSigned(f), false);
  listFiles(); adjustedScore(file_id);
  assert.equal(mem.get(key), text, 'reading never rewrites the record');
  // and the old open request can be decided under the new model
  accept(file_id, open.proposal_id);
  assert.equal(changedSinceSigned(getFile(file_id)), true);
});
await test('ifAccepted: what a requested adjustment would make the Adjusted score, never stored', async () => {
  const { file_id } = await openFile('RICH');
  acceptAndSign(file_id, req(file_id, fix([{ field: 'balance.cashAndCashEquivalents', value: 6 * B9 }])).proposal_id);
  const r = req(file_id, { input: 'ebitda', amount: 0.4 * B9, cash: true, reason: 'one-off', party: 'seller' });
  const before = mem.get(`pulse.file.v1:${file_id}`);
  const preview = ifAccepted(file_id, r.proposal_id);
  assert.equal(mem.get(`pulse.file.v1:${file_id}`), before, 'nothing stored');
  accept(file_id, r.proposal_id);
  assert.deepEqual(adjustedScore(file_id).score, preview.score);
  assert.deepEqual(signScore(file_id, 'user').signedScore.score, preview.score);
});
await test('listFiles: the Signed score with its signer, accepted and requested counts, changed since signed', async () => {
  const { file_id } = await openFile('CAT');
  acceptAndSign(file_id, req(file_id, proposal(20 * B)).proposal_id, 'Jane Credit');
  req(file_id, proposal(21 * B));
  accept(file_id, req(file_id, proposal(22 * B)).proposal_id);
  const row = listFiles().find((r) => r.file_id === file_id);
  assert.equal(row.signed.by, 'Jane Credit');
  assert.deepEqual([row.lockedProposals, row.openProposals, row.changedSinceSigned], [2, 1, true]);
});

out('\nadditional data: trade payment experience (step 4, first slice)\n');
const todayIso = () => new Date().toISOString().slice(0, 10);
const payment = (over = {}) => ({ field: 'trade.payment', observedAt: todayIso(), dbt: 40, tradeLines: 9, source: 'Trade data provider', default: null, ...over });
const payReq = (fileId, items, level = 'third-party') => request(fileId, { input: 'additional', items, reason: 'Trade references', requester: { name: 'user', role: 'user' }, evidence: { level, text: 'Provider report 2026-10' } });
await test('payment data is requested, decided and signed like any request; the evidence level of the request is the observation level', async () => {
  const { file_id, score } = await openFile('CAT');
  const p = payReq(file_id, [payment()]);
  assert.equal(p.items[0].level, 'third-party');
  assert.equal(adjustedScore(file_id), null, 'requested, not accepted: no Adjusted score yet');
  accept(file_id, p.proposal_id);
  const adj = adjustedScore(file_id);
  const obs = [{ observedAt: todayIso(), dbt: 40, tradeLines: 9, source: 'Trade data provider', level: 'third-party', default: null }];
  assert.deepEqual(adj.score, applyAdditionalData(score, obs, { asOf: todayIso() }));
  assert.equal(adj.total, score.total, 'rules 3: days beyond terms is a fact, no points');
  assert.deepEqual(getFile(file_id).baseScore, score, 'the Filed score is untouched');
  const f = signScore(file_id, 'Jane');
  assert.equal(f.signedScore.kind, 'additional');
  assert.equal(f.signedScore.asOf, todayIso());
  assert.equal(f.signedScore.additionalDataRules, ADDITIONAL_DATA_RULES.version);
  assert.deepEqual(f.signedScore.score, adj.score);
});
await test('refusals: a future date, a bad DBT or no source; nothing stored', async () => {
  const { file_id } = await openFile('CAT');
  assert.throws(() => payReq(file_id, [payment({ observedAt: '2099-01-01' })]), /in the future/);
  assert.throws(() => payReq(file_id, [payment({ dbt: 'late' })]), /dbt/);
  assert.throws(() => payReq(file_id, [payment({ source: '' })]), /source/);
  assert.equal(getFile(file_id).proposals.length, 0);
});
await test('the Filed score is identical for any as-of date; the Adjusted score fades with it; the Signed score keeps its own as-of date', async () => {
  const { file_id, score } = await openFile('CAT');
  decide(file_id, payReq(file_id, [payment({ observedAt: '2026-01-01', dbt: 60, default: { daysPastDue: 120 } })]).proposal_id, { decision: 'accept', by: 'user', defaultNature: 'credit' });
  const near = adjustedScore(file_id, { asOf: '2026-02-01' }), far = adjustedScore(file_id, { asOf: '2028-12-31' });
  assert.ok(near.total < far.total, 'the default has faded by the later date');
  assert.equal(far.total, score.total, 'faded out completely');
  assert.deepEqual(getFile(file_id).baseScore, score);
  const signed = signScore(file_id, 'Jane').signedScore;
  const key = `pulse.file.v1:${file_id}`;
  const rec = JSON.parse(mem.get(key));
  rec.signedScore.scoringRevision = SCORING_REVISION - 1;
  mem.set(key, JSON.stringify(rec));
  const fixed = recomputeSignedScore(file_id).signedScore;
  assert.equal(fixed.asOf, signed.asOf, 'the recompute keeps the as-of date it was signed for');
  assert.deepEqual(fixed.score, signed.score);
});
await test('payment data sits on top of accepted corrections and a restatement; accept with a changed DBT counts the accepted figure', async () => {
  const { file_id } = await openFile('RICH');
  acceptAndSign(file_id, req(file_id, fix([{ field: 'balance.cashAndCashEquivalents', value: 6 * B9 }])).proposal_id);
  const before = adjustedScore(file_id);
  const p = payReq(file_id, [payment({ dbt: 50 })], 'signed-document');
  accept(file_id, p.proposal_id, 'Jane', { items: [payment({ dbt: 20 })] });
  const r = adjustedScore(file_id);
  assert.equal(r.score.ruleEffects.additionalData.payment.observations[0].dbt, 20, 'the accepted figure counts');
  assert.equal(r.score.ruleEffects.additionalData.before, before.total, 'applied on top of the accepted correction');
  assert.ok(r.total <= before.total);
  assert.equal(changedSinceSigned(getFile(file_id)), true);
});

await test('a payment default needs the user\'s choice: credit-related caps the score, a commercial dispute never does (rules 3: days beyond terms a fact)', async () => {
  const { file_id, score } = await openFile('CAT');
  const withDefault = (dbt) => payReq(file_id, [payment({ dbt, default: { daysPastDue: 120, amount: 40000 } })], 'signed-document');
  const a = withDefault(30);
  assert.throws(() => accept(file_id, a.proposal_id), /credit-related .* or a commercial dispute/);
  assert.equal(ifAccepted(file_id, a.proposal_id).score.ruleEffects.additionalData.defaultCap?.cap, ADDITIONAL_DATA_RULES.paymentDefault.cap, 'the preview shows the stricter case');
  const undocumented = ifAccepted(file_id, a.proposal_id, { defaultNature: 'dispute' }).cap;
  assert.ok(!undocumented.applied, 'the beta (owner, 2026-10-22): the limit on undocumented entries is off, so an undocumented dispute counts in full');
  decide(file_id, a.proposal_id, { decision: 'accept', by: 'Jane', defaultNature: 'dispute', documents: DOC });
  const dispute = adjustedScore(file_id);
  assert.equal(dispute.score.ruleEffects.additionalData.defaultCap, null, 'a dispute never caps');
  assert.equal(dispute.total, score.total, 'rules 3: days beyond terms takes no points');
  assert.equal(getFile(file_id).proposals[0].decision.defaultNature, 'dispute');
  const b = withDefault(30);
  decide(file_id, b.proposal_id, { decision: 'accept', by: 'Jane', defaultNature: 'credit' });
  const credit = adjustedScore(file_id);
  assert.ok(credit.total <= ADDITIONAL_DATA_RULES.paymentDefault.cap, 'credit-related: capped');
  assert.ok(credit.total <= dispute.total);
});

out('\nperiod binding (step 3)\n');
const atPeriod = (date, fy) => { const f = structuredClone(BATCH_FIXTURES.CAT); f.income.date = date; f.income.fiscalYear = fy; return f; };
await test('a newer period lapses requests on the older file; its Signed score stays; requests, decisions and signing there are refused', async () => {
  const old = await openFile('PER1', { raw: atPeriod('2024-12-31', '2024') });
  const agreed = req(old.file_id, proposal(30 * B, 'seller'));
  acceptAndSign(old.file_id, agreed.proposal_id);
  const open = req(old.file_id, proposal(31 * B, 'seller'));
  const same = await openFile('PER1', { raw: atPeriod('2024-12-31', '2024') });   // the same period again: not newer
  assert.equal(requestState(getFile(old.file_id).proposals[1]), 'requested');
  assert.equal(periodStatus(old.file_id).supersededBy, null);
  const newer = await openFile('PER1', { raw: atPeriod('2025-12-31', '2025') });
  const f = getFile(old.file_id);
  assert.equal(requestState(f.proposals[1]), 'lapsed');
  assert.match(f.proposals[1].status.reason, /newer filed period FY2025 \(period ended 2025-12-31\)/);
  assert.equal(requestState(f.proposals[0]), 'accepted', 'a decision is about its period and stays');
  assert.ok(f.signedScore, 'the agreed score is kept');
  assert.throws(() => accept(old.file_id, open.proposal_id), /is lapsed \(newer filed period/);
  assert.throws(() => req(old.file_id, proposal(32 * B, 'seller')), /older period.*Request changes on that score instead/);
  assert.throws(() => signScore(old.file_id, 'user'), /older period.*Sign on that score instead/);
  const st = periodStatus(old.file_id, new Date('2026-10-12T00:00:00Z'));
  assert.deepEqual({ end: st.periodEnd, age: st.ageMonths, by: st.supersededBy.file_id, fy: st.supersededBy.fiscalYear },
    { end: '2024-12-31', age: 21, by: newer.file_id, fy: '2025' });
  const rows = listFiles();
  assert.equal(rows.find((r) => r.file_id === old.file_id).supersededBy, newer.file_id);
  assert.equal(rows.find((r) => r.file_id === same.file_id).supersededBy, newer.file_id);
  assert.equal(rows.find((r) => r.file_id === newer.file_id).supersededBy, null);
});
await test('deciding checks the period again: a newer file that appeared meanwhile lapses the request', async () => {
  const old = await openFile('PER2', { raw: atPeriod('2024-12-31', '2024') });
  const p = req(old.file_id, proposal(30 * B, 'seller'));
  const rec = JSON.parse(mem.get(`pulse.file.v1:${old.file_id}`));   // a newer file written without openFile (e.g. another tab)
  rec.file_id = 'file_PER2_later'; rec.display = { ...rec.display, periodEnd: '2025-12-31', fiscalYear: '2025' }; rec.proposals = [];
  mem.set('pulse.file.v1:file_PER2_later', JSON.stringify(rec));
  assert.throws(() => accept(old.file_id, p.proposal_id), /is lapsed/);
  assert.equal(getFile(old.file_id).proposals[0].decision, undefined, 'no decision recorded');
});

out('\nV1 single-user entries, additional debt and 12-month obligations (2026-10-15)\n');
const B9x = 1e9;
await test('enter: requested and accepted by the same user in one step; recorded with who, when, before/after, note, an empty documents slot', async () => {
  const { file_id } = await openFile('RICH');
  const before = getFile(file_id).baseScore.total;
  const f = enter(file_id, { by: 'Pat', reason: 'as observed', input: 'additional', items: [{ field: 'balance.additionalDebt', type: 'factoringRecourse', amount: 6 * B9x, note: 'per the CFO call' }] });
  const p = f.proposals.at(-1);
  assert.equal(requestState(p), 'accepted');
  assert.deepEqual({ requester: p.requester, by: p.status.by, decidedBy: p.decision.by }, { requester: { name: 'Pat', role: 'user' }, by: 'Pat', decidedBy: 'Pat' });
  assert.ok(p.proposedAt && p.status.at, 'when');
  assert.equal(p.effect.scoreBefore, before);
  assert.ok(p.effect.scoreAfter < before, 'more debt lowers the score');
  assert.ok(p.effect.lines.some((l) => l.field === 'balance.totalDebt' && l.after > l.before), 'the lines before / after');
  assert.deepEqual(p.documents, []);
  assert.equal(p.items[0].note, 'per the CFO call');
  assert.equal(p.reason, 'as observed', 'every entry carries its reason (owner, 2026-10-22)');
  assert.deepEqual(p.evidence, { level: null, text: null }, 'no evidence required');
  assert.equal(adjustedScore(file_id).total, p.effect.scoreAfter);
});
await test('every entry needs a short reason (owner, 2026-10-22; until then only one that raised the score)', async () => {
  const { file_id } = await openFile('RICH');
  const U = 'balance.undrawnCommittedFacilities';
  const g = enter(file_id, { by: 'Pat', reason: 'as observed', input: 'additional', items: [{ field: 'obligations.next12Months', type: 'settlement', amount: 30 * B9x }] });
  assert.equal(g.proposals[0].reason, 'as observed', 'an obligation lowers the score: its reason is still required');
  assert.throws(() => enter(file_id, { by: 'Pat', input: 'additional', items: [{ field: 'obligations.next12Months', type: 'settlement', amount: 30 * B9x }] }), /Type a one-line reason for this entry/);
  assert.ok(g.proposals[0].effect.scoreAfter < g.proposals[0].effect.scoreBefore);
  assert.throws(() => enter(file_id, { by: 'Pat', input: 'additional', items: [{ field: U, value: 20 * B9x }] }), /raises the score from \d+ to \d+: type a one-line reason/);
  assert.equal(getFile(file_id).proposals.length, 1, 'nothing stored by the refusal');
  const f = enter(file_id, { by: 'Pat', input: 'additional', items: [{ field: U, value: 20 * B9x }], reason: 'Revolver per the credit agreement' });
  assert.equal(f.proposals[1].reason, 'Revolver per the credit agreement');
  assert.ok(!('evidence' in f.proposals[1].items[0]), 'no evidence needed for credit lines');
});
await test('supplier finance is moved, not added; a refused entry stores nothing; signed scores carry the entries and the rules version', async () => {
  const { file_id } = await openFile('RICH');
  const ap = getFile(file_id).baseScore && richCompany().balance.accountPayables;
  assert.throws(() => enter(file_id, { by: 'Pat', reason: 'as observed', input: 'additional', items: [{ field: 'balance.additionalDebt', type: 'supplierFinance', amount: ap * 2 }] }), /exceeds accounts payable/);
  assert.equal(getFile(file_id).proposals.length, 0);
  enter(file_id, { by: 'Pat', reason: 'as observed', input: 'additional', items: [{ field: 'balance.additionalDebt', type: 'supplierFinance', amount: ap / 2, dueWithin12Months: ap / 4 }] });
  enter(file_id, { by: 'Pat', reason: 'as observed', input: 'additional', items: [{ field: 'balance.additionalDebt', type: 'guaranteeExposure', amount: 9 * B9x }] });
  const signed = signScore(file_id, 'Pat').signedScore;
  assert.equal(signed.additionalDebtRules, 2);
  assert.equal(signed.additionalDebt.entries.length, 2);
  assert.ok(signed.additionalDebt.lines.some((l) => l.field === 'balance.accountPayables' && l.after < l.before));
  assert.ok(!signed.additionalDebt.lines.some((l) => l.field === 'balance.totalLiabilities'), 'total liabilities unchanged');
  assert.equal(signed.score.information.guaranteeExposure.value, 9 * B9x, 'the exposure is shown, not scored');
});
await test('additional debt layers under corrections and a restatement; the Filed score never changes', async () => {
  const { file_id } = await openFile('RICH');
  const filed = getFile(file_id).baseScore.total;
  enter(file_id, { by: 'Pat', reason: 'as observed', input: 'additional', items: [{ field: 'balance.additionalDebt', type: 'other', amount: 5 * B9x, dueWithin12Months: 1 * B9x }] });
  const a = adjustedScore(file_id).total;
  enter(file_id, { by: 'Pat', reason: 'as observed', input: 'correction', corrections: [{ field: 'balance.cashAndCashEquivalents', value: 2 * B9x }] });
  const b = adjustedScore(file_id).total;
  assert.ok(b <= a, 'less cash on top of the debt');
  assert.equal(getFile(file_id).baseScore.total, filed);
  assert.equal(adjustedScore(file_id).record.additionalDebt.entries.length, 1, 'the debt entry is carried under the correction');
});

await test('the floor: entries that add debt never raise the score (NEE, DUK, STRESS_BANKRUPT and BA, where factoring lifts ratios by arithmetic)', async () => {
  const AM = [0.001, 0.01, 0.03, 0.1, 0.2, 0.4, 0.7, 1, 1.5, 2.5];
  const floored = [];
  for (const t of ['NEE', 'DUK', 'STRESS_BANKRUPT', 'BA']) {
    const { file_id } = await openFile(`FLOOR_${t}`, { raw: structuredClone(BATCH_FIXTURES[t]) });
    const base = Math.max(Math.abs(BATCH_FIXTURES[t].income.revenue || 0), 1e8);
    for (const [type, extra] of [['factoringRecourse', {}], ['other', { funds: 'noncurrent', dueWithin12Months: 0 }], ['other', { funds: 'balance.cashAndCashEquivalents' }]]) {
      for (const x of AM) {
        const p = previewEntry(file_id, { items: [{ field: 'balance.additionalDebt', type, amount: x * base, ...extra }] });
        assert.ok(p.after <= p.before, `${t} ${type} ${x}: ${p.before} -> ${p.after}`);
        if (p.floor) { assert.ok(p.floor.withDebt > p.floor.withoutDebt && p.after === p.floor.withoutDebt, `${t}: both figures`); floored.push(`${t} ${type}`); }
      }
    }
  }
  // BA (revision 25): never raised through the contract (its rise needs every classification re-derived), so no floor needed
  for (const t of ['NEE', 'DUK', 'STRESS_BANKRUPT']) assert.ok(floored.some((f) => f.startsWith(t)), `the floor applies on ${t}`);
  // entered with no reason (it does not raise the score); the Adjusted and Signed records carry both figures
  const { file_id } = await openFile('FLOOR_DUK2', { raw: structuredClone(BATCH_FIXTURES.DUK) });
  // the first amount where DUK's factoring is floored (0.2 x revenue until revision 35; revision 36's points move it)
  const amt = [0.2, 0.1, 0.4, 0.03, 0.7, 1, 0.01].map((x) => x * BATCH_FIXTURES.DUK.income.revenue)
    .find((a) => previewEntry(file_id, { items: [{ field: 'balance.additionalDebt', type: 'factoringRecourse', amount: a }] }).floor);
  const p = previewEntry(file_id, { items: [{ field: 'balance.additionalDebt', type: 'factoringRecourse', amount: amt }] });
  assert.ok(p.floor, 'DUK: factoring floored');
  enter(file_id, { by: 'Pat', reason: 'as observed', input: 'additional', items: [{ field: 'balance.additionalDebt', type: 'factoringRecourse', amount: amt }] });
  const adj = adjustedScore(file_id);
  assert.equal(adj.total, p.floor.withoutDebt);
  assert.deepEqual(adj.record.additionalDebt.floor, p.floor);
  assert.ok(adj.record.additionalDebt.lines.some((l) => l.field === 'balance.totalDebt'), 'the trace still lists the lines');
  // an obligation on top still counts (it is not debt; the floor keeps it in both figures)
  enter(file_id, { by: 'Pat', reason: 'as observed', input: 'additional', items: [{ field: 'obligations.next12Months', type: 'settlement', amount: 0.3 * BATCH_FIXTURES.DUK.income.revenue }] });
  assert.ok(adjustedScore(file_id).total <= adj.total);
  assert.deepEqual(signScore(file_id, 'Pat').signedScore.additionalDebt.floor !== undefined, true);
});


out('\npayment experience per company (V1 build step 4, rules 3)\n');
{
  const day = (n) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
  const R = ADDITIONAL_DATA_RULES;
  await test('rules 3: days beyond terms is a fact (no score change); a credit-related default 90+ days past due caps; a dispute does not', async () => {
    const { file_id, score } = await openFile('PAY1', { raw: structuredClone(BATCH_FIXTURES.CAT) });
    enterPayment(file_id, { observedAt: day(5), termsDays: 30, daysBeyondTerms: 45, note: 'slow since the summer' }, { by: 'Pat', reason: 'as observed' });
    const a = adjustedScore(file_id);
    assert.equal(a.total, score.total, 'days beyond terms: no points');
    assert.equal(a.score.ruleEffects.additionalData.payment.observations[0].dbt, 45, 'shown as a fact');
    assert.equal(a.score.ruleEffects.additionalData.payment.observations[0].level, 'own-records');
    assert.equal(previewPayment(file_id, { observedAt: day(1), daysPastDue: 95, nature: 'dispute' }).after, score.total, 'a dispute never caps');
    const p = previewPayment(file_id, { observedAt: day(1), daysPastDue: 95, nature: 'credit' });
    assert.ok(p.isDefault && p.after <= R.paymentDefault.cap && p.defaultCap, 'preview: the cap');
    enterPayment(file_id, { observedAt: day(1), daysPastDue: 95, amountOverdue: 120000, nature: 'credit' }, { by: 'Pat', reason: 'as observed' });
    assert.equal(adjustedScore(file_id).total, Math.min(score.total, R.paymentDefault.cap));
    assert.deepEqual(getFile(file_id).baseScore, score, 'the Filed score never changes');
  });
  await test('refusals: a future date, nothing to record, a default without its nature, nature without a default, a paid-in-full date before the observation; nothing stored', async () => {
    const { file_id } = await openFile('PAY2', { raw: structuredClone(BATCH_FIXTURES.CAT) });
    assert.throws(() => enterPayment(file_id, { observedAt: '2099-01-01', daysBeyondTerms: 10 }, { by: 'Pat', reason: 'as observed' }), /future/);
    assert.throws(() => enterPayment(file_id, { observedAt: day(1) }, { by: 'Pat', reason: 'as observed' }), /days beyond terms, days past due, or a default notice/);
    assert.throws(() => enterPayment(file_id, { observedAt: day(1), daysPastDue: 120 }, { by: 'Pat', reason: 'as observed' }), /needs its nature/);
    assert.throws(() => enterPayment(file_id, { observedAt: day(1), creditorNotice: true }, { by: 'Pat', reason: 'as observed' }), /needs its nature/);
    assert.throws(() => enterPayment(file_id, { observedAt: day(1), daysBeyondTerms: 10, nature: 'credit' }, { by: 'Pat', reason: 'as observed' }), /only to a default/);
    assert.throws(() => enterPayment(file_id, { observedAt: day(5), daysPastDue: 100, nature: 'credit', curedAt: day(9) }, { by: 'Pat', reason: 'as observed' }), /before the date observed/);
    assert.throws(() => enterPayment(file_id, { observedAt: day(1), daysBeyondTerms: 10 }, {}), /by/);
    assert.equal(paymentHistory(file_id).entries.length, 0);
  });
  await test('edit adds version 2 (it counts, version 1 kept); remove needs a reason, stops counting, stays in the history; a cured default keeps its fade', async () => {
    const { file_id, score } = await openFile('PAY3', { raw: structuredClone(BATCH_FIXTURES.CAT) });
    const v1 = enterPayment(file_id, { observedAt: day(10), daysPastDue: 100, nature: 'credit' }, { by: 'Pat', reason: 'as observed' });
    assert.equal(adjustedScore(file_id).total, Math.min(score.total, R.paymentDefault.cap));
    assert.throws(() => editPayment(file_id, v1.entry_id, { observedAt: day(10), daysPastDue: 100, nature: 'dispute', note: 'disputed invoice' }, { by: 'Pat' }), /raises the score from \d+ to \d+: type a one-line reason/);   // QA Q4
    const v2 = editPayment(file_id, v1.entry_id, { observedAt: day(10), daysPastDue: 100, nature: 'dispute', note: 'disputed invoice' }, { by: 'Pat', reason: 'customer disputes the invoice' });
    assert.equal(v2.editReason, 'customer disputes the invoice');
    assert.equal(v2.version, 2);
    const capped = adjustedScore(file_id);
    assert.ok(!capped.record.governance.undocumentedCap.applied && capped.total === score.total, 'the beta: the limit is off, so the undocumented version 2 counts in full');
    attachDocuments(file_id, { entryId: v1.entry_id }, DOC, { by: 'Pat' });   // version 3: the same figures, documented
    assert.equal(adjustedScore(file_id).total, score.total, 'version 2 counts');
    const h = paymentHistory(file_id).entries[0];
    assert.deepEqual(h.versions.map((v) => [v.version, v.nature]), [[1, 'credit'], [2, 'dispute'], [3, 'dispute']], 'version 1 kept');
    const v3 = editPayment(file_id, v1.entry_id, { observedAt: day(10), daysPastDue: 100, nature: 'credit', curedAt: day(2) }, { by: 'Pat', reason: 'as observed' });
    assert.equal(v3.curedAt, day(2));
    assert.equal(adjustedScore(file_id).total, Math.min(score.total, R.paymentDefault.cap), 'cured: recorded with its date; the fade is unchanged');
    assert.throws(() => removePayment(file_id, v1.entry_id, { by: 'Pat' }), /reason/);
    removePayment(file_id, v1.entry_id, { by: 'Pat', reason: 'Entered on the wrong company' });
    const removed = adjustedScore(file_id);
    assert.ok(!removed || (removed.total === score.total && !removed.record.governance.undocumentedCap.applied), 'removed without a document: the removal counts in full (the beta: the limit is off)');
    const after = paymentHistory(file_id).entries[0];
    assert.equal(after.current.state, 'removed');
    assert.equal(after.current.removedReason, 'Entered on the wrong company');
    assert.equal(after.versions.length, 5, 'every version kept');
    assert.throws(() => editPayment(file_id, v1.entry_id, { observedAt: day(1), daysBeyondTerms: 5 }, { by: 'Pat', reason: 'as observed' }), /was removed/);
  });
  await test('per company across periods: an entry on one period\'s file counts on the next period\'s file of the same company', async () => {
    const atP = (date, fy) => { const f = structuredClone(BATCH_FIXTURES.CAT); f.income.date = date; f.income.fiscalYear = fy; return f; };
    const old = await openFile('PAYP', { raw: atP('2024-12-31', '2024') });
    enterPayment(old.file_id, { observedAt: day(3), daysPastDue: 120, nature: 'credit' }, { by: 'Pat', reason: 'as observed' });
    const next = await openFile('PAYP', { raw: atP('2025-12-31', '2025') });
    assert.equal(counterpartyKey(getFile(next.file_id)), counterpartyKey(getFile(old.file_id)));
    assert.ok(adjustedScore(next.file_id).total <= R.paymentDefault.cap, 'the default caps the newer file too');
    assert.equal(paymentHistory(next.file_id).entries.length, 1);
    const other = await openFile('PAYQ', { raw: structuredClone(BATCH_FIXTURES.CAT) });
    assert.equal(adjustedScore(other.file_id), null, 'another company is untouched');
  });
  await test('SEC files key on the CIK (display.cik), not the ticker', async () => {
    const fs = await import('node:fs');
    const { fromCompanyFacts } = await import('../../statements/sec-adapter.js');
    const fx = JSON.parse(fs.readFileSync(new URL('../../statements/fixtures/MCD.json', import.meta.url), 'utf8'));
    const st = fromCompanyFacts(fx.companyfacts, { submissions: fx.submissions, ticker: 'MCD', fetchedAt: '2026-10-12T08:00:00.000Z' });
    const f = await openFileAny('MCD', { statements: st });
    assert.match(counterpartyKey(getFile(f.file_id)), /^\d{10}$/);
    assert.equal(getFile(f.file_id).display.cik, counterpartyKey(getFile(f.file_id)));
  });
  await test('revision 44: on a restaurant a lease entered from the leases flag is not counted (the lease line already is), with its note; a hand entry is', async () => {
    const fs = await import('node:fs');
    const { fromCompanyFacts } = await import('../../statements/sec-adapter.js');
    const fx = JSON.parse(fs.readFileSync(new URL('../../statements/fixtures/MCD.json', import.meta.url), 'utf8'));
    const st = fromCompanyFacts(fx.companyfacts, { submissions: fx.submissions, ticker: 'MCD', fetchedAt: '2026-10-12T08:00:00.000Z' });
    st.balance.operatingLeaseLiabilities = 15e9; st.balance.operatingLeaseLiabilitiesCurrent = 1e9;   // the trimmed fixture has no lease tags
    const L = st.balance.operatingLeaseLiabilities;
    const item = { field: 'balance.additionalDebt', type: 'supplierFinance', sitsIn: 'other', amount: L, dueWithin12Months: st.balance.operatingLeaseLiabilitiesCurrent ?? L, from: 'lease' };
    const f = await openFileAny('MCD', { statements: st });
    const filed = getFile(f.file_id).baseScore.total;
    const rec = enter(f.file_id, { by: 'Pat', reason: 'as observed', input: 'additional', items: [item] });
    assert.equal(rec.proposals[0].items[0].from, 'lease', 'stored with its source');
    assert.equal(rec.proposals[0].effect.scoreAfter, rec.proposals[0].effect.scoreBefore, 'no effect when entered');
    assert.equal(adjustedScore(f.file_id).total, filed);
    assert.equal(leaseEntryIgnoredOn(f.file_id, rec.proposals[0].items[0]), 'already counted as debt by the lease line');
    const signed = signScore(f.file_id, 'Pat').signedScore;
    assert.equal(signed.additionalDebt.ignored.length, 1, 'the signed record says which entry was left out');
    const g = await openFileAny('MCD', { statements: st });
    const { from, ...byHand } = item;
    enter(g.file_id, { by: 'Pat', reason: 'as observed', input: 'additional', items: [byHand] });
    assert.ok(adjustedScore(g.file_id).total < filed, 'entered by hand: counted');
    assert.equal(leaseEntryIgnoredOn(g.file_id, byHand), null);
  });
  await test('revision 45 (brief 2.12): "No borrowings: confirmed" is one click, no reason, no document; counts in full, outside the undocumented-entry cap; recorded and signed', async () => {
    const fs = await import('node:fs');
    const { fromCompanyFacts } = await import('../../statements/sec-adapter.js');
    const fx = JSON.parse(fs.readFileSync(new URL('../../statements/fixtures/MCD.json', import.meta.url), 'utf8'));
    const st = fromCompanyFacts(fx.companyfacts, { submissions: fx.submissions, ticker: 'MCD', fetchedAt: '2026-10-12T08:00:00.000Z' });
    for (const k of ['totalDebt', 'shortTermDebt', 'longTermDebt']) st.balance[k] = 0;   // debt read as 0; the interest stays
    assert.ok(st.income.interestExpense > 0.005 * st.income.revenue);
    const f = await openFileAny('MCD', { statements: st });
    const filed = getFile(f.file_id).baseScore;
    assert.equal(filed.ruleEffects.definedZeroDebt.limited, true, 'the Filed score keeps the limit');
    assert.throws(() => request(f.file_id, { input: 'confirmation', confirm: 'debtFree', requester: { name: 'Pat', role: 'user' } }), /confirm must be one of noBorrowings/);
    const rec = enter(f.file_id, { by: 'Pat', input: 'confirmation', confirm: 'noBorrowings' });   // no reason, no document
    const p = rec.proposals.at(-1);
    assert.equal(p.input, 'confirmation'); assert.equal(p.reason, null); assert.equal(requestState(p), 'accepted');
    const adj = adjustedScore(f.file_id);
    // the full effect: the same statements with the confirmation, scored by the engine, uncapped
    const full = calculateFullScoreRef({ ...structuredClone(getFinancials(f.file_id)), confirmations: { noBorrowings: { by: 'Pat', date: new Date().toISOString().slice(0, 10) } } }, getFile(f.file_id).industry);
    assert.equal(adj.total, full.total, 'counted in full');
    // revision 117: MCD's filed score reaches the 70+ ceiling held at 69 (no history), so the confirmation's effect is read before
    // the ceilings; the score never falls
    assert.ok(adj.score.ruleEffects.ceilings.before > filed.ruleEffects.ceilings.before, `${filed.ruleEffects.ceilings.before} -> ${adj.score.ruleEffects.ceilings.before} before the ceilings`);
    assert.ok(adj.total >= filed.total, `${filed.total} -> ${adj.total}`);
    assert.deepEqual(adj.record.governance.undocumentedCap.undocumented, [], 'the confirmation is never an undocumented entry');
    assert.equal(adj.score.ruleEffects.definedZeroDebt.limited, false);
    assert.equal(adj.score.ruleEffects.definedZeroDebt.confirmed.by, 'Pat');
    assert.equal(adj.score.ruleEffects.undocumentedCap, undefined, 'not subject to the undocumented-entry cap');
    assert.equal(adj.record.kind, 'confirmation');
    assert.throws(() => enter(f.file_id, { by: 'Pat', input: 'confirmation', confirm: 'noBorrowings' }), /Already confirmed/);
    const signed = signScore(f.file_id, 'Pat').signedScore;
    assert.equal(signed.score.total, adj.total);
    assert.deepEqual(Object.keys(signed.confirmations), ['noBorrowings']);
    // nothing to confirm where the limit does not apply
    const g = await openFileAny('MCD', { statements: fromCompanyFacts(fx.companyfacts, { submissions: fx.submissions, ticker: 'MCD', fetchedAt: '2026-10-12T08:00:00.000Z' }) });
    assert.throws(() => enter(g.file_id, { by: 'Pat', input: 'confirmation', confirm: 'noBorrowings' }), /Nothing to confirm/);
  });
  await test('revision 45 with #193: with the undocumented-entry limit on, a confirmation needs no reason, is never limited, and is listed once on the score', async () => {
    const fs = await import('node:fs');
    const { fromCompanyFacts } = await import('../../statements/sec-adapter.js');
    const { configureGovernance, entriesOnScore } = await import('./fileContract.js');
    const fx = JSON.parse(fs.readFileSync(new URL('../../statements/fixtures/MCD.json', import.meta.url), 'utf8'));
    const st = fromCompanyFacts(fx.companyfacts, { submissions: fx.submissions, ticker: 'MCD', fetchedAt: '2026-10-12T08:00:00.000Z' });
    for (const k of ['totalDebt', 'shortTermDebt', 'longTermDebt']) st.balance[k] = 0;
    configureGovernance({ undocumentedLimit: true });
    try {
      const f = await openFileAny('MCD', { statements: st });
      enter(f.file_id, { by: 'Pat', input: 'confirmation', confirm: 'noBorrowings' });   // no reason
      const adj = adjustedScore(f.file_id);
      assert.equal(adj.score.ruleEffects.undocumentedCap, undefined, 'not limited with the limit on');
      assert.deepEqual(adj.record.governance.undocumentedCap.undocumented, []);
      const listed = entriesOnScore(f.file_id).filter((e) => e.kind === 'No borrowings');
      assert.equal(listed.length, 1, 'listed once');
      assert.match(listed[0].text, /^No borrowings: confirmed by Pat, \d{4}-\d{2}-\d{2}, not documented$/);
      // another entry still needs its reason
      assert.throws(() => enter(f.file_id, { by: 'Pat', input: 'additional', items: [{ field: 'balance.undrawnCommittedFacilities', value: 1e9, committedBeyond12Months: true }] }), /reason/);
    } finally { configureGovernance({}); }
  });
  await test('the Signed score stores the versions it counted; an edit shows "changed since signed"; a recompute uses the stored versions', async () => {
    const { file_id, score } = await openFile('PAY4', { raw: structuredClone(BATCH_FIXTURES.CAT) });
    const e = enterPayment(file_id, { observedAt: day(2), daysPastDue: 100, nature: 'credit' }, { by: 'Pat', reason: 'as observed' });
    const signed = signScore(file_id, 'Pat').signedScore;
    assert.deepEqual(signed.paymentEntries, [{ entry_id: e.entry_id, version: 1 }]);
    assert.equal(changedSinceSigned(getFile(file_id)), false);
    editPayment(file_id, e.entry_id, { observedAt: day(2), daysBeyondTerms: 3 }, { by: 'Pat', reason: 'the default was a booking error', documents: DOC });
    assert.equal(changedSinceSigned(getFile(file_id)), true, 'edited since signed');
    assert.equal(adjustedScore(file_id).total, score.total, 'the Adjusted score follows the edit');
    const key = `pulse.file.v1:${file_id}`;
    const rec = JSON.parse(mem.get(key));
    rec.signedScore.scoringRevision = SCORING_REVISION - 1;
    mem.set(key, JSON.stringify(rec));
    const fixed = recomputeSignedScore(file_id).signedScore;
    assert.equal(fixed.score.total, signed.score.total, 'the recompute uses the signed version (the default), not the edit');
    assert.deepEqual(fixed.paymentEntries, signed.paymentEntries);
    enterPayment(file_id, { observedAt: day(1), daysBeyondTerms: 1 }, { by: 'Pat', reason: 'as observed' });
    assert.equal(changedSinceSigned(getFile(file_id)), true, 'a new entry since signed');
  });
  await test('rules-2 signed scores with a payment penalty are flagged stale and recomputed by one click (logged, never silently); without a penalty, not flagged', async () => {
    const { file_id, score } = await openFile('PAY5', { raw: structuredClone(BATCH_FIXTURES.CAT) });
    accept(file_id, payReq(file_id, [payment({ dbt: 40 })]).proposal_id);
    signScore(file_id, 'Jane');
    const key = `pulse.file.v1:${file_id}`;
    const rec = JSON.parse(mem.get(key));
    // as signed under rules 2: a 40-day penalty of 9.82 points
    rec.signedScore.additionalDataRules = 2;
    rec.signedScore.additionalData = { ...rec.signedScore.additionalData, payment: { ...rec.signedScore.additionalData.payment, points: -9.82 } };
    rec.signedScore.score.total = score.total - 10;
    mem.set(key, JSON.stringify(rec));
    const st = signedScoreStatus(getFile(file_id));
    assert.equal(st.stale, true);
    assert.deepEqual(st.paymentRules, { from: 2, to: 3, penalty: -9.82 });
    assert.equal(getFile(file_id).signedScore.score.total, score.total - 10, 'not recomputed on load');
    const fixed = recomputeSignedScore(file_id).signedScore;
    assert.equal(fixed.score.total, score.total, 'recomputed under rules 3: no penalty');
    assert.equal(fixed.additionalDataRules, 3);
    assert.deepEqual(fixed.recomputations.at(-1).paymentRules, { from: 2, to: 3, penalty: -9.82 });
    assert.equal(signedScoreStatus(getFile(file_id)).stale, false);
    // rules 2 without a penalty: not flagged
    const g = await openFile('PAY6', { raw: structuredClone(BATCH_FIXTURES.CAT) });
    signScore(g.file_id, 'Jane');
    const r2 = JSON.parse(mem.get(`pulse.file.v1:${g.file_id}`)); r2.signedScore.additionalDataRules = 2; mem.set(`pulse.file.v1:${g.file_id}`, JSON.stringify(r2));
    assert.equal(signedScoreStatus(getFile(g.file_id)).stale, false);
  });
}

out(`\n${passed} passed, ${failed} failed\n`);
if (failed) process.exit(1);
