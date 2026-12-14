// Tests for corrections.js. Run: node scoring-engine/corrections.test.js  (npm run test:corrections)
// Plain node:assert. Uses a complete, internally consistent company (every statement line present,
// every identity exact) because the batch fixtures omit most statement lines.
import assert from 'node:assert/strict';
import { COVERAGE_RULES } from './statementRatios.js';
import {
    calculateFullScore, detectIndustry, scoreWithCorrections, applyCorrections, listCorrectableFields,
    CORRECTABLE_FIELDS, RATIOS_REACHED, scoreWithAdjustments
} from './index.js';
import { geometricLadder, assertNonDecreasing } from './fixtures/monotonicity.js';
import { richCompany } from './fixtures/rich-company.js';
import { BATCH_FIXTURES } from './fixtures/batch-fixtures.js';

console.log = console.warn = () => {}; // engine emits verbose debug logging
const out = process.stdout.write.bind(process.stdout);
let passed = 0, failed = 0;
function test(name, fn) {
    try { fn(); passed++; out(`  ✓ ${name}\n`); }
    catch (e) { failed++; out(`  ✗ ${name}\n      ${String(e.message).split('\n').slice(0, 4).join('\n      ')}\n`); }
}
const B = 1e9;
const deepFreeze = (o) => { Object.values(o).forEach((v) => v && typeof v === 'object' && deepFreeze(v)); return Object.freeze(o); };

const IND = (f) => detectIndustry(f.profile.sector, f.profile.industry);
const correct = (f, corrections) => scoreWithCorrections(f, corrections, IND(f));
const moved = (r) => Object.keys(r.diff.ratios).filter((k) => r.diff.ratios[k].valueChanged).sort();
// A distinct, valid corrected value per field (same sign as the filing, ~20% off).
const CORRECTED = {
    'income.revenue': 46 * B, 'income.costOfRevenue': 30 * B, 'income.operatingIncome': 6 * B,
    'cashFlow.depreciationAndAmortization': 1.8 * B, 'income.interestExpense': 0.7 * B,
    'income.netIncome': 4.2 * B, 'balance.cashAndCashEquivalents': 5 * B, 'balance.netReceivables': 7.5 * B,
    'balance.inventory': 7 * B, 'balance.accountPayables': 4 * B, 'balance.shortTermDebt': 2 * B, 'balance.longTermDebt': 14 * B,
    'balance.otherDebt': 1.6 * B, 'balance.retainedEarnings': 13 * B, 'cashFlow.operatingCashFlow': 6.5 * B,
    'cashFlow.capitalExpenditure': -2 * B, 'balance.shortTermInvestments': 0.6 * B, 'cashFlow.netDividendsPaid': -1.5 * B,
    'balance.undrawnCommittedFacilities': 3.6 * B
};
// A correction entry; the undrawn-credit-line fill-in (P7) also carries its evidence and confirmation.
const EVIDENCE = { evidence: '10-K FY2025, note 9: $4.0B revolver, $3.6B undrawn, matures 2029', committedBeyond12Months: true };
const entry = (field, value) => ({ field, value, ...(CORRECTABLE_FIELDS[field].evidenced ? EVIDENCE : {}) });

out('\nfollow-through: each correctable field reaches exactly the ratios in the dependency map\n');
// Capex and D&A reach the 12-month coverage only through its capex use: actual capex, or D&A in its place when capex is
// blank (revision 43; min(|capex|, D&A) before): expected only when that term actually changes (D&A does not reach it
// when capex is filed).
const capexTerm = (f) => (Number.isFinite(f.cashFlow.capitalExpenditure) ? Math.abs(f.cashFlow.capitalExpenditure) : Math.abs(f.cashFlow.depreciationAndAmortization || 0));
const reachedFor = (field, before, after) => RATIOS_REACHED[field].filter((k) => !(k === 'liquidityCoverage'
    && ['cashFlow.capitalExpenditure', 'cashFlow.depreciationAndAmortization'].includes(field) && capexTerm(before) === capexTerm(after)));
for (const field of Object.keys(CORRECTABLE_FIELDS)) {
    test(field, () => {
        const r = correct(richCompany(), [entry(field, CORRECTED[field])]);
        // revision 114: payable days are reached only where the file scores them
        assert.deepEqual(moved(r), reachedFor(field, richCompany(), applyCorrections(richCompany(), [entry(field, CORRECTED[field])]).financials).filter((k) => !['dpoChange', 'dpoLevel'].includes(k) || r.diff.ratios[k]).sort());
        assert.deepEqual(r.corrections.map((c) => [c.field, c.corrected]), [[field, CORRECTED[field]]]);
    });
}

test('capex reaches the 12-month coverage (also when |capex| is below D&A)', () => {
    const f = richCompany(); f.cashFlow.capitalExpenditure = -0.5 * f.cashFlow.depreciationAndAmortization;
    const r = correct(f, [{ field: 'cashFlow.capitalExpenditure', value: -0.6 * f.cashFlow.depreciationAndAmortization }]);
    assert.deepEqual(moved(r), [...RATIOS_REACHED['cashFlow.capitalExpenditure']].sort());
});

out('\nidentities hold after every correction\n');
const sum = (...xs) => xs.reduce((a, b) => a + b, 0);
const close = (a, b, label) => assert.ok(Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(a)), `${label}: ${a} vs ${b}`);
test('FCF, net debt, gross profit, A = L + E, and the total-debt residual are kept; FMP\'s EBITDA untouched', () => {
    for (const field of Object.keys(CORRECTABLE_FIELDS)) {
        const f = applyCorrections(richCompany(), [entry(field, CORRECTED[field])]).financials;
        const { income: i, balance: b, cashFlow: c } = f;
        close(c.freeCashFlow, c.operatingCashFlow + c.capitalExpenditure, `${field} FCF`);
        close(b.netDebt, b.totalDebt - b.cashAndCashEquivalents, `${field} net debt`);
        close(i.grossProfit, i.revenue - i.costOfRevenue, `${field} gross profit`);
        close(b.totalAssets, b.totalLiabilities + b.totalEquity, `${field} A = L + E`);
        assert.equal(i.ebitdaReported, 6.9 * B, `${field}: FMP's reported EBITDA is reference only`);
        assert.ok(!('ebitda' in i), `${field}: no stored EBITDA is written; it is operating income + D&A`);
        const otherDebt = field === 'balance.otherDebt' ? CORRECTED[field] : 1.3 * B;
        close(b.totalDebt, sum(b.shortTermDebt, b.longTermDebt, otherDebt), `${field} total debt`);
    }
});
test('asset corrections offset to equity; liability corrections offset to equity the other way; RE leaves equity as filed', () => {
    const cash = applyCorrections(richCompany(), [{ field: 'balance.cashAndCashEquivalents', value: 5 * B }]);
    close(cash.financials.balance.totalStockholdersEquity, 17.2 * B, 'cash +1B -> equity +1B');
    assert.ok(cash.trace.some((t) => t.field === 'balance.totalStockholdersEquity' && /offset to equity/.test(t.note)));
    const debt = applyCorrections(richCompany(), [{ field: 'balance.longTermDebt', value: 14 * B }]);
    close(debt.financials.balance.totalStockholdersEquity, 14.2 * B, 'debt +2B -> equity -2B');
    const re = applyCorrections(richCompany(), [{ field: 'balance.retainedEarnings', value: 13 * B }]);
    close(re.financials.balance.totalStockholdersEquity, 16.2 * B, 'RE');
});
test('ratios follow the corrected lines (revision 14: no TTM delta rule), e.g. cash +1B -> current ratio +1B / current liabilities', () => {
    const r = correct(richCompany(), [{ field: 'balance.cashAndCashEquivalents', value: 5 * B }]);
    close(r.after.scores.currentRatio.value, (18 + 1) / 12.4, 'current ratio');
    close(r.before.scores.currentRatio.value, 18 / 12.4, 'current ratio as filed, from the statements');
    const a = applyCorrections(richCompany(), [{ field: 'balance.cashAndCashEquivalents', value: 5 * B }]);
    assert.deepEqual(a.financials.ratios, richCompany().ratios, 'FMP ratio fields are never written');
    assert.ok(!a.trace.some((t) => t.field.startsWith('ratios.')));
});
test('several fields in one call compose (latest-wins stacking is the contract\'s job)', () => {
    const r = correct(richCompany(), [{ field: 'income.revenue', value: 46 * B }, { field: 'balance.longTermDebt', value: 14 * B }]);
    assert.deepEqual(moved(r), [...new Set([...RATIOS_REACHED['income.revenue'], ...RATIOS_REACHED['balance.longTermDebt']])].sort());
});

out('\nutility type follows FMP\'s industry name, not the corrected figures\n');
test('correcting a regulated utility\'s debt below 4x Debt/EBITDA leaves it Regulated (revision 9)', () => {
    const util = richCompany({
        profile: { sector: 'Utilities', industry: 'Regulated Electric' },
        income: { revenue: 10 * B, costOfRevenue: 6 * B, grossProfit: 4 * B, operatingIncome: 2.2 * B },   // EBITDA 2.2 + 1.4 = 3.6
        cashFlow: { capitalExpenditure: -3 * B, operatingCashFlow: 3.5 * B, freeCashFlow: 0.5 * B }
    });
    assert.equal(calculateFullScore(structuredClone(util), IND(util)).detectedIndustry, 'Utilities_Regulated');
    const r = correct(util, [{ field: 'balance.longTermDebt', value: 4 * B }]);   // 6.8 / 3.6 = 1.9x
    assert.equal(r.after.detectedIndustry, 'Utilities_Regulated');
    const ipp = richCompany({ profile: { sector: 'Utilities', industry: 'Independent Power Producers' } });
    assert.equal(calculateFullScore(structuredClone(ipp), IND(ipp)).detectedIndustry, 'Utilities_Merchant');
});

out('\nleverage tail: corrected debt flows through with no special case\n');
test('Debt/EBITDA reads the corrected debt; liabilities/assets reads the corrected liabilities (revision 115: no leverage tail)', () => {
    const r = correct(richCompany(), [{ field: 'balance.longTermDebt', value: 40 * B }]);   // debt 42.8B, EBITDA 6.6B
    assert.ok(!r.after.ruleEffects.leverageTail, 'no leverage tail since revision 115');
    close(r.after.scores.debtToEBITDA.value, 42.8 / 6.6, 'scored Debt/EBITDA');
    close(r.after.scores.liabilitiesToAssets.value, (34.6 + 28) / 51, 'total liabilities moved by the corrected debt (+28B), assets as filed');
});

out('\nrefusals (nothing applied)\n');
const refuses = (corr, re) => assert.throws(() => correct(richCompany(), corr), re);
test('unknown, derived, TTM and duplicate fields', () => {
    refuses([{ field: 'income.made_up', value: 1 }], /not a correctable input/);
    refuses([{ field: 'income.ebitda', value: 9 * B }], /derived .* income.operatingIncome/);
    refuses([{ field: 'income.ebitdaReported', value: 9 * B }], /reference only and never scored/);
    refuses([{ field: 'balance.totalDebt', value: 9 * B }], /derived .* balance.shortTermDebt/);
    refuses([{ field: 'cashFlow.freeCashFlow', value: 9 * B }], /derived/);
    refuses([{ field: 'ratios.currentRatioTTM', value: 2 }], /ratios are computed from the statements/);
    refuses([{ field: 'income.revenue', value: 41 * B }, { field: 'income.revenue', value: 42 * B }], /appears twice/);
    refuses([], /non-empty array/);
});
test('non-finite values and wrong signs', () => {
    for (const v of [NaN, Infinity, '5', null]) refuses([{ field: 'income.revenue', value: v }], /finite number/);
    refuses([{ field: 'income.revenue', value: 0 }], /greater than 0/);
    refuses([{ field: 'balance.cashAndCashEquivalents', value: -1 }], /can't be negative/);
    refuses([{ field: 'income.interestExpense', value: -1 }], /can't be negative/);
    refuses([{ field: 'cashFlow.capitalExpenditure', value: 2 * B }], /negative number/);
});
test('a value ~10^6 off the filing (millions vs dollars)', () => {
    refuses([{ field: 'income.revenue', value: 40000 }], /millions \/ dollars/);          // typed in millions
    refuses([{ field: 'balance.inventory', value: 6.1e15 }], /millions \/ dollars/);    // millions applied twice
});
test('values that leave a ratio undefined that was defined in the filing', () => {
    refuses([{ field: 'balance.netReceivables', value: 0 }], /receivablesTurnover would be undefined/);
});
test('payables corrected to 0 is accepted: DPO becomes not applicable (no payables), the CCC stays defined', () => {
    const r = correct(richCompany(), [{ field: 'balance.accountPayables', value: 0 }]);
    assert.equal(r.after.information.cashConversionCycle.components.dpo.state, 'not applicable');
    close(r.after.information.cashConversionCycle.value, 6.4 / 40 * 365 + 6.1 / 27.6 * 365, 'CCC = DSO + DIO - 0');
});

out('\nfilling in values FMP left blank or reported as 0\n');
const fx = (t) => structuredClone(BATCH_FIXTURES[t]);
const noteOf = (r, field) => r.trace.find((t) => t.field === field)?.note ?? '';
test('(a) a blank field can be filled in: filing null, labelled "filled in" (MISSING_INT_POS_EBITDA interest)', () => {
    const f = fx('MISSING_INT_POS_EBITDA');
    assert.ok(!('interestExpense' in f.income));
    const r = correct(f, [{ field: 'income.interestExpense', value: 2 * B }]);
    assert.deepEqual(r.corrections, [{ field: 'income.interestExpense', label: 'Interest expense', filing: null, corrected: 2 * B, delta: null, filledIn: true }]);
    assert.match(noteOf(r, 'income.interestExpense'), /^filled in/);
    assert.equal(r.before.scores.ebitdaToInterest.state, 'missing', 'blank interest with debt is missing in the filing (0 points)');
    assert.equal(r.before.scores.ebitdaToInterest.score, 0);
    assert.equal(r.after.scores.ebitdaToInterest.state, 'ok');
    close(r.after.scores.ebitdaToInterest.value, f.income.ebitda / (2 * B), 'EBITDA / filled-in interest');
});
test('(a) a filled-in balance-sheet line leaves stored totals as filed (no double count, no equity offset)', () => {
    const f = richCompany();
    delete f.balance.inventory;
    const r = applyCorrections(f, [{ field: 'balance.inventory', value: 6.1 * B }]);
    assert.equal(r.financials.balance.totalCurrentAssets, 18 * B);
    assert.equal(r.financials.balance.totalStockholdersEquity, 16.2 * B);
    assert.ok(!r.trace.some((t) => t.field === 'balance.totalCurrentAssets' || t.field === 'balance.totalStockholdersEquity'));
});
test('(b) a ratio undefined in the filing becomes defined from the corrected statements (zero-inventory MSFT)', () => {
    const f = fx('MSFT');
    assert.equal(f.balance.inventory, 0);
    const r = correct(f, [{ field: 'balance.inventory', value: 100e6 }]);
    assert.equal(r.before.information.inventoryTurnover.state, 'not applicable', 'no inventory in the filing');
    close(r.after.information.inventoryTurnover.value, f.income.costOfRevenue / 100e6, 'inventory turnover = COGS / inventory');
    close(r.after.information.cashConversionCycle.components.dio.value, 100e6 / f.income.costOfRevenue * 365, 'DIO from statements');
});
test('(c) DSO and receivable days follow corrected receivables, whatever FMP\'s TTM fields say (STRESS_WC_BLACKOUT: TTM DSO 0)', () => {
    const f = fx('STRESS_WC_BLACKOUT');
    assert.equal(f.ratios.daysOfSalesOutstandingTTM, 0);
    const r = correct(f, [{ field: 'balance.netReceivables', value: 0.5 * B }]);
    close(r.after.information.cashConversionCycle.components.dso.value, 0.5 / 3 * 365, 'DSO from statements');
    close(r.after.information.receivableDays.value, 0.5 / 3 * 365, 'receivable days (information) from statements');
});
test('still refused: a zero-shortcut field whose corrected value is itself 0, and a ratio left undefined', () => {
    assert.throws(() => correct(fx('STRESS_WC_BLACKOUT'), [{ field: 'balance.netReceivables', value: 0 }]), /undefined after the correction|exactly 0/);
    assert.throws(() => correct(fx('MSFT'), [{ field: 'income.revenue', value: 0 }]), /greater than 0/);
});
test('idempotent: applying the same fill-in or correction again to the result changes nothing', () => {
    for (const [t, c] of [['MISSING_INT_POS_EBITDA', { field: 'income.interestExpense', value: 2 * B }],
        ['STRESS_WC_BLACKOUT', { field: 'balance.netReceivables', value: 0.5 * B }], ['MSFT', { field: 'balance.inventory', value: 100e6 }]]) {
        const once = applyCorrections(fx(t), [c]).financials;
        const twice = applyCorrections(once, [c]).financials;
        assert.deepEqual(twice, once, t);
        const ind = IND(fx(t));
        assert.deepEqual(calculateFullScore(structuredClone(twice), ind), calculateFullScore(structuredClone(once), ind), t);
    }
});
test('monotonicity: filling in a larger interest expense never raises the score', () => {
    const f = fx('MISSING_INT_POS_EBITDA');
    const ind = IND(f);
    // "better" order = smaller interest
    assertNonDecreasing(geometricLadder(1e6, 1e12).reverse(), (v) => correct(f, [{ field: 'income.interestExpense', value: v }]).after, 'interest ');
});

out('\npurity and no-op\n');
test('never mutates its input; deterministic', () => {
    const f = deepFreeze(richCompany());
    const c = [{ field: 'balance.cashAndCashEquivalents', value: 5 * B }];
    assert.deepEqual(correct(f, c), correct(f, c));
});
test('correcting a field to its filing value changes nothing', () => {
    for (const field of Object.keys(CORRECTABLE_FIELDS)) {
        if (CORRECTABLE_FIELDS[field].fillInOnly) continue;   // no filing value to correct to (undrawn credit lines)
        const f = richCompany();
        const r = correct(f, [{ field, value: listCorrectableFields(f).find((x) => x.field === field).filing }]);
        assert.deepEqual(r.after, r.before, field);
    }
});

out('\nmonotonicity: correcting an input in its "better" direction never lowers the score\n');
// Classification held at the filing so the sweep isolates the correction's own follow-through
// (re-derived gates are the known hard-threshold gap). Fields chosen where every reached ratio
// improves: cash or debt corrections also move equity, ROE and ROA the other way by design.
const sweep = (field, values) => {
    const f = richCompany();
    const ind = IND(f);
    const gates = calculateFullScore(structuredClone(f), ind).gates;
    assertNonDecreasing(values, (v) => calculateFullScore(applyCorrections(f, [{ field, value: v }]).financials, ind, { gates }), `${field} `);
};
test('operating cash flow up (Operating CF ratio, FCF/Debt)', () => sweep('cashFlow.operatingCashFlow', geometricLadder(0.1 * B, 60 * B)));
test('interest expense down (EBITDA/Interest)', () => sweep('income.interestExpense', geometricLadder(0.01 * B, 20 * B).reverse()));
test('D&A up (the three EBITDA ratios; EBITDA = operating income + D&A)', () => sweep('cashFlow.depreciationAndAmortization', geometricLadder(0.05 * B, 50 * B)));

out('\nundrawn committed credit lines (P7): an evidenced fill-in, coverage only\n');
const U = 'balance.undrawnCommittedFacilities';
const undrawn = (value, extra = {}) => ({ field: U, value, ...EVIDENCE, ...extra });
const IND_OF = (d) => detectIndustry(d.profile.sector, d.profile.industry);
test('filling it in never lowers the total and raises the coverage when uses > 0 (every fixture, 0 .. 2x assets)', () => {
    for (const [t, d] of Object.entries(BATCH_FIXTURES)) {
        const ind = IND_OF(d), assets = d.balance.totalAssets;
        const before = calculateFullScore(structuredClone(d), ind);
        assertNonDecreasing(geometricLadder(assets * 1e-4, assets * 2), (v) => scoreWithCorrections(d, [undrawn(v)], ind).after, `${t} undrawn `);
        const r = scoreWithCorrections(d, [undrawn(assets * 0.1)], ind);
        assert.ok(r.after.total >= before.total, t);
        if (Number.isFinite(before.scores.liquidityCoverage.value)) {
            assert.ok(r.after.scores.liquidityCoverage.value > before.scores.liquidityCoverage.value, `${t}: coverage rises`);
        }
    }
});
test('it reaches no ratio but the coverage, writes no total and offsets nothing to equity', () => {
    const r = correct(richCompany(), [undrawn(3.6 * B)]);
    assert.deepEqual(moved(r), ['liquidityCoverage']);
    assert.deepEqual(RATIOS_REACHED[U], ['liquidityCoverage']);
    assert.deepEqual(r.trace.map((x) => x.field), [U], 'only the line itself is written');
    for (const k of Object.keys(r.before.scores)) if (k !== 'liquidityCoverage') assert.deepEqual(r.after.scores[k], r.before.scores[k], k);
    const src = r.after.scores.liquidityCoverage.inputs.find((x) => x.field === U).source;
    assert.equal(src, 'filled in');
    assert.equal(r.before.scores.liquidityCoverage.inputs.find((x) => x.field === U).source, 'not in the statements (counted as 0)');
    const f = richCompany(), { balance: b, cashFlow: c } = f;
    const uses = b.shortTermDebt + Math.abs(c.capitalExpenditure) + COVERAGE_RULES.dividendShare * Math.abs(c.netDividendsPaid);   // revision 117: dividends at their share
    close(r.after.scores.liquidityCoverage.value, (b.cashAndCashEquivalents + b.shortTermInvestments + COVERAGE_RULES.operatingCashFlowShare * c.operatingCashFlow + 3.6 * B) / uses, 'coverage with the line');   // revision 42: operating cash flow at its share
});
test('category maxes unchanged by it, total 100 (every fixture; revision 99: each category its ratios\' points, 37.92 / 33.06 for the default points; 37.92 / 35.81 in revisions 36-98)', () => {
    for (const [t, d] of Object.entries(BATCH_FIXTURES)) {
        const r = scoreWithCorrections(d, [undrawn(d.balance.totalAssets * 0.5)], IND_OF(d)).after;
        assert.equal(r.maxTotal, 100, t);
        const plain = calculateFullScore(structuredClone(d), IND_OF(d));
        // revision 113: Liquidity and Financial strength are the file's own (cash covering debt moves its points between them)
        const ccd = r.ruleEffects?.cashCoversDebt?.maxPoints ?? 0, ccd0 = plain.ruleEffects?.cashCoversDebt?.maxPoints ?? 0;
        assert.ok(Math.abs(r.categories.liquidity.maxPoints - (37.92 + ccd)) < 1e-9, t);
        assert.ok(Math.abs(r.categories.financialStrength.maxPoints - (plain.categories.financialStrength.maxPoints + ccd0 - ccd)) < 1e-9, t);
        assert.ok(Math.abs(Object.values(r.scores).filter((x) => !x.movedTo).reduce((a, x) => a + x.maxPoints, 0) + r.scale.maxPoints - 100) < 1e-9, t);
    }
});
test('the correction record keeps the evidence and the confirmation', () => {
    const r = correct(richCompany(), [undrawn(3.6 * B)]);
    assert.deepEqual(r.corrections, [{ field: U, label: 'Undrawn committed credit lines', filing: null, corrected: 3.6 * B, delta: null, filledIn: true,
        evidence: EVIDENCE.evidence, committedBeyond12Months: true }]);
});
test('evidence and the 12-month confirmation are optional (V1, 2026-10-15); refused: negative, unit mix-up, above 2x assets, a filing value', () => {
    const no = (corr, re) => assert.throws(() => correct(richCompany(), [corr]), re);
    const plain = correct(richCompany(), [{ field: U, value: 3.6 * B }]);
    assert.deepEqual(plain.corrections.map((c) => [c.field, c.corrected, 'evidence' in c, 'committedBeyond12Months' in c]), [[U, 3.6 * B, false, false]], 'no evidence needed; none recorded');
    no(undrawn(-1 * B), /negative/);
    no(undrawn(3600), /millions \/ dollars/);   // $3,600 typed for $3.6B: about 10^-7 of assets
    no(undrawn(2.01 * 51 * B), /more than 2x total assets/);
    const f = richCompany(); f.balance.undrawnCommittedFacilities = 1 * B;
    assert.throws(() => correct(f, [undrawn(2 * B)]), /can only be filled in/);
    const g = richCompany(); delete g.balance.totalAssets;
    assert.throws(() => correct(g, [undrawn(2 * B)]), /total assets are needed/);
    assert.doesNotThrow(() => correct(richCompany(), [undrawn(0)]), 'zero is allowed (no facility)');
});

out(`\n${passed} passed, ${failed} failed\n`);
if (failed) process.exit(1);
