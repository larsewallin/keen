// Material weakness reported in a 10-K (Signals panel, 2026-10-15; docs/signals-step0-2026-10.md). A sentence stating, as
// fact, that disclosure controls or internal control over financial reporting were not effective, or that a material
// weakness was identified; a risk factor's "could" or "may", a remediated weakness and "no material weakness" do not
// count; since 2026-10-17 only Item 9A's current-year conclusion counts (below). The same reader runs on the look-back (scripts/lookback/mw.mjs) and in the SEC client (the 10-K main document
// it already reads for going concern). A fact for the Signals panel: never scored.
import { text } from './goingConcern.js';

const INEFFECTIVE = /(disclosure controls and procedures|internal controls? over financial reporting)[^.]{0,300}\b(were|was|are|is)\s+(not\s+effective|ineffective)/i;
const IDENTIFIED = /\b(identified|have identified|has identified|we identified|management identified|there (is|was|were|are) (a|two|three|several)|existence of (a|the)|as a result of (the|a|these|this)|due to (the|a|these|this))\b[^.]{0,120}material weakness/i;
const HYPOTHETICAL = /\b(may|might|could|would|should|if we|if our|in the future|any material weakness|no material weakness|not identified any|did not identify)\b/i;
const REMEDIATED = /\b(has been|have been|was|were) (fully )?remediated\b/i;

const PAST = /\b(previously (identified|reported|disclosed)|prior[- ]year|in (fiscal )?(19|20)\d\d,? (we|management|the company) (identified|reported|disclosed))\b/i;
// a "not effective" conclusion counts as stated; an "identified" sentence only when it is not about an earlier year
const hitIn = (plain, past = null) => String(plain || '').split(/(?<=[.;])\s+/)
    .find((s) => (INEFFECTIVE.test(s) || (IDENTIFIED.test(s) && !(past && past.test(s)))) && !HYPOTHETICAL.test(s) && !REMEDIATED.test(s));

// Item 9A of the 10-K (owner's review of 2026-10-17, UPLD): the section from the first "Item 9A ... Controls and
// Procedures" heading that is not a table-of-contents line or a cross-reference, up to "Item 9B" (or 20,000 characters). null when not found.
export function item9A(plain) {
    const t = String(plain || '');
    const heads = [...t.matchAll(/item\s*9a\.?\s*[-–—:,]?\s*["“]?\s*controls\s+and\s+procedures/gi)]
        .filter((m) => !/item\s*9b/i.test(t.slice(m.index + 20, m.index + 200)))   // a contents line runs straight into Item 9B
        // a cross-reference ('as disclosed in Item 9A, "Controls and Procedures" ...') is not the heading
        .filter((m) => !/(see|in|under|to|at|of|and)\s*(part\s*ii,?\s*)?["“(]?\s*$/i.test(t.slice(Math.max(0, m.index - 40), m.index))
            && !/^\s*["”),]|^\s*(of|contained|below|above|in this)\b/i.test(t.slice(m.index + m[0].length, m.index + m[0].length + 20)))
        .map((m) => m.index);
    if (!heads.length) return null;
    const start = heads[0];   // the first real heading: later ones can be "(Continued)" page headers inside the section
    const end = t.slice(start + 20).search(/item\s*9b\b/i);
    return t.slice(start, end < 0 ? start + 20000 : start + 20 + end);
}

// Only the current year's conclusion counts: the sentence must be in Item 9A and must not describe an earlier year's
// weakness ("previously identified", "in 2024 we identified"). A risk factor that mentions a past weakness does not count.
// A 10-K whose Item 9A cannot be found: the whole document, with the same past-year test.
export function materialWeaknessSentence(plain) {
    const section = item9A(plain);
    const hit = hitIn(section ?? plain, PAST);
    return hit ? hit.trim().slice(0, 300) : null;
}
// { checked, reported, sentence, accession, document }
export function detectMaterialWeakness(html, { accession = null, document = null } = {}) {
    if (!html) return { checked: false, reported: false, accession, document };
    const sentence = materialWeaknessSentence(text(html));
    return { checked: true, reported: !!sentence, ...(sentence ? { sentence } : {}), accession, document };
}
