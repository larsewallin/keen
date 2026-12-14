// Going-concern doubt stated in a 10-K (revision 18 candidate, 2026-10-15): the rule verified in the look-back
// baseline (docs/lookback-baseline-2026-10.md, E4): a sentence stating substantial doubt about the company's ability to
// continue as a going concern, affirmatively ("these factors raise substantial doubt", "there is substantial doubt",
// "the Company has concluded that substantial doubt exists"); not negated, alleviated, an evaluation or accounting
// standard described, or hypothetical (could / may / if / would). A flag only: it never changes a score.
// Location: the section the sentence sits in, from the nearest heading before it (the auditor's report, the notes to
// the financial statements, MD&A, risk factors); the auditor's report is preferred, then the notes.

export const text = (html) => String(html || '').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;|&#160;|&#xa0;/gi, ' ').replace(/&amp;/g, '&').replace(/&#8217;|&rsquo;|&#x2019;|’/gi, "'").replace(/&#8220;|&#8221;|&ldquo;|&rdquo;|[“”]/gi, '"').replace(/&#\d+;|&#x[0-9a-f]+;|&\w+;/gi, ' ').replace(/\s+/g, ' ');
const PHRASE = /substantial doubt (?:exists |existed )?(about|as to|regarding|concerning|on) (our|the company's|its|the partnership's|the trust's|the registrant's|[a-z]+'s) ability to continue as a going concern/i;
const AFFIRM = /\b(raise|raises|raised|indicate|indicates|indicated|there is|there was|there exists|exists|existed|concluded that|conclusion that|believes? that|determined that)\b[^.]{0,60}substantial doubt|substantial doubt[^.]{0,120}\b(exists|existed|remains)\b/i;
const NOT = /\b(not|no|alleviat\w*|mitigat\w*|whether|evaluat\w*|assess\w*|determin(e|es|ing) the extent|extent to which|in prior (periods?|years?)|previously|in the prior (period|year)|ASU|standard|guidance|could|may|might|would|if|unless|until|in the event)\b/i;

// a negation after the phrase: "substantial doubt about its ability to continue as a going concern does not exist"
const NOT_AFTER = /going concern[^.]{0,40}\b(does not|do not|did not|no longer|has not|have not)\s+(exist|existed|apply|remain)|\b(has|have|was|were|is|are) been alleviated|\b(was|is|has been|were|are) alleviated/i;

// Revision 103 (owner, 2026-10-25; docs/loss-makers-step0-2026-10.md, section 4): the two false positives read by hand.
// (1) Resolved doubt: a sentence saying the substantial doubt has been alleviated or mitigated, affirmatively ("the actions
// taken have alleviated the substantial doubt", "completion of the merger mitigates the substantial doubt"); the standard's
// boilerplate ("management evaluates whether its plans alleviate"), plans that do not, may or will, and the conditions an
// entity intends to mitigate are not that. A 10-K with such a sentence does not state the doubt.
const RESOLVED = /\b(have|has|had)\s+(been\s+)?(alleviated|mitigated|resolved)\b|\b(alleviates|mitigates)\s+(the|this|that|such)\s+substantial doubt|substantial doubt[^.]{0,80}\b(has|have|was|were|is)\s+(been\s+)?(alleviated|mitigated|resolved)\b|substantial doubt[^.]{0,80}\bno longer exists?\b/i;
const NOT_RESOLVED = /\b(not|no longer be|whether|may|might|could|would|will|cannot|can not|if|when|unless|until|intend\w*|plans? to|in order to|to (alleviate|mitigate)|evaluat\w*|assess\w*|probable|ASU|standard|amendments?|guidance|update|requires?|required)\b/i;
export const resolvedSentence = (t) => t.split(/(?<=[.;])\s+/).find((s) => /substantial doubt/i.test(s) && RESOLVED.test(s) && !NOT_RESOLVED.test(s)) ?? null;
// (2) An earlier period's doubt: a sentence in the past tense about the doubt as of an earlier fiscal year than the 10-K's
// ("disclosed in its audited financial statements as of December 31, 2017 that ... there was substantial doubt", in the FY2018
// 10-K) is not the current doubt
const PAST_DOUBT = /\b(there was|was substantial|existed|had substantial|disclosed|reported|believed that there was)\b/i;
const earlierPeriod = (s, fiscalYear) => {
    if (!Number.isFinite(fiscalYear) || !PAST_DOUBT.test(s)) return false;
    const years = [...s.matchAll(/\b(19|20)\d\d\b/g)].map((m) => Number(m[0]));
    return years.length > 0 && years.every((y) => y < fiscalYear);
};

// The affirmative sentences of a text, with their positions (fiscalYear: the 10-K's, for the earlier-period test)
export function affirmativeSentences(t, { fiscalYear = null } = {}) {
    const out = [];
    let pos = 0;
    for (const s of t.split(/(?<=[.;])\s+/)) {
        const at = t.indexOf(s, pos); pos = at >= 0 ? at + s.length : pos;
        if (!PHRASE.test(s)) continue;
        const before = s.slice(0, s.search(PHRASE)), after = s.slice(s.search(PHRASE));
        if (AFFIRM.test(s) && !NOT.test(before) && !NOT_AFTER.test(after) && !earlierPeriod(s, fiscalYear)) out.push({ sentence: s.trim().slice(0, 400), at });
    }
    return out;
}
// the first affirmative sentence (the look-back rule); revision 103: none where the 10-K says the doubt was resolved
export const affirmative = (t, opts = {}) => (resolvedSentence(t) ? null : affirmativeSentences(t, opts)[0]?.sentence ?? null);

const SECTIONS = [
    ['auditor', "auditor's report", /report of independent registered public accounting firm/gi],
    ['notes', 'notes to the financial statements', /notes to (the )?(condensed )?(consolidated )?financial statements/gi],
    ['mdna', "management's discussion and analysis", /item\s*7\.?\s*management'?s discussion and analysis/gi],
    ['risk', 'risk factors', /item\s*1a\.?\s*risk factors/gi]
];
const RANK = { auditor: 0, notes: 1, mdna: 2, risk: 3, other: 4 };
function sectionAt(t, at) {
    let best = { key: 'other', label: 'elsewhere in the 10-K', pos: -1 };
    for (const [key, label, re] of SECTIONS) for (const m of t.matchAll(re)) if (m.index < at && m.index > best.pos) best = { key, label, pos: m.index };
    return best;
}

// The finding for one 10-K document: { checked, stated, sentence, location, section, document, accession, sentences }
export function detectGoingConcern(html, { accession = null, document = null, fiscalYear = null } = {}) {
    const t = text(html);
    if (t.length < 2000) return { checked: false, stated: false, reason: 'the 10-K document could not be read', accession, document };
    // revision 103: the doubt resolved in the same 10-K (alleviated or mitigated): not stated
    const resolved = resolvedSentence(t);
    if (resolved) return { checked: true, stated: false, resolved: resolved.trim().slice(0, 400), accession, document };
    const found = affirmativeSentences(t, { fiscalYear }).map((x) => ({ ...x, ...sectionAt(t, x.at) }));
    if (!found.length) return { checked: true, stated: false, accession, document };
    found.sort((a, b) => RANK[a.key] - RANK[b.key] || a.at - b.at);
    const best = found[0];
    return { checked: true, stated: true, sentence: best.sentence, section: best.key, location: best.label, sentences: found.length, accession, document };
}
