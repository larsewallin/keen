// The filing's own rendered statements: SEC's "R pages" (R1.htm, R2.htm, ...), built by EDGAR from the same
// XBRL as companyfacts, one page per statement, note and detail table, listed in FilingSummary.xml. Used by the
// data-verification harness (scripts/verify-sec-data.mjs) to check that each figure File reads appears on a
// matching line, as presented. Pure: text in, rows out; no network.
//
// A page is one table: header rows (<th>) give the column dates (the last header row) and their groups
// ("12 Months Ended", a segment "[Member]"), and each data row names its XBRL element in the onclick
// handler ('defref_us-gaap_Revenues'), its label and one value per column. Values are shown in the scale the
// header states ("$ in Millions"); parentheses mean negative.

const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };
const ENTITIES = { '&#160;': ' ', '&nbsp;': ' ', '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&apos;': "'" };

export const decode = (s) => String(s ?? '').replace(/&#160;|&nbsp;|&amp;|&lt;|&gt;|&quot;|&#39;|&apos;/g, (m) => ENTITIES[m])
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)));
export const textOf = (html) => decode(String(html ?? '').replace(/<sup[\s\S]*?<\/sup>/gi, '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();

// "Sep. 27, 2025" / "May 31, 2025" / "Sept. 30, 2025" -> "2025-09-27"; null when the text holds no date.
export function parseDate(text) {
    const m = String(text ?? '').match(/\b([A-Z][a-z]{2,3})\.?\s+(\d{1,2}),\s+(\d{4})\b/);
    if (!m) return null;
    const mo = MONTHS[m[1].toLowerCase()];
    if (!mo) return null;
    return `${m[3]}-${String(mo).padStart(2, '0')}-${String(m[2]).padStart(2, '0')}`;
}

// "$ in Millions" -> 1e6. The dollar scale wins over a share scale ("shares in Thousands, $ in Millions").
export function parseScale(headerText) {
    // a share scale ("shares in Thousands") says nothing about dollars: drop it first (HELE shows whole dollars)
    const t = String(headerText ?? '').replace(/\bshares\s+in\s+(Thousands|Millions|Billions)\b/gi, '');
    const m = t.match(/\$\s*in\s*(Thousands|Millions|Billions)/i) || t.match(/\bIn\s+(Thousands|Millions|Billions)\b/i);
    return m ? { thousands: 1e3, millions: 1e6, billions: 1e9 }[m[1].toLowerCase()] : 1;
}

// A displayed cell -> number (unscaled) or null. "$ (1,234)" -> -1234; "&#160;" -> null.
export function parseCell(html) {
    const t = textOf(html).replace(/\[\d+\]/g, '').replace(/[$€£\s]/g, '');
    if (!t) return null;
    const neg = /^\(.*\)$/.test(t);
    const n = Number(t.replace(/[(),]/g, ''));
    return Number.isFinite(n) ? (neg ? -n : n) : null;
}

// FilingSummary.xml -> [{ file, longName, shortName, category }] in order.
export function parseFilingSummary(xml) {
    const out = [];
    for (const m of String(xml ?? '').matchAll(/<Report\b[^>]*>([\s\S]*?)<\/Report>/g)) {
        const tag = (n) => (m[1].match(new RegExp(`<${n}>([\\s\\S]*?)</${n}>`)) || [])[1]?.trim() ?? null;
        const file = tag('HtmlFileName') || tag('XmlFileName');
        if (file) out.push({ file, longName: decode(tag('LongName')), shortName: decode(tag('ShortName')), category: tag('MenuCategory') });
    }
    return out;
}

// The face financial statements: MenuCategory "Statements", without parentheticals.
export const isFaceStatement = (r) => r.category === 'Statements' && !/parenthetical/i.test(r.longName || r.shortName || '');

// Expand one header row's cells by colspan into per-column texts. The label cell (class "tl") is dropped, but
// when it spans more than one column (a footnote-marker column after the label, PFE) its extra columns stay as
// blanks, so header columns line up with the data cells. A row without its own label cell (below a rowspan)
// gets the same number of leading blanks.
function expandHeader(rowHtml, tlExtra) {
    const cells = [];
    let sawTl = false;
    for (const m of rowHtml.matchAll(/<th\b([^>]*)>([\s\S]*?)<\/th>/gi)) {
        const span = Number((m[1].match(/colspan="(\d+)"/i) || [])[1] || 1);
        if (/class="tl"/i.test(m[1])) { sawTl = true; for (let i = 1; i < span; i++) cells.push(''); continue; }
        for (let i = 0; i < span; i++) cells.push(textOf(m[2]));
    }
    return sawTl ? cells : [...Array(tlExtra).fill(''), ...cells];
}

// One R page -> { title, scale, columns: [{ date, header }], rows: [{ element, label, values, dimensional }] }.
// `values` are scaled to units. `header` is every header text above the column joined (groups and date), so
// a segment column reads "... [Member]". A row is `dimensional` when it sits below a "[Member]" heading row
// (a breakdown by segment or instrument, not the consolidated figure).
export function parseReport(html) {
    const src = String(html ?? '');
    const table = (src.match(/<table\b[^>]*class="report"[^>]*>([\s\S]*?)<\/table>/i) || [])[1] || src;
    const trs = [...table.matchAll(/<tr\b([^>]*)>([\s\S]*?)<\/tr>/gi)].map((m) => ({ attrs: m[1], html: m[2] }));
    const headerRows = trs.filter((r) => /<th\b/i.test(r.html) && !/<td\b/i.test(r.html));
    const titleCell = headerRows[0] ? (headerRows[0].html.match(/<th\b[^>]*class="tl"[^>]*>([\s\S]*?)<\/th>/i) || [])[1] : '';
    const title = textOf(titleCell);
    const scale = parseScale(title);
    const tlSpan = Number(((headerRows[0]?.html.match(/<th\b([^>]*class="tl"[^>]*)>/i) || [])[1]?.match(/colspan="(\d+)"/i) || [])[1] || 1);
    const expanded = headerRows.map((r) => expandHeader(r.html, tlSpan - 1));
    const n = expanded.length ? expanded[expanded.length - 1].length : 0;
    const columns = [];
    for (let i = 0; i < n; i++) {
        // colspans are expanded, so every header row lines up with the date row
        const stack = expanded.map((row) => row[i] ?? null);
        const header = stack.filter(Boolean).join(' | ');
        columns.push({ date: parseDate(expanded[expanded.length - 1][i]) || parseDate(header), header });
    }
    const rows = [];
    let dimensional = false;
    for (const r of trs) {
        if (!/<td\b/i.test(r.html)) continue;
        const tds = [...r.html.matchAll(/<td\b([^>]*)>([\s\S]*?)<\/td>/gi)];
        const plIdx = tds.findIndex((m) => /class="pl\b/i.test(m[1]));
        if (plIdx < 0) continue;
        const pl = tds[plIdx][2];
        const el = pl.match(/defref_([A-Za-z0-9-]+)_([A-Za-z0-9_]+)/);
        const label = textOf(pl);
        if (/\[Member\]/.test(label)) dimensional = true;
        // every cell after the label, footnote-marker cells included (<td class="th"><sup>..</sup></td>): the
        // header's colspans count them too
        const cells = tds.slice(plIdx + 1, plIdx + 1 + n).map((m) => (/class="th\b/i.test(m[1]) ? null : parseCell(m[2])));
        const values = cells.map((v) => (v === null ? null : v * (isPerShareOrCount(label) ? 1 : scale)));
        rows.push({ prefix: el ? el[1] : null, element: el ? el[2] : null, label, values, dimensional });
    }
    return { title, scale, columns, rows };
}

// Per-share amounts and share counts are not in the dollar scale.
const isPerShareOrCount = (label) => /per share|per common share|shares outstanding|number of shares|\(in shares\)|\(in dollars per share\)/i.test(label);

// Text values of the cover page (R1): dei element -> first non-empty cell text.
export function parseCover(html) {
    const out = {};
    const src = String(html ?? '');
    for (const m of src.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
        const el = m[1].match(/defref_dei_([A-Za-z0-9_]+)/);
        if (!el) continue;
        const tds = [...m[1].matchAll(/<td\b([^>]*)>([\s\S]*?)<\/td>/gi)].filter((t) => !/class="pl\b/i.test(t[1]));
        const v = tds.map((t) => textOf(t[2])).find((t) => t);
        if (v && out[el[1]] === undefined) out[el[1]] = v;
    }
    return out;
}

// The column of a report for the fiscal-year end: its date equals `end`, and for a duration statement a
// full-year group when the page also shows shorter periods. Consolidated columns only (no "[Member]" in the
// header). -1 when none.
export function columnFor(report, end, { duration = false } = {}) {
    const idx = report.columns.map((c, i) => (c.date === end && !/\[Member\]/.test(c.header) ? i : -1)).filter((i) => i >= 0);
    if (!idx.length) return -1;
    // a full-year group first (for a duration statement that also shows shorter periods), then the column that
    // holds the most values (a page can carry an empty footnote column under the same date)
    const year = duration ? idx.filter((i) => /12 Months|52 Weeks|53 Weeks|1 Year|Twelve Months|Year Ended|Fiscal Year/i.test(report.columns[i].header)) : [];
    const pool = year.length ? year : idx;
    const filled = (i) => report.rows.filter((r) => typeof r.values[i] === 'number').length;
    return pool.reduce((best, i) => (filled(i) > filled(best) ? i : best), pool[0]);
}
