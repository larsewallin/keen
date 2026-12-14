// Tests for the statement layer: SEC adapter (recorded, trimmed companyfacts fixtures), refusals, the
// fetcher's pacing / back-off / caching against a mocked SEC with a fake clock, and the HTTP handler.
// Never calls SEC. Run: node statements/statements.test.js  (npm run test:statements)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fromCompanyFacts, classify, refusalOf } from './sec-adapter.js';
import { operatingAboveTax } from './faceRoles.js';
import { classifyFromSic } from './sic.js';
import { CLASSIFICATION, CLASSIFICATION_REPLACED, COST_NOT_COMPARABLE, INVENTORY_COMPANY_TAG } from './data-exceptions.js';
import { CALIBRATION_COMPANIES } from '../server/calibration/companies.js';
import { NoStatementsError, REQUIRED_FIELDS, CANONICAL_FIELDS, CANONICAL_INFO_FIELDS, PRIOR_FIELDS } from './canonical.js';
import { SUCCESSORS } from './successors.js';
import { createSecClient, faceTagsOf, secUserAgent, latestAnnualFiling, normalizeTicker, TICKERS_URL, companyFactsUrl, submissionsUrl, LIMITS } from './sec-fetch.js';
import { statementsResponse, STATUS as HANDLER_STATUS } from './handler.js';
import { airTrafficLine } from './sec-tags.js';
import { memberDebt, industrialDebt, memberLinesFromFace, industrialInterest, interestLinesFromFace } from './captiveFinance.js';
import { CAPTIVE_FINANCE } from './data-exceptions.js';
import { calculateFullScore, industryOf } from '../scoring-engine/index.js';
import { richCompany } from '../scoring-engine/fixtures/rich-company.js';
import { cutSubmissions, earlierTenKs, historyFrom, bankruptcyFiledOf, yearFromEarlierTenK } from './history.js';

// Any live network call is a test failure.
globalThis.fetch = () => { throw new Error('live network call in a test'); };

const out = process.stdout.write.bind(process.stdout);
let passed = 0, failed = 0;
async function test(name, fn) {
    try { await fn(); passed++; out(`  ✓ ${name}\n`); }
    catch (e) { failed++; out(`  ✗ ${name}\n      ${String(e.message).split('\n').slice(0, 4).join('\n      ')}\n`); }
}
const FIX = new URL('./fixtures/', import.meta.url);
const load = (t) => JSON.parse(fs.readFileSync(new URL(`${t}.json`, FIX), 'utf8'));
const TICKERS = fs.readdirSync(FIX).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)).sort();
// revision 47: managed care is not scored (refused, 'not-covered'); its fixtures are read for the reading tests with the
// measurement option classificationRefusals: false
const MANAGED_CARE = new Set(['UNH', 'MOH', 'CNC']);
const adapt = (t) => { const f = load(t); return fromCompanyFacts(f.companyfacts, { submissions: f.submissions, ticker: t, fetchedAt: '2026-10-12T00:00:00.000Z', ...(MANAGED_CARE.has(t) ? { classificationRefusals: false } : {}) }); };
const refusal = (fn) => { try { fn(); } catch (e) { assert.ok(e instanceof NoStatementsError, `not a NoStatementsError: ${e.message}`); return e; } assert.fail('expected a refusal'); };
const M = 1e6;

out('\nSEC adapter (recorded fixtures)\n');
const SERVED = TICKERS.filter((t) => !['SAVE', 'XOM'].includes(t));   // XOM_PREDECESSOR: Exxon Mobil Corp's own CIK
await test('revision 47: managed care is refused, "not scored for now" (UNH, MOH, CNC), also with its reviewed classification', () => {
    for (const t of [...MANAGED_CARE].filter((x) => TICKERS.includes(x))) {
        const f = load(t);
        const e = refusal(() => fromCompanyFacts(f.companyfacts, { submissions: f.submissions, ticker: t, fetchedAt: '2026-10-12T00:00:00.000Z' }));
        assert.equal(e.code, 'not-covered', t); assert.match(e.message, /: managed care is not scored for now\.$/, t);
    }
});
await test('company names (owner, 2026-10-24): a refusal shows the name trimmed, runs of spaces collapsed; the profile keeps the name as filed (inside the fingerprint)', () => {
    const f = load('UNH');
    const e = refusal(() => fromCompanyFacts({ ...f.companyfacts, entityName: '  WELLS        FARGO & COMPANY/MN ' }, { submissions: f.submissions, ticker: 'UNH', fetchedAt: '2026-10-12T00:00:00.000Z' }));
    assert.equal(e.message, 'WELLS FARGO & COMPANY/MN: managed care is not scored for now.');
    const m = load('MSFT');
    const st = fromCompanyFacts({ ...m.companyfacts, entityName: 'MICROSOFT   CORP ' }, { submissions: m.submissions, ticker: 'MSFT', fetchedAt: '2026-10-12T00:00:00.000Z' });
    assert.equal(st.profile.companyName, 'MICROSOFT   CORP ');
});
await test('every served fixture yields the required lines, USD, source SEC and an origin stamp per field', () => {
    for (const t of SERVED) {
        const st = adapt(t);
        for (const p of REQUIRED_FIELDS) { const [s, k] = p.split('.'); assert.ok(Number.isFinite(st[s][k]), `${t} ${p}`); }
        assert.equal(st.source, 'SEC'); assert.equal(st.currency, 'USD');
        assert.match(st.period.form, /^10-K/);
        for (const [s, keys] of Object.entries(CANONICAL_FIELDS)) for (const k of keys) {
            if (st[s][k] !== undefined) assert.match(st.sources.origin[`${s}.${k}`], /^SEC 10-K/, `${t} ${s}.${k} unstamped`);
        }
    }
});
await test('deterministic: the same companyfacts always gives the same statements', () => {
    for (const t of SERVED) assert.deepEqual(adapt(t), adapt(t), t);
});
await test('fiscal-year end is the latest 10-K balance-sheet date (52/53-week years included)', () => {
    assert.equal(adapt('AAPL').period.end, '2025-09-27');
    assert.equal(adapt('LITE').period.end, '2026-06-27');
    assert.equal(adapt('MCD').period.end, '2025-12-31');
});
await test('D&A: the largest candidate, i.e. the cash-flow add-back (MCD 2,199, not the income-statement 457)', () => {
    const mcd = adapt('MCD');
    assert.equal(mcd.cashFlow.depreciationAndAmortization, 2199 * M);
    assert.match(mcd.sources.origin['cashFlow.depreciationAndAmortization'], /tag DepreciationAndAmortization \(largest/);
    assert.equal(adapt('VST').cashFlow.depreciationAndAmortization, 2950 * M);   // DepreciationAmortizationAndAccretionNet over DDA 1,986
});
await test('D&A tagged only with a company extension tag is missing, never estimated (SM)', () => {
    const sm = adapt('SM');
    assert.equal(sm.cashFlow.depreciationAndAmortization, undefined);
    assert.equal(sm.sources.origin['cashFlow.depreciationAndAmortization'], undefined);
});
await test('outflows are negative (capex, dividends); FCF = OCF + capex', () => {
    for (const t of SERVED) {
        const c = adapt(t).cashFlow;
        if (c.capitalExpenditure !== undefined) { assert.ok(c.capitalExpenditure <= 0, t); assert.equal(c.freeCashFlow, c.operatingCashFlow + c.capitalExpenditure, t); }
        if (c.netDividendsPaid !== undefined) assert.ok(c.netDividendsPaid <= 0, t);
    }
});
await test('total debt = short-term + long-term debt, each stamped with how it was built', () => {
    for (const t of SERVED) {
        const b = adapt(t).balance;
        if (b.totalDebt === undefined) continue;
        assert.equal(b.totalDebt, (b.shortTermDebt || 0) + (b.longTermDebt || 0), t);
    }
});
await test('no operating-income line: revenue - total costs and expenses only when it differs from pre-tax income', () => {
    const ehc = adapt('EHC');   // 5,935 - 4,882 = 1,053; pre-tax income 953: operating income, stamped derived
    assert.ok(Math.abs(ehc.income.operatingIncome - 1053.1 * M) < 0.5 * M);
    assert.match(ehc.sources.origin['income.operatingIncome'], /derived: revenue - total costs and expenses \(CostsAndExpenses\)/);
    assert.equal(ehc.sources.fields['income.operatingIncome'], 'derived: revenue - total costs and expenses');
    // CVX: 189,031 - 169,288 = 19,743 = pre-tax income (total costs include interest): not derived; the
    // approximate tier (B3 v) gives pre-tax income + interest expense, stamped approximate
    const cvx = adapt('CVX');
    assert.equal(cvx.income.operatingIncome, cvx.income.incomeBeforeTax + cvx.income.interestExpense);
    assert.equal(cvx.sources.fields['income.operatingIncome'], 'approximate: pre-tax income + interest expense (includes non-operating items)');
    const jnj = adapt('JNJ');   // no total-costs tag: approximate tier too
    assert.match(jnj.sources.fields['income.operatingIncome'], /^approximate:/);
    assert.equal(adapt('MCD').sources.fields['income.operatingIncome'], undefined, 'a real operating-income line is never replaced');
    const noInt = structuredClone(load('JNJ').companyfacts);
    for (const t of ['InterestExpense', 'InterestExpenseNonoperating', 'InterestAndDebtExpense', 'InterestExpenseDebt']) delete noInt.facts['us-gaap'][t];
    assert.equal(fromCompanyFacts(noInt, { ticker: 'JNJ', submissions: load('JNJ').submissions }).income.operatingIncome, undefined, 'no interest expense: stays missing');
});
await test('data exceptions: a partial cost line is read as absent and stamped (CVX, UNH); VST inventory from the printed lines', () => {
    for (const t of ['CVX', 'UNH']) {
        const st = adapt(t);
        assert.equal(st.income.costOfRevenue, undefined, t);
        assert.match(st.sources.fields['income.costOfRevenue'], /^exception: cost line not comparable \(CostOfGoodsAndServicesSold/, t);
    }
    assert.deepEqual(Object.keys(COST_NOT_COMPARABLE).sort(), ['CNC', 'CVX', 'RRC', 'UNH']);
    // VST's inventory exception was removed (2026-10-14): with its face statement the printed per-member lines give 1,016
    assert.deepEqual(Object.keys(INVENTORY_COMPANY_TAG), []);
    const g = JSON.parse(fs.readFileSync(new URL('./fixtures/gold/VST.json', import.meta.url), 'utf8'));
    const vst = fromCompanyFacts(g.companyfacts, { submissions: g.submissions, ticker: 'VST', faceTags: g.faceTags });
    assert.equal(vst.balance.inventory, 1016e6);
    assert.match(vst.sources.fields['balance.inventory'], /^from the printed statement \(filed only per member\)/);
    assert.equal(adapt('AAPL').sources.fields['income.costOfRevenue'], undefined, 'no exception elsewhere');
});
await test('inventory with no total tag: the industry component tags summed (XOM energy + parts 26,302; UAL airline 1,556)', () => {
    const x = adapt('XOM_PREDECESSOR');
    assert.equal(x.balance.inventory, (22979 + 3323) * M);
    assert.match(x.sources.origin['balance.inventory'], /sum of EnergyRelatedInventory \+ InventoryPartsAndComponentsNetOfReserves/);
    assert.equal(adapt('UAL').balance.inventory, 1556 * M);
    assert.equal(adapt('AAPL').sources.origin['balance.inventory'].replace(/^SEC [^,]+, /, ''), 'tag InventoryNet', 'a total tag still wins');
});
await test('inventory guard: no tag this year is missing when an earlier 10-K tagged it (WING), none when never tagged (MOH)', () => {
    const wing = adapt('WING');
    assert.equal(wing.balance.inventory, undefined);
    assert.match(wing.sources.fields['balance.inventory'], /^missing: inventory tagged in FY2023 \(2023-12-30, InventoryNet\), absent in FY2025/);
    const moh = adapt('MOH');
    assert.equal(moh.sources.fields['balance.inventory'], undefined);
    assert.match(moh.sources.origin['balance.inventory'], /no inventory line in the filing/);
});
await test('negative equity is kept as filed (MCD)', () => { assert.ok(adapt('MCD').balance.totalStockholdersEquity < 0); });
await test('debt guards: refinanced short-term debt (CVX), double-tagged borrowings (LITE), finance-lease total without split (MSFT)', () => {
    const cvx = adapt('CVX');
    assert.equal(cvx.balance.shortTermDebt, (10918 - 9941) * M);
    assert.match(cvx.sources.origin['balance.shortTermDebt'], /ShortTermDebtRefinancedAmount/);
    const lite = adapt('LITE');
    assert.equal(lite.balance.shortTermDebt, 1596.9 * M);
    assert.match(lite.sources.origin['balance.shortTermDebt'], /not added: already inside current maturities/);
    const msft = adapt('MSFT');
    assert.equal(msft.balance.longTermDebt, (31067 + 66594) * M);
    assert.equal(msft.balance.shortTermDebt, 9227 * M, 'current part of a finance-lease total is unknown: not in short-term debt');
    assert.match(msft.sources.origin['balance.longTermDebt'], /FinanceLeaseLiability \(finance-lease total/);
});
// a copy of a fixture with extra facts at its fiscal-year end (kind 'I' instant, 'D' a 365-day duration)
function withFacts(t, facts) {
    const f = structuredClone(load(t));
    const st = fromCompanyFacts(f.companyfacts, { submissions: f.submissions, ticker: t });
    const { end, accession, filed } = st.period;
    const gaap = f.companyfacts.facts['us-gaap'];
    for (const [tag, [val, kind]] of Object.entries(facts)) {
        const start = kind === 'D' ? new Date(Date.parse(end) - 364 * 86400000).toISOString().slice(0, 10) : undefined;
        gaap[tag] = { units: { USD: [...(gaap[tag]?.units?.USD || []).filter((x) => x.end !== end), { ...(start ? { start } : {}), end, val, accn: accession, fy: st.period.fiscalYear, fp: 'FY', form: '10-K', filed }] } };
    }
    return (opts = {}) => fromCompanyFacts(f.companyfacts, { submissions: f.submissions, ticker: t, fetchedAt: '2026-10-12T00:00:00.000Z', ...opts });
}
await test('D8: current debt the filer classifies inside long-term debt counts once, as short-term debt (MCD); not when the totals or the maturity table say it is separate', () => {
    const base = adapt('MCD');
    const mcd = withFacts('MCD', { LongTermDebt: [39973 * M, 'I'], LongTermDebtNoncurrent: [39973 * M, 'I'], LongTermDebtMaturitiesRepaymentsOfPrincipalInNextTwelveMonths: [0, 'I'] })();
    assert.equal(mcd.balance.shortTermDebt, base.balance.shortTermDebt, 'kept as due within a year');
    assert.equal(base.balance.longTermDebt - mcd.balance.longTermDebt, 1523 * M);
    assert.equal(mcd.balance.totalDebt, base.balance.totalDebt - 1523 * M);
    assert.match(mcd.sources.origin['balance.longTermDebt'], /classified inside long-term debt: LongTermDebt = LongTermDebtNoncurrent; counted once, as short-term debt/);
    // IDA-shaped: the maturity table shows the current maturities due within the year: separate, no change
    const ida = withFacts('MCD', { LongTermDebt: [39973 * M, 'I'], LongTermDebtNoncurrent: [39973 * M, 'I'], LongTermDebtMaturitiesRepaymentsOfPrincipalInNextTwelveMonths: [725 * M, 'I'] })();
    assert.equal(ida.balance.longTermDebt, base.balance.longTermDebt);
    // UFPI-shaped: the total exceeds the noncurrent line by the current portion: separate, no change
    const ufpi = withFacts('MCD', { LongTermDebt: [40698 * M, 'I'], LongTermDebtNoncurrent: [39973 * M, 'I'], LongTermDebtMaturitiesRepaymentsOfPrincipalInNextTwelveMonths: [0, 'I'] })();
    assert.equal(ufpi.balance.longTermDebt, base.balance.longTermDebt);
});
await test('D9: with the face statements\' tags, the face\'s tag wins within 1% (JNJ: ShortTermBorrowings 8,495 over DebtCurrent 8,500); not beyond 1%, and nothing changes without them', () => {
    const jnj = withFacts('JNJ', { DebtCurrent: [8500 * M, 'I'], ShortTermBorrowings: [8495 * M, 'I'] });
    assert.equal(jnj().balance.shortTermDebt, 8500 * M, 'no face tags: as before');
    const face = { I: ['ShortTermBorrowings', 'LongTermDebtNoncurrent'], D: [] };
    const st = jnj({ faceTags: face });
    assert.equal(st.balance.shortTermDebt, 8495 * M);
    assert.match(st.sources.origin['balance.shortTermDebt'], /tag ShortTermBorrowings \(the face statement's tag; DebtCurrent, 8500M, is not on the face\)/);
    const far = withFacts('JNJ', { DebtCurrent: [8500 * M, 'I'], ShortTermBorrowings: [6000 * M, 'I'] });
    assert.equal(far({ faceTags: face }).balance.shortTermDebt, 8500 * M, 'a different figure, not a rounding of the same line: kept');
    // any chain: revenue tagged twice; the face's tag wins
    const aapl = adapt('AAPL');
    const rev = withFacts('AAPL', { Revenues: [aapl.income.revenue + 2 * M, 'D'] });
    assert.equal(rev().income.revenue, aapl.income.revenue + 2 * M, 'chain order without face tags');
    assert.equal(rev({ faceTags: { I: [], D: ['RevenueFromContractWithCustomerExcludingAssessedTax'] } }).income.revenue, aapl.income.revenue);
});
// a copy of a fixture with tags removed (every period), for revision-16 rules
function stripTags(t, pattern) {
    const f = structuredClone(load(t));
    const gaap = f.companyfacts.facts['us-gaap'];
    for (const tag of Object.keys(gaap)) if (pattern.test(tag)) delete gaap[tag];
    return f;
}
const adaptF = (f, t, opts = {}) => fromCompanyFacts(f.companyfacts, { submissions: f.submissions, ticker: t, fetchedAt: '2026-10-12T00:00:00.000Z', ...opts });
const face = (balance = [], income = []) => ({ I: [], D: [], rows: { balance, income, cash: [] } });
await test('revision 16: no borrowing signal -> debt is a filed zero (defined zero); any signal, a debt-like face line, material interest or no face statements -> missing', () => {
    // WMT with every debt-, lease- and interest-like tag removed: a debt-free company
    const f = stripTags('WMT', /Debt|Borrowing|LineOfCredit|NotesPayable|LoansPayable|CommercialPaper|FinanceLease|Interest/);
    assert.equal(adaptF(f, 'WMT').balance.totalDebt, undefined, 'no face statements: stays missing');
    const st = adaptF(f, 'WMT', { faceTags: face([{ prefix: 'us-gaap', element: 'AccountsPayableCurrent', label: 'Accounts payable (Notes B and C)', value: 1e9 }]) });
    assert.equal(st.balance.totalDebt, 0, 'a note reference in a label is not a debt line');
    assert.equal(st.balance.shortTermDebt, 0);
    assert.match(st.sources.origin['balance.totalDebt'], /defined zero: no borrowings filed \(read as zero\)/);
    assert.equal(st.sources.fields['balance.totalDebt'], 'no borrowings filed (read as zero)');
    // a face line that reads like debt blocks it
    const line = adaptF(f, 'WMT', { faceTags: face([{ prefix: 'abc', element: 'RevolverBalance', label: 'Borrowings under credit facility', value: 5e7 }]) });
    assert.equal(line.balance.totalDebt, undefined);
    assert.match(line.sources.origin['balance.totalDebt'], /debt-like face line/);
    // material interest blocks it (0.5% of revenue)
    const rev = st.income.revenue;
    const int = adaptF(f, 'WMT', { faceTags: face([], [{ prefix: 'abc', element: 'X', label: 'Interest expense', value: -0.01 * rev }]) });
    assert.equal(int.balance.totalDebt, undefined);
});
await test('revision 16: LongTermLineOfCredit is long-term debt (KFRC-shaped), never read as a filed zero', () => {
    const f = stripTags('WMT', /Debt|Borrowing|LineOfCredit|NotesPayable|LoansPayable|CommercialPaper|FinanceLease|Interest/);
    const st0 = adaptF(f, 'WMT');
    const g = f.companyfacts.facts['us-gaap'];
    g.LongTermLineOfCredit = { units: { USD: [{ end: st0.period.end, val: 66.4 * M, accn: st0.period.accession, fy: st0.period.fiscalYear, fp: 'FY', form: '10-K', filed: st0.period.filed }] } };
    const st = adaptF(f, 'WMT', { faceTags: face() });
    assert.equal(st.balance.longTermDebt, 66.4 * M);
    assert.ok(!/defined zero/.test(st.sources.origin['balance.totalDebt']), 'not read as a filed zero');
});
await test('revision 16: net interest: gross = interest income - net when interest income is tagged (derived); otherwise a net expense is used, approximate', () => {
    const f = stripTags('WMT', /^Interest|FinanceLeaseInterest/);
    const st0 = adaptF(f, 'WMT');
    const g = f.companyfacts.facts['us-gaap'];
    const start = new Date(Date.parse(st0.period.end) - 364 * 86400000).toISOString().slice(0, 10);
    g.InterestIncomeExpenseNonoperatingNet = { units: { USD: [{ start, end: st0.period.end, val: -45.3 * M, accn: st0.period.accession, fy: st0.period.fiscalYear, fp: 'FY', form: '10-K', filed: st0.period.filed }] } };
    const st = adaptF(f, 'WMT');
    assert.equal(st.income.interestExpense, 45.3 * M, 'no interest income tagged: net used');
    assert.match(st.sources.fields['income.interestExpense'], /^approximate: net interest used/);
    g.InterestIncomeExpenseNonoperatingNet.units.USD[0].val = 12 * M;
    assert.equal(adaptF(f, 'WMT').income.interestExpense, undefined, 'net interest income and no interest income tagged: no expense figure');
    // with interest income tagged: gross = interest income - net (derived), also when the net is income
    g.InvestmentIncomeInterest = { units: { USD: [{ start, end: st0.period.end, val: 20 * M, accn: st0.period.accession, fy: st0.period.fiscalYear, fp: 'FY', form: '10-K', filed: st0.period.filed }] } };
    const gross = adaptF(f, 'WMT');
    assert.equal(gross.income.interestExpense, 8 * M, '20 of interest income - 12 net income = 8 of gross expense');
    assert.match(gross.sources.fields['income.interestExpense'], /^derived: gross interest expense = interest income/);
});
await test('revision 16: with the face statements, an "other" receivable counts only as its own face line (CNXN-shaped)', () => {
    const aapl = adapt('AAPL');   // AccountsReceivableNetCurrent + NontradeReceivablesCurrent
    const both = adapt('AAPL');
    const onFace = fromCompanyFacts(load('AAPL').companyfacts, { submissions: load('AAPL').submissions, ticker: 'AAPL', faceTags: face([{ prefix: 'us-gaap', element: 'NontradeReceivablesCurrent', label: 'Vendor non-trade receivables', value: 1e9 }]) });
    assert.equal(onFace.balance.netReceivables, both.balance.netReceivables, 'its own face line: added');
    const tradeOnly = face([{ prefix: 'us-gaap', element: 'AccountsReceivableNetCurrent', label: 'Accounts receivable, net', value: 1e9 }]);
    const inside = fromCompanyFacts(load('AAPL').companyfacts, { submissions: load('AAPL').submissions, ticker: 'AAPL', faceTags: tradeOnly });
    assert.ok(inside.balance.netReceivables < aapl.balance.netReceivables, 'not a face line: not added');
    assert.match(inside.sources.origin['balance.netReceivables'], /NontradeReceivablesCurrent not added: not its own line/);
    // a face read from a filing without statements (a 10-K/A, RCMT) has no lines: treated as no face, nothing dropped
    const empty = fromCompanyFacts(load('AAPL').companyfacts, { submissions: load('AAPL').submissions, ticker: 'AAPL', faceTags: face([]) });
    assert.equal(empty.balance.netReceivables, aapl.balance.netReceivables);
});
await test('finance leases tagged separately are added to debt and stamped (MCD)', () => {
    const o = adapt('MCD').sources.origin;
    assert.match(o['balance.shortTermDebt'], /FinanceLeaseLiabilityCurrent \(finance-lease principal added/);
    assert.match(o['balance.longTermDebt'], /FinanceLeaseLiabilityNoncurrent \(finance-lease liability added/);
});
await test('receivables: the largest candidate, so a mis-tagged small "total" loses (EHC 619, not 6)', () => {
    assert.equal(adapt('EHC').balance.netReceivables, 619.2 * M);
});
await test('capex: the largest total tag, else the sum of PP&E component tags (ALK flight equipment 1,063 + 216 + 309)', () => {
    assert.ok(Math.abs(adapt('ALK').cashFlow.capitalExpenditure + 1588 * M) < 1 * M);
    assert.equal(adapt('CAT').cashFlow.capitalExpenditure, -2821 * M, 'CAT: PP&E only, equipment leased to others not included');
});
await test('cash: the cash-and-equivalents total before the bare "Cash" tag (TGT 5,488, not 250)', () => {
    assert.equal(adapt('TGT').balance.cashAndCashEquivalents, 5488 * M);
    assert.equal(adapt('TGT').balance.shortTermInvestments, 0, 'investments inside cash equivalents are not counted twice');
});
await test('gross interest filed as a negative number is read as the expense (RBC), stamped', () => {
    const rbc = adapt('RBC');
    assert.ok(rbc.income.interestExpense > 0);
    assert.match(rbc.sources.origin['income.interestExpense'], /filed as a negative number/);
});

out('\nclassification\n');
await test('the calibration tickers are classified by code like every other ticker (owner, 2026-10-23), Spectrum Brands by a reviewed row; every ticker its SIC code, stamped', () => {
    assert.deepEqual([...Object.keys(CLASSIFICATION), ...CLASSIFICATION_REPLACED].sort(), CALIBRATION_COMPANIES.map((c) => c.ticker).sort());
    assert.deepEqual(Object.keys(CLASSIFICATION), [], 'no calibration override is left');
    const mcd = adapt('MCD').profile;
    assert.equal(mcd.industry, 'Restaurants'); assert.equal(mcd.classification.source, 'SIC 5812'); assert.equal(mcd.subsector.id, 'F1');
    const spb = classify('SPB', '3690');
    assert.equal(spb.classification.source, 'reviewed'); assert.equal(spb.subsector.id, 'P2'); assert.equal(spb.subsector.asSic, 2840);
    // reviewed industries outside the calibration list (revision 16): the bucket their peers use; since revision 19
    // their groups have bands from data, so no interim note
    const crvl = classify('CRVL', '6411');
    assert.equal(crvl.industry, 'Specialty Business Services'); assert.equal(crvl.classification.interim, undefined);
    assert.match(crvl.classification.label, /reviewed industry: Business services/);
    assert.equal(classify('AVO', '0700').industry, 'Industrial - Distribution');
    for (const sic of [7363, 7381, 8111, 8711]) assert.equal(classifyFromSic(sic).industry, 'Specialty Business Services', String(sic));
    for (const sic of [7372, 7374]) assert.equal(classifyFromSic(sic).sector, 'Technology', `${sic} stays software`);
    assert.equal(classifyFromSic(5045).industry, 'Industrial - Distribution');
    const other = classify('ZZZZ', '5812');
    assert.equal(other.industry, 'Restaurants'); assert.equal(other.classification.label, 'Restaurants & bars (F1, SIC 5812)');
    assert.deepEqual(other.subsector, { id: 'F1', name: 'Restaurants & bars', industry: 'Restaurants', status: 'scored', code: 'SIC 5812' });
    // revision 48 (owner, 2026-10-23): reviewed placements by code, by ticker or, without one, by CIK; a ticker's own row wins
    assert.equal(classify('CCL', '4400').subsector.code, 'reviewed, as SIC 7990');
    assert.equal(classify(null, '4400', '1318742').subsector.asSic, 7990, 'NCL Corporation, no ticker: by CIK');
    assert.equal(classify('CUK', '4400', '0000000001').subsector.asSic, 7990, 'the ticker\'s row');
    assert.equal(classify('UPS', '4210').subsector.asSic, 4215);
    // revision 100 (owner, 2026-10-25): Apollo Infrastructure Co (SIC 4900, a holding company) refused by a reviewed row
    const apollo = classify(null, '4900', '1971381');
    assert.equal(apollo.subsector.id, 'X5'); assert.equal(apollo.subsector.status, 'refused');
    assert.equal(refusalOf({ ...apollo, sic: '4900' })?.code, 'not-covered');
    assert.equal(classify(null, '4900', '1161728').subsector.id, 'U1', 'MGE Energy: U1 by its code');
    // owner, 2026-10-27: Park Hotels & Resorts (SIC 7011, a lodging REIT) refused as a REIT by its CIK row, ticker or not
    const pk = classify('PK', '7011', '1617406');
    assert.equal(pk.subsector.id, 'X4'); assert.equal(pk.subsector.asSic, 6798);
    assert.equal(refusalOf({ ...pk, sic: '7011' })?.code, 'not-covered');
    for (const [t, c] of [['XHR', '1616000'], ['SHO', '1295810'], [null, '1313536'], [null, '1061937']]) assert.equal(classify(t, '7011', c).subsector.id, 'X4', `${c}: a REIT under SIC 7011`);
    assert.equal(classify('UNIT', '4813', '2020795').subsector.id, 'I1', 'Uniti after the Windstream merger is not a REIT: scored by its code');
    assert.equal(classify('ZZZZ', '7011').subsector.id, 'G1', 'other hotel companies stay in G1');
    const lstr = classify('LSTR', '4213');
    // revision 56 (owner, 2026-10-23): placements out of M2 and M4 by reviewed row
    assert.equal(classify('GLW', '3357').subsector.id, 'T3'); assert.equal(classify(null, '3320', '79958').subsector.id, 'V3', 'Precision Castparts, by CIK');
    assert.equal(classify('KMB', '2670').subsector.id, 'P2'); assert.equal(classify(null, '2670', '11199').subsector.asSic, 3081, 'Amcor Flexibles: the container codes');
    assert.equal(classify('KALU', '3350').subsector.id, 'M2', 'Kaiser stays in M2');
    // revision 67 (owner, 2026-10-23): the walkthrough's placements
    assert.equal(classify('LEN', '1520').subsector.id, 'C4'); assert.equal(classify('FAST', '5200').subsector.id, 'W1');
    assert.equal(classify('COP', '2911').subsector.id, 'E1'); assert.equal(classify('DIS', '7990').subsector.id, 'I2');
    // revision 69 (owner, 2026-10-23): the placement scan's rows, the judgment picks and the five signed off earlier
    assert.ok(classify('GIS', '2040').subsector.id === 'P1', "classify('GIS', '2040').subsector.id === 'P1'");
    assert.ok(classify('HSY', '2060').subsector.id === 'P1', "classify('HSY', '2060').subsector.id === 'P1'");
    assert.ok(classify('HRL', '2011').subsector.id === 'P1', "classify('HRL', '2011').subsector.id === 'P1'");
    assert.ok(classify('INCY', '8731').subsector.id === 'H1', "classify('INCY', '8731').subsector.id === 'H1'");
    assert.ok(classify('ABT', '2834').subsector.id === 'H2', "classify('ABT', '2834').subsector.id === 'H2'");
    assert.ok(classify('FICO', '7389').subsector.id === 'T1', "classify('FICO', '7389').subsector.id === 'T1'");
    assert.ok(classify('ROP', '3823').subsector.id === 'T1', "classify('ROP', '3823').subsector.id === 'T1'");
    assert.ok(classify('ACN', '7389').subsector.id === 'T2', "classify('ACN', '7389').subsector.id === 'T2'");
    assert.ok(classify('AKAM', '7389').subsector.id === 'T2', "classify('AKAM', '7389').subsector.id === 'T2'");
    assert.ok(classify('BR', '7389').subsector.id === 'T2', "classify('BR', '7389').subsector.id === 'T2'");
    assert.ok(classify('V', '7389').subsector.id === 'T2', "classify('V', '7389').subsector.id === 'T2'");
    assert.ok(classify('MA', '7389').subsector.id === 'T2', "classify('MA', '7389').subsector.id === 'T2'");
    assert.ok(classify('PYPL', '7389').subsector.id === 'T2', "classify('PYPL', '7389').subsector.id === 'T2'");
    assert.ok(classify('FIS', '7389').subsector.id === 'T2', "classify('FIS', '7389').subsector.id === 'T2'");
    assert.ok(classify('FISV', '7389').subsector.id === 'T2', "classify('FISV', '7389').subsector.id === 'T2'");
    assert.ok(classify('GPN', '7389').subsector.id === 'T2', "classify('GPN', '7389').subsector.id === 'T2'");
    assert.ok(classify('CPAY', '7389').subsector.id === 'T2', "classify('CPAY', '7389').subsector.id === 'T2'");
    assert.ok(classify('KLAC', '3827').subsector.id === 'T3', "classify('KLAC', '3827').subsector.id === 'T3'");
    assert.ok(classify('LRCX', '3559').subsector.id === 'T3', "classify('LRCX', '3559').subsector.id === 'T3'");
    assert.ok(classify('TER', '3825').subsector.id === 'T3', "classify('TER', '3825').subsector.id === 'T3'");
    assert.ok(classify('ZBRA', '3560').subsector.id === 'T3', "classify('ZBRA', '3560').subsector.id === 'T3'");
    assert.ok(classify('COHR', '3827').subsector.id === 'T3', "classify('COHR', '3827').subsector.id === 'T3'");
    assert.ok(classify('GRMN', '3812').subsector.id === 'T3', "classify('GRMN', '3812').subsector.id === 'T3'");
    assert.ok(classify('TEL', '5065').subsector.id === 'T3', "classify('TEL', '5065').subsector.id === 'T3'");
    assert.ok(classify('MMM', '3841').subsector.id === 'M1', "classify('MMM', '3841').subsector.id === 'M1'");
    assert.ok(classify('ALLE', '7381').subsector.id === 'M1', "classify('ALLE', '7381').subsector.id === 'M1'");
    assert.ok(classify('HUBB', '3670').subsector.id === 'M1', "classify('HUBB', '3670').subsector.id === 'M1'");
    assert.ok(classify('AMCR', '3990').subsector.id === 'M4', "classify('AMCR', '3990').subsector.id === 'M4'");
    assert.ok(classify('ECL', '2840').subsector.id === 'M3', "classify('ECL', '2840').subsector.id === 'M3'");
    assert.ok(classify('GE', '3600').subsector.id === 'V3', "classify('GE', '3600').subsector.id === 'V3'");
    assert.ok(classify('GD', '3730').subsector.id === 'V3', "classify('GD', '3730').subsector.id === 'V3'");
    assert.ok(classify('J', '1600').subsector.id === 'B2', "classify('J', '1600').subsector.id === 'B2'");
    assert.ok(classify('CPRT', '5500').subsector.id === 'B2', "classify('CPRT', '5500').subsector.id === 'B2'");
    assert.ok(classify('IBP', '1520').subsector.id === 'C3', "classify('IBP', '1520').subsector.id === 'C3'");
    assert.ok(classify('FDXF', '4513').subsector.id === 'W2', "classify('FDXF', '4513').subsector.id === 'W2'");
    assert.ok(classify('CDW', '5961').subsector.id === 'W1', "classify('CDW', '5961').subsector.id === 'W1'");
    assert.ok(classify('CEG', '4911').subsector.id === 'U2', "classify('CEG', '4911').subsector.id === 'U2'");
    assert.ok(classify('NRG', '4911').subsector.id === 'U2', "classify('NRG', '4911').subsector.id === 'U2'");
    assert.ok(classify('VST', '4911').subsector.id === 'U2', "classify('VST', '4911').subsector.id === 'U2'");
    assert.ok(classify('OKE', '4923').subsector.id === 'E3', "classify('OKE', '4923').subsector.id === 'E3'");
    assert.ok(classify('DPZ', '5140').subsector.id === 'F1', "classify('DPZ', '5140').subsector.id === 'F1'");
    assert.ok(classify('LVS', '7011').subsector.id === 'G2', "classify('LVS', '7011').subsector.id === 'G2'");
    assert.ok(classify('WYNN', '7011').subsector.id === 'G2', "classify('WYNN', '7011').subsector.id === 'G2'");
    assert.ok(classify('MGM', '7011').subsector.id === 'G2', "classify('MGM', '7011').subsector.id === 'G2'");
    assert.ok(classify('CVS', '5912').subsector.id === 'H3', "classify('CVS', '5912').subsector.id === 'H3'");
    assert.equal(classify('NFE', '4924').subsector.id, 'E3', 'New Fortress: LNG terminals and shipping (revision 71)');
    // revision 84 (owner, 2026-10-23): the SIC 4700 non-brokers
    assert.ok(classify('GATX', '4700').subsector.id === 'B4', "classify('GATX', '4700').subsector.id === 'B4'");
    assert.ok(classify('VRRM', '4700').subsector.id === 'T2', "classify('VRRM', '4700').subsector.id === 'T2'");
    assert.ok(classify('SPCE', '4700').subsector.id === 'V3', "classify('SPCE', '4700').subsector.id === 'V3'");
    assert.ok(classify(null, '4700', '0001814329').subsector.id === 'V3', "classify(null, '4700', '0001814329').subsector.id === 'V3'");
    assert.ok(classify(null, '4700', '0001220754').subsector.id === 'H3', "classify(null, '4700', '0001220754').subsector.id === 'H3'");
    assert.ok(classify(null, '4700', '0001761940').subsector.id === 'L3', "classify(null, '4700', '0001761940').subsector.id === 'L3'");
    // revision 73 (owner, 2026-10-23): the U1 placements
    assert.ok(classify('LNG', '4924').subsector.id === 'E3', "classify('LNG', '4924').subsector.id === 'E3'");
    assert.ok(classify('CQP', '4924').subsector.id === 'E3', "classify('CQP', '4924').subsector.id === 'E3'");
    assert.ok(classify(null, '4924', '0001693317').subsector.id === 'E3', "classify(null, '4924', '0001693317').subsector.id === 'E3'");
    assert.ok(classify(null, '4924', '0001499200').subsector.id === 'E3', "classify(null, '4924', '0001499200').subsector.id === 'E3'");
    assert.ok(classify(null, '4924', '0001379714').subsector.id === 'E3', "classify(null, '4924', '0001379714').subsector.id === 'E3'");
    assert.ok(classify('EE', '4924').subsector.id === 'E3', "classify('EE', '4924').subsector.id === 'E3'");
    assert.ok(classify(null, '4923', '0001136352').subsector.id === 'E3', "classify(null, '4923', '0001136352').subsector.id === 'E3'");
    assert.ok(classify('CLNE', '4932').subsector.id === 'E3', "classify('CLNE', '4932').subsector.id === 'E3'");
    assert.ok(classify(null, '4911', '0001135361').subsector.id === 'U2', "classify(null, '4911', '0001135361').subsector.id === 'U2'");
    assert.ok(classify('HNRG', '4911').subsector.id === 'U2', "classify('HNRG', '4911').subsector.id === 'U2'");
    assert.ok(classify('XIFR', '4911').subsector.id === 'U2', "classify('XIFR', '4911').subsector.id === 'U2'");
    assert.ok(classify(null, '4900', '0001419242').subsector.id === 'U2', "classify(null, '4900', '0001419242').subsector.id === 'U2'");
    assert.ok(classify(null, '4911', '0001620702').subsector.id === 'U2', "classify(null, '4911', '0001620702').subsector.id === 'U2'");
    assert.ok(classify(null, '4911', '0001563922').subsector.id === 'U2', "classify(null, '4911', '0001563922').subsector.id === 'U2'");
    assert.ok(classify('MNTK', '4932').subsector.id === 'U2', "classify('MNTK', '4932').subsector.id === 'U2'");
    assert.ok(classify(null, '4931', '0001417892').subsector.id === 'U2', "classify(null, '4931', '0001417892').subsector.id === 'U2'");
    assert.ok(classify('SPRU', '4911').subsector.id === 'U2', "classify('SPRU', '4911').subsector.id === 'U2'");
    assert.ok(classify(null, '4932', '0001823766').subsector.id === 'U2', "classify(null, '4932', '0001823766').subsector.id === 'U2'");
    assert.ok(classify(null, '4911', '0001621499').subsector.id === 'U2', "classify(null, '4911', '0001621499').subsector.id === 'U2'");
    assert.ok(classify(null, '4931', '0001378706').subsector.id === 'U2', "classify(null, '4931', '0001378706').subsector.id === 'U2'");
    assert.ok(classify(null, '4931', '0001528103').subsector.id === 'U2', "classify(null, '4931', '0001528103').subsector.id === 'U2'");
    assert.ok(classify(null, '4911', '0001840292').subsector.id === 'M1', "classify(null, '4911', '0001840292').subsector.id === 'M1'");
    assert.ok(classify(null, '4911', '0001140310').subsector.id === 'M1', "classify(null, '4911', '0001140310').subsector.id === 'M1'");
    assert.ok(classify('OPTT', '4911').subsector.id === 'T3', "classify('OPTT', '4911').subsector.id === 'T3'");
    assert.equal(refusalOf({ ...classify('CVS', '5912'), sic: '5912' }), null, 'CVS is scored as H3 (its insurance arm noted), not refused as managed care');
    assert.ok(classify('CRL', '8731').subsector.id === 'H3', "classify('CRL', '8731').subsector.id === 'H3'");
    assert.ok(classify('IQV', '8731').subsector.id === 'H3', "classify('IQV', '8731').subsector.id === 'H3'");
    assert.ok(classify('UBER', '7389').subsector.id === 'T2', "classify('UBER', '7389').subsector.id === 'T2'");
    assert.ok(classify('SHW', '5200').subsector.id === 'M3', "classify('SHW', '5200').subsector.id === 'M3'");
    assert.ok(classify('VRT', '3679').subsector.id === 'M1', "classify('VRT', '3679').subsector.id === 'M1'");
    assert.ok(classify('TDY', '3812').subsector.id === 'T3', "classify('TDY', '3812').subsector.id === 'T3'");
    assert.ok(classify('KEYS', '3823').subsector.id === 'T3', "classify('KEYS', '3823').subsector.id === 'T3'");
    assert.ok(classify('TRMB', '3829').subsector.id === 'T3', "classify('TRMB', '3829').subsector.id === 'T3'");
    assert.ok(classify('CSGP', '7389').subsector.id === 'T1', "classify('CSGP', '7389').subsector.id === 'T1'");
    assert.ok(classify('IDXX', '2835').subsector.id === 'H2', "classify('IDXX', '2835').subsector.id === 'H2'");
    assert.ok(classify('CENT', '5190').subsector.id === 'P2', "classify('CENT', '5190').subsector.id === 'P2'");
    assert.ok(classify('GEO', '1520').subsector.id === 'B2', "classify('GEO', '1520').subsector.id === 'B2'");
    assert.ok(classify('RUN', '1700').subsector.id === 'U2', "classify('RUN', '1700').subsector.id === 'U2'");
    assert.ok(classify(null, '1700', '0001408356').subsector.id === 'U2', "classify(null, '1700', '0001408356').subsector.id === 'U2'");
    assert.ok(classify('RHNO', '1700').subsector.id === 'B2', "classify('RHNO', '1700').subsector.id === 'B2'");
    assert.ok(classify('PLPC', '1623').subsector.id === 'M1', "classify('PLPC', '1623').subsector.id === 'M1'");
    assert.equal(lstr.subsector.id, 'W3', 'Landstar, asset-light (owner, 2026-10-23)'); assert.equal(lstr.subsector.code, 'reviewed, as SIC 4731');
    assert.equal(classify('ZZZZ', '4700', '0000000002').subsector.code, 'SIC 4700', 'no row: the code');
});
await test('SIC 5300-5399 (general merchandise, variety, department stores) maps to Retail', () => {
    for (const sic of [5300, 5311, 5331, 5399]) assert.equal(classifyFromSic(sic).sector, 'Consumer Cyclical', String(sic));
    assert.equal(classifyFromSic(5411).sector, 'Consumer Defensive', 'grocery stays Consumer');
});

out('\nrefusals: no statements, no score\n');
await test('fresh-start year split in two periods: no full-year revenue / OCF -> missing-required (SAVE)', () => {
    const e = refusal(() => adapt('SAVE'));
    assert.equal(e.code, 'missing-required');
    assert.ok(e.detail.missing.includes('income.revenue') && e.detail.missing.includes('cashFlow.operatingCashFlow'), JSON.stringify(e.detail));
});
await test('new holding-company CIK without a 10-K yet -> no-10k at the adapter (XOM, CIK 0002115436; the fetcher follows the successor table)', () => {
    assert.equal(refusal(() => adapt('XOM')).code, 'no-10k');
});
await test('a filer of 20-F annual reports with us-gaap facts is refused as a foreign filer, saying so (QA Q15)', () => {
    const e = refusal(() => fromCompanyFacts({ entityName: 'FOREIGN CO', facts: { 'us-gaap': { Revenues: { units: { USD: [] } } } } }, { submissions: { name: 'FOREIGN CO', filings: { recent: { form: ['6-K', '20-F'] } } } }));
    assert.equal(e.code, 'foreign-filer'); assert.match(e.message, /files 20-F annual reports, not 10-K/);
});
await test('IFRS-only filer -> foreign-filer; non-USD balance sheet -> non-usd; nothing -> no-10k', () => {
    assert.equal(refusal(() => fromCompanyFacts({ entityName: 'X', facts: { 'ifrs-full': { Assets: { units: { EUR: [] } } } } })).code, 'foreign-filer');
    const eur = { entityName: 'Y', facts: { 'us-gaap': { Assets: { units: { EUR: [{ end: '2025-12-31', val: 1, accn: 'a', fy: 2025, form: '10-K', filed: '2026-02-01' }] } } } } };
    assert.equal(refusal(() => fromCompanyFacts(eur)).code, 'non-usd');
    assert.equal(refusal(() => fromCompanyFacts({ entityName: 'Z', facts: {} })).code, 'no-10k');
});
await test('a 10-K/A restating the year beats the original 10-K', () => {
    const f = load('AAPL').companyfacts;
    const facts = structuredClone(f);
    const rev = facts.facts['us-gaap'].Revenues || facts.facts['us-gaap'].RevenueFromContractWithCustomerExcludingAssessedTax;
    const orig = adapt('AAPL');
    const fact = rev.units.USD.find((x) => x.end === orig.period.end && x.start && x.form === '10-K' && x.val === orig.income.revenue);
    rev.units.USD.push({ ...fact, val: fact.val + 1, form: '10-K/A', filed: '2099-01-01', accn: 'amend' });
    assert.equal(fromCompanyFacts(facts, { submissions: load('AAPL').submissions, ticker: 'AAPL' }).income.revenue, orig.income.revenue + 1);
});

out('\nfetcher (mocked SEC, fake clock)\n');
const UA = 'Test Runner test@example.invalid';
// A mocked SEC serving the fixtures. `script` maps url -> array of statuses to return first (e.g. [429]).
function mockSec({ script = {} } = {}) {
    let clock = 1_000_000;
    const calls = [];
    const ciks = {};
    for (const t of TICKERS) { const f = load(t); ciks[t] = { cik_str: Number(f.companyfacts.cik), ticker: t, title: f.companyfacts.entityName }; }
    const body = (url) => {
        if (url === TICKERS_URL) return Object.fromEntries(Object.values(ciks).map((r, i) => [String(i), r]));
        for (const t of TICKERS) {
            const cik = String(ciks[t].cik_str).padStart(10, '0');
            if (url === companyFactsUrl(cik)) return load(t).companyfacts;
            if (url === submissionsUrl(cik)) return load(t).submissions;
        }
        return null;
    };
    const fetchImpl = async (url, opts) => {
        calls.push({ url, at: clock, ua: opts?.headers?.['User-Agent'] });
        const queued = script[url];
        if (queued?.length) { const status = queued.shift(); return { status, ok: false, headers: { get: () => null }, json: async () => ({}) }; }
        const b = body(url);
        return b ? { status: 200, ok: true, headers: { get: () => null }, json: async () => structuredClone(b) } : { status: 404, ok: false, headers: { get: () => null }, json: async () => ({}) };
    };
    const client = createSecClient({ userAgent: UA, fetchImpl, now: () => clock, sleep: async (ms) => { clock += ms; } });
    return { client, calls, advance: (ms) => { clock += ms; }, now: () => clock };
}

await test('refuses to run without SEC_USER_AGENT (clear error), or without a contact e-mail', () => {
    assert.throws(() => secUserAgent({}), (e) => e.code === 'not-configured' && /SEC_USER_AGENT is not set/.test(e.message));
    assert.throws(() => secUserAgent({ SEC_USER_AGENT: '  ' }), /not set/);
    assert.throws(() => secUserAgent({ SEC_USER_AGENT: 'Name only' }), /contact e-mail/);
    assert.equal(secUserAgent({ SEC_USER_AGENT: UA }), UA);
    assert.throws(() => createSecClient({}), /userAgent/);
});
await test('every request carries the User-Agent; ticker spelling is normalised (brk.b -> BRK-B)', async () => {
    const { client, calls } = mockSec();
    await client.statements('mcd');
    assert.ok(calls.length && calls.every((c) => c.ua === UA));
    assert.equal(normalizeTicker(' brk.b '), 'BRK-B');
});
await test('pacing: requests start at least 200 ms apart (about 5 per second), also across concurrent lookups', async () => {
    const { client, calls } = mockSec();
    await Promise.all(['AAPL', 'MCD', 'DUK', 'NEE'].map((t) => client.statements(t)));
    assert.ok(calls.length >= 9, `${calls.length} calls`);
    for (let i = 1; i < calls.length; i++) assert.ok(calls[i].at - calls[i - 1].at >= LIMITS.MIN_INTERVAL_MS, `gap ${calls[i].at - calls[i - 1].at} ms`);
});
await test('cache: same CIK + accession is served without companyfacts; a newer 10-K is re-fetched', async () => {
    const { client, calls, advance } = mockSec();
    const a = await client.statements('MCD');
    const n = calls.length;
    const b = await client.statements('MCD');                       // submissions still fresh: no request at all
    assert.equal(calls.length, n); assert.equal(a, b);
    advance(LIMITS.SUBMISSIONS_TTL_MS + 1);
    await client.statements('MCD');                                  // submissions re-checked, same 10-K: no companyfacts
    assert.deepEqual(calls.slice(n).map((c) => c.url), [submissionsUrl('0000063908')]);
    // a new 10-K appears in submissions -> companyfacts is fetched again
    const m = mockSec();
    await m.client.statements('MCD');
    m.advance(LIMITS.SUBMISSIONS_TTL_MS + 1);
    const sub = load('MCD').submissions;
    const k = m.calls.length;
    sub.filings.recent.accessionNumber.unshift('0000063908-27-000001'); sub.filings.recent.filingDate.unshift('2027-02-20'); sub.filings.recent.form.unshift('10-K');
    assert.equal(latestAnnualFiling(sub).accession, '0000063908-27-000001');
    const fresh = createSecClient({ userAgent: UA, now: m.now, sleep: async (ms) => m.advance(ms), fetchImpl: async (url, o) => {
        m.calls.push({ url, at: m.now(), ua: o.headers['User-Agent'] });
        const b = url === submissionsUrl('0000063908') ? sub : url === companyFactsUrl('0000063908') ? load('MCD').companyfacts : url === TICKERS_URL ? { 0: { cik_str: 63908, ticker: 'MCD', title: 'MCDONALDS' } } : null;
        return { status: 200, ok: true, headers: { get: () => null }, json: async () => b };
    } });
    await fresh.statements('MCD');
    assert.ok(m.calls.slice(k).some((c) => c.url === companyFactsUrl('0000063908')));
});
await test('429 / 403: back off and retry (limited), then succeed', async () => {
    const url = companyFactsUrl('0000063908');
    const { client, calls } = mockSec({ script: { [url]: [429, 403] } });
    const st = await client.statements('MCD');
    assert.equal(st.balance.totalStockholdersEquity < 0, true);
    const hits = calls.filter((c) => c.url === url);
    assert.equal(hits.length, 3);
    assert.ok(hits[1].at - hits[0].at >= LIMITS.BACKOFF_MS[0], 'first back-off');
    assert.ok(hits[2].at - hits[1].at >= LIMITS.BACKOFF_MS[1], 'second back-off');
});
await test('still busy after the retries: "SEC is busy, try again", nothing cached (no partial state)', async () => {
    const url = companyFactsUrl('0000063908');
    const { client, calls } = mockSec({ script: { [url]: [429, 429, 429] } });
    await assert.rejects(client.statements('MCD'), (e) => e.code === 'sec-busy' && /SEC is busy, try again/.test(e.message));
    assert.equal(calls.filter((c) => c.url === url).length, 1 + LIMITS.RETRIES);
    const n = calls.length;
    await client.statements('MCD');   // next lookup starts over: submissions and companyfacts fetched again
    assert.deepEqual(calls.slice(n).map((c) => c.url), [submissionsUrl('0000063908'), url]);
});
await test('a back-off pauses the whole queue, not just the failing request', async () => {
    const url = companyFactsUrl('0000063908');
    const { client, calls } = mockSec({ script: { [url]: [429] } });
    await Promise.all([client.statements('MCD'), client.statements('AAPL')]);
    const fail = calls.find((c) => c.url === url);
    const later = calls.filter((c) => c.at > fail.at);
    assert.ok(later.length && later[0].at - fail.at >= LIMITS.BACKOFF_MS[0], `next request ${later[0]?.at - fail.at} ms after the 429`);
});
await test('batch: one ticker after another; a sec-busy stops the batch and the rest are "not run"', async () => {
    const url = companyFactsUrl('0000063908');
    const { client } = mockSec({ script: { [url]: [429, 429, 429] } });
    const res = await client.batch(['AAPL', 'MCD', 'DUK', 'XOM']);
    assert.deepEqual(res.map((r) => r.statements ? 'ok' : r.error.code), ['ok', 'sec-busy', 'not-run', 'not-run']);
    const ok = await mockSec().client.batch(['AAPL', 'SAVE', 'NOPE']);
    assert.deepEqual(ok.map((r) => r.statements ? 'ok' : r.error.code), ['ok', 'missing-required', 'unknown-ticker']);
});

await test('successor without a 10-K: the predecessor registrant\'s statements, stamped (XOM -> Exxon Mobil Corp)', async () => {
    const { client, calls } = mockSec();
    const st = await client.statements('XOM');
    assert.equal(st.profile.symbol, 'XOM');
    assert.equal(st.profile.cik, '0000034088');
    assert.equal(st.profile.registrantCik, '0002115436');
    assert.match(st.sources.identity.note, /statements of predecessor registrant Exxon Mobil Corporation \(CIK 0000034088\) because ExxonMobil Holdings Corp \(CIK 0002115436\) has not filed a 10-K/);
    assert.equal(st.period.form, '10-K');
    assert.ok(!calls.some((c) => c.url === companyFactsUrl('0002115436')), 'the successor\'s own facts are not read');
    assert.equal(SUCCESSORS['0002115436'].predecessorCik, '0000034088');
});
await test('the successor mapping expires once the successor files its own 10-K', async () => {
    const sub = load('XOM').submissions;
    sub.filings.recent.accessionNumber.unshift('0002115436-27-000001'); sub.filings.recent.filingDate.unshift('2027-02-25'); sub.filings.recent.form.unshift('10-K');
    const urls = [];
    const client = createSecClient({ userAgent: UA, now: () => 0, sleep: async () => {}, fetchImpl: async (url) => {
        urls.push(url);
        const b = url === TICKERS_URL ? { 0: { cik_str: 2115436, ticker: 'XOM', title: 'ExxonMobil Holdings Corp' } }
            : url === submissionsUrl('0002115436') ? sub : url === companyFactsUrl('0002115436') ? load('XOM').companyfacts : null;
        return b ? { status: 200, ok: true, headers: { get: () => null }, json: async () => b } : { status: 404, ok: false, headers: { get: () => null }, json: async () => ({}) };
    } });
    await assert.rejects(client.statements('XOM'), (e) => e.code === 'no-10k', 'the successor is used (its facts in this fixture predate the 10-K)');
    assert.ok(!urls.includes(submissionsUrl('0000034088')), 'the predecessor is not consulted');
});

out('\nhandler\n');
await test('status codes: 400 bad ticker, 500 not configured, 200 statements, 422 no statements, 503 busy', async () => {
    assert.equal((await statementsResponse({}, {})).status, 400);
    const nc = await statementsResponse({ ticker: 'MCD' }, {});
    assert.equal(nc.status, 500); assert.equal(nc.body.error.code, 'not-configured');
    const { client } = mockSec();
    const ok = await statementsResponse({ ticker: 'mcd' }, {}, { client });
    assert.equal(ok.status, 200); assert.equal(ok.body.statements.profile.symbol, 'MCD');
    const save = await statementsResponse({ ticker: 'SAVE' }, {}, { client });
    assert.equal(save.status, 422); assert.equal(save.body.error.code, 'missing-required');
    const busy = mockSec({ script: { [companyFactsUrl('0000063908')]: [429, 429, 429] } });
await test('operating leases: the liability read for display (outside the fingerprint), never scored; current + noncurrent when no total is filed', () => {
    const f = load('AAPL'), st0 = adapt('AAPL');
    const fact = (v) => ({ units: { USD: [{ end: st0.period.end, val: v, accn: st0.period.accession, fy: st0.period.fiscalYear, fp: 'FY', form: '10-K', filed: st0.period.filed }] } });
    delete f.companyfacts.facts['us-gaap'].OperatingLeaseLiability;
    f.companyfacts.facts['us-gaap'].OperatingLeaseLiabilityCurrent = fact(1.5 * M);
    f.companyfacts.facts['us-gaap'].OperatingLeaseLiabilityNoncurrent = fact(9 * M);
    const st = fromCompanyFacts(f.companyfacts, { submissions: f.submissions, ticker: 'AAPL', fetchedAt: '2026-10-12T00:00:00.000Z' });
    assert.deepEqual(st.leases, { liability: 10.5 * M, current: 1.5 * M, tag: 'OperatingLeaseLiabilityCurrent + OperatingLeaseLiabilityNoncurrent' });
    const plain = structuredClone(st); delete plain.leases;
    assert.equal(calculateFullScore(structuredClone(st), 'Technology').total, calculateFullScore(plain, 'Technology').total, 'never scored');
});
await test('debt due in year two: read from the maturity table when filed (display only, outside the fingerprint); nothing when not reported', () => {
    const f = load('AAPL'), st0 = adapt('AAPL');
    assert.equal(st0.debtMaturities, undefined, 'the trimmed fixture holds no year-two row');
    f.companyfacts.facts['us-gaap'].LongTermDebtMaturitiesRepaymentsOfPrincipalInYearTwo = { units: { USD: [{ end: st0.period.end, val: 10.5 * M, accn: st0.period.accession, fy: st0.period.fiscalYear, fp: 'FY', form: '10-K', filed: st0.period.filed }] } };
    const st = fromCompanyFacts(f.companyfacts, { submissions: f.submissions, ticker: 'AAPL', fetchedAt: '2026-10-12T00:00:00.000Z' });
    assert.deepEqual(st.debtMaturities, { yearTwo: 10.5 * M, tag: 'LongTermDebtMaturitiesRepaymentsOfPrincipalInYearTwo' });
    assert.equal(calculateFullScore(structuredClone(st), 'Technology').total, calculateFullScore(structuredClone(st0), 'Technology').total, 'never scored');
});
    const b = await statementsResponse({ ticker: 'MCD' }, {}, { client: busy.client });
    assert.equal(b.status, 503); assert.equal(b.headers['Retry-After'], '120'); assert.equal(b.body.statements, undefined);
});
await test('a refusal by kind keeps its code and message (owner, 2026-10-23): bank, not covered and classification needed are 422s, never "fetch-failed"', async () => {
    const codes = fs.readFileSync(new URL('./canonical.js', import.meta.url), 'utf8').match(/this\.code = code;\s*\/\/ (.+)/)[1].split(' | ');
    for (const c of codes) assert.ok(HANDLER_STATUS[c], `${c}: no HTTP status`);
    for (const code of ['bank', 'not-covered', 'classification-needed']) {
        const client = { statements: async () => { throw new NoStatementsError(code, `X: refused (${code})`); } };
        const r = await statementsResponse({ ticker: 'ZZZZ' }, {}, { client });
        assert.equal(r.status, 422, code); assert.equal(r.body.error.code, code); assert.equal(r.body.error.message, `X: refused (${code})`);
    }
});

out('\nrevision 37: notes and loans payable, operating income per segment (KBH)\n');
await test('NotesAndLoansPayable is the debt total when no other debt line is read; operating income summed per segment only when the segments make the whole', () => {
    const g = JSON.parse(fs.readFileSync(new URL('./fixtures/gold-extended/KBH.json', import.meta.url), 'utf8'));
    const run = (gold) => fromCompanyFacts(gold.companyfacts, { submissions: gold.submissions, ticker: 'KBH', fetchedAt: '2026-10-12T00:00:00.000Z', faceTags: gold.faceTags });
    const st = run(g);
    assert.equal(st.balance.totalDebt, 1692977000);
    assert.equal(st.balance.shortTermDebt, 800000, 'the maturity table\'s next twelve months');
    assert.equal(st.balance.longTermDebt, 1692177000);
    assert.equal(st.income.operatingIncome, 525252000, 'Homebuilding 507,063 + Financial services 18,189');
    assert.match(st.sources.origin['income.operatingIncome'], /derived: operating income printed per segment/);
    // no maturity table: the total only, short-term debt stays missing
    const noMat = structuredClone(g); delete noMat.companyfacts.facts['us-gaap'].LongTermDebtMaturitiesRepaymentsOfPrincipalInNextTwelveMonths;
    const a = run(noMat);
    assert.equal(a.balance.totalDebt, 1692977000); assert.equal(a.balance.shortTermDebt, undefined);
    // another debt tag read: NotesAndLoansPayable is not added
    const other = structuredClone(g); other.companyfacts.facts['us-gaap'].LongTermDebtNoncurrent = { units: { USD: [{ end: st.period.end, val: 1000e6, accn: st.period.accession, fy: st.period.fiscalYear, fp: 'FY', form: '10-K', filed: st.period.filed }] } };
    assert.equal(run(other).balance.longTermDebt, 1000e6);
    // the segments' pre-tax income does not add up to the total (a corporate line): not read
    const corp = structuredClone(g); const rows = corp.faceTags.rows.income;
    rows[rows.map((r) => r.element).lastIndexOf('IncomeLossFromContinuingOperationsBeforeIncomeTaxesDomestic')].value -= 10e6;
    const c = run(corp); assert.doesNotMatch(String(c.sources.origin['income.operatingIncome']), /per segment/, 'not summed; the approximate tier (pre-tax income + interest) applies instead');
    // a legal entity's copy (a combined 10-K) is never summed
    const ent = structuredClone(g); for (const r of ent.faceTags.rows.income) if (r.element === 'ProductOrServiceAxis') r.element = 'LegalEntityAxis';
    assert.doesNotMatch(String(run(ent).sources.origin['income.operatingIncome']), /per segment/);
});

const rPage = (rows) => `<html><body><table class="report" border="0"><tr><th class="tl" rowspan="2"><div><strong>CONSOLIDATED STATEMENTS OF OPERATIONS - USD ($) $ in Thousands</strong></div></th><th class="th" colspan="2"><div>12 Months Ended</div></th></tr><tr><th class="th"><div>Nov. 30, 2025</div></th><th class="th"><div>Nov. 30, 2024</div></th></tr>${rows.map((r) => `<tr class="re"><td class="pl"><a onclick="Show.showAR( this, 'defref_${r.el.includes('_') ? r.el : `us-gaap_${r.el}`}', window );">${r.label}</a></td>${r.cells.map((c) => `<td class="${c === null ? 'text' : 'nump'}">${c === null ? '&#160;' : c}<span></span></td>`).join('')}</tr>`).join('')}</table></body></html>`;
await test('revision 37: a segment\'s copy of the statement below its member row is read; a legal entity\'s copy still ends the page', async () => {
    const pageOf = (axis) => rPage([
        { el: 'Revenues', label: 'Revenues', cells: ['$ 100', '$ 90'] },
        { el: 'IncomeLossFromContinuingOperationsBeforeIncomeTaxesDomestic', label: 'Total pretax income', cells: ['30', '20'] },
        { el: `srt_${axis}`, label: 'Homebuilding', cells: [null, null] },
        { el: 'Revenues', label: 'Revenues', cells: ['95', '85'] },
        { el: 'OperatingIncomeLoss', label: 'Operating income', cells: ['25', '15'] }]);
    const reports = [{ category: 'Statements', longName: 'CONSOLIDATED STATEMENTS OF OPERATIONS', file: 'R4.htm' }];
    const seg = await faceTagsOf(reports, async () => pageOf('ProductOrServiceAxis'));
    assert.deepEqual(seg.rows.income.map((r) => [r.element, r.value, r.dimensional]), [['Revenues', 100e3, false], ['IncomeLossFromContinuingOperationsBeforeIncomeTaxesDomestic', 30e3, false], ['ProductOrServiceAxis', null, false], ['Revenues', 95e3, true], ['OperatingIncomeLoss', 25e3, true]], 'the copy\'s rows are per member (dimensional): the line rules never read them');
    const ent = await faceTagsOf(reports, async () => pageOf('LegalEntityAxis'));
    assert.deepEqual(ent.rows.income.map((r) => r.element), ['Revenues', 'IncomeLossFromContinuingOperationsBeforeIncomeTaxesDomestic', 'LegalEntityAxis']);
});

out('\nrevision 120: reader fixes from the outside review, round 2\n');
{
    const fx = (t) => JSON.parse(fs.readFileSync(new URL(`./fixtures/reader-120/${t}.json`, import.meta.url), 'utf8'));
    const read = (t, opts = {}) => { const g = fx(t); return fromCompanyFacts(g.companyfacts, { submissions: g.submissions, ticker: t, fetchedAt: '2026-10-27T00:00:00.000Z', faceTags: opts.noFace ? undefined : g.faceTags }); };
    await test('Performant FY2024: only the printed instrument is read (LongTermNotesPayable 8.0M), not the same loan again from its debt note (LineOfCredit)', () => {
        const st = read('PFMT');
        assert.equal(st.balance.longTermDebt, 8e6); assert.equal(st.balance.totalDebt, 8e6);
        assert.match(st.sources.origin['balance.longTermDebt'], /LongTermNotesPayable/); assert.doesNotMatch(st.sources.origin['balance.longTermDebt'], /LineOfCredit/);
        assert.equal(read('PFMT', { noFace: true }).balance.longTermDebt, 16e6, 'without the printed statements every instrument tag is still summed');
    });
    await test('Personalis FY2024: a loan tagged only in a note is read when it is the only borrowing (inside "Accrued and other current liabilities")', () => {
        const st = read('PSNL');
        assert.equal(st.balance.shortTermDebt, 1669000); assert.match(st.sources.origin['balance.shortTermDebt'], /tagged only in a note/);
        assert.equal(st.balance.totalDebt, 1669000);
    });
    await test('Atmos FY2025: the comprehensive-income page is its only income statement, so its "Purchased gas cost" is the cost of revenue', async () => {
        const st = read('ATO');
        assert.equal(st.income.costOfRevenue, 1066054000); assert.match(st.sources.origin['income.costOfRevenue'], /Purchased gas cost/);
        const page = rPage([{ el: 'Revenues', label: 'Operating revenues', cells: ['$ 100', '$ 90'] }, { el: 'NetIncomeLoss', label: 'Net income', cells: ['20', '15'] }]);
        const only = [{ category: 'Statements', longName: 'CONSOLIDATED STATEMENTS OF COMPREHENSIVE INCOME', file: 'R5.htm' }];
        assert.deepEqual((await faceTagsOf(only, async () => page)).rows.income.map((r) => r.element), ['Revenues', 'NetIncomeLoss'], 'the only income statement');
        const both = [{ category: 'Statements', longName: 'CONSOLIDATED STATEMENTS OF OPERATIONS', file: 'R4.htm' }, ...only];
        let read5 = false;
        await faceTagsOf(both, async (f) => { if (f === 'R5.htm') read5 = true; return page; });
        assert.equal(read5, false, 'beside a statement of operations, a comprehensive-income page stays skipped');
    });
    await test('Reynolds and Planet 13: IncomeLossFromContinuingOperations printed as income from operations above the pre-tax and tax lines is operating income; below them it stays rejected', () => {
        const r = read('REYN'); assert.equal(r.income.operatingIncome, 492e6); assert.doesNotMatch(String(r.sources.fields?.['income.operatingIncome'] ?? ''), /^approximate/);
        const p = read('PLNH'); assert.equal(p.income.operatingIncome, -59287682);
        const below = { income: [{ element: 'IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest', label: 'Income before income taxes' }, { element: 'IncomeTaxExpenseBenefit', label: 'Income tax' }, { element: 'IncomeLossFromContinuingOperations', label: 'Income from operations' }] };
        assert.equal(operatingAboveTax('income.operatingIncome', below.income[2], below), false);
        const above = { income: [below.income[2], below.income[0], below.income[1]] };
        assert.equal(operatingAboveTax('income.operatingIncome', above.income[0], above), true);
    });
}

out('\nair traffic liability (information only)\n');
test('read from a printed line or a per-member line; none for other companies; cash net of it as information, never scored', () => {
    const ual = airTrafficLine([{ prefix: 'ual', element: 'ContractWithCustomerLiabilityCurrentAdvanceTicketSales', label: 'Advance ticket sales', value: 8131e6 }]);
    assert.deepEqual(ual, { value: 8131e6, label: 'Advance ticket sales', tag: 'ual:ContractWithCustomerLiabilityCurrentAdvanceTicketSales', how: 'printed line' });
    const dal = airTrafficLine([{ prefix: 'srt', element: 'ProductOrServiceAxis', label: 'Air traffic liability', value: null },
        { prefix: 'us-gaap', element: 'ContractWithCustomerLiabilityCurrent', label: 'Deferred revenue liability, current', value: 7157e6 },
        { prefix: 'srt', element: 'ProductOrServiceAxis', label: 'Loyalty program deferred revenue', value: null },
        { prefix: 'us-gaap', element: 'ContractWithCustomerLiabilityCurrent', label: 'Deferred revenue liability, current', value: 4876e6 }]);
    assert.equal(dal.value, 7157e6); assert.equal(dal.how, 'printed per member');
    assert.equal(airTrafficLine([{ prefix: 'us-gaap', element: 'AccountsPayableCurrent', label: 'Accounts payable', value: 1e9 }]), null);
    console.log = console.warn = () => {};
    const f = richCompany(), plain = calculateFullScore(structuredClone(f), 'Airlines');
    const g = { ...richCompany(), airTraffic: { value: 2e9, label: 'Air traffic liability', tag: 'us-gaap:X', how: 'printed line' } };
    const r = calculateFullScore(structuredClone(g), 'Airlines');
    const x = r.information.cashNetOfAirTrafficLiability;
    assert.equal(x.airTrafficLiability, 2e9); assert.equal(x.value, x.cashAndShortTermInvestments - 2e9);
    assert.ok(x.coverage < x.coverageAsScored, 'the implied coverage is lower');
    assert.equal(r.total, plain.total, 'never scored');
    assert.equal(plain.information.cashNetOfAirTrafficLiability, undefined);
});

out('\nrevision 27 data rules (docs/data-check-review-notes-2026-10-16.md), against the printed 10-K amounts\n');
const R27 = (t) => JSON.parse(fs.readFileSync(new URL(`rev27/${t}.json`, FIX), 'utf8'));
const adapt27 = (t, { face = true, edit } = {}) => { const f = R27(t); if (edit) edit(f); return fromCompanyFacts(f.companyfacts, { submissions: f.submissions, ticker: t, fetchedAt: '2026-10-17T00:00:00.000Z', faceTags: face ? f.faceTags : null }); };
const K = 1000;
const scoreOf = (st) => { const { log, warn } = console; console.log = console.warn = () => {}; try { return calculateFullScore(structuredClone(st), 'Retail'); } finally { console.log = log; console.warn = warn; } };
await test('BBW: operating income = printed gross profit 295,629 - SG&A 229,203 = 66,426 (derived), only with the face and a complete set', () => {
    const st = adapt27('BBW');
    assert.equal(st.income.operatingIncome, (295629 - 229203) * K);
    assert.match(st.sources.origin['income.operatingIncome'], /derived: gross profit - operating expenses printed between gross profit and pre-tax income \(SellingGeneralAndAdministrativeExpense\)/);
    assert.equal(st.income.incomeBeforeTax, 67227 * K, 'printed total income before income taxes');
    assert.equal(scoreOf(st).scores.debtToEBITDA.state, 'derivable', 'scored as derived, not approximate');   // revision 115: the operating margin is information
    assert.equal(adapt27('BBW', { face: false }).income.operatingIncome, undefined, 'no face: no derivation');
    const noSga = adapt27('BBW', { edit: (f) => { delete f.companyfacts.facts['us-gaap'].SellingGeneralAndAdministrativeExpense; } });
    assert.equal(noSga.income.operatingIncome, undefined, 'a line between gross profit and pre-tax income without a value: the set is incomplete, no derivation');
});
// revision 34: a printed total tagged OperatingExpenses (BBW's face rearranged, the total added as a fact)
const withOpexTotal = (order, total) => (f) => {
    const us = f.companyfacts.facts['us-gaap'], sga = us.SellingGeneralAndAdministrativeExpense.units.USD;
    us.OperatingExpenses = { units: { USD: sga.map((x) => ({ ...x, val: x === sga.at(-1) ? total : x.val })) } };
    f.faceTags.D = [...f.faceTags.D, 'OperatingExpenses'];
    const rows = f.faceTags.rows.income, by = (e) => rows.find((r) => r.element === e);
    const head = rows.slice(0, rows.findIndex((r) => r.element === 'GrossProfit') + 1), pi = rows.findIndex((r) => /BeforeIncomeTaxes/.test(r.element));
    f.faceTags.rows.income = [...head, ...order.map((e) => (e === 'OperatingExpenses' ? { prefix: 'us-gaap', element: e, label: 'Total', value: total, dimensional: false } : by(e))), ...rows.slice(pi)];
};
await test('revision 34: gross profit - the printed total operating expenses, not when an interest line is printed above the total (FCFS, LOW, GCP)', () => {
    const ok = adapt27('BBW', { edit: withOpexTotal(['SellingGeneralAndAdministrativeExpense', 'OperatingExpenses', 'InterestIncomeExpenseNonoperatingNet'], 229203 * K) });
    assert.equal(ok.income.operatingIncome, (295629 - 229203) * K);
    assert.match(ok.sources.origin['income.operatingIncome'], /total operating expenses printed \(OperatingExpenses\)/);
    const bad = adapt27('BBW', { edit: withOpexTotal(['SellingGeneralAndAdministrativeExpense', 'InterestIncomeExpenseNonoperatingNet', 'OperatingExpenses'], (229203 - 801) * K) });
    assert.doesNotMatch(String(bad.sources.origin['income.operatingIncome'] ?? ''), /total operating expenses/, 'a total below an interest line is "total expenses and other income": its result is pre-tax income');
});
await test('RRC: pre-tax income from the oil-and-gas tag only as the face\'s pre-tax line (831,690); operating income approximate 831,690 + interest 104,897', () => {
    const st = adapt27('RRC');
    assert.equal(st.income.incomeBeforeTax, 831690 * K);
    assert.match(st.sources.origin['income.incomeBeforeTax'], /ResultsOfOperationsIncomeBeforeIncomeTaxes \(the face's pre-tax line\)/);
    assert.equal(st.income.interestExpense, 104897 * K);
    assert.equal(st.income.operatingIncome, (831690 + 104897) * K);
    assert.match(st.sources.origin['income.operatingIncome'], /approximate: pre-tax income \+ interest expense/);
    const offFace = adapt27('RRC', { edit: (f) => { f.faceTags = { ...f.faceTags, D: f.faceTags.D.filter((x) => x !== 'ResultsOfOperationsIncomeBeforeIncomeTaxes') }; } });
    assert.equal(offFace.income.incomeBeforeTax, undefined, 'the tag off the face: a supplementary disclosure, not read');
});
await test('KFRC: no interest expense line; cash interest paid 3,756 stands in (approximate), EBITDA/Interest scored as approximate', () => {
    const st = adapt27('KFRC');
    assert.equal(st.income.interestExpense, 3756 * K);
    assert.match(st.sources.origin['income.interestExpense'], /approximate: interest paid \(cash flow statement, InterestPaidNet\)/);
    assert.equal(st.income.operatingIncome, 50077 * K, 'the printed income from operations is read as before');
    assert.equal(scoreOf(st).scores.ebitdaToInterest.state, 'derivable (approximate)');
});

out('\nrevision 36: history and the bankruptcy 8-K (history.js), point in time\n');
{
    const subs = { cik: '1', filings: { recent: { form: ['8-K', '10-K', '8-K', '10-K', '10-K/A', '10-K', '8-K'], filingDate: ['2026-03-01', '2026-02-20', '2025-06-01', '2025-02-20', '2024-05-01', '2024-02-20', '2024-12-01'],
        accessionNumber: ['a', 'k26', 'b', 'k25', 'ka', 'k24', 'c'], items: ['1.03', '', '2.02', '', '', '', '1.03'] } } };
    await test('earlier original 10-Ks, newest first, before the scored filing; 10-K/A left out', () => {
        assert.deepEqual(earlierTenKs(subs, { before: '2026-02-20' }).map((x) => x.accession), ['k25', 'k24']);
    });
    await test('submissions cut at a date keep only what was filed by then', () => {
        assert.deepEqual(cutSubmissions(subs, '2025-02-20').filings.recent.accessionNumber, ['k25', 'ka', 'k24', 'c']);
    });
    await test('history: the two previous fiscal years, distinct, newest first, before the period end', () => {
        const y = (end) => ({ periodEnd: end });
        assert.deepEqual(historyFrom([y('2025-12-31'), y('2024-12-31'), y('2024-12-31'), y('2023-12-31'), y('2022-12-31')], '2025-12-31').map((x) => x.periodEnd), ['2024-12-31', '2023-12-31']);
        assert.deepEqual(historyFrom([null, y('2024-12-31')], '2025-12-31').map((x) => x.periodEnd), ['2024-12-31'], 'an unreadable 10-K gives no year');
    });
    await test('bankruptcy filed: an 8-K item 1.03 in the 12 months up to the read date, the latest; none outside the window', () => {
        assert.deepEqual(bankruptcyFiledOf(subs, '2026-10-12'), { date: '2026-03-01', accession: 'a' });
        assert.deepEqual(bankruptcyFiledOf(subs, '2025-06-30'), { date: '2024-12-01', accession: 'c' });
        assert.equal(bankruptcyFiledOf(subs, '2027-03-02'), null, 'more than 12 months before');
    });
    await test('an earlier 10-K the adapter cannot read gives no year (never throws)', () => {
        assert.equal(yearFromEarlierTenK({ facts: {} }, subs, { accession: 'k25', filed: '2025-02-20' }), null);
    });
}

out('\nrevision 39: debt totals (DHI, OPAL), against the printed 10-K amounts\n');
const R39 = (t) => JSON.parse(fs.readFileSync(new URL(`rev39/${t}.json`, FIX), 'utf8'));
const adapt39 = (t, edit) => { const f = R39(t); if (edit) edit(f); return fromCompanyFacts(f.companyfacts, { submissions: f.submissions, ticker: t, fetchedAt: '2026-10-19T00:00:00.000Z', faceTags: f.faceTags }); };
await test('revision 39: NotesPayable is the borrowings total when no other debt line is read; short-term from the maturity table (DHI: printed 5,965.5, 1.6B due in fiscal 2026)', () => {
    const st = adapt39('DHI');
    assert.equal(st.balance.totalDebt, 5965.5e6);
    assert.equal(st.balance.shortTermDebt, 1600e6);
    assert.equal(st.balance.longTermDebt, 5965.5e6 - 1600e6);
    assert.match(st.sources.origin['balance.totalDebt'], /tag NotesPayable \(notes and loans payable, the borrowings total\)/);
    const noTable = adapt39('DHI', (f) => { delete f.companyfacts.facts['us-gaap'].LongTermDebtMaturitiesRepaymentsOfPrincipalInNextTwelveMonths; });
    assert.equal(noTable.balance.totalDebt, 5965.5e6, 'no maturity table: the total still counts');
    assert.equal(noTable.balance.shortTermDebt, undefined, 'no maturity table: short-term debt stays missing');
});
await test('revision 39: a notes-payable subtotal is not the total (TRN FY2014 shape: other borrowing lines printed beside it, a larger debt total filed)', () => {
    const asTrn = (f) => {
        const us = f.companyfacts.facts['us-gaap'], np = us.NotesPayable.units.USD, last = np.at(-1);
        us.OtherBorrowings = { units: { USD: [{ ...last, val: 1515.9e6 }] } };
        const bal = f.faceTags.rows.balance, i = bal.findIndex((r) => r.element === 'NotesPayable');
        bal.splice(i + 1, 0, { prefix: 'us-gaap', element: 'OtherBorrowings', label: 'Partially-owned subsidiaries', value: 1515.9e6, dimensional: false });
    };
    const st = adapt39('DHI', asTrn);
    assert.equal(st.balance.totalDebt, undefined, 'a subtotal is not read as the total');
    const larger = adapt39('DHI', (f) => { const us = f.companyfacts.facts['us-gaap']; us.DebtAndCapitalLeaseObligations = { units: { USD: [{ ...us.NotesPayable.units.USD.at(-1), val: 9000e6 }] } }; f.faceTags.rows = null; });
    assert.equal(larger.balance.totalDebt === 5965.5e6, false, 'a larger borrowing tag: NotesPayable is not the total');
    const loansAsset = adapt39('DHI');
    assert.equal(loansAsset.balance.totalDebt, 5965.5e6, '"Mortgage loans held for sale" is an asset line, not a borrowing beside it');
});
await test('revision 39: the current maturities taken from the maturity table come out of the LongTermDebt total (OPAL: no LongTermDebtCurrent; data check passes)', () => {
    const st = adapt39('OPAL');
    // Note 6: principal 361,267 (term loan 321,618, revolver 20,000, Sunoma 19,090, equipment 559); current portion 15,062
    assert.equal(st.balance.longTermDebt, (361267 - 15062) * 1000);
    assert.equal(st.balance.shortTermDebt, (15062 + 1245) * 1000, 'current maturities + current finance-lease liability');
    assert.match(st.sources.origin['balance.longTermDebt'], /LongTermDebt - LongTermDebtMaturitiesRepaymentsOfPrincipalInNextTwelveMonths \(no LongTermDebtCurrent/);
    assert.ok(!st.dataChecks.failed.some((c) => /long-term debt <= noncurrent/.test(c.name)), 'long-term debt within noncurrent liabilities');
});

await test('non-scoring standard lines (brief 2.4): 31 canonical lines (revision 44: the operating lease lines; the current part display only), 2 non-scoring (net PP&E, depreciation), the prior year-end balance sheet from the same 10-K', () => {
    assert.equal(Object.values(CANONICAL_FIELDS).flat().length, 31);
    // work-order step 7, part A: the NEW ratios' information lines after them (sec-tags.js NEW_RATIO_LINES), outside the fingerprint
    assert.deepEqual(CANONICAL_INFO_FIELDS.extraLines, ['propertyPlantEquipmentNet', 'depreciation', 'operatingLeaseCost', 'contractAssetsCurrent', 'contractLiabilitiesCurrent', 'contractLiabilitiesNoncurrent', 'goodwill', 'intangibleAssets', 'capitalizedSoftware', 'explorationExpense', 'oilAndGasImpairment', 'operatingCapitalChange', 'currentMaturities', 'incomeTaxesPaid']);
    assert.deepEqual(PRIOR_FIELDS, [...CANONICAL_FIELDS.balance, 'propertyPlantEquipmentNet']);
    const st = adapt('AAPL');
    // depreciation on its own (the Depreciation tag), never the D&A total
    assert.equal(st.extraLines.depreciation, 8000e6);
    assert.equal(st.extraLines.origin.depreciation, 'tag Depreciation');
    assert.notEqual(st.extraLines.depreciation, st.cashFlow.depreciationAndAmortization);
    // the comparative column: the prior year-end of the same filing, read from that filing's facts
    assert.equal(st.prior.periodEnd, '2024-09-28');
    assert.equal(st.prior.balance.totalAssets, 364980e6);
    assert.match(st.prior.source, /comparative column/);
    // non-scoring: the scored statement is unchanged by them, and a read for the history alone skips the comparative read
    const f = load('AAPL');
    const year = fromCompanyFacts(f.companyfacts, { submissions: f.submissions, ticker: 'AAPL', fetchedAt: '2026-10-12T00:00:00.000Z', priorRead: true });
    assert.equal(year.prior, undefined);
    assert.deepEqual(year.balance, st.balance);
    assert.deepEqual(year.cashFlow, st.cashFlow);
});

out('\nrevision 42: D&A and capex tags above total assets, and the scale-mismatch check (sec-tags.js SCALE)\n');
// AAPL's recorded facts with one fact of the fiscal year multiplied: a tag filed at the wrong scale (ATRION FY2019's
// Depreciation, 1,000 times its DepreciationAndAmortization; Hill-Rom FY2021's balance sheet in thousands)
const planted = (edits) => {
    const f = load('AAPL'), cf = structuredClone(f.companyfacts);
    for (const [tag, k] of Object.entries(edits)) for (const x of cf.facts['us-gaap'][tag].units.USD) if (x.end === '2025-09-27' && /^10-K/.test(x.form)) x.val *= k;
    return fromCompanyFacts(cf, { submissions: f.submissions, ticker: 'AAPL', fetchedAt: '2026-10-12T00:00:00.000Z' });
};
await test('a D&A candidate above total assets is not read: the largest of the rest is (AAPL with Depreciation x 1,000)', () => {
    const st = planted({ Depreciation: 1000 });
    assert.equal(st.cashFlow.depreciationAndAmortization, adapt('AAPL').cashFlow.depreciationAndAmortization);
    assert.match(st.sources.origin['cashFlow.depreciationAndAmortization'], /tag DepreciationDepletionAndAmortization \(largest D&A candidate at or below total assets; not read, above total assets: tag Depreciation 8000000M, a tag filed at the wrong scale\)/);
});
await test('capex above total assets with no other candidate: blank, and free cash flow follows (D&A as maintenance capex, approximate)', () => {
    const st = planted({ PaymentsToAcquirePropertyPlantAndEquipment: 1000 });
    assert.equal(st.cashFlow.capitalExpenditure, undefined);
    assert.match(st.sources.origin['cashFlow.capitalExpenditure'], /not read: every capex candidate is above total assets \(tag PaymentsToAcquirePropertyPlantAndEquipment 12715000M\), a tag filed at the wrong scale$/);
    assert.equal(st.cashFlow.freeCashFlow, st.cashFlow.operatingCashFlow - st.cashFlow.depreciationAndAmortization);
    assert.match(st.sources.fields['cashFlow.freeCashFlow'], /^approximate: operating cash flow - D&A/);
});
await test('total assets below a thousandth of revenue: the data check fails (high flag, the score given) and the D&A rule is skipped', () => {
    const st = planted({ Assets: 1e-6, Depreciation: 1000 });
    const failedCheck = st.dataChecks.failed.find((x) => x.name === 'the balance sheet and income statement are tagged at different scales');
    assert.ok(failedCheck, JSON.stringify(st.dataChecks.failed.map((x) => x.name)));
    assert.equal(st.cashFlow.depreciationAndAmortization, 8000e9 + 0, 'the largest candidate stays: its bound, total assets, is mis-scaled');
    assert.equal(adapt('AAPL').dataChecks.failed.some((x) => /different scales/.test(x.name)), false, 'AAPL as filed passes');
});

out('\nreviewed filing readings (data-exceptions.js FILING_READINGS, 2026-10-21)\n');
await test('every filing reading names its accession, kind, filing, evidence with a printed page, its review date and the label shown on the score', async () => {
    const { FILING_READINGS } = await import('./data-exceptions.js');
    const KINDS = { balanceScale: (r) => r.factor > 1, tagNotRead: (r) => /^(income|balance|cashFlow)\./.test(r.field) && r.tag && Number.isFinite(r.printed), printedSum: (r) => /^(income|balance|cashFlow)\./.test(r.field) && r.tags?.length, asPrinted: (r) => !!r.check, otherTag: (r) => /^(income|balance|cashFlow)\./.test(r.field) && r.tag && /^[DI]$/.test(r.period) };
    for (const [accn, r] of Object.entries(FILING_READINGS)) {
        assert.match(accn, /^\d{10}-\d{2}-\d{6}$/, accn);
        assert.ok(KINDS[r.kind]?.(r), `${accn}: kind ${r.kind}`);
        assert.match(r.filing, /^10-K(\/A)? FY\d{4}$/, accn);
        assert.match(r.evidence, /page \S+/, `${accn}: the evidence cites a printed page`);
        assert.match(r.reviewed, /^\d{4}-\d{2}-\d{2}$/, accn);
        assert.match(r.label, /^reviewed: .+, 10-K p\. \S+$/, `${accn}: the label shown on the score names the page`);
    }
});

out('\nthe reading rules of the next scoring revision (owner, 2026-10-22, #196): captive finance, the lease maturity table, revenue at or below 0\n');
// GM's FY2025 balance sheet as printed (0001467858-26-000013): Automotive and GM Financial, each with its debt lines
const gmFace = [
    { prefix: 'us-gaap', element: 'Liabilities', label: 'Total liabilities', value: 200000e6 },
    { prefix: 'gm', element: 'BusinessGroupAxis', label: 'Automotive', value: null },
    { prefix: 'us-gaap', element: 'DebtCurrent', label: 'Short-term debt and current portion of long-term debt (Note 13)', value: 656e6 },
    { prefix: 'us-gaap', element: 'LongTermDebtAndCapitalLeaseObligations', label: 'Long-term debt (Note 13)', value: 15591e6 },
    { prefix: 'gm', element: 'BusinessGroupAxis', label: 'GM Financial', value: null },
    { prefix: 'us-gaap', element: 'DebtCurrent', label: 'Short-term debt and current portion of long-term debt (Note 13)', value: 35012e6 },
    { prefix: 'us-gaap', element: 'LongTermDebtAndCapitalLeaseObligations', label: 'Long-term debt (Note 13)', value: 79018e6 }
];
await test('captive finance: a reviewed company\'s debt is its members\' debt with the finance arm left out, whatever the tags read (GM FY2025: Automotive $16,247M; GM Financial $114,030M left out)', () => {
    const asGm = (f) => { f.companyfacts.cik = 1467858; f.faceTags.balanceAll = gmFace; };
    const st = adapt39('DHI', asGm);
    assert.equal(st.balance.totalDebt, 16247e6);
    assert.equal(st.balance.shortTermDebt, 656e6);
    assert.equal(st.balance.longTermDebt, 15591e6);
    assert.match(st.sources.fields['balance.totalDebt'], /^derived: industrial debt only \(captive finance, reviewed: GM\): Automotive \$16\.2B; finance arm left out: GM Financial \$114\.0B$/);
    // the look-back passes the same member lines (scripts/refs/captive-finance-debt.json): the same debt
    const f = R39('DHI'); f.companyfacts.cik = 1467858;
    const lb = fromCompanyFacts(f.companyfacts, { submissions: f.submissions, ticker: 'GM', fetchedAt: '2026-10-19T00:00:00.000Z', faceTags: f.faceTags, captiveLines: memberLinesFromFace(gmFace, CAPTIVE_FINANCE['0001467858']) });
    assert.equal(lb.balance.totalDebt, 16247e6);
    // a company not on the list: the rows change nothing (DHI's notes payable, 5,965.5)
    assert.equal(adapt39('DHI', (x) => { x.faceTags.balanceAll = gmFace; }).balance.totalDebt, 5965.5e6);
    // no member line printed on the reviewed axis: the tag read stands
    assert.equal(adapt39('DHI', (x) => { x.companyfacts.cik = 1467858; x.faceTags.balanceAll = gmFace.filter((r) => !/Axis$/.test(r.element)); }).balance.totalDebt, 5965.5e6);
});
await test('captive finance: the finance arm is named by the reviewed list, never by a pattern; nested headings; a member\'s total counted once', () => {
    const gm = CAPTIVE_FINANCE['0001467858'];
    // a member named like a finance product (a revolving credit facility) is debt: only the reviewed member is left out
    const lines = [{ member: 'Automotive', element: 'DebtCurrent', value: 1e9 }, { member: 'Revolving Credit Facility', element: 'LongTermDebt', value: 2e9 }, { member: 'GmFinancial', element: 'DebtCurrent', value: 50e9 }];
    assert.equal(industrialDebt(lines, gm).total, 3e9);
    // Ford FY2024: the members under a nested heading ("Operating Segments | Ford Credit")
    const ford = CAPTIVE_FINANCE['0000037996'];
    const fordFace = [
        { element: 'StatementBusinessSegmentsAxis', label: 'Ford Credit', value: null }, { element: 'NotesAndLoansReceivableNetCurrent', label: 'Finance receivables', value: 51850e6 },
        { element: 'ConsolidationItemsAxis', label: 'Operating Segments | Ford Credit', value: null }, { element: 'DebtCurrent', label: 'Total debt payable within one year', value: 53193e6 },
        { element: 'ConsolidationItemsAxis', label: 'Operating Segments | Company excluding Ford Credit', value: null }, { element: 'DebtCurrent', label: 'Total debt payable within one year', value: 1756e6 },
        { element: 'LongTermDebtAndCapitalLeaseObligations', label: 'Long-term debt', value: 18898e6 }];
    const r = industrialDebt(memberLinesFromFace(fordFace, ford), ford);
    assert.equal(r.total, 20654e6); assert.equal(r.current, 1756e6);
    // Textron prints "Debt" (LongTermDebt) beside its current portion and long-term debt: counted once
    assert.deepEqual(memberDebt([['LongTermDebtAndCapitalLeaseObligationsCurrent', 5e6], ['LongTermDebtAndCapitalLeaseObligations', 3534e6], ['LongTermDebt', 3539e6]]), { total: 3539e6, current: 5e6 });
    // a LongTermDebt that is not the sum of the other lines is added to them
    assert.deepEqual(memberDebt([['DebtCurrent', 100e6], ['LongTermDebt', 900e6]]), { total: 1000e6, current: 100e6 });
    // PACCAR: only the finance arm prints debt: industrial debt 0, read (not missing)
    const pcar = CAPTIVE_FINANCE['0000075362'];
    assert.deepEqual([industrialDebt([{ member: 'Financial Services', element: 'NotesPayable', value: 10647e6 }], pcar).total], [0]);
});
await test('captive finance, interest on the same footing (decision 2): the manufacturer\'s printed interest, the finance arm\'s left out; PACCAR 0; Textron and Lennar as read', () => {
    // GM FY2025: "Automotive interest expense" $727M under Automotive; GM Financial's inside its own expenses line
    const gmIncome = [
        { prefix: 'gm', element: 'BusinessGroupAxis', label: 'Automotive', value: null },
        { prefix: 'us-gaap', element: 'InterestExpenseNonoperating', label: 'Automotive interest expense', value: 727e6 },
        { prefix: 'gm', element: 'BusinessGroupAxis', label: 'GM Financial', value: null },
        { prefix: 'us-gaap', element: 'OperatingCostsAndExpenses', label: 'GM Financial interest, operating, and other expenses', value: 14295e6 }];
    const st = adapt39('DHI', (f) => { f.companyfacts.cik = 1467858; f.faceTags.balanceAll = gmFace; f.faceTags.incomeAll = gmIncome; });
    assert.equal(st.income.interestExpense, 727e6);
    assert.match(st.sources.fields['income.interestExpense'], /^derived: industrial interest only \(captive finance, reviewed: GM\): Automotive \$727M/);
    // GM FY2018: printed above the member sections, under its own tag
    assert.equal(industrialInterest(interestLinesFromFace([{ element: 'AutomotiveInterestExpense', label: 'Automotive interest expense', value: 655e6 }, { element: 'BusinessGroupAxis', label: 'Automotive [Member]', value: null }, { element: 'BusinessGroupAxis', label: 'GM Financial [Member]', value: null }], CAPTIVE_FINANCE['0001467858']), CAPTIVE_FINANCE['0001467858']).total, 655e6);
    // PACCAR: Financial Services' interest printed at the top and under its heading: industrial interest 0
    const pcar = CAPTIVE_FINANCE['0000075362'];
    const pcarIncome = [{ element: 'InterestAndOtherBorrowingExpense', label: 'Interest and other borrowing expenses', value: 783e6 },
        { element: 'ProductOrServiceAxis', label: 'Truck, Parts and Other', value: null }, { element: 'OtherNonoperatingIncomeExpense', label: 'Interest and other expenses (income), net', value: 284.3e6 },
        { element: 'ProductOrServiceAxis', label: 'Financial Services', value: null }, { element: 'InterestAndOtherBorrowingExpense', label: 'Interest and other borrowing expenses', value: 783e6 }];
    assert.equal(industrialInterest(interestLinesFromFace(pcarIncome, pcar), pcar).total, 0);
    // Textron (one consolidated net interest with the Finance group's inside) and Lennar (none): the read stands
    for (const cik of ['0000217346', '0000920760']) assert.equal(industrialInterest([{ member: null, element: 'InterestExpense', value: 1e8 }], CAPTIVE_FINANCE[cik]), null);
});
await test('a reviewed captive-finance debt of 0 is not held by the 2.12 limit (decision 2); a debt read as 0 otherwise is', () => {
    const base = adapt39('DHI');
    const zero = (stamp) => { const s = structuredClone(base); for (const f of ['totalDebt', 'shortTermDebt', 'longTermDebt']) s.balance[f] = 0; s.income.interestExpense = 0.02 * s.income.revenue;
        for (const f of ['balance.totalDebt', 'balance.shortTermDebt', 'balance.longTermDebt']) s.sources.fields[f] = stamp; return calculateFullScore(s, 'Industrials'); };
    assert.ok(zero('defined zero: no borrowings filed (read as zero)').ruleEffects.definedZeroDebt?.limited, 'read as 0: limited');
    assert.equal(zero('derived: industrial debt only (captive finance, reviewed: PCAR): no debt printed outside the finance arm; finance arm left out: Financial Services $15.6B').ruleEffects.definedZeroDebt, undefined, 'a reviewed captive read: not limited');
});

await test('the lease maturity table: no lease liability tag, the liability is payments due less the discount (MCD FY2024: 15,950 - 4,206 = 11,744)', () => {
    const withTable = (f) => {
        const us = f.companyfacts.facts['us-gaap'], last = us.NotesPayable.units.USD.at(-1);
        for (const t of ['OperatingLeaseLiability', 'OperatingLeaseLiabilityCurrent', 'OperatingLeaseLiabilityNoncurrent']) delete us[t];
        us.LesseeOperatingLeaseLiabilityPaymentsDue = { units: { USD: [{ ...last, val: 15950e6 }] } };
        us.LesseeOperatingLeaseLiabilityUndiscountedExcessAmount = { units: { USD: [{ ...last, val: 4206e6 }] } };
    };
    const st = adapt39('DHI', withTable);
    assert.equal(st.balance.operatingLeaseLiabilities, 11744e6);
    assert.match(st.sources.origin['balance.operatingLeaseLiabilities'], /the lease maturity table: no lease liability tag/);
    assert.equal(st.sources.fields['balance.operatingLeaseLiabilities'], 'derived: the lease maturity table (payments due less the discount)');
    // a lease liability tag wins over the table
    const tagged = adapt39('DHI', (f) => { withTable(f); const us = f.companyfacts.facts['us-gaap']; us.OperatingLeaseLiability = { units: { USD: [{ ...us.NotesPayable.units.USD.at(-1), val: 12000e6 }] } }; });
    assert.equal(tagged.balance.operatingLeaseLiabilities, 12000e6);
});
await test('revenue: a revenue tag at or below 0 is skipped for the next tag above 0 (PSMT FY2015: Revenues 0, SalesRevenueNet the total)', () => {
    const zeroFirst = (v) => (f) => {
        const us = f.companyfacts.facts['us-gaap'], last = us.Revenues.units.USD.at(-1);
        us.RevenueFromContractWithCustomerExcludingAssessedTax = { units: { USD: [{ ...last }] } };
        last.val = v;
    };
    for (const v of [0, -104e6]) {
        const st = adapt39('DHI', zeroFirst(v));
        assert.equal(st.income.revenue, 34250.4e6, `Revenues ${v}`);
        assert.match(st.sources.origin['income.revenue'], /tag RevenueFromContractWithCustomerExcludingAssessedTax \(the first revenue tag, Revenues, reads -?[\d.]+M: a revenue tag at or below 0 is skipped\)/);
    }
    assert.equal(adapt39('DHI').income.revenue, 34250.4e6, 'a positive first tag is read as before');
});

out('\nrevision 46: reading fixes (owner, 2026-10-22, #202): the bank test, refused kinds, a pre-tax line under another tag\n');
{
    // a fact at the fixture's latest balance-sheet date (as its Liabilities fact)
    const atEnd = (f, tag, val) => { const us = f.companyfacts.facts['us-gaap']; const L = us.Liabilities.units.USD; const end = [...L].sort((a, b) => (a.end < b.end ? 1 : -1))[0].end; us[tag] = { units: { USD: L.filter((x) => x.end === end).map((x) => ({ ...x, val })) } }; return L.find((x) => x.end === end).val; };
    const asSic = (sic, ticker = 'ZZZZ') => { const f = load('AAPL'); f.submissions.sic = sic; return () => fromCompanyFacts(f.companyfacts, { submissions: f.submissions, ticker, fetchedAt: '2026-10-22T00:00:00.000Z' }); };
    await test('revision 47: refused by code with its reason (the Master\'s X1-X8, S3, H4); revision 46\'s refusals the same or stricter', () => {
        for (const [sic, code, reason] of [[6021, 'not-covered', 'financial institution'], [6211, 'not-covered', 'securities, fund or royalty vehicle'], [6282, 'not-covered', 'securities, fund or royalty vehicle'], [6792, 'not-covered', 'securities, fund or royalty vehicle'], [6331, 'not-covered', 'insurer'],
            [6411, 'not-covered', 'insurer'], [6798, 'not-covered', 'real estate'], [6510, 'not-covered', 'real estate'], [6770, 'not-covered', 'holding company or blank check'], [9995, 'not-covered', 'holding company or blank check'],
            [9721, 'not-covered', 'public administration'], [8600, 'not-covered', 'not-for-profit'], [6324, 'not-covered', 'not scored for now'], [9999, 'classification-needed', 'classification needed']]) {
            const e = refusal(asSic(String(sic)));
            assert.equal(e.code, code, String(sic)); assert.equal(e.detail.reason, reason, String(sic));
            assert.match(e.message, /\.$/, `${sic}: a refusal ends with a full stop (owner, 2026-10-24)`);
        }
        // a code no row lists, and a blank code: "classification needed", never a fallback
        assert.equal(refusal(asSic('0500')).code, 'classification-needed');
        assert.equal(refusal(asSic('')).code, 'classification-needed');
        assert.match(refusal(asSic('0500')).message, /: SIC 500 is not in Keen's industry codes; a reviewed classification is needed/);
        // the reason once (owner, 2026-10-23): the sub-sector by name and code, no second label
        assert.match(refusal(asSic('6331')).message, /: not scored\. Its sub-sector, Insurers \(except health\) \(SIC 6331\), needs other ratios and is outside the model\.$/);
        // the exceptions to a refusal: a reviewed industry (CRVL, an insurance agent's SIC; IREN, finance services), and the
        // codes the Master moves out of the financial range (6531 agents, 6552 developers, 6794 franchisors)
        assert.ok(asSic('6411', 'CRVL')().balance); assert.ok(asSic('6199', 'IREN')().balance);
        for (const sic of ['6531', '6552', '6794']) assert.ok(asSic(sic)().balance, sic);
        // a scored code keeps today's band group (no company moves in step 1)
        assert.equal(asSic('3561')().profile.subsector.id, 'M1');
        // a reviewed code (owner, 2026-10-22, on #205): CBRE filed under 6500 placed as 6531, TPL under 6792 as 1311; each takes
        // that code's sub-sector and step-1 band group; the same codes without the row stay refused
        for (const [sic, t, id, group] of [['6500', 'CBRE', 'B2', 'BusinessServices'], ['6792', 'TPL', 'E1', 'Energy']]) {   // revision 100: B2 on its own group (Industrials until then)
            const st = asSic(sic, t)();
            assert.equal(st.profile.subsector.id, id, t); assert.equal(industryOf(st.profile), group, t);
            assert.equal(st.profile.subsector.code, `reviewed, as SIC ${t === 'CBRE' ? 6531 : 1311}`);
            assert.equal(refusal(asSic(sic)).code, 'not-covered', sic);
        }
    });
    await test('the bank test: loans before the allowance (COF), or the printed loans line under a company tag (WFC), with deposits', () => {
        const f = load('AAPL'); const L = atEnd(f, 'Deposits', 0); atEnd(f, 'Deposits', 0.7 * L);
        const adaptBank = (edit, face) => { const x = structuredClone(f); edit?.(x); return () => fromCompanyFacts(x.companyfacts, { submissions: x.submissions, ticker: 'AAPL', fetchedAt: '2026-10-22T00:00:00.000Z', faceTags: face }); };
        // deposits alone are not a bank (loans unknown): scored
        assert.ok(adaptBank()().balance);
        assert.equal(refusal(adaptBank((x) => atEnd(x, 'FinancingReceivableExcludingAccruedInterestBeforeAllowanceForCreditLoss', 0.5 * L))).code, 'bank');
        const face = { rows: { balance: [{ prefix: 'wfc', element: 'FinancingReceivableAndNetInvestmentInLeaseExcludingAccruedInterestBeforeAllowanceForCreditLoss', label: 'Total loans', value: 0.5 * L, dimensional: false },
            { prefix: 'wfc', element: 'FinancingReceivableAndNetInvestmentInLeaseExcludingAccruedInterestAfterAllowanceForCreditLoss', label: 'Net loans', value: 0.49 * L, dimensional: false }], income: [], cash: [] } };
        assert.equal(refusal(adaptBank(null, face)).code, 'bank');
        assert.match(refusal(adaptBank(null, face)).message, /are outside the model\.$/, 'the bank refusal ends with a full stop');
        // a loans line held for sale is not the loans line
        const hfs = { rows: { balance: [{ prefix: 'us-gaap', element: 'LoansReceivableHeldForSaleNetNotPartOfDisposalGroup', label: 'Loans held for sale', value: 0.5 * L, dimensional: false }], income: [], cash: [] } };
        assert.ok(adaptBank(null, hfs)().balance);
    });
    await test('a reviewed reading, otherTag: the pre-tax line printed under another concept\'s tag is read from it, before operating income is derived from it (CASY)', async () => {
        const { FILING_READINGS } = await import('./data-exceptions.js');
        const r = FILING_READINGS['0000726958-26-000046'];
        assert.equal(r.kind, 'otherTag'); assert.equal(r.field, 'income.incomeBeforeTax'); assert.equal(r.tag, 'IncomeLossAttributableToParent');
        assert.match(r.evidence, /17,561,101 - cost of goods sold \$13,240,060 - operating expenses \$2,837,426 - depreciation and amortization \$449,958 - interest, net \$96,634 = \$937,023/);
        assert.equal(17561101 - 13240060 - 2837426 - 449958 - 96634, 937023, 'the printed lines reconcile');
    });
}

out(`\n${passed} passed, ${failed} failed\n`);
if (failed) process.exit(1);
