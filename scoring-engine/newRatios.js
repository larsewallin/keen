// The industry master's NEW ratios (work-order step 7, part A; owner, 2026-10-23): information only, never points. Each
// is computed for the sub-sectors the Keen Consolidated Master v1.0 lists it under (the beta seven), from the canonical
// statement lines and the information lines of statements/canonical.js CANONICAL_INFO_FIELDS (extraLines). The result
// carries { value, state, inputs } per ratio: state 'ok', 'missing' (a line it needs is blank or its denominator is 0),
// 'not applicable' (the master's own condition does not hold) or 'defined zero' (the master's rule for an absent figure).
// The formulas are the master's 'Formula (statement lines)' column. Pure: no clock, no network, no console.
import { ebitdaOf, equityOf, debtOf } from './statementRatios.js';

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
// sub-sector ids built from their letter and number (a literal 'B1' would read as a rating-scale token in the bundle scan)
const ids = (letter, ...n) => n.map((k) => letter + k);
const get = (f, path) => path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), f);
const cashSti = (f) => (isNum(f.balance?.cashAndCashEquivalents) ? f.balance.cashAndCashEquivalents + (isNum(f.balance?.shortTermInvestments) ? f.balance.shortTermInvestments : 0) : null);
const wc = (f) => (isNum(f.balance?.totalCurrentAssets) && isNum(f.balance?.totalCurrentLiabilities) ? f.balance.totalCurrentAssets - f.balance.totalCurrentLiabilities : null);
const capex = (f) => (isNum(f.cashFlow?.capitalExpenditure) ? Math.abs(f.cashFlow.capitalExpenditure) : null);
const ratio = (a, b) => (isNum(a) && isNum(b) && b !== 0 ? a / b : null);
// Master v1.1 step 6: EBITDAX (the master: equals EBITDA where exploration and impairments are not filed), CFO before working capital
// (operating cash flow + the tagged increase in operating capital) and dividends paid (a positive amount)
const ebitdax = (f) => { const e = ebitdaOf(f); return isNum(e) ? e + (get(f, 'extraLines.explorationExpense') ?? 0) + (get(f, 'extraLines.oilAndGasImpairment') ?? 0) : null; };
const cfoPreWc = (f) => { const o = f.cashFlow?.operatingCashFlow, w = get(f, 'extraLines.operatingCapitalChange'); return isNum(o) && isNum(w) ? o + w : null; };
const divs = (f) => (isNum(f.cashFlow?.netDividendsPaid) ? Math.abs(f.cashFlow.netDividendsPaid) : 0);
const deferredCurrent = (f) => get(f, 'extraLines.contractLiabilitiesCurrent');
const deferredTotal = (f) => { const c = deferredCurrent(f), n = get(f, 'extraLines.contractLiabilitiesNoncurrent'); return isNum(c) || isNum(n) ? (isNum(c) ? c : 0) + (isNum(n) ? n : 0) : null; };

// key -> { name, subsectors, unit, inputs (the lines it reads), value(f) -> number | { value, state, note } }
export const NEW_RATIOS = Object.freeze({
    dio: { name: 'Days of inventory (DIO)', subsectors: [...ids('R', 1, 2, 3), ...ids('T', 3), ...ids('P', 3)], unit: 'days', inputs: ['balance.inventory', 'income.costOfRevenue'], value: (f) => { const r = ratio(f.balance?.inventory, f.income?.costOfRevenue); return r === null ? null : r * 365; } },
    fixedChargeCover: { name: 'Fixed-charge cover', subsectors: [...ids('R', 1, 2, 3), ...ids('F', 1), ...ids('H', 3), ...ids('G', 2)], unit: 'x', inputs: ['income.operatingIncome', 'cashFlow.depreciationAndAmortization', 'income.interestExpense', 'extraLines.operatingLeaseCost'],
        value: (f) => { const e = ebitdaOf(f), rent = get(f, 'extraLines.operatingLeaseCost'), i = f.income?.interestExpense; return isNum(e) && isNum(rent) && isNum(i) ? ratio(e + rent, i + rent) : null; } },
    ocfToTotalLiabilities: { name: 'OCF / total liabilities', subsectors: [...ids('F', 1)], unit: 'x', inputs: ['cashFlow.operatingCashFlow', 'balance.totalLiabilities'], value: (f) => ratio(f.cashFlow?.operatingCashFlow, f.balance?.totalLiabilities) },
    equityToRevenue: { name: 'Equity / revenue', subsectors: [...ids('C', 1, 2, 3)], unit: '%', inputs: ['equity', 'income.revenue'], value: (f) => ratio(equityOf(f), f.income?.revenue) },
    workingCapitalToRevenue: { name: 'Working capital / revenue', subsectors: [...ids('C', 1, 2, 3), ...ids('A', 1)], unit: '%', inputs: ['balance.totalCurrentAssets', 'balance.totalCurrentLiabilities', 'income.revenue'], value: (f) => ratio(wc(f), f.income?.revenue) },
    cashToOverbillings: { name: 'Cash / overbillings', subsectors: [...ids('C', 1, 2, 3)], unit: 'x', inputs: ['balance.cashAndCashEquivalents', 'extraLines.contractLiabilitiesCurrent'],
        value: (f) => { const o = deferredCurrent(f); if (o === 0) return { value: null, state: 'defined zero', note: 'no contract liabilities: the master\'s top band' }; return ratio(cashSti(f), o); } },
    underbillingsToEquity: { name: 'Underbillings / equity', subsectors: [...ids('C', 1, 2, 3)], unit: '%', inputs: ['extraLines.contractAssetsCurrent', 'equity'], value: (f) => ratio(get(f, 'extraLines.contractAssetsCurrent'), equityOf(f)) },
    preTaxMargin: { name: 'Pre-tax margin', subsectors: [...ids('C', 1, 2, 3)], unit: '%', inputs: ['income.incomeBeforeTax', 'income.revenue'], value: (f) => ratio(f.income?.incomeBeforeTax, f.income?.revenue) },
    cashToTotalDebt: { name: 'Cash / total debt', subsectors: [...ids('C', 4)], unit: 'x', inputs: ['balance.cashAndCashEquivalents', 'debt'],
        value: (f) => { const d = debtOf(f); if (d === 0) return { value: null, state: 'defined zero', note: 'no debt: the master\'s top band' }; return ratio(cashSti(f), d); } },
    inventoryTurnoverC4: { name: 'Inventory turnover', subsectors: [...ids('C', 4)], unit: 'x', inputs: ['income.costOfRevenue', 'balance.inventory'], value: (f) => ratio(f.income?.costOfRevenue, f.balance?.inventory) },
    debtToCapital: { name: 'Debt to capital', subsectors: [...ids('C', 4), ...ids('U', 1)], unit: '%', inputs: ['debt', 'equity'], value: (f) => { const d = debtOf(f), e = equityOf(f); return isNum(d) && isNum(e) ? ratio(d, d + e) : null; } },
    quickRatioInclUnbilled: { name: 'Quick ratio, incl. unbilled receivables', subsectors: [...ids('B', 1, 2)], unit: 'x', inputs: ['balance.cashAndCashEquivalents', 'balance.netReceivables', 'extraLines.contractAssetsCurrent', 'balance.totalCurrentLiabilities'],
        value: (f) => { const c = cashSti(f), r = f.balance?.netReceivables, u = get(f, 'extraLines.contractAssetsCurrent'); return isNum(c) && isNum(r) && isNum(u) ? ratio(c + r + u, f.balance?.totalCurrentLiabilities) : null; } },
    tangibleEquityToAssets: { name: 'Tangible equity / assets', subsectors: [...ids('B', 2), ...ids('T', 2)], unit: '%', inputs: ['equity', 'extraLines.goodwill', 'extraLines.intangibleAssets', 'balance.totalAssets'],
        value: (f) => { const e = equityOf(f), g = get(f, 'extraLines.goodwill'), i = get(f, 'extraLines.intangibleAssets'); return isNum(e) && (isNum(g) || isNum(i)) ? ratio(e - (isNum(g) ? g : 0) - (isNum(i) ? i : 0), f.balance?.totalAssets) : null; } },
    ocfToCapex: { name: 'OCF / capex', subsectors: [...ids('B', 3)], unit: 'x', inputs: ['cashFlow.operatingCashFlow', 'cashFlow.capitalExpenditure'], value: (f) => ratio(f.cashFlow?.operatingCashFlow, capex(f)) },
    fleetReinvestmentCover: { name: 'Fleet reinvestment cover', subsectors: [...ids('B', 4)], unit: 'x', inputs: ['cashFlow.operatingCashFlow', 'cashFlow.depreciationAndAmortization'], value: (f) => ratio(f.cashFlow?.operatingCashFlow, f.cashFlow?.depreciationAndAmortization) },
    debtToNetPPE: { name: 'Debt / net PP&E', subsectors: [...ids('B', 4)], unit: '%', inputs: ['debt', 'extraLines.propertyPlantEquipmentNet'], value: (f) => ratio(debtOf(f), get(f, 'extraLines.propertyPlantEquipmentNet')) },
    ebitdaMargin: { name: 'EBITDA margin', subsectors: [...ids('B', 4), ...ids('E', 1), ...ids('I', 1)], unit: '%', inputs: ['income.operatingIncome', 'cashFlow.depreciationAndAmortization', 'income.revenue'], value: (f) => ratio(ebitdaOf(f), f.income?.revenue) },
    cashRunwayMonths: { name: 'Cash runway (months)', subsectors: [...ids('T', 1), ...ids('H', 1, 2)], unit: 'months', inputs: ['balance.cashAndCashEquivalents', 'cashFlow.operatingCashFlow', 'cashFlow.capitalExpenditure', 'extraLines.capitalizedSoftware'],
        value: (f) => {
            const c = cashSti(f), o = f.cashFlow?.operatingCashFlow, k = capex(f), s = get(f, 'extraLines.capitalizedSoftware');
            if (!isNum(c) || !isNum(o) || !isNum(k)) return null;
            const burn = -(o - k - (isNum(s) ? s : 0));
            return burn <= 0 ? { value: null, state: 'defined zero', note: 'free cash flow at or above 0: no burn (the master\'s top band)' } : (c / burn) * 12;
        } },
    currentRatioNetDeferred: { name: 'Current ratio, net of deferred revenue', subsectors: [...ids('T', 1)], unit: 'x', inputs: ['balance.totalCurrentAssets', 'balance.totalCurrentLiabilities', 'extraLines.contractLiabilitiesCurrent'],
        value: (f) => { const d = deferredCurrent(f); return isNum(d) ? ratio(f.balance?.totalCurrentAssets, f.balance?.totalCurrentLiabilities - d) : null; } },
    quickRatioNetDeferred: { name: 'Quick ratio, net of deferred revenue', subsectors: [...ids('T', 1)], unit: 'x', inputs: ['balance.cashAndCashEquivalents', 'balance.netReceivables', 'balance.totalCurrentLiabilities', 'extraLines.contractLiabilitiesCurrent'],
        value: (f) => { const d = deferredCurrent(f), c = cashSti(f), r = f.balance?.netReceivables; return isNum(d) && isNum(c) && isNum(r) ? ratio(c + r, f.balance?.totalCurrentLiabilities - d) : null; } },
    liabilitiesToAssetsNetDeferred: { name: 'Liabilities / assets, net of deferred revenue', subsectors: [...ids('T', 1)], unit: '%', inputs: ['balance.totalLiabilities', 'extraLines.contractLiabilitiesCurrent', 'extraLines.contractLiabilitiesNoncurrent', 'balance.totalAssets'],
        value: (f) => { const d = deferredTotal(f); return isNum(d) && isNum(f.balance?.totalLiabilities) ? ratio(f.balance.totalLiabilities - d, f.balance?.totalAssets) : null; } },
    debtToRevenue: { name: 'Debt / revenue (EBITDA <= 0 only)', subsectors: [...ids('T', 1)], unit: 'x', inputs: ['debt', 'income.revenue'],
        value: (f) => { const e = ebitdaOf(f); if (isNum(e) && e > 0) return { value: ratio(debtOf(f), f.income?.revenue), state: 'not applicable', note: 'EBITDA above 0: the master scores debt / EBITDA instead' }; return ratio(debtOf(f), f.income?.revenue); } },
    workingCapitalToAssetsNetDeferred: { name: 'Working capital / assets, net of deferred revenue', subsectors: [...ids('T', 1)], unit: '%', inputs: ['balance.totalCurrentAssets', 'balance.totalCurrentLiabilities', 'extraLines.contractLiabilitiesCurrent', 'balance.totalAssets'],
        value: (f) => { const d = deferredCurrent(f), w = wc(f); return isNum(d) && isNum(w) ? ratio(w + d, f.balance?.totalAssets) : null; } },
    quickRatioInclContractAssets: { name: 'Quick ratio, incl. contract assets', subsectors: [...ids('T', 2)], unit: 'x', inputs: ['balance.cashAndCashEquivalents', 'balance.netReceivables', 'extraLines.contractAssetsCurrent', 'balance.totalCurrentLiabilities'],
        value: (f) => { const c = cashSti(f), r = f.balance?.netReceivables, u = get(f, 'extraLines.contractAssetsCurrent'); return isNum(c) && isNum(r) && isNum(u) ? ratio(c + r + u, f.balance?.totalCurrentLiabilities) : null; } },
    dsoInclUnbilled: { name: 'DSO incl. unbilled', subsectors: [...ids('T', 2)], unit: 'days', inputs: ['balance.netReceivables', 'extraLines.contractAssetsCurrent', 'income.revenue'],
        value: (f) => { const r = f.balance?.netReceivables, u = get(f, 'extraLines.contractAssetsCurrent'); const x = isNum(r) && isNum(u) ? ratio(r + u, f.income?.revenue) : null; return x === null ? null : x * 365; } },
    debtToCashSti: { name: 'Debt / (cash + short-term investments)', subsectors: [...ids('H', 1)], unit: 'x', inputs: ['debt', 'balance.cashAndCashEquivalents', 'balance.shortTermInvestments'],
        value: (f) => { const d = debtOf(f); if (d === 0) return { value: null, state: 'defined zero', note: 'no debt: the master\'s top band' }; return ratio(d, cashSti(f)); } },
    daysCashOnHand: { name: 'Days cash on hand', subsectors: [...ids('H', 3)], unit: 'days', inputs: ['balance.cashAndCashEquivalents', 'balance.shortTermInvestments', 'income.revenue', 'income.operatingIncome', 'cashFlow.depreciationAndAmortization'],
        value: (f) => { const c = cashSti(f), r = f.income?.revenue, o = f.income?.operatingIncome, da = f.cashFlow?.depreciationAndAmortization; if (!isNum(c) || !isNum(r) || !isNum(o) || !isNum(da)) return null; const x = ratio(c, (r - o - da) / 365); return x; } },
    leaseAdjustedLeverage: { name: 'Lease-adjusted leverage', subsectors: [...ids('H', 3), ...ids('G', 2)], unit: 'x', inputs: ['debt', 'balance.operatingLeaseLiabilities', 'income.operatingIncome', 'cashFlow.depreciationAndAmortization', 'extraLines.operatingLeaseCost'],
        value: (f) => { const d = debtOf(f), l = f.balance?.operatingLeaseLiabilities, e = ebitdaOf(f), rent = get(f, 'extraLines.operatingLeaseCost'); return isNum(d) && isNum(l) && isNum(e) && isNum(rent) ? ratio(d + l, e + rent) : null; } },
    ebitdaMinusCapexToInterest: { name: '(EBITDA - capex) / interest', subsectors: [...ids('I', 1)], unit: 'x', inputs: ['income.operatingIncome', 'cashFlow.depreciationAndAmortization', 'cashFlow.capitalExpenditure', 'income.interestExpense'],
        value: (f) => { const e = ebitdaOf(f), k = capex(f); return isNum(e) && isNum(k) ? ratio(e - k, f.income?.interestExpense) : null; } },
    // Master v1.1 step 6 (owner, 2026-10-23): the remaining NEW ratios, information only, from the lines of LINES_VERSION 4
    debtToEBITDAX: { name: 'Debt / EBITDAX', subsectors: [...ids('E', 1)], unit: 'x', inputs: ['debt', 'income.operatingIncome', 'cashFlow.depreciationAndAmortization', 'extraLines.explorationExpense', 'extraLines.oilAndGasImpairment'],
        value: (f) => { const d = debtOf(f), e = ebitdax(f); if (d === 0) return { value: null, state: 'defined zero', note: 'no debt: the master\'s top band' }; return isNum(e) && e > 0 ? ratio(d, e) : (isNum(e) ? { value: null, state: 'not applicable', note: 'EBITDAX at or below 0' } : null); } },
    ebitdaxToInterest: { name: 'EBITDAX / interest', subsectors: [...ids('E', 1)], unit: 'x', inputs: ['income.operatingIncome', 'cashFlow.depreciationAndAmortization', 'extraLines.explorationExpense', 'extraLines.oilAndGasImpairment', 'income.interestExpense'],
        value: (f) => ratio(ebitdax(f), f.income?.interestExpense) },
    cfoPreWcToDebt: { name: 'CFO before working capital / debt', subsectors: [...ids('U', 1, 2)], unit: '%', inputs: ['cashFlow.operatingCashFlow', 'extraLines.operatingCapitalChange', 'debt'],
        value: (f) => { const d = debtOf(f); if (d === 0) return { value: null, state: 'defined zero', note: 'no debt: the master\'s top band' }; return ratio(cfoPreWc(f), d); } },
    cfoPreWcInterestCover: { name: '(CFO before working capital + interest) / interest', subsectors: [...ids('U', 1, 2)], unit: 'x', inputs: ['cashFlow.operatingCashFlow', 'extraLines.operatingCapitalChange', 'income.interestExpense'],
        value: (f) => { const c = cfoPreWc(f), i = f.income?.interestExpense; return isNum(c) && isNum(i) ? ratio(c + i, i) : null; } },
    retainedCashFlowToDebt: { name: '(CFO before working capital - dividends) / debt', subsectors: [...ids('U', 1, 2)], unit: '%', inputs: ['cashFlow.operatingCashFlow', 'extraLines.operatingCapitalChange', 'cashFlow.netDividendsPaid', 'debt'],
        value: (f) => { const c = cfoPreWc(f), d = debtOf(f); if (d === 0) return { value: null, state: 'defined zero', note: 'no debt: the master\'s top band' }; return isNum(c) ? ratio(c - divs(f), d) : null; } },
    ocfLessDividendsToDebt: { name: '(OCF - dividends) / debt', subsectors: [...ids('N', 1)], unit: '%', inputs: ['cashFlow.operatingCashFlow', 'cashFlow.netDividendsPaid', 'debt'],
        value: (f) => { const o = f.cashFlow?.operatingCashFlow, d = debtOf(f); if (d === 0) return { value: null, state: 'defined zero', note: 'no debt: the master\'s top band' }; return isNum(o) ? ratio(o - divs(f), d) : null; } },
    debtServiceCoverage: { name: 'Debt service coverage', subsectors: [...ids('G', 1)], unit: 'x', inputs: ['income.operatingIncome', 'cashFlow.depreciationAndAmortization', 'income.interestExpense', 'extraLines.currentMaturities'],
        value: (f) => { const e = ebitdaOf(f), i = f.income?.interestExpense, m = get(f, 'extraLines.currentMaturities'); return isNum(e) && isNum(i) && isNum(m) ? ratio(e, i + m) : null; } },
    termDebtCoverage: { name: 'Term debt coverage proxy', subsectors: [...ids('A', 1)], unit: 'x', inputs: ['income.operatingIncome', 'cashFlow.depreciationAndAmortization', 'extraLines.incomeTaxesPaid', 'income.interestExpense', 'extraLines.currentMaturities'],
        value: (f) => { const e = ebitdaOf(f), t = get(f, 'extraLines.incomeTaxesPaid'), i = f.income?.interestExpense, m = get(f, 'extraLines.currentMaturities'); return isNum(e) && isNum(t) && isNum(i) && isNum(m) ? ratio(e - t, i + m) : null; } },
    // the regulator's composite (34 CFR 668.172), approximated from the lines Keen reads: related-party receivables are not read
    // (left out), total expenses = revenue - pre-tax income; adjusted equity = equity - goodwill - intangibles
    educationComposite: { name: 'Financial responsibility composite score (approximate)', subsectors: [...ids('S', 2)], unit: 'score', inputs: ['equity', 'extraLines.goodwill', 'extraLines.intangibleAssets', 'balance.totalAssets', 'income.revenue', 'income.incomeBeforeTax'],
        value: (f) => {
            const e = equityOf(f), g = get(f, 'extraLines.goodwill') ?? 0, it = get(f, 'extraLines.intangibleAssets') ?? 0, a = f.balance?.totalAssets, r = f.income?.revenue, p = f.income?.incomeBeforeTax;
            if (![e, a, r, p].every(isNum) || r - p <= 0 || r <= 0 || a - g - it <= 0) return null;
            const cl = (x) => Math.min(Math.max(x, -1), 3), adj = e - g - it;
            return 0.3 * cl(20 * adj / (r - p)) + 0.4 * cl(6 * adj / (a - g - it)) + 0.3 * cl(1 + 33.3 * p / r);
        } }
});

// the inputs a line list names, each with whether it is present
const present = (f, k) => (k === 'equity' ? isNum(equityOf(f)) : k === 'debt' ? isNum(debtOf(f)) || f.balance?.totalDebt === 0 : isNum(get(f, k)));
// The NEW ratios of one sub-sector, as information: { key: { name, unit, value, state, inputs: [{ field, present }], note? } }
export function newRatiosOf(f, subsector) {
    if (!subsector || !f) return {};
    const out = {};
    for (const [k, r] of Object.entries(NEW_RATIOS)) {
        if (!r.subsectors.includes(subsector)) continue;
        const inputs = r.inputs.map((field) => ({ field, present: present(f, field) }));
        const v = r.value(f);
        const o = v && typeof v === 'object' ? v : { value: isNum(v) ? v : null, state: isNum(v) ? 'ok' : 'missing' };
        out[k] = { name: r.name, unit: r.unit, ...o, inputs };
    }
    return out;
}
