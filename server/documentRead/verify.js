// The server's verification of each cited figure (any-format step 0, section 1.5; measured 99.5% of parts verified): the
// cited amount is on the cited page's text, on a text line holding at least half of the cited label's words (or every
// label word elsewhere on the page: wrapped labels), and the page states the cited units. It proves the figure is
// printed where cited, not that it is the right figure for Keen's line (section 2.4): that is the reading guide's checks.
import { norm } from './amounts.js';

const STOP = new Set(['and', 'of', 'the', 'for', 'in', 'on', 'to', 'net', 'a', 'at', 'as', 'by', 'from', 'total', 'other']);
export const wordsOf = (s) => String(s).toLowerCase().replace(/[^a-z\s]/g, ' ').split(/\s+/).filter((w) => w.length > 2 && !STOP.has(w));
const amountToken = (s) => norm(s).replace(/[()]/g, '').replace(/^-/, '');

export function unitsStated(text, units) {
    const t = text.toLowerCase();
    if (units === 'dollars') return !/in (thousands|millions|billions)/.test(t) || /in dollars|\$ in dollars|except per share/.test(t);
    return new RegExp(`${units.replace(/s$/, '')}`).test(t);
}
// part: { page, label, printed, units }; pdf: pdfPages() of (at least) the cited page -> { ok, why, loose? }
export function verifyPart(part, pdf) {
    const W = pdf.words?.[part.page];
    if (!W) return { ok: false, why: 'page not read' };
    const target = amountToken(part.printed);
    if (!target || target === '-') return { ok: false, why: 'no amount' };
    const hits = W.filter((w) => amountToken(w[4]) === target);
    if (!hits.length) return { ok: false, why: 'amount not on the page' };
    const lw = wordsOf(part.label);
    const text = String(pdf.text[part.page] ?? '');
    const unitsOk = unitsStated(text, part.units);
    for (const h of hits) {
        const yMid = (h[1] + h[3]) / 2;
        const line = W.filter((w) => Math.abs((w[1] + w[3]) / 2 - yMid) < 4 || (w[3] > h[1] - 14 && w[1] < h[1] && w[2] < h[0]));
        const have = new Set(line.flatMap((w) => wordsOf(w[4])));
        const cover = lw.length ? lw.filter((w) => have.has(w)).length / lw.length : 0;
        if (cover >= 0.5) return { ok: unitsOk, why: unitsOk ? 'verified' : 'units not stated on the page' };
    }
    const pageWords = new Set(wordsOf(text));
    if (lw.length && lw.every((w) => pageWords.has(w))) return { ok: unitsOk, why: unitsOk ? 'verified (label on the page, not the line)' : 'units not stated on the page', loose: true };
    return { ok: false, why: 'label not beside the amount' };
}
