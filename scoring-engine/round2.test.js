// External review round 2, item A3: each reported defect pinned by a test written to fail on the code as it was
// (scoring revision 40), then fixed. docs/external-review-round2-2026-10.md.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { calculateFullScore, detectIndustry, scoreWithAdjustments } from './index.js';
import * as E from './index.js';
import { BATCH_FIXTURES } from './fixtures/batch-fixtures.js';
import { applyAdditionalDebt, normalizeDebtItem } from './additionalDebt.js';
import { applyAdjustmentsWithTrace } from './adjustments.js';

const quiet = (f) => { const { log, warn } = console; console.log = console.warn = () => {}; try { return f(); } finally { console.log = log; console.warn = warn; } };
const score = (d) => quiet(() => calculateFullScore(structuredClone(d), quiet(() => detectIndustry(d.profile?.sector, d.profile?.industry))));
let passed = 0, failed = 0;
const out = (s) => process.stdout.write(s);
function test(name, fn) { try { fn(); passed++; out(`  ✓ ${name}\n`); } catch (e) { failed++; out(`  ✗ ${name}\n      ${String(e.message).split('\n')[0]}\n`); } }
out('\nexternal review round 2 (A3)\n');

test('(a) short-term borrowings are borrowings: no "no borrowings" defined zero for interest cover when short-term debt is large', () => {
  const d = structuredClone(BATCH_FIXTURES.MCD);
  d.balance.longTermDebt = 0; d.balance.shortTermDebt = d.income.revenue * 0.3; d.balance.totalDebt = d.balance.shortTermDebt;
  d.income.interestExpense = null;
  const r = score(d);
  assert.notEqual(r.scores.ebitdaToInterest.state, 'defined zero', `state ${r.scores.ebitdaToInterest.state}`);
});

test('(b) the distress test does not read a blank operating cash flow as 0 (cash burn unknown: no distress cap)', () => {
  const d = structuredClone(BATCH_FIXTURES.STRESS_BANKRUPT);
  d.cashFlow.operatingCashFlow = null; d.cashFlow.freeCashFlow = null;
  const r = score(d);
  assert.equal(r.ruleEffects.distressCap, null, 'no cap without a known operating cash flow');
  const known = score(BATCH_FIXTURES.STRESS_BANKRUPT);
  assert.ok(known.ruleEffects.distressCap, 'with the cash flows filed the cap still applies');
});

test('(c) debt_change with short-term debt blank: the new debt is long-term, short-term debt is unchanged', () => {
  const d = structuredClone(BATCH_FIXTURES.CAT);
  d.balance.longTermDebt = 20000e6; d.balance.shortTermDebt = null; d.balance.totalDebt = 21000e6;
  const before = d.balance.totalDebt - d.balance.longTermDebt;
  const { financials } = quiet(() => applyAdjustmentsWithTrace(d, [{ type: 'debt_change', amount: 500e6, reason: 'test' }]));
  const st = financials.balance;
  const after = st.totalDebt - st.longTermDebt;
  assert.equal(after, before, `short-term debt ${before} -> ${after}`);
});

test('(d) supplier finance in a non-current line moves its current part into current liabilities; in a current line its long part out', () => {
  const f = structuredClone(BATCH_FIXTURES.CAT);
  const cl = f.balance.totalCurrentLiabilities;
  const nonc = applyAdditionalDebt(f, [normalizeDebtItem({ type: 'supplierFinance', amount: 100e6, dueWithin12Months: 40e6, sitsIn: 'otherNoncurrent' })]).financials;
  assert.equal(nonc.balance.totalCurrentLiabilities, cl + 40e6);
  const cur = applyAdditionalDebt(f, [normalizeDebtItem({ type: 'supplierFinance', amount: 100e6, dueWithin12Months: 40e6, sitsIn: 'otherCurrent' })]).financials;
  assert.equal(cur.balance.totalCurrentLiabilities, cl - 60e6);
});

test('(e) the leverage tail is inside Financial strength: the category points add up to the score before the industry multiplier', () => {
  for (const [t, f] of Object.entries(BATCH_FIXTURES)) {
    const r = score(f);
    if (!r.ruleEffects.leverageTail) continue;
    const sum = Object.values(r.categories).reduce((a, c) => a + c.cappedPoints, 0);
    assert.ok(Math.abs(sum - r.ruleEffects.industryRisk.before) <= 0.5 + 1e-9, `${t}: categories ${sum.toFixed(2)} vs ${r.ruleEffects.industryRisk.before}`);
  }
});

test('(f) the engine has no console output, never reads the clock, and exports no letter-grade scale or old working-capital scheme', () => {
  const dir = new URL('./', import.meta.url);
  for (const file of fs.readdirSync(dir).filter((x) => x.endsWith('.js') && !x.endsWith('.test.js') && x !== 'verify.js')) {
    const src = fs.readFileSync(new URL(file, dir), 'utf8').replace(/\/\/.*$/gm, '');
    assert.doesNotMatch(src, /console\.(log|warn|info|error)\(/, `${file}: console output`);
    assert.doesNotMatch(src, /new Date\(\)|Date\.now\(/, `${file}: reads the clock`);
  }
  assert.equal(E.getImpliedRating, undefined, 'getImpliedRating not in the engine');
  assert.equal(E.calculateWorkingCapitalFromRaw, undefined, 'old working-capital scheme removed');
});

test('cash and short-term investments are one figure everywhere (cash covering debt reads the same sum as cash to assets)', () => {
  const d = structuredClone(BATCH_FIXTURES.STRESS_BANKRUPT);
  d.balance.cashAndShortTermInvestments = (d.balance.cashAndCashEquivalents || 0) * 3 + (d.balance.shortTermInvestments || 0);   // a combined line that disagrees
  d.balance.totalDebt = d.balance.cashAndCashEquivalents * 0.5; d.balance.longTermDebt = d.balance.totalDebt; d.balance.shortTermDebt = 0;
  const r = score(d);
  const sum = d.balance.cashAndCashEquivalents + (d.balance.shortTermInvestments || 0);
  assert.equal(r.ruleEffects.cashCoversDebt?.cash, sum);   // revision 113 (revision 38: debtVsCash)
});

out(`\n${passed} passed, ${failed} failed\n`);
if (failed) process.exit(1);
