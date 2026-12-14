// Revision 36 (2026-10-19, earned-score ceilings; scoring-engine/calculateScore.js EARNED_CEILINGS): the inputs the
// ceilings need beyond the latest 10-K, read point in time.
//  - history: the two previous fiscal years (operating income, operating cash flow, revenue), each read from the company's
//    earlier 10-K by the same adapter with the company facts and filings cut at that 10-K's own filing date, so a later
//    restatement never changes a year as it was filed (the look-back reads them the same way);
//  - bankruptcyFiled: an 8-K item 1.03 (bankruptcy or receivership) filed in the 12 months up to the date the statements
//    are read, or null.
// Pure: no network; the SEC client (sec-fetch.js) passes the face statements of each earlier 10-K it read.
import { fromCompanyFacts } from './sec-adapter.js';

export const HISTORY_YEARS = 2;
const num = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : null);

// company facts as they stood on `date`: only facts filed on or before it
export function cutFacts(facts, date) {
    const out = { ...facts, facts: {} };
    for (const [ns, tags] of Object.entries(facts?.facts || {})) {
        const o = {};
        for (const [t, v] of Object.entries(tags)) {
            const units = {};
            let any = false;
            for (const [u, arr] of Object.entries(v.units || {})) { const a = arr.filter((x) => x.filed <= date); if (a.length) { units[u] = a; any = true; } }
            if (any) o[t] = { ...v, units };
        }
        out.facts[ns] = o;
    }
    return out;
}
// the submissions document (recent filings as parallel arrays) as it stood on `date`
export function cutSubmissions(submissions, date) {
    const r = submissions?.filings?.recent || {};
    const keep = (r.filingDate || []).map((d, k) => (d <= date ? k : -1)).filter((k) => k >= 0);
    const recent = Object.fromEntries(Object.entries(r).map(([key, col]) => [key, Array.isArray(col) ? keep.map((k) => col[k]) : col]));
    return { ...submissions, filings: { ...submissions?.filings, recent } };
}
// the company's earlier original 10-Ks, newest first: [{ accession, filed }]
export function earlierTenKs(submissions, { before }) {
    const r = submissions?.filings?.recent || {};
    return (r.form || []).map((f, k) => ({ form: f, accession: r.accessionNumber[k], filed: r.filingDate[k] }))
        .filter((x) => x.form === '10-K' && x.filed < before).sort((a, b) => (a.filed < b.filed ? 1 : a.filed > b.filed ? -1 : 0));
}
// Revision 110 (owner, 2026-10-27; the history reader, no score change): each year also carries its cost of revenue and its
// year-end receivables, inventory and payables, inside the fingerprint, for revision 114's DPO change (null where blank)
export const yearOf = (st) => ({ periodEnd: st.period.end, operatingIncome: num(st.income?.operatingIncome), operatingCashFlow: num(st.cashFlow?.operatingCashFlow), revenue: num(st.income?.revenue), accession: st.period.accession,
    costOfRevenue: num(st.income?.costOfRevenue), receivables: num(st.balance?.netReceivables), inventory: num(st.balance?.inventory), payables: num(st.balance?.accountPayables) });
// The working-capital panel's lines of one year (owner, 2026-10-26; display only, never scored): read from the same earlier
// 10-K as its history year, kept beside the history (statements.workingCapitalHistory, outside the fingerprint)
export const workingCapitalYearOf = (st) => ({ periodEnd: st.period.end, accession: st.period.accession, revenue: num(st.income?.revenue), costOfRevenue: num(st.income?.costOfRevenue),
    receivables: num(st.balance?.netReceivables), inventory: num(st.balance?.inventory), payables: num(st.balance?.accountPayables) });
// One earlier 10-K read as filed: its year, or null when the adapter cannot read it or its statements come from another filing.
// `workingCapital`, an array, collects the same 10-K's working-capital lines (the history year itself is unchanged).
export function yearFromEarlierTenK(companyfacts, submissions, { accession, filed }, { ticker = null, faceTags = null, workingCapital = null } = {}) {
    try {
        const st = fromCompanyFacts(cutFacts(companyfacts, filed), { submissions: cutSubmissions(submissions, filed), ticker, fetchedAt: filed, faceTags, priorRead: true });   // a year only: no comparative column
        if (st.period.accession !== accession) return null;
        if (Array.isArray(workingCapital)) workingCapital.push(workingCapitalYearOf(st));
        return yearOf(st);
    } catch { return null; }
}
// The working-capital years matching the history's years, newest first
export const workingCapitalHistoryOf = (history, wcYears) => (history || []).map((y) => wcYears.find((w) => w.accession === y.accession && w.periodEnd === y.periodEnd)).filter(Boolean);
// The two previous fiscal years for statements ending `periodEnd`, from years read newest first (distinct period ends)
export function historyFrom(years, periodEnd) {
    const out = [];
    for (const y of years) if (y && y.periodEnd < periodEnd && !out.some((x) => x.periodEnd === y.periodEnd) && out.length < HISTORY_YEARS) out.push(y);
    return out;
}
const minusDays = (iso, n) => { const d = new Date(`${String(iso).slice(0, 10)}T00:00:00Z`); d.setUTCDate(d.getUTCDate() - n); return d.toISOString().slice(0, 10); };
// An 8-K with item 1.03 filed in the 12 months up to asOf (the latest), or null
export function bankruptcyFiledOf(submissions, asOf) {
    const r = submissions?.filings?.recent || {}, to = String(asOf).slice(0, 10), from = minusDays(to, 365);
    let hit = null;
    (r.form || []).forEach((f, k) => {
        const d = r.filingDate[k];
        if (f === '8-K' && d > from && d <= to && String(r.items?.[k] || '').split(',').map((x) => x.trim()).includes('1.03') && (!hit || d > hit.date)) hit = { date: d, accession: r.accessionNumber[k] };
    });
    return hit;
}
