// Revision 28 (2026-10-17, docs/data-quality-step0-2026-10.md): key lines read from the filing's printed statements by
// their role and label when File's tag rules leave them blank, with plausibility checks; no per-company records.
// Measured on the look-back before it was built (scripts/lookback/faceRoles.mjs wraps this module): coverage of current
// filers 80.1% -> 89.4% fully covered, guard passes in every sample (lowest point estimate -0.0005).
//
// Roles (each only when the canonical line is blank, or, for operating income, approximate):
//   cashFlow.depreciationAndAmortization  cash-flow operating section: depreciation / amortization / depletion lines,
//                                         distinct lines summed; never financing costs, debt discount, leases, contract
//                                         costs, stock pay, impairment, gains and losses
//   cashFlow.capitalExpenditure           cash-flow investing section: purchases of property, plant, equipment, capital
//                                         or fixed assets (a combined "capital and intangible assets" line counts)
//   balance.shortTermDebt                 current liabilities: borrowing lines (never operating leases)
//   balance.longTermDebt                  noncurrent liabilities: borrowing lines, only when every debt line is blank
//   balance.netReceivables                current assets: receivable lines (never tax, related party, prepaid); a balance
//                                         sheet that prints no receivable line at all reads 0 ("not on the printed
//                                         statement")
//   balance.retainedEarnings              equity: retained earnings / accumulated deficit, one line only
//   income.operatingIncome                income statement: operating income / loss, income from operations, one line only
//   income.interestExpense                income statement: interest expense (a net line is approximate)
//   income.costOfRevenue                  income statement: cost of revenue / sales / goods / services (the total line)
// The zeros for debt and capex ("none printed") were measured and failed the guard: never read (noneFor).
// Revision 30 (2026-10-18, docs/missed-debt-revision-30-2026-10.md): borrowings the tags miss. When the printed balance
// sheet's borrowing lines exceed the debt read (by more than 5% and $0.1M), in the current section or in total, the
// printed amounts are read (applyMissedBorrowings): related-party notes, lines of credit, convertible notes, overdrafts,
// notes payable under company or partial tags, and rows whose tag carries a wrong scale or concept (CRMD). Not borrowings:
// other liabilities, contract liabilities, royalty sales, deferred and accrued items, preferred stock
// (docs/leverage-by-size-step0-2026-10.md). Never over a reviewed exception.
// A statement the SEC rendering does not hold (missing or empty, TLRY FY2026's income statement) is not read: its lines
// stay as today's tag rules leave them. Rows printed per member under an axis are parts, never the line. Each read is
// checked against revenue and total assets, then against the identity checks: a read that makes a check fail that
// passed before is undone. Derived lines follow (free cash flow, total debt, gross profit).
import { identities } from './verify/checks.js';

export const DEFAULT_NONE = new Set(['balance.netReceivables']);

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const lab = (r) => String(r.label || '').trim();
const valued = (r) => isNum(r.value) && r.value !== 0 && !r.dimensional;
const idx = (rows, re) => rows.findIndex((r) => re.test(r.element));

// sections of the printed statements
// rows printed under an axis row (one per member: KRUS's food, labor and other costs) are parts, not the line: left out
function consolidated(rows) {
    let inAxis = false;
    return rows.filter((r) => { if (/Axis$/.test(r.element)) { inAxis = true; return false; } if (inAxis && r.value === null) return false; if (/^(Total|Net)/.test(r.element) || /^total/i.test(lab(r))) inAxis = false; return !inAxis; });
}
function sections(face) {
    const cash = consolidated(face?.rows?.cash || []), bal = consolidated(face?.rows?.balance || []), inc = consolidated(face?.rows?.income || []);
    const opEnd = idx(cash, /^NetCashProvidedByUsedInOperatingActivities/);
    const invEnd = idx(cash, /^NetCashProvidedByUsedInInvestingActivities/);
    const ca = idx(bal, /^AssetsCurrent$/), assets = idx(bal, /^Assets$/), cl = idx(bal, /^LiabilitiesCurrent$/);
    const liab = idx(bal, /^Liabilities$/);
    const eqStart = liab >= 0 ? liab + 1 : (cl >= 0 ? cl + 1 : -1);
    return {
        operating: opEnd >= 0 ? cash.slice(0, opEnd) : [],
        investing: opEnd >= 0 && invEnd > opEnd ? cash.slice(opEnd + 1, invEnd) : [],
        currentAssets: ca >= 0 ? bal.slice(0, ca) : [],
        currentLiabilities: cl >= 0 && assets >= 0 && cl > assets ? bal.slice(assets + 1, cl) : [],
        noncurrentLiabilities: cl >= 0 ? bal.slice(cl + 1, liab >= 0 ? liab : bal.length) : [],
        equity: eqStart >= 0 ? bal.slice(eqStart) : [],
        income: inc,
        // revision 46: no current-liabilities subtotal; the liabilities between total assets and total liabilities
        unclassifiedLiabilities: cl < 0 && assets >= 0 && liab > assets ? bal.slice(assets + 1, liab) : [],
        hasCash: opEnd >= 0, hasInvesting: invEnd >= 0, hasCurrentLiabilities: cl >= 0 && assets >= 0 && cl > assets, hasCurrentAssets: ca >= 0, completeBalance: ca >= 0 && assets >= 0 && cl >= 0
    };
}
// distinct labels, summed (a repeated label is another registrant's copy in a combined 10-K); totals and subtotals out
function distinct(rows) {
    const seen = new Set();
    return rows.filter((r) => { const k = lab(r).toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; });
}

// tags that name another concept, whatever the printed label says (an after-tax result labelled "income from operations",
// accumulated other comprehensive income labelled "accumulated deficit", a gain on extinguishment in an interest line,
// total costs and expenses labelled "cost of revenue")
// Revision 120 (owner, 2026-10-27; outside review round 2): IncomeLossFromContinuingOperations printed as "income (loss) from
// operations" ABOVE the pre-tax line and the income-tax line is operating income (Reynolds Consumer Products: "Income from
// operations" 492M, then interest and other items to pre-tax 393M; Planet 13: "Loss From Operations" -59.3M); an after-tax result
// with that label sits below them and stays rejected
export function operatingAboveTax(path, r, sx) {
    if (path !== 'income.operatingIncome' || r.element !== 'IncomeLossFromContinuingOperations') return false;
    const rows = (sx?.income || []).filter((x) => !x.dimensional);
    const at = rows.indexOf(r);
    const pre = rows.findIndex((x) => /IncomeLossFromContinuingOperationsBeforeIncomeTaxes/.test(x.element) || /before (provision for )?income tax/i.test(x.label || ''));
    const tax = rows.findIndex((x) => /^IncomeTaxExpenseBenefit$/.test(x.element));
    return at >= 0 && pre > at && (tax < 0 || tax > at);
}
export const WRONG_TAG = {
    'income.operatingIncome': /^(IncomeLossFromContinuingOperations(?!BeforeInterestExpense)|ProfitLoss|NetIncomeLoss|IncomeLossFromContinuingOperationsBeforeIncomeTaxes)/,
    'income.interestExpense': /Gain|Loss(?!Interest)|^NonoperatingIncomeExpense$|^OtherNonoperating/,
    'balance.retainedEarnings': /ComprehensiveIncome|Treasury|PaidInCapital/,
    'cashFlow.depreciationAndAmortization': /DeferredLeasingFees|Financing|Debt|Discount|Premium|LeaseRightOfUse|DeferredSalesCommissions|AcquisitionCosts/,
    'income.costOfRevenue': /^(OperatingCostsAndExpenses|CostsAndExpenses|OperatingExpenses|BenefitsLossesAndExpenses)$/,
    'balance.shortTermDebt': /OperatingLease|Interest|Derivative|Warrant/,
    'balance.longTermDebt': /OperatingLease|Interest|Derivative|Warrant/
};
export const ROLES = {
    da: { label: /deprec|amortiz|depletion/i,
        not: /financing|debt|discount|premium|issuance|loan (cost|fee|origination)|origination|bond|note|right[- ]of[- ]use|operating lease|lease (asset|liabilit|incentive)|leased merchandise|contract (cost|acquisition)|costs? (to obtain|capitalized to obtain)|commission|deferred (revenue|charge|compensation|financing|sales)|stock|share|warrant|accretion of (asset retirement|debt|convertible)|gain|loss|impairment|write|held-to-maturity|securities|investment|insurance|prepaid|capitalized interest|film|content|program|unfavorable|favorable/i },
    capex: { label: /(purchase|acquisition|addition|investment|expenditure|payment|spending|cash paid)s?\b.*\b(property|plant|equipment|capital (and intangible )?assets?|fixed assets?|pp&e|premises|buildings|land|furniture|leasehold|machinery|vehicles|computer)|capital (expenditure|spending|additions|investment)s?/i,
        not: /proceeds|sale of|sales of|disposal|sold|business|businesses|acquired|securities|investments? in (affiliate|joint|subsidiar|unconsolidated|equity)|accrued|incurred|not yet paid|unpaid|non-?cash|funded by|in accounts payable|included in|obligations|deposit|right[- ]of[- ]use|rental equipment|leased to|equipment (held )?(for|on) (lease|rent)/i,
        // intangibles alone are not capex; a combined line ("capital and intangible assets", TLRY) is
        intangibleOnly: /intangible/i, physical: /property|plant|equipment|capital|fixed asset|pp&e|premises|building|furniture|leasehold|machinery|vehicle|computer|construction|land/i },
    debtCurrent: { label: /borrowing|debt|senior (secured )?notes|term loan|notes,? net|\bbonds?\b|notes? payable|loans? payable|loan|line of credit|credit (facility|line)|revolv|current (portion|maturit)|finance lease|capital lease|convertible|debenture|bank indebtedness|overdraft|commercial paper|mortgage/i,
        not: /operating lease|receivable|interest payable|accrued interest|deferred|derivative|warrant|tax|related to debt issuance|lease liabilit(y|ies)$|^lease liabilit|right[- ]of[- ]use|customer|contingent consideration/i },
    receivables: { label: /receivable/i, not: /prepaid|deposit|tax|income tax|related part|from (officer|employee|shareholder|director)|subscription|notes? receivable.*non|long[- ]term|non-?current|lease receivable|stock/i },
    retained: { label: /retained earnings|accumulated deficit|accumulated (earnings|losses)|^deficit$|reinvested earnings|earnings reinvested|accumulated (income|loss)$/i, not: /comprehensive|other compr|translation|appropriated|treasury/i },
    operatingIncome: { label: /^(total )?(operating (income|loss|profit|earnings)|income \(loss\) from operations|\(loss\) income from operations|(income|loss|earnings|profit) from operations|operating (income|loss) \((loss|income)\)|(loss|income) from operations|operating (\(loss\)|income) income|income \(loss\) from operations|operating profit \(loss\))/i,
        not: /before|non-?operating|other operating|discontinued|equity method|per share|attributable|segment|after tax|net of tax/i },
    interest: { label: /^interest expense|^interest and debt expense|^interest and financing (costs|expense)|^interest charges|^interest on (debt|borrowings|notes)|^interest expense,? net|^interest \(expense\)|^interest expense \(income\)|^interest \(income\) expense|^financing costs?|^interest$/i,
        not: /income,? net of|related part|capitalized|accrued/i, net: /net|\(income\)|income/i },
    cost: { label: /^(total )?cost of (revenues?|sales|goods|products?|services?|merchandise|operations)|^costs? of (revenues?|sales|goods|products?|services)|^cost of goods sold|^cost of sales/i,
        not: /depreciation and amortization$|exclusive of|excluding|^total costs and expenses|and expenses|operating expenses/i }
};

const fillers = (sx, st) => ({
    'cashFlow.depreciationAndAmortization': () => {
        if (!sx.hasCash) return null;
        const hits = distinct(sx.operating.filter((r) => valued(r) && ROLES.da.label.test(lab(r)) && !ROLES.da.not.test(lab(r)) && r.value > 0));
        if (!hits.length) return null;
        return { value: hits.reduce((a, r) => a + r.value, 0), rows: hits };
    },
    'cashFlow.capitalExpenditure': () => {
        if (!sx.hasInvesting && !sx.hasCash) return null;
        const isCapex = (r) => ROLES.capex.label.test(lab(r)) && !ROLES.capex.not.test(lab(r)) && !(ROLES.capex.intangibleOnly.test(lab(r)) && !ROLES.capex.physical.test(lab(r).replace(/intangible/ig, '')));
        const hits = distinct(sx.investing.filter((r) => valued(r) && isCapex(r) && r.value < 0 && !/^total/i.test(lab(r))));
        if (hits.length) return { value: hits.reduce((a, r) => a + r.value, 0), rows: hits };
        // none printed: a cash-flow statement whose investing section prints no line about physical assets at all reads 0
        // (any line naming property, equipment, capital ... blocks it, whatever its label says otherwise)
        const any = sx.investing.some((r) => ROLES.capex.physical.test(lab(r)) && !/proceeds|sale of|disposal/i.test(lab(r)));
        return any ? null : { value: 0, rows: [], none: true };
    },
    'balance.shortTermDebt': () => {
        if (!sx.hasCurrentLiabilities) return null;
        const hits = distinct(sx.currentLiabilities.filter((r) => valued(r) && ROLES.debtCurrent.label.test(lab(r)) && !ROLES.debtCurrent.not.test(lab(r)) && r.value > 0 && !/^total/i.test(lab(r))));
        if (hits.length) return { value: hits.reduce((a, r) => a + r.value, 0), rows: hits };
        const any = sx.currentLiabilities.some((r) => ROLES.debtCurrent.label.test(lab(r)) && !ROLES.debtCurrent.not.test(lab(r)) && isNum(r.value) && r.value !== 0);
        return any ? null : { value: 0, rows: [], none: true };
    },
    'balance.longTermDebt': () => {
        if (!sx.hasCurrentLiabilities) return null;
        const hits = distinct(sx.noncurrentLiabilities.filter((r) => valued(r) && ROLES.debtCurrent.label.test(lab(r)) && !ROLES.debtCurrent.not.test(lab(r)) && r.value > 0 && !/^total|current/i.test(lab(r))));
        if (hits.length) return { value: hits.reduce((a, r) => a + r.value, 0), rows: hits };
        const any = sx.noncurrentLiabilities.some((r) => ROLES.debtCurrent.label.test(lab(r)) && !ROLES.debtCurrent.not.test(lab(r)) && isNum(r.value) && r.value !== 0);
        return any ? null : { value: 0, rows: [], none: true };
    },
    'balance.netReceivables': () => {
        if (!sx.hasCurrentAssets) return null;
        const hits = distinct(sx.currentAssets.filter((r) => valued(r) && ROLES.receivables.label.test(lab(r)) && !ROLES.receivables.not.test(lab(r)) && r.value > 0 && !/^total/i.test(lab(r))));
        if (hits.length) return { value: hits.reduce((a, r) => a + r.value, 0), rows: hits };
        // not printed: only on a balance sheet that holds current assets, total assets and current liabilities (a
        // rendering cut short never reads as "no receivables")
        const any = sx.currentAssets.some((r) => /receivable/i.test(lab(r)) && isNum(r.value) && r.value !== 0);
        return any || !sx.completeBalance ? null : { value: 0, rows: [], none: true };
    },
    'balance.retainedEarnings': () => {
        const hits = distinct(sx.equity.filter((r) => isNum(r.value) && !r.dimensional && ROLES.retained.label.test(lab(r)) && !ROLES.retained.not.test(lab(r))));
        if (hits.length !== 1) return null;   // one line, never a sum
        const r = hits[0];
        const v = /deficit|losses|loss$/i.test(lab(r)) && r.value > 0 ? -r.value : r.value;   // a deficit printed positive
        return { value: v, rows: hits };
    },
    'income.operatingIncome': () => {
        const hits = distinct(sx.income.filter((r) => isNum(r.value) && !r.dimensional && ROLES.operatingIncome.label.test(lab(r)) && !ROLES.operatingIncome.not.test(lab(r))));
        if (hits.length !== 1) return null;
        const r = hits[0];
        const v = /^(loss|operating loss)/i.test(lab(r)) && r.value > 0 ? -r.value : r.value;
        return { value: v, rows: hits };
    },
    'income.interestExpense': () => {
        const hits = distinct(sx.income.filter((r) => valued(r) && ROLES.interest.label.test(lab(r)) && !ROLES.interest.not.test(lab(r))));
        if (!hits.length) return null;
        const gross = hits.filter((r) => !ROLES.interest.net.test(lab(r).replace(/^interest expense\b/i, '')));
        if (gross.length) return { value: gross.reduce((a, r) => a + Math.abs(r.value), 0), rows: gross };
        // a net line: an expense only when the net figure is an expense (printed negative under "(expense)" or positive under "expense, net")
        const r = hits[0];
        const v = /^interest expense/i.test(lab(r)) ? Math.abs(r.value) : r.value < 0 ? -r.value : null;
        return isNum(v) && v > 0 ? { value: v, rows: [r], approximate: true } : null;
    },
    'income.costOfRevenue': () => {
        const hits = distinct(sx.income.filter((r) => valued(r) && ROLES.cost.label.test(lab(r)) && !ROLES.cost.not.test(lab(r))));
        if (!hits.length) return null;
        const total = hits.find((r) => /^total/i.test(lab(r)));
        const use = total ? [total] : hits;
        return { value: use.reduce((a, r) => a + Math.abs(r.value), 0), rows: use };
    }
});

// plausibility against revenue and total assets (a fill that fails is not made)
function plausible(path, v, st) {
    const rev = Math.abs(st.income.revenue || 0), ta = Math.abs(st.balance.totalAssets || 0), scale = Math.max(rev, ta, 1);
    switch (path) {
        case 'cashFlow.depreciationAndAmortization': return v >= 0 && v <= 0.5 * scale;
        case 'cashFlow.capitalExpenditure': return v <= 0 && -v <= Math.max(ta, rev);
        case 'balance.shortTermDebt': return v >= 0 && (!isNum(st.balance.totalCurrentLiabilities) || v <= st.balance.totalCurrentLiabilities * 1.001);
        case 'balance.longTermDebt': return v >= 0 && v <= 2 * ta;
        case 'balance.netReceivables': return v >= 0 && (!isNum(st.balance.totalCurrentAssets) || v <= st.balance.totalCurrentAssets * 1.001);
        case 'balance.retainedEarnings': return Math.abs(v) <= 100 * scale;
        case 'income.operatingIncome': return Math.abs(v) <= 20 * scale;
        case 'income.interestExpense': return v > 0 && v <= 0.5 * scale;
        case 'income.costOfRevenue': return v > 0 && v <= 3 * Math.max(rev, 1);
        default: return true;
    }
}

// ---- Revision 30: borrowings the tags missed ----
// A label's "net of ..." / "less current ..." clause describes the carrying amount, not the concept ("Convertible senior
// notes, net of deferred financing costs" is a borrowing; "Other liabilities, net of current portion" is not).
// Revision 46: "including ..." too ("Accounts payable, including book overdrafts of $78,613", PHM, is not a borrowing).
const conceptOf = (label) => label.replace(/,?\s*\(?\b(net of|less|excluding|including)\b[^)]*\)?/ig, '').trim();
export const NOT_BORROWING = /other (long-term |noncurrent |non-current )?liabilit|contract liabilit|royalt|deferred|accrued|preferred stock|earn-?out|contingent consideration|operating (and finance )?lease/i;
const NOT_BORROWING_TAG = /OperatingLease|Interest|Derivative|Warrant|ContingentConsideration/;
// tags whose definition includes the current maturities (a noncurrent row under one of them is the total, not the
// noncurrent part: HE's "Long-term debt, net" under LongTermDebt)
const INCLUDES_CURRENT = /^(LongTermDebt|DebtInstrumentCarryingAmount|LongTermDebtAndCapitalLeaseObligationsIncludingCurrentMaturities|DebtLongtermAndShorttermCombinedAmount|DebtAndCapitalLeaseObligations)$/;
export const MISSED_DEBT_THRESHOLD = Object.freeze({ share: 0.05, amount: 1e5 });
// finance (capital) lease liabilities are debt in Keen's definition; operating leases never
// a borrowing noun is required: "current portion" alone is not one ("Severance payable, current portion", BGSF)
const BORROWING_LABEL = /borrowing|debt|senior (secured )?notes|term loan|notes,? net|\bbonds?\b|notes? payable|loans? payable|\bloans?\b|line of credit|credit (facility|line)|revolv|finance lease|capital lease|convertible|debenture|bank indebtedness|overdraft|commercial paper|mortgage|financing (facility|arrangement|agreement)/i;
// revision 46 (owner, 2026-10-22, #202 rule 1): a clearing house's members' margin and guaranty fund contributions are not
// borrowings ("Performance bonds and guaranty fund contributions", CME: the label's "bonds")
const BORROWING_NOT = /receivable|interest payable|accrued interest|deferred|derivative|warrant|tax|related to debt issuance|right[- ]of[- ]use|customer|contingent consideration|performance bond|guarant(y|ee) fund|margin deposit|clearing (member|margin)/i;
const isBorrowingRow = (r) => {
    const c = conceptOf(lab(r));
    if (!valued(r) || !(r.value > 0) || /^total/i.test(c) || NOT_BORROWING_TAG.test(r.element) || NOT_BORROWING.test(c)) return false;
    if (/lease/i.test(c)) return /financ|capital/i.test(c) && !/operating/i.test(c);
    return BORROWING_LABEL.test(c) && !BORROWING_NOT.test(c);
};
// revision 46 (owner, 2026-10-22, #202 rule 2): a line printed only as its related-party parts (APD: "Long-term debt" under
// the related-party axis, "Nonrelated Party" $16,770M and "Related Party" $178M, after the statement's own rows) is the
// sum of its parts; a line also printed without the axis is that line, and its related-party rows are parts of it
const PARTS_AXIS = /^RelatedPartyTransactionsByRelatedPartyAxis$/;
function relatedPartyParts(face) {
    const bal = face?.rows?.balance || [];
    const first = bal.findIndex((r) => PARTS_AXIS.test(r.element));
    if (first < 0) return [];
    const outside = new Set(consolidated(bal.slice(0, first)).map((r) => r.element));
    const sums = new Map();
    let inParts = false;
    for (const r of bal.slice(first)) {
        if (/Axis$/.test(r.element)) { inParts = PARTS_AXIS.test(r.element); continue; }
        if (!inParts || r.dimensional || typeof r.value !== 'number' || outside.has(r.element)) continue;
        const x = sums.get(r.element) || { ...r, value: 0, label: `${lab(r)} (related-party parts, summed)`, parts: 0 };
        x.value += r.value; x.parts++; sums.set(r.element, x);
    }
    return [...sums.values()];
}
// revision 46 (owner, 2026-10-22, the reading errors of #200): an unclassified balance sheet (no current-liabilities
// subtotal: homebuilders, Deere, CNH) prints its borrowings between total assets and total liabilities; a row labelled
// short-term or current is current, every other one noncurrent (the current maturities as the tags read them)
const BORROWING_TAG = /Debt(?!Securities)|Borrowing|NotesPayable|LoansPayable|SeniorNotes|LineOfCredit|CommercialPaper|Debenture/;
const UNCLASSIFIED_CURRENT = /short[- ]term|\bcurrent\b/i;
export function printedBorrowings(face) {
    if (!face?.rows) return null;
    const sx = sections(face);
    if (!sx.hasCurrentLiabilities) {
        if (!sx.unclassifiedLiabilities.length) return null;
        // incomplete: a row under a borrowing tag whose label is not a borrowing's (TRN: "Partially-owned subsidiaries"
        // under OtherBorrowings, a part of its debt printed under a heading): the printed rows are not read (missing stays)
        if (sx.unclassifiedLiabilities.some((r) => valued(r) && r.value > 0 && BORROWING_TAG.test(r.element) && !NOT_BORROWING_TAG.test(r.element) && !isBorrowingRow(r))) return null;
        // incomplete: a borrowing printed elsewhere on the balance sheet (after the statement, under an axis) under a tag the
        // liabilities do not print (AMP: "Long-term debt" only under its members; the statement prints short-term
        // borrowings alone): not read (missing stays)
        const mainEls = new Set(sx.unclassifiedLiabilities.map((r) => r.element));
        const bal = face.rows.balance || [], assetsAt = bal.findIndex((r) => /^Assets$/.test(r.element));
        if (bal.slice(assetsAt + 1).some((r) => !sx.unclassifiedLiabilities.includes(r) && !/Axis$/.test(r.element) && BORROWING_TAG.test(r.element) && !mainEls.has(r.element) && isBorrowingRow(r))) return null;
        const rows = distinct(sx.unclassifiedLiabilities.filter(isBorrowingRow));
        const cur = rows.filter((r) => UNCLASSIFIED_CURRENT.test(lab(r)) && !/non-?current|net of current|less current|excluding current/i.test(lab(r)));
        const non = rows.filter((r) => !cur.includes(r));
        const sum = (xs) => xs.reduce((a, r) => a + r.value, 0);
        const total = non.some((r) => INCLUDES_CURRENT.test(r.element)) ? Math.max(sum(cur), sum(non)) : sum(cur) + sum(non);
        return { cur, non, current: sum(cur), noncurrent: sum(non), total, rows: [...cur, ...non], unclassified: true };
    }
    // a row within 2% of the borrowing rows printed just above it is their subtotal ("Notes payable 136,955" then
    // "Long-term debt, net 136,673" after the issuance costs, RGCO): left out
    const noSubtotals = (rows) => { const kept = []; let run = 0; for (const r of rows) { if (kept.length && /\bnet\b|long-term debt|total/i.test(lab(r)) && Math.abs(r.value - run) <= 0.02 * run) { run = 0; continue; } kept.push(r); run += r.value; } return kept; };
    const parts = relatedPartyParts(face).filter(isBorrowingRow);
    const cur = noSubtotals(distinct([...sx.currentLiabilities.filter(isBorrowingRow), ...parts.filter((r) => /Current$/.test(r.element))]));
    const non = noSubtotals(distinct([...sx.noncurrentLiabilities.filter(isBorrowingRow), ...parts.filter((r) => !/Current$/.test(r.element))]));
    const sum = (rows) => rows.reduce((a, r) => a + r.value, 0);
    // a noncurrent row under a tag that includes the current maturities already holds the current rows
    const total = non.some((r) => INCLUDES_CURRENT.test(r.element)) ? Math.max(sum(cur), sum(non)) : sum(cur) + sum(non);
    return { cur, non, current: sum(cur), noncurrent: sum(non), total, rows: [...cur, ...non] };
}
const DEBT_PATHS = ['balance.shortTermDebt', 'balance.longTermDebt', 'balance.totalDebt'];
// the tags a line was read from, as its source origin names them ("sum of LongTermDebtCurrent + CommercialPaper")
const tagsIn = (text) => new Set(String(text).match(/\b[A-Z][a-z]+(?:[A-Z][a-z0-9]*)+\b/g) || []);
// read from named tags (not the maturity table, a derivation, a filed zero or nothing)
const tagRead = (text) => /(^|, )(sum of|tag) /.test(String(text)) && !/MaturitiesRepayments|defined zero|no borrowings/.test(String(text));
export function applyMissedBorrowings(st, face, { stampStyle = 'production' } = {}) {
    const p = printedBorrowings(face);
    if (!p || !(p.total > 0)) return null;
    // a reviewed exception or guard on any debt line decides it
    if (DEBT_PATHS.some((path) => /^(exception|missing):/.test(String(st.sources?.fields?.[path] ?? '')) || /exception:/.test(String(st.sources?.origin?.[path] ?? '')))) return null;
    // revision 46: the unclassified-sheet reading never reads over a reviewed captive-finance read (revision 45's rows stay
    // as they are until the Industrials sector set decides the treatment; owner, 2026-10-22). The classified-sheet rule
    // is unchanged (it still reads over one, Ford FY2014, as in revision 45)
    if (p.unclassified && DEBT_PATHS.some((path) => /^derived: industrial debt only/.test(String(st.sources?.fields?.[path] ?? '')))) return null;
    const b = st.balance, o = st.sources?.origin || {};
    const readShort = isNum(b.shortTermDebt) ? b.shortTermDebt : 0, readLong = isNum(b.longTermDebt) ? b.longTermDebt : 0;
    const readTotal = isNum(b.totalDebt) && b.totalDebt ? b.totalDebt : readShort + readLong;
    // tags named by a read line only (a filed zero's origin names the tags it looked for and found none)
    const known = new Set(DEBT_PATHS.flatMap((path) => (/defined zero|no borrowings|debt missing|^missing/.test(String(o[path] ?? '')) ? [] : [...tagsIn(o[path])])));
    // reconcile by amount: printed rows whose tag was read are matched; what was read but is not on the face (a note's
    // finance leases, or the same borrowing under another tag) is set against the printed rows that were not read, and
    // the larger of the two counts, never both (FLYE's loans tagged differently on the face add nothing)
    const sum = (rows) => rows.reduce((a, r) => a + r.value, 0);
    const nonOf = (r) => (INCLUDES_CURRENT.test(r.element) ? Math.max(0, r.value - p.current) : r.value);
    const curKnown = p.cur.filter((r) => known.has(r.element)), curNew = p.cur.filter((r) => !known.has(r.element));
    const nonKnown = p.non.filter((r) => known.has(r.element)), nonNew = p.non.filter((r) => !known.has(r.element));
    const matchedCur = sum(curKnown), matchedNon = nonKnown.reduce((a, r) => a + nonOf(r), 0);
    const unreadCur = sum(curNew), unreadNon = nonNew.reduce((a, r) => a + nonOf(r), 0);
    const offCur = Math.max(0, readShort - matchedCur), offTotal = Math.max(0, readTotal - matchedCur - matchedNon);
    // finance leases the tags read from a note (the face prints no finance-lease row) are part of what was read but not
    // printed: kept on top of the unread printed rows (TLRY), not set against them
    const noteLeases = DEBT_PATHS.some((path) => /FinanceLease/.test(String(o[path] ?? ''))) && !p.rows.some((r) => /FinanceLease|lease/i.test(`${r.element} ${lab(r)}`));
    const join = (unread, off) => (noteLeases ? unread + off : Math.max(unread, off));
    const newTotal = matchedCur + matchedNon + join(unreadCur + unreadNon, offTotal);
    const newShort = Math.min(newTotal, matchedCur + join(unreadCur, offCur));
    const newLong = newTotal - newShort;
    // read only when the printed borrowings exceed what was read, in total or in the current section (SNYRQ's current notes)
    const above = (next, read) => next > read * (1 + MISSED_DEBT_THRESHOLD.share) + MISSED_DEBT_THRESHOLD.amount;
    if (!above(newTotal, readTotal) && !above(newShort, readShort)) return null;
    // borrowings never exceed the liabilities they are part of
    if (isNum(b.totalCurrentLiabilities) && newShort > b.totalCurrentLiabilities * 1.001) return null;
    const tl = isNum(b.totalLiabilities) ? b.totalLiabilities : isNum(b.totalAssets) && isNum(b.totalStockholdersEquity) ? b.totalAssets - b.totalStockholdersEquity : null;
    if (isNum(tl) ? newTotal > tl * 1.001 : newTotal > 2 * Math.abs(b.totalAssets || 0)) return null;
    const prev = Object.fromEntries(DEBT_PATHS.map((path) => [path, { v: b[path.split('.')[1]], f: st.sources?.fields?.[path], o: st.sources?.origin?.[path] }]));
    const failedBefore = new Set(identities(st).filter((r) => r.status === 'failed').map((r) => r.name));
    const used = [...curNew, ...nonNew];
    const rowsText = used.map((r) => `"${lab(r)}" (${r.prefix}:${r.element})`).join(' + ');
    const stamp = stampStyle === 'lookback' ? `face role (missed borrowings): ${rowsText}` : `from the printed statement (borrowings the tags missed): ${rowsText}`;
    st.sources = st.sources || {}; st.sources.fields = st.sources.fields || {}; st.sources.origin = st.sources.origin || {};
    const set = (path, v) => { b[path.split('.')[1]] = v; st.sources.fields[path] = stamp; st.sources.origin[path] = stamp; };
    if (newShort !== readShort) set('balance.shortTermDebt', newShort);
    if (newLong !== readLong) set('balance.longTermDebt', newLong);
    set('balance.totalDebt', newTotal);
    if (identities(st).some((r) => r.status === 'failed' && !failedBefore.has(r.name))) {
        for (const [path, x] of Object.entries(prev)) { b[path.split('.')[1]] = x.v; if (x.f === undefined) delete st.sources.fields[path]; else st.sources.fields[path] = x.f; if (x.o === undefined) delete st.sources.origin[path]; else st.sources.origin[path] = x.o; }
        return null;
    }
    return { before: { short: readShort, long: readLong, total: readTotal }, after: { short: newShort, long: newLong, total: newTotal }, rows: used.map((r) => [lab(r).slice(0, 80), `${r.prefix}:${r.element}`]) };
}

const ORDER = ['income.costOfRevenue', 'income.operatingIncome', 'income.interestExpense', 'balance.netReceivables', 'balance.shortTermDebt', 'balance.longTermDebt',
    'balance.retainedEarnings', 'cashFlow.capitalExpenditure', 'cashFlow.depreciationAndAmortization'];

// The printed sum of one role's lines on the face, as the role reads it (the gold completeness check,
// statements/verify/completeness.js): null when the statement is not in the rendering.
export function printedRoleSum(face, path) {
    if (!face?.rows) return null;
    const got = fillers(sections(face), {})[path]?.();
    return got && !got.none ? { value: got.value, rows: got.rows } : null;
}

// st: canonical statements (changed in place and returned). face: the filing's printed statements as the SEC client
// reads them ({ rows: { balance, income, cash } }). paths: the roles applied (default all); noneFor: the roles that may
// read "not on the printed statement" as 0 (default receivables only: the debt and capex zeros failed the look-back guard).
// stampStyle: 'production' (the default) or 'lookback' (the measurement's stamps, for the step 0 runs).
export function applyFaceRoles(st, face, { paths = null, noneFor = DEFAULT_NONE, stampStyle = 'production', missedBorrowings = true } = {}) {
    const filled = [];
    if (!face?.rows) return { st, filled };
    const sx = sections(face);
    const F = fillers(sx, st);
    const failedNames = (x) => identities(x).filter((r) => r.status === 'failed').map((r) => r.name);
    const failedBefore = new Set(failedNames(st));
    const allDebtBlank = !isNum(st.balance.totalDebt) && !isNum(st.balance.shortTermDebt) && !isNum(st.balance.longTermDebt);
    for (const path of ORDER) {
        const [s, k] = path.split('.');
        const cur = st[s][k];
        const stamp0 = String(st.sources?.fields?.[path] ?? '');
        // a reviewed data exception or the inventory guard decided this line: the rule never reads over it (UNH's partial
        // cost line is read as absent on purpose)
        const origin0 = String(st.sources?.origin?.[path] ?? '');
        if (/^(exception|missing):/.test(stamp0) || /^(exception|missing):|exception:/.test(origin0)) continue;
        const replaceApprox = path === 'income.operatingIncome' && /^approximate:/.test(stamp0);
        if (isNum(cur) && !replaceApprox) continue;
        if (path === 'balance.longTermDebt' && !allDebtBlank) continue;   // long-term debt only when every debt line is blank
        if (paths && !paths.has(path)) continue;
        const got = F[path]();
        if (!got || !plausible(path, got.value, st)) continue;
        if (WRONG_TAG[path] && got.rows.some((r) => WRONG_TAG[path].test(r.element) && !operatingAboveTax(path, r, sx))) continue;
        if (got.none && noneFor && !noneFor.has(path)) continue;
        const prev = { v: cur, f: st.sources?.fields?.[path], o: st.sources?.origin?.[path] };
        const rowsText = got.rows.map((r) => `"${lab(r)}" (${r.prefix}:${r.element})`).join(' + ');
        const stamp = stampStyle === 'lookback'
            ? (got.none ? 'face role: none printed (read as 0)' : `${got.approximate ? 'approximate: ' : ''}face role: ${rowsText}`)
            : (got.none ? 'not on the printed statement (read as 0)' : `${got.approximate ? 'approximate: ' : ''}from the printed statement (by label): ${rowsText}`);
        st[s][k] = got.value;
        st.sources = st.sources || {}; st.sources.fields = st.sources.fields || {}; st.sources.origin = st.sources.origin || {};
        st.sources.fields[path] = stamp; st.sources.origin[path] = stamp;
        // a fill that makes an identity check fail that passed before is reverted
        const failedNow = failedNames(st).filter((n) => !failedBefore.has(n));
        if (failedNow.length) { st[s][k] = prev.v; st.sources.fields[path] = prev.f; st.sources.origin[path] = prev.o; if (prev.f === undefined) delete st.sources.fields[path]; if (prev.o === undefined) delete st.sources.origin[path]; continue; }
        filled.push({ path, value: got.value, none: !!got.none, approximate: !!got.approximate, rows: got.rows.map((r) => [lab(r).slice(0, 80), `${r.prefix}:${r.element}`]) });
    }
    // derived lines follow the filled ones
    const b = st.balance, i = st.income, c = st.cashFlow;
    if (filled.some((f) => f.path.startsWith('balance.') && /Debt$/.test(f.path)) && !isNum(b.totalDebt) && (isNum(b.shortTermDebt) || isNum(b.longTermDebt))) {
        b.totalDebt = (b.shortTermDebt || 0) + (b.longTermDebt || 0);
    }
    if (filled.some((f) => f.path === 'cashFlow.capitalExpenditure') && isNum(c.operatingCashFlow)) c.freeCashFlow = c.operatingCashFlow + c.capitalExpenditure;
    if (filled.some((f) => f.path === 'income.costOfRevenue') && !isNum(i.grossProfit) && isNum(i.revenue)) i.grossProfit = i.revenue - i.costOfRevenue;
    // revision 30: borrowings the tags missed (after the blank-line roles, so a filled line counts as read)
    const missed = missedBorrowings && (!paths || paths.has('balance.missedBorrowings')) ? applyMissedBorrowings(st, face, { stampStyle }) : null;
    if (missed) filled.push({ path: 'balance.missedBorrowings', value: missed.after.total, before: missed.before, after: missed.after, rows: missed.rows });
    return { st, filled };
}
