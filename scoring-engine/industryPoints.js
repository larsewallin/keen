// Points by sub-sector (work-order step 6 of the Keen Consolidated Master: industry weights; owner, 2026-10-23). A
// sub-sector listed here scores each ratio out of these points in place of RATIO_MAX_POINTS (categories.js); every
// category still sums exactly to its fixed maximum (CATEGORY_MAX), so the total stays out of 100. The points are the
// Master's recommended points (its industry weights), untested before their guard run; each is in the source register
// (`subsectorPoints`). The sub-sector is the one industry risk and the sub-sector bands read (riskSubsectorOf).
//   - Revision 54 (owner, 2026-10-23): Manufacturing (M1-M4): the current ratio 4.5 and the quick ratio 6.16 (in place of
//     5.925 and 4.74); every other ratio at its current points to two decimals.
//   - Revision 55 (owner, 2026-10-23): Wholesale & Logistics, each sub-sector its own: W1 distributors, W2 asset-based trucking
//     (gross margin 0: trucking reports no cost of revenue that compares), W3 brokers, 3PL and warehousing.
//   - Revision 57 (owner, 2026-10-23): Retail (R1, R2, R3), the Master's points with the NEW ratios' points
//     reallocated for now (interim, judgment; back to the NEW ratio when step 7 scores it): to the destination the Master's
//     note names (its note, or the core ratio a modified-core row modifies), otherwise pro rata within the category.
//   - Revision 60 (owner, 2026-10-23): Business Services (B1, B2, B3, B4), the Master's points with the NEW ratios' points
//     reallocated for now (interim, judgment; back to the NEW ratio when step 7 scores it): to the destination the Master's
//     note names (its note, or the core ratio a modified-core row modifies), otherwise pro rata within the category.
//   - Revision 61 (owner, 2026-10-23): Restaurants (F1), the Master's points with the NEW ratios' points
//     reallocated for now (interim, judgment; back to the NEW ratio when step 7 scores it): to the destination the Master's
//     note names (its note, or the core ratio a modified-core row modifies), otherwise pro rata within the category.
//   - Revision 62 (owner, 2026-10-23): Construction C4 (C4), the Master's points with the NEW ratios' points
//     reallocated for now (interim, judgment; back to the NEW ratio when step 7 scores it): to the destination the Master's
//     note names (its note, or the core ratio a modified-core row modifies), otherwise pro rata within the category.
//   - Revision 63 (owner, 2026-10-23): Technology (T1, T2, T3), the Master's points with the NEW ratios' points
//     reallocated for now (interim, judgment; back to the NEW ratio when step 7 scores it): to the destination the Master's
//     note names (its note, or the core ratio a modified-core row modifies), otherwise pro rata within the category.
import { foldRetired115, CATEGORY_RATIOS } from './categories.js';
import { SUBSECTORS } from './industryCodes.js';
const freeze = (o) => Object.freeze(o);
const MANUFACTURING = freeze({
    liquidityCoverage: 11.85, operatingCFRatio: 9.48, cashToAssets: 5.93, currentRatio: 4.5, quickRatio: 6.16,
    debtToEBITDA: 11.54, ebitdaToInterest: 5.5, fcfToDebt: 5.5, liabilitiesToAssets: 10.53, roe: 1.83, operatingMargin: 0.91,
    grossMargin: 2.87, netMargin: 3.83, roa: 3.83,
    retainedEarningsToAssets: 3.44, workingCapitalToAssets: 2.3
});
// revision 86 (owner, 2026-10-23, Master v1.1): H1, H3 take the v1.1 points (the fixes sheet's splits: the added ratio
// its live points, the category's others pro rata, decision 16); the NEW ratios' points reallocated for now (interim)
// revision 87 (owner, 2026-10-23, Master v1.1): L2 take the v1.1 points (the fixes sheet's splits: the added ratio
// its live points, the category's others pro rata, decision 16); the NEW ratios' points reallocated for now (interim)
// revision 88 (owner, 2026-10-23, Master v1.1): L1 take the v1.1 points (the fixes sheet's splits: the added ratio
// its live points, the category's others pro rata, decision 16); the NEW ratios' points reallocated for now (interim)
// revision 90 (owner, 2026-10-23, Master v1.1): I1, I2 take the v1.1 points (the fixes sheet's splits: the added ratio
// its live points, the category's others pro rata, decision 16); the NEW ratios' points reallocated for now (interim)
// revision 92 (owner, 2026-10-23, Master v1.1): N1 take the v1.1 points (the fixes sheet's splits: the added ratio
// its live points, the category's others pro rata, decision 16); the NEW ratios' points reallocated for now (interim)
// revision 93 (owner, 2026-10-23, Master v1.1): S2 take the v1.1 points (the fixes sheet's splits: the added ratio
// its live points, the category's others pro rata, decision 16); the NEW ratios' points reallocated for now (interim)
// the Master's points as recorded (register `subsectorPoints`); scored as SUBSECTOR_POINTS, revision 115's fold applied
export const SUBSECTOR_POINTS_MASTER = freeze({
    M1: MANUFACTURING, M2: MANUFACTURING, M3: MANUFACTURING, M4: MANUFACTURING,
    W1: freeze({ liquidityCoverage: 12, operatingCFRatio: 10, cashToAssets: 3, currentRatio: 6.92, quickRatio: 6, debtToEBITDA: 11.54, ebitdaToInterest: 5.5, fcfToDebt: 4.5, liabilitiesToAssets: 10.53, roe: 1.83, operatingMargin: 1.91, grossMargin: 1.53, netMargin: 3, roa: 6, retainedEarningsToAssets: 3.44, workingCapitalToAssets: 2.3 }),
    W2: freeze({ liquidityCoverage: 14, operatingCFRatio: 10, cashToAssets: 5.92, currentRatio: 4, quickRatio: 4, debtToEBITDA: 13, ebitdaToInterest: 6, fcfToDebt: 4, liabilitiesToAssets: 9, roe: 1, operatingMargin: 2.81, grossMargin: 0, netMargin: 4.53, roa: 6, retainedEarningsToAssets: 3.44, workingCapitalToAssets: 2.3 }),
    W3: freeze({ liquidityCoverage: 12, operatingCFRatio: 10, cashToAssets: 7, currentRatio: 3, quickRatio: 5.92, debtToEBITDA: 10, ebitdaToInterest: 5.5, fcfToDebt: 5.5, liabilitiesToAssets: 12, roe: 1, operatingMargin: 1.81, grossMargin: 5.53, netMargin: 2, roa: 3, retainedEarningsToAssets: 3.44, workingCapitalToAssets: 2.3 }),
    R1: freeze({ liquidityCoverage: 15, operatingCFRatio: 10, cashToAssets: 5, currentRatio: 5, quickRatio: 2.92, debtToEBITDA: 15.11, ebitdaToInterest: 2.325, fcfToDebt: 4.649, liabilitiesToAssets: 11.623, roe: 1.162, operatingMargin: 0.941, grossMargin: 2.53, netMargin: 4, roa: 4, retainedEarningsToAssets: 3.44, workingCapitalToAssets: 2.3 }),
    R2: freeze({ liquidityCoverage: 13.03, operatingCFRatio: 10.859, cashToAssets: 5.43, currentRatio: 5.43, quickRatio: 3.171, debtToEBITDA: 15.11, ebitdaToInterest: 2.325, fcfToDebt: 4.649, liabilitiesToAssets: 11.623, roe: 1.162, operatingMargin: 0.941, grossMargin: 2.53, netMargin: 4, roa: 4, retainedEarningsToAssets: 3.44, workingCapitalToAssets: 2.3 }),
    R3: freeze({ liquidityCoverage: 13.03, operatingCFRatio: 10.859, cashToAssets: 5.43, currentRatio: 5.43, quickRatio: 3.171, debtToEBITDA: 15.11, ebitdaToInterest: 2.325, fcfToDebt: 4.649, liabilitiesToAssets: 11.623, roe: 1.162, operatingMargin: 0.941, grossMargin: 2.53, netMargin: 4, roa: 4, retainedEarningsToAssets: 3.44, workingCapitalToAssets: 2.3 }),
    B1: freeze({ liquidityCoverage: 11, operatingCFRatio: 8, cashToAssets: 5, currentRatio: 4, quickRatio: 9.92, debtToEBITDA: 11, ebitdaToInterest: 5.5, fcfToDebt: 5.5, liabilitiesToAssets: 11, roe: 1.81, operatingMargin: 1, grossMargin: 4.53, netMargin: 3, roa: 3, retainedEarningsToAssets: 3.44, workingCapitalToAssets: 2.3 }),
    B2: freeze({ liquidityCoverage: 12, operatingCFRatio: 10, cashToAssets: 6, currentRatio: 4, quickRatio: 5.92, debtToEBITDA: 12.224, ebitdaToInterest: 5.825, fcfToDebt: 5.825, liabilitiesToAssets: 9.532, roe: 1.345, operatingMargin: 1.059, grossMargin: 1.53, netMargin: 4.5, roa: 4.5, retainedEarningsToAssets: 3.44, workingCapitalToAssets: 2.3 }),
    B3: freeze({ liquidityCoverage: 13.79, operatingCFRatio: 10.342, cashToAssets: 3.447, currentRatio: 5.745, quickRatio: 4.596, debtToEBITDA: 13, ebitdaToInterest: 6, fcfToDebt: 5, liabilitiesToAssets: 8, roe: 1, operatingMargin: 2.81, grossMargin: 1.53, netMargin: 4, roa: 5, retainedEarningsToAssets: 3.44, workingCapitalToAssets: 2.3 }),
    B4: freeze({ liquidityCoverage: 16.59, operatingCFRatio: 9.48, cashToAssets: 7.11, currentRatio: 2.37, quickRatio: 2.37, debtToEBITDA: 15.761, ebitdaToInterest: 6.754, fcfToDebt: 3.377, liabilitiesToAssets: 7.88, roe: 0.912, operatingMargin: 1.126, grossMargin: 3.538, netMargin: 4.195, roa: 2.797, retainedEarningsToAssets: 4.74, workingCapitalToAssets: 1 }),
    F1: freeze({ liquidityCoverage: 14, operatingCFRatio: 14, cashToAssets: 6, currentRatio: 2, quickRatio: 1.92, debtToEBITDA: 17.363, ebitdaToInterest: 2.004, fcfToDebt: 4.007, liabilitiesToAssets: 9.35, roe: 1.336, operatingMargin: 1.75, grossMargin: 1.53, netMargin: 4, roa: 5, retainedEarningsToAssets: 4.24, workingCapitalToAssets: 1.5 }),
    C4: freeze({ liquidityCoverage: 16.686, operatingCFRatio: 4.55, cashToAssets: 12.134, currentRatio: 4.55, quickRatio: 0, debtToEBITDA: 8, ebitdaToInterest: 5, fcfToDebt: 3, liabilitiesToAssets: 6, roe: 1, operatingMargin: 2.81, grossMargin: 5, netMargin: 3.03, roa: 2.5, retainedEarningsToAssets: 3.44, workingCapitalToAssets: 2.3 }),
    T1: freeze({ liquidityCoverage: 15, operatingCFRatio: 7.5, cashToAssets: 7.5, currentRatio: 4, quickRatio: 3.92, debtToEBITDA: 9, ebitdaToInterest: 5.5, fcfToDebt: 6, liabilitiesToAssets: 9, roe: 0.5, operatingMargin: 2.81, grossMargin: 4.53, netMargin: 3, roa: 3, retainedEarningsToAssets: 2, workingCapitalToAssets: 3.74 }),
    T2: freeze({ liquidityCoverage: 13.209, operatingCFRatio: 9.906, cashToAssets: 5.503, currentRatio: 3.302, quickRatio: 6, debtToEBITDA: 12.596, ebitdaToInterest: 6.003, fcfToDebt: 6.003, liabilitiesToAssets: 8.731, roe: 1.091, operatingMargin: 1.386, grossMargin: 1.53, netMargin: 4.5, roa: 4.5, retainedEarningsToAssets: 3.44, workingCapitalToAssets: 2.3 }),
    T3: freeze({ liquidityCoverage: 12, operatingCFRatio: 9, cashToAssets: 6, currentRatio: 3, quickRatio: 7.92, debtToEBITDA: 11.54, ebitdaToInterest: 5.5, fcfToDebt: 5.5, liabilitiesToAssets: 10, roe: 1.5, operatingMargin: 1.77, grossMargin: 3.53, netMargin: 3.5, roa: 3.5, retainedEarningsToAssets: 3.44, workingCapitalToAssets: 2.3 }),
    // revision 70 (owner, 2026-10-23, Part 3): Energy, the Master's points, the NEW ratios' points reallocated for now (interim)
    E1: freeze({ liquidityCoverage: 13, operatingCFRatio: 9, cashToAssets: 6, currentRatio: 5.92, quickRatio: 4, debtToEBITDA: 3.216, ebitdaToInterest: 3.216, fcfToDebt: 9.648, liabilitiesToAssets: 14.472, roe: 1.608, operatingMargin: 3.65, grossMargin: 0, netMargin: 5.265, roa: 5.265, retainedEarningsToAssets: 3.44, workingCapitalToAssets: 2.3 }),
    E2: freeze({ liquidityCoverage: 12.5, operatingCFRatio: 9.48, cashToAssets: 6.5, currentRatio: 4.5, quickRatio: 4.94, debtToEBITDA: 11.54, ebitdaToInterest: 5.5, fcfToDebt: 5, liabilitiesToAssets: 10.53, roe: 1, operatingMargin: 2.24, grossMargin: 2.87, netMargin: 3.83, roa: 3.83, retainedEarningsToAssets: 3.44, workingCapitalToAssets: 2.3 }),
    E3: freeze({ liquidityCoverage: 10, operatingCFRatio: 11.92, cashToAssets: 3, currentRatio: 6.5, quickRatio: 6.5, debtToEBITDA: 14, ebitdaToInterest: 7, fcfToDebt: 4, liabilitiesToAssets: 8, roe: 1, operatingMargin: 1.81, grossMargin: 1.53, netMargin: 3, roa: 6, retainedEarningsToAssets: 3.44, workingCapitalToAssets: 2.3 }),
    E4: freeze({ liquidityCoverage: 12, operatingCFRatio: 9.48, cashToAssets: 5.93, currentRatio: 5, quickRatio: 5.51, debtToEBITDA: 11.54, ebitdaToInterest: 5.5, fcfToDebt: 5.5, liabilitiesToAssets: 10.53, roe: 1.83, operatingMargin: 0.91, grossMargin: 1, netMargin: 3.83, roa: 5.7, retainedEarningsToAssets: 3.44, workingCapitalToAssets: 2.3 }),
    // revision 71 (owner, 2026-10-23, Part 3): Utilities, the Master's points, the NEW ratios' points reallocated for now (interim)
    U1: freeze({ liquidityCoverage: 8.778, operatingCFRatio: 14.629, cashToAssets: 2.926, currentRatio: 5.852, quickRatio: 5.735, debtToEBITDA: 10.816, ebitdaToInterest: 3.604, fcfToDebt: 1.201, liabilitiesToAssets: 7.209, roe: 3.604, operatingMargin: 3.376, grossMargin: 1, netMargin: 4.53, roa: 5, retainedEarningsToAssets: 4, workingCapitalToAssets: 1.74 }),
    U2: freeze({ liquidityCoverage: 14, operatingCFRatio: 8, cashToAssets: 6.92, currentRatio: 4.5, quickRatio: 4.5, debtToEBITDA: 11.588, ebitdaToInterest: 5.151, fcfToDebt: 5.151, liabilitiesToAssets: 9.014, roe: 1.288, operatingMargin: 3.618, grossMargin: 2, netMargin: 4, roa: 4.53, retainedEarningsToAssets: 3.44, workingCapitalToAssets: 2.3 }),
    // revision 72 (owner, 2026-10-23, Part 3): Healthcare, the Master's points, the NEW ratios' points reallocated for now (interim)
    H1: freeze({ liquidityCoverage: 15.734, operatingCFRatio: 5.245, cashToAssets: 7.867, currentRatio: 5.14, quickRatio: 3.934, debtToEBITDA: 11.31, ebitdaToInterest: 6.282, fcfToDebt: 6.282, liabilitiesToAssets: 11.308, roe: 0.628, operatingMargin: 0, grossMargin: 3.53, netMargin: 3.5, roa: 3.5, retainedEarningsToAssets: 1.74, workingCapitalToAssets: 4 }),
    H2: freeze({ liquidityCoverage: 13.001, operatingCFRatio: 8.667, cashToAssets: 5.417, currentRatio: 4.334, quickRatio: 6.501, debtToEBITDA: 11, ebitdaToInterest: 5.5, fcfToDebt: 6, liabilitiesToAssets: 10, roe: 1, operatingMargin: 2.31, grossMargin: 3.53, netMargin: 3.5, roa: 3.5, retainedEarningsToAssets: 3.44, workingCapitalToAssets: 2.3 }),
    H3: freeze({ liquidityCoverage: 13.941, operatingCFRatio: 11.406, cashToAssets: 5.07, currentRatio: 3.701, quickRatio: 3.802, debtToEBITDA: 12.032, ebitdaToInterest: 4.512, fcfToDebt: 6.016, liabilitiesToAssets: 12.032, roe: 0.466, operatingMargin: 0.752, grossMargin: 2.87, netMargin: 3.83, roa: 3.83, retainedEarningsToAssets: 3.44, workingCapitalToAssets: 2.3 }),
    // revision 74 (owner, 2026-10-23, Part 3): Consumer products, the Master's points, the NEW ratios' points reallocated for now (interim)
    P1: freeze({ liquidityCoverage: 11.85, operatingCFRatio: 9.48, cashToAssets: 4.74, currentRatio: 5.93, quickRatio: 5.92, debtToEBITDA: 11.54, ebitdaToInterest: 5.5, fcfToDebt: 5.5, liabilitiesToAssets: 10.53, roe: 1.83, operatingMargin: 0.91, grossMargin: 3.83, netMargin: 3.35, roa: 3.35, retainedEarningsToAssets: 3.44, workingCapitalToAssets: 2.3 }),
    P2: freeze({ liquidityCoverage: 11.85, operatingCFRatio: 9.48, cashToAssets: 4.74, currentRatio: 5.93, quickRatio: 5.92, debtToEBITDA: 11.54, ebitdaToInterest: 5.5, fcfToDebt: 5.5, liabilitiesToAssets: 10.53, roe: 1.83, operatingMargin: 0.91, grossMargin: 3.83, netMargin: 3.35, roa: 3.35, retainedEarningsToAssets: 3.44, workingCapitalToAssets: 2.3 }),
    P3: freeze({ liquidityCoverage: 12.51, operatingCFRatio: 10.008, cashToAssets: 6.26, currentRatio: 4.138, quickRatio: 5.004, debtToEBITDA: 11.54, ebitdaToInterest: 5.5, fcfToDebt: 5.5, liabilitiesToAssets: 10.53, roe: 1.83, operatingMargin: 0.91, grossMargin: 3.83, netMargin: 3.35, roa: 3.35, retainedEarningsToAssets: 3.44, workingCapitalToAssets: 2.3 }),
    P4: freeze({ liquidityCoverage: 12.85, operatingCFRatio: 9.48, cashToAssets: 5.93, currentRatio: 4.93, quickRatio: 4.73, debtToEBITDA: 12.04, ebitdaToInterest: 5.5, fcfToDebt: 5.5, liabilitiesToAssets: 10.53, roe: 1.33, operatingMargin: 0.91, grossMargin: 2.87, netMargin: 3.83, roa: 3.83, retainedEarningsToAssets: 3.44, workingCapitalToAssets: 2.3 }),
    // revision 75 (owner, 2026-10-23, Part 3): Automotive, aerospace and defense, the Master's points, the NEW ratios' points reallocated for now (interim)
    V1: freeze({ liquidityCoverage: 12.85, operatingCFRatio: 8.48, cashToAssets: 6.93, currentRatio: 4.93, quickRatio: 4.73, debtToEBITDA: 12.04, ebitdaToInterest: 5.5, fcfToDebt: 5.5, liabilitiesToAssets: 10.53, roe: 1.33, operatingMargin: 0.91, grossMargin: 2.87, netMargin: 3.83, roa: 3.83, retainedEarningsToAssets: 3.44, workingCapitalToAssets: 2.3 }),
    V2: freeze({ liquidityCoverage: 11.85, operatingCFRatio: 9.98, cashToAssets: 5.93, currentRatio: 5.43, quickRatio: 4.73, debtToEBITDA: 11.54, ebitdaToInterest: 5.5, fcfToDebt: 5.5, liabilitiesToAssets: 10.53, roe: 0.83, operatingMargin: 1.91, grossMargin: 3.37, netMargin: 3.58, roa: 3.58, retainedEarningsToAssets: 3.44, workingCapitalToAssets: 2.3 }),
    V3: freeze({ liquidityCoverage: 12.85, operatingCFRatio: 9.48, cashToAssets: 5.93, currentRatio: 4.43, quickRatio: 5.23, debtToEBITDA: 11.54, ebitdaToInterest: 6, fcfToDebt: 5.5, liabilitiesToAssets: 10.53, roe: 1.33, operatingMargin: 0.91, grossMargin: 2.87, netMargin: 3.83, roa: 3.83, retainedEarningsToAssets: 3.44, workingCapitalToAssets: 2.3 }),
    V4: freeze({ liquidityCoverage: 11.85, operatingCFRatio: 9.48, cashToAssets: 5.93, currentRatio: 5.43, quickRatio: 5.23, debtToEBITDA: 11.54, ebitdaToInterest: 5.5, fcfToDebt: 5.5, liabilitiesToAssets: 10.53, roe: 1.83, operatingMargin: 0.91, grossMargin: 2.87, netMargin: 3.83, roa: 3.83, retainedEarningsToAssets: 3.44, workingCapitalToAssets: 2.3 }),
    // revision 76 (owner, 2026-10-23, Part 3): Transport outside wholesale and logistics, the Master's points, the NEW ratios' points reallocated for now (interim)
    L2: freeze({ liquidityCoverage: 12, operatingCFRatio: 10, cashToAssets: 3.92, currentRatio: 6, quickRatio: 6, debtToEBITDA: 12, ebitdaToInterest: 6, fcfToDebt: 4, liabilitiesToAssets: 10, roe: 1, operatingMargin: 2.81, grossMargin: 2.87, netMargin: 3.3, roa: 4.36, retainedEarningsToAssets: 3.44, workingCapitalToAssets: 2.3 }),
    L3: freeze({ liquidityCoverage: 14, operatingCFRatio: 9, cashToAssets: 6, currentRatio: 4.46, quickRatio: 4.46, debtToEBITDA: 12, ebitdaToInterest: 6, fcfToDebt: 4, liabilitiesToAssets: 10, roe: 1, operatingMargin: 2.81, grossMargin: 1.53, netMargin: 3.5, roa: 5.5, retainedEarningsToAssets: 3.44, workingCapitalToAssets: 2.3 }),
    L4: freeze({ liquidityCoverage: 12.92, operatingCFRatio: 10, cashToAssets: 5, currentRatio: 5, quickRatio: 5, debtToEBITDA: 11.54, ebitdaToInterest: 5.5, fcfToDebt: 5, liabilitiesToAssets: 10.53, roe: 1, operatingMargin: 2.24, grossMargin: 1, netMargin: 4.53, roa: 5, retainedEarningsToAssets: 3.44, workingCapitalToAssets: 2.3 }),
    L5: freeze({ liquidityCoverage: 12, operatingCFRatio: 10, cashToAssets: 5.92, currentRatio: 5, quickRatio: 5, debtToEBITDA: 12, ebitdaToInterest: 6.5, fcfToDebt: 4.5, liabilitiesToAssets: 10, roe: 1, operatingMargin: 1.81, grossMargin: 1.53, netMargin: 4, roa: 5, retainedEarningsToAssets: 3.44, workingCapitalToAssets: 2.3 }),
    // revision 77 (owner, 2026-10-23, Part 3): Airlines, the Master's points, the NEW ratios' points reallocated for now (interim)
    L1: freeze({ liquidityCoverage: 14, operatingCFRatio: 8.92, cashToAssets: 6, currentRatio: 4, quickRatio: 5, debtToEBITDA: 12, ebitdaToInterest: 5.5, fcfToDebt: 5.5, liabilitiesToAssets: 9, roe: 0.81, operatingMargin: 3, grossMargin: 2.87, netMargin: 3.3, roa: 4.36, retainedEarningsToAssets: 3.44, workingCapitalToAssets: 2.3 }),
    // revision 78 (owner, 2026-10-23, Part 3): Hospitality and leisure, the Master's points, the NEW ratios' points reallocated for now (interim)
    G1: freeze({ liquidityCoverage: 14, operatingCFRatio: 9, cashToAssets: 6, currentRatio: 4.46, quickRatio: 4.46, debtToEBITDA: 12.013, ebitdaToInterest: 4.805, fcfToDebt: 5.406, liabilitiesToAssets: 9.61, roe: 1.201, operatingMargin: 2.775, grossMargin: 1, netMargin: 4.53, roa: 5, retainedEarningsToAssets: 4, workingCapitalToAssets: 1.74 }),
    G2: freeze({ liquidityCoverage: 13, operatingCFRatio: 10, cashToAssets: 6, currentRatio: 4.46, quickRatio: 4.46, debtToEBITDA: 12.032, ebitdaToInterest: 3.008, fcfToDebt: 6.768, liabilitiesToAssets: 10.528, roe: 1.504, operatingMargin: 1.97, grossMargin: 1, netMargin: 4.53, roa: 5, retainedEarningsToAssets: 3.44, workingCapitalToAssets: 2.3 }),
    // revision 79 (owner, 2026-10-23, Part 3): Telecom and media, the Master's points, the NEW ratios' points reallocated for now (interim)
    I1: freeze({ liquidityCoverage: 13.85, operatingCFRatio: 9.48, cashToAssets: 4.74, currentRatio: 5.93, quickRatio: 3.92, debtToEBITDA: 14.665, ebitdaToInterest: 2.979, fcfToDebt: 5.958, liabilitiesToAssets: 9.24, roe: 0.986, operatingMargin: 1.982, grossMargin: 3.787, netMargin: 3.378, roa: 3.365, retainedEarningsToAssets: 3.44, workingCapitalToAssets: 2.3 }),
    I2: freeze({ liquidityCoverage: 11.85, operatingCFRatio: 10.67, cashToAssets: 5.93, currentRatio: 4.74, quickRatio: 4.73, debtToEBITDA: 12.85, ebitdaToInterest: 6.17, fcfToDebt: 5.22, liabilitiesToAssets: 9.04, roe: 1.83, operatingMargin: 0.7, grossMargin: 2.639, netMargin: 3.946, roa: 3.945, retainedEarningsToAssets: 3.44, workingCapitalToAssets: 2.3 }),
    // revision 80 (owner, 2026-10-23, Part 3): Agriculture, the Master's points, the NEW ratios' points reallocated for now (interim)
    A1: freeze({ liquidityCoverage: 14.534, operatingCFRatio: 7.358, cashToAssets: 4.292, currentRatio: 7.358, quickRatio: 4.378, debtToEBITDA: 10.633, ebitdaToInterest: 5.907, fcfToDebt: 3.544, liabilitiesToAssets: 14.178, roe: 0.957, operatingMargin: 0.591, grossMargin: 1.53, netMargin: 4, roa: 5, retainedEarningsToAssets: 2, workingCapitalToAssets: 3.74 }),
    A2: freeze({ liquidityCoverage: 11.85, operatingCFRatio: 9.48, cashToAssets: 5.93, currentRatio: 5, quickRatio: 5.66, debtToEBITDA: 11.54, ebitdaToInterest: 5.5, fcfToDebt: 5.5, liabilitiesToAssets: 10.53, roe: 1.83, operatingMargin: 0.91, grossMargin: 2.87, netMargin: 3.83, roa: 3.83, retainedEarningsToAssets: 3.44, workingCapitalToAssets: 2.3 }),
    A3: freeze({ liquidityCoverage: 12.85, operatingCFRatio: 8.48, cashToAssets: 4.93, currentRatio: 6.93, quickRatio: 4.73, debtToEBITDA: 12.54, ebitdaToInterest: 6.5, fcfToDebt: 4.5, liabilitiesToAssets: 9.53, roe: 1.83, operatingMargin: 0.91, grossMargin: 2, netMargin: 4, roa: 4.53, retainedEarningsToAssets: 3.44, workingCapitalToAssets: 2.3 }),
    // revision 81 (owner, 2026-10-23, Part 3): Mining and materials, the Master's points, the NEW ratios' points reallocated for now (interim)
    N1: freeze({ liquidityCoverage: 12.5, operatingCFRatio: 9, cashToAssets: 6.5, currentRatio: 4, quickRatio: 5.92, debtToEBITDA: 11.54, ebitdaToInterest: 5, fcfToDebt: 6.5, liabilitiesToAssets: 9, roe: 1, operatingMargin: 2.77, grossMargin: 3.5, netMargin: 3.03, roa: 4, retainedEarningsToAssets: 3.44, workingCapitalToAssets: 2.3 }),
    N2: freeze({ liquidityCoverage: 11.85, operatingCFRatio: 9.48, cashToAssets: 5.93, currentRatio: 5, quickRatio: 5.66, debtToEBITDA: 11.54, ebitdaToInterest: 5.5, fcfToDebt: 5.5, liabilitiesToAssets: 10.53, roe: 1.83, operatingMargin: 0.91, grossMargin: 3.5, netMargin: 3.2, roa: 3.83, retainedEarningsToAssets: 3.44, workingCapitalToAssets: 2.3 }),
    N3: freeze({ liquidityCoverage: 12, operatingCFRatio: 9.48, cashToAssets: 6, currentRatio: 4.5, quickRatio: 5.94, debtToEBITDA: 11.54, ebitdaToInterest: 5.5, fcfToDebt: 6, liabilitiesToAssets: 10.53, roe: 1.33, operatingMargin: 0.91, grossMargin: 3.3, netMargin: 3.4, roa: 3.83, retainedEarningsToAssets: 3.44, workingCapitalToAssets: 2.3 }),
    // revision 82 (owner, 2026-10-23, Part 3): Consumer and other services, the Master's points, the NEW ratios' points reallocated for now (interim)
    S1: freeze({ liquidityCoverage: 12, operatingCFRatio: 9.48, cashToAssets: 5.93, currentRatio: 5.93, quickRatio: 4.58, debtToEBITDA: 11.54, ebitdaToInterest: 5.5, fcfToDebt: 5.5, liabilitiesToAssets: 12, roe: 0.5, operatingMargin: 0.77, grossMargin: 1.87, netMargin: 3.83, roa: 4.83, retainedEarningsToAssets: 3.44, workingCapitalToAssets: 2.3 }),
    S2: freeze({ liquidityCoverage: 12, operatingCFRatio: 9, cashToAssets: 7, currentRatio: 5, quickRatio: 4.92, debtToEBITDA: 12.013, ebitdaToInterest: 5.406, fcfToDebt: 6.006, liabilitiesToAssets: 10.811, roe: 0.601, operatingMargin: 0.973, grossMargin: 2.87, netMargin: 3.66, roa: 4, retainedEarningsToAssets: 3.44, workingCapitalToAssets: 2.3 }),
    // revision 83 (owner, 2026-10-23, Part 3): Construction (contractors), the Master's points, the NEW ratios' points reallocated for now (interim)
    C1: freeze({ liquidityCoverage: 11.85, operatingCFRatio: 9.48, cashToAssets: 5.925, currentRatio: 5.925, quickRatio: 4.74, debtToEBITDA: 11.538, ebitdaToInterest: 5.496, fcfToDebt: 5.496, liabilitiesToAssets: 10.532, roe: 1.829, operatingMargin: 0.919, grossMargin: 4.53, netMargin: 4, roa: 2, retainedEarningsToAssets: 3.44, workingCapitalToAssets: 2.3 }),
    C2: freeze({ liquidityCoverage: 11.85, operatingCFRatio: 9.48, cashToAssets: 5.925, currentRatio: 5.925, quickRatio: 4.74, debtToEBITDA: 11.538, ebitdaToInterest: 5.496, fcfToDebt: 5.496, liabilitiesToAssets: 10.532, roe: 1.829, operatingMargin: 0.919, grossMargin: 4.53, netMargin: 4, roa: 2, retainedEarningsToAssets: 3.44, workingCapitalToAssets: 2.3 }),
    C3: freeze({ liquidityCoverage: 11.85, operatingCFRatio: 9.48, cashToAssets: 5.925, currentRatio: 5.925, quickRatio: 4.74, debtToEBITDA: 11.538, ebitdaToInterest: 5.496, fcfToDebt: 5.496, liabilitiesToAssets: 10.532, roe: 1.829, operatingMargin: 0.919, grossMargin: 4.53, netMargin: 4, roa: 2, retainedEarningsToAssets: 3.44, workingCapitalToAssets: 2.3 })
});
// Revision 115 (owner, 2026-10-27): ROE's, the operating margin's and working capital / assets' points moved pro rata to the rest of
// their category (categories.js foldRetired115), so each sub-sector keeps its category maxima.
// (the points by industry are set below, after the sub-sector ratios: revision 116)
// Work-order step 7, part B (owner, 2026-10-23): a NEW ratio scored for a sub-sector, outside the general ratio list, with
// its category, points and the condition the master scores it under; when the condition does not hold, its points go to
// `elseTo` (so its category still sums to the max). Its bands are in subsectorBands.js.
//   - Revision 64: T1 software, debt / revenue, 3 points, scored only when EBITDA is a number at 0 or below (the master:
//     "EBITDA <= 0 only; when EBITDA > 0 its points go to debt / EBITDA"); a blank EBITDA gives its points to debt / EBITDA.
//     The 3 points come back from the interim reallocation of revision 63 (debt / EBITDA 1.134, EBITDA / interest 0.693, FCF /
//     debt 0.756, ROE 0.063, operating margin 0.354).
//   - Revision 65 (owner, 2026-10-23): C4 homebuilders, debt to capital (debt / (debt + equity)), 10 points, always scored;
// (source: industry data; the citation is in Keen's private source register)
//     back from revision 62's interim reallocation (debt / EBITDA 3.1, EBITDA / interest 1.937, FCF / debt 1.162,
//     liabilities / assets 2.325, ROE 0.387, operating margin 1.089).
//   - Revision 112's debt to tangible net worth was removed in revision 115 (owner, 2026-10-27; the simplification review).
const SUBSECTOR_EXTRA_RATIOS_MASTER = freeze({
    T1: freeze({ debtToRevenue: freeze({ category: 'financialStrength', points: 3, direction: 'lower', when: 'ebitdaAtOrBelowZero', elseTo: 'debtToEBITDA' }) }),
    C4: freeze({ debtToCapital: freeze({ category: 'financialStrength', points: 10, direction: 'lower', when: 'always' }) }),
    // (source: industry data; the citation is in Keen's private source register)
    U1: freeze({ debtToCapital: freeze({ category: 'financialStrength', points: 6, direction: 'lower', when: 'always' }) })
});
// Revision 116 (owner, 2026-10-27; the simplification review, part 3): points by industry, 18 sets in place of 56. Each
// industry's set is the mean of its sub-sectors' sets (the Master's points; a sub-sector ratio's fixed points folded in:
// debt to revenue to debt to EBITDA, its fallback, debt to capital pro rata within Financial strength; then revision 115's
// fold), so every category keeps its maximum. Each sub-sector reads its industry's set (pointsOf). Debt to revenue (T1) and
// debt to capital (C4, U1) leave the score with it: no sub-sector ratio is scored (SUBSECTOR_EXTRA_RATIOS is empty; the
// mechanism kept).
const withRatiosFolded = (id) => {
    const p = { ...SUBSECTOR_POINTS_MASTER[id] };
    for (const x of Object.values(SUBSECTOR_EXTRA_RATIOS_MASTER[id] || {})) {
        if (x.elseTo) { p[x.elseTo] += x.points; continue; }
        const ks = CATEGORY_RATIOS[x.category], t = ks.reduce((a, k) => a + (p[k] || 0), 0);
        for (const k of ks) p[k] = (p[k] || 0) + x.points * (p[k] || 0) / t;
    }
    return foldRetired115(p);
};
const byIndustry = {};
for (const id of Object.keys(SUBSECTOR_POINTS_MASTER)) (byIndustry[SUBSECTORS[id].industry] ||= []).push(withRatiosFolded(id));
export const INDUSTRY_POINTS = freeze(Object.fromEntries(Object.entries(byIndustry).map(([ind, sets]) => [ind, freeze(Object.fromEntries(Object.keys(sets[0]).map((k) => [k, sets.reduce((a, q) => a + q[k], 0) / sets.length])))])));
// Revision 118 (owner, 2026-10-27; the utilities walkthrough note, variant 116a): regulated utilities (U1) keep their own set,
// the Master's U1 points with debt to capital folded in pro rata within Financial strength (withRatiosFolded), in place of the
// Utilities set: averaged with U2 (unregulated power), it moved points onto the 12-month coverage and FCF / debt, which
// regulated utilities fail by structure (heavy capital spending funded by borrowing), and off the operating cash flow ratio.
// U2 keeps the Utilities set (the mean of U1's and U2's), as measured. Revision 119 (owner, 2026-10-27): U2 (unregulated power and
// renewables) on its own set as well (the Master's U2 points, folded as every set), so each utilities sub-sector has its own.
export const OWN_POINTS_SUBSECTORS = freeze(['U1', 'U2']);
export const SUBSECTOR_POINTS = freeze(Object.fromEntries(Object.keys(SUBSECTOR_POINTS_MASTER).map((id) => [id, OWN_POINTS_SUBSECTORS.includes(id) ? freeze(withRatiosFolded(id)) : INDUSTRY_POINTS[SUBSECTORS[id].industry]])));
export const pointsOf = (subsector) => (subsector && SUBSECTOR_POINTS[subsector]) || null;
export const SUBSECTOR_EXTRA_RATIOS = freeze({});
export const extraRatiosOf = (subsector) => (subsector && SUBSECTOR_EXTRA_RATIOS[subsector]) || {};
