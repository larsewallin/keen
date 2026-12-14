// PROVISIONAL classification from the SEC SIC code (submissions API) into the engine's sector / industry
// vocabulary (the FMP-style strings detectIndustry / detectUtilityType read). Used only for tickers outside
// the reviewed override table (data-exceptions.js CLASSIFICATION, the calibration tickers). SIC is coarse (Known gaps):
// 4911 "Electric Services" covers regulated utilities and merchant generators alike; HELE (3634), SPB (3690)
// and CENT (5190) land in Industrials although Consumer fits. The stamp says "classified by SIC nnnn".
// Each rule: [low, high, sector, industry] on the 4-digit SIC code, first match wins.
import { SUBSECTORS, NAICS_PREFIXES } from '../scoring-engine/industryCodes.js';
import { subsectorOf } from '../scoring-engine/classification.js';

const RULES = [
    [1311, 1389, 'Energy', 'Oil & Gas Exploration & Production'],
    [1000, 1499, 'Basic Materials', 'Industrial Materials'],
    [1520, 1531, 'Consumer Cyclical', 'Residential Construction'],
    [1540, 1799, 'Industrials', 'Engineering & Construction'],
    [2000, 2099, 'Consumer Defensive', 'Packaged Foods'],
    [2400, 2499, 'Basic Materials', 'Paper, Lumber & Forest Products'],
    [2600, 2699, 'Basic Materials', 'Paper, Lumber & Forest Products'],
    [2833, 2836, 'Healthcare', 'Drug Manufacturers - General'],
    [2840, 2844, 'Consumer Defensive', 'Household & Personal Products'],
    [2800, 2899, 'Basic Materials', 'Chemicals'],
    [2911, 2911, 'Energy', 'Oil & Gas Integrated'],
    [3310, 3399, 'Basic Materials', 'Steel'],
    [3570, 3579, 'Technology', 'Computer Hardware'],
    [3660, 3669, 'Technology', 'Communication Equipment'],
    [3670, 3679, 'Technology', 'Semiconductors'],
    [3711, 3711, 'Consumer Cyclical', 'Auto - Manufacturers'],
    [3714, 3714, 'Consumer Cyclical', 'Auto - Parts'],
    [3720, 3728, 'Industrials', 'Aerospace & Defense'],
    [3760, 3769, 'Industrials', 'Aerospace & Defense'],
    [3812, 3812, 'Industrials', 'Aerospace & Defense'],
    [3841, 3851, 'Healthcare', 'Medical - Devices'],
    // 2026-10-19 (owner's decision; docs/classification-apparel-footwear-2026-10.md): apparel and footwear are branded
    // consumer nondurables (NKE, VFC, PVH, RL, LULU, DECK, CROX), not machinery: Consumer, before the catch-all row
    [2300, 2399, 'Consumer Defensive', 'Apparel - Manufacturers'],
    [3020, 3021, 'Consumer Defensive', 'Apparel - Footwear & Accessories'],
    [3140, 3149, 'Consumer Defensive', 'Apparel - Footwear & Accessories'],
    [2000, 3999, 'Industrials', 'Industrial - Machinery'],
    [4512, 4512, 'Industrials', 'Airlines, Airports & Air Services'],
    [4000, 4799, 'Industrials', 'Integrated Freight & Logistics'],
    [4800, 4899, 'Communication Services', 'Telecommunications Services'],
    [4911, 4911, 'Utilities', 'Regulated Electric'],
    [4920, 4924, 'Utilities', 'Regulated Gas'],
    [4930, 4932, 'Utilities', 'Diversified Utilities'],
    [4941, 4941, 'Utilities', 'Regulated Water'],
    [4991, 4991, 'Utilities', 'Independent Power Producers'],
    [5300, 5399, 'Consumer Cyclical', 'Specialty Retail'],   // general merchandise / variety / department stores -> Retail (FIVE, BURL)
    [5411, 5499, 'Consumer Defensive', 'Grocery Stores'],
    [5812, 5813, 'Consumer Cyclical', 'Restaurants'],
    [5810, 5810, 'Consumer Cyclical', 'Restaurants'],
    [5000, 5199, 'Industrials', 'Industrial - Distribution'],
    [5200, 5999, 'Consumer Cyclical', 'Specialty Retail'],
    [6324, 6324, 'Healthcare', 'Medical - Healthcare Plans'],
    [6000, 6499, 'Financial Services', 'Financial - Diversified'],
    [6500, 6799, 'Real Estate', 'Real Estate - Diversified'],
    [7370, 7379, 'Technology', 'Software - Application'],
    [8000, 8099, 'Healthcare', 'Medical - Care Facilities'],
    // revision 19 (2026-10-15): business services have business-model bands from data (scoring-engine/dataBands.js);
    // after 7370-7379 (software, Technology) above, so those keep their bucket
    [7300, 7399, 'Industrials', 'Specialty Business Services'],
    [8100, 8199, 'Industrials', 'Specialty Business Services'],
    [8700, 8799, 'Industrials', 'Specialty Business Services']
];

// Industries with no bands yet (decision 2026-10-14: no stopgap mapping; the benchmark engine builds them first):
// the company is scored on the bucket it lands in today, and the Score page says so. Display only: the bucket and
// the score do not change. Unmapped services SIC codes fall to the engine's fallback, Manufacturing. Since revision 19
// wholesale (5000-5199) and business services (7300-7399 except software, 8100-8199, 8700-8799) have their own bands.
const INTERIM = [
    [7000, 8999, 'Services'],
    [100, 999, 'Agricultural services']
];
const interimOf = (n) => { const r = INTERIM.find(([lo, hi]) => n >= lo && n <= hi); return r ? { industry: r[2], note: 'interim; no bands yet for this industry' } : null; };

export function classifyFromSic(sic) {
    const n = Number(sic);
    if (!Number.isFinite(n) || n <= 0) return { sector: null, industry: null, classification: { source: 'none', label: 'no SIC code', note: 'no SIC code' } };
    const r = RULES.find(([lo, hi]) => n >= lo && n <= hi);
    // interim only where no dedicated bucket exists: an unmapped SIC code; mapped services such as software
    // (7370-7379), healthcare (8000-8099) and, since revision 19, business services and wholesale have their buckets
    const interim = !r ? interimOf(n) : null;
    if (!r) return { sector: null, industry: null, classification: { source: `SIC ${n}`, label: `SIC ${n} not mapped`, note: 'no mapping for this SIC code', ...(interim ? { interim } : {}) } };
    return { sector: r[2], industry: r[3], classification: { source: `SIC ${n}`, label: `classified by SIC ${n}`, provisional: true, ...(interim ? { interim } : {}) } };
}

// Revision 47: the upload picker's sub-sectors, from the code file (one per sub-sector, scored or refused, with its NAICS
// 2022 prefixes); a refused one carries its reason.
export const SUBSECTOR_CHOICES = Object.freeze(Object.values(SUBSECTORS).map((s) => Object.freeze({ id: s.id, label: `${s.name} (${s.industry})`, industry: s.industry,
    naics: Object.entries(NAICS_PREFIXES).filter(([, id]) => id === s.id).map(([p]) => p), ...(s.status === 'refused' ? { refused: s.reason } : {}) })));

// Revision 47: the legacy choices whose group the Master excludes (owner, 2026-10-22), refused on the upload path with the
// SEC path's reason
export const LEGACY_REFUSED = Object.freeze({ 'Financial - Diversified': 'financial institution', 'Real Estate - Diversified': 'real estate', 'Medical - Healthcare Plans': 'not scored for now' });

// Industry choices for uploads (template version 2; the legacy list) (Workstream 3 release 1, owner 2026-10-21, question 5): one entry per (sector, industry) row
// of RULES, so a choice lands in the same bucket, multiplier and bands as an SEC company with that SIC; plus the interim
// rows (no bands yet: the engine's fallback, as for an unmapped SIC code) and banks, which are refused. No AI suggestion;
// NAICS later. An optional 4-digit SIC code is read by classifyFromSic instead.
const slug = (s) => String(s).toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
export const BANK_CHOICE = 'bank';
export const INDUSTRY_CHOICES = Object.freeze([
    ...[...new Map(RULES.map(([, , sector, industry]) => [`${sector}|${industry}`, { sector, industry }])).values()]
        .map(({ sector, industry }) => Object.freeze({ id: slug(industry), sector, industry, label: industry })),
    ...INTERIM.map(([, , name]) => Object.freeze({ id: slug(name), sector: null, industry: null, label: `${name} (no bands yet)`, interim: true })),
    Object.freeze({ id: BANK_CHOICE, sector: null, industry: null, label: 'Bank, savings institution or credit union', refused: 'bank' })
]);
// The classification of a user's choice ({ choice } or { sic }), stamped as chosen by the user; null for an unknown choice
export function classifyFromChoice({ choice = null, sic = null, naics = null } = {}, by = 'the user') {
    // revision 47: a sub-sector chosen from the list, or a NAICS 2022 code, classified by the code file (scoring-engine/
    // classification.js); the legacy choices below stay for template version 2
    if (choice != null && SUBSECTORS[choice]) {
        const sub = subsectorOf({ choice });
        return { sector: null, industry: null, subsector: sub, classification: { source: 'user', label: `chosen by ${by}: ${sub.name} (${sub.id})`, choice } };
    }
    if (naics != null && String(naics).trim() !== '') {
        const sub = subsectorOf({ naics });
        return { sector: null, industry: null, subsector: sub, classification: { source: 'user', label: `chosen by ${by}: NAICS ${String(naics).trim()}${sub ? `, ${sub.name} (${sub.id})` : ''}`, naics: String(naics).trim() } };
    }
    if (sic != null && String(sic).trim() !== '') {
        const c = classifyFromSic(sic);
        return { ...c, subsector: subsectorOf({ sic }), classification: { ...c.classification, source: `user: SIC ${Number(sic)}`, label: `chosen by ${by}: SIC ${Number(sic)}` } };
    }
    const ch = INDUSTRY_CHOICES.find((x) => x.id === choice);
    if (!ch) return null;
    return { sector: ch.sector, industry: ch.industry, classification: { source: 'user', label: `chosen by ${by}: ${ch.label}`, choice: ch.id, ...(ch.interim ? { interim: { industry: ch.label, note: 'interim; no bands yet for this industry' } } : {}), ...(ch.refused ? { refused: ch.refused } : {}) } };
}
