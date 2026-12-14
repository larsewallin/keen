// SEC signals for the Signals panel (build step 2 of docs/v1-additional-data-and-connectors-2026-10.md; plan
// docs/signals-panel-plan-2026-10.md; levels from docs/signals-step0-2026-10.md, decided 2026-10-15). Pure: read from
// the submissions File already fetches for the statements (no extra SEC request). Never scored.
// Rule: every signal is a dated fact with a link to the filing. A warning level (high / medium / low) is given only to
// signals measured on the look-back, and only within the measured window (the 12 months before the scoring date); older
// filings are history, with no level.

// The rows, in the panel's fixed order. `rate`: the look-back's 12-month hard-event rate with the signal against
// without it (revision 21, docs/signals-step0-2026-10.md; re-measured on outcomes version 2 with the 2.04 rule, 2026-10-21,
// scripts/lookback/signals-step0.mjs and exec502.mjs: five values moved in the third decimal; the material weakness's did not;
// re-measured on outcomes version 3, 2026-10-23: the auditor change 0.040 -> 0.039 and the CEO or CFO departure 0.029 -> 0.028,
// the rest unchanged at three decimals); none for signals shown with no level.
export const SIGNAL_ROWS = Object.freeze([
    { key: 'bankruptcy', label: 'Bankruptcy filed', source: '8-K Item 1.03', match: { item: '1.03' }, level: 'high', rate: { with: 0.480, without: 0.016 } },
    // outcome correction (owner, 2026-10-21): an 8-K Item 2.04 whose only default wording is a debt agreement's own terms
    // (statements/defaultWording.js classify204, the text read) is not a trigger; shown as not counted
    { key: 'triggeringEvent', label: 'Triggering event (debt acceleration or increase)', source: '8-K Item 2.04', match: { item: '2.04', exclude: (f) => f.triggering?.agreementTermsOnly === true }, level: 'high', rate: { with: 0.147, without: 0.015 } },
    // a listing transfer (owner, 2026-10-22, must-fix): an 8-K Item 3.01 that moves the listing to another national
    // exchange with no notice or shortfall (statements/listingTransfer.js classify301, the text read) is not a delisting
    // notice; shown as not counted; a successor listed under the same ticker (a holding-company reorganisation), likewise
    // (decision 3)
    { key: 'delistingNotice', label: 'Delisting notice or failure to meet a listing rule', source: '8-K Item 3.01', match: { item: '3.01', exclude: (f) => f.listing?.transferOnly === true || f.listing?.successor === true }, level: 'medium', rate: { with: 0.100, without: 0.011 } },   // 0.095 with listing transfers and successor listings counted (re-measured 2026-10-22, item301.json)
    { key: 'lateAnnualReport', label: 'Late annual report notice', source: 'NT 10-K', match: { form: /^NT 10-K/ }, level: 'medium', rate: { with: 0.076, without: 0.012 } },
    { key: 'nonReliance', label: 'Non-reliance on previous financial statements (restatement)', source: '8-K Item 4.02', match: { item: '4.02' }, level: 'medium', rate: { with: 0.066, without: 0.016 } },
    { key: 'lateQuarterlyReport', label: 'Late quarterly report notice', source: 'NT 10-Q', match: { form: /^NT 10-Q/ }, level: 'low', rate: { with: 0.067, without: 0.014 } },
    { key: 'auditorChange', label: 'Change in auditor', source: '8-K Item 4.01', match: { item: '4.01' }, level: 'low', rate: { with: 0.039, without: 0.015 } },
    { key: 'impairment', label: 'Material impairment', source: '8-K Item 2.06', match: { item: '2.06' }, level: 'low', rate: { with: 0.031, without: 0.016 } },
    // revision of the levels, 2026-10-15 (the 5.02 text test): a CEO or CFO departure stated in the item's text is low;
    // other departures and appointments stay facts
    { key: 'ceoCfoDeparture', label: 'CEO or CFO departure', source: '8-K Item 5.02 (text read)', match: { item: '5.02', text: (c) => c && (c.ceoDeparture || c.cfoDeparture) }, level: 'low', rate: { with: 0.028, without: 0.015 } },
    { key: 'executiveChange', label: 'Director or officer change', source: '8-K Item 5.02', match: { item: '5.02' }, level: null },
    { key: 'amendedAnnualReport', label: 'Amended annual report', source: '10-K/A', match: { form: /^10-K\/A$/ }, level: null }
]);
export const SIGNAL_WINDOW_DAYS = 365;
// Material weakness reported in the 10-K (statements/materialWeakness.js), measured by the text test: low (decided
// 2026-10-15: in about 15% of 10-Ks, O/E 1.45 sits with the low signals, the bankruptcy O/E interval includes 1), only when
// the 10-K was filed within the 12-month window (docs/signals-step0-2026-10.md)
export const MATERIAL_WEAKNESS = Object.freeze({ level: 'low', rate: Object.freeze({ with: 0.050, without: 0.012 }) });
export const SIGNALS_MEASURED = 'docs/signals-step0-2026-10.md';
const HISTORY_PER_ROW = 5;

const minusDays = (iso, n) => { const t = new Date(`${iso}T00:00:00Z`); t.setUTCDate(t.getUTCDate() - n); return t.toISOString().slice(0, 10); };
export const filingUrl = (cik, accession, document) => `https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${String(accession).replace(/-/g, '')}/${document || ''}`;

// submissions: SEC's submissions JSON (filings.recent); asOf: the scoring date (ISO). Returns
// { cik, asOf, window: { from, to }, coverageFrom, rows: [{ key, label, source, level, rate, inWindow: [filing], history: [filing] }] }
// filing: { form, filed, accession, items, url }. Levels apply to `inWindow` only.
// executiveChanges (optional): { accession: classify502 result } for the 5.02 8-Ks whose text was read
// (statements/executiveChange.js); a 5.02 not read counts only as a fact.
// triggeringEvents (optional): { accession: classify204 result } for the 2.04 8-Ks whose text was read; a 2.04 not read
// counts as before. listingNotices (optional): { accession: classify301 result } for the 3.01 8-Ks whose text was read;
// a 3.01 not read counts as before.
export function secSignalsOf(submissions, { asOf, cik = null, executiveChanges = {}, triggeringEvents = {}, listingNotices = {} } = {}) {
    const r = submissions?.filings?.recent || {};
    const n = Array.isArray(r.accessionNumber) ? r.accessionNumber.length : 0;
    const c = cik ?? submissions?.cik ?? null;
    const filings = [];
    for (let k = 0; k < n; k++) {
        const filed = r.filingDate?.[k];
        if (!filed || (asOf && filed > asOf)) continue;   // point in time: nothing filed after the scoring date
        const ex = executiveChanges[r.accessionNumber[k]], te = triggeringEvents[r.accessionNumber[k]], ln = listingNotices[r.accessionNumber[k]];
        filings.push({ form: r.form[k], filed, accession: r.accessionNumber[k], items: String(r.items?.[k] || '').split(',').map((x) => x.trim()).filter(Boolean), url: filingUrl(c, r.accessionNumber[k], r.primaryDocument?.[k]),
            ...(te?.read ? { triggering: { agreementTermsOnly: te.agreementTermsOnly }, ...(te.agreementTermsOnly ? { text: 'a debt agreement\'s own terms, not a trigger' } : {}) } : {}),
            ...(ln?.read ? { listing: { transferOnly: ln.transferOnly, ...(ln.successor ? { successor: true } : {}) }, ...(ln.transferOnly ? { text: 'a listing transfer to another exchange, not a delisting notice' } : ln.successor ? { text: 'a successor listed under the same ticker, not a delisting notice' } : {}) } : {}),
            ...(ex?.read ? { text: ex.cfoDeparture && ex.ceoDeparture ? 'CEO and CFO departure' : ex.cfoDeparture ? 'CFO departure' : ex.ceoDeparture ? 'CEO departure' : ex.departure ? 'departure (not CEO or CFO)' : 'appointment, no departure', classified: ex } : {}) });
    }
    filings.sort((a, b) => (a.filed < b.filed ? 1 : -1));
    const to = asOf || filings[0]?.filed || null;
    const from = to ? minusDays(to, SIGNAL_WINDOW_DAYS) : null;
    // a 5.02 8-K in the window whose text was not read (beyond the read limit, or unreadable): a fact, "text not read"
    for (const f of filings) if (f.form === '8-K' && f.items.includes('5.02') && f.filed > from && !f.text) f.text = 'executive change (text not read)';
    const itemHits = (m) => filings.filter((f) => (m.item ? f.form === '8-K' && f.items.includes(m.item) && (!m.text || m.text(f.classified)) : m.form.test(f.form)));
    const hits = (m) => itemHits(m).filter((f) => !m.exclude || !m.exclude(f));
    const rows = SIGNAL_ROWS.map(({ match, ...row }) => {
        const all = hits(match);
        // filings of the row's item excluded by its rule (a 2.04 that is an agreement's own terms, a 3.01 listing transfer): in the window, shown as
        // not counted
        // each with this row's own reason (one 8-K can carry several items: XOM's 3.01 of 2026-07-01 also has a 5.02)
        const reason = (f) => (match.item === '2.04' ? 'a debt agreement\'s own terms, not a trigger' : f.listing?.transferOnly ? 'a listing transfer to another exchange, not a delisting notice' : f.listing?.successor ? 'a successor listed under the same ticker, not a delisting notice' : f.text);
        const notCounted = match.exclude ? itemHits(match).filter((f) => match.exclude(f) && f.filed > from).map((f) => ({ ...f, text: reason(f) })) : [];
        return { ...row, inWindow: all.filter((f) => f.filed > from), history: all.filter((f) => f.filed <= from).slice(0, HISTORY_PER_ROW), olderNotShown: Math.max(0, all.filter((f) => f.filed <= from).length - HISTORY_PER_ROW), ...(notCounted.length ? { notCounted } : {}) };
    });
    // the submissions' recent list holds the last 1,000 filings: say so when it reaches back less than the window
    const oldest = filings[filings.length - 1]?.filed || null;
    return { cik: c, asOf: to, window: { from, to }, coverageFrom: oldest, coversWindow: !oldest || n < 1000 || oldest <= from, rows };
}
