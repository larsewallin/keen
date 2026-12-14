// "Default wording": does an 8-K's text state that a default, acceleration or missed payment occurred? One rule for the
// look-back's E2 events (scripts/lookback/events.mjs) and the Signals panel's Item 2.04 flag (sec-fetch.js, signals.js).
// Outcome correction, owner 2026-10-21 (docs/outcome-correction-step0-2026-10.md, Building Keen "Outcome corrections"):
// a debt agreement's own terms (its list of events of default and their remedies, described when the agreement is signed)
// are not a default, and a default not yet occurred is not an event. Never scored.

export const text = (html) => String(html || '').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;|&#160;|&#xa0;/gi, ' ').replace(/&amp;/g, '&').replace(/&#8217;|&rsquo;|&#x2019;/gi, "'").replace(/&#\d+;|&\w+;/g, ' ').replace(/\s+/g, ' ');
// the Item 2.04 heading ("Triggering Events That Accelerate ...") is not a statement that anything occurred
export const withoutItem204Heading = (t) => t.replace(/triggering events? that accelerate or increase a direct financial obligation( or an obligation)? under an off-balance sheet arrangement( of a registrant)?/gi, ' ');

export const OCCURRED = /[^.]{0,160}(\bevents? of default (has|have) occurred|constitut\w* an? events? of default|(resulted in|caused|triggered|gave rise to) an? events? of default|\b(did not|failed to|elected not to|will not) (make|pay)\b[^.]{0,60}(interest|principal|payment)|not to make the (scheduled )?(interest|principal)|missed (the |a |its )?(scheduled )?(interest|principal|payment)|forbearance agreement|notice of (default|acceleration|events? of default)|declared [^.]{0,80}(immediately )?due and payable|\bin default (under|of|on)\b|default notice|reservation of rights (letter|notice)|received a reservation of rights|waiver of (the |certain )?(existing |specified )?(events? of )?defaults?)[^.]{0,160}/i;
// hypothetical, negated or change-of-control wording (the rule since the look-back baseline)
export const NOT_OCCURRED = /\b(would|will|may|could|shall|might)\b[\s,]*(be deemed to\s+)?(constitute|result|cause|trigger|give rise)|\bneither\b|\bnor\b|\bif\b[^.]{0,60}(constitute|default)|change (of|in) control|\bmerger\b|\bno (default|events? of default)|\b(has|have) not occurred|\bnot in default|\bwithout (a )?default|\bshall\b|\bwhether\b|\bregardless\b/i;
// A debt agreement's own terms (outcome correction 2026-10-21), each clause named after the construct the review found:
//   - "may / to / would be declared ... due and payable": the remedy an agreement provides (Dollar Tree 2021, Nordstrom 2021,
//     Expro 2021); "the Lender declared all amounts due" still counts
//   - "if any of them occurs", "sets forth / provides for (certain) events of default", "each of the following constitutes",
//     "upon the happening of any of the following", "(an event of) default means", "for purposes of", "so long as ... in
//     default": an agreement's list of events of default (Crown Media 2015, Nutralife 2019); "under each of the following
//     debt instruments" (a list of the accelerated debt) still counts
//   - "if the Company fails / failed to ...": a condition (a debtor-in-possession loan's terms)
export const AGREEMENT_TERMS = /\b(may|to|would|could|might|will|shall) be declared\b|\bif any of them occurs?\b|\b(sets? forth|provides? for|contains?|includes?) (certain |customary |the following |specified )?events? of default\b|\beach of the following (constitutes?|shall constitute|is an?|are)\b|\bupon the (happening|occurrence) of any of the following\b|\b(events? of )?default means\b|\bfor (the )?purposes? of\b|\bso long as\b[^.]{0,40}\bin default\b|\bif (the company|we|it|the borrower|the issuer|the partnership) (fails?|failed|does not|did not)\b/i;
// A default not yet occurred (outcome correction 2026-10-21): "may / would be considered in default", "once a notice of
// default is received", "has not received a notice of default" (Rivulet 2021), "an event of default ... would occur" (New
// Source 2015: a hard event is one that happened; a later actual default or filing counts on its own)
export const NOT_YET = /\b(once|when|after|if) (a |any )?notice of (default|acceleration|events? of default) (is|has been) (received|given|delivered)\b|\b(has|have) not (yet )?received (a |any )?notice of (default|events? of default)\b|\b(may|would|could|might) be considered (to be )?in default\b|\bevents? of default\b[^.]{0,80}\bwould occur\b/i;

// A passage that also states a default (was in default, is now in default, a demand made, a notice received) is not an agreement's own
// terms, even when it quotes them ("the Notes provide that the Company shall be in default if it fails to comply ... and
// that based upon the foregoing the Company was now in default", High Performance Beverages 2014)
export const STATED = /\b(was|were|has been|have been) (now |currently |already )?in default\b|\b(is|are) (now|currently|already) in default\b|\bdemand (was|has been) made\b|\breceived (a |an |written )?(notice|letter|correspondence)\b/i;
const terms = (x) => AGREEMENT_TERMS.test(x[0]) && !STATED.test(x[0]);
const passages = (body) => [...String(body || '').matchAll(new RegExp(OCCURRED.source, 'gi'))];
// the first passage stating that a default occurred (outcomes version 2, in use from 2026-10-21)
export const defaultSentence = (body) => passages(body).find((x) => !NOT_OCCURRED.test(x[0]) && !terms(x) && !NOT_YET.test(x[0]));
// the rule of outcomes version 1 (the look-back baseline to 2026-10-21), kept so the earlier events reproduce
export const defaultSentenceV1 = (body) => passages(body).find((x) => !NOT_OCCURRED.test(x[0]));

// The Item 2.04 flag (Signals panel): an 8-K Item 2.04 is a triggering event unless its only default wording is an
// agreement's own terms (owner, 2026-10-21). Text not read, or no default wording at all (a redemption, a merger trigger):
// the item counts, as before. { read, agreementTermsOnly, sentence }
export function classify204(html) {
    const body = withoutItem204Heading(text(html));
    if (body.trim().length < 200) return { read: false, agreementTermsOnly: false, sentence: null };
    // every passage of default wording, negated or hypothetical ones included (a stated missed payment that the negation
    // test sets aside, "did not make the payments ... and neither of those", still keeps the trigger)
    const all = passages(body);
    const kept = all.find((x) => !terms(x));
    return { read: true, agreementTermsOnly: all.length > 0 && !kept, sentence: (kept || all[0])?.[0].trim().slice(0, 300) ?? null };
}
