// Tests for inputStates.js and the category reweighting. Run: node scoring-engine/inputStates.test.js  (npm run test:states)
import assert from 'node:assert/strict';
import { calculateFullScore, detectIndustry, resolveInputs, STATES, STATEMENT_RATIO_KEYS, CATEGORY_MAX, CATEGORY_RATIOS, RATIO_MAX_POINTS, scoreWithCorrections, scoreWithEbitdaOverride } from './index.js';
import { normalizeFmpData } from '../fmp-adapter.js';
import { STATEMENT_RATIOS, COVERAGE_RULES } from './statementRatios.js';
import { richCompany } from './fixtures/rich-company.js';
import { BATCH_FIXTURES } from './fixtures/batch-fixtures.js';

console.log = console.warn = () => {}; // engine emits verbose debug logging
const out = process.stdout.write.bind(process.stdout);
let passed = 0, failed = 0;
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-9, `${msg}: ${a} vs ${b}`);   // one-decimal points (revision 18)
function test(name, fn) {
    try { fn(); passed++; out(`  ✓ ${name}\n`); }
    catch (e) { failed++; out(`  ✗ ${name}\n      ${String(e.message).split('\n').slice(0, 4).join('\n      ')}\n`); }
}
const B = 1e9;
const score = (f) => calculateFullScore(f, detectIndustry(f.profile.sector, f.profile.industry));
const state = (f, k) => resolveInputs(f)[k].state;

out('\nstates\n');
test('ok: a complete filing computes every ratio from its statements', () => {
    const s = score(richCompany());
    for (const [k, x] of Object.entries(s.scores)) assert.equal(x.state, STATES.OK, k);
    for (const k of STATEMENT_RATIO_KEYS) assert.equal(resolveInputs(richCompany())[k].value, STATEMENT_RATIOS[k](richCompany()), k);
});
test('FMP\'s TTM ratio fields are never read (revision 14): absurd, zero or absent TTM values change nothing', () => {
    const plain = score(richCompany());
    for (const ratios of [{}, Object.fromEntries(Object.keys(richCompany().ratios).map((k) => [k, 0])), Object.fromEntries(Object.keys(richCompany().ratios).map((k) => [k, 1e9]))]) {
        const f = richCompany(); f.ratios = ratios;
        const s = score(f);
        assert.equal(s.total, plain.total);
        for (const k of Object.keys(s.scores)) assert.deepEqual(s.scores[k], plain.scores[k], k);
    }
});
test('a blank statement line makes its ratios missing, and the note names it', () => {
    const f = richCompany(); delete f.balance.netReceivables;
    const x = resolveInputs(f);
    for (const k of ['quickRatio', 'receivablesTurnover', 'dso', 'cashConversionCycle']) assert.equal(x[k].state, STATES.MISSING, k);
    assert.match(x.receivablesTurnover.note, /balance.netReceivables blank/);
});
test('blank capex: D&A as maintenance capex, approximate (revision 34); with D&A blank too, missing (B3 iv)', () => {
    const f = richCompany(); delete f.cashFlow.capitalExpenditure; delete f.cashFlow.freeCashFlow;
    const s = score(f);
    assert.equal(s.scores.liquidityCoverage.state, STATES.DERIVABLE_APPROX);
    assert.match(s.scores.liquidityCoverage.note, /D&A used as maintenance capex/);
    const g = richCompany(); delete g.cashFlow.capitalExpenditure; delete g.cashFlow.freeCashFlow; delete g.cashFlow.depreciationAndAmortization; delete g.income.depreciationAndAmortization;
    const t = score(g);
    assert.equal(t.scores.liquidityCoverage.state, STATES.MISSING);
    assert.match(t.scores.liquidityCoverage.note, /capital expenditure and D&A blank/);
    assert.equal(t.scores.liquidityCoverage.score, 0);
    assert.equal(t.scores.liquidityCoverage.inputs.find((x) => x.field === 'cashFlow.capitalExpenditure').source, 'blank');
    const zero = richCompany({ cashFlow: { capitalExpenditure: 0 } });
    assert.equal(score(zero).scores.liquidityCoverage.state, STATES.OK, 'a reported 0 capex is a value');
});
test('no inventory line: none (DIO, inventory turnover not applicable; CCC = DSO - DPO) unless stamped missing (B3 iii)', () => {
    const f = richCompany(); delete f.balance.inventory;
    const s = score(f);
    assert.equal(s.information.inventoryTurnover.state, STATES.NA);
    assert.equal(s.information.inventoryTurnover.note, 'no inventory line in the filing');
    assert.equal(s.information.cashConversionCycle.components.dio.state, STATES.NA);
    assert.equal(s.information.cashConversionCycle.state, STATES.OK);
    assert.ok(Math.abs(s.information.cashConversionCycle.value - (6.4 / 40 * 365 - 3.3 / 27.6 * 365)) < 1e-9, 'CCC = DSO - DPO');
    for (const stamp of ['missing: inventory tagged in FY2024 (2024-12-31, InventoryNet), absent in FY2025 (2025-12-31)', 'exception: inventory under a company-specific tag, missing (x)']) {
        const g = richCompany(); delete g.balance.inventory; g.sources = { fields: { 'balance.inventory': stamp } };
        const t = score(g);
        assert.equal(t.information.inventoryTurnover.state, STATES.MISSING, stamp);
        assert.equal(t.information.cashConversionCycle.state, STATES.MISSING, stamp);
    }
});
test('no cost of revenue: gross margin, inventory turnover, DIO, DPO and the CCC are not applicable, reweighted (B3 ii)', () => {
    const f = richCompany(); delete f.income.costOfRevenue;
    const s = score(f);
    for (const r of [s.scores.grossMargin, s.information.inventoryTurnover]) {   // inventory turnover: information since revision 21
        assert.equal(r.state, STATES.NA);
        assert.equal(r.note, 'no standard cost-of-revenue tag');
    }
    assert.equal(s.information.cashConversionCycle.state, STATES.NA, 'CCC (information since revision 20)');
    assert.equal(s.information.cashConversionCycle.note, 'no standard cost-of-revenue tag');
    for (const k of ['dio', 'dpo']) assert.equal(s.information.cashConversionCycle.components[k].state, STATES.NA, k);
    assert.equal(s.information.cashConversionCycle.components.dso.state, STATES.OK, 'DSO still shown');
    near(s.categories.liquidity.reweight, 1, 'liquidity: nothing to reweight (the CCC is information since revision 20)');
    near(s.categories.profitability.reweight, CATEGORY_MAX.profitability / (CATEGORY_MAX.profitability - RATIO_MAX_POINTS.grossMargin), 'profitability reweight (gross margin not applicable; revision 99: Profitability holds ROE and the operating margin)');
    assert.equal(s.maxTotal, 100);
    assert.equal(s.coverage.pointsWithInput, 100, 'not applicable counts as covered');
    const ex = richCompany(); delete ex.income.costOfRevenue; ex.sources = { fields: { 'income.costOfRevenue': 'exception: cost line not comparable (x)' } };
    assert.match(score(ex).scores.grossMargin.note, /read as absent \(exception: cost line not comparable/);
});
test('derivable: a line the source stamped "derived: ..." makes the ratios reading it derivable, same points', () => {
    const plain = score(richCompany());
    const f = richCompany(); f.sources = { fields: { 'income.operatingIncome': 'derived: revenue - total costs and expenses' } };
    const s = score(f);
    for (const k of ['debtToEBITDA', 'ebitdaToInterest']) {   // net debt / EBITDA: information since revision 21; the operating margin since revision 115
        assert.equal(s.scores[k].state, STATES.DERIVABLE, k);
        assert.equal(s.scores[k].score, plain.scores[k].score, `${k} points unchanged`);
    }
    assert.equal(s.information.operatingMargin.state, STATES.DERIVABLE);
    assert.equal(s.scores.currentRatio.state, STATES.OK);
    assert.equal(s.total, plain.total);
    assert.equal(s.coverage.derived, 2);
});
test('derivable (approximate): a line stamped "approximate: ..." scores like derivable, labelled approximate; a correction overrides it', () => {
    const plain = score(richCompany());
    const f = richCompany(); f.sources = { fields: { 'income.operatingIncome': 'approximate: pre-tax income + interest expense (includes non-operating items)' } };
    const s = score(f);
    for (const k of ['debtToEBITDA', 'ebitdaToInterest']) {
        assert.equal(s.scores[k].state, STATES.DERIVABLE_APPROX, k);
        assert.equal(s.scores[k].score, plain.scores[k].score, `${k} points unchanged`);
        assert.match(s.scores[k].note, /approximate: pre-tax income \+ interest expense/);
    }
    assert.equal(s.coverage.approximate, 2); assert.equal(s.coverage.derived, 2);   // revision 115: the operating margin is information
    const c = scoreWithCorrections(f, [{ field: 'income.operatingIncome', value: 5.5 * B }]).after;
    assert.equal(c.scores.debtToEBITDA.state, STATES.OK, 'a corrected operating income is no longer approximate');
});
test('net debt / EBITDA nets cash + short-term investments, the one cash figure every ratio uses (owner, 2026-10-23); a blank STI line counts as 0; information only', () => {
    const f = richCompany({ balance: { shortTermInvestments: 0.7 * B } }), x = resolveInputs(f).netDebtToEBITDA;
    const b = f.balance, debt = resolveInputs(f).debtToEBITDA.value * (f.income.operatingIncome + f.cashFlow.depreciationAndAmortization);
    near(x.value, (debt - b.cashAndCashEquivalents - 0.7 * B) / (f.income.operatingIncome + f.cashFlow.depreciationAndAmortization), 'net of cash + STI');
    const g = richCompany(); delete g.balance.shortTermInvestments;
    near(resolveInputs(g).netDebtToEBITDA.value, (debt - g.balance.cashAndCashEquivalents) / (g.income.operatingIncome + g.cashFlow.depreciationAndAmortization), 'blank STI as 0');
    const a = score(f);
    assert.ok(!('netDebtToEBITDA' in a.scores) && 'netDebtToEBITDA' in a.information, 'information, no points');
});
test('defined zero: no debt, tiny receivables, no interest without long-term borrowings', () => {
    const noDebt = richCompany({ income: { interestExpense: 0 }, balance: { totalDebt: 0, shortTermDebt: 0, longTermDebt: 0, netDebt: -4 * B } });
    for (const k of ['debtToEBITDA', 'netDebtToEBITDA', 'fcfToDebt']) assert.equal(state(noDebt, k), STATES.DEFINED_ZERO, k);
    assert.equal(state(noDebt, 'debtToEquity'), STATES.OK, 'D/E computes as 0 from the statements (precedence), also top band');
    const s = score(noDebt);
    for (const k of ['debtToEBITDA', 'fcfToDebt']) assert.ok(Math.abs(s.scores[k].score - s.scores[k].maxPoints) < 0.005, `${k} top band (points shown to two decimals)`);   // D/E unscored since revision 11
    // revision 45 (brief 2.12): debt read as 0 with interest above 0.5% of revenue keeps 60% until no borrowings are confirmed
    const withInterest = (interestExpense, confirmations) => score({ ...richCompany({ income: { interestExpense }, balance: { totalDebt: 0, shortTermDebt: 0, longTermDebt: 0, netDebt: -4 * B } }), ...(confirmations ? { confirmations } : {}) });
    const rev = richCompany().income.revenue;
    const lim = withInterest(0.006 * rev), at = withInterest(0.005 * rev), ok = withInterest(0.006 * rev, { noBorrowings: { by: 'Pat', date: '2026-10-22' } });
    for (const k of ['debtToEBITDA', 'fcfToDebt']) {
        assert.equal(lim.scores[k].score, Math.round(0.6 * lim.scores[k].maxPoints * 100) / 100, `${k}: 60% with interest above 0.5% of revenue`);
        assert.ok(Math.abs(at.scores[k].score - at.scores[k].maxPoints) < 0.005, `${k}: interest at 0.5% exactly: top band`);
        assert.ok(Math.abs(ok.scores[k].score - ok.scores[k].maxPoints) < 0.005, `${k}: confirmed: top band`);
    }
    assert.equal(lim.ruleEffects.definedZeroDebt.limited, true);
    assert.equal(ok.ruleEffects.definedZeroDebt.limited, false);
    assert.deepEqual(ok.ruleEffects.definedZeroDebt.confirmed, { by: 'Pat', date: '2026-10-22' });
    assert.ok(lim.total <= ok.total, 'confirming never lowers the score');
    const tiny = richCompany({ balance: { netReceivables: 0.1 * B } });   // 0.25% of revenue
    assert.equal(state(tiny, 'dso'), STATES.OK, 'still computable from the statements (precedence)');
    const noRec = richCompany({ balance: { netReceivables: 0 } });
    assert.equal(state(noRec, 'dso'), STATES.DEFINED_ZERO);
    assert.equal(score(noRec).information.receivableDays.state, STATES.DEFINED_ZERO, 'receivable days: information, no points (revision 18)');
    // revision 41 (external review round 2): total debt, short-term included, at most 1% of revenue
    const noInt = richCompany({ income: { interestExpense: 0 }, balance: { longTermDebt: 0.2 * B, shortTermDebt: 0, totalDebt: 0.2 * B } });   // 0.5% of revenue
    assert.equal(state(noInt, 'ebitdaToInterest'), STATES.DEFINED_ZERO);
    assert.ok(Math.abs(score(noInt).scores.ebitdaToInterest.score - score(noInt).scores.ebitdaToInterest.maxPoints) < 0.005);
});
test('revision 113 (at a loss, cash covers debt; revision 38\'s share): at EBITDA <= 0, debt / EBITDA is not meaningful (0, its points moved to Liquidity), where cash covering debt earns 60% x (1 - debt / cash); no debt 60%, debt at cash 0; no step at the first dollar', () => {
    const loss = { income: { operatingIncome: -2 * B }, cashFlow: { depreciationAndAmortization: 0.5 * B } };   // EBITDA -1.5B
    const noDebt = richCompany({ ...loss, balance: { totalDebt: 0, shortTermDebt: 0, longTermDebt: 0, netDebt: -4 * B } });
    const s0 = score(noDebt);
    const max = s0.scores.debtToEBITDA.maxPoints;
    const cashPts = (r) => r.ruleEffects.cashCoversDebt?.ratios?.debtToEBITDA?.cash ?? 0;
    assert.equal(s0.scores.debtToEBITDA.state, STATES.DEFINED_ZERO);
    assert.equal(s0.scores.debtToEBITDA.movedTo, 'liquidity'); assert.equal(s0.scores.debtToEBITDA.score, 0);
    assert.ok(Math.abs(cashPts(s0) - Math.round(0.6 * max * 100) / 100) < 1e-9, 'no debt at a loss: 60% of the points, in Liquidity');
    const cash = s0.ruleEffects.cashCoversDebt.cash;
    assert.ok(cash > 0);
    const withDebt = (d) => score(richCompany({ ...loss, balance: { totalDebt: d, shortTermDebt: 0, longTermDebt: d } }));
    const one = withDebt(1);
    assert.ok(Math.abs(cashPts(one) - cashPts(s0)) < 0.01, 'the first dollar of debt moves nothing');
    const half = withDebt(cash / 2);
    assert.ok(Math.abs(cashPts(half) - Math.round(0.3 * max * 100) / 100) < 1e-9, 'debt half of cash: 30%');
    for (const d of [cash, 2 * cash]) { const r = withDebt(d); assert.equal(r.scores.debtToEBITDA.score, 0, 'not meaningful at a loss'); assert.equal(cashPts(r), 0, 'debt at or above cash: 0'); assert.match(r.scores.debtToEBITDA.note, /^not meaningful at a loss/); }
    assert.equal(half.ruleEffects?.leverageTail?.ratios?.debtToEBITDA, undefined, 'no leverage tail at EBITDA <= 0');
    assert.ok(s0.total >= one.total && one.total >= half.total, 'more debt never raises the score');
});
test('not applicable: no inventory, no payables, a bank with no current assets', () => {
    const f = richCompany({ balance: { inventory: 0, accountPayables: 0 } });
    for (const k of ['dio', 'inventoryTurnover', 'dpo']) assert.equal(state(f, k), STATES.NA, k);
    const bank = richCompany();
    delete bank.balance.totalCurrentAssets; delete bank.balance.totalCurrentLiabilities;
    for (const k of ['currentRatio', 'quickRatio', 'cashRatio']) assert.equal(state(bank, k), STATES.NA, k);
    assert.equal(state(bank, 'operatingCFRatio'), STATES.NA);
    assert.equal(state(bank, 'workingCapitalToAssets'), STATES.NA);
});
test('missing: interest 0 or blank WITH long-term borrowings (the AAPL / COMM case), and inputs simply absent', () => {
    assert.equal(state(richCompany({ income: { interestExpense: 0 } }), 'ebitdaToInterest'), STATES.MISSING);
    const blank = richCompany(); delete blank.income.interestExpense;
    assert.equal(state(blank, 'ebitdaToInterest'), STATES.MISSING);
    const s = score(blank);
    assert.equal(s.scores.ebitdaToInterest.score, 0);
    assert.equal(s.scores.ebitdaToInterest.missing, true);
    assert.match(s.dataQualityWarning, /ebitdaToInterest/);
    const noDE = richCompany(); delete noDE.balance.totalStockholdersEquity; delete noDE.balance.totalEquity;
    assert.equal(state(noDE, 'debtToEquity'), STATES.MISSING, 'no D/E and no equity to derive it');
});

out('\nreweighting not-applicable points within the category\n');
test('a not-applicable ratio\'s points go to the rest of its category pro rata; maxes and total stay 100', () => {
    const f = richCompany({ balance: { inventory: 0 } });
    const s = score(f);
    near(s.categories.profitability.reweight, 1, 'profitability: nothing to reweight (inventory turnover is information since revision 21)');
    assert.equal(s.information.inventoryTurnover.state, STATES.NA);
    near(s.categories.liquidity.reweight, 1, 'DIO is the CCC\'s component, not a scored row (revision 11)');
    assert.equal(s.information.cashConversionCycle.components.dio.state, STATES.NA);
    assert.equal(s.maxTotal, 100);
    assert.deepEqual(Object.fromEntries(Object.entries(s.categories).map(([k, c]) => [k, c.maxPoints])), { ...CATEGORY_MAX });
    // A bank (no current assets or liabilities): current, quick and OCF ratio not applicable (21.0375 x 37.92 / 39.6 of
    // Liquidity's 37.92 since revision 36; 21.0375 of 39.6 in revisions 29-35; 23.375 of 44 in revisions 20-28).
    const bank = richCompany(); delete bank.balance.totalCurrentAssets; delete bank.balance.totalCurrentLiabilities;
    const b = score(bank), liq = b.categories.liquidity;
    // revision 114: where payable days are scored, the current and quick ratios fund them, so the not-applicable points are
    // those ratios' points on this file (21.0375 x 37.92 / 39.6 without payable days)
    const pd = ['dpoChange', 'dpoLevel'].filter((k) => b.scores[k]), keys = [...CATEGORY_RATIOS.liquidity, ...pd];
    const naMax = keys.filter((k) => b.scores[k].state === STATES.NA).reduce((a, k) => a + b.scores[k].maxPoints, 0);
    if (!pd.length) near(naMax, 21.0375 * 37.92 / 39.6, 'not applicable max (no payable days)');
    near(liq.notApplicableMax, naMax, 'not applicable max');
    near(liq.reweight, liq.maxPoints / (liq.maxPoints - naMax), 'reweight');
    const pts = keys.filter((k) => b.scores[k].state !== STATES.NA).reduce((a, k) => a + b.scores[k].score, 0);
    assert.ok(Math.abs(liq.rawSum - pts * liq.reweight) < 1e-9);
});
test('the old industry zero overrides are gone: managed care with no inventory is not applicable, not full marks', () => {
    const s = score(structuredClone(BATCH_FIXTURES.UNH));   // inventory 0, DIO / DPO / inventory turnover 0
    assert.equal(s.information.inventoryTurnover.state, STATES.NA);
    for (const k of ['dio', 'dpo']) assert.equal(s.information.cashConversionCycle.components[k].state, STATES.NA, k);
});

out('\ncommit-1 fixes stay fixed\n');
test('categories are summed after every override: each category equals its ratios (WC blackout fixture)', () => {
    const s = score(structuredClone(BATCH_FIXTURES.STRESS_WC_BLACKOUT));
    for (const [cat, keys] of Object.entries(CATEGORY_RATIOS)) {
        const c = s.categories[cat];
        const all = [...keys, ...(cat === 'liquidity' ? ['dpoChange', 'dpoLevel'].filter((k) => s.scores[k]) : [])];   // revision 114: payable days
        const pts = all.filter((k) => s.scores[k].state !== STATES.NA && !s.scores[k].movedTo).reduce((a, k) => a + s.scores[k].score, 0);
        assert.ok(Math.abs(c.rawSum - (c.cashCoversDebt ?? 0) - pts * c.reweight) < 1e-9, cat);   // revision 113: the rule on top of Liquidity
    }
});
test('missing liabilities, receivables or current liabilities no longer earn full marks', () => {
    const f = richCompany(); delete f.balance.totalLiabilities; delete f.balance.totalStockholdersEquity; delete f.balance.totalEquity;
    assert.equal(score(f).scores.liabilitiesToAssets.state, STATES.MISSING);   // Debt/Equity's successor (revision 11)
    assert.equal(score(f).scores.liabilitiesToAssets.score, 0);
    const g = richCompany(); delete g.balance.netReceivables;
    assert.equal(score(g).scores.quickRatio.state, STATES.MISSING);
    assert.equal(score(g).scores.quickRatio.score, 0);
    const h = richCompany(); delete h.balance.totalCurrentLiabilities;
    const sh = score(h);
    assert.equal(sh.scores.operatingCFRatio.state, STATES.MISSING);
    assert.equal(sh.scores.operatingCFRatio.score, 0);
});
test('every fixture: every ratio carries a state, and total max is 100', () => {
    for (const [t, d] of Object.entries(BATCH_FIXTURES)) {
        const s = score(structuredClone(d));
        for (const [k, x] of Object.entries(s.scores)) assert.ok(Object.values(STATES).includes(x.state), `${t}.${k}`);
        assert.equal(s.maxTotal, 100, t);
    }
});

out('\nsource stamps\n');
const src = (r, k, field) => r.scores[k].inputs.find((x) => x.field === field)?.source;
test('the adapter records the statement period, date and fetch time', () => {
    const n = normalizeFmpData({ profile: {}, ratios: {}, keyMetrics: {}, income: { period: 'FY', date: '2025-12-31', fiscalYear: '2025' }, balance: {}, cashFlow: {} },
        { fetchedAt: '2026-10-10T02:03:28Z' });
    assert.deepEqual(n.sources, { statements: { period: 'FY', date: '2025-12-31', fiscalYear: '2025' }, fetchedAt: '2026-10-10T02:03:28Z', fields: {} });
});
test('filing (annual) for every statement input, blank for an absent one', () => {
    const f = richCompany(); delete f.income.interestExpense;
    const r = score(f);
    assert.equal(src(r, 'currentRatio', 'balance.totalCurrentAssets'), 'filing (annual)');
    assert.equal(src(r, 'debtToEBITDA', 'income.operatingIncome'), 'filing (annual)');
    const dso = (field) => r.information.cashConversionCycle.components.dso.inputs.find((x) => x.field === field)?.source;   // CCC component
    assert.equal(dso('balance.netReceivables'), 'filing (annual)');
    assert.ok(!Object.values(r.scores).some((x) => x.inputs.some((i) => i.field.startsWith('ratios.'))), 'no ratio lists an FMP TTM field');
    assert.equal(src(r, 'ebitdaToInterest', 'income.interestExpense'), 'blank');
});
test('corrected, filled in and restated', () => {
    const f = richCompany(); delete f.income.interestExpense;
    const c = scoreWithCorrections(f, [{ field: 'balance.longTermDebt', value: 14 * B }, { field: 'income.interestExpense', value: 0.6 * B },
        { field: 'balance.cashAndCashEquivalents', value: 5 * B }]).after;
    assert.equal(src(c, 'debtToEBITDA', 'balance.totalDebt'), 'corrected', 'a total moved by a corrected part');
    assert.equal(src(c, 'ebitdaToInterest', 'income.interestExpense'), 'filled in');
    assert.equal(src(c, 'quickRatio', 'balance.cashAndCashEquivalents'), 'corrected', 'a corrected statement line');
    const rs = scoreWithEbitdaOverride(richCompany(), 9 * B, undefined, { cash: false }).after;
    assert.equal(src(rs, 'debtToEBITDA', 'income.operatingIncome'), 'restated', 'EBITDA = operating income + D&A');
});
test('sources never change a score', () => {
    for (const [t, d] of Object.entries(BATCH_FIXTURES)) {
        const plain = structuredClone(d); delete plain.sources;
        const stamped = structuredClone(d); stamped.sources = { fields: { 'income.revenue': 'corrected' } };
        assert.equal(score(stamped).total, score(plain).total, t);
    }
});

out('\nliquidity ratios (revision 11): states and stamps\n');
const lsrc = (r, k, field) => r.scores[k].inputs.find((x) => x.field === field)?.source;
test('ok: coverage, cash/assets and liabilities/assets match the step-0 formulas (revision 42: operating cash flow counted at its share)', () => {
    const f = richCompany(), r = score(f), { balance: b, cashFlow: c } = f;
    const uses = b.shortTermDebt + Math.abs(c.capitalExpenditure) + COVERAGE_RULES.dividendShare * Math.abs(c.netDividendsPaid);
    assert.equal(r.scores.liquidityCoverage.state, STATES.OK);
    assert.ok(Math.abs(r.scores.liquidityCoverage.value - (b.cashAndCashEquivalents + b.shortTermInvestments + COVERAGE_RULES.operatingCashFlowShare * c.operatingCashFlow) / uses) < 1e-12);
    assert.ok(Math.abs(r.scores.cashToAssets.value - (b.cashAndCashEquivalents + b.shortTermInvestments) / b.totalAssets) < 1e-12);
    assert.ok(Math.abs(r.scores.liabilitiesToAssets.value - b.totalLiabilities / b.totalAssets) < 1e-12);
});
test('negative OCF is a use, not a source', () => {
    const f = richCompany({ cashFlow: { operatingCashFlow: -2 * B, freeCashFlow: -3.6 * B } }), { balance: b, cashFlow: c } = f;
    const uses = b.shortTermDebt + 2 * B + Math.abs(c.capitalExpenditure) + COVERAGE_RULES.dividendShare * Math.abs(c.netDividendsPaid);
    assert.ok(Math.abs(resolveInputs(f).liquidityCoverage.value - (b.cashAndCashEquivalents + b.shortTermInvestments) / uses) < 1e-12);
});
test('defined zero: no 12-month uses (no short-term debt, capex term or dividends, OCF >= 0)', () => {
    const f = richCompany({ balance: { shortTermDebt: 0 }, cashFlow: { capitalExpenditure: 0, netDividendsPaid: 0 } });
    const x = resolveInputs(f).liquidityCoverage;
    assert.equal(x.state, STATES.DEFINED_ZERO);
    assert.equal(x.value, Infinity);
    assert.ok(Math.abs(score(f).scores.liquidityCoverage.score - RATIO_MAX_POINTS.liquidityCoverage) <= 0.0051, 'top band (points shown to two decimals)');
});
test('missing: cash, OCF or total assets blank; short-term debt blank and not derivable', () => {
    const noCash = richCompany(); delete noCash.balance.cashAndCashEquivalents;
    assert.equal(state(noCash, 'liquidityCoverage'), STATES.MISSING);
    assert.equal(state(noCash, 'cashToAssets'), STATES.MISSING);
    const noOcf = richCompany(); delete noOcf.cashFlow.operatingCashFlow;
    assert.equal(state(noOcf, 'liquidityCoverage'), STATES.MISSING);
    const noAssets = richCompany(); delete noAssets.balance.totalAssets;
    assert.equal(state(noAssets, 'cashToAssets'), STATES.MISSING);
    assert.equal(state(noAssets, 'liabilitiesToAssets'), STATES.MISSING);
    const noStd = richCompany(); delete noStd.balance.shortTermDebt; delete noStd.balance.longTermDebt;
    assert.equal(state(noStd, 'liquidityCoverage'), STATES.MISSING);
    assert.equal(score(noStd).scores.liquidityCoverage.score, 0);
});
test('QA Q17 (revision 28 wording): short-term debt blank with the debt total equal to long-term debt reads "no short-term borrowings read (0)", state ok, same value', () => {
    const f = richCompany(); delete f.balance.shortTermDebt; f.balance.totalDebt = f.balance.longTermDebt;
    const x = resolveInputs(f);
    assert.equal(x.liquidityCoverage.state, STATES.OK);
    assert.equal(x.liquidityCoverage.note, 'no short-term borrowings read (0)');
    const g = richCompany(); g.balance.shortTermDebt = 0; g.balance.totalDebt = g.balance.longTermDebt;
    assert.equal(x.liquidityCoverage.value, resolveInputs(g).liquidityCoverage.value, 'the same coverage as a filed zero');
});
test('derived: short-term debt = totalDebt - longTermDebt; total liabilities = totalAssets - equity', () => {
    const f = richCompany(); delete f.balance.shortTermDebt; delete f.balance.totalLiabilities;
    const x = resolveInputs(f), r = score(f);
    assert.equal(x.liquidityCoverage.state, STATES.DERIVABLE);
    assert.equal(x.liabilitiesToAssets.state, STATES.DERIVABLE);
    assert.ok(Math.abs(x.liabilitiesToAssets.value - (51 - 16.2) / 51) < 1e-12);
    assert.equal(lsrc(r, 'liquidityCoverage', 'balance.totalDebt'), 'derived from statements');
    assert.equal(lsrc(r, 'liquidityCoverage', 'balance.longTermDebt'), 'derived from statements');
    assert.equal(lsrc(r, 'liabilitiesToAssets', 'balance.totalStockholdersEquity'), 'derived from statements');
    const g = richCompany(); delete g.balance.shortTermDebt;
    const withStd = resolveInputs(richCompany()).liquidityCoverage.value;
    assert.ok(Math.abs(resolveInputs(g).liquidityCoverage.value - withStd) > 0, 'derived 2.8B (14.8 - 12) instead of filed 1.5B');
});
test('STI or dividends blank count as 0, stamped "not reported"; the state stays ok', () => {
    const f = richCompany(); delete f.balance.shortTermInvestments; delete f.cashFlow.netDividendsPaid;
    const r = score(f);
    assert.equal(r.scores.liquidityCoverage.state, STATES.OK);
    assert.equal(r.scores.cashToAssets.state, STATES.OK);
    assert.equal(lsrc(r, 'liquidityCoverage', 'balance.shortTermInvestments'), 'not reported (counted as 0)');
    assert.equal(lsrc(r, 'liquidityCoverage', 'cashFlow.netDividendsPaid'), 'not reported (counted as 0)');
    assert.equal(lsrc(r, 'cashToAssets', 'balance.shortTermInvestments'), 'not reported (counted as 0)');
    assert.ok(Math.abs(r.scores.cashToAssets.value - 4 / 51) < 1e-12);
});
test('estimate stamps: OCF "last fiscal year as estimate"; actual capex (revision 43), D&A "maintenance capex estimate" only in its place; a correction keeps its stamp', () => {
    const r = score(richCompany());
    assert.equal(lsrc(r, 'liquidityCoverage', 'cashFlow.operatingCashFlow'), 'last fiscal year as estimate');
    assert.equal(lsrc(r, 'liquidityCoverage', 'cashFlow.capitalExpenditure'), 'filing (annual)');
    assert.equal(lsrc(r, 'liquidityCoverage', 'cashFlow.depreciationAndAmortization'), undefined, 'D&A does not enter the coverage when capex is filed');
    const nc = richCompany(); delete nc.cashFlow.capitalExpenditure;
    assert.equal(lsrc(score(nc), 'liquidityCoverage', 'cashFlow.depreciationAndAmortization'), 'maintenance capex estimate');
    assert.equal(lsrc(r, 'operatingCFRatio', 'cashFlow.operatingCashFlow'), 'filing (annual)', 'only the coverage carries the estimate stamp');
    const c = scoreWithCorrections(richCompany(), [{ field: 'cashFlow.operatingCashFlow', value: 6 * B }]).after;
    assert.equal(lsrc(c, 'liquidityCoverage', 'cashFlow.operatingCashFlow'), 'corrected; last fiscal year as estimate');
});
test('ROE at equity <= 0: not applicable as an input (P3); revision 115: ROE is information, no points', () => {
    const f = richCompany({ balance: { totalStockholdersEquity: -2 * B, totalEquity: -2 * B } });
    assert.equal(resolveInputs(f).roe.state, STATES.NA, 'the input is not applicable');
    const r = score(f);
    assert.equal(r.scores.roe, undefined); assert.equal(r.information.roe.state, STATES.NA);
    near(r.categories.profitability.reweight, 1, 'no reweighting');
    assert.equal(r.maxTotal, 100);
});
test('fill-in: blank short-term investments and dividends can be filled in by a correction', () => {
    const f = richCompany(); delete f.balance.shortTermInvestments; delete f.cashFlow.netDividendsPaid;
    const r = scoreWithCorrections(f, [{ field: 'balance.shortTermInvestments', value: 0.5 * B }, { field: 'cashFlow.netDividendsPaid', value: -1.2 * B }]);
    assert.deepEqual(r.corrections.map((c) => [c.field, c.filing, c.filledIn]), [['balance.shortTermInvestments', null, true], ['cashFlow.netDividendsPaid', null, true]]);
    assert.equal(lsrc(r.after, 'liquidityCoverage', 'balance.shortTermInvestments'), 'filled in');
    assert.equal(lsrc(r.after, 'liquidityCoverage', 'cashFlow.netDividendsPaid'), 'filled in');
    assert.ok(Math.abs(r.after.scores.liquidityCoverage.value - score(richCompany()).scores.liquidityCoverage.value) < 1e-12, 'same as the filing that had them');
});

out('\ncoverage\n');
test('complete filing: 100 of 100 points had an input', () => {
    assert.deepEqual(score(richCompany()).coverage, { pointsWithInput: 100, outOf: 100, missing: 0, notApplicable: 0, derived: 0, approximate: 0, definedZero: 0, missingInputs: [] });
});
test('a missing ratio removes its (reweighted) points; not-applicable points stay covered', () => {
    const f = richCompany({ income: { interestExpense: 0 } });   // has borrowings -> missing (5.74 pts since revision 25, x 35.81 / 37.4 since revision 36)
    assert.equal(score(f).coverage.pointsWithInput, Math.round((100 - 5.74 * 35.81 / 37.4) * 100) / 100);
    const g = richCompany({ balance: { inventory: 0 } });
    delete g.income.netIncome;   // net margin and ROA missing (revision 115: ROE is information)
    const c = score(g).coverage, P = 10.53 / 11, F = 35.81 / 37.4, PF = (11 * P + 2.87 * F) / (11 * P);
    assert.equal(c.notApplicable, 0, 'inventory turnover is information since revision 21 (DIO a CCC component)');
    assert.ok(Math.abs(c.pointsWithInput - (100 - (4 + 4) * P * PF)) < 0.01, `${c.pointsWithInput}`);
    assert.deepEqual(c.missingInputs.sort(), ['netMargin', 'roa']);
});

out(`\n${passed} passed, ${failed} failed\n`);
if (failed) process.exit(1);
