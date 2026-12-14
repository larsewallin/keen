// Undrawn credit lines the 10-K tags (owner, 2026-10-26; docs/walkthrough-step0-2026-10.md, item 1): read from the filing's
// XBRL instance, dimensional facts included (companyfacts drops the per-facility facts most large companies file). Shown on
// the Adjustments tab as a prompt for the committed-lines entry, prefilled; never scored without that entry (the 12-month
// coverage reads only balance.undrawnCommittedFacilities, the user's entry). Outside the statements fingerprint.
//
// The rule: LineOfCreditFacilityRemainingBorrowingCapacity at the fiscal year-end; the facts with the fewest dimensions (a
// total, not its parts: Walmart files its $15.0B domestic lines and the $5.0B and $10.0B facilities under them), distinct
// values summed; less commercial paper outstanding (bank lines usually back it); not shown above half of total assets or
// above twice revenue (scale errors; judgment). The tag does not say whether a line is committed: the user confirms it.
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
export const CREDIT_LINE_RULES = Object.freeze({ tag: 'LineOfCreditFacilityRemainingBorrowingCapacity', maxShareOfAssets: 0.5, maxTimesRevenue: 2 });

// the instance's contexts: id -> { instant, dims }
function contextsOf(xml) {
    const out = {};
    for (const m of xml.matchAll(/<(?:xbrli:)?context\b[^>]*\bid="([^"]+)"[^>]*>([\s\S]*?)<\/(?:xbrli:)?context>/g)) {
        const dims = [...m[2].matchAll(/<xbrldi:explicitMember[^>]*dimension="([^"]+)"[^>]*>([^<]+)<\/xbrldi:explicitMember>/g)].map((d) => `${d[1]}=${d[2].trim()}`);
        const typed = (m[2].match(/<xbrldi:typedMember\b/g) || []).length;
        out[m[1]] = { instant: m[2].match(/<(?:xbrli:)?instant>\s*([^<\s]+)\s*</)?.[1] ?? null, dims: dims.length + typed, key: dims.sort().join('|') + (typed ? `|typed${typed}` : '') };
    }
    return out;
}
// the us-gaap facts of one element at a date: [{ value, dims, key }]
function factsAt(xml, ctx, element, end) {
    const re = new RegExp(`<us-gaap:${element}\\b([^>]*)>\\s*([^<]*?)\\s*</us-gaap:${element}>`, 'g');
    const out = [];
    for (const m of xml.matchAll(re)) {
        const c = ctx[m[1].match(/contextRef="([^"]+)"/)?.[1]];
        if (!c || c.instant !== end || /xsi:nil="true"/.test(m[1])) continue;
        const v = Number(m[2]);
        if (isNum(v)) out.push({ value: v, dims: c.dims, key: c.key });
    }
    return out;
}

// { value, remaining, commercialPaper, facilities } when read and plausible, else { value: null, why }
export function undrawnFromInstance(xml, { end, totalAssets = null, revenue = null } = {}) {
    if (typeof xml !== 'string' || !end) return { value: null, why: 'no instance' };
    const ctx = contextsOf(xml);
    const rem = factsAt(xml, ctx, CREDIT_LINE_RULES.tag, end);
    if (!rem.length) return { value: null, why: 'not tagged' };
    const minDims = Math.min(...rem.map((f) => f.dims));
    const top = [...new Map(rem.filter((f) => f.dims === minDims).map((f) => [f.key, f.value])).values()];
    const remaining = top.reduce((a, v) => a + v, 0);
    if (!(remaining > 0)) return { value: null, why: 'none undrawn' };
    if (isNum(totalAssets) && totalAssets > 0 && remaining > CREDIT_LINE_RULES.maxShareOfAssets * totalAssets) return { value: null, why: 'above half of total assets' };
    if (isNum(revenue) && revenue > 0 && remaining > CREDIT_LINE_RULES.maxTimesRevenue * revenue) return { value: null, why: 'above twice revenue' };
    const cps = [...new Set(factsAt(xml, ctx, 'CommercialPaper', end).filter((f) => f.dims === 0).map((f) => f.value))];
    const commercialPaper = cps.length === 1 && cps[0] > 0 ? cps[0] : 0;
    const value = Math.max(0, remaining - commercialPaper);
    if (!(value > 0)) return { value: null, why: 'all backing commercial paper' };
    return { value, remaining, commercialPaper, facilities: top.length };
}

// The instance file of a filing from its EDGAR index (index.json): the inline-XBRL instance (*_htm.xml), else a lone
// .xml that is not a linkbase or the filing summary
export function instanceFileOf(index) {
    const names = (index?.directory?.item || []).map((x) => x.name);
    return names.find((n) => /_htm\.xml$/i.test(n)) ?? names.find((n) => /\.xml$/i.test(n) && !/FilingSummary|_(cal|def|lab|pre)\.xml$/i.test(n)) ?? null;
}
