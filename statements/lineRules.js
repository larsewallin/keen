// Computed lines (Workstream 3 release 1, docs/ws3-upload-step0-2026-10.md section 4.1): the lines Keen computes from other
// statement lines, one rule each, shared by the SEC adapter (statements/sec-adapter.js) and the upload adapter
// (statements/upload-adapter.js), so an upload and an SEC read of the same lines compute them the same way, with the same
// stamps. `compute` is the arithmetic; `of(st)` applies it only where the line is blank (a printed or tagged line always
// wins) and its inputs are known. Pure; no tags, no network. A change here is a source-layer rule change (CLAUDE.md: it
// bumps SCORING_REVISION).
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const blank = (st, path) => { const [s, k] = path.split('.'); return !isNum(st?.[s]?.[k]); };

export const LINE_RULES = Object.freeze({
    // operating income not printed (sec-adapter.js, the approximate tier): pre-tax income + gross interest expense, approximate
    // (it includes non-operating items); the stamp puts its ratios in the approximate state
    operatingIncomeApprox: Object.freeze({
        path: 'income.operatingIncome',
        how: 'approximate: pre-tax income + interest expense (includes non-operating items)',
        stamp: 'approximate: pre-tax income + interest expense (includes non-operating items)',
        compute: (incomeBeforeTax, interestExpense) => incomeBeforeTax + interestExpense,
        of(st) { const i = st.income || {}; return blank(st, this.path) && isNum(i.incomeBeforeTax) && isNum(i.interestExpense) ? this.compute(i.incomeBeforeTax, i.interestExpense) : null; }
    }),
    // gross profit = revenue - cost of revenue
    grossProfit: Object.freeze({
        path: 'income.grossProfit', how: 'revenue - cost of revenue',
        compute: (revenue, costOfRevenue) => revenue - costOfRevenue,
        of(st) { const i = st.income || {}; return blank(st, this.path) && isNum(i.revenue) && isNum(i.costOfRevenue) ? this.compute(i.revenue, i.costOfRevenue) : null; }
    }),
    // cash and short-term investments = cash + short-term investments (a blank short-term investments line counts as 0)
    cashAndShortTermInvestments: Object.freeze({
        path: 'balance.cashAndShortTermInvestments', how: 'cash + short-term investments',
        compute: (cash, shortTermInvestments) => cash + (shortTermInvestments || 0),
        of(st) { const b = st.balance || {}; return blank(st, this.path) && isNum(b.cashAndCashEquivalents) ? this.compute(b.cashAndCashEquivalents, b.shortTermInvestments) : null; }
    }),
    // total debt = short-term + long-term debt, when either is known (a blank one counts as 0)
    totalDebt: Object.freeze({
        path: 'balance.totalDebt', how: 'short-term + long-term debt',
        compute: (shortTermDebt, longTermDebt) => (shortTermDebt || 0) + (longTermDebt || 0),
        of(st) { const b = st.balance || {}; return blank(st, this.path) && (isNum(b.shortTermDebt) || isNum(b.longTermDebt)) ? this.compute(b.shortTermDebt, b.longTermDebt) : null; }
    }),
    // free cash flow = operating cash flow + capex (capex negative)
    freeCashFlow: Object.freeze({
        path: 'cashFlow.freeCashFlow', how: 'operating cash flow + capex',
        compute: (operatingCashFlow, capitalExpenditure) => operatingCashFlow + capitalExpenditure,
        of(st) { const c = st.cashFlow || {}; return blank(st, this.path) && isNum(c.operatingCashFlow) && isNum(c.capitalExpenditure) ? this.compute(c.operatingCashFlow, c.capitalExpenditure) : null; }
    }),
    // revision 34 (sec-tags.js FCF_FROM_DA): capex blank, D&A known: free cash flow = operating cash flow - D&A, approximate
    // (D&A as maintenance capex); the stamp puts its ratios in the approximate state
    freeCashFlowFromDA: Object.freeze({
        path: 'cashFlow.freeCashFlow',
        how: 'approximate: operating cash flow - D&A (capital expenditure not filed; D&A as maintenance capex)',
        stamp: 'approximate: operating cash flow - D&A (capital expenditure not filed; D&A as maintenance capex)',
        compute: (operatingCashFlow, depreciationAndAmortization) => operatingCashFlow - Math.abs(depreciationAndAmortization),
        of(st) {
            const c = st.cashFlow || {};
            return blank(st, this.path) && !isNum(c.capitalExpenditure) && isNum(c.depreciationAndAmortization) && isNum(c.operatingCashFlow)
                ? this.compute(c.operatingCashFlow, c.depreciationAndAmortization) : null;
        }
    })
});

// The rule that computed a line, from its origin text (the rule's `how` closing the origin), or null: a line that is
// printed or tagged, not computed
export function ruleOfOrigin(path, origin) {
    const o = String(origin ?? '');
    return Object.values(LINE_RULES).find((r) => r.path === path && (o === r.how || o.endsWith(`, ${r.how}`) || o.endsWith(`: ${r.how}`))) ?? null;
}

// Every rule applied in order where its line is blank: { path: how } of the lines computed. The value is written, the
// origin recorded as `${prefix}${how}`, and a rule's stamp (if any) written into sources.fields.
export function applyLineRules(st, { prefix = '' } = {}) {
    const done = {};
    for (const r of Object.values(LINE_RULES)) {
        const v = r.of(st);
        if (v == null) continue;
        const [s, k] = r.path.split('.');
        st[s][k] = v;
        st.sources ||= {};
        (st.sources.origin ||= {})[r.path] = `${prefix}${r.how}`;
        if (r.stamp) (st.sources.fields ||= {})[r.path] = r.stamp;
        done[r.path] = r.how;
    }
    return done;
}

// The bank refusal (revision 34, sec-tags.js BANK), shared by both paths: deposits at least 25% of total liabilities and
// loans at least 10% of total assets. { bank, depositsShare, loansShare } (shares null where a line is unknown)
export function bankTest({ deposits, loans, totalLiabilities, totalAssets }, shares) {
    const L = totalLiabilities, A = totalAssets;
    const bank = deposits > 0 && L > 0 && A > 0 && deposits >= shares.depositsShare * L && loans >= shares.loansShare * A;
    return { bank, depositsShare: isNum(deposits) && L > 0 ? deposits / L : null, loansShare: isNum(loans) && A > 0 ? loans / A : null };
}
