import { calculateFullScore } from './calculateScore.js';
import { industryOf } from './classification.js';
import { applyStepsWithTrace, diffBreakdowns } from './adjustments.js';
import { STATEMENT_RATIOS, hasInputs, equityOf, debtOf } from './statementRatios.js';
import { stampChanges } from './sources.js';

// DATA CORRECTIONS: "the filing figure was wrong". A correction replaces a primary input with the
// value both parties agree is right; everything that depends on it follows. Not the EBITDA
// restatement (no tax effect, no cash flag, nothing hypothetical), and unlike the restatement the
// classification gate (cyclicality) are RE-DERIVED from the corrected data: a
// corrected figure is the truth, so the company is classified on it.
//
// How a correction follows through (decided 2026-10-09):
//  1. Only primary inputs are correctable (CORRECTABLE_FIELDS). Derived figures are never edited;
//     they move by the same amount as the component that changed, so FMP's own residual in total
//     debt (leases etc.) is kept, and exposed as a correctable component: "Other debt (leases etc.)".
//     EBITDA is operating income + D&A (statementRatios.js), so it moves only through those two;
//     FMP's own EBITDA (income.ebitdaReported) is reference only and not correctable.
//  2. Balance sheet: correcting an asset or a liability moves its subtotal and total, and the
//     offset goes to equity automatically (shown in the trace), so assets = liabilities + equity.
//     Retained earnings is a split inside equity: correcting it leaves total equity as filed.
//     Revenue / cost corrections do not cascade into operating or net income (separate fields).
//  3. Every ratio is computed from the statement lines (revision 14), so it follows the corrected
//     lines by itself; nothing else is moved.
//  4. A field the filing left blank (undefined / null) can be FILLED IN: the trace, proposal and page say
//     "filled in", the filing value is recorded as null, and stored totals stay as filed (see
//     correctionApplier).
// Refused, with a clear error and nothing applied: unknown or derived fields, duplicates,
// non-finite values, wrong sign, a value ~10^6 off the filing (millions vs dollars), and anything
// that would leave a ratio undefined after the correction that was defined in the filing (a denominator
// becoming 0), non-positive current liabilities or total assets, or zero equity.

const MONEY = 'money';
export const CORRECTABLE_FIELDS = {
    'income.revenue': { label: 'Revenue', group: 'Income statement', sign: 'positive' },
    'income.costOfRevenue': { label: 'Cost of revenue', group: 'Income statement', sign: 'nonnegative' },
    'income.operatingIncome': { label: 'Operating income', group: 'Income statement', sign: 'any' },
    'cashFlow.depreciationAndAmortization': { label: 'Depreciation & amortization', group: 'Income statement', sign: 'nonnegative' },
    'income.interestExpense': { label: 'Interest expense', group: 'Income statement', sign: 'nonnegative' },
    'income.netIncome': { label: 'Net income', group: 'Income statement', sign: 'any' },
    'balance.cashAndCashEquivalents': { label: 'Cash and equivalents', group: 'Balance sheet', sign: 'nonnegative', side: 'asset' },
    'balance.shortTermInvestments': { label: 'Short-term investments', group: 'Balance sheet', sign: 'nonnegative', side: 'asset' },
    'balance.netReceivables': { label: 'Net receivables', group: 'Balance sheet', sign: 'nonnegative', side: 'asset' },
    'balance.inventory': { label: 'Inventory', group: 'Balance sheet', sign: 'nonnegative', side: 'asset' },
    'balance.accountPayables': { label: 'Accounts payable', group: 'Balance sheet', sign: 'nonnegative', side: 'liability' },
    'balance.shortTermDebt': { label: 'Short-term debt', group: 'Balance sheet', sign: 'nonnegative', side: 'liability' },
    'balance.longTermDebt': { label: 'Long-term debt', group: 'Balance sheet', sign: 'nonnegative', side: 'liability' },
    'balance.otherDebt': { label: 'Other debt (leases etc.)', group: 'Balance sheet', sign: 'nonnegative', side: 'liability', virtual: true },
    'balance.retainedEarnings': { label: 'Retained earnings', group: 'Balance sheet', sign: 'any' },
    // P7: not in the statements, so always a fill-in (FMP never reports it). Not part of any balance-sheet total,
    // no equity offset; reaches the 12-month coverage only. Evidence and the 12-month commitment confirmation are optional
    // since 2026-10-15 (V1: no document required; kept on the record when given). The unit and size checks stay.
    'balance.undrawnCommittedFacilities': { label: 'Undrawn committed credit lines', group: 'Balance sheet', sign: 'nonnegative', fillInOnly: true, evidenced: true },
    'cashFlow.operatingCashFlow': { label: 'Operating cash flow', group: 'Cash flow', sign: 'any' },
    'cashFlow.capitalExpenditure': { label: 'Capital expenditure, as a negative number', group: 'Cash flow', sign: 'nonpositive' },
    'cashFlow.netDividendsPaid': { label: 'Dividends paid, as a negative number', group: 'Cash flow', sign: 'nonpositive' }
};
for (const spec of Object.values(CORRECTABLE_FIELDS)) spec.unit = MONEY;

// Derived figures and what to correct instead.
const EBITDA_PARTS = ['income.operatingIncome', 'cashFlow.depreciationAndAmortization'];
const DEBT_PARTS = ['balance.shortTermDebt', 'balance.longTermDebt', 'balance.otherDebt'];
export const DERIVED_FIELDS = {
    'income.ebitda': EBITDA_PARTS,
    'income.ebitdaReported': ["(FMP's reported EBITDA is reference only and never scored; EBITDA is operating income + D&A)"],
    'balance.totalDebt': DEBT_PARTS,
    'balance.netDebt': [...DEBT_PARTS, 'balance.cashAndCashEquivalents'],
    'cashFlow.freeCashFlow': ['cashFlow.operatingCashFlow', 'cashFlow.capitalExpenditure'],
    'income.grossProfit': ['income.revenue', 'income.costOfRevenue'],
    'balance.totalCurrentAssets': ['balance.cashAndCashEquivalents', 'balance.shortTermInvestments', 'balance.netReceivables', 'balance.inventory'],
    'balance.cashAndShortTermInvestments': ['balance.cashAndCashEquivalents', 'balance.shortTermInvestments'],
    'balance.totalCurrentLiabilities': ['balance.accountPayables', 'balance.shortTermDebt'],
    'balance.totalAssets': ['balance.cashAndCashEquivalents', 'balance.shortTermInvestments', 'balance.netReceivables', 'balance.inventory'],
    'balance.totalLiabilities': ['balance.accountPayables', ...DEBT_PARTS],
    'balance.totalStockholdersEquity': ['(equity is the balancing figure: it moves with any asset or liability correction)'],
    'balance.totalEquity': ['(equity is the balancing figure: it moves with any asset or liability correction)']
};

// Which scored ratios each correctable field reaches (step 0 dependency map; the tests use it as
// the oracle). Asset/liability corrections also reach the equity- and asset-based ratios through
// the equity offset and the changed totals. Revision 11: cash ratio, DSO, DIO, DPO and Debt/Equity
// are no longer scored; liquidity coverage, cash/assets and liabilities/assets are. Capex reaches
// the coverage directly; D&A only where capex is blank and D&A stands in for it (revision 43; until then both reached it
// through min(|capex|, D&A)). Revision 18:
// receivables turnover and receivables / sales are no longer scored. Revision 20: nor is the cash conversion cycle.
// Revision 21: nor are net debt / EBITDA, asset turnover and inventory turnover.
const ASSET_SIDE = ['roa', 'retainedEarningsToAssets', 'cashToAssets', 'liabilitiesToAssets'];
export const RATIOS_REACHED = {
    'income.revenue': ['grossMargin', 'netMargin'],
    'income.costOfRevenue': ['grossMargin', 'dpoChange', 'dpoLevel'],   // revision 114: payable days, where scored
    'income.operatingIncome': ['debtToEBITDA', 'ebitdaToInterest'],
    'cashFlow.depreciationAndAmortization': ['debtToEBITDA', 'ebitdaToInterest', 'liquidityCoverage'],
    'income.interestExpense': ['ebitdaToInterest'],
    'income.netIncome': ['netMargin', 'roa'],
    'balance.cashAndCashEquivalents': ['quickRatio', 'currentRatio', 'liquidityCoverage', ...ASSET_SIDE],
    'balance.shortTermInvestments': ['quickRatio', 'currentRatio', 'liquidityCoverage', ...ASSET_SIDE],
    'balance.netReceivables': ['quickRatio', 'currentRatio', ...ASSET_SIDE],
    'balance.inventory': ['currentRatio', ...ASSET_SIDE],
    'balance.accountPayables': ['currentRatio', 'quickRatio', 'operatingCFRatio', 'liabilitiesToAssets', 'dpoChange', 'dpoLevel'],
    'balance.shortTermDebt': ['debtToEBITDA', 'fcfToDebt', 'liabilitiesToAssets', 'liquidityCoverage', 'currentRatio', 'quickRatio', 'operatingCFRatio'],
    'balance.longTermDebt': ['debtToEBITDA', 'fcfToDebt', 'liabilitiesToAssets'],
    'balance.otherDebt': ['debtToEBITDA', 'fcfToDebt', 'liabilitiesToAssets'],
    'balance.retainedEarnings': ['retainedEarningsToAssets'],
    'cashFlow.operatingCashFlow': ['operatingCFRatio', 'fcfToDebt', 'liquidityCoverage'],
    'cashFlow.capitalExpenditure': ['fcfToDebt', 'liquidityCoverage'],
    'cashFlow.netDividendsPaid': ['liquidityCoverage'],
    'balance.undrawnCommittedFacilities': ['liquidityCoverage']
};

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const get = (fin, path) => { const [s, k] = path.split('.'); return fin[s]?.[k]; };
const num = (v) => (isNum(v) ? v : 0);

// The filing value of a correctable field (the two residuals are computed).
export function filingValue(fin, field) {
    if (field === 'balance.otherDebt') {
        return isNum(fin.balance?.totalDebt) && fin.balance.totalDebt !== 0
            ? fin.balance.totalDebt - num(fin.balance.shortTermDebt) - num(fin.balance.longTermDebt) : 0;
    }
    return get(fin, field);
}

// Every correctable field with its filing value, for the UI.
export function listCorrectableFields(rawFinancials) {
    return Object.entries(CORRECTABLE_FIELDS).map(([field, spec]) => ({
        field, label: spec.label, group: spec.group, sign: spec.sign, unit: spec.unit,
        ...(spec.fillInOnly ? { fillInOnly: true } : {}), ...(spec.evidenced ? { evidenced: true } : {}),
        filing: filingValue(rawFinancials, field) ?? null
    }));
}

function refuse(msg) { throw new Error(`Correction refused: ${msg}`); }

function validate(rawFinancials, corrections) {
    if (!Array.isArray(corrections) || corrections.length === 0) refuse('corrections must be a non-empty array of { field, value }');
    const seen = new Set();
    return corrections.map((c, n) => {
        const where = `#${n + 1}`;
        if (!c || typeof c.field !== 'string') refuse(`${where} needs a field name`);
        const spec = CORRECTABLE_FIELDS[c.field];
        if (!spec) {
            if (DERIVED_FIELDS[c.field]) refuse(`${c.field} is derived and can't be edited directly; correct one of its components instead: ${DERIVED_FIELDS[c.field].join(', ')}`);
            if (c.field.startsWith('ratios.')) refuse(`${c.field} is a ratio; ratios are computed from the statements, so correct the underlying input instead (the ratio follows)`);
            refuse(`${c.field} is not a correctable input. Correctable: ${Object.keys(CORRECTABLE_FIELDS).join(', ')}`);
        }
        if (seen.has(c.field)) refuse(`${c.field} appears twice in one proposal`);
        seen.add(c.field);
        if (!isNum(c.value)) refuse(`${spec.label}: value must be a finite number, got ${JSON.stringify(c.value)}`);
        const filing = filingValue(rawFinancials, c.field);
        const blank = !isNum(filing);   // the filing left it blank: this is a fill-in, not a correction
        if (spec.fillInOnly && !blank) refuse(`${spec.label} is not in the statements and can only be filled in (the filing has a value: ${filing})`);
        if (spec.evidenced) {
            if (c.value < 0) refuse(`${spec.label} can't be negative`);
            const assets = rawFinancials.balance?.totalAssets;
            if (!(assets > 0)) refuse(`${spec.label}: total assets are needed to check the amount and are blank`);
            if (c.value > 0 && c.value / assets <= 1e-5) refuse(`${spec.label}: ${c.value} is about 10^${Math.round(Math.log10(c.value / assets))} times total assets (${assets}); this looks like a millions / dollars mix-up (values are in dollars)`);
            if (c.value > 2 * assets) refuse(`${spec.label}: ${c.value} is more than 2x total assets (${assets})`);
        }
        if (spec.sign === 'positive' && !(c.value > 0)) refuse(`${spec.label} must be greater than 0`);
        if (spec.sign === 'nonnegative' && c.value < 0) refuse(`${spec.label} can't be negative`);
        if (spec.sign === 'nonpositive' && c.value > 0) refuse(`${spec.label} is recorded as a negative number (cash spent); got ${c.value}`);
        if (!blank && filing !== 0 && c.value !== 0) {
            const r = Math.abs(c.value / filing);
            if (r >= 1e5 || r <= 1e-5) refuse(`${spec.label}: ${c.value} is about 10^${Math.round(Math.log10(r))} times the filing (${filing}); this looks like a millions / dollars mix-up (values are in dollars)`);
        }
        const ev = spec.evidenced ? { ...(typeof c.evidence === 'string' && c.evidence.trim() ? { evidence: c.evidence.trim() } : {}),
            ...(c.committedBeyond12Months === true ? { committedBeyond12Months: true } : {}) } : {};
        return blank
            ? { field: c.field, label: spec.label, filing: null, corrected: c.value, delta: null, filledIn: true, ...ev }
            : { field: c.field, label: spec.label, filing, corrected: c.value, delta: c.value - filing, ...ev };
    });
}

// The applier for one correction: sets the field, moves the derived totals by the same amount,
// and puts any balance-sheet offset into equity.
// A filled-in field (blank in the filing) only sets the line: the stored totals are assumed to
// already include it, so they stay as filed and the residual absorbs it (no equity offset). If a
// total is blank too, the engine's own fallback (e.g. short + long-term debt) picks the value up.
function correctionApplier(field, filledIn) {
    const spec = CORRECTABLE_FIELDS[field];
    if (filledIn) {
        return (fin, value, set) => {
            const [section, key] = field.split('.');
            set(section, key, value, 'filled in (blank in the filing); stored totals left as filed');
            // revision 34: capex filled in where FCF was the approximate operating cash flow - D&A: FCF follows the filled-in capex
            if (field === 'cashFlow.capitalExpenditure' && /^approximate: operating cash flow - D&A/.test(String(fin.sources?.fields?.['cashFlow.freeCashFlow'] ?? '')) && isNum(fin.cashFlow.operatingCashFlow)) {
                set('cashFlow', 'freeCashFlow', fin.cashFlow.operatingCashFlow + value, 'FCF = operating cash flow + capex (replaces the approximate operating cash flow - D&A)');
            }
        };
    }
    return (fin, d, set) => {
        const { income: i, balance: b, cashFlow: c } = fin;
        const bump = (section, key, by, note) => { if (isNum(fin[section][key])) set(section, key, fin[section][key] + by, note); };
        const [section, key] = field.split('.');
        if (!spec.virtual) set(section, key, fin[section][key] + d, 'corrected');
        switch (field) {
            case 'income.revenue': bump('income', 'grossProfit', d, 'gross profit = revenue - cost of revenue'); break;
            case 'income.costOfRevenue': bump('income', 'grossProfit', -d, 'gross profit = revenue - cost of revenue'); break;
            // EBITDA = operating income + D&A is computed by the engine, so it follows by itself.
            case 'cashFlow.depreciationAndAmortization': bump('income', 'depreciationAndAmortization', d, 'same D&A on the income statement');
                // revision 34: an approximate FCF (operating cash flow - D&A) follows D&A
                if (/^approximate: operating cash flow - D&A/.test(String(fin.sources?.fields?.['cashFlow.freeCashFlow'] ?? ''))) bump('cashFlow', 'freeCashFlow', -d, 'FCF = operating cash flow - D&A (approximate)');
                break;
            case 'income.netIncome': bump('income', 'bottomLineNetIncome', d, 'same net income'); break;
            case 'cashFlow.operatingCashFlow':
            case 'cashFlow.capitalExpenditure': bump('cashFlow', 'freeCashFlow', d, 'FCF = operating cash flow + capex'); break;
        }
        if (spec.side === 'asset') {
            bump('balance', 'totalCurrentAssets', d, 'current assets include this item');
            bump('balance', 'totalAssets', d, 'total assets include this item');
            bump('balance', 'totalLiabilitiesAndTotalEquity', d, 'balance sheet total');
            bump('balance', 'totalLiabilitiesAndStockholdersEquity', d, 'balance sheet total');
            if (field === 'balance.cashAndCashEquivalents') {
                bump('balance', 'cashAndShortTermInvestments', d, 'includes cash');
                bump('balance', 'netDebt', -d, 'net debt = debt - cash');
            }
            if (field === 'balance.shortTermInvestments') {
                bump('balance', 'cashAndShortTermInvestments', d, 'includes short-term investments');
                bump('balance', 'totalInvestments', d, 'includes short-term investments');
            }
        }
        if (spec.side === 'liability') {
            if (field === 'balance.accountPayables' || field === 'balance.shortTermDebt') bump('balance', 'totalCurrentLiabilities', d, 'current liabilities include this item');
            if (DEBT_PARTS.includes(field)) {
                set('balance', 'totalDebt', (b.totalDebt || num(b.shortTermDebt) + num(b.longTermDebt)) + d, 'total debt moves with its component');
                bump('balance', 'netDebt', d, 'net debt = debt - cash');
            }
            bump('balance', 'totalLiabilities', d, 'total liabilities include this item');
        }
        if (spec.side) {
            const offset = spec.side === 'asset' ? d : -d;
            const note = 'offset to equity so assets = liabilities + equity';
            bump('balance', 'totalStockholdersEquity', offset, note);
            bump('balance', 'totalEquity', offset, note);
        }
    };
}

// A ratio defined in the filing must stay defined after the correction (no denominator may become 0).
function ratiosStayDefined(filing, fin) {
    for (const [key, formula] of Object.entries(STATEMENT_RATIOS)) {
        const before = hasInputs(filing, key) ? formula(filing) : null;
        const after = hasInputs(fin, key) ? formula(fin) : null;
        if (before !== null && after === null) refuse(`${key} would be undefined after the correction (a denominator would be 0)`);
    }
}

// Identities that held in the filing must still hold after the correction (guards the cascade).
// A part missing from the data means the identity isn't checked (it can't be said to hold).
const all = (...xs) => xs.every(isNum);
const IDENTITIES = [
    ['free cash flow = operating cash flow + capex', ({ cashFlow: c }) => all(c.operatingCashFlow, c.capitalExpenditure) && [c.freeCashFlow, c.operatingCashFlow + c.capitalExpenditure]],
    ['net debt = total debt - cash', (f) => isNum(f.balance.cashAndCashEquivalents) && [f.balance.netDebt, debtOf(f) - f.balance.cashAndCashEquivalents]],
    ['gross profit = revenue - cost of revenue', ({ income: i }) => all(i.revenue, i.costOfRevenue) && [i.grossProfit, i.revenue - i.costOfRevenue]],
    ['total assets = total liabilities + total equity', ({ balance: b }) => all(b.totalLiabilities, b.totalEquity) && [b.totalAssets, b.totalLiabilities + b.totalEquity]]
];
const holds = (pair) => !!pair && isNum(pair[0]) && isNum(pair[1]) && Math.abs(pair[0] - pair[1]) <= 1e-3 * Math.max(1, Math.abs(pair[0]), Math.abs(pair[1]));

// Applies corrections to a deep copy of rawFinancials. Returns
// { financials, corrections: [{ field, label, filing, corrected, delta }], trace: [{ step, field, before, after, note }] }.
export function applyCorrections(rawFinancials, corrections) {
    if (!rawFinancials || typeof rawFinancials !== 'object') refuse('rawFinancials must be an object');
    const filing = structuredClone(rawFinancials);
    for (const section of ['profile', 'ratios', 'income', 'balance', 'cashFlow']) filing[section] = filing[section] || {};
    const applied = validate(filing, corrections);
    const { financials, steps } = applyStepsWithTrace(filing, [
        ...applied.map((c) => (c.filledIn
            ? { type: `fill in ${c.field}`, amount: c.corrected, apply: correctionApplier(c.field, true) }
            : { type: `correct ${c.field}`, amount: c.delta, apply: correctionApplier(c.field) }))
    ]);
    const f = financials;
    ratiosStayDefined(filing, f);
    if (isNum(filing.balance.totalCurrentLiabilities) && !(f.balance.totalCurrentLiabilities > 0)) refuse('current liabilities would not be positive');
    if (isNum(filing.balance.totalAssets) && !(f.balance.totalAssets > 0)) refuse('total assets would not be positive');
    if (isNum(equityOf(filing)) && Math.abs(equityOf(f)) < 1) refuse('equity would be exactly 0 (Debt/Equity and ROE undefined)');
    for (const [name, pair] of IDENTITIES) {
        if (holds(pair(filing)) && !holds(pair(f))) refuse(`the correction would break "${name}"`);
    }
    const filled = new Set(applied.filter((c) => c.filledIn).map((c) => c.field));
    stampChanges(f, steps.flatMap((st) => st.changes), (ch) => (filled.has(ch.field) ? 'filled in' : 'corrected'));
    return {
        financials: f,
        corrections: applied,
        trace: steps.flatMap((st) => st.changes.map((ch) => ({ step: st.type, ...ch })))
    };
}

// Scores the filing and the corrected data. Gates are re-derived from the corrected data.
// Returns { before, after, diff, corrections, trace, industry } (before/after/diff in the
// scoreWithAdjustments shape). Pure and deterministic; never mutates rawFinancials.
export function scoreWithCorrections(rawFinancials, corrections, industry) {
    const ind = industry ?? industryOf(rawFinancials?.profile);
    const { financials, corrections: applied, trace } = applyCorrections(rawFinancials, corrections);
    const before = calculateFullScore(structuredClone(rawFinancials), ind);
    const after = calculateFullScore(financials, ind);
    return { before, after, diff: diffBreakdowns(before, after), corrections: applied, trace, industry: ind };
}
