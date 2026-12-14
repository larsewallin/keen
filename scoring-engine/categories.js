// Fixed category maxes (sum to 100) and the per-category capping safeguard.

// Revision 18 (2026-10-15): Receivables (10) left the score (both its ratios had no signal on the look-back:
// AUC about 0.52, docs/receivables-revision-18-2026-10.md); its points went to the other five categories pro rata
// (x 100/90), rounded to whole points per category: 44.4 / 33.3 / 11.1 / 5.6 / 5.6 -> 44 / 33 / 11 / 6 / 6.
// Receivable days (DSO) stay on the page as information, with no points.
// Revision 20 (2026-10-15): the cash conversion cycle left Liquidity (its points had no signal on the look-back, AUC
// 0.50; its raw value pointed the wrong way, 0.38, docs/ccc-profitability-step0-2026-10.md); its 8.8 points went to
// Liquidity's other five ratios pro rata (x 1.25), so Liquidity stays 44. The CCC is shown as information, no points.
// Revision 21 (2026-10-15, the category-weights review, docs/weights-review-step0-2026-10.md): category maxes unchanged;
// asset turnover and inventory turnover (no signal out of sample) and net debt / EBITDA (a duplicate of debt / EBITDA,
// Spearman 0.95) became information; their points went to the strongest ratios of the same category: gross margin 3,
// net margin 4, ROA 4; liabilities / assets 4.4 -> 7.7.
// Revision 29 (2026-10-17, docs/leverage-step0-2026-10.md section 7, docs/leverage-24m-step0-2026-10.md): debt / EBITDA
// +4.4 points taken from Liquidity (its five ratios x 0.9): Liquidity 44 -> 39.6, Financial strength 33 -> 37.4.
// Revision 36 (2026-10-19, owner's decision, Draft B; docs/earned-scores-step0-2026-10.md): Scale 6 -> 10 on seven
// revenue steps; the other categories scaled to the remaining 90 (two decimals, summing to 100): Liquidity 39.6 -> 37.92,
// Financial strength 37.4 -> 35.81, Profitability 11 -> 10.53, Stability 6 -> 5.74; their ratios pro rata (REV36).
// Revision 99 (owner, 2026-10-25; docs/benchmark-levels-step0-2026-10.md, V5): ROE and the operating margin move from
// Financial strength to Profitability with their points (revision 36's 1.91 and 0.96 of 37.4, scaled to 35.81): Financial
// strength 35.81 -> 33.06, Profitability 10.53 -> 13.28 (shown to two decimals; the total stays 100). A sub-sector with its
// own points (industryPoints.js) has its own category maxes: each category's max is the sum of its ratios' points.
const MOVED_TO_PROFITABILITY = (1.91 + 0.96) * 35.81 / 37.4;
export const CATEGORY_MAX = Object.freeze({
    liquidity: 37.92,
    financialStrength: 35.81 - MOVED_TO_PROFITABILITY,
    profitability: 10.53 + MOVED_TO_PROFITABILITY,
    scale: 10,
    stability: 5.74
});
// revision 36: each category's ratios keep their shares, scaled from the revision 29 maxes to the new ones
const REV36 = { liquidity: 37.92 / 39.6, financialStrength: 35.81 / 37.4, profitability: 10.53 / 11, stability: 5.74 / 6 };

// The total max score, computed from the category maxes (never hardcoded) so any drift in a
// category max shows up here and in the tests. Invariant: always 100.
// The scored ratios in each category (Scale is a revenue band, not a ratio).
export const CATEGORY_RATIOS = Object.freeze({
    // Revision 11: cash ratio, DSO, DIO and DPO left the score (DSO / DIO / DPO stay computed as the CCC's
    // components); Debt/Equity was replaced by liabilities/assets. Revision 20: the CCC is information, no points
    // (result.information.cashConversionCycle, with DSO / DIO / DPO as its components).
    liquidity: ['liquidityCoverage', 'operatingCFRatio', 'cashToAssets', 'currentRatio', 'quickRatio'],
    // Revision 21: net debt / EBITDA, asset turnover and inventory turnover are information (result.information).
    // Revision 99 (V5): ROE and the operating margin are profitability measures; they move to Profitability with their points.
    financialStrength: ['debtToEBITDA', 'ebitdaToInterest', 'fcfToDebt', 'liabilitiesToAssets'],
    // Revision 115 (owner, 2026-10-27; the simplification review): ROE, the operating margin and working capital / assets left
    // the score (information, no points); their points went to the rest of their category pro rata (foldRetired115).
    profitability: ['grossMargin', 'netMargin', 'roa'],
    stability: ['retainedEarningsToAssets']
});
// Revision 115: the ratios that left the score, and a points table with their points moved pro rata to the rest of their
// category (Profitability: gross margin, net margin and ROA; Stability: retained earnings / assets), so every category keeps
// its maximum. Applied to the default points below and to every sub-sector's points (industryPoints.js).
export const RETIRED_115 = Object.freeze({ profitability: Object.freeze(['roe', 'operatingMargin']), stability: Object.freeze(['workingCapitalToAssets']) });
export function foldRetired115(points) {
    const out = { ...points };
    for (const [cat, gone] of Object.entries(RETIRED_115)) {
        const keep = CATEGORY_RATIOS[cat], moved = gone.reduce((t, k) => t + (out[k] || 0), 0), base = keep.reduce((t, k) => t + (out[k] || 0), 0);
        for (const k of keep) out[k] = (out[k] || 0) + (base > 0 ? moved * (out[k] || 0) / base : moved / keep.length);
        for (const k of gone) delete out[k];
    }
    return out;
}

// Points per scored ratio. Within each category they add up to its max (categories.test.js).
// calculateFullScore reads these; the About page reads the same object. Revision 18: the revision 11 points within
// each category scaled to the new category max (liquidity, financial strength and profitability x 1.1,
// stability x 1.2), so the shares within a category are unchanged. Revision 20: Liquidity's five remaining ratios x 1.25
// (the CCC's 8.8 points pro rata). Revision 25 (2026-10-17, score review step 2): liabilities / assets weighs 11 of
// Financial strength's 33 (was 7.7); the other five ratios keep their shares of the remaining 22 (x 22 / 25.3, about
// 0.87): debt / EBITDA 7.65, EBITDA / interest and FCF / debt 5.74, ROE 1.91, operating margin 0.96. Balance-sheet
// leverage carried information the score lacked (Ohlson's liabilities / assets term, docs/score-review-2026-10.md).
const FS_REST = (r) => r * 22 / 25.3;
// Revision 29: Liquidity's ratios x 0.9 (13.75 / 11 / 6.875 / 6.875 / 5.5 -> 12.375 / 9.9 / 6.1875 / 6.1875 / 4.95) and
// debt / EBITDA 7.65 -> 12.05 (+4.4); the other Financial strength ratios unchanged.
// Revision 36: every ratio x its category's REV36 factor (coverage 12.375 -> 11.85, debt / EBITDA 12.05 -> 11.538, ...).
const L = REV36.liquidity, F = REV36.financialStrength, P = REV36.profitability, S = REV36.stability;
export const RATIO_MAX_POINTS = Object.freeze(foldRetired115({
    liquidityCoverage: 12.375 * L, operatingCFRatio: 9.9 * L, cashToAssets: 6.1875 * L, currentRatio: 6.1875 * L, quickRatio: 4.95 * L,
    debtToEBITDA: 12.05 * F, ebitdaToInterest: 5.74 * F, fcfToDebt: 5.74 * F, liabilitiesToAssets: 11 * F, roe: 1.91 * F, operatingMargin: 0.96 * F,
    grossMargin: 3 * P, netMargin: 4 * P, roa: 4 * P,
    retainedEarningsToAssets: 3.6 * S, workingCapitalToAssets: 2.4 * S
}));

// rounded to 1e-9: revision 99's Financial strength and Profitability maxes are not two-decimal values, and their float sum
// would read 99.99999999999999
export const totalOf = (maxes) => Math.round(Object.values(maxes).reduce((sum, m) => sum + m, 0) * 1e9) / 1e9;
export const MAX_TOTAL = totalOf(CATEGORY_MAX);
// Revision 99: a points table's category maxes (each category's ratios' points, Scale's fixed max); for the default points
// these are CATEGORY_MAX. `extra`: { ratio: { category, points } } scored outside CATEGORY_RATIOS (industryPoints.js).
// a category's max from its ratios' points summed: CATEGORY_MAX's value itself where the sum equals it but for float noise
export const categoryMaxOf = (cat, sum) => (Math.abs(sum - CATEGORY_MAX[cat]) < 1e-9 ? CATEGORY_MAX[cat] : sum);
export function categoryMaxesOf(points, extra = {}) {
    const out = {};
    for (const [cat, keys] of Object.entries(CATEGORY_RATIOS)) out[cat] = categoryMaxOf(cat, keys.reduce((t, k) => t + (points[k] || 0), 0) + Object.values(extra).filter((x) => x.category === cat).reduce((t, x) => t + x.points, 0));
    out.scale = CATEGORY_MAX.scale;
    return out;
}

// Sums a category's ratio points and caps the total at the category's fixed max.
// Guards against several ratios derived from the same underlying fact (e.g. an EBITDA
// add-back moving every EBITDA-based ratio at once) pushing a category past its max.
// rawSum is the uncapped sum; cappedPoints is what counts toward the score.
export function capCategory(pointsList, maxPoints) {
    const rawSum = pointsList.reduce((sum, p) => sum + p, 0);
    const cappedPoints = Math.min(rawSum, maxPoints);
    return { rawSum, cappedPoints, maxPoints, capped: rawSum > maxPoints + 1e-9 };   // tolerance: one-decimal points (revision 18)
}

// A category from its ratios: entries [{ points, maxPoints, applicable }]. Not-applicable ratios are
// excluded and their points reweighted across the applicable ones, pro rata to maxPoints, so the
// category max is unchanged; then capped at the max. reweight = max / applicable max (1 when every
// ratio applies, in which case this equals capCategory).
export function scoreCategory(entries, maxPoints) {
    const applicableMax = entries.filter((e) => e.applicable).reduce((sum, e) => sum + e.maxPoints, 0);
    // revision 99: a max summed from the ratios' points can differ from CATEGORY_MAX's value by float noise; that is no reweight
    const r0 = applicableMax > 0 ? maxPoints / applicableMax : 0, reweight = Math.abs(r0 - 1) < 1e-12 ? 1 : r0;
    const scored = entries.filter((e) => e.applicable).reduce((sum, e) => sum + e.points, 0);
    const base = capCategory([reweight === 1 ? scored : scored * reweight], maxPoints);
    return { ...base, reweight, notApplicableMax: entries.reduce((sum, e) => sum + e.maxPoints, 0) - applicableMax };
}

// SCALE: discrete step function on revenue from the latest annual income statement
// (latest fiscal year, not a rolling twelve months). Deliberately NOT scoreRatio()
// (no interpolation) and NO market-cap fallback. Missing/null/zero/non-finite revenue
// scores 0 with missing: true so the UI can render "missing" rather than a value.
// Revision 18: the revision 11 steps 1-5 scaled to the category max of 6 (x 1.2). Revision 36 (Draft B): seven steps
// of 10; the cut-offs from $500M up are boundaries of the published sector scorecards' revenue grades, $25M and $100M
// are judgment (source register).
export const SCALE_BANDS = Object.freeze([
    { min: 25e9, points: 10 },
    { min: 10e9, points: 8.5 },
    { min: 2e9, points: 7 },
    { min: 500e6, points: 5 },
    { min: 100e6, points: 3.5 },
    { min: 25e6, points: 2 },
    { min: -Infinity, points: 1 }
]);

export function scoreScale(revenue) {
    const maxPoints = CATEGORY_MAX.scale;
    if (revenue == null || !Number.isFinite(revenue) || revenue === 0) {
        return { value: null, score: 0, maxPoints, missing: true };
    }
    const band = SCALE_BANDS.find((b) => revenue >= b.min);
    return { value: revenue, score: band.points, maxPoints, missing: false };
}
