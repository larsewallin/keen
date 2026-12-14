// Leverage scoring tests. Run: node scoring-engine/leverage.test.js  (npm run test:leverage)
// Plain node:assert, same offline-fixture approach as verify.js. Exits non-zero on any failure.
import assert from 'node:assert/strict';
import { calculateFullScore, detectIndustry, applyAdjustments, COMPLETE_INDUSTRY_BENCHMARKS } from './index.js';
import { fcfToDebtPoints, fcfToDebtRampPoint } from './calculateScore.js';
import { scoreRatio } from './scoreRatio.js';
import { BATCH_FIXTURES } from './fixtures/batch-fixtures.js';
import { DEBT_MULTIPLES, assertNonDecreasing } from './fixtures/monotonicity.js';
import { RATIO_MAX_POINTS } from './categories.js';

console.log = console.warn = () => {}; // engine emits verbose debug logging
const out = process.stdout.write.bind(process.stdout);
let passed = 0, failed = 0;
function test(name, fn) {
    try { fn(); passed++; out(`  ✓ ${name}\n`); }
    catch (e) { failed++; out(`  ✗ ${name}\n      ${String(e.message).split('\n').slice(0, 4).join('\n      ')}\n`); }
}
const industryOf = (d) => detectIndustry(d.profile.sector, d.profile.industry);

// The fixture with total debt at `m` x filed (EBITDA, interest and everything else fixed); Debt/Equity
// moves with debt via the debt_change adjustment's formula.
const withDebt = (d, m) => (m === 1 ? structuredClone(d)
    : applyAdjustments(d, [{ type: 'debt_change', amount: d.balance.totalDebt * (m - 1), reason: 'sweep' }]));

out('\nmonotonicity in debt, leverage rule only (cyclicality held at the filing)\n');
// Every fixture, negative free cash flow included (revision 22: FCF <= 0 with debt scores 0 on FCF/Debt whatever the
// debt, so the ratio no longer improves as debt grows; before it INTC, AR, NEE, DUK, BA, STRESS_BANKRUPT and
// ZERO_INT_NEG_EBITDA were excluded).
for (const [t, d] of Object.entries(BATCH_FIXTURES)) {
    test(`${t}: more debt never raises the score (${DEBT_MULTIPLES.length} steps, 0.5x-1.5x filed debt)`, () => {
        const ind = industryOf(d);
        const filing = calculateFullScore(structuredClone(d), ind).gates;
        const gates = { cyclicality: filing.cyclicality };
        // "better" order = less debt: 1.5x down to 0.5x
        assertNonDecreasing([...DEBT_MULTIPLES].reverse(), (m) => calculateFullScore(withDebt(d, m), ind, { gates }), 'debt x');
    });
}

out('\nno leverage tail (revision 115)\n');
test('past the industry poor point debt / EBITDA fades on the past-poor slope like every ratio; no tail points (revision 115)', () => {
    const d = structuredClone(BATCH_FIXTURES.XOM), ind = industryOf(d);
    const b = COMPLETE_INDUSTRY_BENCHMARKS[ind].debtToEBITDA, ebitda = d.income.operatingIncome + d.cashFlow.depreciationAndAmortization;
    d.balance.totalDebt = (b.poor + 0.5) * ebitda;
    const r = calculateFullScore(d, ind);
    assert.ok(!r.ruleEffects.leverageTail, 'no tail');
    assert.ok(Math.abs(r.scores.debtToEBITDA.score - scoreRatio(r.scores.debtToEBITDA.value, b, r.scores.debtToEBITDA.maxPoints, 'lower').score) < 0.005, 'its standard points');
    for (const [t, f] of Object.entries(BATCH_FIXTURES)) assert.ok(!calculateFullScore(structuredClone(f), industryOf(f)).ruleEffects.leverageTail, t);
});
test('continuous: no jump anywhere along the debt sweep bigger than 3 points per 0.5% of debt (earned-score ceilings included)', () => {
    // The old rule jumped up to 15 points at 6x; only the frozen-classification sweep is checked here. Revision 36: the
    // leverage ceiling falls in a straight line from 100 at the fair point to 69 at the poor point (owner, 2026-10-19), so
    // the final score is checked (the first build's step at the poor point, PFE 76 -> 69, failed this test).
    for (const [t, d] of Object.entries(BATCH_FIXTURES)) {
        const ind = industryOf(d);
        const filing = calculateFullScore(structuredClone(d), ind).gates;
        const gates = { cyclicality: filing.cyclicality };
        let prev = null;
        for (const m of DEBT_MULTIPLES) {
            const total = calculateFullScore(withDebt(d, m), ind, { gates }).total;
            if (prev !== null) assert.ok(Math.abs(total - prev) <= 3, `${t}: ${prev} -> ${total} at ${m}x debt`);
            prev = total;
        }
    }
});
out('\nmonotonicity in debt with every classification re-derived (enforced since revision 10)\n');
// No classification reads debt any more (utility type from the industry name, revision 9; the
// low-leverage cyclicality signals removed, revision 10), so the plain re-derived sweep must be
// non-decreasing too, on every fixture with no exceptions (revision 22: negative free cash flow no longer excepted).
for (const [t, d] of Object.entries(BATCH_FIXTURES)) {
    test(`${t}: more debt never raises the score, classification re-derived`, () => {
        const ind = industryOf(d);
        assertNonDecreasing([...DEBT_MULTIPLES].reverse(), (m) => calculateFullScore(withDebt(d, m), ind), 'debt x');
    });
}

out('\nFCF / debt with debt (revision 22)\n');
const FCF_MAX = RATIO_MAX_POINTS.fcfToDebt;
const plainFcfPoints = (v, b) => scoreRatio(v, b, FCF_MAX, 'higher').score;   // revision 115: no tail
test('every bucket: 0 at FCF / debt <= 0, continuous at 0 (under 0.05 points just above it), never rising as the ratio falls, never above the band points', () => {
    for (const [ind, b] of Object.entries(COMPLETE_INDUSTRY_BENCHMARKS)) {
        const bands = b.fcfToDebt;
        if (!bands) continue;
        for (const v of [-1, -0.05, -1e-9, 0]) assert.equal(fcfToDebtPoints(v, bands, FCF_MAX).standard, 0, `${ind} at ${v}`);
        assert.ok(fcfToDebtPoints(1e-4, bands, FCF_MAX).standard < 0.05, `${ind}: continuous at 0`);
        let prev = 0;
        for (let v = 1e-4; v <= 0.6; v += 1e-3) {
            const p = fcfToDebtPoints(v, bands, FCF_MAX);
            assert.ok(p.standard >= prev - 0.006, `${ind}: falls at ${v.toFixed(4)}`);
            assert.ok(p.standard <= plainFcfPoints(v, bands) + 1e-9, `${ind}: ${v.toFixed(4)} within the band points`);
            prev = p.standard;
        }
        const a = fcfToDebtRampPoint(bands);
        assert.ok(Math.abs(fcfToDebtPoints(a, bands, FCF_MAX).standard - plainFcfPoints(a, bands)) < 1e-9, `${ind}: the band points from the ramp point ${a}`);
    }
});
test('negative FCF with debt above cash scores 0 on FCF / debt with no tail; with no debt it earns 60% (revision 38\'s share; revision 113: in Liquidity, cash covering debt)', () => {
    const d = structuredClone(BATCH_FIXTURES.BA), r = calculateFullScore(d, industryOf(d));
    assert.ok(d.cashFlow.freeCashFlow < 0 && r.scores.fcfToDebt.score === 0 && !r.ruleEffects.leverageTail);
    const n = structuredClone(BATCH_FIXTURES.BA);
    for (const k of ['totalDebt', 'shortTermDebt', 'longTermDebt']) n.balance[k] = 0;
    const rn = calculateFullScore(n, industryOf(n));
    assert.equal(rn.scores.fcfToDebt.state, 'defined zero');
    assert.equal(rn.scores.fcfToDebt.movedTo, 'liquidity');
    assert.ok(Math.abs(rn.ruleEffects.cashCoversDebt.ratios.fcfToDebt.cash - Math.round(0.6 * FCF_MAX * 100) / 100) < 0.005);
});
test('BA: $99B more debt no longer raises the score', () => {
    const d = BATCH_FIXTURES.BA, ind = industryOf(d);
    const more = applyAdjustments(d, [{ type: 'debt_change', amount: 99e9, reason: 'sweep' }]);
    assert.ok(calculateFullScore(more, ind).total <= calculateFullScore(structuredClone(d), ind).total);
});

out(`\n${passed} passed, ${failed} failed\n`);
if (failed) process.exit(1);
