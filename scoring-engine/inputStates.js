import { inputsOf } from './sources.js';
import { STATEMENT_RATIOS, hasInputs, blankInputs, debtOf, ebitdaOf, equityOf, liquidityCoverageParts, totalLiabilitiesOf } from './statementRatios.js';

// INPUT STATES: what each scored ratio is computed from, in this order of precedence.
//   ok              computed from the annual statements (statementRatios.js; revision 14: FMP's TTM
//                   ratio fields are never read)
//   derivable       a statement line the ratio needs is blank but is derived from other lines
//                   (short-term debt = total - long-term debt, total liabilities = assets - equity, or a
//                   line the source stamped "derived: ..." such as operating income = revenue - total
//                   costs and expenses)
//   derivable (approximate)  scored like derivable, from a line the source stamped "approximate: ..."
//                   (operating income = pre-tax income + interest expense when the filing has no
//                   operating-income line); labelled approximate
//   defined zero    a real zero with a meaning: no debt -> leverage ratios in the top band;
//                   receivables under 0.5% of revenue -> DSO / receivables turnover excellent;
//                   no interest and no long-term borrowings -> coverage full marks
//   not applicable  no cost of revenue (gross margin, inventory turnover, DIO, DPO, CCC; this comes first),
//                   no inventory (DIO, inventory turnover; an absent inventory line counts as none unless the
//                   source stamped it missing; the CCC is then DSO - DPO), no payables (DPO), no current assets
//                   (a bank: current / quick / cash ratio, OCF ratio, WC/assets). Excluded; its
//                   points are reweighted across the rest of its category (categories.js)
//   missing         none of the above: 0 points, flagged
// Replaces the old zero overrides (neutral 50% for a 0 DSO / DIO / CCC, full marks for DIO / DPO /
// inventory turnover in managed care, airlines and some tech, and the all-working-capital-zero
// fallback). Pure: reads `data` only.

export const STATES = { OK: 'ok', DERIVABLE: 'derivable', DERIVABLE_APPROX: 'derivable (approximate)', DEFINED_ZERO: 'defined zero', NA: 'not applicable', MISSING: 'missing' };
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

// The ratios computed by STATEMENT_RATIOS (statementRatios.js).
export const STATEMENT_RATIO_KEYS = Object.keys(STATEMENT_RATIOS);
// A computed 0 for these means "none of it", not a value to score (it is defined zero or n/a).
const ZERO_IS_NONE = new Set(['dso', 'dio', 'dpo', 'receivablesTurnover', 'inventoryTurnover']);

const st = (state, value, note) => ({ state, value: value ?? null, note });

// "No long-term borrowings": long-term debt at most this share of revenue (lease-only balance sheets).
export const NO_BORROWINGS_MAX_LTD_TO_REVENUE = 0.01;
// Receivables under this share of revenue are a defined zero for receivable days (information since revision 18).
export const TINY_RECEIVABLES_TO_REVENUE = 0.005;

// Facts used by several rules.
function facts(data) {
    const { income: i, balance: b } = data;
    const debtKnown = isNum(b.totalDebt) || isNum(b.shortTermDebt) || isNum(b.longTermDebt);
    const debt = debtKnown ? debtOf(data) : null;
    return {
        noDebt: debtKnown && debt === 0,
        // "no borrowings": total debt, short-term included, <= 1% of revenue (lease-only balance sheets). External review
        // round 2: until revision 41 only long-term debt was compared, so large short-term borrowings counted as none
        // (the larger of total debt and the long-term line: a total filed below its long-term part never loosens the rule)
        noBorrowings: debtKnown && (debt === 0 || (isNum(debt) && isNum(i.revenue) && i.revenue > 0
            && Math.max(debt, isNum(b.longTermDebt) ? b.longTermDebt : 0) / i.revenue <= NO_BORROWINGS_MAX_LTD_TO_REVENUE)),
        tinyReceivables: isNum(b.netReceivables) && isNum(i.revenue) && i.revenue > 0 && b.netReceivables / i.revenue < TINY_RECEIVABLES_TO_REVENUE,
        // no inventory: a 0, or no inventory line at all unless the source stamped it missing (an earlier
        // filing tagged it, or a reviewed exception)
        noInventory: b.inventory === 0 || (!isNum(b.inventory) && !/^(missing|exception):/.test(String(data.sources?.fields?.['balance.inventory'] ?? ''))),
        inventoryLineAbsent: !isNum(b.inventory),
        noPayables: b.accountPayables === 0,
        bank: !(b.totalCurrentAssets > 0) && !(b.totalCurrentLiabilities > 0)
    };
}

// The ratios built on cost of revenue: without it neither DIO nor DPO can be defined, so they, the CCC,
// gross margin and inventory turnover are not applicable (step 1 B3 (ii); reweighted, never removed from the max).
const COST_RATIOS = new Set(['grossMargin', 'inventoryTurnover', 'dio', 'dpo', 'cashConversionCycle']);
const costAbsentNote = (data) => {
    const stamp = data.sources?.fields?.['income.costOfRevenue'];
    return String(stamp || '').startsWith('exception:') ? `cost of revenue read as absent (${stamp})` : 'no standard cost-of-revenue tag';
};

function resolveStatementRatio(k, data, f) {
    if (COST_RATIOS.has(k) && !isNum(data.income?.costOfRevenue)) return st(STATES.NA, null, costAbsentNote(data));
    // no inventory line (and none expected): the inventory leg is 0 days, CCC = DSO - DPO (B3 iii)
    if (k === 'cashConversionCycle' && f.noInventory && f.inventoryLineAbsent) {
        const d = { ...data, balance: { ...data.balance, inventory: 0 } };
        if (hasInputs(d, k) && isNum(STATEMENT_RATIOS[k](d))) return st(STATES.OK, STATEMENT_RATIOS[k](d), 'no inventory line in the filing: CCC = DSO - DPO');
    }
    let why;
    if (hasInputs(data, k)) {
        const v = STATEMENT_RATIOS[k](data);
        if (isNum(v) && !(v === 0 && ZERO_IS_NONE.has(k))) return st(STATES.OK, v);
        why = v === 0 ? 'computed as 0' : 'undefined (a denominator is 0)';
    } else why = `${blankInputs(data, k).join(', ')} blank`;
    if ((k === 'dso' || k === 'receivablesTurnover') && f.tinyReceivables) {
        return st(STATES.DEFINED_ZERO, k === 'dso' ? 0 : Infinity, 'receivables under 0.5% of revenue');
    }
    if (k === 'debtToEquity' && f.noDebt) return st(STATES.DEFINED_ZERO, 0, 'no debt');
    if ((k === 'dio' || k === 'inventoryTurnover') && f.noInventory) return st(STATES.NA, null, f.inventoryLineAbsent ? 'no inventory line in the filing' : 'no inventory');
    if (k === 'dpo' && f.noPayables) return st(STATES.NA, null, 'no payables');
    if (['currentRatio', 'quickRatio', 'cashRatio'].includes(k) && f.bank) return st(STATES.NA, null, 'no current assets or liabilities');
    return st(STATES.MISSING, null, why);
}

// { ratioKey: { state, value, note } } for every scored ratio. EBITDA-based ratios report the
// raw quotient; calculateFullScore keeps its EBITDA <= 0 rule on top.
// options.interestBasis: 'EBITDA' (default) or 'EBIT' (revision 31: the interest-cover basis a group's rating-agency
// grid grades, when AGENCY_INTEREST_BASIS_FROM_GRID is on; agencyBands.js)
export function resolveInputs(data, { interestBasis = 'EBITDA', leasesInDebt = false } = {}) {
    const { income: i, balance: b, cashFlow: c } = data;
    const f = facts(data);
    const out = {};
    for (const k of STATEMENT_RATIO_KEYS) out[k] = resolveStatementRatio(k, data, f);
    // ROE is not meaningful when equity is zero or negative (P3, revision 11): not applicable, its points
    // reweighted within Financial strength. Revision 99: calculateFullScore scores it 0, not reweighted (NEGATIVE_EQUITY_ROE). Before, a loss over negative equity read as a positive ROE,
    // and a higher EBITDA lowered ROE (the restatement divides the after-tax change by filed equity).
    if (isNum(equityOf(data)) && equityOf(data) <= 0) out.roe = st(STATES.NA, null, 'equity <= 0: ROE not meaningful');

    const debtKnown = isNum(b.totalDebt) || isNum(b.shortTermDebt) || isNum(b.longTermDebt);
    const debt = debtKnown ? debtOf(data) : null;
    const ebitda = ebitdaOf(data) ?? NaN;   // operating income + D&A; blank part -> missing
    const ebitdaKnown = isNum(ebitda);

    out.operatingCFRatio = f.bank ? st(STATES.NA, null, 'no current assets or liabilities')
        : !(b.totalCurrentLiabilities > 0) ? st(STATES.MISSING, null, 'current liabilities blank or 0')
        : !isNum(c.operatingCashFlow) ? st(STATES.MISSING, null, 'operating cash flow blank')
        : st(STATES.OK, c.operatingCashFlow / b.totalCurrentLiabilities);

    out.debtToEBITDA = !debtKnown || !ebitdaKnown ? st(STATES.MISSING, null, `${debtKnown ? 'EBITDA' : 'debt'} blank`)
        : f.noDebt ? st(STATES.DEFINED_ZERO, 0, 'no debt') : st(STATES.OK, debt / ebitda);
    // net of cash + short-term investments, the one cash figure every ratio uses (revision 41; owner, 2026-10-23); a blank
    // short-term investments line counts as 0, as in the other ratios. Information only, no points.
    const cashAndSti = b.cashAndCashEquivalents + (isNum(b.shortTermInvestments) ? b.shortTermInvestments : 0);
    out.netDebtToEBITDA = !debtKnown || !ebitdaKnown || !isNum(b.cashAndCashEquivalents) ? st(STATES.MISSING, null, 'debt, cash or EBITDA blank')
        : f.noDebt ? st(STATES.DEFINED_ZERO, -cashAndSti / ebitda, 'no debt')
        : st(STATES.OK, (debt - cashAndSti) / ebitda);
    out.fcfToDebt = !debtKnown ? st(STATES.MISSING, null, 'debt blank')
        : f.noDebt ? st(STATES.DEFINED_ZERO, Infinity, 'no debt')
        : !isNum(c.freeCashFlow) ? st(STATES.MISSING, null, 'free cash flow blank')
        : st(STATES.OK, c.freeCashFlow / debt);

    const ebitBasis = interestBasis === 'EBIT';
    const cover = ebitBasis ? (isNum(i.operatingIncome) ? i.operatingIncome : NaN) : ebitda, what = ebitBasis ? 'EBIT' : 'EBITDA';
    if (!isNum(cover)) out.ebitdaToInterest = st(STATES.MISSING, null, ebitBasis ? 'operating income blank' : 'EBITDA blank');
    else if (isNum(i.interestExpense) && i.interestExpense > 0) out.ebitdaToInterest = st(STATES.OK, cover / i.interestExpense, ebitBasis ? 'EBIT / interest (the group\'s rating-agency grid)' : undefined);
    else if (cover <= 0) out.ebitdaToInterest = st(STATES.OK, cover, `${what} <= 0 and no interest: scored on ${what}, as before`);
    else if (f.noBorrowings) out.ebitdaToInterest = st(STATES.DEFINED_ZERO, Infinity, 'no interest expense and no long-term borrowings');
    else out.ebitdaToInterest = st(STATES.MISSING, null, `interest expense ${isNum(i.interestExpense) ? 'is 0' : 'blank'} but the company has long-term borrowings`);

    out.operatingMargin = isNum(i.operatingIncome) && i.revenue ? st(STATES.OK, i.operatingIncome / i.revenue) : st(STATES.MISSING, null, 'operating income or revenue blank');
    out.arToSales = isNum(b.netReceivables) && i.revenue ? st(STATES.OK, b.netReceivables / i.revenue) : st(STATES.MISSING, null, 'receivables or revenue blank');
    out.retainedEarningsToAssets = isNum(b.retainedEarnings) && b.totalAssets ? st(STATES.OK, b.retainedEarnings / b.totalAssets) : st(STATES.MISSING, null, 'retained earnings or assets blank');
    out.workingCapitalToAssets = f.bank ? st(STATES.NA, null, 'no current assets or liabilities')
        : isNum(b.totalCurrentAssets) && isNum(b.totalCurrentLiabilities) && b.totalAssets
            ? st(STATES.OK, (b.totalCurrentAssets - b.totalCurrentLiabilities) / b.totalAssets)
            : st(STATES.MISSING, null, 'current assets, current liabilities or assets blank');

    // Liquidity ratios (revision 11, statementRatios.js). Short-term investments and dividends blank
    // count as 0 (stamped "not reported"); short-term debt and total liabilities blank are derived
    // (totalDebt - longTermDebt, totalAssets - equity) when possible.
    // Undrawn committed facilities (P7) are a coverage source only; blank counts as 0 and never changes the state.
    const parts = liquidityCoverageParts(data);
    if (!parts) {
        out.liquidityCoverage = st(STATES.MISSING, null, !isNum(b.cashAndCashEquivalents) ? 'cash blank'
            : !isNum(c.operatingCashFlow) ? 'operating cash flow blank'
            : !isNum(c.capitalExpenditure) ? 'capital expenditure and D&A blank (the maintenance-capex use is unknown)'
            : 'short-term debt blank and not derivable (needs totalDebt and longTermDebt)');
    } else if (parts.uses === 0) {
        out.liquidityCoverage = { ...st(STATES.DEFINED_ZERO, Infinity, 'no 12-month uses: no short-term debt, capex term or dividends, and OCF >= 0'), parts };
    } else {
        // QA Q17 (revision 28 wording, no score change): when the debt total is long-term debt alone, the derivation is
        // circular (the total was built from the blank line) and only says there are no short-term borrowings: read as
        // 0, state ok (636 latest 10-Ks, KFRC; docs/data-quality-step0-2026-10.md section 6)
        out.liquidityCoverage = { ...(parts.capexFromDA
            ? st(STATES.DERIVABLE_APPROX, parts.sources / parts.uses, 'capital expenditure not filed; D&A used as maintenance capex (approximate)')
            : parts.shortTermDebtDerived && parts.shortTermDebt === 0
            ? st(STATES.OK, parts.sources / parts.uses, 'no short-term borrowings read (0)')
            : parts.shortTermDebtDerived
            ? st(STATES.DERIVABLE, parts.sources / parts.uses, 'short-term debt blank; derived as totalDebt - longTermDebt')
            : st(STATES.OK, parts.sources / parts.uses)), parts };
    }
    out.cashToAssets = isNum(b.cashAndCashEquivalents) && b.totalAssets > 0
        ? st(STATES.OK, (b.cashAndCashEquivalents + (isNum(b.shortTermInvestments) ? b.shortTermInvestments : 0)) / b.totalAssets)
        : st(STATES.MISSING, null, 'cash or total assets blank');
    const L = totalLiabilitiesOf(data);
    out.liabilitiesToAssets = !(b.totalAssets > 0) ? st(STATES.MISSING, null, 'total assets blank')
        : L.value === null ? st(STATES.MISSING, null, 'total liabilities blank and not derivable (needs equity)')
        : L.derived ? st(STATES.DERIVABLE, L.value / b.totalAssets, 'total liabilities blank; derived as totalAssets - equity')
        : st(STATES.OK, L.value / b.totalAssets);
    // A statement line the source derived (stamped "derived: ..." in sources.fields, e.g. operating income =
    // revenue - total costs and expenses when the filing has no operating-income line) makes the ratios that
    // read it derivable: same value and points, labelled as derived.
    for (const [k, x] of Object.entries(out)) {
        if (x.state !== STATES.OK) continue;
        const ins = inputsOf(data, k, x.state);
        const a = ins.find((i) => String(i.source).startsWith('approximate:'));
        const d = ins.find((i) => String(i.source).startsWith('derived:'));
        if (a) out[k] = { ...x, state: STATES.DERIVABLE_APPROX, note: `${a.field.split('.')[1]} ${a.source}` };
        else if (d) out[k] = { ...x, state: STATES.DERIVABLE, note: `${d.field.split('.')[1]} ${d.source}` };
    }
    // "Not provided" scores 0 (owner, 2026-10-21, brief 2.2 on 2.2a): a scored ratio any of whose lines is blank and stamped
    // missing ("missing: not provided in the upload") is missing, never not applicable, derived or counted as 0, so leaving
    // a line out never helps. The SEC path stamps only inventory missing, which no scored ratio reads: no SEC score changes.
    const stampedMissing = (path) => { const [s2, k2] = path.split('.'); return !isNum(data[s2]?.[k2]) && /^missing:/.test(String(data.sources?.fields?.[path] ?? '')); };
    // revision 44 (scoring-engine/leases.js): where operating lease liabilities count as debt, the lease line is one of the
    // debt ratios' lines, so leaving it out of an upload makes them missing instead of lowering debt
    for (const [k, base] of Object.entries(SCORED_RATIO_LINES)) {
        const lines = leasesInDebt && LEASE_RATIOS.includes(k) ? [...base, LEASE_LINE] : base;
        const gone = lines.filter(stampedMissing);
        if (gone.length && out[k] && out[k].state !== STATES.MISSING) out[k] = st(STATES.MISSING, null, `not provided: ${gone.join(', ')}`);
    }
    return out;
}

// Every statement line each scored ratio reads, derivations included (2.2: a not-provided line among them makes the ratio
// missing)
const DEBT_LINES = ['balance.totalDebt', 'balance.shortTermDebt', 'balance.longTermDebt'];
const LEASE_LINE = 'balance.operatingLeaseLiabilities', LEASE_RATIOS = ['debtToEBITDA', 'fcfToDebt'];
const EQUITY_LINES = ['balance.totalStockholdersEquity', 'balance.totalEquity'];
export const SCORED_RATIO_LINES = Object.freeze({
    liquidityCoverage: ['balance.cashAndCashEquivalents', 'balance.shortTermInvestments', 'cashFlow.operatingCashFlow', ...DEBT_LINES, 'cashFlow.capitalExpenditure', 'cashFlow.depreciationAndAmortization', 'cashFlow.netDividendsPaid'],
    operatingCFRatio: ['cashFlow.operatingCashFlow', 'balance.totalCurrentLiabilities', 'balance.totalCurrentAssets'],   // no current assets: not applicable
    cashToAssets: ['balance.cashAndCashEquivalents', 'balance.shortTermInvestments', 'balance.totalAssets'],
    currentRatio: ['balance.totalCurrentAssets', 'balance.totalCurrentLiabilities'],
    quickRatio: ['balance.cashAndCashEquivalents', 'balance.shortTermInvestments', 'balance.netReceivables', 'balance.totalCurrentLiabilities', 'balance.totalCurrentAssets'],
    debtToEBITDA: [...DEBT_LINES, 'income.operatingIncome', 'cashFlow.depreciationAndAmortization'],
    ebitdaToInterest: ['income.operatingIncome', 'cashFlow.depreciationAndAmortization', 'income.interestExpense'],
    fcfToDebt: ['cashFlow.freeCashFlow', 'cashFlow.operatingCashFlow', 'cashFlow.capitalExpenditure', ...DEBT_LINES],
    liabilitiesToAssets: ['balance.totalLiabilities', 'balance.totalAssets', ...EQUITY_LINES],
    roe: ['income.netIncome', ...EQUITY_LINES],
    operatingMargin: ['income.operatingIncome', 'income.revenue'],
    grossMargin: ['income.revenue', 'income.costOfRevenue'],
    netMargin: ['income.netIncome', 'income.revenue'],
    roa: ['income.netIncome', 'balance.totalAssets'],
    retainedEarningsToAssets: ['balance.retainedEarnings', 'balance.totalAssets'],
    workingCapitalToAssets: ['balance.totalCurrentAssets', 'balance.totalCurrentLiabilities', 'balance.totalAssets']
});
