// Completeness (gold method, 2026-10-18, owner's decision on revision 30): the gold set's mismatch check proves that each
// line File reads is printed; this check proves the converse for the lines File builds from several printed lines. For
// each such line, the printed lines of its role on the filing's face statements (the role rules of statements/
// faceRoles.js) are summed and the line File read must hold them: debt (every borrowing line on the balance sheet),
// receivables (current assets), D&A (the cash-flow operating section) and capex (investing). A shortfall is incomplete
// unless the gold fixture lists it as a known, documented difference (`completeness` in the fixture).
import { printedBorrowings, printedRoleSum } from '../faceRoles.js';

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
// lines the role rule finds that are outside File's definition of the line (not a missing part): accretion of asset
// retirement obligations, lease right-of-use amortization (a lease cost), amortization of deferred, cloud-computing or
// implementation costs and interest-rate caps (prepaid or financing items); prepayments, notes and vendor receivables
// (not trade receivables from customers)
const OUTSIDE = {
    'cashFlow.depreciationAndAmortization': /accretion|lease|right\s*-?of\s*-?use|\brou\b|cloud|implementation|deferred costs?|interest rate cap|other assets/i,
    'balance.netReceivables': /prepay|notes? receivable|vendor|rebate/i
};
const within = (path, p) => { if (!p || !OUTSIDE[path]) return p; const rows = (p.rows || []).filter((r) => !OUTSIDE[path].test(String(r.label))); return rows.length === (p.rows || []).length ? p : { value: rows.reduce((a, r) => a + r.value, 0), rows }; };
export const COMPLETENESS_LINES = Object.freeze({
    'balance.totalDebt': { what: 'every borrowing line printed on the balance sheet', printed: (face) => { const p = printedBorrowings(face); return p ? { value: p.total, rows: p.rows } : null; } },
    'balance.netReceivables': { what: 'the receivable lines printed in current assets', printed: (face) => printedRoleSum(face, 'balance.netReceivables') },
    'cashFlow.depreciationAndAmortization': { what: 'the D&A lines printed in the operating section', printed: (face) => printedRoleSum(face, 'cashFlow.depreciationAndAmortization') },
    'cashFlow.capitalExpenditure': { what: 'the capital-spending lines printed in the investing section', printed: (face) => printedRoleSum(face, 'cashFlow.capitalExpenditure') }
});
// half a thousand dollars or 0.5% of the printed sum, whichever is larger: rounding on the face, not a missing line
const tolerance = (printed) => Math.max(500, 0.005 * Math.abs(printed));
export function completeness(st, face) {
    const out = [];
    for (const [path, def] of Object.entries(COMPLETENESS_LINES)) {
        const p = within(path, def.printed(face));
        if (!p || !isNum(p.value) || p.value === 0) continue;   // nothing printed for the role: nothing to hold
        const [s, k] = path.split('.');
        const read = path === 'balance.totalDebt' ? (isNum(st.balance.totalDebt) ? st.balance.totalDebt : (st.balance.shortTermDebt || 0) + (st.balance.longTermDebt || 0)) : st[s][k];
        const got = Math.abs(isNum(read) ? read : 0), want = Math.abs(p.value);
        out.push({ path, printed: p.value, read: isNum(read) ? read : null, complete: got + tolerance(want) >= want, rows: (p.rows || []).map((r) => r.label) });
    }
    return out;
}
