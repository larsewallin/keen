// SOURCE STAMPS: where each scored ratio's inputs came from. Pure: reads data.sources (written by
// fmp-adapter.js, and per field by corrections / the restatement) and never changes scoring.
//   "filing (annual)"         a line of the latest annual statement (every ratio is computed from these;
//                             FMP's TTM ratio fields are not read since revision 14)
//   "corrected" / "filled in" changed by a signed data correction
//   "restated"                changed by the EBITDA restatement
//   "adjusted"                changed by an adjustment (adjustments.js)
//   "blank"                   not in the data
// Liquidity ratios (revision 11) add: "not reported" (short-term investments or dividends blank,
// counted as 0), "last fiscal year as estimate" (OCF in the 12-month coverage), "maintenance capex
// estimate" (D&A in place of capex, when capex is not filed; revision 43: actual capex otherwise); a derived short-term debt or total liabilities
// lists the fields it was derived from as "derived from statements". Undrawn committed facilities (P7) are
// "not in the statements (counted as 0)" unless filled in by a signed correction ("filled in").
import { RATIO_INPUTS } from './statementRatios.js';

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const get = (data, path) => { const [s, k] = path.split('.'); return data[s]?.[k]; };

export function sourceOf(data, path) {
    const stamped = data.sources?.fields?.[path];
    if (stamped) return stamped;
    if (!isNum(get(data, path))) return 'blank';
    return 'filing (annual)';
}

// Statement inputs of the ratios computed from the statements directly.
const DIRECT = {
    operatingCFRatio: ['cashFlow.operatingCashFlow', 'balance.totalCurrentLiabilities'],
    debtToEBITDA: ['DEBT', 'EBITDA'],
    ebitdaToInterest: ['EBITDA', 'income.interestExpense'],
    fcfToDebt: ['cashFlow.freeCashFlow', 'DEBT'],
    netDebtToEBITDA: ['DEBT', 'balance.cashAndCashEquivalents', 'balance.shortTermInvestments', 'EBITDA'],
    operatingMargin: ['income.operatingIncome', 'income.revenue'],
    arToSales: ['balance.netReceivables', 'income.revenue'],
    retainedEarningsToAssets: ['balance.retainedEarnings', 'balance.totalAssets'],
    workingCapitalToAssets: ['balance.totalCurrentAssets', 'balance.totalCurrentLiabilities', 'balance.totalAssets']
};
// EBITDA and total debt as the engine reads them (stored figure, else its parts).
const expand = (data, path) => {
    if (path === 'EBITDA') return ['income.operatingIncome', 'cashFlow.depreciationAndAmortization'];   // EBITDA = operating income + D&A
    // revision 44 (leases.js): where the operating lease liability is counted as debt, it is listed among debt's inputs
    if (path === 'DEBT') return [...(data.balance?.totalDebt ? ['balance.totalDebt'] : ['balance.shortTermDebt', 'balance.longTermDebt']), ...(data.balance?.leasesInDebt ? ['balance.operatingLeaseLiabilities'] : [])];
    if (path === 'equity') return [isNum(data.balance?.totalStockholdersEquity) ? 'balance.totalStockholdersEquity' : 'balance.totalEquity'];
    if (path === 'debt') return expand(data, 'DEBT');
    return [path];
};

// Stamp-aware label: a field stamped by a correction / restatement / adjustment keeps that stamp and
// carries the qualifier; otherwise the qualifier replaces "filing (annual)".
const qualified = (data, path, label) => {
    const base = sourceOf(data, path);
    return base === 'filing (annual)' ? label : base === 'blank' ? 'blank' : `${base}; ${label}`;
};
const optional = (data, path) => ({ field: path, source: isNum(get(data, path)) ? sourceOf(data, path) : 'not reported (counted as 0)' });
const LIQUIDITY = {
    liquidityCoverage: (data) => [
        { field: 'balance.cashAndCashEquivalents', source: sourceOf(data, 'balance.cashAndCashEquivalents') },
        optional(data, 'balance.shortTermInvestments'),
        { field: 'cashFlow.operatingCashFlow', source: qualified(data, 'cashFlow.operatingCashFlow', 'last fiscal year as estimate') },
        { field: 'balance.undrawnCommittedFacilities', source: isNum(data.balance?.undrawnCommittedFacilities)
            ? sourceOf(data, 'balance.undrawnCommittedFacilities') : 'not in the statements (counted as 0)' },
        ...(isNum(data.balance?.shortTermDebt) ? [{ field: 'balance.shortTermDebt', source: sourceOf(data, 'balance.shortTermDebt') }]
            : ['balance.totalDebt', 'balance.longTermDebt'].map((field) => ({ field, source: isNum(get(data, field)) ? 'derived from statements' : 'blank' }))),
        // revision 43: actual capex; D&A only in its place when capex is not filed (revision 34), as the maintenance estimate
        ...(isNum(data.cashFlow?.capitalExpenditure) ? [{ field: 'cashFlow.capitalExpenditure', source: sourceOf(data, 'cashFlow.capitalExpenditure') }]
            : [{ field: 'cashFlow.capitalExpenditure', source: 'blank' }, { field: 'cashFlow.depreciationAndAmortization', source: qualified(data, 'cashFlow.depreciationAndAmortization', 'maintenance capex estimate') }]),
        optional(data, 'cashFlow.netDividendsPaid'),
        // user-entered 12-month obligations (additional data), shown only when there are some
        ...(isNum(data.obligations?.next12Months) ? [{ field: 'obligations.next12Months', source: sourceOf(data, 'obligations.next12Months') }] : [])
    ],
    cashToAssets: (data) => [
        { field: 'balance.cashAndCashEquivalents', source: sourceOf(data, 'balance.cashAndCashEquivalents') },
        optional(data, 'balance.shortTermInvestments'),
        { field: 'balance.totalAssets', source: sourceOf(data, 'balance.totalAssets') }
    ],
    // short-term investments count in the quick ratio (statementRatios.js) but are not a required line (blank counts as 0)
    quickRatio: (data) => [
        { field: 'balance.cashAndCashEquivalents', source: sourceOf(data, 'balance.cashAndCashEquivalents') },
        optional(data, 'balance.shortTermInvestments'),
        { field: 'balance.netReceivables', source: sourceOf(data, 'balance.netReceivables') },
        { field: 'balance.totalCurrentLiabilities', source: sourceOf(data, 'balance.totalCurrentLiabilities') }
    ],
    liabilitiesToAssets: (data) => [
        ...(isNum(data.balance?.totalLiabilities) ? [{ field: 'balance.totalLiabilities', source: sourceOf(data, 'balance.totalLiabilities') }]
            : ['balance.totalAssets', expand(data, 'equity')[0]].map((field) => ({ field, source: isNum(get(data, field)) ? 'derived from statements' : 'blank' }))),
        { field: 'balance.totalAssets', source: sourceOf(data, 'balance.totalAssets') }
    ]
};

// [{ field, source }] for one ratio (the state argument is kept for callers; sources don't depend on it).
export function inputsOf(data, key, state) {
    if (LIQUIDITY[key]) return LIQUIDITY[key](data);
    const paths = RATIO_INPUTS[key] || DIRECT[key];
    return paths.flatMap((p) => expand(data, p)).map((field) => ({ field, source: sourceOf(data, field) }));
}

// Stamps every field a change list actually changed (before !== after) with `label` in
// financials.sources.fields (mutates the given copy; callers pass their own clone).
export function stampChanges(financials, changes, labelFor) {
    for (const ch of changes) {
        if (Object.is(ch.before, ch.after) || !ch.field) continue;
        financials.sources = financials.sources || { fields: {} };
        financials.sources.fields = financials.sources.fields || {};
        financials.sources.fields[ch.field] = typeof labelFor === 'function' ? labelFor(ch) : labelFor;
    }
    return financials;
}
