// The scoring rules for uploads (statements/upload-rules.js; brief 2.2-2.4, owner 2026-10-21) and the partial-data note on
// both paths (src/lib/partialData.js), on a synthetic upload (the upload adapter's own fixture, copied) and a synthetic SEC
// statement. Run: node statements/upload-rules.test.js
import assert from 'node:assert/strict';
import { scoreUpload, applyUploadRules, UPLOAD_SCORING_RULES } from './upload-rules.js';
import { fromTemplate } from './upload-adapter.js';
import { TEMPLATE_VERSION, TEMPLATE_LINES, STATUS } from './upload-template.js';
import { calculateFullScore, detectIndustry } from '../scoring-engine/index.js';
import { partialDataNote } from '../src/lib/partialData.js';
import { PARTIAL_DATA_LABEL_CHANGE_PCT } from '../src/content/partialDataRates.js';
import { richCompany } from '../scoring-engine/fixtures/rich-company.js';

const out = process.stdout.write.bind(process.stdout);
let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; out(`  ✓ ${name}\n`); }
  catch (e) { failed++; out(`  ✗ ${name}\n      ${String(e.message).split('\n').slice(0, 8).join('\n      ')}\n`); }
}
const quiet = (fn) => { const { log, warn, info } = console; console.log = console.warn = console.info = () => {}; try { return fn(); } finally { Object.assign(console, { log, warn, info }); } };
const UPLOADED_AT = '2026-03-31T00:00:00.000Z';
// a synthetic wholesale distributor, in thousands, as printed (statements/upload-adapter.test.js)
const LINES = {
  'income.revenue': 48000, 'income.costOfRevenue': 38400, 'income.operatingIncome': 3100, 'income.netIncome': 2050, 'income.interestExpense': 420,
  'income.incomeTaxExpense': 630, 'income.incomeBeforeTax': 2680,
  'balance.cashAndCashEquivalents': 2200, 'balance.shortTermInvestments': 0, 'balance.netReceivables': 7400, 'balance.inventory': 6100,
  'balance.totalCurrentAssets': 16300, 'balance.totalAssets': 24500, 'balance.accountPayables': 4300, 'balance.totalCurrentLiabilities': 8200,
  'balance.longTermDebt': 5200, 'balance.totalLiabilities': 13900, 'balance.totalStockholdersEquity': 10600, 'balance.totalEquity': 10600,
  'balance.retainedEarnings': 8300,
  'cashFlow.operatingCashFlow': 2900, 'cashFlow.capitalExpenditure': 750, 'cashFlow.depreciationAndAmortization': 610, 'cashFlow.netDividendsPaid': 400,
  'balance.shortTermBorrowings': 1500, 'balance.currentPortionOfLongTermDebt': 600, 'balance.currentFinanceLeaseLiabilities': 0,
  'balance.totalLiabilitiesAndEquity': 24500,
  'fixedAssets.propertyPlantEquipmentNet': 5400, 'fixedAssets.depreciation': 560
};
const PRIOR = {
  'balance.cashAndCashEquivalents': 1900, 'balance.netReceivables': 6900, 'balance.inventory': 5800, 'balance.totalCurrentAssets': 15100,
  'balance.totalAssets': 23000, 'balance.totalLiabilities': 13600, 'balance.totalStockholdersEquity': 9400, 'balance.totalEquity': 9400,
  'fixedAssets.propertyPlantEquipmentNet': 5260,
  'income.revenue': 45500, 'income.operatingIncome': 2800, 'cashFlow.operatingCashFlow': 2500
};
const NP = { value: null, status: STATUS.notProvided }, NONE = { value: null, status: STATUS.none };
function base({ answers = {}, lines = {} } = {}) {
  const current = {};
  for (const l of TEMPLATE_LINES) {
    const v = l.key in lines ? lines[l.key] : LINES[l.key];
    current[l.key] = v === undefined ? { value: null, status: STATUS.none } : v && typeof v === 'object' ? v : { value: v, status: STATUS.value };
  }
  const prior = Object.fromEntries(Object.entries(PRIOR).map(([k, v]) => [k, { value: v, status: STATUS.value }]));
  return {
    version: TEMPLATE_VERSION,
    answers: {
      companyName: 'Example Supply Co.', industry: { choice: 'industrial-distribution' }, framework: 'US GAAP', currency: 'USD', units: 'thousands', basis: 'reviewed',
      fiscalYearStart: '2025-01-01', fiscalYearEnd: '2025-12-31', priorYearEnd: '2024-12-31', hasCashFlowStatement: true, yearsOfAccounts: 2,
      takesDeposits: false, bankruptcy: { filed: false }, goingConcern: { stated: false }, ...answers
    },
    current, prior, earlierYears: []
  };
}
const run = (t) => quiet(() => scoreUpload(JSON.parse(JSON.stringify(t)), { uploadedAt: UPLOADED_AT, by: 'a.member' }));

out('the scoring rules for uploads (brief 2.2-2.4)\n');
test('a complete upload is scored by the engine on the adapter\'s statements, unchanged', () => {
  const r = run(base());
  assert.equal(r.outcome, 'scored', r.message);
  const direct = quiet(() => calculateFullScore(structuredClone(fromTemplate(base(), { uploadedAt: UPLOADED_AT }).statements), r.score.detectedIndustry));
  assert.equal(r.score.total, direct.total);
  assert.equal(r.score.coverage.pointsWithInput, 100);
});
test('1. no cash-flow statement: "Not enough data to score: add the cash-flow statement."', () => {
  const r = run(base({ answers: { hasCashFlowStatement: false } }));
  assert.equal(r.outcome, 'notScorable');
  assert.equal(r.message, 'Not enough data to score: add the cash-flow statement.');
});
test('2. with a cash-flow statement, D&A is required (blocking); None is a true zero', () => {
  const r = run(base({ lines: { 'cashFlow.depreciationAndAmortization': NP } }));
  assert.equal(r.outcome, 'notScorable');
  assert.equal(r.message, 'Not enough data to score: add Depreciation and amortisation.');
  const z = run(base({ lines: { 'cashFlow.depreciationAndAmortization': NONE } }));
  assert.equal(z.outcome, 'scored', z.message);
  assert.equal(z.statements.cashFlow.depreciationAndAmortization, 0);
  assert.equal(z.score.scores.debtToEBITDA.state !== 'missing', true, 'EBITDA = operating income + 0');
});
test('3. net income and operating income required (operating income not printed: the shared approximation); a not-provided line scores 0 on every ratio that reads it, with no stand-in', () => {
  const c = run(base({ lines: { 'income.costOfRevenue': NP } }));
  assert.equal(c.score.scores.grossMargin.state, 'missing'); assert.equal(c.score.scores.grossMargin.score, 0);
  const d = run(base({ lines: { 'cashFlow.netDividendsPaid': NP } }));
  assert.equal(d.score.scores.liquidityCoverage.state, 'missing'); assert.equal(d.score.scores.liquidityCoverage.score, 0);
  // operating income not provided: no score (required); not printed (None): the shared approximation, pre-tax + interest
  const o = run(base({ lines: { 'income.operatingIncome': NP } }));
  assert.equal(o.outcome, 'notScorable');
  assert.equal(o.message, 'Not enough data to score: add Operating income.');
  const a = run(base({ lines: { 'income.operatingIncome': NONE } }));
  assert.equal(a.outcome, 'scored', a.message);
  assert.equal(a.statements.income.operatingIncome, (2680 + 420) * 1000);
  assert.equal(a.score.scores.debtToEBITDA.state, 'derivable (approximate)');   // revision 115: the operating margin is information
  const ai = run(base({ lines: { 'income.operatingIncome': NONE, 'income.incomeBeforeTax': NP } }));
  assert.equal(ai.message, 'Not enough data to score: add Operating income.', 'no approximation without pre-tax income');
  // net income is required
  for (const st of [NP, NONE]) assert.equal(run(base({ lines: { 'income.netIncome': st } })).message, 'Not enough data to score: add Net income (loss) attributable to the company.');
  // None is not "not provided": no dividends paid is a true zero
  const n = run(base({ lines: { 'cashFlow.netDividendsPaid': NONE } }));
  assert.notEqual(n.score.scores.liquidityCoverage.state, 'missing');
  // more not provided never raises the score
  const full = run(base()).score.total;
  for (const k of ['income.costOfRevenue', 'cashFlow.netDividendsPaid', 'balance.totalCurrentAssets', 'balance.retainedEarnings']) assert.ok(run(base({ lines: { [k]: NP } })).score.total <= full, k);
});
test('4. under 70 points with an input: "Not enough data to score: add {lines}", the lines by the points they carry', () => {
  const r = run(base({ lines: { 'balance.shortTermInvestments': NP, 'balance.longTermDebt': NP, 'income.interestExpense': NP, 'cashFlow.capitalExpenditure': NP } }));
  assert.equal(r.outcome, 'notScorable');
  assert.ok(r.points < UPLOAD_SCORING_RULES.minimumCoverage, `${r.points}`);
  assert.match(r.message, /^Not enough data to score: add .+ \(\d+(\.\d+)? of 100 points have an input; at least 70 are needed\)\.$/);
});
test('applyUploadRules changes nothing on a complete upload', () => {
  const a = quiet(() => fromTemplate(base(), { uploadedAt: UPLOADED_AT }));
  const before = JSON.stringify(a.statements);
  assert.equal(applyUploadRules(a.statements, a.shape).blocked, null);
  assert.equal(JSON.stringify(a.statements), before);
});

out('\nthe partial-data note (both paths)\n');
test('an upload: each not-provided line with its measured label-change rate', () => {
  const r = run(base({ lines: { 'cashFlow.netDividendsPaid': NP } }));
  const note = partialDataNote(r.score, r.statements);
  const l = note.find((x) => x.key === 'cashFlow.netDividendsPaid');
  assert.ok(l && l.notProvided && l.pct === PARTIAL_DATA_LABEL_CHANGE_PCT['cashFlow.netDividendsPaid']);
  assert.equal(l.text, `Partial data: dividends paid not provided. On listed companies, leaving it out changed the score's label in ${l.pct}% of cases`);
});
test('the SEC path: a blank line behind a missing ratio, "missing"; a line with no measured rate, "not yet measured"', () => {
  const f = richCompany(); delete f.income.interestExpense;   // interest blank with long-term borrowings: EBITDA / interest missing
  const s = quiet(() => calculateFullScore(structuredClone(f), detectIndustry(f.profile.sector, f.profile.industry)));
  const note = partialDataNote(s, f);
  const l = note.find((x) => x.key === 'income.interestExpense');
  assert.ok(l && !l.notProvided);
  assert.match(l.text, /^Partial data: interest expense \(gross\) missing\. On listed companies, leaving it out changed the score's label in [\d.]+% of cases$/);
  const unmeasured = partialDataNote({ scores: { roe: { state: 'missing', maxPoints: 1 } } }, { income: { netIncome: null }, balance: {}, cashFlow: {}, sources: { fields: { 'income.netIncome': 'x' } } }) || [];
  assert.ok(unmeasured.every((x) => PARTIAL_DATA_LABEL_CHANGE_PCT[x.key] !== undefined || /not yet measured/.test(x.text)));
  assert.equal(partialDataNote(quiet(() => calculateFullScore(structuredClone(richCompany()), 'Industrials')), richCompany()), null, 'no missing input: no note');
});
test('a not-provided line no scored ratio reads gets no line in the note (owner, 2026-10-21)', () => {
  const r = run(base({ lines: { 'income.incomeTaxExpense': NP, 'balance.inventory': NP, 'balance.accountPayables': NP } }));
  assert.equal(r.outcome, 'scored', r.message);
  assert.equal(partialDataNote(r.score, r.statements), null);
});
test('the profit ceilings held for want of earlier years: the note names them', () => {
  const f = richCompany(); delete f.history;
  const s = quiet(() => calculateFullScore(structuredClone(f), detectIndustry(f.profile.sector, f.profile.industry)));
  assert.ok(partialDataNote(s, f).some((x) => x.key === 'earlierYears' && /^Partial data: earlier fiscal years missing\./.test(x.text)));
});
out(`\n${passed} passed, ${failed} failed\n`);
if (failed) process.exit(1);
