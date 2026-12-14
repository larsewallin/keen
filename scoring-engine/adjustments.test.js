// Tests for adjustments.js. Run: node scoring-engine/adjustments.test.js  (npm run test:adjustments)
// Plain node:assert, same offline-fixture approach as verify.js. Exits non-zero on any failure.
import assert from 'node:assert/strict';
import {
    ADJUSTMENT_TYPES, applyAdjustments, scoreWithAdjustments
} from './adjustments.js';
import { BATCH_FIXTURES } from './fixtures/batch-fixtures.js';
import { calculateFullScore, detectIndustry } from './index.js';
import { geometricLadder, assertNonDecreasing } from './fixtures/monotonicity.js';

console.log = console.warn = () => {}; // engine emits verbose debug logging
const out = process.stdout.write.bind(process.stdout);

let passed = 0, failed = 0;
function test(name, fn) {
    try { fn(); passed++; out(`  ✓ ${name}\n`); }
    catch (e) { failed++; out(`  ✗ ${name}\n      ${String(e.message).split('\n').slice(0, 4).join('\n      ')}\n`); }
}
const deepFreeze = (o) => { Object.values(o).forEach((v) => v && typeof v === 'object' && deepFreeze(v)); return Object.freeze(o); };
const AT = '2000-01-01T00:00:00.000Z';
const base = () => structuredClone(BATCH_FIXTURES.AAPL);   // positive EBITDA, nonzero interest and equity
const B = 1e9;

// Every ratio whose VALUE moved, and confirm every other ratio is byte-identical (value AND score).
function assertOnlyMoved(rec, expected) {
    const moved = Object.keys(rec.diff.ratios).filter((k) => rec.diff.ratios[k].valueChanged).sort();
    assert.deepEqual(moved, [...expected].sort(), 'set of ratios whose value changed');
    for (const [k, r] of Object.entries(rec.diff.ratios)) {
        if (!expected.includes(k)) {
            assert.deepStrictEqual(rec.after.scores[k], rec.before.scores[k], `untouched ratio ${k} must be identical`);
            assert.equal(r.scoreChange, 0);
        }
    }
}

console.log = () => {};
out('\nRegistry\n');
test('exactly 4 types with id/label/description/modifies', () => {
    assert.deepEqual(Object.keys(ADJUSTMENT_TYPES).sort(),
        ['capital_injection', 'debt_change', 'ebitda_addback', 'one_time_charge_exclusion']);
    for (const [k, t] of Object.entries(ADJUSTMENT_TYPES)) {
        assert.equal(t.id, k);
        assert.ok(t.label && t.description && t.modifies.length > 0);
    }
});

out('\nEach type individually (AAPL fixture)\n');
test('ebitda_addback: EBITDA (= operating income + D&A) += amount via operating income; EBITDA ratios and operating margin move', () => {
    const f = base(), amt = 20 * B;
    const rec = scoreWithAdjustments(f, [{ type: 'ebitda_addback', amount: amt, reason: 'restructuring' }], { appliedAt: AT });
    assertOnlyMoved(rec, ['debtToEBITDA', 'ebitdaToInterest']);
    assert.equal(applyAdjustments(f, [{ type: 'ebitda_addback', amount: amt, reason: 'x' }]).income.operatingIncome, f.income.operatingIncome + amt);
    assert.ok(rec.after.scores.debtToEBITDA.value < rec.before.scores.debtToEBITDA.value);
    assert.deepEqual(ADJUSTMENT_TYPES.ebitda_addback.affectsRatios.sort(), ['debtToEBITDA', 'ebitdaToInterest']);
});

test('ebitda_addback ignores FMP\'s stored EBITDA: the base is always operating income + D&A', () => {
    const f = base(); f.income.ebitda = 0;   // a stored figure is never read
    const adj = applyAdjustments(f, [{ type: 'ebitda_addback', amount: 5 * B, reason: 'x' }]);
    assert.equal(adj.income.operatingIncome, base().income.operatingIncome + 5 * B);
    const g = base(); delete g.cashFlow.depreciationAndAmortization;
    assert.throws(() => applyAdjustments(g, [{ type: 'ebitda_addback', amount: 5 * B, reason: 'x' }]), /EBITDA \(operating income \+ D&A\)/);
});

test('capital_injection: cash, equity (and assets) rise; debt untouched; expected ratios move', () => {
    const f = base(), amt = 30 * B;
    const rec = scoreWithAdjustments(f, [{ type: 'capital_injection', amount: amt, reason: 'equity raise' }], { appliedAt: AT });
    assertOnlyMoved(rec, ['currentRatio', 'quickRatio', 'liquidityCoverage', 'cashToAssets', 'liabilitiesToAssets',
        'roa', 'retainedEarningsToAssets']);
    const a = applyAdjustments(f, [{ type: 'capital_injection', amount: amt, reason: 'x' }]);
    assert.equal(a.balance.cashAndCashEquivalents, f.balance.cashAndCashEquivalents + amt);
    assert.equal(a.balance.totalStockholdersEquity, f.balance.totalStockholdersEquity + amt);
    assert.equal(a.balance.totalEquity, f.balance.totalEquity + amt);
    assert.equal(a.balance.totalDebt, f.balance.totalDebt, 'debt must not change');
    assert.equal(a.income.ebitda, f.income.ebitda);
    assert.equal(a.balance.retainedEarnings, f.balance.retainedEarnings);
    assert.ok(rec.after.information.netDebtToEBITDA.value < rec.before.information.netDebtToEBITDA.value, 'net debt falls (information since revision 21)');
    assert.ok(rec.after.scores.cashToAssets.value > rec.before.scores.cashToAssets.value, 'cash / assets rises');
    assert.ok(rec.after.scores.liquidityCoverage.value > rec.before.scores.liquidityCoverage.value, '12-month sources rise');
    assert.ok(rec.after.scores.liabilitiesToAssets.value < rec.before.scores.liabilitiesToAssets.value, 'liabilities unchanged, assets up');
    // statement lines only (revision 14): the ratios follow, e.g. current ratio = (current assets + amt) / current liabilities
    assert.equal(a.balance.totalCurrentAssets, f.balance.totalCurrentAssets + amt);
    assert.equal(a.balance.totalAssets, f.balance.totalAssets + amt);
    assert.ok(Math.abs(rec.after.scores.currentRatio.value - (f.balance.totalCurrentAssets + amt) / f.balance.totalCurrentLiabilities) < 1e-12);
    assert.deepEqual(a.ratios, f.ratios, 'FMP ratio fields are never written');
});

test('one_time_charge_exclusion: only net margin / ROE / ROA move; EBITDA untouched', () => {
    const f = base(), amt = 15 * B;
    const rec = scoreWithAdjustments(f, [{ type: 'one_time_charge_exclusion', amount: amt, reason: 'litigation' }], { appliedAt: AT });
    assertOnlyMoved(rec, ['netMargin', 'roa']);
    const a = applyAdjustments(f, [{ type: 'one_time_charge_exclusion', amount: amt, reason: 'x' }]);
    assert.equal(a.income.ebitda, f.income.ebitda);
    assert.equal(a.income.operatingIncome, f.income.operatingIncome);
    assert.equal(a.balance.cashAndCashEquivalents, f.balance.cashAndCashEquivalents);
    assert.equal(a.balance.totalDebt, f.balance.totalDebt);
    assert.equal(a.income.netIncome, f.income.netIncome + amt);
    assert.ok(Math.abs(rec.after.scores.netMargin.value - (f.income.netIncome + amt) / f.income.revenue) < 1e-12);
    assert.ok(Math.abs(rec.after.scores.roa.value - (f.income.netIncome + amt) / f.balance.totalAssets) < 1e-12);
    assert.deepEqual(a.ratios, f.ratios, 'FMP ratio fields are never written');
});

test('debt_change paydown: only leverage ratios move; total debt and total liabilities += amount', () => {
    const f = base(), amt = -40 * B;
    const rec = scoreWithAdjustments(f, [{ type: 'debt_change', amount: amt, reason: 'repaid term loan' }], { appliedAt: AT });
    assertOnlyMoved(rec, ['debtToEBITDA', 'fcfToDebt', 'liabilitiesToAssets']);
    const a = applyAdjustments(f, [{ type: 'debt_change', amount: amt, reason: 'x' }]);
    assert.equal(a.balance.totalDebt, f.balance.totalDebt + amt);
    assert.equal(a.balance.totalLiabilities, f.balance.totalLiabilities + amt, 'liabilities move with the debt (revision 11)');
    assert.equal(a.balance.cashAndCashEquivalents, f.balance.cashAndCashEquivalents, 'cash not adjusted');
    assert.equal(a.balance.totalAssets, f.balance.totalAssets, 'total assets not adjusted');
    assert.equal(a.balance.shortTermDebt, f.balance.shortTermDebt, 'short-term debt not adjusted');
    assert.ok(rec.after.scores.liabilitiesToAssets.value < rec.before.scores.liabilitiesToAssets.value);
    const g = base(); delete g.balance.totalLiabilities;   // blank: written from assets - equity, then + amount
    const b = applyAdjustments(g, [{ type: 'debt_change', amount: amt, reason: 'x' }]);
    assert.equal(b.balance.totalLiabilities, g.balance.totalAssets - g.balance.totalStockholdersEquity + amt);
    assert.ok(rec.after.scores.debtToEBITDA.value < rec.before.scores.debtToEBITDA.value);
});

test('debt_change new debt (positive) raises leverage; works from long+short term debt when totalDebt missing', () => {
    const f = base(); delete f.balance.totalDebt; f.balance.longTermDebt = 80 * B; f.balance.shortTermDebt = 25 * B;
    const rec = scoreWithAdjustments(f, [{ type: 'debt_change', amount: 10 * B, reason: 'new notes' }], { appliedAt: AT });
    assert.equal(applyAdjustments(f, [{ type: 'debt_change', amount: 10 * B, reason: 'x' }]).balance.totalDebt, 115 * B);
    assert.ok(rec.after.scores.debtToEBITDA.value > rec.before.scores.debtToEBITDA.value);
});

out('\nCombined adjustments\n');
test('EBITDA add-back + capital injection: union of moved ratios, applied in order', () => {
    const f = base();
    const adjs = [
        { type: 'ebitda_addback', amount: 10 * B, reason: 'one-off restructuring' },
        { type: 'capital_injection', amount: 25 * B, reason: 'sponsor equity' }
    ];
    const rec = scoreWithAdjustments(f, adjs, { appliedAt: AT });
    assertOnlyMoved(rec, ['debtToEBITDA', 'ebitdaToInterest', 'currentRatio', 'quickRatio',
        'liquidityCoverage', 'cashToAssets', 'liabilitiesToAssets', 'roa', 'retainedEarningsToAssets']);
    assert.deepStrictEqual(applyAdjustments(f, adjs), applyAdjustments(applyAdjustments(f, [adjs[0]]), [adjs[1]]));
    assert.equal(rec.adjustments.length, 2);
    assert.equal(rec.adjustments[0].label, 'Adjusted EBITDA add-back');
});

test('results compose consistently: the four types commute (order only matters for validation errors)', () => {
    const f = base();
    const inj = { type: 'capital_injection', amount: 50 * B, reason: 'a' }, chg = { type: 'one_time_charge_exclusion', amount: 10 * B, reason: 'b' };
    const debt = { type: 'debt_change', amount: -20 * B, reason: 'c' };
    const close = (x, y, path = '') => {
        if (x && typeof x === 'object') return Object.keys(x).forEach((k) => close(x[k], y[k], `${path}.${k}`));
        if (typeof x !== 'number') return assert.equal(x, y, path);
        assert.ok(Math.abs(x - y) <= 1e-9 * Math.max(1, Math.abs(x)), `${path}: ${x} vs ${y}`);
    };
    close(applyAdjustments(f, [inj, chg, debt]), applyAdjustments(f, [debt, chg, inj]));
    // ...but the order IS honored for validation: paying down more than the debt left after a larger paydown must fail
    const big = { type: 'debt_change', amount: -90 * B, reason: 'd' }, big2 = { type: 'debt_change', amount: -30 * B, reason: 'e' };
    assert.throws(() => applyAdjustments(f, [big, big2]), /exceeds or fully retires/);
});

out('\nRejections\n');
const bad = (name, adj, re) => test(`rejects ${name}`, () => assert.throws(() => applyAdjustments(base(), [adj]), re));
bad('unknown type', { type: 'magic_addback', amount: 1, reason: 'x' }, /unknown adjustment type "magic_addback"/);
bad('inherited-property type ("toString")', { type: 'toString', amount: 1, reason: 'x' }, /unknown adjustment type/);
bad('missing reason', { type: 'ebitda_addback', amount: 1 }, /reason is required/);
bad('empty reason', { type: 'ebitda_addback', amount: 1, reason: '' }, /reason is required/);
bad('whitespace-only reason', { type: 'ebitda_addback', amount: 1, reason: '   ' }, /reason is required/);
bad('non-string reason', { type: 'ebitda_addback', amount: 1, reason: 42 }, /reason is required/);
bad('string amount', { type: 'ebitda_addback', amount: '5', reason: 'x' }, /amount must be a finite number/);
bad('NaN amount', { type: 'ebitda_addback', amount: NaN, reason: 'x' }, /finite number/);
bad('Infinity amount', { type: 'capital_injection', amount: Infinity, reason: 'x' }, /finite number/);
bad('missing amount', { type: 'ebitda_addback', reason: 'x' }, /finite number/);
bad('zero amount (positive type)', { type: 'capital_injection', amount: 0, reason: 'x' }, /greater than 0/);
bad('negative amount (positive type)', { type: 'one_time_charge_exclusion', amount: -5, reason: 'x' }, /greater than 0/);
bad('zero debt change', { type: 'debt_change', amount: 0, reason: 'x' }, /non-zero/);
bad('paydown larger than debt', { type: 'debt_change', amount: -500 * B, reason: 'x' }, /exceeds or fully retires/);
bad('non-object adjustment', null, /must be an object/);
test('rejects non-array adjustments', () => assert.throws(() => applyAdjustments(base(), { type: 'ebitda_addback' }), /must be an array/));
test('rejects capital injection when equity is unavailable (no silent no-op)', () => {
    const f = base(); delete f.balance.totalStockholdersEquity; delete f.balance.totalEquity;
    assert.throws(() => applyAdjustments(f, [{ type: 'capital_injection', amount: 1 * B, reason: 'x' }]), /equity/);
});
test('one bad entry rejects the whole batch (nothing half-applied)', () => {
    const f = base();
    assert.throws(() => applyAdjustments(f, [
        { type: 'ebitda_addback', amount: 1 * B, reason: 'ok' },
        { type: 'ebitda_addback', amount: 1 * B, reason: '' }
    ]));
    assert.deepStrictEqual(f, base());
});

out('\nImmutability and no-op\n');
test('applyAdjustments never mutates its (deep-frozen) input and returns independent copies', () => {
    const f = deepFreeze(base()); const snap = JSON.stringify(f);
    const adj = deepFreeze([
        { type: 'ebitda_addback', amount: 1 * B, reason: 'a' }, { type: 'capital_injection', amount: 2 * B, reason: 'b' },
        { type: 'one_time_charge_exclusion', amount: 1 * B, reason: 'c' }, { type: 'debt_change', amount: -1 * B, reason: 'd' }
    ]);
    const out2 = applyAdjustments(f, adj);
    assert.equal(JSON.stringify(f), snap);
    for (const s of ['profile', 'ratios', 'income', 'balance', 'cashFlow']) assert.notEqual(out2[s], f[s]);
});
test('scoreWithAdjustments does not mutate its input either', () => {
    const f = deepFreeze(base()); const snap = JSON.stringify(f);
    scoreWithAdjustments(f, [{ type: 'debt_change', amount: -1 * B, reason: 'x' }]);
    assert.equal(JSON.stringify(f), snap);
});
test('zero adjustments: adjusted == original, diff is empty, engine path unchanged', () => {
    const f = base();
    assert.deepStrictEqual(applyAdjustments(f, []), f);
    const rec = scoreWithAdjustments(f, [], { appliedAt: AT });
    assert.deepStrictEqual(rec.after, rec.before);
    assert.equal(rec.diff.total.change, 0);
    assert.deepEqual(rec.diff.changedRatios, []);
    assert.deepEqual(rec.adjustments, []);
});
test('all 31+ fixtures: zero adjustments leave every score untouched', () => {
    for (const [t, d] of Object.entries(BATCH_FIXTURES)) {
        const rec = scoreWithAdjustments(d, [], { appliedAt: AT });
        assert.deepStrictEqual(rec.after, rec.before, t);
    }
});

out('\nAudit record shape\n');
test('record has before/after/diff/adjustments/appliedAt with labels, descriptions and per-field changes', () => {
    const rec = scoreWithAdjustments(base(), [{ type: 'ebitda_addback', amount: 5 * B, reason: 'r' }]);
    assert.deepEqual(Object.keys(rec).sort(), ['adjustments', 'after', 'appliedAt', 'before', 'diff', 'industry']);
    assert.equal(rec.appliedAt, null, 'the engine never reads the clock (external review round 2): the caller stamps the time');
    assert.equal(scoreWithAdjustments(base(), [{ type: 'ebitda_addback', amount: 5 * B, reason: 'r' }], { appliedAt: '2026-10-19T00:00:00.000Z' }).appliedAt, '2026-10-19T00:00:00.000Z');
    const a = rec.adjustments[0];
    assert.equal(a.reason, 'r'); assert.equal(a.label, 'Adjusted EBITDA add-back'); assert.ok(a.description);
    assert.deepEqual(a.changes.map((c) => c.field), ['income.operatingIncome']);
    assert.equal(a.changes[0].after - a.changes[0].before, 5 * B);
});

// ---------- monotonicity: no Boeing-style drops through the classification gates ----------
// For each type, the amount is stepped so its target ratios move in the "better" direction with
// everything else fixed, and the total must never fall. Fixtures/ratios where the ADJUSTMENT'S OWN
// ARITHMETIC legitimately moves another ratio the wrong way are excluded or pinned, so a failure
// here can only come from a gate (utility type, cyclicality, raw 60/85):
//   - negative equity: +equity flips Debt/Equity from (perfect-scoring) negative to positive, and
//     ROE += amount / equity falls; excluded for the three types that touch equity.
//   - capital injection: more equity/assets also lowers ROE, ROA, asset turnover and RE/Assets by
//     design; those four are pinned (to ~0, through net income, revenue and retained earnings) so they can't move.
//   - (until revision 22) debt paydown with negative FCF was excluded: FCF/Debt got MORE negative as debt shrank.
const industryOf = (d) => detectIndustry(d.profile.sector, d.profile.industry);
const equityOf = (d) => d.balance.totalStockholdersEquity ?? d.balance.totalEquity;
const ebitdaOf = (d) => d.income.ebitda || (d.income.operatingIncome + (d.cashFlow.depreciationAndAmortization || 0));
const debtOf = (d) => d.balance.totalDebt;

const SWEEPS = {
    ebitda_addback: {
        eligible: (d) => Number.isFinite(ebitdaOf(d)),
        amounts: (d) => [...geometricLadder(Math.abs(ebitdaOf(d)) * 1e-3 || 1e6, Math.abs(ebitdaOf(d)) * 1e6 || 1e15), 1.5e16]
    },
    one_time_charge_exclusion: {
        eligible: (d) => equityOf(d) > 0 && d.income.revenue > 0,
        amounts: (d) => geometricLadder(d.income.revenue * 1e-4, d.income.revenue * 100),
        // Only reaches cyclicality through the adjusted score (it can add ~6 points), and no stock fixture
        // sits close enough: a loss-making UAL with no short-term investments starts at 60, so adding the
        // charge back carries it through the start rule's none / phase-in / full regions (x0.95: 61.75-65). Revision 20
        // (the CCC's points to the rest of Liquidity) lifted it to 65; 20% less cash (taken out of equity) puts it back at 63.
        extra: () => {
            const d = structuredClone(BATCH_FIXTURES.UAL);
            d.income.netIncome = -0.3 * d.income.revenue;
            d.balance.shortTermInvestments = 0;
            const cut = 0.2 * d.balance.cashAndCashEquivalents;
            for (const k of ['cashAndCashEquivalents', 'totalCurrentAssets', 'totalAssets', 'totalStockholdersEquity', 'totalEquity']) if (typeof d.balance[k] === 'number') d.balance[k] -= cut;
            return { 'UAL (loss-making variant)': d };
        }
    },
    debt_change: {   // from +5x debt (new debt) down to -0.99x debt (paydown): leverage falls throughout
        eligible: (d) => equityOf(d) > 0 && debtOf(d) > 0,
        amounts: (d) => [
            ...geometricLadder(debtOf(d) * 1e-3, debtOf(d) * 5).reverse(),
            ...geometricLadder(debtOf(d) * 1e-3, debtOf(d) * 0.99).map((x) => -x)
        ]
    },
    capital_injection: {
        eligible: (d) => equityOf(d) > 0,
        prepare: (d) => {
            const c = structuredClone(d);
            // ROE, ROA and asset turnover pinned near 0 through their statement lines (revision 14: the ratios
            // are computed from the statements): net income and revenue of $1 keep them below any band as
            // equity and assets grow. Nothing else the injection moves reads revenue or net income.
            c.income.netIncome = 1; c.income.revenue = 1;
            c.balance.retainedEarnings = 0;
            return c;
        },
        amounts: (d) => geometricLadder(d.balance.totalAssets * 1e-4, d.balance.totalAssets * 100)
    }
};

// Revision 33: the cyclicality rule is gone, so no classification gate is derived; the frozen-gates path stays (a future
// gate is frozen by default) and the sweep checks that re-deriving changes nothing.
const gateKey = (g) => JSON.stringify(g || {});
for (const [type, sweep] of Object.entries(SWEEPS)) {
    out(`\nmonotonicity: ${type}\n`);
    const flips = [];
    for (const [t, fixture] of Object.entries({ ...BATCH_FIXTURES, ...(sweep.extra ? sweep.extra() : {}) })) {
        if (!sweep.eligible(fixture)) continue;
        const d = sweep.prepare ? sweep.prepare(fixture) : fixture;
        const ind = industryOf(d);
        const amounts = sweep.amounts(d);
        test(`${t}: non-decreasing over ${amounts.length} amounts`, () => {
            assertNonDecreasing(amounts, (amount) => scoreWithAdjustments(d, [{ type, amount, reason: 'sweep' }], { industry: ind }).after,
                `${type} amount `);
        });
        // Coverage: would re-deriving the gates from the adjusted numbers have flipped any of them?
        const filing = gateKey(calculateFullScore(structuredClone(d), ind).gates);
        const flipped = amounts.some((amount) =>
            gateKey(calculateFullScore(applyAdjustments(d, [{ type, amount, reason: 'x' }]), ind).gates) !== filing);
        if (flipped) flips.push(t);
    }
    const lst = (a) => `${a.length}: ${a.slice(0, 6).join(', ')}${a.length > 6 ? ', …' : ''}`;
    test('no sweep changes a gate (revision 33: none is derived)', () => {
        assert.equal(flips.length, 0, `gate flips ${lst(flips)}`);
    });
    test('after carries the filing gates', () => {
        const d = sweep.prepare ? sweep.prepare(BATCH_FIXTURES.CAT) : BATCH_FIXTURES.CAT;
        const amount = sweep.amounts(d)[100];
        const rec = scoreWithAdjustments(d, [{ type, amount, reason: 'x' }]);
        assert.deepEqual(rec.after.gates, rec.before.gates);
    });
}

out(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
