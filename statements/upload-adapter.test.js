// The upload adapter and its checks (Workstream 3 release 1, docs/ws3-upload-step0-2026-10.md sections 1, 3 and 4; owner's
// answers 2026-10-21): units, signs, statuses, Keen's computed lines, capex as given, the history and years of accounts, the
// industry choice, declared events, every check's message, the minimum coverage. Synthetic statements only (a private
// company that does not exist); the SEC side is in statements/upload-equivalence.test.js. Run: node statements/upload-adapter.test.js
import assert from 'node:assert/strict';
import { fromTemplate, coverageGate, NOT_SCORABLE } from './upload-adapter.js';
import { TEMPLATE_VERSION, TEMPLATE_LINES, STATUS, UPLOAD_RULES, PASS_THROUGH, notProvidedStamp, templateFromStatements } from './upload-template.js';
import { LINE_RULES, ruleOfOrigin, applyLineRules, bankTest } from './lineRules.js';
import { INDUSTRY_CHOICES, classifyFromChoice } from './sic.js';
import { BANK } from './sec-tags.js';
import { CANONICAL_FIELDS } from './canonical.js';
import { calculateFullScore, detectIndustry } from '../scoring-engine/index.js';
import { uploadsEnabled, pdfReadEnabled } from '../server/uploads.js';

globalThis.fetch = () => { throw new Error('live network call in a test'); };
const out = process.stdout.write.bind(process.stdout);
let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; out(`  ✓ ${name}\n`); }
  catch (e) { failed++; out(`  ✗ ${name}\n      ${String(e.message).split('\n').slice(0, 8).join('\n      ')}\n`); }
}
const quiet = (fn) => { const { log, warn, info } = console; console.log = console.warn = console.info = () => {}; try { return fn(); } finally { Object.assign(console, { log, warn, info }); } };
const score = (st) => quiet(() => calculateFullScore(structuredClone(st), detectIndustry(st.profile?.sector, st.profile?.industry)));
const UPLOADED_AT = '2026-03-31T00:00:00.000Z';

// A synthetic wholesale distributor, in thousands, as printed (outflows positive)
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
function base({ answers = {}, lines = {}, prior = {}, earlierYears = [], factor = 1 } = {}) {
  const current = {};
  for (const l of TEMPLATE_LINES) {
    const v = l.key in lines ? lines[l.key] : LINES[l.key];
    current[l.key] = v === undefined ? { value: null, status: STATUS.none } : v && typeof v === 'object' ? v : { value: v * factor, status: STATUS.value };
  }
  const pr = {};
  for (const [k, v] of Object.entries({ ...PRIOR, ...prior })) pr[k] = v && typeof v === 'object' ? v : { value: v * factor, status: STATUS.value };
  return {
    version: TEMPLATE_VERSION,
    answers: {
      companyName: 'Example Supply Co.', industry: { choice: 'industrial-distribution' }, framework: 'US GAAP', currency: 'USD', units: 'thousands', basis: 'reviewed',
      fiscalYearStart: '2025-01-01', fiscalYearEnd: '2025-12-31', priorYearEnd: '2024-12-31', hasCashFlowStatement: true, yearsOfAccounts: 2,
      takesDeposits: false, bankruptcy: { filed: false }, goingConcern: { stated: false }, ...answers
    },
    current, prior: pr, earlierYears
  };
}
const run = (t, opts = {}) => fromTemplate(JSON.parse(JSON.stringify(t)), { uploadedAt: UPLOADED_AT, by: 'a.member', ...opts });
const messages = (r) => [...(r.refused || []), ...(r.blocked || []), ...(r.flagged || [])].map((c) => c.message);

out('upload adapter: template values to canonical statements, and the checks before scoring\n');

test('the template carries every canonical line, scored, each once, in the canonical order (the lease lines in their own rows below the debt parts)', () => {
  // revision 44: the operating lease lines are canonical but keep their template rows (#178), so they are checked apart
  const LEASE = ['balance.operatingLeaseLiabilities', 'balance.operatingLeaseLiabilitiesCurrent'];
  const scored = TEMPLATE_LINES.filter((l) => l.scored).map((l) => l.key);
  const canonical = Object.entries(CANONICAL_FIELDS).flatMap(([s, ks]) => ks.map((k) => `${s}.${k}`));
  assert.deepEqual(scored.filter((k) => !LEASE.includes(k)), canonical.filter((k) => !LEASE.includes(k)));
  assert.deepEqual(LEASE.filter((k) => scored.includes(k)), LEASE, 'the lease lines are scored lines');
  assert.equal(new Set(TEMPLATE_LINES.map((l) => l.key)).size, TEMPLATE_LINES.length);
  assert.deepEqual(TEMPLATE_LINES.filter((l) => l.required).map((l) => l.key), ['income.revenue', 'balance.totalAssets', 'cashFlow.operatingCashFlow']);
});
test('a complete upload: units applied, outflows negative, Keen\'s lines computed, scored by the engine', () => {
  const r = run(base());
  assert.equal(r.outcome, 'statements', r.message);
  const st = r.statements;
  assert.equal(st.source, 'upload');
  assert.equal(st.income.revenue, 48e6);
  assert.equal(st.cashFlow.capitalExpenditure, -750e3);
  assert.equal(st.cashFlow.netDividendsPaid, -400e3);
  assert.equal(st.income.grossProfit, 9.6e6, 'gross profit = revenue - cost of revenue');
  assert.equal(st.balance.shortTermDebt, 2.1e6, 'short-term debt = the three printed parts');
  assert.equal(st.balance.totalDebt, 7.3e6, 'total debt = short-term + long-term');
  assert.equal(st.balance.cashAndShortTermInvestments, 2.2e6);
  assert.equal(st.cashFlow.freeCashFlow, 2.15e6, 'free cash flow = operating cash flow + capex');
  assert.match(st.sources.origin['income.revenue'], /^upload: as entered/);
  assert.equal(st.sources.origin['income.grossProfit'], `upload: computed, ${LINE_RULES.grossProfit.how}`);
  assert.equal(st.extraLines.propertyPlantEquipmentNet, 5.4e6);
  assert.deepEqual(st.prior.balance.totalAssets, 23e6);
  const s = score(st);
  assert.ok(s.total > 0 && s.total <= 100, `total ${s.total}`);
  assert.equal(s.coverage.pointsWithInput, 100);
});
test('units: the same statements in dollars and in thousands are the same upload', () => {
  const k = run(base()).statements, d = run(base({ answers: { units: 'dollars' }, factor: 1000 })).statements;
  for (const s of ['income', 'balance', 'cashFlow']) assert.deepEqual(d[s], k[s], s);
});
test('signs: a negative cost, outflow or balance line is refused with its line; losses may be negative', () => {
  const r = run(base({ lines: { 'cashFlow.capitalExpenditure': -750 } }));
  assert.equal(r.outcome, 'blocked');
  assert.deepEqual(r.blocked.map((c) => c.message), ['Purchases of property and equipment is negative: enter it as a positive figure (Keen treats it as an outflow).']);
  const loss = run(base({ lines: { 'income.netIncome': -900, 'income.incomeBeforeTax': -900, 'income.incomeTaxExpense': 0, 'balance.retainedEarnings': -1200 } }));
  assert.ok(!loss.blocked.some((c) => /negative/.test(c.message)), messages(loss).join(' | '));
});
test('statuses: a blank line needs None or Not provided; a figure with status None is refused', () => {
  const r = run(base({ lines: { 'balance.inventory': { value: null, status: null } } }));
  assert.deepEqual(messages(r), ['Choose None or Not provided for Inventory.']);
  const r2 = run(base({ lines: { 'balance.inventory': { value: 6100, status: STATUS.none } } }));
  assert.deepEqual(messages(r2), ['Inventory: a figure is entered, but the status says none.']);
});
test('not provided: the line is missing ("not provided in the upload"), its ratio scores 0, the score shows it', () => {
  const r = run(base({ lines: { 'income.interestExpense': { value: null, status: STATUS.notProvided } } }));
  assert.equal(r.outcome, 'statements', r.message);
  assert.equal(r.statements.sources.fields['income.interestExpense'], 'missing: not provided in the upload');
  const s = score(r.statements);
  assert.equal(s.scores.ebitdaToInterest.state, 'missing');
  assert.equal(s.scores.ebitdaToInterest.score, 0);
});
test('none: no inventory is not applicable, as on the SEC path', () => {
  const r = run(base({ lines: { 'balance.inventory': { value: null, status: STATUS.none } } }));
  assert.equal(r.outcome, 'statements', r.message);
  assert.equal(r.statements.balance.inventory, null);
  assert.equal(r.statements.sources.fields['balance.inventory'], undefined);
});
test('US GAAP and USD only (question 4): tax-basis statements and another currency are refused with the stated reason', () => {
  const tax = run(base({ answers: { framework: 'tax basis' } }));
  assert.equal(tax.outcome, 'refused');
  assert.equal(tax.message, 'Keen scores US GAAP statements in US dollars only: tax basis is not supported.');
  assert.equal(run(base({ answers: { framework: 'cash basis' } })).outcome, 'refused');
  assert.equal(run(base({ answers: { currency: 'CAD' } })).message, 'Keen scores US GAAP statements in US dollars only: CAD is not supported.');
});
test('banks are refused: by the deposits answer, by the industry choice, and by the deposit and loan lines (the SEC rule)', () => {
  const msg = 'Keen does not score banks: their credit risk needs other ratios (capital, reserves, deposits).';
  for (const r of [run(base({ answers: { takesDeposits: true } })), run(base({ answers: { industry: { choice: 'bank' } } })), run(base({ lines: { 'bank.deposits': 6000, 'bank.loans': 9000 } }))]) {
    assert.equal(r.outcome, 'refused');
    assert.equal(r.refusal.code, 'bank');
    assert.equal(r.message, msg);
  }
  assert.equal(run(base({ lines: { 'bank.deposits': 600, 'bank.loans': 900 } })).outcome, 'statements', 'below the shares: not a bank');
  assert.equal(bankTest({ deposits: 25, loans: 10, totalLiabilities: 100, totalAssets: 100 }, BANK).bank, true);
  assert.equal(bankTest({ deposits: 24, loans: 10, totalLiabilities: 100, totalAssets: 100 }, BANK).bank, false);
});
test('required answers (question 6): bankruptcy filing and going-concern doubt must be answered', () => {
  const r = run(base({ answers: { goingConcern: null } }));
  assert.equal(r.outcome, 'blocked');
  assert.match(r.message, /^Answer "Do the statements or the auditor's report state substantial doubt/);
  const b = run(base({ answers: { bankruptcy: { filed: true } } }));
  assert.match(b.message, /^Answer "Has the company filed for bankruptcy/, 'a filing needs its date');
  assert.equal(run(base({ answers: { basis: null } })).message, 'Answer the statement basis (audited, reviewed, compiled or management accounts) before scoring.');
});
test('declared events: a bankruptcy filing applies the bankruptcy ceiling; declared going-concern doubt caps the score at 24 (revision 103), "unknown" applies no cap', () => {
  const r = run(base({ answers: { bankruptcy: { filed: true, date: '2025-11-02' } } }));
  assert.equal(r.outcome, 'statements', r.message);
  assert.deepEqual(r.statements.bankruptcyFiled, { date: '2025-11-02', declared: true, by: 'a.member' });
  assert.ok(score(r.statements).ruleEffects.ceilings.applied.some((c) => c.id === 'bankruptcy' && c.cap === 10));
  const g = run(base({ answers: { goingConcern: { stated: true } } }));
  assert.deepEqual(g.statements.goingConcern, { checked: true, stated: true, declared: true, by: 'a.member' });
  assert.equal(score(g.statements).total, Math.min(24, score(run(base()).statements).total), 'revision 103: at most 24');
  assert.equal(score(g.statements).ruleEffects.goingConcernCap.ceiling, 24);
  const u = run(base({ answers: { goingConcern: { unknown: true } } }));
  assert.equal(score(u.statements).total, score(run(base()).statements).total, 'unknown: no cap (shown as not checked)');
});
test('the balance sheet must balance (blocking); a gap in lines the template does not ask for is flagged, as on the SEC path', () => {
  const r = run(base({ lines: { 'balance.totalLiabilities': 12900, 'balance.totalLiabilitiesAndEquity': { value: null, status: STATUS.none } } }));
  assert.equal(r.outcome, 'blocked');
  assert.deepEqual(r.blocked.map((c) => c.message), ['The balance sheet does not balance: total assets $24,500,000, liabilities + equity $23,500,000 (difference $1,000,000). Check total liabilities and equity.']);
  const f = run(base({ lines: { 'balance.totalLiabilities': 12900 } }));
  assert.equal(f.outcome, 'statements', 'the printed total liabilities and equity matches total assets');
  assert.match(f.flagged[0].message, /^Data check failed: liabilities \+ equity is \$23,500,000, the printed total liabilities and equity \$24,500,000: \$1,000,000 sits in lines the template does not ask for/);
  const t = run(base({ lines: { 'balance.totalLiabilities': 12900, 'balance.temporaryEquity': 1000, 'balance.totalLiabilitiesAndEquity': { value: null, status: STATUS.none } } }));
  assert.equal(t.outcome, 'statements', 'temporary equity entered: it balances');
});
test('total liabilities not printed: computed from the printed total liabilities and equity', () => {
  const r = run(base({ lines: { 'balance.totalLiabilities': { value: null, status: STATUS.none } } }));
  assert.equal(r.outcome, 'statements', r.message);
  assert.equal(r.statements.balance.totalLiabilities, 13.9e6);
  assert.equal(r.statements.sources.origin['balance.totalLiabilities'], 'upload: computed, total liabilities and equity - total equity');
});
test('periods: a short fiscal year and a prior year-end that is not one year earlier are refused', () => {
  assert.equal(run(base({ answers: { fiscalYearStart: '2025-03-01' } })).message, 'The fiscal year runs 306 days; Keen scores full years only (350-380 days).');
  assert.equal(run(base({ answers: { priorYearEnd: '2025-06-30' } })).message, 'The statements cover different periods: the balance sheet at 2025-12-31, the prior column at 2025-06-30 (184 days apart; one fiscal year expected).');
  assert.equal(run(base({ earlierYears: [{ periodEnd: '2024-12-31', revenue: 40000, operatingIncome: 2000, operatingCashFlow: 1800 }], answers: { yearsOfAccounts: 3 } })).message,
    'An earlier year ends 2024-12-31, not before the prior year-end (2024-12-31).');
});
test('units and scale: the scale-mismatch check and revenue under $10,000 ask the user to confirm the units; never blocking unless answered no', () => {
  const s = run(base({ lines: { 'balance.totalAssets': 20, 'balance.totalLiabilitiesAndEquity': 20, 'balance.totalLiabilities': 9.4, 'balance.totalStockholdersEquity': 10.6, 'balance.totalEquity': 10.6 } }));
  assert.equal(s.outcome, 'needsConfirmation', messages(s).join(' | '));
  assert.ok(!s.blocked.some((c) => c.id.startsWith('units.')), 'the units check does not block');
  assert.deepEqual(s.confirm.map((c) => [c.id, c.answer]), [['units.scale', 'unitsConfirmed']]);
  assert.equal(s.message, 'Your balance sheet totals $20,000 against revenue of $48,000,000: are these figures in thousands of dollars?');
  const u = run(base({ answers: { units: 'dollars' }, factor: 0.0001 }));
  assert.equal(u.outcome, 'needsConfirmation');
  assert.ok(u.confirm.some((c) => c.question === 'Your revenue reads as $5: are these figures in dollars?'), u.confirm.map((c) => c.question).join(' | '));
  const no = run(base({ answers: { units: 'dollars', unitsConfirmed: false }, factor: 0.0001 }));
  assert.equal(no.outcome, 'blocked');
  assert.ok(no.blocked.some((c) => c.message === 'revenue reads as $5, and the figures are not in dollars: correct the units (dollars, thousands, millions), then score again.'), messages(no).join(' | '));
  assert.equal(run(base({ answers: { unitsConfirmed: 'yes' } })).message, 'Answer yes or no to the units question.');
});
// A Bravo-like company (#162: Bravo Multinational FY2017 prints total assets of $474 against revenue of $1,815,978, a real
// company with almost no assets): one year, in dollars, synthetic figures around those two printed totals
function bravoLike(answers = {}) {
  const none = { value: null, status: STATUS.none };
  const t = base({ answers: { units: 'dollars', yearsOfAccounts: 1, priorYearEnd: null, ...answers }, lines: {
    'income.revenue': 1815978, 'income.costOfRevenue': 1500000, 'income.operatingIncome': -200000, 'income.netIncome': -250000, 'income.interestExpense': 50000,
    'income.incomeTaxExpense': 0, 'income.incomeBeforeTax': -250000,
    'balance.cashAndCashEquivalents': 474, 'balance.shortTermInvestments': none, 'balance.netReceivables': none, 'balance.inventory': none,
    'balance.totalCurrentAssets': 474, 'balance.totalAssets': 474, 'balance.accountPayables': 300000, 'balance.totalCurrentLiabilities': 900000,
    'balance.longTermDebt': none, 'balance.totalLiabilities': 900000, 'balance.totalStockholdersEquity': -899526, 'balance.totalEquity': -899526,
    'balance.retainedEarnings': -2000000,
    'cashFlow.operatingCashFlow': -100000, 'cashFlow.capitalExpenditure': none, 'cashFlow.depreciationAndAmortization': none, 'cashFlow.netDividendsPaid': none,
    'balance.shortTermBorrowings': 400000, 'balance.currentPortionOfLongTermDebt': none, 'balance.currentFinanceLeaseLiabilities': none,
    'balance.totalLiabilitiesAndEquity': 474, 'fixedAssets.propertyPlantEquipmentNet': none, 'fixedAssets.depreciation': none
  } });
  t.prior = {};
  return t;
}
test('a Bravo-like company: asked to confirm the units, never blocked; confirmed, scored with the answer recorded and the high flag', () => {
  const ask = run(bravoLike());
  assert.equal(ask.outcome, 'needsConfirmation', messages(ask).join(' | '));
  assert.equal(ask.message, 'Your balance sheet totals $474 against revenue of $1,815,978: are these figures in dollars?');
  assert.deepEqual(ask.blocked, []);
  const yes = run(bravoLike({ unitsConfirmed: true }));
  assert.equal(yes.outcome, 'statements', messages(yes).join(' | '));
  const c = yes.flagged.find((x) => x.id === 'units.scale');
  assert.ok(c && c.highFlag, 'the high flag stays');
  assert.equal(c.message, 'Data check failed: the balance sheet and income statement are at different scales (total assets $474 against revenue $1,815,978, below 0.001 x revenue); the units were confirmed as dollars.');
  assert.deepEqual(yes.statements.upload.unitsConfirmed, { confirmed: true, units: 'dollars', by: 'a.member' });
  const s = score(yes.statements);
  assert.ok(Number.isFinite(s.total), 'scored');
  const no = run(bravoLike({ unitsConfirmed: false }));
  assert.equal(no.outcome, 'blocked');
  assert.match(no.message, /and the figures are not in dollars: correct the units/);
  // a company whose units pass is never asked, and records no answer
  assert.equal(run(base()).statements.upload.unitsConfirmed, undefined);
});
test('a Macquarie-like fund: total assets printed as nil after its liquidation is a units question too, not a block', () => {
  const t = bravoLike();
  for (const k of ['balance.cashAndCashEquivalents', 'balance.totalCurrentAssets', 'balance.totalAssets', 'balance.totalLiabilitiesAndEquity']) t.current[k] = { value: 0, status: STATUS.value };
  for (const [k, v] of [['balance.totalLiabilities', 0], ['balance.totalStockholdersEquity', 0], ['balance.totalEquity', 0], ['balance.accountPayables', 0], ['balance.totalCurrentLiabilities', 0], ['balance.shortTermBorrowings', 0]]) t.current[k] = { value: v, status: STATUS.value };
  const r = run(t);
  assert.equal(r.outcome, 'needsConfirmation', messages(r).join(' | '));
  assert.equal(r.message, 'Your balance sheet totals $0 against revenue of $1,815,978: are these figures in dollars?');
});
test('the net-income check: income before tax - tax + discontinued operations - the noncontrolling interest\'s share; flagged when it does not add up', () => {
  // the synthetic company: 2,680 - 630 = 2,050 = net income
  const ok = run(base());
  assert.ok(!ok.flagged.some((c) => c.id === 'subtotal.netIncome'), messages(ok).join(' | '));
  const lines = { 'income.netIncome': 1730, 'income.equityMethodIncome': -100, 'income.discontinuedOperations': -300, 'income.netIncomeToNoncontrolling': -80 };
  assert.ok(!run(base({ lines })).flagged.some((c) => c.id === 'subtotal.netIncome'), '2,050 - 100 - 300 + 80 = 1,730');
  assert.ok(!run(base({ lines: { 'income.netIncome': 1830 } })).flagged.some((c) => c.id === 'subtotal.netIncome'), 'within 0.5% of revenue: passes, as on the SEC path');
  const off = run(base({ lines: { 'income.netIncome': 1500 } }));
  assert.equal(off.outcome, 'statements', 'flagged, never blocking');
  assert.equal(off.flagged.find((c) => c.id === 'subtotal.netIncome').message,
    "Data check failed: net income $1,500,000 against income before tax - tax + equity-method income + discontinued operations - the noncontrolling interest's share, $2,050,000 (off by $550,000). Correct the figure, or confirm it is as printed.");
  assert.equal(score(run(base({ lines })).statements).total, score(run(base({ lines: { 'income.netIncome': 1730 } })).statements).total, 'the three lines are non-scoring');
});
test('subtotal checks are flagged, not blocking', () => {
  const r = run(base({ lines: { 'balance.netReceivables': 17400, 'balance.inventory': 6100 } }));
  assert.equal(r.outcome, 'statements');
  assert.ok(r.flagged.length && r.flagged.every((c) => c.severity === 'flagged' && /^Data check failed: /.test(c.message)), messages(r).join(' | '));
});
test('no cash-flow statement: no score in release 1, with its message; operating cash flow not provided: the line to add', () => {
  const r = run(base({ answers: { hasCashFlowStatement: false } }));
  assert.equal(r.outcome, 'notScorable');
  assert.equal(r.message, 'Not enough data to score: add the cash-flow statement.');
  assert.equal(r.message, NOT_SCORABLE.noCashFlowStatement);
  const o = run(base({ lines: { 'cashFlow.operatingCashFlow': { value: null, status: STATUS.notProvided } } }));
  assert.equal(o.message, 'Not enough data to score: add Net cash from operating activities.');
});
test('capex as given: the fixed-asset note\'s additions when the cash-flow statement has no purchases line; else D&A, approximate', () => {
  const a = run(base({ lines: { 'cashFlow.capitalExpenditure': { value: null, status: STATUS.none }, 'fixedAssets.additionsToFixedAssets': 820 } }));
  assert.equal(a.statements.cashFlow.capitalExpenditure, -820e3);
  assert.match(a.statements.sources.origin['cashFlow.capitalExpenditure'], /additions to fixed assets/);
  assert.equal(a.statements.cashFlow.freeCashFlow, 2.08e6);
  const d = run(base({ lines: { 'cashFlow.capitalExpenditure': { value: null, status: STATUS.none } } }));
  assert.equal(d.statements.cashFlow.capitalExpenditure, null, 'no derived capex in release 1 (question 2)');
  assert.equal(d.statements.cashFlow.freeCashFlow, 2.29e6, 'operating cash flow - D&A');
  assert.equal(d.statements.sources.fields['cashFlow.freeCashFlow'], LINE_RULES.freeCashFlowFromDA.stamp);
});
test('operating income not printed: pre-tax income + interest expense, approximate (the SEC rule)', () => {
  const r = run(base({ lines: { 'income.operatingIncome': { value: null, status: STATUS.none } } }));
  assert.equal(r.statements.income.operatingIncome, 3.1e6);
  assert.equal(r.statements.sources.fields['income.operatingIncome'], LINE_RULES.operatingIncomeApprox.stamp);
});
test('short-term debt parts: a part not provided leaves short-term debt not provided', () => {
  const r = run(base({ lines: { 'balance.currentFinanceLeaseLiabilities': { value: null, status: STATUS.notProvided } } }));
  assert.equal(r.statements.balance.shortTermDebt, null);
  assert.equal(r.statements.sources.fields['balance.shortTermDebt'], 'missing: not provided in the upload');
});
test('years of accounts: more years than uploaded and a young company score the same (the profit ceilings hold); only the message differs', () => {
  const young = run(base({ answers: { yearsOfAccounts: 2 } })), more = run(base({ answers: { yearsOfAccounts: 12 } })), founded = run(base({ answers: { yearsOfAccounts: undefined, yearFounded: 2009 } }));
  assert.equal(young.statements.upload.moreYearsExist, false);
  assert.equal(more.statements.upload.moreYearsExist, true);
  assert.equal(founded.statements.upload.yearsOfAccounts, 17);
  const a = score(young.statements), b = score(more.statements);
  assert.equal(a.total, b.total);
  assert.deepEqual(a.ruleEffects.ceilings.applied.map((c) => [c.id, c.cap]), b.ruleEffects.ceilings.applied.map((c) => [c.id, c.cap]));
  assert.ok(a.ruleEffects.ceilings.applied.some((c) => c.id === 'profit85'), 'two years on file: the 85+ ceiling holds');
  assert.deepEqual(young.statements.history, [{ periodEnd: '2024-12-31', operatingIncome: 2.8e6, operatingCashFlow: 2.5e6, revenue: 45.5e6 }]);
  assert.equal(run(base({ answers: { yearsOfAccounts: 1 } })).message, 'The company has 1 year of accounts, but 2 are uploaded: check the answer.');
});
test('earlier years: the history newest first; three years with profits and cash lift the 85+ ceiling', () => {
  const r = run(base({ answers: { yearsOfAccounts: 3 }, earlierYears: [{ periodEnd: '2023-12-31', revenue: 43000, operatingIncome: 2500, operatingCashFlow: 2200 }] }));
  assert.deepEqual(r.statements.history.map((y) => y.periodEnd), ['2024-12-31', '2023-12-31']);
  assert.ok(!score(r.statements).ruleEffects.ceilings.applied.some((c) => c.id === 'profit85'));
});
test('the industry: a choice from sic.js\'s rows or a SIC code, recorded as chosen by the user; no unknown choice', () => {
  const r = run(base());
  assert.deepEqual([r.statements.profile.sector, r.statements.profile.industry], ['Industrials', 'Industrial - Distribution']);
  assert.equal(r.statements.profile.classification.label, 'chosen by a.member: Industrial - Distribution');
  assert.equal(detectIndustry(r.statements.profile.sector, r.statements.profile.industry), 'Industrials_Wholesale');
  const sic = run(base({ answers: { industry: { sic: '7372' } } }));
  assert.equal(sic.statements.profile.classification.label, 'chosen by a.member: SIC 7372');
  assert.equal(detectIndustry(sic.statements.profile.sector, sic.statements.profile.industry), 'Technology');
  assert.match(run(base({ answers: { industry: { choice: 'not-a-choice' } } })).message, /^Answer the industry before scoring/);
  assert.ok(INDUSTRY_CHOICES.find((c) => c.id === 'services').interim);
  assert.equal(classifyFromChoice({ choice: 'bank' }).classification.refused, 'bank');
});
test('revision 47: refused by the code file for the sub-sector, NAICS or SIC code entered (the SEC path\'s refusals); a code not listed needs a classification', () => {
  const reit = run(base({ answers: { industry: { sic: '6798' } } }));
  assert.equal(reit.outcome, 'refused'); assert.equal(reit.refusal.code, 'not-covered');
  assert.equal(reit.message, 'Keen does not score this kind of company yet (Real estate owners & REITs, SIC 6798).');
  assert.equal(run(base({ answers: { industry: { sic: '6331' } } })).outcome, 'refused');
  assert.equal(run(base({ answers: { industry: { sic: '6411' } } })).outcome, 'refused', 'insurance agents and brokers (X2)');
  assert.equal(run(base({ answers: { industry: { sic: '6324' } } })).message, 'Keen does not score managed care for now (Managed care & health insurers, SIC 6324).');
  assert.equal(run(base({ answers: { industry: { naics: '524114' } } })).outcome, 'refused', 'managed care by NAICS');
  assert.equal(run(base({ answers: { industry: { choice: 'X3' } } })).refusal.code, 'not-covered');
  const unknown = run(base({ answers: { industry: { sic: '0500' } } }));
  assert.equal(unknown.refusal.code, 'classification-needed'); assert.match(unknown.message, /SIC 0500 is not in Keen's industry codes/);
  // scored: a sub-sector chosen, a NAICS code, a SIC code; the legacy choices of template version 2 still work, except the
  // excluded groups'
  for (const industry of [{ choice: 'F1' }, { naics: '722511' }, { sic: '5812' }]) assert.notEqual(run(base({ answers: { industry } })).outcome, 'refused', JSON.stringify(industry));
  assert.equal(run(base({ answers: { industry: { choice: 'financial-diversified' } } })).outcome, 'refused');
});
test('an out-of-date template and an unknown line are refused with their messages', () => {
  assert.equal(run({ ...base(), version: 'KEEN-UPLOAD-0' }).message, 'This template is out of date: download the current one.');
  const t = base(); t.current['balance.goodwill'] = { value: 1, status: STATUS.value };
  assert.equal(run(t).message, 'Unknown line balance.goodwill: use the current template.');
});
test('the minimum coverage: under 70 points with an input, no score, with the not-provided lines to add', () => {
  const np = { value: null, status: STATUS.notProvided };
  const r = run(base({ lines: { 'cashFlow.depreciationAndAmortization': np, 'income.interestExpense': np, 'balance.netReceivables': np, 'balance.totalCurrentLiabilities': np, 'balance.retainedEarnings': np, 'income.operatingIncome': np } }));
  assert.equal(r.outcome, 'statements', r.message);
  const s = score(r.statements), g = coverageGate(s, r.statements);
  assert.ok(s.coverage.pointsWithInput < UPLOAD_RULES.minimumCoverage, `coverage ${s.coverage.pointsWithInput}`);
  assert.equal(g.message, `Not enough data to score: add ${g.add.join(', ')} (${s.coverage.pointsWithInput} of 100 points have an input; at least 70 are needed).`);
  assert.equal(NOT_SCORABLE.coverage(56.3, []), 'Not enough data to score (56.3 of 100 points have an input; at least 70 are needed).');
  assert.equal(g.add.length, 6);
  assert.equal(coverageGate(score(run(base()).statements), run(base()).statements), null, 'full data: the score stands');
});
test('pass-through entities (question 7): tax distributions as dividends, no tax line None, members\' capital leaves retained earnings not provided', () => {
  assert.deepEqual(PASS_THROUGH, { taxDistributions: 'cashFlow.netDividendsPaid', noTaxLine: 'none', noRetainedEarningsSplit: 'notProvided' });
});
test('a blank SEC line: missing and a reviewed exception read as missing are Not provided; an exception read as absent is None', () => {
  assert.equal(notProvidedStamp('missing: inventory tagged in FY2024 (2024-12-31, InventoryNet), absent in FY2025 (2025-12-31)'), true);
  assert.equal(notProvidedStamp('exception: inventory under a company-specific tag, missing (10-K p. 52; reviewed 2026-10-14)'), true);
  assert.equal(notProvidedStamp('exception: cost line not comparable (CostOfRevenue 1 vs a data provider\'s 2; evidence; reviewed 2026-10-12)'), false);
  assert.equal(notProvidedStamp('exception: cost line not comparable (the evidence says missing lines; reviewed 2026-10-12)'), false, 'the evidence text is not read');
  assert.equal(notProvidedStamp(undefined), false);
  const st = { income: { revenue: 100 }, balance: {}, cashFlow: {}, period: { end: '2025-12-31' }, profile: {},
    sources: { origin: {}, fields: { 'income.costOfRevenue': 'exception: cost line not comparable (x; reviewed 2026-10-12)', 'balance.inventory': 'exception: inventory under a company-specific tag, missing (y; reviewed 2026-10-14)' } } };
  const t = templateFromStatements(st);
  assert.equal(t.current['income.costOfRevenue'].status, STATUS.none);
  assert.equal(t.current['balance.inventory'].status, STATUS.notProvided);
});
test('lineRules: a printed line always wins; ruleOfOrigin names the rule that computed a line', () => {
  const st = { income: { revenue: 10, costOfRevenue: 4, grossProfit: 7 }, balance: {}, cashFlow: {}, sources: { origin: {}, fields: {} } };
  applyLineRules(st);
  assert.equal(st.income.grossProfit, 7);
  assert.equal(ruleOfOrigin('income.grossProfit', 'SEC 10-K FY2025 (2025-12-31), revenue - cost of revenue'), LINE_RULES.grossProfit);
  assert.equal(ruleOfOrigin('income.grossProfit', 'SEC 10-K FY2025 (2025-12-31), tag GrossProfit'), null);
});
test('FILE_UPLOADS and FILE_PDF_READ are off unless set to on; the PDF reader needs uploads on', () => {
  assert.equal(uploadsEnabled({}), false);
  assert.equal(uploadsEnabled({ FILE_UPLOADS: 'true' }), false);
  assert.equal(uploadsEnabled({ FILE_UPLOADS: 'on' }), true);
  assert.equal(pdfReadEnabled({ FILE_PDF_READ: 'on' }), false);
  assert.equal(pdfReadEnabled({ FILE_UPLOADS: 'on', FILE_PDF_READ: 'on' }), true);
});
test('the adapter is pure: no clock, network or console', async () => {
  const fs = await import('node:fs');
  for (const f of ['upload-adapter.js', 'upload-checks.js', 'upload-template.js', 'lineRules.js']) {
    const src = fs.readFileSync(new URL(`./${f}`, import.meta.url), 'utf8').replace(/^\s*\/\/.*$/gm, '');
    assert.ok(!/new Date\(\)|Date\.now\(|fetch\(|console\./.test(src), f);
  }
});
out(`\n${passed} passed, ${failed} failed\n`);
if (failed) process.exit(1);
