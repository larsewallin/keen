// The upload template (Workstream 3 release 1, docs/ws3-upload-step0-2026-10.md section 1; owner's answers 2026-10-21):
// the lines and questions the Excel template asks, as data. The parser (release 1, PR 2) and the PDF reader (later) both
// end in this structure, the "template values", which statements/upload-adapter.js turns into canonical statements.
// Pure; no network, no clock.
//
// Template values:
// {
//   version: 'KEEN-UPLOAD-2',
//   answers: { companyName, industry: { choice } | { sic }, framework, currency, units, basis, fiscalYearStart, fiscalYearEnd,
//              fiscalYear?, priorYearEnd?, hasCashFlowStatement, yearsOfAccounts? | yearFounded?, takesDeposits,
//              bankruptcy: { filed, date? }, goingConcern: { stated } },
//   current: { <line key>: { value, status } },   every line of TEMPLATE_LINES (current year / year-end)
//   prior:   { <line key>: { value, status } },   the prior year-end's balance-sheet lines, and the prior year's revenue,
//                                                 operating income and operating cash flow (the profit ceilings' history);
//                                                 with operating income not printed, its income before tax and interest
//                                                 expense (the SEC path's approximation; not cells of the version-2 workbook)
//   earlierYears: [{ periodEnd, revenue, operatingIncome, operatingCashFlow, incomeBeforeTax?, interestExpense? }]
//                                                 year -2 and earlier (optional)
// }
// Values are entered as printed, in the workbook's units, positive for a cost, an outflow or a liability; Keen applies
// the signs. A blank line carries a status (STATUS): a 0 is a value, never a blank.
import { CANONICAL_FIELDS, PRIOR_FIELDS } from './canonical.js';
import { ruleOfOrigin } from './lineRules.js';
import { EARNED_CEILINGS } from '../scoring-engine/calculateScore.js';

// version 2 (owner, 2026-10-21, on #177): the operating lease lines; a version-1 workbook is refused ("download the current
// template"), as no outside user had one
export const TEMPLATE_VERSION = 'KEEN-UPLOAD-2';
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

// A line's status. value: as printed; derived / approximate: the company computed or estimated it (labelled as such on the
// score); none: the company has none of it, or the statements print no such line (scored as the SEC path scores a blank:
// no inventory is not applicable, no borrowings a defined zero, a line Keen computes is computed); notProvided: it exists,
// or may, and is left out (missing, scores 0, shown as "not provided" with the line to add)
export const STATUS = Object.freeze({ value: 'value', derived: 'derived', approximate: 'approximate', none: 'none', notProvided: 'notProvided' });
export const VALUE_STATUSES = Object.freeze([STATUS.value, STATUS.derived, STATUS.approximate]);
export const UNITS = Object.freeze({ dollars: 1, thousands: 1e3, millions: 1e6 });
export const BASES = Object.freeze(['audited', 'reviewed', 'compiled', 'management']);
// owner, 2026-10-21 (question 4): US GAAP only in release 1; tax-basis and cash-basis statements are refused (backlog)
export const FRAMEWORKS = Object.freeze({ accepted: ['US GAAP'], refused: ['tax basis', 'cash basis', 'IFRS', 'other'] });

// Judgment values of the upload path (source register, kind "source"; owner 2026-10-21)
export const UPLOAD_RULES = Object.freeze({
    periodDays: Object.freeze({ min: 350, max: 380 }),        // the SEC path's duration rule (sec-adapter.js): full years, 52/53 weeks
    priorYearEndDays: Object.freeze({ min: 350, max: 380 }),  // the prior year-end one fiscal year before the current one
    balanceTolerance: 0.005,                                  // assets = liabilities + equity within 0.5% (statements/verify/checks.js TOLERANCE)
    revenueBelow: 10000,                                      // revenue under $10,000 after units: check the units (judgment)
    staleMonths: EARNED_CEILINGS.stale.months,                // the staleness ceiling's months, shown before upload
    minimumCoverage: 70,                                      // 2.2a (owner, 2026-10-21): fewer points with an input, no score
    pdfReadShare: 0.95                                        // the PDF reader reaches outside users at 95% of gold lines read correctly (question 12)
});

// Signs: 'any' lines may be negative as printed; 'positive' lines may not; 'outflow' lines are entered positive and stored
// negative (canonical capex and dividends paid are negative)
const SIGN = {
    'income.operatingIncome': 'any', 'income.netIncome': 'any', 'income.incomeBeforeTax': 'any', 'income.incomeTaxExpense': 'any', 'income.grossProfit': 'any',
    'balance.retainedEarnings': 'any', 'balance.totalStockholdersEquity': 'any', 'balance.totalEquity': 'any',
    'cashFlow.operatingCashFlow': 'any', 'cashFlow.freeCashFlow': 'any',
    'cashFlow.capitalExpenditure': 'outflow', 'cashFlow.netDividendsPaid': 'outflow', 'fixedAssets.additionsToFixedAssets': 'positive',
    'income.discontinuedOperations': 'any', 'income.netIncomeToNoncontrolling': 'any', 'income.equityMethodIncome': 'any'
};
const LABELS = {
    'income.revenue': 'Revenue (net sales)', 'income.costOfRevenue': 'Cost of revenue (cost of goods sold)', 'income.grossProfit': 'Gross profit, if printed',
    'income.operatingIncome': 'Operating income (loss)', 'income.netIncome': 'Net income (loss) attributable to the company', 'income.interestExpense': 'Interest expense, gross (None if the company has no borrowings; Not provided scores 0)',
    'income.incomeTaxExpense': 'Income tax expense (a benefit as negative; None for a pass-through entity)', 'income.incomeBeforeTax': 'Income (loss) before tax',
    'balance.cashAndCashEquivalents': 'Cash and cash equivalents', 'balance.shortTermInvestments': 'Short-term investments',
    'balance.cashAndShortTermInvestments': 'Cash and short-term investments, if printed as one line', 'balance.netReceivables': 'Trade receivables, net',
    'balance.inventory': 'Inventory', 'balance.totalCurrentAssets': 'Total current assets', 'balance.totalAssets': 'Total assets',
    'balance.accountPayables': 'Trade payables', 'balance.totalCurrentLiabilities': 'Total current liabilities',
    'balance.shortTermDebt': 'Short-term debt, if printed as one line (else the three lines below)',
    'balance.longTermDebt': 'Long-term debt, non-current, including finance leases (operating leases out)',
    'balance.totalDebt': 'Total debt, if printed as one line with no split', 'balance.totalLiabilities': 'Total liabilities',
    'balance.totalStockholdersEquity': "Owners' equity attributable to the company (members' or partners' capital)",
    'balance.totalEquity': 'Total equity, including noncontrolling interest', 'balance.retainedEarnings': 'Retained earnings (accumulated deficit)',
    'cashFlow.operatingCashFlow': 'Net cash from operating activities', 'cashFlow.capitalExpenditure': 'Purchases of property and equipment',
    'cashFlow.freeCashFlow': 'Free cash flow, if printed', 'cashFlow.depreciationAndAmortization': 'Depreciation and amortisation (the cash-flow add-back)',
    'cashFlow.netDividendsPaid': 'Dividends and distributions to owners (tax distributions included)'
};
const SHEET = { income: 'Income statement', balance: 'Balance sheet', cashFlow: 'Cash-flow statement', fixedAssets: 'Fixed assets', bank: 'Balance sheet', check: 'Balance sheet' };

// Every line of the template: the 29 scored lines (key = the canonical path), then the non-scoring lines. computed: the
// line Keen computes when it is blank (statements/lineRules.js or the adapter); required: no score without it
const CANONICAL = Object.entries(CANONICAL_FIELDS).flatMap(([s, ks]) => ks.map((k) => `${s}.${k}`));
// the operating lease lines keep their rows below the debt parts whether or not canonical.js lists them as standard lines
// (revision 44 moves them there): the workbook's layout never depends on it
export const LEASE_KEYS = Object.freeze(['balance.operatingLeaseLiabilities', 'balance.operatingLeaseLiabilitiesCurrent']);
const SCORED = CANONICAL.filter((k) => !LEASE_KEYS.includes(k));
const COMPUTED = {
    'income.grossProfit': 'grossProfit', 'balance.cashAndShortTermInvestments': 'cashAndShortTermInvestments', 'balance.totalDebt': 'totalDebt',
    'cashFlow.freeCashFlow': 'freeCashFlow', 'balance.shortTermDebt': 'shortTermDebtParts', 'balance.totalLiabilities': 'totalLiabilitiesFromTotal',
    'cashFlow.capitalExpenditure': 'additionsToFixedAssets'
};
const REQUIRED = new Set(['income.revenue', 'balance.totalAssets', 'cashFlow.operatingCashFlow']);
export const NON_SCORING_LINES = Object.freeze([
    { key: 'balance.shortTermBorrowings', label: 'Short-term borrowings (lines of credit, notes payable)', part: 'balance.shortTermDebt' },
    { key: 'balance.currentPortionOfLongTermDebt', label: 'Current portion of long-term debt', part: 'balance.shortTermDebt' },
    { key: 'balance.currentFinanceLeaseLiabilities', label: 'Current finance-lease liabilities', part: 'balance.shortTermDebt' },
    // operating lease liabilities (owner, 2026-10-21, #176; ASC 842): the liabilities recognised for operating leases, current
    // and non-current; finance leases stay in the debt lines; short-term leases off the balance sheet and right-of-use assets
    // are not entered. Carried in statements.balance under these keys, as the SEC path carries them (revision 44 scores the
    // total for the lease-heavy groups); None is a true zero; the current portion is display only
    { key: 'balance.operatingLeaseLiabilities', label: 'Operating lease liabilities, current and non-current (ASC 842; not finance leases; None if the company has no operating leases)', lease: true, standard: CANONICAL.includes('balance.operatingLeaseLiabilities') },
    { key: 'balance.operatingLeaseLiabilitiesCurrent', label: 'Of which current (display only)', lease: true, standard: CANONICAL.includes('balance.operatingLeaseLiabilitiesCurrent') },
    // below the line (the net-income check): net income = income before tax - tax + equity-method income + discontinued
    // operations - the noncontrolling interest's share (owner, 2026-10-21, on #163 and #164)
    { key: 'income.equityMethodIncome', label: 'Equity in earnings (losses) of unconsolidated affiliates, if printed below income before tax', check: true },
    { key: 'income.discontinuedOperations', label: 'Income (loss) from discontinued operations, net of tax, if any', check: true },
    { key: 'income.netIncomeToNoncontrolling', label: 'Net income (loss) attributable to noncontrolling interest, if any', check: true },
    { key: 'balance.noncontrollingInterest', label: 'Noncontrolling interest, if any', check: true },
    { key: 'balance.temporaryEquity', label: 'Redeemable (temporary) equity, if any, between liabilities and equity', check: true },
    { key: 'balance.totalLiabilitiesAndEquity', label: 'Total liabilities and equity, as printed', check: true },
    { key: 'bank.deposits', label: 'Customer deposits held (banks and lenders)', bank: true },
    { key: 'bank.loans', label: 'Loans and leases receivable (banks and lenders)', bank: true },
    { key: 'fixedAssets.propertyPlantEquipmentNet', label: 'Net fixed assets (property, plant and equipment, net)', extra: 'propertyPlantEquipmentNet' },
    { key: 'fixedAssets.depreciation', label: 'Depreciation (apart from amortisation)', extra: 'depreciation' },
    { key: 'fixedAssets.additionsToFixedAssets', label: 'Additions to fixed assets (the fixed-asset note)', extra: 'additionsToFixedAssets' }
].map((l) => Object.freeze({ ...l, sheet: SHEET[l.key.split('.')[0]], sign: SIGN[l.key] ?? (l.key === 'balance.noncontrollingInterest' || l.key === 'balance.temporaryEquity' ? 'any' : 'positive'), scored: !!l.standard })));
export const TEMPLATE_LINES = Object.freeze([
    ...SCORED.map((key) => Object.freeze({ key, label: LABELS[key], sheet: SHEET[key.split('.')[0]], sign: SIGN[key] ?? 'positive', scored: true,
        ...(COMPUTED[key] ? { computed: COMPUTED[key] } : {}), ...(REQUIRED.has(key) ? { required: true } : {}) })),
    ...NON_SCORING_LINES
]);
export const LINE = Object.freeze(Object.fromEntries(TEMPLATE_LINES.map((l) => [l.key, l])));
// the prior column: the prior year-end's balance-sheet lines and net fixed assets (statements.prior, non-scoring), and the
// prior year's lines that feed the profit ceilings' history
export const PRIOR_BALANCE_KEYS = Object.freeze(PRIOR_FIELDS.map((k) => (k === 'propertyPlantEquipmentNet' ? 'fixedAssets.propertyPlantEquipmentNet' : `balance.${k}`)));
// the lines only the balance check reads, in both columns
export const CHECK_KEYS = Object.freeze(['balance.noncontrollingInterest', 'balance.temporaryEquity', 'balance.totalLiabilitiesAndEquity']);
// the lines only the net-income check reads (current year)
export const INCOME_CHECK_KEYS = Object.freeze(['income.equityMethodIncome', 'income.discontinuedOperations', 'income.netIncomeToNoncontrolling']);
export const HISTORY_KEYS = Object.freeze({ revenue: 'income.revenue', operatingIncome: 'income.operatingIncome', operatingCashFlow: 'cashFlow.operatingCashFlow' });

// Pass-through entities (owner, 2026-10-21, question 7; judgment, in the register): tax distributions are dividends paid;
// no income tax line is None; members' capital without a retained-earnings split leaves retained earnings Not provided
export const PASS_THROUGH = Object.freeze({
    taxDistributions: 'cashFlow.netDividendsPaid', noTaxLine: STATUS.none, noRetainedEarningsSplit: STATUS.notProvided
});

// A blank SEC line the upload carries as Not provided: one stamped "missing:", or a reviewed exception that reads the line as
// missing (inventory under a company-specific tag: "exception: ..., missing (evidence)"; the engine scores it missing). A
// reviewed exception that reads the line as absent (a cost line not comparable: gross margin not applicable) is None, as
// on the SEC path (scoring session's request, 2026-10-21). "missing" is matched in the stamp's own words, before the
// evidence in parentheses.
export const notProvidedStamp = (stamp) => /^missing:/.test(String(stamp ?? '')) || /^exception:[^(]*\bmissing\b/.test(String(stamp ?? ''));

// What a user would enter for these canonical statements (the equivalence tests; a prefill later): every printed or tagged
// line as a value in dollars (an outflow as a positive figure), every line Keen computes left to Keen, every blank with the
// status its stamp implies. answers can be overridden.
// checkLines: { current, prior } of the checks' lines in dollars (CHECK_KEYS, INCOME_CHECK_KEYS without the prefix), as printed.
export function templateFromStatements(st, { answers = {}, units = 'dollars', checkLines = {} } = {}) {
    const u = UNITS[units];
    const cell = (v, path) => {
        if (!isNum(v)) {
            const stamp = String(st.sources?.fields?.[path] ?? '');
            return { value: null, status: notProvidedStamp(stamp) ? STATUS.notProvided : STATUS.none };
        }
        const stamp = String(st.sources?.fields?.[path] ?? '');
        const status = /^derived:/.test(stamp) ? STATUS.derived : /^approximate:/.test(stamp) ? STATUS.approximate : STATUS.value;
        return { value: (LINE[path]?.sign === 'outflow' ? -v : v) / u, status };
    };
    const current = {};
    for (const key of SCORED) {
        const [s, k] = key.split('.'), v = st[s]?.[k];
        // a line Keen's own rule computed is left to Keen (the adapter computes it the same way)
        current[key] = isNum(v) && ruleOfOrigin(key, st.sources?.origin?.[key]) ? { value: null, status: STATUS.none } : cell(v, key);
    }
    for (const l of NON_SCORING_LINES) current[l.key] = { value: null, status: STATUS.none };
    // the operating lease lines as the SEC path reads them: absent or 0 counts as no operating leases there, so it is
    // entered as None (a true zero); a real upload chooses an amount, None or not provided (and not provided leaves the
    // lease-adjusted ratios missing, so leaving leases out never helps; revision 44, scoring session 2026-10-21)
    for (const l of NON_SCORING_LINES.filter((x) => x.lease)) {
        const v = st.balance?.[l.key.split('.')[1]];
        current[l.key] = !isNum(v) || v === 0 ? { value: null, status: STATUS.none } : { value: v / u, status: STATUS.value };
    }
    for (const k of ['propertyPlantEquipmentNet', 'depreciation']) if (isNum(st.extraLines?.[k])) current[`fixedAssets.${k}`] = { value: st.extraLines[k] / u, status: STATUS.value };
    if (st.bankLines) for (const k of ['deposits', 'loans']) if (isNum(st.bankLines[k])) current[`bank.${k}`] = { value: st.bankLines[k] / u, status: STATUS.value };
    const history = Array.isArray(st.history) ? st.history : [];
    const priorEnd = st.prior?.periodEnd ?? null;
    const prior = {};
    if (st.prior) for (const key of PRIOR_BALANCE_KEYS) {
        const v = st.prior.balance?.[key.split('.')[1]];
        prior[key] = isNum(v) ? { value: v / u, status: STATUS.value } : { value: null, status: STATUS.none };
    }
    // the prior year's history lines go in the prior column when that year ends at the prior year-end; every other earlier
    // year goes to the earlier-years sheet with its own date
    const inPrior = history.length && priorEnd && history[0].periodEnd === priorEnd;
    if (inPrior) for (const [f, key] of Object.entries(HISTORY_KEYS)) prior[key] = isNum(history[0][f]) ? { value: (history[0][f]) / u, status: STATUS.value } : { value: null, status: STATUS.notProvided };
    for (const [col, cells] of [['current', current], ['prior', prior]]) {
        if (col === 'prior' && !st.prior) continue;
        for (const [k, v] of Object.entries(checkLines[col] || {})) {
            const key = [...CHECK_KEYS, ...INCOME_CHECK_KEYS].find((x) => x.endsWith(`.${k}`));
            if (key && isNum(v)) cells[key] = { value: v / u, status: STATUS.value };
        }
    }
    const earlierYears = history.slice(inPrior ? 1 : 0).map((y) => ({ periodEnd: y.periodEnd, revenue: isNum(y.revenue) ? y.revenue / u : null, operatingIncome: isNum(y.operatingIncome) ? y.operatingIncome / u : null, operatingCashFlow: isNum(y.operatingCashFlow) ? y.operatingCashFlow / u : null }));
    const end = st.period?.end ?? null;
    const start = end ? (() => { const d = new Date(`${end}T00:00:00Z`); d.setUTCFullYear(d.getUTCFullYear() - 1); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); })() : null;
    return {
        version: TEMPLATE_VERSION,
        answers: {
            companyName: st.profile?.companyName ?? null, industry: null, framework: 'US GAAP', currency: 'USD', units, basis: 'audited',
            fiscalYearStart: start, fiscalYearEnd: end, fiscalYear: st.period?.fiscalYear ?? null, priorYearEnd: priorEnd ?? (inPrior ? history[0].periodEnd : null),
            hasCashFlowStatement: true, yearsOfAccounts: 1 + history.length, takesDeposits: false,
            bankruptcy: st.bankruptcyFiled ? { filed: true, date: st.bankruptcyFiled.date } : { filed: false },
            goingConcern: { stated: !!st.goingConcern?.stated },
            ...answers
        },
        current, prior, earlierYears
    };
}
