// Tests for Scale (revenue bands), Stability (no beta), fixed category maxes and category capping.
// Run: node scoring-engine/categories.test.js  (npm run test:categories)
// Plain node:assert, same offline-fixture approach as verify.js. Exits non-zero on any failure.
import assert from 'node:assert/strict';
import { calculateFullScore, detectIndustry, scoreWithAdjustments, scoreWithEbitdaOverride } from './index.js';
import { PAYABLE_DAYS } from './payableDays.js';
import { SUBSECTORS } from './industryCodes.js';
import { CATEGORY_MAX, CATEGORY_RATIOS as ENGINE_CATEGORY_RATIOS, RATIO_MAX_POINTS, MAX_TOTAL, capCategory, scoreScale, categoryMaxesOf, totalOf } from './categories.js';
import { BATCH_FIXTURES } from './fixtures/batch-fixtures.js';
import { SUBSECTOR_POINTS, SUBSECTOR_EXTRA_RATIOS } from './industryPoints.js';

console.log = console.warn = () => {}; // engine emits verbose debug logging
const out = process.stdout.write.bind(process.stdout);

let passed = 0, failed = 0;
function test(name, fn) {
    try { fn(); passed++; out(`  ✓ ${name}\n`); }
    catch (e) { failed++; out(`  ✗ ${name}\n      ${String(e.message).split('\n').slice(0, 4).join('\n      ')}\n`); }
}
const score = (data) => calculateFullScore(data, detectIndustry(data.profile.sector, data.profile.industry));
const M = 1e6, B = 1e9;

out('\nCategory maxes\n');
// one-decimal ratio points (revision 18) add up in floating point: compare sums within 1e-9
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-9, `${msg}: ${a} vs ${b}`);
test('fixed at 37.92/33.06/13.28/10/5.74 (revision 99: ROE and the operating margin into Profitability; revision 36 37.92/35.81/10.53/10/5.74) and sum to 100', () => {
    assert.deepEqual(Object.keys(CATEGORY_MAX), ['liquidity', 'financialStrength', 'profitability', 'scale', 'stability']);
    for (const [k, v] of Object.entries({ liquidity: 37.92, financialStrength: 35.81 - (1.91 + 0.96) * 35.81 / 37.4, profitability: 10.53 + (1.91 + 0.96) * 35.81 / 37.4, scale: 10, stability: 5.74 })) near(CATEGORY_MAX[k], v, k);
    assert.equal(CATEGORY_MAX.financialStrength.toFixed(2), '33.06'); assert.equal(CATEGORY_MAX.profitability.toFixed(2), '13.28');
    near(Object.values(CATEGORY_MAX).reduce((a, b) => a + b, 0), 100, 'sum');
});

out('\nMax is always 100\n');
// Which ratios make up each category (Scale is a band, not a ratio). Every scored ratio must be in
// exactly one category, and each category's ratio maxPoints must add up to its CATEGORY_MAX:
// otherwise the cap would silently hide a ratio whose maxPoints drifted.
const CATEGORY_RATIOS = {
    liquidity: ['liquidityCoverage', 'operatingCFRatio', 'cashToAssets', 'currentRatio', 'quickRatio'],   // revision 11; the CCC left in revision 20
    financialStrength: ['debtToEBITDA', 'ebitdaToInterest', 'fcfToDebt', 'liabilitiesToAssets'],   // net debt / EBITDA left in revision 21; ROE and the operating margin in revision 99
    profitability: ['grossMargin', 'netMargin', 'roa'],   // the turnovers left in revision 21; ROE and the operating margin joined in revision 99 and left in revision 115
    stability: ['retainedEarningsToAssets']   // working capital / assets left in revision 115
};
function assertMaxIs100(r, label) {
    assert.equal(r.maxTotal, 100, `${label}: maxTotal`);
    near(Object.values(r.categories).reduce((s, c) => s + c.maxPoints, 0), 100, `${label}: sum of category maxes`);
    // revision 99: each category's max is its ratios' points (the company's sub-sector points, or the default ones)
    // revision 113 (owner, 2026-10-27): a ratio whose points moved to cash covering debt (movedTo) counts in no category, and
    // the rule counts in Liquidity, so Liquidity's maximum is its fixed one + c and Financial strength's - c, c = the rule's
    // maximum on this file (0 away from a loss)
    const ccd = r.ruleEffects?.cashCoversDebt?.maxPoints ?? 0;
    const extraOf = (k) => (['cashCoversDebt', 'dpoChange', 'dpoLevel'].includes(k) ? { category: 'liquidity' } : SUBSECTOR_EXTRA_RATIOS[r.pointsSubsector]?.[k]);   // revision 114: payable days
    for (const [cat, keys] of Object.entries(CATEGORY_RATIOS)) {
        near(keys.filter((k) => !r.scores[k].movedTo).reduce((s, k) => s + r.scores[k].maxPoints, 0) + Object.keys(r.scores).filter((k) => !Object.values(CATEGORY_RATIOS).flat().includes(k) && extraOf(k)?.category === cat).reduce((s, k) => s + r.scores[k].maxPoints, 0), r.categories[cat].maxPoints, `${label}: ${cat} ratio maxPoints`);
        if (!r.pointsSubsector) near(r.categories[cat].maxPoints, CATEGORY_MAX[cat] + (cat === 'liquidity' ? ccd : cat === 'financialStrength' ? -ccd : 0), `${label}: ${cat} default max (the file's own, revision 113)`);
    }
    near(r.categories.liquidity.maxPoints + r.categories.financialStrength.maxPoints, r.pointsSubsector ? r.categories.liquidity.maxPoints + r.categories.financialStrength.maxPoints : CATEGORY_MAX.liquidity + CATEGORY_MAX.financialStrength, `${label}: Liquidity + Financial strength`);
    near(Object.entries(r.scores).filter(([k, x]) => x.movedTo && CATEGORY_RATIOS.financialStrength.includes(k)).reduce((s, [, x]) => s + x.maxPoints, 0), ccd, `${label}: the rule's maximum is the moved ratios' points`);
    assert.equal(r.scale.maxPoints, CATEGORY_MAX.scale, `${label}: scale`);
    assert.deepEqual(Object.keys(r.scores).filter((k) => !['cashCoversDebt', 'dpoChange', 'dpoLevel'].includes(k)).sort(), Object.values(CATEGORY_RATIOS).flat().sort(), `${label}: every ratio in one category`);
    const allPoints = Object.values(r.scores).filter((x) => !x.movedTo).reduce((s, x) => s + x.maxPoints, 0) + r.scale.maxPoints;
    near(allPoints, 100, `${label}: sum of every ratio's maxPoints + Scale`);
    assert.ok(r.total >= 0 && r.total <= r.maxTotal, `${label}: total ${r.total} within 0..${r.maxTotal}`);
}
test('work-order step 6: every sub-sector\'s own points cover every scored ratio and sum exactly to each category\'s max (industryPoints.js)', () => {
  for (const [sub, pts] of Object.entries(SUBSECTOR_POINTS)) {
    assert.deepEqual(Object.keys(pts).sort(), Object.keys(RATIO_MAX_POINTS).sort(), `${sub}: every scored ratio, no other`);
    for (const [cat, ratios] of Object.entries(ENGINE_CATEGORY_RATIOS)) {
      if (cat === 'scale') continue;
      const extra = Object.values(SUBSECTOR_EXTRA_RATIOS[sub] || {}).filter((x) => x.category === cat && !x.from).reduce((a, x) => a + x.points, 0);   // step 7: a scored NEW ratio's points (revision 112: a share of another ratio's points adds none)
      // revision 99: a sub-sector's Financial strength and Profitability maxes are its own (ROE and the operating margin moved
      // with their points); Liquidity and Stability keep CATEGORY_MAX, and the two together keep revision 36's 35.81 + 10.53
      const own = ratios.reduce((a, k) => a + pts[k], 0) + extra;
      if (cat === 'liquidity' || cat === 'stability') assert.ok(Math.abs(own - CATEGORY_MAX[cat]) < 1e-9, `${sub} ${cat}`);
      assert.ok(Math.abs(categoryMaxesOf(pts, SUBSECTOR_EXTRA_RATIOS[sub] || {})[cat] - own) < 1e-9, `${sub} ${cat}: categoryMaxesOf`);
      assert.ok(ratios.every((k) => pts[k] >= 0), `${sub} ${cat}: no negative points`);
    }
    const m = categoryMaxesOf(pts, SUBSECTOR_EXTRA_RATIOS[sub] || {});
    near(m.financialStrength + m.profitability, 35.81 + 10.53, `${sub}: Financial strength + Profitability`);
    assert.equal(totalOf(m), 100, `${sub}: total`);
  }
  // a Manufacturing company is scored on its sub-sector's points, and the total max stays 100
  const d = Object.values(BATCH_FIXTURES)[0];
  const r = score({ ...d, profile: { ...d.profile, sic: '3560' } });
  assert.equal(r.pointsSubsector, 'M1'); assert.equal(r.scores.currentRatio.maxPoints, SUBSECTOR_POINTS.M1.currentRatio); assert.ok(Math.abs(r.maxTotal - 100) < 1e-9);
});
test('work-order step 7, part A: the NEW ratios are information only (result.newRatios); the information lines never change a score', () => {
  const d = Object.values(BATCH_FIXTURES)[0];
  const t1 = { ...structuredClone(d), profile: { ...d.profile, sic: '7372' } };
  const plain = score(t1);
  const withLines = score({ ...structuredClone(t1), extraLines: { contractLiabilitiesCurrent: 1e8, contractLiabilitiesNoncurrent: 2e7, capitalizedSoftware: 1e7, operatingLeaseCost: 5e7, goodwill: 3e8 } });
  assert.equal(withLines.total, plain.total, 'the information lines never change a score');
  assert.deepEqual(Object.keys(withLines.newRatios).sort(), ['cashRunwayMonths', 'currentRatioNetDeferred', 'debtToRevenue', 'liabilitiesToAssetsNetDeferred', 'quickRatioNetDeferred', 'workingCapitalToAssetsNetDeferred'].sort(), 'T1: its six NEW ratios');
  const b = t1.balance, cr = withLines.newRatios.currentRatioNetDeferred;
  assert.equal(cr.state, 'ok'); assert.ok(Math.abs(cr.value - b.totalCurrentAssets / (b.totalCurrentLiabilities - 1e8)) < 1e-9);
  assert.equal(plain.newRatios.currentRatioNetDeferred.state, 'missing', 'no deferred revenue line: missing, never guessed');
});
test('revision 116: points by industry: 18 sets, every sub-sector of an industry on its industry\'s set (revision 118: U1 on its own, 19 sets; revision 119: U2 too, still 19: the shared Utilities set is no longer used); no sub-sector ratio scored (debt to revenue, debt to capital); the total max stays 100', () => {
  const sets = new Set(Object.values(SUBSECTOR_POINTS).map((p) => JSON.stringify(p)));
  assert.equal(sets.size, 19);
  const byInd = {};
  for (const [id, p] of Object.entries(SUBSECTOR_POINTS)) if (id !== 'U1' && id !== 'U2') (byInd[SUBSECTORS[id].industry] ||= new Set()).add(JSON.stringify(p));
  for (const [ind, v] of Object.entries(byInd)) assert.equal(v.size, 1, `${ind}: one set`);
  // revision 118: U1's own set, debt to capital's 6 points folded pro rata within Financial strength; revision 119: U2's own set
  const u1 = SUBSECTOR_POINTS.U1, u2 = SUBSECTOR_POINTS.U2;
  assert.notDeepEqual(u1, u2);
  assert.ok(Math.abs(u1.operatingCFRatio - 14.63) < 0.01 && Math.abs(u1.liquidityCoverage - 8.78) < 0.01, JSON.stringify(u1));
  for (const [cat, ks] of Object.entries(CATEGORY_RATIOS)) if (cat !== 'scale') assert.ok(Math.abs(ks.reduce((a, k) => a + (u1[k] || 0), 0) - ks.reduce((a, k) => a + (u2[k] || 0), 0)) < 1e-9 || cat === 'financialStrength' || cat === 'profitability', cat);
  assert.deepEqual(SUBSECTOR_EXTRA_RATIOS, {});
  const d = Object.values(BATCH_FIXTURES)[0];
  for (const sic of ['7372', '1531', '4911']) {
    const f = structuredClone(d); f.profile = { ...d.profile, sic }; f.income.operatingIncome = -Math.abs(f.income.operatingIncome);
    const r = score(f);
    assert.equal(r.scores.debtToRevenue, undefined); assert.equal(r.scores.debtToCapital, undefined);
    assert.ok(Math.abs(r.maxTotal - 100) < 1e-9, sic);
  }
});
test('revision 115: debt to tangible net worth is removed; liabilities / assets keeps its points in retail, restaurants, wholesale and contractors', () => {
  const d = Object.values(BATCH_FIXTURES)[0], f = structuredClone(d); f.profile = { ...d.profile, sic: '5311' }; f.source = 'SEC'; f.sources = { ...(f.sources || {}), linesVersion: 6 }; f.extraLines = { goodwill: 0.1 * f.balance.totalAssets };
  const r = score(f);
  assert.equal(r.scores.debtToTangibleNetWorth, undefined); assert.equal(r.information.debtToTangibleNetWorth, undefined);
  near(r.scores.liabilitiesToAssets.maxPoints, SUBSECTOR_POINTS[r.pointsSubsector].liabilitiesToAssets, 'liabilities / assets keeps its points');
});
test('revision 114: payable days in Liquidity, each item only where its inputs are read, funded from the current ratio, quick ratio and cash / assets pro rata; more payable days never raise the score', () => {
  const d = Object.values(BATCH_FIXTURES)[0];
  const withHistory = (payablesShare, f0 = d) => { const f = structuredClone(f0); f.period = { ...(f.period || {}), end: '2025-12-31' }; f.income.costOfRevenue = 0.6 * f.income.revenue; f.balance.accountPayables = 0.12 * f.income.costOfRevenue;
    f.history = [{ periodEnd: '2024-12-31', revenue: f.income.revenue, costOfRevenue: f.income.costOfRevenue, payables: payablesShare * f.income.costOfRevenue }]; return f; };
  const r = score(withHistory(0.1));
  assert.equal(r.scores.dpoChange.maxPoints, PAYABLE_DAYS.change.points);
  const levelOn = !!r.scores.dpoLevel, take = PAYABLE_DAYS.change.points + (levelOn ? PAYABLE_DAYS.level.points : 0);
  const base = score(structuredClone(d)), from = PAYABLE_DAYS.fundedFrom, tot = from.reduce((t, k) => t + base.scores[k].maxPoints, 0);
  for (const k of from) near(r.scores[k].maxPoints, base.scores[k].maxPoints * (1 - take / tot), `${k}: funded pro rata`);
  near(r.categories.liquidity.maxPoints, base.categories.liquidity.maxPoints, 'Liquidity\'s maximum is unchanged');
  // no earlier year (or a gap other than one year): no change item, the three ratios keep their points for it
  const noPrior = structuredClone(withHistory(0.1)); noPrior.history = [];
  assert.equal(score(noPrior).scores.dpoChange, undefined);
  const gap = structuredClone(withHistory(0.1)); gap.history[0].periodEnd = '2023-12-31';
  assert.equal(score(gap).scores.dpoChange, undefined, 'two years back is not the previous fiscal year');
  // cost of revenue under half of revenue: neither item
  const lowCost = structuredClone(withHistory(0.1)); lowCost.income.costOfRevenue = 0.3 * lowCost.income.revenue; lowCost.history[0].costOfRevenue = lowCost.income.costOfRevenue;
  const rl = score(lowCost); assert.equal(rl.scores.dpoChange, undefined); assert.equal(rl.scores.dpoLevel, undefined);
  for (const k of from) near(rl.scores[k].maxPoints, base.scores[k].maxPoints, `${k}: today\'s points`);
  // more payables this year (a longer DPO, a larger rise) never raises the score
  let prev = Infinity;
  for (const x of [0.5, 0.8, 1, 1.2, 1.5, 2, 3]) { const f = withHistory(0.1); f.balance.accountPayables = x * 0.1 * f.income.costOfRevenue; const t = score(f).scores; const pts = (t.dpoChange?.score ?? 0) + (t.dpoLevel?.score ?? 0); assert.ok(pts <= prev + 1e-9, `payables x${x}`); prev = pts; }
});
test('MAX_TOTAL is computed from the category maxes and equals exactly 100', () => {
    assert.equal(MAX_TOTAL, totalOf(CATEGORY_MAX));
    near(MAX_TOTAL, Object.values(CATEGORY_MAX).reduce((a, b) => a + b, 0), 'unrounded');
    assert.equal(MAX_TOTAL, 100);
});
test('every fixture: total max is 100, and each category\'s ratio maxPoints add up to its max', () => {
    for (const [t, d] of Object.entries(BATCH_FIXTURES)) assertMaxIs100(score(structuredClone(d)), t);
});
test('still 100 after every adjustment type or an EBITDA restatement (40 / 30 / 100)', () => {
    for (const [t, d] of Object.entries(BATCH_FIXTURES)) {
        if (!(d.balance.totalStockholdersEquity > 0) || !(d.income.revenue > 0)) continue;
        const ebitda = Math.abs(d.income.operatingIncome + d.cashFlow.depreciationAndAmortization) || 1e9;
        for (const adj of [
            { type: 'capital_injection', amount: d.balance.totalAssets * 0.2 },
            { type: 'debt_change', amount: -0.3 * d.balance.totalDebt },
            { type: 'debt_change', amount: 0.5 * d.balance.totalDebt },
            { type: 'ebitda_addback', amount: 0.3 * ebitda },
            { type: 'one_time_charge_exclusion', amount: 0.05 * d.income.revenue }
        ]) assertMaxIs100(scoreWithAdjustments(d, [{ ...adj, reason: 'x' }]).after, `${t} ${adj.type} ${adj.amount}`);
        assertMaxIs100(scoreWithEbitdaOverride(d, ebitda * 2, undefined, { cash: true }).after, `${t} restated`);
    }
});
test('revision 36 points: the revision 29 points of each category x its new max / old max (37.92 / 39.6, 35.81 / 37.4, 10.53 / 11, 5.74 / 6)', () => {
    const r = score(structuredClone(BATCH_FIXTURES.CAT));
    const pts = (keys, f) => keys.forEach((k, i) => near(r.scores[k].maxPoints, f[i], k));
    const L = 37.92 / 39.6, F = 35.81 / 37.4, P = 10.53 / 11;
    pts(CATEGORY_RATIOS.liquidity, [12.375, 9.9, 6.1875, 6.1875, 4.95].map((x) => x * L));
    pts(CATEGORY_RATIOS.financialStrength, [12.05, 5.74, 5.74, 11].map((x) => x * F));
    // revision 99: ROE and the operating margin kept revision 36's Financial-strength points in Profitability; revision 115:
    // those points went to gross margin, net margin and ROA pro rata, and working capital / assets' to retained earnings / assets
    const PF = (11 * P + 2.87 * F) / (11 * P);
    pts(CATEGORY_RATIOS.profitability, [3 * P * PF, 4 * P * PF, 4 * P * PF]);
    near(r.scores.retainedEarningsToAssets.maxPoints, 5.74, 'retained earnings / assets');
    for (const k of ['roe', 'operatingMargin', 'workingCapitalToAssets']) { assert.ok(!(k in r.scores), `${k} is not a scored row (revision 115)`); assert.ok(k in r.information, `${k} is information`); }
    for (const k of ['cashRatio', 'dso', 'dio', 'dpo', 'debtToEquity', 'receivablesTurnover', 'arToSales', 'cashConversionCycle', 'netDebtToEBITDA', 'assetTurnover', 'inventoryTurnover']) assert.ok(!(k in r.scores), `${k} is not a scored row`);
    assert.ok(!('receivables' in r.categories), 'no Receivables category');
    assert.equal(r.information.receivableDays.value, r.information.cashConversionCycle.components.dso.value, 'receivable days = the CCC\'s DSO, as information');
    assert.deepEqual(Object.keys(r.information.cashConversionCycle.components), ['dso', 'dio', 'dpo'], 'DSO / DIO / DPO shown as the CCC\'s components');
    assert.ok(Number.isFinite(r.information.cashConversionCycle.value) && !('score' in r.information.cashConversionCycle), 'the CCC as information: a value, no points');
    for (const k of ['netDebtToEBITDA', 'assetTurnover', 'inventoryTurnover']) assert.ok(k in r.information && !('score' in r.information[k]), `${k} as information (revision 21)`);
});

out('\nScale: missing revenue\n');
for (const [label, mutate] of [
    ['revenue = 0', (d) => { d.income.revenue = 0; }],
    ['revenue = null', (d) => { d.income.revenue = null; }],
    ['revenue field absent', (d) => { delete d.income.revenue; }]
]) {
    test(`${label} -> Scale 0 with missing: true (market cap ignored)`, () => {
        const d = structuredClone(BATCH_FIXTURES.AAPL);   // $3T market cap: must not leak into Scale
        mutate(d);
        const r = score(d);
        const { inputs, ...scale } = r.scale;
        assert.deepEqual(scale, { value: null, score: 0, maxPoints: 10, missing: true });
        assert.deepEqual(inputs.map((x) => x.field), ['income.revenue']);
        assert.ok(r.coverage.missingInputs.includes('scale'));
        assert.equal(r.categoryTotals.scale, 0);
        assert.equal(r.categories.scale.cappedPoints, 0);
    });
}
test('scoreScale treats NaN/undefined as missing', () => {
    assert.equal(scoreScale(NaN).missing, true);
    assert.equal(scoreScale(undefined).missing, true);
});

out('\nScale: band boundaries\n');
for (const [revenue, points] of [
    [1, 1], [25 * M - 1, 1], [25 * M, 2],
    [100 * M - 1, 2], [100 * M, 3.5],
    [500 * M - 1, 3.5], [500 * M, 5],
    [2 * B - 1, 5], [2 * B, 7], [10 * B - 1, 7], [10 * B, 8.5],
    [25 * B - 1, 8.5], [25 * B, 10], [400 * B, 10]
]) {
    test(`revenue ${revenue.toLocaleString('en-US')} -> ${points} pt`, () => {
        assert.deepEqual(scoreScale(revenue), { value: revenue, score: points, maxPoints: 10, missing: false });
        const d = structuredClone(BATCH_FIXTURES.AAPL);
        d.income.revenue = revenue;
        assert.equal(score(d).categories.scale.cappedPoints, points);
    });
}
test('Scale does not read market cap at all', () => {
    const d = structuredClone(BATCH_FIXTURES.SHAK);
    const before = score(d).scale;
    d.profile.mktCap = 5000 * B;
    assert.deepEqual(score(d).scale, before);
    delete d.profile.mktCap;
    assert.deepEqual(score(d).scale, before);
});

out('\nStability: RE/Assets + WC/Assets (3.6 + 2.4 = 6 until revision 35, x 5.74 / 6 since revision 36), no beta\n');
test('every fixture: no beta in scores; Stability is retained earnings / assets alone, 5.74 (revision 115; 3.44 + 2.30 before)', () => {
    for (const [t, d] of Object.entries(BATCH_FIXTURES)) {
        const r = score(structuredClone(d));
        assert.ok(!('beta' in r.scores), `${t}: scores.beta present`);
        assert.ok(!JSON.stringify(r).toLowerCase().includes('beta'), `${t}: result references beta`);
        near(r.scores.retainedEarningsToAssets.maxPoints, 5.74, t);
        assert.ok(!('workingCapitalToAssets' in r.scores), t);
        assert.equal(r.categories.stability.maxPoints, 5.74, t);
    }
});
test('strong RE/Assets earns exactly 5.74 (revision 115: working capital / assets is information)', () => {
    const d = structuredClone(BATCH_FIXTURES.MSFT);
    // WC/assets 26%, past Technology's "excellent" 25% (the fixture's own 6.9% scored full marks only while
    // the Technology row was inverted, before revision 13)
    d.balance.totalCurrentAssets = d.balance.totalCurrentLiabilities + 0.26 * d.balance.totalAssets;
    const r = score(d);
    // ratio points are shown to two decimals (3.444 -> 3.44); full marks are the ratio's max to that rounding
    assert.ok(Math.abs(r.scores.retainedEarningsToAssets.score - 5.74) < 0.005, 'RE');
    assert.ok(Math.abs(r.categories.stability.cappedPoints - 5.74) < 0.01, 'stability');
});
test('beta has no effect on the score', () => {
    const d = structuredClone(BATCH_FIXTURES.CAT);
    const r1 = score(d);
    d.profile.beta = 3.5;
    assert.deepEqual(score(d), r1);
});

out('\nCategory capping safeguard\n');
test('over-max sum is capped; rawSum still exposed', () => {
    // Constructed: an EBITDA add-back lifting several EBITDA-based Financial Strength ratios
    // whose points (as if each were allotted more than its share) sum past the max (33.06 since revision 99).
    const c = capCategory([8, 6, 6, 4, 3, 2, 1, 5, 4], CATEGORY_MAX.financialStrength);
    assert.equal(c.rawSum, 39);
    assert.equal(c.cappedPoints, CATEGORY_MAX.financialStrength);
    assert.equal(c.maxPoints, CATEGORY_MAX.financialStrength);
    assert.equal(c.capped, true);
});
test('at or under max is left unchanged', () => {
    assert.deepEqual(capCategory([3, 2], 5), { rawSum: 5, cappedPoints: 5, maxPoints: 5, capped: false });
    assert.deepEqual(capCategory([1.5, 1], 5), { rawSum: 2.5, cappedPoints: 2.5, maxPoints: 5, capped: false });
});
test('every fixture: each category has rawSum/cappedPoints, cappedPoints <= max, total out of 100', () => {
    for (const [t, d] of Object.entries(BATCH_FIXTURES)) {
        const r = score(structuredClone(d));
        assert.deepEqual(Object.keys(r.categories), Object.keys(CATEGORY_MAX), t);
        for (const [k, c] of Object.entries(r.categories)) {
            assert.equal(typeof c.rawSum, 'number', `${t}.${k}.rawSum`);
            const ccd = r.ruleEffects?.cashCoversDebt?.maxPoints ?? 0;   // revision 113: the file's own Liquidity and Financial strength maxima
            near(c.maxPoints, CATEGORY_MAX[k] + (k === 'liquidity' ? ccd : k === 'financialStrength' ? -ccd : 0), `${t}.${k}.maxPoints`);
            assert.ok(c.cappedPoints <= c.maxPoints, `${t}.${k}: ${c.cappedPoints} > ${c.maxPoints}`);
            assert.equal(r.categoryTotals[k], Math.round(c.cappedPoints), `${t}.${k} categoryTotal`);
        }
        assert.ok(r.total >= 0 && r.total <= 100, `${t}: total ${r.total}`);
    }
});

test('RATIO_MAX_POINTS (exported for the About page) covers every scored ratio and adds up to each category max', () => {
    assert.deepEqual(Object.keys(RATIO_MAX_POINTS).sort(), Object.values(ENGINE_CATEGORY_RATIOS).flat().sort());
    for (const [cat, keys] of Object.entries(ENGINE_CATEGORY_RATIOS)) {
        if (!keys.length) continue;   // Scale is a revenue band
        near(keys.reduce((a, k) => a + RATIO_MAX_POINTS[k], 0), CATEGORY_MAX[cat], cat);
    }
});

out(`\n${passed} passed, ${failed} failed\n`);
if (failed) process.exit(1);
