// Tests for ebitdaOverride.js (the EBITDA restatement). Run: node scoring-engine/ebitdaOverride.test.js  (npm run test:override)
// Plain node:assert, same offline-fixture approach as verify.js. Exits non-zero on any failure.
import assert from 'node:assert/strict';
import {
    calculateFullScore, detectIndustry, scoreWithAdjustments, scoreWithEbitdaOverride, effectiveTaxRate, FALLBACK_TAX_RATE, ebitdaOf
} from './index.js';
import { BATCH_FIXTURES } from './fixtures/batch-fixtures.js';
import { ebitdaLadder, assertNonDecreasing } from './fixtures/monotonicity.js';

console.log = console.warn = () => {}; // engine emits verbose debug logging
const out = process.stdout.write.bind(process.stdout);

let passed = 0, failed = 0;
function test(name, fn) {
    try { fn(); passed++; out(`  ✓ ${name}\n`); }
    catch (e) { failed++; out(`  ✗ ${name}\n      ${String(e.message).split('\n').slice(0, 4).join('\n      ')}\n`); }
}
const B = 1e9;
const industryOf = (d) => detectIndustry(d.profile.sector, d.profile.industry);
// revision 115: ROE, the operating margin and working capital / assets are information (result.information), not scored rows
const deepFreeze = (o) => { Object.values(o).forEach((v) => v && typeof v === 'object' && deepFreeze(v)); return Object.freeze(o); };
const restate = (d, e, cash = false) => scoreWithEbitdaOverride(d, e, industryOf(d), { cash });
const moved = (r) => Object.keys(r.diff.ratios).filter((k) => r.diff.ratios[k].valueChanged).sort();
const change = (r, field) => r.restatement.changes.find((c) => c.field === field);
// CAT with the income-statement fields FMP provides (fixtures omit them): 25% effective tax.
const catWithTax = () => {
    const d = structuredClone(BATCH_FIXTURES.CAT);
    Object.assign(d.income, { incomeBeforeTax: 12 * B, incomeTaxExpense: 3 * B, netIncome: 9 * B });
    return d;
};

out('\nshape and basics\n');
test('returns before/after/diff in the scoreWithAdjustments shape, plus the restatement record', () => {
    const d = BATCH_FIXTURES.CAT;
    const r = restate(d, 20 * B);
    const a = scoreWithAdjustments(d, [{ type: 'ebitda_addback', amount: 1 * B, reason: 'x' }]);
    for (const k of ['before', 'after', 'diff', 'override', 'restatement']) assert.ok(k in r, k);
    assert.deepEqual(Object.keys(r.diff).sort(), Object.keys(a.diff).sort());
    assert.deepEqual(r.before, calculateFullScore(structuredClone(d), industryOf(d)));
    assert.equal(r.restatement.delta, 20 * B - d.income.ebitda);
});
test('sets EBITDA to exactly the given value; EBITDA ratios match the reused ebitda_addback applier', () => {
    const d = BATCH_FIXTURES.PFE, base = d.income.ebitda;
    const r = restate(d, base + 3 * B);
    const a = scoreWithAdjustments(d, [{ type: 'ebitda_addback', amount: 3 * B, reason: 'x' }]);
    assert.equal(r.override.after, base + 3 * B);
    assert.equal(r.override.before, base);
    const core = ({ value, score, maxPoints, state }) => ({ value, score, maxPoints, state });
    for (const k of ['debtToEBITDA', 'ebitdaToInterest']) {
        assert.deepEqual(core(r.after.scores[k]), core(a.after.scores[k]), k);
        assert.equal(r.after.scores[k].inputs.find((x) => x.field === 'income.operatingIncome').source, 'restated');
        assert.equal(a.after.scores[k].inputs.find((x) => x.field === 'income.operatingIncome').source, 'adjusted');
    }
});
test('non-cash: exactly the EBITDA, operating-income and net-income ratios move', () => {
    assert.deepEqual(moved(restate(BATCH_FIXTURES.CAT, 30 * B, false)),
        ['debtToEBITDA', 'ebitdaToInterest', 'netMargin', 'roa']);
});
test('cash: the same plus Operating CF ratio, FCF/Debt and the 12-month coverage (OCF is a source)', () => {
    assert.deepEqual(moved(restate(BATCH_FIXTURES.CAT, 30 * B, true)),
        ['debtToEBITDA', 'ebitdaToInterest', 'fcfToDebt', 'liquidityCoverage', 'netMargin', 'operatingCFRatio', 'roa']);
});
test('balance sheet as filed: cash, debt, equity, liabilities/assets, cash/assets, RE/Assets, WC/Assets, current / quick unchanged', () => {
    const r = restate(BATCH_FIXTURES.CAT, 30 * B, true);
    assert.ok(!r.restatement.changes.some((c) => c.field.startsWith('balance.')), 'no balance-sheet field written');
    for (const k of ['liabilitiesToAssets', 'cashToAssets', 'retainedEarningsToAssets', 'workingCapitalToAssets', 'currentRatio', 'quickRatio']) {
        assert.deepEqual((r.after.scores[k] ?? r.after.information[k]), (r.before.scores[k] ?? r.before.information[k]), k);
    }
});
test('never mutates its input, deterministic across calls', () => {
    const d = deepFreeze(structuredClone(BATCH_FIXTURES.BA));
    assert.deepEqual(restate(d, 4 * B, true), restate(d, 4 * B, true));
});
test('negative restatement reaches the distress cap (score <= 15)', () => {
    assert.ok(scoreWithEbitdaOverride(BATCH_FIXTURES.STRESS_BANKRUPT, -1 * B, 'Retail', { cash: true }).after.total <= 15);
});
test('rejects non-finite EBITDA and a missing cash flag; EBITDA 0 is scored by the EBITDA <= 0 rule', () => {
    for (const v of [NaN, Infinity, '5', null, undefined]) assert.throws(() => restate(BATCH_FIXTURES.CAT, v), /finite number/);
    const zero = restate(BATCH_FIXTURES.CAT, 0);   // no engine fallback any more: 0 is a real EBITDA
    assert.equal(zero.after.scores.debtToEBITDA.score, 0);
    assert.match(zero.after.information.netDebtToEBITDA.note, /EBITDA <= 0/, 'net debt / EBITDA: information since revision 21, noted');
    const blankDA = structuredClone(BATCH_FIXTURES.CAT); delete blankDA.cashFlow.depreciationAndAmortization;
    assert.throws(() => restate(blankDA, 20 * B), /EBITDA is missing/);
    for (const opts of [undefined, {}, { cash: 'yes' }, { cash: 1 }]) {
        assert.throws(() => scoreWithEbitdaOverride(BATCH_FIXTURES.CAT, 20 * B, 'Industrials', opts), /options\.cash is required/);
    }
});
test('missing revenue: refuses clearly (net margin cannot be restated)', () => {
    assert.throws(() => restate(BATCH_FIXTURES.SCALE_MISSING_REVENUE, 20 * B), /EBITDA restatement: .*income\.revenue/);
});

out('\n(b) a positive add-back restates operating and net income\n');
test('operating margin, net income, net margin and ROE all rise (CAT, 25% tax)', () => {
    const d = catWithTax();
    const r = restate(d, d.income.ebitda + 4 * B);
    assert.equal(change(r, 'income.operatingIncome').after - d.income.operatingIncome, 4 * B);
    assert.equal(change(r, 'income.netIncome').after - d.income.netIncome, 4 * B * 0.75);
    for (const k of ['operatingMargin', 'netMargin', 'roe']) {
        assert.ok((r.after.scores[k] ?? r.after.information[k]).value > (r.before.scores[k] ?? r.before.information[k]).value, `${k} value rises`);
    }
    assert.ok(Math.abs(r.after.information.roe.value - (r.before.information.roe.value + 3 * B / d.balance.totalStockholdersEquity)) < 1e-12,
        'ROE moves by the after-tax delta over filed equity');
    assert.ok(r.after.total >= r.before.total);
});

out('\n(c) cash vs non-cash\n');
test('cash = false leaves FCF/Debt and Operating CF untouched; cash = true raises both by the after-tax delta', () => {
    const d = catWithTax(), e = d.income.ebitda + 4 * B;
    const non = restate(d, e, false), cash = restate(d, e, true);
    assert.deepEqual(non.after.scores.fcfToDebt, non.before.scores.fcfToDebt);
    assert.deepEqual(non.after.scores.operatingCFRatio, non.before.scores.operatingCFRatio);
    assert.ok(!non.restatement.changes.some((c) => c.field.startsWith('cashFlow.')));
    assert.ok(cash.after.scores.fcfToDebt.value > cash.before.scores.fcfToDebt.value);
    assert.equal(change(cash, 'cashFlow.freeCashFlow').after - d.cashFlow.freeCashFlow, 3 * B);
    assert.equal(change(cash, 'cashFlow.operatingCashFlow').after - d.cashFlow.operatingCashFlow, 3 * B);
    assert.ok(cash.after.total >= non.after.total);
});

out('\n(d) negative deltas work symmetrically\n');
test('reducing EBITDA moves every restated figure down by the same amounts', () => {
    const d = catWithTax(), e0 = d.income.ebitda;
    const up = restate(d, e0 + 4 * B, true), down = restate(d, e0 - 4 * B, true);
    assert.equal(down.restatement.delta, -4 * B);
    for (const f of ['income.operatingIncome', 'income.netIncome', 'cashFlow.operatingCashFlow', 'cashFlow.freeCashFlow']) {
        const base = change(up, f).before;
        assert.ok(Math.abs((change(up, f).after - base) + (change(down, f).after - base)) < 1, `${f} symmetric`);
    }
    for (const k of ['operatingMargin', 'netMargin', 'roe', 'roa', 'fcfToDebt', 'operatingCFRatio']) {
        assert.ok((down.after.scores[k] ?? down.after.information[k]).value < (down.before.scores[k] ?? down.before.information[k]).value, `${k} falls`);
    }
    assert.ok(down.after.scores.debtToEBITDA.value > down.before.scores.debtToEBITDA.value, 'leverage rises');
    assert.ok(down.after.total <= down.before.total);
});

out('\n(e) tax rate\n');
test('uses the filing\'s effective rate (tax / pre-tax income)', () => {
    assert.deepEqual(effectiveTaxRate({ incomeTaxExpense: 397e6, incomeBeforeTax: 2635e6 }), { rate: 397e6 / 2635e6, source: 'filing' });
});
test('clamped to 0-40%', () => {
    assert.deepEqual(effectiveTaxRate({ incomeTaxExpense: 6, incomeBeforeTax: 10 }), { rate: 0.4, source: 'filing (clamped)' });
    assert.deepEqual(effectiveTaxRate({ incomeTaxExpense: -2, incomeBeforeTax: 10 }), { rate: 0, source: 'filing (clamped)' });
});
test('falls back to 21% when it cannot be computed', () => {
    assert.equal(FALLBACK_TAX_RATE, 0.21);
    for (const inc of [{}, undefined, { incomeTaxExpense: 1 }, { incomeTaxExpense: 1, incomeBeforeTax: 0 },
        { incomeTaxExpense: 1, incomeBeforeTax: -5 }, { incomeTaxExpense: NaN, incomeBeforeTax: 10 }]) {
        assert.deepEqual(effectiveTaxRate(inc), { rate: 0.21, source: 'fallback' }, JSON.stringify(inc));
    }
    // and the restatement uses it: fixtures carry no tax fields
    const r = restate(BATCH_FIXTURES.CAT, BATCH_FIXTURES.CAT.income.ebitda + 1 * B, true);
    assert.equal(r.restatement.taxRate, 0.21);
    assert.equal(r.restatement.taxRateSource, 'fallback');
    assert.ok(Math.abs(r.restatement.afterTaxDelta - 0.79 * B) < 1);
});

out('\n(a) monotonicity: total never falls as EBITDA rises (everything else fixed)\n');
// Exclusion: missing revenue, where the restatement refuses (SCALE_MISSING_REVENUE, tested above).
// Negative-equity fixtures (BA, MCD, STRESS_BANKRUPT) are swept too since revision 11: ROE is not
// applicable when equity <= 0, so the after-tax delta / negative equity no longer lowers it.
const eligible = (d) => d.income.revenue > 0;
for (const cash of [false, true]) {
    for (const [t, d] of Object.entries(BATCH_FIXTURES)) {
        if (!eligible(d)) continue;
        test(`${t} (${cash ? 'cash' : 'non-cash'}): non-decreasing over ${ebitdaLadder(d).length} increasing EBITDA values`, () => {
            const ind = industryOf(d);
            assertNonDecreasing(ebitdaLadder(d), (e) => scoreWithEbitdaOverride(d, e, ind, { cash }).after, 'EBITDA ');
        });
    }
}
test('negative equity: a higher EBITDA never lowers the score (MCD; revision 115: ROE is information, not scored)', () => {
    const d = BATCH_FIXTURES.MCD, e = d.income.ebitda;
    assert.ok(d.balance.totalStockholdersEquity < 0);
    const lo = restate(d, e * 1.3), hi = restate(d, e * 1.4);
    assert.equal(hi.after.scores.roe, undefined); assert.equal(hi.after.information.roe.state, 'not applicable');
    assert.ok(hi.after.total >= lo.after.total, `${lo.after.total} -> ${hi.after.total}`);
});
test('regression: a huge EBITDA never scores below the filing for a highly levered company (Boeing-type)', () => {
    // At filing ZERO_INT_LEVERED is at ~6.6x, past its poor point (it got leverage-tail points until revision 115).
    const d = BATCH_FIXTURES.ZERO_INT_LEVERED, ind = industryOf(d);
    const base = calculateFullScore(structuredClone(d), ind);
    assert.ok(!base.ruleEffects.leverageTail, 'no leverage tail since revision 115');
    for (const cash of [false, true]) {
        const extreme = scoreWithEbitdaOverride(d, 1.5e16, ind, { cash }).after;   // EBITDA/Interest ~ millions
        assert.ok(extreme.total >= base.total, `${extreme.total} < filing ${base.total}`);
        for (const k of ['debtToEBITDA']) assert.ok(Math.abs(extreme.scores[k].score - extreme.scores[k].maxPoints) < 0.005);
    }
});
test('filing gates are reused: before is the plain score, after carries the same gates', () => {
    for (const t of ['NEE', 'CAT', 'ZERO_INT_LEVERED']) {
        const d = BATCH_FIXTURES[t], ind = industryOf(d);
        const r = scoreWithEbitdaOverride(d, d.income.ebitda * 3, ind, { cash: true });
        assert.deepEqual(r.before, calculateFullScore(structuredClone(d), ind));
        assert.deepEqual(r.after.gates, r.before.gates);
    }
});
test('a negative EBITDA scores debt / EBITDA 0 and never raises the score', () => {
    const d = BATCH_FIXTURES.ZERO_INT_LEVERED, ind = industryOf(d);
    const r = scoreWithEbitdaOverride(d, -1e9, ind, { cash: false });
    assert.equal(r.after.scores.debtToEBITDA.score, 0);
    assert.ok(r.after.total <= r.before.total);
});

out('\nthe { amount } option (step 3: a restatement as a one-time amount)\n');
test('amount = newEbitda - filing gives the identical result to the absolute value, on every fixture', () => {
    for (const [name, d] of Object.entries(BATCH_FIXTURES)) {
        const e = ebitdaOf(d);
        if (e === null || !(d.income?.revenue > 0)) continue;   // a restatement needs EBITDA and revenue
        const target = e + Math.abs(e) * 0.3 + 1e8;
        const byValue = scoreWithEbitdaOverride(d, target, industryOf(d), { cash: true });
        const byAmount = scoreWithEbitdaOverride(d, null, industryOf(d), { cash: true, amount: target - e });
        assert.deepEqual(byAmount.after, byValue.after, name);
        assert.equal(byAmount.restatement.delta, byValue.restatement.delta, name);
    }
});
test('amount 0 leaves the score as filed; the amount is used exactly (no recomputation through EBITDA)', () => {
    const d = BATCH_FIXTURES.CAT;
    const r0 = scoreWithEbitdaOverride(d, null, industryOf(d), { cash: false, amount: 0 });
    assert.equal(r0.after.total, r0.before.total);
    const a = 0.1 + 0.2;   // not exactly representable: must come back unchanged
    assert.equal(scoreWithEbitdaOverride(d, null, industryOf(d), { cash: false, amount: a }).restatement.delta, a);
    assert.throws(() => scoreWithEbitdaOverride(d, null, industryOf(d), { cash: false, amount: NaN }), /amount must be a finite number/);
});
test('the total never falls as the amount rises (gates frozen), on every fixture', () => {
    for (const [name, d] of Object.entries(BATCH_FIXTURES)) {
        const e = ebitdaOf(d);
        if (e === null || !(d.income?.revenue > 0)) continue;
        const span = Math.max(Math.abs(e), 1e8);
        const amounts = Array.from({ length: 21 }, (_, i) => (i - 10) * span * 0.1);
        assertNonDecreasing(amounts, (a) => scoreWithEbitdaOverride(d, null, industryOf(d), { cash: true, amount: a }).after, name);
    }
});

out(`\n${passed} passed, ${failed} failed\n`);
if (failed) process.exit(1);
