// Tests for the industry bands from data (revision 19, dataBands.js, docs/industry-bands-2026-10.md).
// Run: node scoring-engine/dataBands.test.js
import assert from 'node:assert/strict';
import { calculateFullScore, detectIndustry, COMPLETE_INDUSTRY_BENCHMARKS, DATA_BANDS, bandSourceOf, LOWER_IS_BETTER, industryRiskOf } from './index.js';
import { agencyRowsOf } from './agencyBands.js';
import { PEER_BANDS } from './peerBands.js';
import { BATCH_FIXTURES } from './fixtures/batch-fixtures.js';

console.log = console.warn = () => {};
const out = process.stdout.write.bind(process.stdout);
let passed = 0, failed = 0;
function test(name, fn) {
    try { fn(); passed++; out(`  ✓ ${name}\n`); }
    catch (e) { failed++; out(`  ✗ ${name}\n      ${String(e.message).split('\n').slice(0, 4).join('\n      ')}\n`); }
}
const BUSINESS_MODEL = new Set(['assetTurnover', 'inventoryTurnover', 'cashConversionCycle', 'grossMargin', 'workingCapitalToAssets', 'dso']);

out('\nIndustry bands from data\n');
test('two buckets, each on its parent: Wholesale / Distribution on Industrials, Business services on Manufacturing', () => {
    assert.deepEqual(Object.keys(DATA_BANDS).sort(), ['BusinessServices', 'Industrials_Wholesale']);
    assert.equal(DATA_BANDS.Industrials_Wholesale.parent, 'Industrials');
    assert.equal(DATA_BANDS.BusinessServices.parent, 'Manufacturing');
});
test('only business-model rows differ from the parent; survival, leverage and profitability rows are the parent\'s (or, since revision 31, the bucket\'s own rating-agency row; since revision 32, its own peer row)', () => {
    for (const [bucket, d] of Object.entries(DATA_BANDS)) {
        const rows = COMPLETE_INDUSTRY_BENCHMARKS[bucket], parent = COMPLETE_INDUSTRY_BENCHMARKS[d.parent];
        const agency = agencyRowsOf(bucket).rows, peer = PEER_BANDS.groups[bucket]?.all || {};
        for (const k of Object.keys(parent)) {
            if (agency[k]) assert.deepEqual(rows[k], agency[k], `${bucket}.${k} is its rating-agency row`);
            else if (peer[k]) assert.deepEqual(rows[k], peer[k], `${bucket}.${k} is its peer row`);
            else if (k === 'riskMultiplier') assert.equal(rows[k], industryRiskOf(bucket).multiplier, `${bucket}: its own industry-risk multiplier (revision 33)`);
            else if (BUSINESS_MODEL.has(k) && !d.ratios[k].kept) assert.deepEqual(rows[k], { excellent: d.ratios[k].excellent, good: d.ratios[k].good, fair: d.ratios[k].fair, poor: d.ratios[k].poor }, `${bucket}.${k}`);
            else assert.deepEqual(rows[k], parent[k], `${bucket}.${k} is the parent's`);
        }
    }
});
test('every data band has at least 30 companies and is ordered in the ratio\'s direction', () => {
    for (const [bucket, d] of Object.entries(DATA_BANDS)) for (const [k, r] of Object.entries(d.ratios)) {
        if (r.kept) { assert.ok(r.n < 30, `${bucket}.${k} kept with n ${r.n}`); continue; }
        assert.ok(r.n >= 30, `${bucket}.${k} n ${r.n}`);
        const lower = LOWER_IS_BETTER.has(k) || k === 'dso';
        assert.ok(lower ? r.excellent < r.good && r.good < r.fair && r.fair < r.poor : r.excellent > r.good && r.good > r.fair && r.fair > r.poor, `${bucket}.${k}`);
    }
});
test('classification: the FMP / SIC industry names reach the buckets; nothing else moves', () => {
    assert.equal(detectIndustry('Industrials', 'Industrial - Distribution'), 'Industrials_Wholesale');
    assert.equal(detectIndustry('Industrials', 'Specialty Business Services'), 'BusinessServices');
    assert.equal(detectIndustry('Industrials', 'Industrial - Machinery'), 'Industrials');
    assert.equal(detectIndustry(null, null), 'Manufacturing');
});
test('each bucket scores on its own industry-risk multiplier (revision 33; cyclicality, inherited from the parent until revision 32, is gone)', () => {
    const d = structuredClone(BATCH_FIXTURES.CAT);
    d.profile = { ...d.profile, sector: 'Industrials', industry: 'Industrial - Distribution' };
    for (const bucket of ['Industrials_Wholesale', 'BusinessServices']) {
        const r = calculateFullScore(structuredClone(d), bucket);
        assert.equal(r.ruleEffects.industryRisk.multiplier, industryRiskOf(bucket).multiplier, bucket);
        assert.equal(r.ruleEffects.cyclicality, undefined, `${bucket}: no cyclicality`);
    }
});
test('the result carries its band source (n, years, version); hand-set buckets carry none', () => {
    const r = calculateFullScore(structuredClone(BATCH_FIXTURES.CAT), 'Industrials_Wholesale');
    assert.deepEqual(r.bandSource, bandSourceOf('Industrials_Wholesale'));
    assert.equal(r.bandSource.companies, DATA_BANDS.Industrials_Wholesale.companies);
    assert.match(r.bandSource.version, /^\d{4}-\d{2}-\d{2}\.\d+$/);
    assert.equal(calculateFullScore(structuredClone(BATCH_FIXTURES.CAT), 'Industrials').bandSource, null);
});
test('receivable days: placed in the data bands as information (a share, no points)', () => {
    const r = calculateFullScore(structuredClone(BATCH_FIXTURES.CAT), 'BusinessServices');
    const rd = r.information.receivableDays;
    assert.ok(rd.share >= 0 && rd.share <= 1);
    assert.ok(!('receivableDays' in r.scores) && !('dso' in r.scores), 'no points');
    assert.equal(calculateFullScore(structuredClone(BATCH_FIXTURES.CAT), 'Industrials').information.receivableDays.share, undefined);
});

out(`\n${passed} passed, ${failed} failed\n`);
if (failed) process.exit(1);
