// Revision 31 (2026-10-18, owner's decisions on #73 and on the sector methodologies; docs/agency-cells-revision-31-2026-10.md):
// the industry benchmark rows, the bands of every ratio a published credit methodology grades, each read from its
// document. This file holds the numbers only: the citations (methodology, date, page, the scorecard's name for each
// measure) are in scripts/lookback/agency-citations.mjs and the source register (docs/source-register-2026-10.json), so no
// agency name reaches the public bundle (owner, 2026-10-18; scripts/bundle.test.js). The app calls these rows "industry
// benchmark".
//   1. The group's current sector scorecard (AGENCY_GRIDS), for each Keen ratio it grades (debt / EBITDA, EBITDA /
//      interest, FCF / debt, the operating margin as EBIT or EBITA margin, restaurants' ROA). Band points: four consecutive
//      boundaries between its rating levels (the register records which).
//   2. Otherwise the cash-flow and leverage tables by volatility (AGENCY_TABLES: standard / medial / low) for debt / EBITDA,
//      EBITDA / interest and FCF / debt, the table selected by the industry risk the methodology assigns
//      (AGENCY_INDUSTRY_RISK: 1 low, 2 medial, 3 or more standard).
// The rating equivalence of the points, and the industry risk of groups spanning several lines, are judgment, recorded in
// the register. The 12-month liquidity coverage keeps its shared descriptors (unchanged).
// Interest cover: Keen scores EBITDA / interest. Six groups' scorecards grade EBIT or EBITA / interest instead
// (`ebitInterest`); there the interest-cover row is the volatility table's. EBIT / interest on those grids
// (AGENCY_INTEREST_BASIS_FROM_GRID on) failed the guard at 12 and 24 months (docs/agency-cells-revision-31-2026-10.md,
// section 4), so it stays off.
// Interest cover of 0 or less scores 0 (calculateScore.js): the grids put some groups' fade-out floor below 0.
// Debt / EBITDA one notch stricter (owner, 2026-10-22, the band review's variant A; docs/band-review-step0-2026-10.md):
// on a sector scorecard excellent / good / fair / poor are its Aa / A, A / Baa, Baa / Ba and Ba / B boundaries (each read
// from the scorecard's Debt / EBITDA row); on the volatility tables the minimal / modest, modest / intermediate,
// intermediate / significant and significant / aggressive boundaries. The tables' first boundary (standard 1.5x, medial
// 1.75x, low 2x) is not checked against the methodology document (not in the workspace): judgment in the register.
// Managed care keeps its row (its scorecard's scale is an image in the document, not read). The other graded ratios keep
// the A / Baa scale.
// Revision 99 (owner, 2026-10-25; docs/benchmark-levels-step0-2026-10.md, V6): on a sector scorecard debt / EBITDA's
// excellent point is the Aaa / Aa boundary (the lower end of the scorecard's Aa range: 0.5x on most, 0.75x consumer packaged
// goods, 1x restaurants); good, fair and poor stay Aa / A to Ba / B's next three. The volatility tables (whose first grade is
// minimal) and managed care are unchanged.
const row = ([excellent, good, fair, poor]) => Object.freeze({ excellent, good, fair, poor });
export const AGENCY_TABLES = Object.freeze({
    standard: Object.freeze({ debtToEBITDA: row([1.5, 2, 3, 4]), ebitdaToInterest: row([10, 6, 3, 2]), fcfToDebt: row([0.25, 0.15, 0.10, 0.05]) }),
    medial: Object.freeze({ debtToEBITDA: row([1.75, 2.5, 3.5, 4.5]), ebitdaToInterest: row([9, 5, 2.75, 1.75]), fcfToDebt: row([0.175, 0.095, 0.05, 0]) }),
    low: Object.freeze({ debtToEBITDA: row([2, 3, 4, 5]), ebitdaToInterest: row([7, 4, 2.5, 1.5]), fcfToDebt: row([0.10, 0.04, 0, -0.10]) })
});
// industry risk per group (Table 7 of the published industry-risk methodology, pp. 12-13; citation in the source register) and
// the volatility table it selects
// Revision 33 (owner, 2026-10-18): a group spanning several lines takes the score most of its look-back 10-Ks fall in
// (scripts/lookback/industry-risk-composition.mjs): Industrials 3 (66% of its 10-Ks on lines scored 3, capital goods the
// largest), Manufacturing 4 (46% on lines scored 4 against 45% on 3: a close call)
export const AGENCY_INDUSTRY_RISK = Object.freeze({
    Technology: 3, Retail: 3, Manufacturing: 4, Healthcare: 2, Healthcare_ManagedCare: 3, Energy: 4, Energy_Integrated: 4,
    Utilities_Regulated: 1, Utilities_Merchant: 4, Consumer: 2, Industrials: 3, Industrials_Wholesale: 3, BusinessServices: 3,
    Airlines: 5, Restaurants: 3
});
export const volatilityOf = (bucket) => { const r = AGENCY_INDUSTRY_RISK[bucket] ?? 3; return r <= 1 ? 'low' : r === 2 ? 'medial' : 'standard'; };
// The sector scorecards' rows by bucket. `interest` is the scorecard's interest-cover measure; one that grades EBIT or EBITA /
// interest carries that row as `ebitInterest` (not scored: see above).
export const AGENCY_GRIDS = Object.freeze({
    Technology: Object.freeze({ interest: 'EBITDA', debtToEBITDA: row([0.5, 1.5, 2.5, 4]), ebitdaToInterest: row([10, 7, 4, 2]), fcfToDebt: row([0.25, 0.20, 0.10, 0.05]), operatingMargin: row([0.20, 0.15, 0.10, 0.05]) }),
    Retail: Object.freeze({ interest: '(EBITDA - capex)', debtToEBITDA: row([0.5, 2, 3, 4]) }),
    Manufacturing: Object.freeze({ interest: 'EBITA', debtToEBITDA: row([0.5, 1.75, 3.25, 4.75]), fcfToDebt: row([0.15, 0.10, 0.05, 0]), operatingMargin: row([0.17, 0.12, 0.07, 0.025]), ebitInterest: row([10, 7, 4, 1.5]), marginBasis: 'EBITA' }),
    Healthcare: Object.freeze({ interest: 'EBIT', debtToEBITDA: row([0.5, 2.5, 3.5, 4.5]), ebitInterest: row([7, 4, 2.25, 1]) }),
    Healthcare_ManagedCare: Object.freeze({ interest: 'EBITDA', debtToEBITDA: row([1.5, 2.5, 3.5, 5]), ebitdaToInterest: row([9, 5, 3, 1]) }),
    Energy: Object.freeze({ interest: 'EBITDA', ebitdaToInterest: row([15, 10, 6, 2.5]) }),
    Energy_Integrated: Object.freeze({ interest: 'EBIT', ebitInterest: row([7, 4, 2, 1]) }),
    Consumer: Object.freeze({ interest: 'EBITA', debtToEBITDA: row([0.75, 2.5, 3.5, 4.5]), operatingMargin: row([0.20, 0.15, 0.125, 0.10]), ebitInterest: row([7.5, 5, 2.5, 1]), marginBasis: 'EBITA' }),
    Industrials: Object.freeze({ interest: 'EBITDA', debtToEBITDA: row([0.5, 2, 3, 4]), ebitdaToInterest: row([10, 5, 2.5, 1]), operatingMargin: row([0.15, 0.10, 0.07, 0.04]) }),
    Industrials_Wholesale: Object.freeze({ interest: 'EBITDA', debtToEBITDA: row([0.5, 2, 3, 4.5]), ebitdaToInterest: row([10, 7, 4, 2]), operatingMargin: row([0.10, 0.07, 0.04, 0.01]) }),
    BusinessServices: Object.freeze({ interest: 'EBITA', debtToEBITDA: row([0.5, 2, 3, 4.5]), operatingMargin: row([0.25, 0.20, 0.15, 0.10]), ebitInterest: row([10, 6, 3, 1]), marginBasis: 'EBITA' }),
    Airlines: Object.freeze({ interest: '(FFO + interest)', debtToEBITDA: row([0.5, 2, 3, 4.5]), operatingMargin: row([0.20, 0.15, 0.10, 0.05]) }),
    Restaurants: Object.freeze({ interest: 'EBIT', debtToEBITDA: row([1, 3, 4, 5]), ebitInterest: row([5, 3, 2, 1]), roa: row([0.075, 0.05, 0.025, 0.01]) })
    // Utilities_Regulated and Utilities_Merchant: their scorecards grade only CFO- and FFO-based ratios Keen does not
    // compute, so the volatility tables
});
// Interest cover from the grid's EBIT / EBITA row where the grid grades that instead of EBITDA (off: EBITDA / interest on
// the volatility table there)
export const AGENCY_INTEREST_BASIS_FROM_GRID = false;
export const AGENCY_RATIOS = Object.freeze(['debtToEBITDA', 'ebitdaToInterest', 'fcfToDebt']);
// the industry benchmark rows of one bucket, where each comes from ('sector': the group's scorecard; 'table': the
// volatility table), and the interest-cover basis
export function agencyRowsOf(bucket) {
    const t = AGENCY_TABLES[volatilityOf(bucket)], g = AGENCY_GRIDS[bucket] || {};
    const rows = {}, origin = {};
    const ebitBasis = AGENCY_INTEREST_BASIS_FROM_GRID && !!g.ebitInterest;
    for (const k of AGENCY_RATIOS) {
        const fromGrid = k === 'ebitdaToInterest' && ebitBasis ? g.ebitInterest : g[k];
        rows[k] = fromGrid ?? t[k];
        origin[k] = fromGrid ? 'sector' : 'table';
    }
    for (const k of ['operatingMargin', 'roa']) if (g[k]) { rows[k] = g[k]; origin[k] = 'sector'; }
    return { rows, origin, volatility: volatilityOf(bucket), interestBasis: ebitBasis ? 'EBIT' : 'EBITDA', sector: !!AGENCY_GRIDS[bucket] };
}
