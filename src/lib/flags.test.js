// Tests for flags.js (presentation only). Run: node src/lib/flags.test.js
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { calculateFullScore, detectIndustry, bandsFor, applyAdditionalData, applyAdditionalDebt, normalizeDebtItem, normalizeObligationItem } from '../../scoring-engine/index.js';
import { richCompany } from '../../scoring-engine/fixtures/rich-company.js';
import { BATCH_FIXTURES } from '../../scoring-engine/fixtures/batch-fixtures.js';
import { flagsFor, flagCounts } from './flags.js';
import { COMPLETE_INDUSTRY_BENCHMARKS, SUBSECTOR_BANDS, SUBSECTORS } from '../../scoring-engine/index.js';
import { industryOf } from '../../scoring-engine/classification.js';
import { ratioValueText } from './ratioFormat.js';
import { fromCompanyFacts } from '../../statements/sec-adapter.js';

console.log = console.warn = () => {};
const out = process.stdout.write.bind(process.stdout);
let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; out(`  ✓ ${name}\n`); }
  catch (e) { failed++; out(`  ✗ ${name}\n      ${String(e.message).split('\n').slice(0, 4).join('\n      ')}\n`); }
}
const score = (f) => calculateFullScore(structuredClone(f), detectIndustry(f.profile.sector, f.profile.industry));
const B = 1e9;

out('\nflags\n');
test('every flag names its rule, a level and (where points apply) the points involved', () => {
  for (const f of Object.values(BATCH_FIXTURES)) {
    for (const flag of flagsFor(score(f))) {
      assert.ok(['high', 'medium', 'low'].includes(flag.level));
      assert.ok(flag.rule && flag.title && flag.detail);
      if (flag.points) assert.match(flag.detail, /of [\d.]+ points$/);
    }
  }
});
test('a failed data check is a high flag naming the check and the field; the score itself is untouched', () => {
  const sc = score(BATCH_FIXTURES.CAT);
  const before = JSON.stringify(sc);
  const flags = flagsFor(sc, { dataChecks: { failed: [{ check: 'identity', name: 'cash + STI = its parts', field: 'balance.cashAndShortTermInvestments', detail: '13,872M vs 10,270M' }], flagged: [] } });
  assert.equal(flags[0].level, 'high');
  assert.equal(flags[0].title, 'Data check failed: cash + STI = its parts');
  assert.match(flags[0].detail, /^cashAndShortTermInvestments: 13,872M vs 10,270M/);
  assert.equal(JSON.stringify(sc), before);
  assert.ok(!flagsFor(sc, { dataChecks: { failed: [], flagged: [] } }).some((f) => f.rule === 'Data check'));
  assert.equal(flagsFor(sc, { dataChecks: { error: 'data checks could not run: x', failed: [], flagged: [] } })[0].title, 'Data checks could not run');
  const noted = flagsFor(sc, { dataChecks: { failed: [], flagged: [], notes: [{ name: 'cost of revenue <= revenue x 1.5', note: 'negative gross margin, as filed' }] } });
  assert.ok(noted.some((f) => f.level === 'low' && f.title === 'Negative gross margin, as filed'));
});
test('payment data (rules 3): a credit-related default cap is high and names its provisional rule; days beyond terms and disagreeing sources are facts, not flags', () => {
  const base = score(BATCH_FIXTURES.CAT);
  const o = (over) => ({ observedAt: '2026-10-01', dbt: 40, tradeLines: 5, source: 'Provider', level: 'third-party', default: null, ...over });
  const s = applyAdditionalData(base, [o(), o({ dbt: 5, level: 'signed-document', default: { creditorNotice: true, nature: 'credit' } })], { asOf: '2026-10-13' });
  const f = flagsFor(s);
  const cap = f.find((x) => x.rule.startsWith('Payment default'));
  assert.equal(cap.level, 'high');
  assert.match(cap.rule, /provisional/);
  assert.ok(!f.some((x) => x.rule.startsWith('Payment experience') || x.rule === 'Sources disagree'), 'no flag for days beyond terms or disagreement');
  assert.ok(s.ruleEffects.additionalData.payment.disagreement.length > 0, 'the disagreement is still recorded (a fact)');
  assert.equal(flagsFor(base).filter((x) => /Payment|Sources disagree/.test(x.rule)).length, 0, 'no payment flags without payment data');
});
test('presentation only: computing flags never changes the result', () => {
  const s = score(richCompany());
  const copy = structuredClone(s);
  flagsFor(s);
  assert.deepEqual(s, copy);
});
test('a missing input is medium and names its 0 points', () => {
  const f = richCompany(); delete f.income.interestExpense;
  const flag = flagsFor(score(f)).find((x) => x.title === 'EBITDA to interest missing');
  assert.equal(flag.level, 'medium'); assert.equal(flag.rule, 'Missing input'); assert.match(flag.detail, /0 of 5.5 points$/);   // 5.74 x 35.81 / 37.4 since revision 36
});
test('a ratio past its poor point is medium (owner\'s review 2026-10-17: not measured, its points already in the score), with the industry poor point and its points', () => {
  const f = richCompany({ balance: { totalCurrentAssets: 3 * B } });   // current ratio far below poor
  const flags = flagsFor(score(f));
  const group = flags.find((x) => x.rule === 'Past the poor point');
  const item = group.items ? group.items.find((x) => x.title.startsWith('Current ratio')) : group;
  assert.equal(group.level, 'medium'); assert.match(item.detail, /poor point \(.+\); 0 of 5.57 points$/);   // 6.1875 x 37.92 / 39.6 (revision 36) = 5.93, less its share of payable days' 2.5 points (revision 114), shown to two decimals
});
test('two or more ratios past poor are one grouped medium flag, after the single medium flags', () => {
  const f = richCompany({ balance: { totalCurrentAssets: 3 * B, cashAndCashEquivalents: 0.1 * B, shortTermInvestments: 0 } });   // current ratio, quick ratio and cash / assets past poor
  const flags = flagsFor(score(f));
  const groups = flags.filter((x) => x.rule === 'Past the poor point');
  assert.equal(groups.length, 1); assert.ok(groups[0].items.length >= 2);
  assert.equal(groups[0].title, `${groups[0].items.length} ratios past the poor point`);
  assert.match(groups[0].detail, /points$/);
  const mediums = flags.filter((x) => x.level === 'medium');
  assert.ok(mediums.includes(groups[0]) && mediums.filter((x) => !x.items).every((x) => mediums.indexOf(x) < mediums.indexOf(groups[0])), 'the group comes after the single medium flags');
});
test('under 80 points with an input, the missing ratios are listed inside the incomplete-data flag, not one flag each', () => {
  const snap = JSON.parse(fs.readFileSync(new URL('../data/statementsSnapshot.json', import.meta.url), 'utf8'));
  for (const x of Object.values(snap.companies)) {
    if (!x.statements) continue;
    const sc = score(x.statements); const fl = flagsFor(sc);
    const missing = Object.values(sc.scores).filter((r) => r?.state === 'missing').length;
    const inc = fl.find((f) => f.rule === 'Incomplete data');
    if (inc) { assert.equal(fl.filter((f) => f.rule === 'Missing input').length, 0); if (missing) { assert.ok(inc.items.length >= 1 && /Missing: /.test(inc.detail)); } }
  }
  const f = richCompany();   // operating income, interest, D&A and debt blank: under 80 points with an input
  for (const k of ['operatingIncome', 'interestExpense', 'depreciationAndAmortization']) f.income[k] = null;
  f.balance.totalDebt = null; f.balance.shortTermDebt = null;
  const sc = score(f); const fl = flagsFor(sc);
  assert.ok(sc.coverage.pointsWithInput < 80);
  const inc = fl.find((x) => x.rule === 'Incomplete data');
  assert.equal(fl.filter((x) => x.rule === 'Missing input').length, 0, 'no separate missing flags');
  assert.equal(inc.items.length, Object.values(sc.scores).filter((r) => r?.state === 'missing').length);
  assert.match(inc.detail, /Missing: 12-month liquidity coverage \(11\.85\)/);   // 12.375 x 37.92 / 39.6 since revision 36
  const one = richCompany(); one.income.interestExpense = null;   // one ratio missing, coverage above 80: its own flag
  const fl1 = flagsFor(score(one));
  if (fl1.some((x) => x.rule === 'Missing input')) assert.ok(!fl1.some((x) => x.rule === 'Incomplete data'));
});
test('an approximate operating income is one medium flag over the ratios that read it', () => {
  const f = richCompany(); f.sources = { fields: { 'income.operatingIncome': 'approximate: pre-tax income + interest expense (includes non-operating items)' } };
  const flags = flagsFor(score(f)).filter((x) => x.rule === 'Approximate input');
  assert.equal(flags.length, 1); assert.equal(flags[0].level, 'medium');
  assert.match(flags[0].detail, /Debt to EBITDA, EBITDA to interest\. Approximate; on past filings this changed the label in 3\.6% of cases; [\d.]+ of 17.03 points$/);   // revision 115: the operating margin is information (17.95 with it)
});
test('a data exception is low and points to the Data sources tab; the coverage estimate is a flag only from another source (owner, 2026-10-23)', () => {
  const f = richCompany(); delete f.income.costOfRevenue; f.sources = { fields: { 'income.costOfRevenue': 'exception: cost line not comparable (x)' } };
  const flags = flagsFor(score(f));
  const ex = flags.find((x) => x.rule === 'Data exception');
  assert.equal(ex.level, 'low'); assert.match(ex.title, /cost line not comparable/);
  assert.equal(flags.find((x) => x.rule === 'Estimate'), undefined, 'the usual estimate is explained with the coverage, not flagged');
  const c = richCompany(); c.sources = { fields: { 'cashFlow.operatingCashFlow': 'corrected' } };
  const est = flagsFor(score(c)).find((x) => x.rule === 'Estimate');
  assert.equal(est.level, 'low'); assert.match(est.detail, /is corrected, not last fiscal year's as filed/);
});
test('negative equity with a net loss or negative operating cash flow is one medium flag showing the three figures (revision 115: ROE is information)', () => {
  const find = (f) => flagsFor(score(f)).find((x) => x.rule === 'Negative equity');
  const loss = richCompany({ balance: { totalStockholdersEquity: -2 * B }, income: { netIncome: -1 * B } });
  const flag = find(loss);
  assert.equal(flag.level, 'medium');
  assert.equal(flag.title, 'Negative equity with a net loss or negative operating cash flow');
  assert.match(flag.detail, /^Equity -\$2B, net income -\$1B, operating cash flow \$[\d.]+[MB]\. .*13\.0% of cases, against 1\.0% .*4\.8% against 0\.4% .*In the score it shows in liabilities \/ assets/);
  assert.equal(score(loss).scores.roe, undefined, 'revision 115: ROE is information');
  assert.equal(find(richCompany({ balance: { totalStockholdersEquity: -2 * B } })), undefined, 'negative equity with net income and operating cash flow > 0 (MCD-like): no flag');
  assert.equal(find(richCompany({ income: { netIncome: -1 * B } })), undefined, 'positive equity: no flag');
  assert.ok(find(richCompany({ balance: { totalStockholdersEquity: -2 * B }, cashFlow: { operatingCashFlow: -0.5 * B } })), 'negative operating cash flow alone');
});
test('additional debt: the guarantee exposure is a fact, no flag (decided 2026-10-15); entered debt and obligations are low flags with their amounts', () => {
  const f = applyAdditionalDebt(richCompany(), [normalizeDebtItem({ type: 'guaranteeExposure', amount: 3 * B }), normalizeDebtItem({ type: 'supplierFinance', amount: 1 * B }),
    normalizeDebtItem({ type: 'other', amount: 2 * B }), normalizeObligationItem({ type: 'settlement', amount: 0.5 * B })]).financials;
  const flags = flagsFor(score(f));
  assert.equal(flags.find((x) => x.rule === 'Guarantee exposure'), undefined, 'no flag');
  assert.equal(score(f).information.guaranteeExposure.value, 3 * B, 'shown as a fact on the result');
  assert.deepEqual(flags.filter((x) => x.rule === 'Additional debt').map((x) => [x.level, x.title]), [
    ['low', 'Supplier finance moved from payables to debt: $1B'], ['low', 'Debt not on the balance sheet entered: $2B'], ['low', '12-month obligations entered: $500M']]);
  assert.equal(flagsFor(score(richCompany())).filter((x) => /Guarantee|Additional debt/.test(x.rule)).length, 0);
});
test('revision 25: under 80 of 100 points with an input, one medium flag about incomplete data (display only)', () => {
  const f = richCompany(); delete f.income.netIncome; delete f.cashFlow.operatingCashFlow; f.cashFlow.freeCashFlow = undefined;
  const sc = score(f);
  const flag = flagsFor(sc).find((x) => x.rule === 'Incomplete data');
  if (sc.coverage.pointsWithInput < 80) {
    assert.equal(flag.level, 'medium');
    assert.match(flag.title, /^Only [\d.]+ of 100 points had an input$/);
    assert.match(flag.detail, /not that the company is weak/); assert.match(flag.detail, /Fill in the missing figures/);
  } else assert.equal(flag, undefined);
  assert.equal(flagsFor(score(richCompany())).find((x) => x.rule === 'Incomplete data'), undefined, 'full coverage: no flag');
  const g = richCompany(); for (const k of ['totalCurrentAssets', 'totalCurrentLiabilities', 'cashAndCashEquivalents']) delete g.balance[k]; delete g.income.netIncome;
  const sg = score(g);
  assert.ok(sg.coverage.pointsWithInput < 80, `fixture under 80: ${sg.coverage.pointsWithInput}`);
  assert.ok(flagsFor(sg).some((x) => x.rule === 'Incomplete data' && x.level === 'medium'));
});
test('revision 26: the negative-equity cap is a high flag when it lowers the score, naming the cap and the measured rates; no duplicate medium flag', () => {
  const rev = richCompany().income.revenue;
  const f = richCompany({ balance: { totalStockholdersEquity: -5 * B, totalEquity: -5 * B }, income: { netIncome: -0.2 * rev } });   // about -10% of total assets
  const fl = flagsFor(score(f));
  const cap = fl.find((x) => x.rule === 'Negative equity cap');
  assert.equal(cap.level, 'high'); assert.equal(cap.title, 'Negative equity with large losses: score at most 40');
  assert.match(cap.detail, /net margin of -20\.0% \(-10% or worse\) cap the score at 40.*6\.4% of cases.*0\.9% with positive equity.*\(\d+ -> 40\)$/);
  assert.ok(!fl.some((x) => x.rule === 'Negative equity'), 'the medium negative-equity flag is not repeated');
  // revision 45: on the ramp (equity 0, halfway) the flag names the share of assets and the ramp
  const g = richCompany({ balance: { totalStockholdersEquity: 0, totalEquity: 0 }, income: { netIncome: -0.2 * rev } });
  const half = flagsFor(score(g)).find((x) => x.rule === 'Negative equity cap');
  assert.ok(half, 'lowered at 70'); assert.match(half.detail, /equity of 0\.0% of total assets.*cap the score at 70 \(40 at -2% of total assets or less, none from \+2%\)/);
});
test('revision 27: cash interest paid standing in for interest expense is its own medium flag (KFRC)', () => {
  const f = JSON.parse(fs.readFileSync(new URL('../../statements/fixtures/rev27/KFRC.json', import.meta.url), 'utf8'));
  const st = fromCompanyFacts(f.companyfacts, { submissions: f.submissions, ticker: 'KFRC', fetchedAt: '2026-10-17T00:00:00.000Z', faceTags: f.faceTags });
  const flag = flagsFor(score(st)).find((x) => x.rule === 'Approximate input' && /interest/i.test(x.title));
  assert.equal(flag.title, 'Interest paid used for interest expense'); assert.equal(flag.level, 'medium');
  assert.match(flag.detail, /cash interest paid \(cash flow statement\) stands in/);
});
test('revision 37: interest incurred standing in for interest expense is its own medium flag (KBH)', () => {
  const g = JSON.parse(fs.readFileSync(new URL('../../statements/fixtures/gold-extended/KBH.json', import.meta.url), 'utf8'));
  const st = fromCompanyFacts(g.companyfacts, { submissions: g.submissions, ticker: 'KBH', fetchedAt: '2026-10-12T00:00:00.000Z', faceTags: g.faceTags });
  const flag = flagsFor(score(st)).find((x) => x.rule === 'Approximate input' && /interest/i.test(x.title));
  assert.equal(flag.title, 'Interest incurred used for interest expense'); assert.equal(flag.level, 'medium');
});
test('revision 34: free cash flow from operating cash flow - D&A (capex not filed) is its own medium flag (ABNB)', () => {
  const f = richCompany();
  f.cashFlow.capitalExpenditure = null;
  f.cashFlow.freeCashFlow = f.cashFlow.operatingCashFlow - f.cashFlow.depreciationAndAmortization;
  f.sources = { ...(f.sources || {}), fields: { ...(f.sources?.fields || {}), 'cashFlow.freeCashFlow': 'approximate: operating cash flow - D&A (capital expenditure not filed; D&A as maintenance capex)' } };
  const flag = flagsFor(score(f)).find((x) => x.title === 'Free cash flow is approximate');
  assert.ok(flag, 'flag shown'); assert.equal(flag.level, 'medium'); assert.equal(flag.rule, 'Approximate input');
  assert.match(flag.detail, /^D&A used in place of capex: actual capex is usually higher\. Capital expenditure is not filed: operating cash flow - D&A stands in.*used by Free cash flow to debt/);   // owner, 2026-10-21: the capex note first
  assert.ok(!flagsFor(score(richCompany())).some((x) => x.title === 'Free cash flow is approximate'), 'not shown when capex is filed');
});
test('external review round 1: each measured approximate-input flag states how often it changed the label on past filings', () => {
  const text = fs.readFileSync(new URL('./flags.js', import.meta.url), 'utf8');
  for (const k of ['operatingIncome', 'freeCashFlow', 'interestPaid', 'netInterest']) assert.match(text, new RegExp(`approxEffectText\\('${k}'\\)`), k);
  const f = richCompany();
  f.cashFlow.capitalExpenditure = null;
  f.cashFlow.freeCashFlow = f.cashFlow.operatingCashFlow - f.cashFlow.depreciationAndAmortization;
  f.sources = { ...(f.sources || {}), fields: { ...(f.sources?.fields || {}), 'cashFlow.freeCashFlow': 'approximate: operating cash flow - D&A (capital expenditure not filed; D&A as maintenance capex)' } };
  assert.match(flagsFor(score(f)).find((x) => x.title === 'Free cash flow is approximate').detail, /changed the label in 6\.2% of cases/);
});
test('external review round 2, A4: debt read as 0 with interest at or above 0.5% of revenue is a medium "Debt may not be read" flag', () => {
  const f = richCompany();
  f.balance.totalDebt = 0; f.balance.shortTermDebt = 0; f.balance.longTermDebt = 0;
  f.income.interestExpense = f.income.revenue * 0.01;
  const flag = flagsFor(score(f), { statements: f }).find((x) => x.title === 'Debt may not be read');
  assert.ok(flag); assert.equal(flag.level, 'medium'); assert.match(flag.detail, /Debt is read as 0, but interest expense is .* \(1\.0% of revenue\)/);
  f.income.interestExpense = f.income.revenue * 0.001;
  assert.ok(!flagsFor(score(f), { statements: f }).some((x) => x.title === 'Debt may not be read'), 'not below 0.5% of revenue');
});
test('the distress cap and EBITDA <= 0 are high; flags are ordered high, medium, low', () => {
  const flags = flagsFor(score(BATCH_FIXTURES.STRESS_BANKRUPT));
  // STRESS_BANKRUPT scores under its ceiling (25 since revision 25): still high, nothing lowered
  assert.ok(flags.some((x) => x.rule === 'Distress cap' && x.level === 'high' && /coverage 0\.06x sets the ceiling at 25; the score \(1[0-9]\) is already below it/.test(x.detail)));
  const over = structuredClone(BATCH_FIXTURES.STRESS_BANKRUPT); over.balance.retainedEarnings = over.balance.totalAssets;
  Object.assign(over.balance, { totalLiabilities: 0.3 * over.balance.totalAssets, totalStockholdersEquity: 0.7 * over.balance.totalAssets, totalEquity: 0.7 * over.balance.totalAssets });
  assert.ok(flagsFor(score(over)).some((x) => x.rule === 'Distress cap' && x.level === 'high' && /coverage 0\.06x sets the ceiling at 25 \(\d+ -> 25\)/.test(x.detail)));
  // revision 17: the same condition with coverage between 1.0x and 2.0x and a score under the ceiling is medium
  const lifted = flagsFor(score(BATCH_FIXTURES.ZERO_INT_NEG_EBITDA)).find((x) => x.rule === 'Distress cap');
  assert.equal(lifted.level, 'medium'); assert.match(lifted.title, /cap lifted by liquidity/); assert.match(lifted.detail, /ceiling at 57, above the score/);
  const eb = flags.find((x) => x.rule === 'EBITDA <= 0');
  assert.equal(eb.level, 'high');
  // revision 113: debt above cash, so cash covering debt earns nothing and the ratio scores 0; with cash above debt the flag
  // names the rule (below)
  assert.match(eb.detail, /^Debt to EBITDA is not meaningful with debt and EBITDA at or below zero, and scores 0(;|$)/, 'singular since revision 21 (one ratio)');
  const cashRich = structuredClone(BATCH_FIXTURES.STRESS_BANKRUPT); cashRich.balance.cashAndCashEquivalents = 3 * cashRich.balance.totalDebt;
  assert.match(flagsFor(score(cashRich)).find((x) => x.rule === 'EBITDA <= 0').detail, /^Debt to EBITDA is not meaningful with debt and EBITDA at or below zero; debt .* against cash .* is scored in Liquidity instead \(at a loss: cash covers debt\)/, 'revision 113 names the rule');
  // revision 23 / 38: no debt, so no EBITDA <= 0 flag about leverage
  const noDebt = structuredClone(BATCH_FIXTURES.STRESS_BANKRUPT);
  Object.assign(noDebt.balance, { totalDebt: 0, shortTermDebt: 0, longTermDebt: 0, netDebt: -(noDebt.balance.cashAndCashEquivalents ?? 0) });
  assert.ok(!flagsFor(score(noDebt)).some((x) => x.rule === 'EBITDA <= 0'), 'no debt: no Debt/EBITDA flag');
  // QA Q2 (BGSF): no debt, no interest and EBITDA <= 0: EBITDA/Interest is scored on EBITDA itself, never an
  // "EBITDA <= 0 ... with debt" flag; QA Q5: net debt / EBITDA reads "no debt", never a positive multiple
  const bgsf = structuredClone(noDebt); bgsf.income.interestExpense = 0;
  const sb = score(bgsf);
  assert.ok(!flagsFor(sb).some((x) => x.rule === 'EBITDA <= 0' || /with debt/.test(x.detail)), 'no "with debt" wording without debt');
  assert.equal(sb.information.netDebtToEBITDA.state, 'defined zero');
  assert.ok(sb.information.netDebtToEBITDA.value > 0, 'negative net debt over negative EBITDA');
  assert.equal(ratioValueText('netDebtToEBITDA', sb.information.netDebtToEBITDA), 'no debt');
  const order = flags.map((x) => ['high', 'medium', 'low'].indexOf(x.level));
  assert.deepEqual(order, [...order].sort((a, b) => a - b));
  const c = flagCounts(flags); assert.equal(c.high + c.medium + c.low, flags.length);
});
test('going-concern doubt stated in the 10-K is a high flag quoting the sentence and its section; the score is unchanged', () => {
  const sc = score(BATCH_FIXTURES.AAPL);
  const gc = { checked: true, stated: true, sentence: 'These conditions raise substantial doubt about its ability to continue as a going concern.', section: 'auditor', location: "auditor's report", document: 'x10k.htm' };
  const f = flagsFor(sc, { goingConcern: gc }).find((x) => x.rule === 'Going-concern doubt');
  assert.equal(f.level, 'high'); assert.equal(f.title, 'Going-concern doubt stated in the 10-K');
  assert.match(f.detail, /raise substantial doubt/); assert.match(f.detail, /auditor's report, x10k\.htm/);
  assert.equal(flagsFor(sc, { goingConcern: { ...gc, stated: false } }).some((x) => x.rule === 'Going-concern doubt'), false);
  assert.equal(flagsFor(sc).some((x) => x.rule === 'Going-concern doubt'), false);
});
test('the committed snapshot: every company yields well-formed flags (NEE: no missing input since its capex is read from its printed lines, FACE_LINES 2026-10-15; a low data-exception flag names it)', () => {
  const snap = JSON.parse(fs.readFileSync(new URL('../data/statementsSnapshot.json', import.meta.url), 'utf8'));
  for (const [t, x] of Object.entries(snap.companies)) {
    if (!x.statements) continue;
    const flags = flagsFor(score(x.statements));
    assert.ok(Array.isArray(flags), t);
  }
  const nee = flagsFor(score(snap.companies.NEE.statements));
  assert.deepEqual(nee.filter((x) => x.rule === 'Missing input'), []);
  assert.ok(nee.some((x) => x.rule === 'Data exception' && /capex|capital/i.test(x.title + x.detail)), 'the capex exception is shown');
});

test('a ratio past a shared band names no industry (QA Q26); an industry band names the industry in words', () => {
  const snap = JSON.parse(fs.readFileSync(new URL('../data/statementsSnapshot.json', import.meta.url), 'utf8'));
  const items = (fl) => fl.filter((x) => x.rule === 'Past the poor point').flatMap((g) => g.items || [g]);
  let shared = 0, own = 0;
  for (const x of Object.values(snap.companies)) {
    if (!x.statements) continue;
    const sc = score(x.statements);
    for (const it of items(flagsFor(sc))) {
      // revision 111: a pooled ratio on a sub-sector's own row (G1; U1 and U2) names the sub-sector instead
      const ownRow = /^(Liabilities to assets|Cash to assets) /.test(it.title) && SUBSECTOR_BANDS[sc.bandSubsector]?.[/^Cash/.test(it.title) ? 'cashToAssets' : 'liabilitiesToAssets'];
      if (ownRow) { own++; assert.match(it.detail, /^Past the .+ poor point \(.+\); /); assert.doesNotMatch(it.detail, /same in every industry/); }
      else if (/^(Liabilities to assets|Cash to assets|12-month liquidity coverage) /.test(it.title)) { shared++; assert.match(it.detail, /^Past the poor point \(.+\), the same in every industry; /); }
      else { own++; assert.doesNotMatch(it.detail, /_|\(also /, it.detail); }
    }
  }
  assert.ok(shared > 0 && own > 0, `both kinds seen (${shared} shared, ${own} own)`);
});

test('revision 28: a blank line the company very likely reports is a medium "not read from the filing" flag; partnerships have no retained earnings line', () => {
  const f = richCompany(); f.cashFlow.depreciationAndAmortization = null; f.balance.retainedEarnings = null;
  f.readingHints = { ppeNet: 0.2 * f.balance.totalAssets, partnership: false };
  const gaps = flagsFor(score(f), { statements: f }).filter((x) => x.rule === 'Reading gap');
  assert.deepEqual(gaps.map((x) => x.title).sort(), ['D&A not read from the filing', 'Retained earnings not read from the filing']);
  assert.ok(gaps.every((x) => x.level === 'medium' && /Adjustments tab$/.test(x.detail)));
  f.readingHints = { ppeNet: 0, partnership: true };
  assert.deepEqual(flagsFor(score(f), { statements: f }).filter((x) => x.rule === 'Reading gap'), [], 'no PP&E, a partnership: no gap');
  assert.deepEqual(flagsFor(score(f)).filter((x) => x.rule === 'Reading gap'), [], 'without the statements: no gap flag');
});

test('revision 29: debt / EBITDA past the industry\'s poor point is one medium "Leverage" flag with the value and the band, never also in the past-poor group', () => {
  const f = richCompany(); f.balance.totalDebt = 20 * f.balance.totalDebt; f.balance.longTermDebt = 20 * f.balance.longTermDebt;
  const sc = score(f), fl = flagsFor(sc);
  const lev = fl.filter((x) => x.rule === 'Leverage');
  assert.equal(lev.length, 1); assert.equal(lev[0].level, 'medium');
  assert.match(lev[0].title, /^Debt to EBITDA [\d.]+x, past poor for /);
  assert.match(lev[0].detail, /benchmarks: fair [\d.]+x, poor [\d.]+x; this is [\d.]+x the poor point/);
  // external review round 2, drift: the leverage ceiling exists since revision 36, so the flag names it and never says "not a cap"
  assert.match(lev[0].detail, /the leverage ceiling, shown as a rule line/); assert.doesNotMatch(lev[0].detail, /not a cap/i);
  const items = fl.filter((x) => x.rule === 'Past the poor point').flatMap((g) => g.items || [g]);
  assert.ok(!items.some((x) => /^Debt to EBITDA/.test(x.title)), 'not flagged twice');
  assert.deepEqual(flagsFor(score(richCompany())).filter((x) => x.rule === 'Leverage'), [], 'moderate leverage: no flag');
});

test('leverage at two levels (owner, 2026-10-18): low past the industry\'s fair point, medium past poor; the wording names the point and the industry', () => {
  const base = richCompany(); const ind = detectIndustry(base.profile.sector, base.profile.industry);
  const sc0 = score(base); const band = COMPLETE_INDUSTRY_BENCHMARKS[sc0.detectedIndustry].debtToEBITDA;
  const ebitda = sc0.scores.debtToEBITDA.value > 0 ? base.balance.totalDebt / sc0.scores.debtToEBITDA.value : null;
  const withDte = (x) => { const f = richCompany(); const d = x * ebitda; f.balance.totalDebt = d; f.balance.longTermDebt = d - (f.balance.shortTermDebt || 0); return f; };
  const lev = (x) => flagsFor(score(withDte(x))).filter((y) => y.rule === 'Leverage');
  const mid = lev((band.fair + band.poor) / 2);
  assert.equal(mid.length, 1); assert.equal(mid[0].level, 'low'); assert.match(mid[0].title, /^Debt to EBITDA [\d.]+x, past fair for /);
  const high = lev(band.poor * 1.2);
  assert.equal(high.length, 1); assert.equal(high[0].level, 'medium'); assert.match(high[0].title, /past poor for /);
  assert.deepEqual(lev(band.fair * 0.8), [], 'at or under fair: no flag');
});

test('past poor names the sub-sector whose row was used (owner, 2026-10-25: Hilton read "past poor for Manufacturing")', () => {
  const hotel = (x) => { const f = richCompany(); f.profile.sic = '7011'; if (x != null) { f.balance.totalDebt = x; f.balance.longTermDebt = x - (f.balance.shortTermDebt || 0); } return f; };
  const sc0 = score(hotel());
  assert.equal(sc0.bandSubsector, 'G1');
  const band = bandsFor(sc0.detectedIndustry, sc0.sizeBand, 'G1').debtToEBITDA;
  const ebitda = hotel().balance.totalDebt / sc0.scores.debtToEBITDA.value;
  const fl = flagsFor(score(hotel(band.poor * 1.5 * ebitda)));
  const lev = fl.find((x) => x.rule === 'Leverage');
  assert.match(lev.title, /, past poor for Lodging$/);
  assert.match(lev.detail, /^The Lodging benchmarks: /);
  assert.ok(!fl.some((x) => /Manufacturing|Industrials/.test(`${x.title} ${x.detail}`)), 'the group is not named for a sub-sector row');
  // a ratio on the group's row keeps the group's name
  const rc = richCompany(), rs = score(rc), rb = COMPLETE_INDUSTRY_BENCHMARKS[rs.detectedIndustry].debtToEBITDA, d = rb.poor * 1.5 * rc.balance.totalDebt / rs.scores.debtToEBITDA.value;
  rc.balance.totalDebt = d; rc.balance.longTermDebt = d - (rc.balance.shortTermDebt || 0);
  const t = flagsFor(score(rc)).find((x) => x.rule === 'Leverage').title;
  assert.match(t, /, past poor for \w/); assert.doesNotMatch(t, /Lodging/);
});

test('leases (owner, 2026-10-18): the 10-K\'s operating lease liability is a low "Leases" flag with the amount and an action to add it as additional debt; none without a liability', () => {
  const rc = richCompany(), sc = score(rc);
  const f = flagsFor(sc, { statements: { ...rc, leases: { liability: 1.2 * B, current: 0.2 * B, tag: 'OperatingLeaseLiability' } } }).find((x) => x.rule === 'Leases');
  assert.equal(f.level, 'low');
  assert.match(f.title, /^Leases not included in debt: \$1\.2B$/);
  assert.match(f.detail, /\(\$200M due within 12 months\)/);
  assert.deepEqual(f.action.debt, { type: 'supplierFinance', sitsIn: 'other', amount: 1.2 * B, due: 0.2 * B, from: 'lease' });
  assert.equal(flagsFor(sc, { statements: rc }).find((x) => x.rule === 'Leases'), undefined);
});

test('leases on the revision-101 basis (owner, 2026-10-25): every industry; the lease cost added back, or the note where the 10-K gives none; a liability above total assets is not read', () => {
  const withLease = (cost) => { const f = richCompany(); f.profile = { ...f.profile, sector: 'Technology', industry: 'Software - Application' }; f.balance.operatingLeaseLiabilities = 1.2 * B; f.extraLines = { ...(f.extraLines || {}), operatingLeaseCost: cost }; f.leases = { liability: 1.2 * B, current: 0.2 * B }; return f; };
  for (const [cost, re] of [[0.3 * B, /Debt to EBITDA adds the operating lease cost back to EBITDA; free cash flow, short-term debt and the 12-month coverage stay as filed$/], [null, /The 10-K gives no operating lease cost, so EBITDA stays as filed and debt to EBITDA may be understated; /]]) {
    const f = withLease(cost), sc = score(f), fl = flagsFor(sc, { statements: f }).find((x) => x.rule === 'Leases');
    assert.match(fl.title, /^Leases counted as debt: \$1\.2B$/);
    assert.match(fl.detail, re);
    assert.doesNotMatch(fl.detail, /retail, restaurants|stricter/);
  }
  const big = withLease(0.3 * B); big.balance.operatingLeaseLiabilities = 2 * big.balance.totalAssets; big.leases.liability = 2 * big.balance.totalAssets;
  const fb = flagsFor(score(big), { statements: big }).find((x) => x.rule === 'Leases');
  assert.match(fb.title, /^Leases not included in debt/);
  assert.match(fb.detail, /is above total assets, so it is not read \(see the data check\)$/);
  assert.equal(fb.action, undefined);
});

test('an accumulated deficit names its rule, not the poor point (revision 99; HLT read "Past the Lodging poor point"; revision 115: ROE is information)', () => {
  const f = richCompany(); f.balance.totalEquity = -1 * B; f.balance.totalStockholdersEquity = -1 * B; f.balance.retainedEarnings = -2 * B;
  const sc = score(f), fl = flagsFor(sc, { statements: f }).filter((x) => x.rule === 'Past the poor point');
  const details = fl.flatMap((x) => (x.items ? x.items.map((i) => i.detail) : [x.detail]));
  assert.ok(details.some((d) => /^Retained earnings at or below 0 \(an accumulated deficit\)/.test(d)), details.join(' | '));
  assert.ok(!details.some((d) => /^Past the .*poor point/.test(d) && /equity|retained/i.test(d)));
});

test('the past-poor flag at revisions 112-114 (owner\'s walkthrough, 2026-10-27): tangible net worth at or below 0 names its rule (HD read "Past the ... poor point"); EBITDA to interest with no interest is not shown as a multiple; one point is singular', () => {
  const items = [];   // revision 115: debt to tangible net worth (its 0-points rule named here at revision 112) is removed
  // EBITDA <= 0 and no interest: EBITDA to interest's value is EBITDA itself
  const z = score(BATCH_FIXTURES.ZERO_INT_NEG_EBITDA), zi = flagsFor(z).filter((x) => x.rule === 'Past the poor point').flatMap((x) => (x.items ? x.items : [x]));
  const e = zi.find((i) => /^EBITDA to interest/.test(i.title));
  assert.equal(e?.title, 'EBITDA to interest no interest expense, EBITDA at or below 0');
  assert.ok(!zi.some((i) => /^At a loss: cash covers debt/.test(i.title)), 'the cash-covers-debt rule has no poor point');
  assert.ok(!zi.some((i) => /^(Free cash flow to debt|Debt to EBITDA) /.test(i.title)), 'not meaningful at a loss: not listed as past poor');
  const all = [...items, ...zi].map((i) => i.detail);
  assert.ok(!all.some((x) => / of 1 points$/.test(x)), all.join(' | '));
});
test('a saved file read before a line was added says "Read the 10-K again to include ..." (SEC only; a current read, or a line already there, says nothing)', () => {
  const fx = JSON.parse(fs.readFileSync(new URL('../../statements/fixtures/MCD.json', import.meta.url), 'utf8'));
  const now = fromCompanyFacts(fx.companyfacts, { submissions: fx.submissions, ticker: 'MCD', fetchedAt: '2026-10-12T08:00:00.000Z' });
  const sc = calculateFullScore(structuredClone(now), 'Restaurants');
  const old = structuredClone(now); delete old.sources.linesVersion;   // as read before revision 44
  const note = (st) => flagsFor(sc, { statements: st }).filter((x) => x.rule === 'Lines not read');
  assert.equal(now.sources.linesVersion, 6);   // versions 3 (step 7), 4 (Master v1.1 step 6), 5 (the working-capital panel) and 6 (the history's working-capital lines, revision 110): never flagged
  assert.deepEqual(note(now), [], 'read now: a blank lease line is a line not filed');
  const [f] = note(old);
  assert.equal(f.title, 'Read the 10-K again to include operating lease liabilities.');
  assert.equal(f.level, 'low');
  assert.deepEqual(note({ ...old, balance: { ...old.balance, operatingLeaseLiabilities: 1 * B } }), [], 'the line is there');
  assert.deepEqual(note({ ...old, source: 'upload' }), [], 'an upload is not a 10-K read');
});

out(`\n${passed} passed, ${failed} failed\n`);
if (failed) process.exit(1);
