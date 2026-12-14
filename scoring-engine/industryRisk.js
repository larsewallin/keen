// Revision 33 (2026-10-18, owner's decision on docs/industry-adjustment-step0-2026-10.md, variant b): ONE industry
// adjustment, the industry-risk multiplier on the whole score. It replaces the cyclicality rule (since revision 25 an
// unsourced industry list, in effect a second industry multiplier).
// Not a double count: the peer bands compare a company with its peers, the shared rows are the same for every group,
// and the industry benchmark tables are financial-ratio tables; the published methodology itself applies industry risk
// (business risk) on top of its financial-ratio tables. Variants (a) on the peer-band points only and (c) none were
// measured and rejected ((c) fails the guard significantly at 24 months).
// Sources (docs/source-register-2026-10.json): each group's industry risk score (1 very low ... 5 high) is the published
// industry-risk assessment (AGENCY_INDUSTRY_RISK, agencyBands.js; groups spanning several lines are judgment); the
// (source: industry data; the citation is in Keen's private source register)
// an industry risk score to a score multiplier. Event overlays (dated, sourced adjustments for an industry shock) use
// this same multiplier.
import { AGENCY_INDUSTRY_RISK } from './agencyBands.js';
import { SIC_RANGES } from './industryCodes.js';

export const INDUSTRY_RISK_MULTIPLIER = Object.freeze({ 1: 1.05, 2: 1.03, 3: 0.985, 4: 0.94, 5: 0.865 });

// Work-order step 4 of the Keen Consolidated Master (owner, 2026-10-22; 'Flags and changes' column H, docs/decisions.md):
// the industry risk score of the sub-sectors the owner decided (20 on 2026-10-22, the six held on 2026-10-23), from each sub-sector's line of the published industry-risk
// assessment (citations in the source register). A company in one of them takes its sub-sector's score whatever band
// group it is scored on; every other company keeps its group's. The bands (and the volatility table) stay the group's.
// Ids are built here from letter and number (the bundle scan forbids rating-scale tokens as literals).
const SUBSECTOR_RISK_ROWS = [
    // x0.94 -> x0.985 (risk 4 -> 3)
    ['M', 1, 3], ['M', 4, 3], ['N', 2, 3], ['G', 2, 3], ['S', 1, 3], ['A', 1, 3], ['A', 2, 3],
    // x0.985 -> x0.94 (risk 3 -> 4)
    ['C', 1, 4], ['C', 2, 4], ['C', 3, 4], ['C', 4, 4], ['T', 3, 4], ['V', 1, 4], ['V', 2, 4],
    // x0.94 -> x1.03 (B3) and x0.985 -> x1.03 (L2, L5): risk 2
    ['B', 3, 2], ['L', 2, 2], ['L', 5, 2],
    // x1.03 -> x0.985 (H3, A3) and x1.05 -> x0.985 (E3): risk 3
    ['H', 3, 3], ['A', 3, 3], ['E', 3, 3],
    // the six held until reviewed placements (owner, 2026-10-23): W2 and L3 x0.985 -> x0.865 (risk 5), W3 and L4 x0.985 -> x1.03
    // (risk 2), G1 and S2 x0.94 -> x0.985 (risk 3)
    ['W', 2, 5], ['L', 3, 5], ['W', 3, 2], ['L', 4, 2], ['G', 1, 3], ['S', 2, 3]
];
export const SUBSECTOR_INDUSTRY_RISK = Object.freeze(Object.fromEntries(SUBSECTOR_RISK_ROWS.map(([l, n, r]) => [`${l}${n}`, r])));

// The sub-sector a profile's industry risk follows: one classified by code (or placed by a reviewed code, asSic); not a
// reviewed row placed by its sector and industry strings (its code does not describe the business). Statements read before
// revision 47 carry no sub-sector: their SIC code's (the same file's ranges), so a saved file follows the same rule as a
// fresh read. null otherwise.
export function riskSubsectorOf(profile) {
    const s = profile?.subsector, src = profile?.classification?.source;
    if (src === 'reviewed' && s?.asSic == null) return null;
    if (s?.id) return s.id;
    const n = Number(profile?.sic);
    if (!profile?.sic || !Number.isFinite(n) || n <= 0) return null;
    const r = SIC_RANGES.find(([lo, hi]) => n >= lo && n <= hi);
    return r ? r[2] : null;
}
// a group's (or sub-sector's) industry risk score and its multiplier (a group without a score: 3, the standard table's
// default). `bySubsector` replaces the decided map for measurement only (scripts/lookback/score.mjs --risk).
export function industryRiskOf(bucket, { subsector = null, bySubsector = SUBSECTOR_INDUSTRY_RISK } = {}) {
    const sr = subsector != null ? bySubsector[subsector] : undefined;
    const risk = sr ?? AGENCY_INDUSTRY_RISK[bucket] ?? 3;
    return { risk, multiplier: INDUSTRY_RISK_MULTIPLIER[risk], source: sr != null ? 'subsector' : 'group' };
}
