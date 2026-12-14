// Every scored ratio is computed from the annual statements (statements/canonical.js): end-of-period
// balances, latest fiscal year. FMP's TTM ratio fields are never read (statements first, revision 14).
// Each formula returns null when the ratio is undefined (a missing input or a zero denominator).
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const num = (v) => (isNum(v) ? v : 0);
export const div = (a, b) => (isNum(a) && isNum(b) && b !== 0 ? a / b : null);
export const equityOf = (f) => f.balance.totalStockholdersEquity ?? f.balance.totalEquity;
export const debtOf = (f) => f.balance.totalDebt || num(f.balance.shortTermDebt) + num(f.balance.longTermDebt);
const days = (x) => (x === null ? null : x * 365);

// EBITDA = operating income + D&A (core invariant, SCORING_REVISION 8). FMP's own EBITDA figure is kept
// as income.ebitdaReported for reference and never scored. null (missing) if either part is blank.
export const ebitdaOf = (f) => (isNum(f.income?.operatingIncome) && isNum(f.cashFlow?.depreciationAndAmortization)
    ? f.income.operatingIncome + f.cashFlow.depreciationAndAmortization : null);

// The working-capital, margin, return and turnover ratios, by the engine's ratio key. (The leverage,
// coverage and liquidity ratios are computed in inputStates.js and below.) DSO, DIO and DPO are the CCC's
// components, reported but not scored; Debt/Equity is computed and unscored since revision 11.
export const STATEMENT_RATIOS = {
    currentRatio: (f) => div(f.balance.totalCurrentAssets, f.balance.totalCurrentLiabilities),
    // (cash + short-term investments + receivables) / current liabilities: the same cash term as cash/assets and the
    // 12-month coverage (SCORING_REVISION 15, data verification R1; it read the cashAndShortTermInvestments line, else
    // cash alone, which dropped short-term investments where that line was absent or not cash + STI, KO)
    quickRatio: (f) => div(num(f.balance.cashAndCashEquivalents) + num(f.balance.shortTermInvestments) + num(f.balance.netReceivables), f.balance.totalCurrentLiabilities),
    cashRatio: (f) => div(f.balance.cashAndCashEquivalents, f.balance.totalCurrentLiabilities),
    dso: (f) => days(div(f.balance.netReceivables, f.income.revenue)),
    dio: (f) => days(div(f.balance.inventory, f.income.costOfRevenue)),
    dpo: (f) => days(div(f.balance.accountPayables, f.income.costOfRevenue)),
    cashConversionCycle: (f) => {
        const s = days(div(f.balance.netReceivables, f.income.revenue)), i = days(div(f.balance.inventory, f.income.costOfRevenue)), p = days(div(f.balance.accountPayables, f.income.costOfRevenue));
        return s === null || i === null || p === null ? null : s + i - p;
    },
    receivablesTurnover: (f) => div(f.income.revenue, f.balance.netReceivables),
    inventoryTurnover: (f) => div(f.income.costOfRevenue, f.balance.inventory),
    grossMargin: (f) => div(num(f.income.revenue) - num(f.income.costOfRevenue), f.income.revenue),
    netMargin: (f) => div(f.income.netIncome, f.income.revenue),
    roe: (f) => div(f.income.netIncome, equityOf(f)),
    roa: (f) => div(f.income.netIncome, f.balance.totalAssets),
    assetTurnover: (f) => div(f.income.revenue, f.balance.totalAssets),
    debtToEquity: (f) => div(debtOf(f), equityOf(f))
};

// The statement lines each STATEMENT_RATIOS formula needs. A ratio has a value only when all are present
// (some formulas above default a missing line to 0, which is fine for a sum but not for a ratio's own
// inputs). 'equity' and 'debt' accept either of their stored forms.
export const RATIO_INPUTS = {
    currentRatio: ['balance.totalCurrentAssets', 'balance.totalCurrentLiabilities'],
    quickRatio: ['balance.cashAndCashEquivalents', 'balance.netReceivables', 'balance.totalCurrentLiabilities'],
    cashRatio: ['balance.cashAndCashEquivalents', 'balance.totalCurrentLiabilities'],
    dso: ['balance.netReceivables', 'income.revenue'],
    dio: ['balance.inventory', 'income.costOfRevenue'],
    dpo: ['balance.accountPayables', 'income.costOfRevenue'],
    cashConversionCycle: ['balance.netReceivables', 'income.revenue', 'balance.inventory', 'balance.accountPayables', 'income.costOfRevenue'],
    receivablesTurnover: ['income.revenue', 'balance.netReceivables'],
    inventoryTurnover: ['income.costOfRevenue', 'balance.inventory'],
    grossMargin: ['income.revenue', 'income.costOfRevenue'],
    netMargin: ['income.netIncome', 'income.revenue'],
    roe: ['income.netIncome', 'equity'],
    roa: ['income.netIncome', 'balance.totalAssets'],
    assetTurnover: ['income.revenue', 'balance.totalAssets'],
    debtToEquity: ['debt', 'equity']
};
const present = (f, path) => {
    if (path === 'equity') return isNum(equityOf(f));
    if (path === 'debt') return isNum(f.balance.totalDebt) || isNum(f.balance.shortTermDebt) || isNum(f.balance.longTermDebt);
    const [s, k] = path.split('.');
    return isNum(f[s]?.[k]);
};
export const hasInputs = (f, key) => RATIO_INPUTS[key].every((path) => present(f, path));
// The inputs of a ratio that are blank (for the "missing" note).
export const blankInputs = (f, key) => RATIO_INPUTS[key].filter((path) => !present(f, path));
// The ratio's value from the statements, or null when an input is blank or the ratio undefined.
export const statementRatio = (f, key) => (hasInputs(f, key) ? STATEMENT_RATIOS[key](f) : null);

// ---- Liquidity ratios (SCORING_REVISION 11; definitions from docs/liquidity-step0-2026-10.md) ----
// Short-term debt = the statements' shortTermDebt: short-term borrowings + the current portion of long-term
// debt + current finance-lease principal (statements/sec-tags.js DEBT); operating leases excluded
// (operating-lease payments already reduce OCF; adding them would double count).
// Blank -> totalDebt - longTermDebt when both exist (derived), else null (missing).
export function shortTermDebtOf(f) {
    const b = f.balance;
    if (isNum(b.shortTermDebt)) return { value: b.shortTermDebt, derived: false };
    if (isNum(b.totalDebt) && isNum(b.longTermDebt)) return { value: Math.max(0, b.totalDebt - b.longTermDebt), derived: true };
    return { value: null, derived: false };
}
// Total liabilities; blank -> total assets - equity (derived), else null.
export function totalLiabilitiesOf(f) {
    const b = f.balance;
    if (isNum(b.totalLiabilities)) return { value: b.totalLiabilities, derived: false };
    if (isNum(b.totalAssets) && isNum(equityOf(f))) return { value: b.totalAssets - equityOf(f), derived: true };
    return { value: null, derived: false };
}
// The 12-month coverage's capex use: actual capital expenditure, |capex| (revision 43, owner 2026-10-21, 2.6's variant a;
// docs/scoring-revision-43-step0-2026-10.md: until revision 42 the maintenance estimate min(|capex|, D&A), which let a
// company spending above D&A count only D&A). Blank capex: the coverage is missing unless D&A is filed (revision 34, in
// liquidityCoverageParts).
export const capexTermOf = (f) => Math.abs(num(f.cashFlow.capitalExpenditure));
export const dividendsOf = (f) => Math.abs(num(f.cashFlow.netDividendsPaid));
// Undrawn committed credit facilities (P7): not in the statements, so blank unless filled in by an evidenced,
// signed correction. Blank counts as 0. A 12-month liquidity source; no other ratio reads it.
export const undrawnFacilitiesOf = (f) => Math.max(0, num(f.balance.undrawnCommittedFacilities));

// 12-month liquidity coverage = (cash + STI + 50% x max(OCF, 0) + undrawn committed facilities) / (short-term debt
// + max(-OCF, 0) + |capex| + 50% x |dividends paid|). OCF is the last fiscal year's, used as the estimate of
// the next twelve months. STI, dividends and undrawn facilities blank count as 0. null parts when cash, OCF,
// short-term debt or capex is unavailable.
// Revision 42 (brief 2.6, b1 and b2; owner 2026-10-20 and 2026-10-21; docs/scoring-revision-42-step0-2026-10.md): the
// 12-month coverage counts half of a positive operating cash flow among its sources (operatingCashFlowShare: next year's
// operating cash flow is a forecast, and the full amount saturated the coverage, 57.8% of look-back 10-Ks at 2.0x or more),
// and its points reach excellent only when cash, short-term investments and undrawn committed lines alone cover the uses
// (excellentFromCash.goodShare: otherwise at most the higher of the good point's share, 82%, and the points cash alone
// earns; calculateScore.js). Both judgment values in the source register (candidates26, measured through the fixed guard).
// Revision 117 (owner, 2026-10-27; docs/simplification-step0-2026-10.md, section 6): last year's dividends count at half
// among the uses (dividendShare), the same stress share as operating cash flow: a company under stress cuts its dividend
// (in the look-back 58% of payers had cut or suspended it in the 10-K before a hard event, 15% of survivors).
export const COVERAGE_RULES = Object.freeze({ operatingCashFlowShare: 0.5, dividendShare: 0.5, excellentFromCash: Object.freeze({ goodShare: 0.82 }) });

export function liquidityCoverageParts(f) {
    const b = f.balance, ocf = f.cashFlow.operatingCashFlow, std = shortTermDebtOf(f);
    // capex blank: the maintenance-capex use is unknown, so the coverage is missing (B3 iv), not min(0, D&A) = 0; unless D&A
    // is filed: revision 34 takes D&A as the maintenance capex, approximate (the mirror of revision 16's blank-D&A rule)
    const capexBlank = !isNum(f.cashFlow.capitalExpenditure), da = f.cashFlow.depreciationAndAmortization;
    if (!isNum(b.cashAndCashEquivalents) || !isNum(ocf) || std.value === null || (capexBlank && !isNum(da))) return null;
    const capexTerm = capexBlank ? Math.abs(da) : capexTermOf(f), dividends = dividendsOf(f), undrawnFacilities = undrawnFacilitiesOf(f);
    // obligations.next12Months: user-entered cash uses within the year (additionalDebt.js; 0 when absent: filed scores unchanged)
    const obligations = Math.max(0, num(f.obligations?.next12Months));
    const operatingCashFlowCounted = COVERAGE_RULES.operatingCashFlowShare * Math.max(ocf, 0), dividendsCounted = COVERAGE_RULES.dividendShare * dividends;
    const sources = b.cashAndCashEquivalents + num(b.shortTermInvestments) + operatingCashFlowCounted + undrawnFacilities;
    const uses = std.value + Math.max(-ocf, 0) + capexTerm + dividendsCounted + obligations;
    return {
        sources, uses,
        cash: b.cashAndCashEquivalents, shortTermInvestments: num(b.shortTermInvestments), operatingCashFlow: ocf, operatingCashFlowCounted, undrawnFacilities,
        shortTermDebt: std.value, shortTermDebtDerived: std.derived, capexTerm, capexFromDA: capexBlank, dividends, dividendsCounted, obligations
    };
}
export const cashToAssetsOf = (f) => (isNum(f.balance.cashAndCashEquivalents) && f.balance.totalAssets > 0
    ? (f.balance.cashAndCashEquivalents + num(f.balance.shortTermInvestments)) / f.balance.totalAssets : null);
export const liabilitiesToAssetsOf = (f) => {
    const L = totalLiabilitiesOf(f).value;
    return L !== null && f.balance.totalAssets > 0 ? L / f.balance.totalAssets : null;
};
