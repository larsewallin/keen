import { calculateFullScore } from './calculateScore.js';
import { industryOf } from './classification.js';
import { applyStepsWithTrace, diffBreakdowns } from './adjustments.js';
import { ebitdaOf } from './statementRatios.js';
import { stampChanges } from './sources.js';

// EBITDA restatement: re-states the filed period as if a one-time item of size
// delta = newEbitda - filingEbitda had not been there. NOT a forward-looking scenario.
//
//   operating income     += delta (D&A unchanged), so EBITDA = operating income + D&A becomes newEbitda
//                                                                          -> Debt/EBITDA, EBITDA/Interest, Net Debt/EBITDA, operating margin
//   net income           += delta * (1 - taxRate)                          -> net margin, ROE, ROA
//   operating CF, FCF    += delta * (1 - taxRate), only if options.cash    -> Operating CF ratio, FCF/Debt
//   balance sheet        unchanged: cash, debt, equity, retained earnings, assets are as filed, so
//                        Debt/Equity, RE/Assets, WC/Assets and the liquidity ratios don't move.
//                        (Restating the period's earnings, not rewriting its closing balance sheet;
//                        moving equity without moving cash/assets would unbalance it. ROE and ROA
//                        divide by the filed equity and assets for the same reason.)
//
// The formulas are the existing adjustment appliers (adjustments.js), run as steps:
// operating_income_delta(delta), one_time_charge_exclusion(after-tax), and for a cash item
// operating_cash_flow_delta(after-tax). Negative deltas work the same way. EBITDA 0 or below is
// allowed: the engine's EBITDA <= 0 rule scores it.
//
// taxRate: the filing's effective rate, income tax expense / pre-tax income, clamped to 0-40%;
// FALLBACK_TAX_RATE (21%) when it can't be computed (missing fields or pre-tax income <= 0).
//
// The filing's classification gate (the cyclicality multiplier) are reused from the base run, so the total is non-decreasing in EBITDA.
// Pure and deterministic: never mutates `rawFinancials`, no timestamps in the result.
//
// Returns { before, after, diff, override, restatement, industry }; before/after/diff in the same
// shape scoreWithAdjustments returns.
export const FALLBACK_TAX_RATE = 0.21;
export const MAX_TAX_RATE = 0.40;

export function effectiveTaxRate(income) {
    const tax = income?.incomeTaxExpense, pretax = income?.incomeBeforeTax;
    if (Number.isFinite(tax) && Number.isFinite(pretax) && pretax > 0) {
        const raw = tax / pretax;
        const rate = Math.min(MAX_TAX_RATE, Math.max(0, raw));
        return { rate, source: rate === raw ? 'filing' : 'filing (clamped)' };
    }
    return { rate: FALLBACK_TAX_RATE, source: 'fallback' };
}

// options.amount (step 3, layered restatements): the one-time item itself (delta), used exactly instead of
// newEbitda - filing EBITDA; newEbitda is then ignored (pass null). Same steps, same gates, same result shape.
export function scoreWithEbitdaOverride(rawFinancials, newEbitda, industry, { cash, amount } = {}) {
    if (!rawFinancials || typeof rawFinancials !== 'object') throw new Error('rawFinancials must be an object');
    const byAmount = amount !== undefined;
    if (byAmount && (typeof amount !== 'number' || !Number.isFinite(amount))) {
        throw new Error(`amount must be a finite number, got ${JSON.stringify(amount)}`);
    }
    if (!byAmount && (typeof newEbitda !== 'number' || !Number.isFinite(newEbitda))) {
        throw new Error(`newEbitda must be a finite number, got ${JSON.stringify(newEbitda)}`);
    }
    if (typeof cash !== 'boolean') {
        throw new Error('options.cash is required: true if the restated item was a cash cost, false if non-cash');
    }
    const ind = industry ?? industryOf(rawFinancials.profile);

    const filing = structuredClone(rawFinancials);
    for (const section of ['profile', 'ratios', 'income', 'balance', 'cashFlow']) filing[section] = filing[section] || {};
    const ebitdaBefore = ebitdaOf(filing);
    if (ebitdaBefore === null) throw new Error('EBITDA restatement: EBITDA is missing (operating income or D&A is blank in the filing)');
    const delta = byAmount ? amount : newEbitda - ebitdaBefore;
    const tax = effectiveTaxRate(filing.income);
    const afterTaxDelta = delta * (1 - tax.rate);

    let restated, steps;
    try {
        ({ financials: restated, steps } = applyStepsWithTrace(filing, [
            { type: 'operating_income_delta', amount: delta },   // EBITDA = operating income + D&A follows
            { type: 'one_time_charge_exclusion', amount: afterTaxDelta },
            ...(cash ? [{ type: 'operating_cash_flow_delta', amount: afterTaxDelta }] : [])
        ]));
    } catch (e) {
        throw new Error(`EBITDA restatement: ${e.message}`);
    }
    stampChanges(restated, steps.flatMap((st) => st.changes), 'restated');

    const before = calculateFullScore(structuredClone(rawFinancials), ind);
    // The filing's classification decisions (utility type, cyclicality)
    // are held fixed: the restatement changes figures, not what kind of company this is. This keeps
    // the total non-decreasing in EBITDA (see calculateFullScore's options.gates).
    const after = calculateFullScore(restated, ind, { gates: before.gates });

    return {
        before,
        after,
        diff: diffBreakdowns(before, after),
        override: { field: 'EBITDA (operating income + D&A)', before: ebitdaBefore, after: byAmount ? ebitdaOf(restated) : newEbitda },
        restatement: {
            delta,
            taxRate: tax.rate,
            taxRateSource: tax.source,
            afterTaxDelta,
            cash,
            changes: steps.flatMap((st) => st.changes.map((c) => ({ step: st.type, ...c })))
        },
        industry: ind
    };
}
