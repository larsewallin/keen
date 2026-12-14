// Successor registrants (decision 2026-10-12): the rows live in data-exceptions.js. An identity mapping, never a data value.
// When a ticker's registrant is a new successor (e.g. a holding-company reorganisation) that has not filed a
// 10-K yet, its statements are the predecessor registrant's latest 10-K, stamped. The mapping expires by
// itself: as soon as the successor's own submissions list a 10-K, the successor is used and this row is
// ignored. Keyed by the successor's CIK (the one SEC's ticker list gives).
import { SUCCESSORS } from './data-exceptions.js';

export { SUCCESSORS };

const ANNUAL = new Set(['10-K', '10-K/A']);

// The latest 10-K / 10-K/A in a submissions response ({ accession, filed, form }), or null when the
// recent filing list has none.
export function latestAnnualFiling(submissions) {
    const r = submissions?.filings?.recent;
    if (!r?.form) return null;
    let best = null;
    for (let i = 0; i < r.form.length; i++) {
        if (!ANNUAL.has(r.form[i])) continue;
        if (!best || r.filingDate[i] > best.filed) best = { accession: r.accessionNumber[i], filed: r.filingDate[i], form: r.form[i] };
    }
    return best;
}

// The successor row to follow for this CIK, or null (no row, or the successor has its own 10-K now).
export function predecessorFor(cik, submissions) {
    const row = SUCCESSORS[cik];
    return row && !latestAnnualFiling(submissions) ? row : null;
}

// Stamps statements built from the predecessor's filings (mutates and returns them).
export function stampPredecessor(statements, row, successorCik) {
    const note = `statements of predecessor registrant ${row.predecessorName} (CIK ${row.predecessorCik}) because ${row.successorName} (CIK ${successorCik}) has not filed a 10-K`;
    statements.profile = { ...statements.profile, symbol: row.ticker, registrantCik: successorCik, identity: note };
    statements.sources = { ...statements.sources, identity: { note, reason: row.reason, reviewed: row.reviewed } };
    return statements;
}
