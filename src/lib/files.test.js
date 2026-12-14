// Tests for files.js (the Rated companies grouping). Run: node src/lib/files.test.js
import assert from 'node:assert/strict';
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: () => null, setItem() {}, removeItem() {}, key: () => null, length: 0 } });
const { groupFiles, everyFile, shownScore, scoreTypeOf, fileStats, isOlderRevision, bucketLabel, monthsSince, periodAgeLabel, signedForLabel, signedLabel } = await import('./files.js');
const { SCORING_REVISION } = await import('./fileContract.js');

const out = process.stdout.write.bind(process.stdout);
let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; out(`  ✓ ${name}\n`); }
  catch (e) { failed++; out(`  ✗ ${name}\n      ${String(e.message).split('\n').slice(0, 4).join('\n      ')}\n`); }
}
const row = (id, ticker, createdAt, extra = {}) => ({ file_id: id, ticker, createdAt, filedTotal: 70, signed: null, lockedProposals: 0, openProposals: 0, scoringRevision: SCORING_REVISION, ...extra });

out('\nYour files grouping\n');
test('period age in whole months (display only)', () => {
  const now = new Date('2026-10-12T00:00:00Z');
  assert.equal(monthsSince('2025-12-31', now), 9);
  assert.equal(monthsSince('2026-09-12', now), 1);
  assert.equal(monthsSince('2026-09-13', now), 0);
  assert.equal(monthsSince(null, now), null);
  assert.equal(periodAgeLabel('2026-09-12', now), 'period ended 2026-09-12, 1 month ago');
});
test('latest file per ticker, earlier versions folded under it, groups newest first', () => {
  const g = groupFiles([row('a3', 'MCD', '2026-10-12T03'), row('b1', 'CVX', '2026-10-12T02'), row('a2', 'MCD', '2026-10-12T01'), row('a1', 'MCD', '2026-10-11')]);
  assert.deepEqual(g.map((x) => [x.main.file_id, x.earlier.map((e) => e.file_id)]), [['a3', ['a2', 'a1']], ['b1', []]]);
});
test('a file with a locked proposal or a signed agreement is never folded away', () => {
  const g = groupFiles([row('a3', 'MCD', '2026-10-12T03'), row('a2', 'MCD', '2026-10-12T02', { signed: { total: 74, stale: false } }), row('a1', 'MCD', '2026-10-12T01', { lockedProposals: 1 })]);
  assert.deepEqual(g.map((x) => x.main.file_id), ['a3', 'a2', 'a1']);
  assert.ok(g.every((x) => x.earlier.length === 0));
});
test('the latest filed period leads; an agreement on an older period is its own row, marked olderPeriod', () => {
  const g = groupFiles([
    row('n1', 'MCD', '2026-10-12T05', { supersededBy: null, periodEnd: '2025-12-31' }),
    row('o2', 'MCD', '2026-10-12T04', { supersededBy: 'n1', periodEnd: '2024-12-31', signed: { total: 74, stale: false }, lockedProposals: 1 }),
    row('o1', 'MCD', '2026-10-12T03', { supersededBy: 'n1', periodEnd: '2024-12-31' })
  ]);
  assert.deepEqual(g.map((x) => [x.main.file_id, x.earlier.map((e) => e.file_id), x.olderPeriod]), [['n1', ['o1'], false], ['o2', [], true]]);
  assert.equal(signedForLabel({ display: { fiscalYear: '2024' } }), 'Signed for FY2024');
  assert.equal(signedForLabel({ periodEnd: '2024-12-31' }), 'Signed for the period ended 2024-12-31');
  assert.match(signedLabel({ by: 'Jane', at: '2026-10-13T10:00:00Z' }), /^Signed by Jane on .*2026; your view, not Keen's filed score$/);
  assert.equal(signedLabel({ by: null, at: null }), "Signed by name not recorded; your view, not Keen's filed score");
  assert.match(signedLabel({ by: 'Jane', at: '2026-10-13T10:00:00Z', none: true }), /^Signed by Jane on .*2026, no adjustments$/);
});
test('the shown score is the Signed one when current, else the filed one; stats', () => {
  const agreed = row('x', 'A', '1', { signed: { total: 80, stale: false }, lockedProposals: 1 });
  const stale = row('y', 'B', '1', { signed: { total: 80, stale: true }, lockedProposals: 1, scoringRevision: 13 });
  assert.equal(shownScore(agreed), 80); assert.equal(scoreTypeOf(agreed), 'Signed');
  assert.equal(shownScore(stale), 70); assert.equal(scoreTypeOf(stale), 'Filed');
  assert.ok(isOlderRevision(stale)); assert.ok(!isOlderRevision(row('z', 'C', '1', { scoringRevision: null })), 'unknown is not older');
  assert.ok(isOlderRevision(row('o', 'D', '1', { scoringRevision: 13 })));
  assert.equal(bucketLabel('Utilities_Regulated'), 'Utilities (regulated)'); assert.equal(bucketLabel('Healthcare_ManagedCare'), 'Healthcare (managed care)'); assert.equal(bucketLabel('Technology'), 'Technology');
  assert.deepEqual(fileStats([agreed, stale, row('z', 'A', '2')]), { companies: 2, withAdjustments: 2, signed: 1, olderRevision: 1, unknownRevision: 0 });
  assert.equal(fileStats([row('u', 'U', '1', { scoringRevision: undefined })]).unknownRevision, 1, 'a file from before revisions were recorded');
  // companies, not versions: two signed versions of A count once; B re-scored on the current revision is not older
  const v = [row('a1', 'A', '1', { signed: { total: 80, stale: false }, lockedProposals: 1 }), row('a2', 'A', '2', { signed: { total: 81, stale: false }, lockedProposals: 1 }),
    row('b1', 'B', '1', { scoringRevision: 13 }), row('b2', 'B', '2'), row('c1', 'C', '1', { scoringRevision: 13 })];
  assert.deepEqual(fileStats(v), { companies: 3, withAdjustments: 1, signed: 1, olderRevision: 1, unknownRevision: 0 });
});
test('every file is listed, newest opened first; earlier versions marked, never folded away (owner, 2026-10-19)', () => {
  const acc = (a) => ({ display: { accession: a } });
  const v = everyFile([row('a1', 'A', '2026-10-01', acc('x')), row('b1', 'B', '2026-10-03'), row('a2', 'A', '2026-10-05', acc('x')), row('a0', 'A', '2026-09-01', { ...acc('w'), supersededBy: 'a2' })]);
  assert.deepEqual(v.map((r) => r.file.file_id), ['a2', 'b1', 'a1', 'a0']);
  assert.deepEqual(v.map((r) => r.earlierVersion), [false, false, true, true]);
  assert.deepEqual(v.map((r) => r.sameFiling), [false, false, true, false]);
  assert.deepEqual(v.map((r) => r.olderPeriod), [false, false, false, true]);
});
out(`\n${passed} passed, ${failed} failed\n`);
if (failed) process.exit(1);
