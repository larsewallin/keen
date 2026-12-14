// Independent recompute of the 16 scored ratios, the information rows (the CCC and receivable days since revisions 20
// and 18; asset turnover, inventory turnover and net debt / EBITDA since revision 21) and Scale from the canonical statements, for the
// data-verification harness. Deliberately NOT the engine: written from the published definitions (the About
// page, src/content/about.js, and CLAUDE.md) without importing scoring-engine/, so a slip in either shows up
// as a difference. Values only: no bands, states or points.
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const z = (v) => (isNum(v) ? v : 0);
const q = (a, b) => (isNum(a) && isNum(b) && b !== 0 ? a / b : null);

export function independentRatios(st) {
    const b = st.balance || {}, i = st.income || {}, c = st.cashFlow || {};
    const equity = isNum(b.totalStockholdersEquity) ? b.totalStockholdersEquity : b.totalEquity;   // attributable to the parent
    const debt = isNum(b.totalDebt) ? b.totalDebt : (isNum(b.shortTermDebt) || isNum(b.longTermDebt) ? z(b.shortTermDebt) + z(b.longTermDebt) : null);
    const ebitda = isNum(i.operatingIncome) && isNum(c.depreciationAndAmortization) ? i.operatingIncome + c.depreciationAndAmortization : null;
    const cashSti = isNum(b.cashAndCashEquivalents) ? b.cashAndCashEquivalents + z(b.shortTermInvestments) : null;
    const fcf = isNum(c.operatingCashFlow) && isNum(c.capitalExpenditure) ? c.operatingCashFlow - Math.abs(c.capitalExpenditure) : null;
    const liabilities = isNum(b.totalLiabilities) ? b.totalLiabilities : (isNum(b.totalAssets) && isNum(equity) ? b.totalAssets - equity : null);
    const std = isNum(b.shortTermDebt) ? b.shortTermDebt : (isNum(b.totalDebt) && isNum(b.longTermDebt) ? Math.max(0, b.totalDebt - b.longTermDebt) : null);
    const ocf = c.operatingCashFlow;
    // 12-month liquidity coverage: (cash + STI + half of max(OCF, 0)) / (short-term debt + max(-OCF, 0) + |capex| +
    // half of |dividends|); revision 42 (CLAUDE.md): operating cash flow counts at half; revision 43: actual capex;
    // revision 117: dividends count at half
    let coverage = null;
    if (isNum(b.cashAndCashEquivalents) && isNum(ocf) && isNum(std) && isNum(c.capitalExpenditure)) {
        const sources = cashSti + 0.5 * Math.max(ocf, 0);
        // revision 43: actual capex
        const uses = std + Math.max(-ocf, 0) + Math.abs(c.capitalExpenditure) + 0.5 * Math.abs(z(c.netDividendsPaid));
        coverage = uses > 0 ? sources / uses : null;
    }
    const dso = q(b.netReceivables, i.revenue), dpo = q(b.accountPayables, i.costOfRevenue);
    // CLAUDE.md input states: no inventory (0, or no inventory line at all) -> DIO not applicable and CCC = DSO - DPO;
    // an inventory line stamped missing / exception stays missing
    const invStamp = String(st.sources?.fields?.['balance.inventory'] || '');
    const noInventory = (!isNum(b.inventory) || b.inventory === 0) && !/^(missing|exception)/.test(invStamp);
    const dio = noInventory && isNum(i.costOfRevenue) ? 0 : q(b.inventory, i.costOfRevenue);
    return {
        liquidityCoverage: coverage,
        operatingCFRatio: q(ocf, b.totalCurrentLiabilities),
        cashToAssets: b.totalAssets > 0 ? q(cashSti, b.totalAssets) : null,
        currentRatio: q(b.totalCurrentAssets, b.totalCurrentLiabilities),
        // About: (cash and short-term investments + receivables) / current liabilities, cash + STI as in cash/assets
        quickRatio: isNum(cashSti) && isNum(b.netReceivables) ? q(cashSti + b.netReceivables, b.totalCurrentLiabilities) : null,
        cashConversionCycle: dso !== null && dio !== null && dpo !== null ? 365 * (dso + dio - dpo) : null,
        debtToEBITDA: q(debt, ebitda),
        // About: with no interest expense and EBITDA at or below zero, the ratio is the EBITDA figure itself
        ebitdaToInterest: isNum(ebitda) && !(i.interestExpense > 0) && ebitda <= 0 ? ebitda : q(ebitda, i.interestExpense),
        fcfToDebt: q(fcf, debt),
        liabilitiesToAssets: b.totalAssets > 0 ? q(liabilities, b.totalAssets) : null,
        netDebtToEBITDA: isNum(debt) && isNum(cashSti) ? q(debt - cashSti, ebitda) : null,   // About: (total debt - cash and short-term investments) / EBITDA (owner, 2026-10-23)
        roe: q(i.netIncome, equity),
        operatingMargin: q(i.operatingIncome, i.revenue),
        receivableDays: isNum(b.netReceivables) && isNum(i.revenue) && i.revenue > 0 ? (b.netReceivables / i.revenue) * 365 : null,   // information, no points (revision 18)
        grossMargin: isNum(i.costOfRevenue) ? q(i.revenue - i.costOfRevenue, i.revenue) : null,
        netMargin: q(i.netIncome, i.revenue),
        roa: q(i.netIncome, b.totalAssets),
        assetTurnover: q(i.revenue, b.totalAssets),
        inventoryTurnover: q(i.costOfRevenue, b.inventory),
        retainedEarningsToAssets: q(b.retainedEarnings, b.totalAssets),
        workingCapitalToAssets: isNum(b.totalCurrentAssets) && isNum(b.totalCurrentLiabilities) ? q(b.totalCurrentAssets - b.totalCurrentLiabilities, b.totalAssets) : null,
        scale: isNum(i.revenue) ? i.revenue : null
    };
}

export const RATIO_KEYS = Object.keys(independentRatios({ balance: {}, income: {}, cashFlow: {} }));

// Compare with the engine's result (calculateFullScore): value by value, relative 1e-6. The engine reports a
// value only for some input states; a ratio it scores in a state without a value (defined zero, not
// applicable, missing) is compared only when both sides have a number.
export function compareRatios(independent, engine) {
    const out = [];
    for (const k of RATIO_KEYS) {
        const mine = independent[k];
        const row = engine?.scores?.[k] ?? engine?.information?.[k];   // information rows: the CCC, receivable days (revisions 20, 18), the turnovers and net debt / EBITDA (21)
        const theirs = k === 'scale' ? engine?.scale?.value : row?.value;
        const state = k === 'scale' ? (engine?.scale?.missing ? 'missing' : 'ok') : row?.state;
        const base = { check: 'ratio', field: k, independent: mine, engine: theirs, state };
        if (!isNum(mine) && !isNum(theirs)) { out.push({ ...base, status: 'n/a', detail: `no value on either side (engine state: ${state ?? 'none'})` }); continue; }
        if (!isNum(mine) || !isNum(theirs)) {
            // revision 25: at negative equity with a net loss or OCF <= 0, ROE scores 0 by rule, with no value
            const ruled = k === 'roe' && /^negative equity/.test(String(row?.note ?? ''));
            const explained = ruled || ['not applicable', 'defined zero', 'missing'].some((s) => String(state).startsWith(s));
            out.push({ ...base, status: explained ? 'n/a' : 'flagged', detail: `independent ${isNum(mine) ? mine.toPrecision(6) : 'none'} vs engine ${isNum(theirs) ? theirs.toPrecision(6) : 'none'} (engine state: ${state})` });
            continue;
        }
        const rel = Math.abs(mine - theirs) / Math.max(Math.abs(mine), Math.abs(theirs), 1e-12);
        out.push({ ...base, status: rel <= 1e-6 ? 'pass' : 'failed', rel, detail: `independent ${mine.toPrecision(6)} vs engine ${theirs.toPrecision(6)}${rel > 1e-6 ? ` (${(rel * 100).toFixed(2)}% apart)` : ''}` });
    }
    return out;
}
