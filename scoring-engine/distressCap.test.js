// Distress cap with a coverage-aware ceiling (SCORING_REVISION 17). Run: node scoring-engine/distressCap.test.js
// The ceiling is continuous and rises with 12-month liquidity coverage; more cash never lowers a score: swept on every
// fixture with every classification re-derived, as the leverage tail is swept in debt.
import assert from 'node:assert/strict';
import { calculateFullScore, detectIndustry, applyAdjustments, distressCeiling, DISTRESS_CAP, NEGATIVE_EQUITY_CAP, MAGNITUDE_RAMP } from './index.js';
import { richCompany } from './fixtures/rich-company.js';
import { BATCH_FIXTURES } from './fixtures/batch-fixtures.js';
import { assertNonDecreasing } from './fixtures/monotonicity.js';

console.log = console.warn = () => {};
const out = process.stdout.write.bind(process.stdout);
let passed = 0, failed = 0;
function test(name, fn) {
    try { fn(); passed++; out(`  ✓ ${name}\n`); }
    catch (e) { failed++; out(`  ✗ ${name}\n      ${String(e.message).split('\n').slice(0, 4).join('\n      ')}\n`); }
}
const industryOf = (d) => detectIndustry(d.profile.sector, d.profile.industry);

out('\nthe ceiling\n');
test('25 at or below 1.0x (revision 25; 15 before), 62.5 at 1.5x, no cap from 2.0x; missing coverage keeps 25', () => {
    assert.deepEqual([DISTRESS_CAP.cap, DISTRESS_CAP.coverageFrom, DISTRESS_CAP.coverageTo], [25, 1.0, 2.0]);
    for (const c of [-3, 0, 0.5, 1]) assert.equal(distressCeiling(c), 25);
    assert.equal(distressCeiling(1.5), 62.5);
    assert.equal(distressCeiling(2), Infinity); assert.equal(distressCeiling(9), Infinity); assert.equal(distressCeiling(Infinity), Infinity);
    for (const c of [null, undefined, NaN, 'x']) assert.equal(distressCeiling(c), 25);
});
test('continuous and non-decreasing in coverage (0 to 3x, step 0.001)', () => {
    let prev = distressCeiling(0);
    for (let c = 0.001; c <= 3; c += 0.001) {
        const v = distressCeiling(c), cap = Number.isFinite(v) ? v : 100;
        assert.ok(cap >= (Number.isFinite(prev) ? prev : 100), `falls at ${c}`);
        assert.ok(cap - (Number.isFinite(prev) ? prev : 100) <= 0.09 + 1e-9, `jumps at ${c}: ${prev} -> ${v}`);
        prev = v;
    }
});
test('the result reports the coverage, the ceiling and whether it lowered the score', () => {
    // STRESS_BANKRUPT scores under the ceiling (25 since revision 25) before the cap: reported, not lowered.
    const d = BATCH_FIXTURES.STRESS_BANKRUPT, r = calculateFullScore(structuredClone(d), industryOf(d));
    assert.ok(r.total < DISTRESS_CAP.cap && r.total === r.ruleEffects.distressCap.before);
    assert.deepEqual({ ceiling: r.ruleEffects.distressCap.ceiling, lowered: r.ruleEffects.distressCap.lowered }, { ceiling: DISTRESS_CAP.cap, lowered: false });
    const lifted = structuredClone(d); lifted.balance.retainedEarnings = lifted.balance.totalAssets;   // RE/assets at the top and
    // liabilities at 30% of assets: before the cap above the ceiling (25 since revision 25), so lowered to it
    Object.assign(lifted.balance, { totalLiabilities: 0.3 * lifted.balance.totalAssets, totalStockholdersEquity: 0.7 * lifted.balance.totalAssets, totalEquity: 0.7 * lifted.balance.totalAssets });
    const rl = calculateFullScore(lifted, industryOf(lifted));
    assert.ok(rl.ruleEffects.distressCap.before > DISTRESS_CAP.cap);
    assert.deepEqual({ total: rl.total, ceiling: rl.ruleEffects.distressCap.ceiling, lowered: rl.ruleEffects.distressCap.lowered }, { total: DISTRESS_CAP.cap, ceiling: DISTRESS_CAP.cap, lowered: true });
    const z = BATCH_FIXTURES.ZERO_INT_NEG_EBITDA, rz = calculateFullScore(structuredClone(z), industryOf(z));
    assert.ok(rz.scores.liquidityCoverage.value > 1 && rz.scores.liquidityCoverage.value < 2);
    assert.equal(rz.ruleEffects.distressCap.ceiling, Math.round(distressCeiling(rz.scores.liquidityCoverage.value)));
    assert.equal(rz.total, Math.min(rz.ruleEffects.distressCap.before, rz.ruleEffects.distressCap.ceiling));
});

out('\nmonotonicity in cash, every classification re-derived\n');
// More cash, nothing else: a non-current asset turned into cash (total assets, equity, debt, income and cash flows
// held), from the filing up to all non-current assets in 60 steps. Only liquidity moves (cash, current and quick
// ratios, cash/assets, net debt, working capital, the 12-month coverage), and with it the distress ceiling.
const withCash = (d, x) => {
    const c = structuredClone(d), b = c.balance;
    b.cashAndCashEquivalents = (b.cashAndCashEquivalents || 0) + x;
    if (typeof b.cashAndShortTermInvestments === 'number') b.cashAndShortTermInvestments += x;
    if (typeof b.totalCurrentAssets === 'number') b.totalCurrentAssets += x;
    if (typeof b.propertyPlantEquipmentNet === 'number') b.propertyPlantEquipmentNet = Math.max(0, b.propertyPlantEquipmentNet - x);
    return c;
};
for (const [t, d] of Object.entries(BATCH_FIXTURES)) {
    const room = (d.balance.totalAssets || 0) - (d.balance.totalCurrentAssets || 0);
    if (!(room > 0)) continue;
    test(`${t}: more cash never lowers the score (60 steps, up to ${(room / 1e9).toFixed(1)}B of non-current assets turned into cash)`, () => {
        const ind = industryOf(d);
        assertNonDecreasing(Array.from({ length: 61 }, (_, i) => (room * i) / 60), (x) => calculateFullScore(withCash(d, x), ind), `${t} cash +`);
    });
}
test('the capped fixtures leave the cap as cash rises (STRESS_BANKRUPT: at most the ceiling until coverage passes 1.0x, then rising)', () => {
    const d = BATCH_FIXTURES.STRESS_BANKRUPT, ind = industryOf(d), room = d.balance.totalAssets - d.balance.totalCurrentAssets;
    const totals = [0, 0.25, 0.5, 0.75, 1].map((f) => calculateFullScore(withCash(d, room * f), ind));
    assert.ok(totals[0].total <= DISTRESS_CAP.cap);
    assert.ok(totals.every((r, i) => i === 0 || r.total >= totals[i - 1].total));
});

out('\nnegative-equity cap (revision 26)\n');
const B = 1e9;
// a healthy company with equity and net income set: equity <= 0 and net margin <= -10% cap the score at 40
const neg = (equity, netIncome) => { const f = richCompany({ balance: { totalStockholdersEquity: equity, totalEquity: equity }, income: { netIncome } }); return calculateFullScore(f, industryOf(f)); };
test('equity <= 0 and net margin <= -10% cap the score at 40, after the distress cap; reported in ruleEffects', () => {
    assert.deepEqual([NEGATIVE_EQUITY_CAP.cap, NEGATIVE_EQUITY_CAP.netMarginAtOrBelow], [40, -0.10]);
    const rev = richCompany().income.revenue, ta = richCompany().balance.totalAssets;
    const r = neg(-0.05 * ta, -0.2 * rev);
    assert.ok(r.total <= 40, `${r.total}`);
    assert.equal(r.ruleEffects.negativeEquityCap.ceiling, 40);
    assert.equal(r.ruleEffects.negativeEquityCap.lowered, r.ruleEffects.negativeEquityCap.before > 40);
    // revision 45 (MAGNITUDE_RAMP): on equity / total assets, 40 in full at -2% or less, none at +2% or more
    assert.equal(neg(-0.02 * ta, -0.2 * rev).ruleEffects.negativeEquityCap.ceiling, 40);
    assert.equal(neg(0, -0.2 * rev).ruleEffects.negativeEquityCap.ceiling, 70, 'equity 0: halfway, 40 + 60 x 0.5');
    assert.equal(neg(0.01 * ta, -0.2 * rev).ruleEffects.negativeEquityCap.ceiling, 85, 'equity +1% of assets: 40 + 60 x 0.75');
    assert.equal(neg(0.02 * ta, -0.2 * rev).ruleEffects.negativeEquityCap, null, 'equity +2% of assets: no cap');
    assert.equal(neg(0.1 * ta, -0.2 * rev).ruleEffects.negativeEquityCap, null, 'positive equity: no cap');
    assert.equal(neg(-1 * B, -0.05 * rev).ruleEffects.negativeEquityCap, null, 'net margin above -10%: no cap');
    assert.equal(calculateFullScore(structuredClone(BATCH_FIXTURES.MSFT), industryOf(BATCH_FIXTURES.MSFT)).ruleEffects.negativeEquityCap, null);
});
test('improving equity or the net margin never lowers the score (either threshold only lifts the cap)', () => {
    const rev = richCompany().income.revenue;
    assertNonDecreasing(Array.from({ length: 41 }, (_, i) => -2 * B + i * 0.1 * B), (e) => neg(e, -0.2 * rev), 'equity');
    assertNonDecreasing(Array.from({ length: 41 }, (_, i) => -0.3 * rev + i * 0.01 * rev), (ni) => neg(-1 * B, ni), 'net income');
});

// revision 45 (MAGNITUDE_RAMP): the distress cap's three sign tests as one margin, the highest of EBITDA, operating cash
// flow and free cash flow over revenue; coverage below 1.0x (ceiling 25), net margin -20%
const distressAt = (m, { approx = false } = {}) => {
    const rev = 40 * B, da = 0.01 * rev;
    const f = richCompany({ income: { operatingIncome: m * rev - da, netIncome: -0.2 * rev, interestExpense: 0.002 * rev }, cashFlow: { operatingCashFlow: m * rev, freeCashFlow: m * rev, capitalExpenditure: 0, depreciationAndAmortization: da, netDividendsPaid: 0 },
        balance: { cashAndCashEquivalents: 0.1 * B, shortTermInvestments: 0, shortTermDebt: 5 * B } });
    if (approx) f.sources = { fields: { 'income.operatingIncome': 'approximate: pre-tax income + interest expense' } };
    return calculateFullScore(f, industryOf(f));
};
test('revision 45: the distress cap on a margin ramp: the ceiling in full at -2% or less, rising to none at +2%', () => {
    assert.deepEqual([MAGNITUDE_RAMP.from, MAGNITUDE_RAMP.to], [-0.02, 0.02]);
    const full = distressAt(-0.05), at = distressAt(-0.02), mid = distressAt(0), top = distressAt(0.02);
    assert.ok(full.ruleEffects.distressCap.coverage < 1, 'coverage below 1.0x');
    assert.equal(full.ruleEffects.distressCap.ceiling, DISTRESS_CAP.cap);
    assert.equal(at.ruleEffects.distressCap.ceiling, DISTRESS_CAP.cap);
    assert.equal(mid.ruleEffects.distressCap.ceiling, Math.round(DISTRESS_CAP.cap + (100 - DISTRESS_CAP.cap) * 0.5), 'margin 0: halfway');
    assert.equal(top.ruleEffects.distressCap, null, 'margin +2%: no cap');
    assertNonDecreasing(Array.from({ length: 81 }, (_, i) => -0.04 + i * 0.001), (m) => distressAt(m), 'margin');
});
test('revision 45: an approximate operating income never triggers the distress cap; recorded as not applied', () => {
    // all three margins must be low together, so an approximate EBITDA can never establish the test (variant x)
    const exact = distressAt(-0.05), approx = distressAt(-0.05, { approx: true });
    assert.equal(exact.ruleEffects.distressCap.ceiling, DISTRESS_CAP.cap);
    assert.equal(approx.ruleEffects.distressCap, null, 'not applied');
    const na = approx.ruleEffects.approximateNotApplied.find((c) => c.id === 'distress');
    assert.equal(na.cap, DISTRESS_CAP.cap, 'the cap it would have set');
    assert.equal(na.wouldLower, true);
    assert.ok(approx.total >= exact.total);
    assert.equal(exact.ruleEffects.approximateNotApplied, undefined, 'exact inputs: nothing recorded');
});

out(`\n${passed} passed, ${failed} failed\n`);
if (failed) process.exit(1);
