// External review round 1, item 2 (the look-back run: scripts/lookback/monotonicity-hook.mjs): on every fixture, each
// input nudged 1%, 10% and 50% in its "better" direction, one at a time; the total must not fall. Named exceptions
// (measured on 2,131 look-back 10-Ks, docs/building-keen.md, External review round 1): more revenue at the same profit
// (margins and returns are ratios), a revenue nudge that crosses a peer-band size boundary, and more equity at the same
// income (ROE). A fall from any other cause fails the test. Revision 40 removed the $25M step (the small-revenue ceiling
// now covers all revenue under $100M), so that exception is gone. Revision 113 (owner, 2026-10-27): a higher EBITDA or free
// cash flow can lower the total by at most 1 point where cash covering debt fades out, between a +2% and a +6% margin (the
// cost of not counting cash above breakeven; CASH_COVERS_DEBT), and nowhere else: swept below.
import assert from 'node:assert/strict';
import { calculateFullScore, detectIndustry, liquidityCoverageParts, CASH_COVERS_DEBT, MAGNITUDE_RAMP } from './index.js';
import { industryOf } from './classification.js';
import { richCompany } from './fixtures/rich-company.js';
import { BATCH_FIXTURES } from './fixtures/batch-fixtures.js';
import { NUDGES, NUDGE_SIZES, attribute } from './fixtures/nudges.js';

const quiet = (f) => { const { log, warn } = console; console.log = console.warn = () => {}; try { return f(); } finally { console.log = log; console.warn = warn; } };
let passed = 0, failed = 0;
const out = (s) => process.stdout.write(s);
function test(name, fn) { try { fn(); passed++; out(`  ✓ ${name}\n`); } catch (e) { failed++; out(`  ✗ ${name}\n      ${e.message}\n`); } }

const RATIO_ARITHMETIC = { 'higher revenue': /^(netMargin|operatingMargin|grossMargin|roa|roe) /, 'higher equity': /^roe / };
// revision 113: debt to EBITDA and free cash flow to debt are on the margin ramp near breakeven, so more revenue at the same
// EBITDA (a lower margin) can lower them, and the margin ceilings with them: the same ratio arithmetic
const SIZE_BAND_OR_CEILING = /^(operatingCFRatio|currentRatio|quickRatio|cashToAssets|liabilitiesToAssets|retainedEarningsToAssets|workingCapitalToAssets|grossMargin|netMargin|operatingMargin|roa|roe|debtToEBITDA|fcfToDebt|cashCoversDebt) |^rule (distressCap|negativeEquityCap)|^ceiling profit(70|85) |^rounding/;
// revision 113: the fade of cash covering debt, at most 1 point, with the margin it fades on between +2% and +6%
const FADE = /^cashCoversDebt |^rule cashCoversDebt fade|^rounding/;
const inFade = (r) => Object.values(r.ruleEffects?.cashCoversDebt?.ratios || {}).some((x) => x.margin > MAGNITUDE_RAMP.to - 1e-12 && x.margin < CASH_COVERS_DEBT.fadeTo);
const fadeAllowed = (nudge, why, base, r) => ['higher EBITDA', 'higher operating cash flow', 'higher free cash flow (less capex)'].includes(nudge) && why.some((w) => /^rule cashCoversDebt fade/.test(w))
  && why.every((w) => FADE.test(w)) && base.total - r.total <= 1 && inFade(base);
const allowed = (nudge, why, base, r) => fadeAllowed(nudge, why, base, r) || (nudge === 'higher equity' ? why.every((w) => RATIO_ARITHMETIC[nudge].test(w) || /^rounding/.test(w))
  : nudge === 'higher revenue' ? why.every((w) => SIZE_BAND_OR_CEILING.test(w)) : false);

out('\nmonotonicity, randomised nudges on every fixture\n');
let tried = 0, falls = 0, excused = 0;
const bad = [];
for (const [t, f] of Object.entries(BATCH_FIXTURES)) {
  const industry = quiet(() => detectIndustry(f.profile?.sector, f.profile?.industry));
  const base = quiet(() => calculateFullScore(structuredClone(f), industry));
  for (const [name, nudge] of Object.entries(NUDGES)) for (const x of NUDGE_SIZES) {
    const s = nudge(structuredClone(f), x); if (!s) continue;
    tried++;
    const r = quiet(() => calculateFullScore(s, industry));
    if (r.total >= base.total) continue;
    falls++;
    const why = attribute(base, r);
    if (allowed(name, why, base, r)) excused++; else bad.push(`${t} ${name} ${x * 100}%: ${base.total} -> ${r.total} (${why.join('; ')})`);
  }
}
test(`no fall outside the named exceptions (${tried} nudged scorings on ${Object.keys(BATCH_FIXTURES).length} fixtures; ${falls} falls, all named)`, () => {
  assert.deepEqual(bad, []);
});
test('cash, debt, EBITDA, operating cash flow, free cash flow and liabilities never lower the score', () => {
  assert.ok(!bad.length && falls === excused);
});

// Revision 113 (owner, 2026-10-27; docs/package-step0-2026-10.md check 1): the breakeven sweep. Every fixture and the rich
// company; debt at 0 / 0.1% / 0.5% / 1% / 5% / 50% of revenue, cash at half and twice the debt (debt 0: the fixture's cash);
// the EBITDA margin swept from -2.5% to +7% (free cash flow fixed), then the free cash flow margin (EBITDA fixed), in 0.05%
// steps. A higher margin never lowers the score by more than 1 point, and only between +2% and +6% (the named exception).
out('\nrevision 113: the breakeven sweep (debt to EBITDA and free cash flow to debt at and near a loss)\n');
{
  const isN = (v) => typeof v === 'number' && Number.isFinite(v);
  const M = []; for (let m = -0.025; m <= 0.07 + 1e-9; m += 0.0005) M.push(+m.toFixed(4));
  const variantOf = (base, d, cashMult, which, m) => {
    const f = structuredClone(base), rev = f.income.revenue; if (!(rev > 0)) return null;
    const debt = d * rev;
    f.balance.totalDebt = debt; f.balance.shortTermDebt = debt * 0.1; f.balance.longTermDebt = debt * 0.9;
    if (d > 0) { f.balance.cashAndCashEquivalents = debt * cashMult; f.balance.shortTermInvestments = 0; }
    if (debt > 0 && !(f.income.interestExpense > 0)) f.income.interestExpense = debt * 0.06;
    if (debt === 0) f.income.interestExpense = 0;
    const da = isN(f.cashFlow.depreciationAndAmortization) ? f.cashFlow.depreciationAndAmortization : 0;
    if (which === 'ebitda') f.income.operatingIncome = m * rev - da;
    else { const capex = Math.abs(f.cashFlow.capitalExpenditure || 0); f.cashFlow.operatingCashFlow = m * rev + capex; f.cashFlow.freeCashFlow = m * rev; }
    return f;
  };
  let sweeps = 0; const wrong = [];
  for (const [fx, base] of Object.entries({ ...BATCH_FIXTURES, RICH: richCompany() })) for (const d of [0, 0.001, 0.005, 0.01, 0.05, 0.5]) for (const cm of d > 0 ? [0.5, 2] : [1]) for (const which of ['ebitda', 'fcf']) {
    const sc = M.map((m) => { const f = variantOf(base, d, cm, which, m); return f ? quiet(() => calculateFullScore(f, industryOf(f.profile))).total : null; });
    if (sc.some((x) => x === null)) continue;
    sweeps++;
    for (let i = 1; i < sc.length; i++) if (sc[i] < sc[i - 1]) wrong.push({ fx, d, cm, which, from: M[i - 1], to: M[i], drop: sc[i - 1] - sc[i] });
  }
  test(`a higher margin lowers the score only between +2% and +6%, by at most 1 point (${sweeps} sweeps, ${wrong.length} such steps)`, () => {
    assert.ok(sweeps > 500, `${sweeps} sweeps`);
    assert.deepEqual(wrong.filter((w) => w.drop > 1 || w.from < MAGNITUDE_RAMP.to - 1e-9 || w.to > CASH_COVERS_DEBT.fadeTo + 1e-9).map((w) => `${w.fx} debt ${w.d * 100}% cash ${w.cm}x ${w.which} ${w.from} -> ${w.to}: -${w.drop}`), []);
  });
}

// Revision 42 (brief 2.6, b1 and b2): the 12-month coverage counts half of operating cash flow and reaches excellent only
// from cash, short-term investments and committed lines. Swept on every fixture: more of any source never lowers the
// coverage's points or the score, more uses never raise them, and the excellent-from-cash limit is continuous.
out('\nthe 12-month coverage (revision 42): sources and uses swept on every fixture\n');
const LADDER = [0, 0.05, 0.1, 0.2, 0.35, 0.5, 0.75, 1, 1.5, 2, 3, 5, 8, 13];
const sweep = (f, set) => LADDER.map((x) => { const s = structuredClone(f); set(s, x); return quiet(() => calculateFullScore(s, quiet(() => detectIndustry(f.profile?.sector, f.profile?.industry)))); });
const base0 = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const SOURCES = {
  'operating cash flow': (s, x) => { const o = Math.max(base0(s.cashFlow.operatingCashFlow), 1e8); s.cashFlow.operatingCashFlow = o * x; s.cashFlow.freeCashFlow = o * x + base0(s.cashFlow.capitalExpenditure); },
  cash: (s, x) => { s.balance.cashAndCashEquivalents = Math.max(base0(s.balance.cashAndCashEquivalents), 1e8) * x; },
  'committed lines': (s, x) => { s.balance.undrawnCommittedFacilities = 1e9 * x; }
};
test('more operating cash flow, cash or committed lines never lower the coverage\'s points', () => {
  const bad = [];
  for (const [t, f] of Object.entries(BATCH_FIXTURES)) for (const [k, set] of Object.entries(SOURCES)) {
    const pts = sweep(f, set).map((r) => r.scores.liquidityCoverage.score);
    pts.forEach((p, i) => { if (i && p < pts[i - 1] - 1e-9) bad.push(`${t} ${k} x${LADDER[i]}: ${pts[i - 1]} -> ${p}`); });
  }
  assert.deepEqual(bad, []);
});
test('more short-term debt or dividends (uses) never raise the coverage\'s points', () => {
  const bad = [];
  const USES = { 'short-term debt': (s, x) => { const d = Math.max(base0(s.balance.shortTermDebt), 1e8) * x; s.balance.totalDebt = base0(s.balance.totalDebt) - base0(s.balance.shortTermDebt) + d; s.balance.shortTermDebt = d; },
    dividends: (s, x) => { s.cashFlow.netDividendsPaid = -Math.max(Math.abs(base0(s.cashFlow.netDividendsPaid)), 1e8) * x; } };
  for (const [t, f] of Object.entries(BATCH_FIXTURES)) for (const [k, set] of Object.entries(USES)) {
    const pts = sweep(f, set).map((r) => r.scores.liquidityCoverage.score);
    pts.forEach((p, i) => { if (i && p > pts[i - 1] + 1e-9) bad.push(`${t} ${k} x${LADDER[i]}: ${pts[i - 1]} -> ${p}`); });
  }
  assert.deepEqual(bad, []);
});
test('excellent only from cash: continuous as cash alone goes from 0 to 3x the uses (steps of 0.005x move the points by under 0.2)', () => {
  const bad = [];
  for (const [t, f] of Object.entries(BATCH_FIXTURES)) {
    const ind = quiet(() => detectIndustry(f.profile?.sector, f.profile?.industry));
    const p = liquidityCoverageParts(f); if (!p || !(p.uses > 0)) continue;
    const pts = Array.from({ length: 601 }, (_, i) => i * 0.005).map((c) => { const s = structuredClone(f); s.balance.shortTermInvestments = 0; s.balance.cashAndCashEquivalents = c * p.uses - p.undrawnFacilities;
      return quiet(() => calculateFullScore(s, ind)).scores.liquidityCoverage.score; });
    pts.forEach((x, i) => { if (i && Math.abs(x - pts[i - 1]) >= 0.2) bad.push(`${t} at ${(i * 0.005).toFixed(3)}x: ${pts[i - 1]} -> ${x}`); });
  }
  assert.deepEqual(bad, []);
});
out(`\n${passed} passed, ${failed} failed\n`);
if (failed) process.exit(1);
