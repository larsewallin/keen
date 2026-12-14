// Canonical statement shape: one source-agnostic object built by every statement source (the SEC
// EDGAR adapter, the FMP adapter). Annual statements only (latest fiscal year); TTM / projected is V2.
// Field names are the engine's existing ones, so scoring-engine/ consumes this shape unchanged.
//
// {
//   profile:  { symbol, companyName, cik, sector, industry, sic, sicDescription, classification }
//   income:   { revenue, costOfRevenue, grossProfit, operatingIncome, netIncome, interestExpense,
//               incomeTaxExpense, incomeBeforeTax }
//   balance:  { cashAndCashEquivalents, shortTermInvestments, cashAndShortTermInvestments, netReceivables,
//               inventory, totalCurrentAssets, totalAssets, accountPayables, totalCurrentLiabilities,
//               shortTermDebt, longTermDebt, totalDebt, totalLiabilities, totalStockholdersEquity,
//               totalEquity, retainedEarnings }
//   cashFlow: { operatingCashFlow, capitalExpenditure (negative), freeCashFlow, depreciationAndAmortization,
//               netDividendsPaid (negative) }
//   ratios:   {}                      FMP TTM ratios for reference display only; never a scoring input
//   period:   { end, start, fiscalYear, form, accession, filed }
//   currency: 'USD'
//   source:   'SEC' | 'FMP'
//   fetchedAt: ISO string
//   sources:  { statements: { period, date, fiscalYear }, fetchedAt, fields: {},
//               origin: { 'income.revenue': 'SEC 10-K FY2025, tag Revenues', ... } }
// }
// A field the source does not provide is absent (never 0, never estimated). sources.fields stays for the
// engine's change stamps (corrected / filled in / restated / adjusted); sources.origin records where each
// statement value came from.

export const CANONICAL_FIELDS = Object.freeze({
    income: ['revenue', 'costOfRevenue', 'grossProfit', 'operatingIncome', 'netIncome', 'interestExpense', 'incomeTaxExpense', 'incomeBeforeTax'],
    balance: ['cashAndCashEquivalents', 'shortTermInvestments', 'cashAndShortTermInvestments', 'netReceivables', 'inventory',
        'totalCurrentAssets', 'totalAssets', 'accountPayables', 'totalCurrentLiabilities', 'shortTermDebt', 'longTermDebt', 'totalDebt',
        'totalLiabilities', 'totalStockholdersEquity', 'totalEquity', 'retainedEarnings',
        // revision 44 (owner, 2026-10-21): operating lease liabilities (ASC 842), scored as debt for the lease-heavy groups
        // (scoring-engine/leases.js); the current portion is display only
        'operatingLeaseLiabilities', 'operatingLeaseLiabilitiesCurrent'],
    cashFlow: ['operatingCashFlow', 'capitalExpenditure', 'freeCashFlow', 'depreciationAndAmortization', 'netDividendsPaid']
});

// The scored lines the SEC reader has read, by version (owner, 2026-10-21, revision 44): statements read by this reader
// carry sources.linesVersion; a saved file read before a line was added (no version: 1) is scored without it until its
// 10-K is read again, and says so ("Read the 10-K again to include ..."; src/lib/flags.js). A blank line is absent in
// every version, so the version, not the key, tells a line not read from a line not filed.
export const LINES_VERSION = 6;
export const LINES_ADDED = Object.freeze({ 2: Object.freeze(['balance.operatingLeaseLiabilities']),
    // work-order step 7, part A (owner, 2026-10-23): version 3 adds only the NEW ratios' information lines (extraLines; no score
    // reads them), so a file read before it is not flagged "Read the 10-K again": its NEW ratios show as missing until it is
    3: Object.freeze([]),
    // Master v1.1 step 6 (owner, 2026-10-23): version 4 adds only information lines as well (extraLines), so no file is flagged
    4: Object.freeze([]),
    // the working-capital panel (owner, 2026-10-26): version 5 reads the earlier 10-Ks' receivables, inventory, payables and
    // cost of revenue (statements.workingCapitalHistory, display only), so no file is flagged; the panel itself says
    // "Read the 10-K again" for the earlier years of a file read before it
    5: Object.freeze([]),
    // revision 110 (owner, 2026-10-27): version 6 carries the earlier years' cost of revenue, receivables, inventory and payables
    // in the scored history (statements.history); no score reads them in revision 110, so no file is flagged
    6: Object.freeze([]) });
export function linesNotRead(st) {
    if (st?.source !== 'SEC') return [];
    const v = st.sources?.linesVersion ?? 1;
    return Object.entries(LINES_ADDED).filter(([n]) => Number(n) > v).flatMap(([, lines]) => lines)
        .filter((p) => { const [a, k] = p.split('.'); return !(k in (st[a] || {})); });
}

// Non-scoring standard lines (owner, 2026-10-20, brief 2.4): read by the SEC reader, never scored, kept outside the
// statements fingerprint (src/lib/fileContract.js) so files opened before them still verify. statements.extraLines holds
// these two; statements.prior holds the prior year-end values of the balance-sheet lines (and net PP&E), read from the
// same 10-K's comparative column, never from the previous 10-K. A revision that scores them moves them inside the scored
// statement and bumps SCORING_REVISION.
// Canonical lines shown and carried but never scored (revision 44: the current part of operating lease liabilities)
export const DISPLAY_ONLY_FIELDS = Object.freeze(['balance.operatingLeaseLiabilitiesCurrent']);
export const CANONICAL_INFO_FIELDS = Object.freeze({ extraLines: ['propertyPlantEquipmentNet', 'depreciation',
    // work-order step 7, part A (owner, 2026-10-23): the NEW ratios' lines, information only
    'operatingLeaseCost', 'contractAssetsCurrent', 'contractLiabilitiesCurrent', 'contractLiabilitiesNoncurrent', 'goodwill', 'intangibleAssets', 'capitalizedSoftware',
    // Master v1.1 step 6 (owner, 2026-10-23): the remaining NEW ratios' lines (LINES_VERSION 4), information only
    'explorationExpense', 'oilAndGasImpairment', 'operatingCapitalChange', 'currentMaturities', 'incomeTaxesPaid'] });
export const PRIOR_FIELDS = Object.freeze([...CANONICAL_FIELDS.balance, 'propertyPlantEquipmentNet']);

// The statement lines without which no score is produced (the missing-statement rule).
export const REQUIRED_FIELDS = Object.freeze(['income.revenue', 'balance.totalAssets', 'cashFlow.operatingCashFlow']);

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

// "No statements, no score": a clear, typed result instead of statements.
export class NoStatementsError extends Error {
    constructor(code, message, detail = {}) {
        super(message);
        this.name = 'NoStatementsError';
        this.code = code;   // unknown-ticker | no-10k | foreign-filer | non-usd | missing-required | bank | not-covered | classification-needed | fetch-failed | sec-busy
        this.detail = detail;
    }
}

// Throws NoStatementsError('missing-required') unless every required line is present.
export function assertScorable(st) {
    const missing = REQUIRED_FIELDS.filter((p) => { const [s, k] = p.split('.'); return !isNum(st?.[s]?.[k]); });
    if (missing.length) {
        throw new NoStatementsError('missing-required', `${missing.join(', ')} not found in the filing.`, { missing });
    }
    return st;
}

// Every canonical field with its value and origin, for coverage reports and display.
export function fieldReport(st) {
    return Object.entries(CANONICAL_FIELDS).flatMap(([sec, keys]) => keys.map((k) => ({
        field: `${sec}.${k}`, value: isNum(st?.[sec]?.[k]) ? st[sec][k] : null, origin: st?.sources?.origin?.[`${sec}.${k}`] ?? null
    })));
}
