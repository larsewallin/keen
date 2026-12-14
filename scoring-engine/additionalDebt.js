// Additional debt and 12-month obligations (V1 build step 3, 2026-10-15; plan docs/additional-debt-plan-2026-10.md).
// User entries the statements do not contain, applied to the statements as figures, so they move the score only
// through the existing ratios (Debt / EBITDA, FCF / debt, liabilities / assets, the 12-month coverage), never as an
// overlay and never on the Filed score. Pure: no clock, no I/O.
//
// Entered debt is treated like filed debt (decided 2026-10-15): the part due within 12 months goes to short-term debt AND
// current liabilities (the current, quick and OCF ratios and the coverage all see it), the rest to long-term debt. Every
// entry keeps assets = liabilities + equity (the runtime data checks pass on every adjusted file):
//   Supplier finance       a move within liabilities: the line it sits in (accounts payable, or another liability line)
//                          minus the amount, debt plus the amount; totals unchanged. Refused above accounts payable.
//   Factoring with recourse, not on the balance sheet   the receivables sold come back: receivables (current assets,
//                          total assets) and debt (liabilities) both plus the amount.
//   Guarantee drawn or called   debt plus the amount, equity (and retained earnings) minus it: a loss.
//   Other off-balance-sheet debt   debt plus the amount, and the asset it funded (cash, receivables, inventory or a
//                          non-current asset) plus it; when no asset is named, equity minus it.
//   Guarantee, maximum exposure   a fact (information on the result, against cash and equity); never in the ratios.
//   12-month obligations   a use in the 12-month coverage (obligations.next12Months); operating-lease payments and
//                          purchase obligations for inventory or services are refused: they are already in operating
//                          cash flow, which the coverage uses.
import { debtOf, shortTermDebtOf, totalLiabilitiesOf } from './statementRatios.js';
import { detectUtilityType } from './industries.js';
import { leaseLineCounted } from './leases.js';

export const DEBT_FIELD = 'balance.additionalDebt';
export const OBLIGATION_FIELD = 'obligations.next12Months';
// version 2 (revision 44; owner, 2026-10-21): an entry made from the leases flag ("Add as additional debt", from: 'lease')
// is ignored where the lease line already counts as debt (scoring-engine/leases.js), so the lease is never counted twice
export const ADDITIONAL_DEBT_RULES = Object.freeze({ version: 2 });
export const LEASE_ENTRY_IGNORED = 'already counted as debt by the lease line';
// Where the entry came from: only the leases flag's prefill is recorded (the one source a rule reads)
export const DEBT_ENTRY_SOURCES = Object.freeze(['lease']);

export const DEBT_TYPES = Object.freeze({
    supplierFinance: { label: 'Supplier finance (moved from payables to debt)' },
    factoringRecourse: { label: 'Factoring with recourse, not on the balance sheet' },
    guaranteeDrawn: { label: 'Guarantee, drawn or called' },
    guaranteeExposure: { label: 'Guarantee, maximum exposure (a fact, not in the ratios)', flagOnly: true },
    other: { label: 'Other off-balance-sheet debt' }
});
// External review round 2: the line's place on the balance sheet decides what moves in current liabilities. 'other' (until
// revision 40 the only choice besides payables) stays for a line already split between current and non-current as filed,
// such as lease liabilities (the operating-lease prefill): current liabilities are then unchanged.
export const SUPPLIER_FINANCE_LINES = Object.freeze({ 'balance.accountPayables': 'Accounts payable', otherCurrent: 'Another current liability line',
    otherNoncurrent: 'A non-current liability line', other: 'A line split between current and non-current as filed (for example lease liabilities)' });
// What other off-balance-sheet debt funded (the asset side of the entry); default: none named, equity reduced
export const FUNDED_ASSETS = Object.freeze({ equity: 'No asset (equity reduced)', 'balance.cashAndCashEquivalents': 'Cash', 'balance.netReceivables': 'Receivables',
    'balance.inventory': 'Inventory', noncurrent: 'A non-current asset (for example property or equipment)' });
export const OBLIGATION_TYPES = Object.freeze({
    committedCapex: { label: 'Committed capital expenditure above the maintenance estimate' },
    settlement: { label: 'Settlement, fine or earn-out payable' },
    maturityAfterBalanceSheet: { label: 'Debt maturity agreed after the balance-sheet date' },
    guaranteeCalled: { label: 'Guarantee called within the year' }
});
export const REFUSED_OBLIGATIONS = Object.freeze({
    operatingLease: { label: 'Operating-lease payments', why: 'already in operating cash flow, which the 12-month coverage uses' },
    purchaseObligation: { label: 'Purchase obligations for inventory or services', why: 'already in operating cash flow, which the 12-month coverage uses' }
});

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
// $ millions with commas, for messages a person reads ("$500M")
const usd = (v) => (isNum(v) ? `$${Math.round(v / 1e6).toLocaleString('en-US')}M` : 'blank');
const refuse = (msg) => { throw new Error(msg); };
const positive = (v, what) => (isNum(v) && v > 0 ? v : refuse(`${what} must be a positive amount (in dollars), got ${JSON.stringify(v)}`));

// An entry that adds debt (every additional-debt type but a guarantee's maximum exposure, which is a fact). The file
// contract never lets these raise the score (the floor, 2026-10-15): the score is the lower of the score with them and
// the score without them.
export const addsDebt = (e) => e?.field === DEBT_FIELD && !!DEBT_TYPES[e.type] && !DEBT_TYPES[e.type].flagOnly;

// One entry as stored: { field, type, label, amount, dueWithin12Months?, sitsIn? }. Throws with a reason it can't count.
export function normalizeDebtItem(c) {
    const t = DEBT_TYPES[c?.type] ?? refuse(`additional debt type must be one of ${Object.keys(DEBT_TYPES).join(', ')}`);
    const amount = positive(c.amount, `${t.label}: amount`);
    if (t.flagOnly) return { field: DEBT_FIELD, type: c.type, label: t.label, amount };
    const due = c.dueWithin12Months === undefined || c.dueWithin12Months === null ? amount : c.dueWithin12Months;
    if (!isNum(due) || due < 0 || due > amount) refuse(`${t.label}: the part due within 12 months must be between 0 and the amount`);
    if (c.type === 'factoringRecourse' && c.onBalanceSheet === true) refuse('Factoring already on the balance sheet as a borrowing is already debt: nothing to add');
    const out = { field: DEBT_FIELD, type: c.type, label: t.label, amount, dueWithin12Months: due, ...(DEBT_ENTRY_SOURCES.includes(c.from) ? { from: c.from } : {}) };
    if (c.type === 'other') {
        const funds = c.funds ?? 'equity';
        if (!(funds in FUNDED_ASSETS)) refuse(`other debt: what it funded must be one of ${Object.keys(FUNDED_ASSETS).join(', ')}`);
        out.funds = funds;
    }
    if (c.type === 'supplierFinance') {
        const sitsIn = c.sitsIn ?? 'balance.accountPayables';
        if (!(sitsIn in SUPPLIER_FINANCE_LINES)) refuse(`supplier finance: the line it sits in must be one of ${Object.keys(SUPPLIER_FINANCE_LINES).join(', ')}`);
        out.sitsIn = sitsIn;
    }
    return out;
}
export function normalizeObligationItem(c) {
    if (c?.type in REFUSED_OBLIGATIONS) { const r = REFUSED_OBLIGATIONS[c.type]; refuse(`${r.label} are not a 12-month obligation here: ${r.why}`); }
    const t = OBLIGATION_TYPES[c?.type] ?? refuse(`12-month obligation type must be one of ${Object.keys(OBLIGATION_TYPES).join(', ')}`);
    return { field: OBLIGATION_FIELD, type: c.type, label: t.label, amount: positive(c.amount, `${t.label}: amount`) };
}

// Apply the entries to the statements: { financials, lines: [{ field, before, after }], ignored } (the trace: every line
// the entries changed; ignored: the entries left out, with why). Throws if an entry can't count. With `industry` (the
// file's), an entry from the leases flag is left out where the lease line already counts as debt (rules version 2).
export const leaseEntryIgnored = (financials, industry, e) =>
    e?.field === DEBT_FIELD && e.from === 'lease' && industry != null && leaseLineCounted(financials, detectUtilityType(financials, industry));
const LINES = ['balance.cashAndCashEquivalents', 'balance.cashAndShortTermInvestments', 'balance.netReceivables', 'balance.inventory', 'balance.totalCurrentAssets',
    'balance.totalAssets', 'balance.accountPayables', 'balance.shortTermDebt', 'balance.longTermDebt', 'balance.totalDebt', 'balance.totalCurrentLiabilities',
    'balance.totalLiabilities', 'balance.retainedEarnings', 'balance.totalStockholdersEquity', 'balance.totalEquity', OBLIGATION_FIELD];
const get = (f, path) => { const [a, k] = path.split('.'); return f[a]?.[k] ?? null; };
export function applyAdditionalDebt(financials, entries = [], { industry = null } = {}) {
    const ignored = entries.filter((e) => leaseEntryIgnored(financials, industry, e)).map((e) => ({ ...e, ignored: LEASE_ENTRY_IGNORED }));
    if (ignored.length) entries = entries.filter((e) => !leaseEntryIgnored(financials, industry, e));
    const f = structuredClone(financials), b = f.balance;
    f.sources = { ...(f.sources || {}), fields: { ...(f.sources?.fields || {}) } };
    const before = Object.fromEntries(LINES.map((p) => [p, get(financials, p)]));
    let exposure = 0, obligations = 0, supplierFinance = 0, otherDebt = 0;
    const kinds = [];
    const add = (key, x) => { if (isNum(b[key])) b[key] += x; };
    for (const e of entries) {
        if (e.field === OBLIGATION_FIELD) { obligations += e.amount; kinds.push(e.label); continue; }
        if (e.field !== DEBT_FIELD) continue;
        if (DEBT_TYPES[e.type]?.flagOnly) { exposure += e.amount; continue; }
        const what = `additional data: ${e.label.toLowerCase()}`;
        const std = shortTermDebtOf(f).value ?? 0, debt = debtOf(f) || 0;
        const ltd = isNum(b.longTermDebt) ? b.longTermDebt : Math.max(0, debt - std);   // never an invented small line (inputStates.js no-borrowings rule)
        const longPart = e.amount - e.dueWithin12Months;
        // the debt itself: like filed debt
        b.shortTermDebt = std + e.dueWithin12Months;
        b.longTermDebt = ltd + longPart;
        b.totalDebt = debt + e.amount;
        if (e.type === 'supplierFinance') {
            supplierFinance += e.amount;
            if (e.sitsIn === 'balance.accountPayables') {
                if (!isNum(b.accountPayables) || b.accountPayables < e.amount) refuse(`supplier finance of ${usd(e.amount)} exceeds accounts payable (${usd(b.accountPayables)}, after earlier entries): it cannot sit there`);
                b.accountPayables -= e.amount;
                add('totalCurrentLiabilities', -longPart);   // the part due beyond 12 months leaves current liabilities
            } else if (e.sitsIn === 'otherCurrent') add('totalCurrentLiabilities', -longPart);
            else if (e.sitsIn === 'otherNoncurrent') add('totalCurrentLiabilities', e.dueWithin12Months);   // the part due within 12 months becomes current
        } else {
            otherDebt += e.amount;
            const L = totalLiabilitiesOf(f).value;
            if (!isNum(L)) refuse(`${e.label}: total liabilities are blank and cannot be derived, so the debt cannot be added`);
            b.totalLiabilities = L + e.amount;
            add('totalCurrentLiabilities', e.dueWithin12Months);
            const asset = e.type === 'factoringRecourse' ? 'balance.netReceivables' : e.type === 'other' ? (e.funds ?? 'equity') : 'equity';
            if (asset === 'equity') { add('totalStockholdersEquity', -e.amount); add('totalEquity', -e.amount); add('retainedEarnings', -e.amount); }
            else {
                if (!isNum(b.totalAssets)) refuse(`${e.label}: total assets are blank, so the asset it funded cannot be added`);
                b.totalAssets += e.amount;
                if (asset !== 'noncurrent') {
                    const key = asset.split('.')[1];
                    b[key] = (isNum(b[key]) ? b[key] : 0) + e.amount;
                    add('totalCurrentAssets', e.amount);
                    if (key === 'cashAndCashEquivalents') add('cashAndShortTermInvestments', e.amount);
                }
            }
        }
        kinds.push(e.label);
        for (const p of LINES) if (get(f, p) !== before[p] && p !== OBLIGATION_FIELD) f.sources.fields[p] = what;
    }
    if (obligations > 0) { f.obligations = { next12Months: obligations }; f.sources.fields[OBLIGATION_FIELD] = 'additional data: 12-month obligations'; }
    if (exposure > 0) f.guaranteeExposure = exposure;
    if (supplierFinance + otherDebt + obligations > 0) f.additionalDebtSummary = { supplierFinance, otherDebt, obligations };
    const lines = LINES.map((p) => ({ field: p, before: before[p], after: get(f, p) })).filter((l) => l.after !== l.before);
    return { financials: f, lines, guaranteeExposure: exposure, obligations, kinds, ignored };
}
