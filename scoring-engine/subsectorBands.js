// Band rows by sub-sector (work-order step 5 of the Keen Consolidated Master; revision 49, owner 2026-10-23,
// docs/bands-step5-step0-2026-10.md). A sub-sector's own row for a ratio replaces its band group's row and every size band's
// row for that ratio (bandsFor in industries.js); the points stay the ratio's. The sub-sector is the one industry risk reads
// (industryRisk.js riskSubsectorOf). Numbers only: each row's source (methodology or survey, date, page) and its judgment
// points are in the source register (`subsectorBands`) and Building Keen; the product calls them industry benchmarks.
//   - C4 homebuilders and land developers (revision 49): debt / EBITDA on the standard volatility table one notch stricter, as
//     every debt / EBITDA row since revision 45 (the first point judgment); EBITDA / interest on the standard table (C4's
//     industry risk 4); liabilities / assets, gross margin and net margin from builders' surveys and rating-agency outlooks,
//     with judgment points (the register names which).
//   - Revision 50 (owner, 2026-10-23), one row each, every one a published methodology's: W3 brokers, 3PL and warehousing:
//     operating margin on the distribution methodology's grid (in place of aerospace and defense); B3 environmental and
//     waste services: EBITDA / interest on the medial volatility table (B3's industry risk 2, in place of Manufacturing's
//     standard table); B4 equipment and vehicle rental and leasing: debt / EBITDA on the standard table (the transportation
//     leasing line's risk 3) one notch stricter, the first point judgment.
//   - Revision 51 (owner, 2026-10-23): M3 chemicals: debt / EBITDA from the chemicals methodology's grid (in place of the
//     manufacturing grid), one notch stricter as since revision 45.
//   - Revision 52 (owner, 2026-10-23): M4 packaging: debt / EBITDA and operating margin from the container and the paper
//     and forest methodologies, which print the same two rows (every M4 code is a container or a paper-packaging code);
//     M2 steel and metals, by code (SUBSECTOR_CODE_BANDS): steel codes on the steel methodology, primary smelters on the
//     mining methodology; M2's other codes (foundries, secondary smelting, rolling and wire, other metal products) keep
//     their group's rows. Debt / EBITDA one notch stricter; the EBIT margin read as the operating margin.
//   - Revision 70 (owner, 2026-10-23, Part 3): Energy (E1, E2, E3, E4): the review's BETTER rows whose source is confirmed
// (source: industry data; the citation is in Keen's private source register)
//     sub-sector peer rows where a cell has 30 or more profitable, established companies; every other flagged row keeps its
//     group's row (the register's subsectorBandsPending).
//   - Revision 71 (owner, 2026-10-23, Part 3): Utilities (U1, U2): the review's BETTER rows whose source is confirmed
// (source: industry data; the citation is in Keen's private source register)
//     sub-sector peer rows where a cell has 30 or more profitable, established companies; every other flagged row keeps its
//     group's row (the register's subsectorBandsPending).
//   - Revision 72 (owner, 2026-10-23, Part 3): Healthcare (H1, H2, H3): the review's BETTER rows whose source is confirmed
// (source: industry data; the citation is in Keen's private source register)
//     sub-sector peer rows where a cell has 30 or more profitable, established companies; every other flagged row keeps its
//     group's row (the register's subsectorBandsPending).
//   - Revision 74 (owner, 2026-10-23, Part 3): Consumer products (P1, P2, P3, P4): the review's BETTER rows whose source is confirmed
// (source: industry data; the citation is in Keen's private source register)
//     sub-sector peer rows where a cell has 30 or more profitable, established companies; every other flagged row keeps its
//     group's row (the register's subsectorBandsPending).
//   - Revision 75 (owner, 2026-10-23, Part 3): Automotive, aerospace and defense (V1, V2, V3, V4): the review's BETTER rows whose source is confirmed
// (source: industry data; the citation is in Keen's private source register)
//     sub-sector peer rows where a cell has 30 or more profitable, established companies; every other flagged row keeps its
//     group's row (the register's subsectorBandsPending).
//   - Revision 76 (owner, 2026-10-23, Part 3): Transport outside wholesale and logistics (L2, L3, L4, L5): the review's BETTER rows whose source is confirmed
// (source: industry data; the citation is in Keen's private source register)
//     sub-sector peer rows where a cell has 30 or more profitable, established companies; every other flagged row keeps its
//     group's row (the register's subsectorBandsPending).
//   - Revision 77 (owner, 2026-10-23, Part 3): Airlines (L1): the review's BETTER rows whose source is confirmed
// (source: industry data; the citation is in Keen's private source register)
//     sub-sector peer rows where a cell has 30 or more profitable, established companies; every other flagged row keeps its
//     group's row (the register's subsectorBandsPending).
//   - Revision 78 (owner, 2026-10-23, Part 3): Hospitality and leisure (G1, G2): the review's BETTER rows whose source is confirmed
// (source: industry data; the citation is in Keen's private source register)
//     sub-sector peer rows where a cell has 30 or more profitable, established companies; every other flagged row keeps its
//     group's row (the register's subsectorBandsPending).
//   - Revision 79 (owner, 2026-10-23, Part 3): Telecom and media (I1, I2): the review's BETTER rows whose source is confirmed
// (source: industry data; the citation is in Keen's private source register)
//     sub-sector peer rows where a cell has 30 or more profitable, established companies; every other flagged row keeps its
//     group's row (the register's subsectorBandsPending).
//   - Revision 80 (owner, 2026-10-23, Part 3): Agriculture (A1, A2, A3): the review's BETTER rows whose source is confirmed
// (source: industry data; the citation is in Keen's private source register)
//     sub-sector peer rows where a cell has 30 or more profitable, established companies; every other flagged row keeps its
//     group's row (the register's subsectorBandsPending).
//   - Revision 81 (owner, 2026-10-23, Part 3): Mining and materials (N1, N2, N3): the review's BETTER rows whose source is confirmed
// (source: industry data; the citation is in Keen's private source register)
//     sub-sector peer rows where a cell has 30 or more profitable, established companies; every other flagged row keeps its
//     group's row (the register's subsectorBandsPending).
//   - Revision 82 (owner, 2026-10-23, Part 3): Consumer and other services (S1, S2): the review's BETTER rows whose source is confirmed
// (source: industry data; the citation is in Keen's private source register)
//     sub-sector peer rows where a cell has 30 or more profitable, established companies; every other flagged row keeps its
//     group's row (the register's subsectorBandsPending).
//   - Revision 83 (owner, 2026-10-23, Part 3): Construction (contractors) (C1, C2, C3): the review's BETTER rows whose source is confirmed
// (source: industry data; the citation is in Keen's private source register)
//     sub-sector peer rows where a cell has 30 or more profitable, established companies; every other flagged row keeps its
//     group's row (the register's subsectorBandsPending).
//   - Revision 85 (owner, 2026-10-23, Master v1.1): Wholesale and logistics (W3): W3's freight brokers (SIC 4730-4731, NAICS 488510) get their own gross margin row (SUBSECTOR_CODE_BANDS), good = the
//     brokers' industry average 14%, the group's spacing kept; warehouses keep the group's row.
//   - Revision 86 (owner, 2026-10-23, Master v1.1): Healthcare (H1, H3): no band row (points only).
//   - Revision 87 (owner, 2026-10-23, Master v1.1): Transport outside wholesale and logistics (L2, L5): L2's FCF / debt on the medial table (decision 10, the 2025 railroad section names the ratio); L5's FCF / debt on the
//     medial table its industry risk 2 selects (the v1.1 fix); L2's v1.1 points split in industryPoints.js.
//   - Revision 88 (owner, 2026-10-23, Master v1.1): Airlines (L1): no band row (points only).
//   - Revision 89 (owner, 2026-10-23, Master v1.1): Hospitality and leisure (G2): G2's FCF / debt on the standard-volatility table (the 2025 leisure section names FOCF to debt for gaming).
//   - Revision 90 (owner, 2026-10-23, Master v1.1): Telecom and media (I1, I2): I1's and I2's FCF / debt on the standard-volatility table (the 2025 telecom and media sections name FOCF to debt).
//   - Revision 91 (owner, 2026-10-23, Master v1.1): Agriculture (A1, A3): A1's liabilities / assets, operating and net margin and ROA from farm finance scorecards and extension cut-offs (no FINBIN-only
//     point); A1's (by the owner's extension) and A3's FCF / debt on the standard-volatility table.
//   - Revision 92 (owner, 2026-10-23, Master v1.1): Mining and materials (N1, N2): N2's heavy materials (SIC 1400-1499, 3240-3275) get FCF / debt on the standard table by code; N1's v1.1 points (debt / EBITDA
//     and FCF / debt scored in place of the ARO-adjusted versions).
//   - Revision 93 (owner, 2026-10-23, Master v1.1): Consumer and other services (S1, S2): S1's and S2's FCF / debt on the standard-volatility table (the 2025 business and consumer services section; S2 by the owner's
//     extension, decision 3); S2's v1.1 points split.
//   - Revision 94 (owner, 2026-10-23, Master v1.1): Consumer products (P4): P4's toy and sporting goods makers (SIC 3940-3949) get EBITDA / interest on the standard table by code.
//   - Revision 95 (owner, 2026-10-23, Master v1.1): Construction (C1, C2, C3, C4): C4's ROE and ROA from the builders' averages (derived good, judgment other points); C1-C3's contractor-survey rows held
//     (size classes not read; ROE and ROA pre-tax) and their live points split kept.
//   - Revision 96 (owner, 2026-10-23, Master v1.1): Business services: waste and rental (B3, B4): B3's and B4's graded rows from their own current methodologies (waste management, 2025-11-14; equipment and
//     transportation rental, 2025-10-10), read in Master v1.1 step 7.
//   - Revision 97 (owner, 2026-10-24): Master v1.1 step 5: the level-shift cells computed from IRS SOI Table 5.2 / Census QFR,
//     at half the measured shift (judgment: sum-over-sum aggregates against company percentiles), W2-W3, B4, E4, N2, V1, S1-S2, A3.
//   - Revision 98 (owner, 2026-10-24): A1's current ratio 2.0 / 1.5 / 1.3 / 1.0 from public farm-finance guidelines (UMN Farm Finance Scorecard, UNL,
//     Mississippi State P3712), in place of the v1.1 row held for FINBIN's permission (owner, 2026-10-24).
//   - Revision 99 (owner, 2026-10-25, V6): every sub-sector and code-scope debt / EBITDA row from a sector scorecard takes the
//     scorecard's Aaa / Aa boundary as its excellent point (source per row in the register); the volatility-table rows (C4,
//     H3, L5, G1, A2) and E4 (its grid prints no Aa / A boundary) are unchanged.
const row = (excellent, good, fair, poor) => Object.freeze({ excellent, good, fair, poor });
const C4_ROWS = {
        debtToEBITDA: row(1.5, 2, 3, 4),
        ebitdaToInterest: row(10, 6, 3, 2),
        liabilitiesToAssets: row(0.45, 0.55, 0.64, 0.74),
        grossMargin: row(0.25, 0.20, 0.17, 0.14),
        netMargin: row(0.09, 0.07, 0.04, 0)
};
export const SUBSECTOR_BANDS = Object.freeze({
    // revision 108 (owner, 2026-10-26): trucking and logistics (W2-W3), the pooled liquidity and stability rows from trucking and logistics companies, pooled across W2-W3
    W3: Object.freeze({ operatingCFRatio: row(1.1, 0.508, 0.266, 0.128), currentRatio: row(1.8, 1.41, 1.24, 0.945), quickRatio: row(1.57, 1.21, 0.975, 0.649), retainedEarningsToAssets: row(0.587, 0.294, 0.0632, -0.199), workingCapitalToAssets: row(0.124, 0.0901, 0.0519, -0.0314), operatingMargin: row(0.10, 0.07, 0.04, 0.01), cashToAssets: row(0.1577, 0.06892, 0.02415, 0.007028), liabilitiesToAssets: row(0.3818, 0.5446, 0.6951, 0.8598) }),
    B3: Object.freeze({ ebitdaToInterest: row(10, 7, 4, 2), operatingMargin: row(0.15, 0.1, 0.07, 0.04), debtToEBITDA: row(0.5, 2, 3, 4) }),
    B4: Object.freeze({ debtToEBITDA: row(0.5, 1.5, 2.5, 4), ebitdaToInterest: row(15, 10, 6, 2.5), liabilitiesToAssets: row(0.3758, 0.536, 0.6841, 0.8462) }),
    M3: Object.freeze({ debtToEBITDA: row(0.5, 2, 3, 4) }),
    M4: Object.freeze({ debtToEBITDA: row(0.5, 2, 3, 4.5), operatingMargin: row(0.20, 0.15, 0.10, 0.05) }),
    // revision 64 (work-order step 7): T1's debt / revenue, the master's row (poor 2x, a lender ceiling; the rest judgment)
    // revision 66 (work-order step 8): T1's gross margin from its own profitable, established peers (n 97; the revision-32 method)
    T1: Object.freeze({ grossMargin: row(0.818, 0.725, 0.584, 0.486) }),
    // (source: industry data; the citation is in Keen's private source register)
    C4: Object.freeze({ ...C4_ROWS, roe: row(0.6, 0.35, 0.15, 0.03), roa: row(0.21, 0.13, 0.06, 0.01) }),
    // revision 70 (owner, 2026-10-23, Part 3: Energy): the review's rows whose source is confirmed and sub-sector peer rows (cells of 30 or more)
    E1: Object.freeze({ ebitdaToInterest: row(15, 10, 6, 2.5) }),
    E2: Object.freeze({ operatingCFRatio: row(3.54, 1.04, 0.438, 0.28), cashToAssets: row(0.146, 0.0907, 0.0521, 0.0184), currentRatio: row(4.1, 2.21, 1.52, 1.2), quickRatio: row(3.19, 1.46, 1.07, 0.725), liabilitiesToAssets: row(0.234, 0.367, 0.537, 0.783), ebitdaToInterest: row(10, 7, 4, 2), roe: row(0.203, 0.0844, -0.0216, -0.256), operatingMargin: row(0.2, 0.15, 0.1, 0.05), netMargin: row(0.17, 0.0534, -0.0228, -0.097), roa: row(0.116, 0.0368, -0.0184, -0.0791), retainedEarningsToAssets: row(0.358, 0.0312, -0.31, -1.1), workingCapitalToAssets: row(0.271, 0.165, 0.0748, 0.0273), debtToEBITDA: row(0.5, 2, 3, 4) }),
    E3: Object.freeze({ operatingCFRatio: row(2.37, 1.63, 0.912, 0.559), cashToAssets: row(0.0093, 0.00396, 0.00161, 0.000256), currentRatio: row(1.13, 0.898, 0.718, 0.518), quickRatio: row(0.805, 0.597, 0.452, 0.275), liabilitiesToAssets: row(0.537, 0.608, 0.708, 0.818), debtToEBITDA: row(0.5, 3.5, 4.5, 5.5), ebitdaToInterest: row(10, 5, 2.5, 1), roe: row(0.257, 0.101, 0.0448, 0.000472), operatingMargin: row(0.413, 0.236, 0.107, 0.0345), grossMargin: row(0.784, 0.482, 0.255, 0.153), netMargin: row(0.301, 0.119, 0.0317, 0.002), roa: row(0.0699, 0.0363, 0.0133, 0.00228), workingCapitalToAssets: row(0.00527, -0.0087, -0.021, -0.0408) }),
    E4: Object.freeze({ debtToEBITDA: row(1.5, 2, 3, 4), cashToAssets: row(0.1597, 0.0698, 0.02445, 0.007117), currentRatio: row(2.729, 1.305, 0.755, 0.5667), quickRatio: row(2.202, 0.9418, 0.4945, 0.3451), liabilitiesToAssets: row(0.4036, 0.5758, 0.7348, 0.9089), retainedEarningsToAssets: row(0.1438, -0.06285, -0.2752, -0.6982), workingCapitalToAssets: row(0.145, 0.02841, -0.02709, -0.06519) }),
    // revision 71 (owner, 2026-10-23, Part 3: Utilities): the review's rows whose source is confirmed and sub-sector peer rows (cells of 30 or more)
    // revision 111 (owner, 2026-10-27; D1): U1 and U2 on their own cash / assets and liabilities / assets rows, from the utilities'
    // profitable, established companies pooled across U1 and U2 (115 companies; docs/utilities-and-loss-ratios-step0-2026-10.md)
    // revision 119 (owner, 2026-10-27): U1's debt / EBITDA on the low-volatility table as published (3 / 4 / 5 / 6x), without
    // revision 45's notch, on the same scale as its EBITDA / interest and FCF / debt (docs/scoring-revision-119-2026-10.md)
    U1: Object.freeze({ cashToAssets: row(0.0192, 0.0056, 0.00193, 0.000525), liabilitiesToAssets: row(0.647, 0.696, 0.74, 0.8), debtToEBITDA: row(3, 4, 5, 6) }),
    U2: Object.freeze({ cashToAssets: row(0.0192, 0.0056, 0.00193, 0.000525), liabilitiesToAssets: row(0.647, 0.696, 0.74, 0.8) }),
    // revision 72 (owner, 2026-10-23, Part 3: Healthcare): the review's rows whose source is confirmed and sub-sector peer rows (cells of 30 or more)
    H1: Object.freeze({ debtToEBITDA: row(0.5, 2.5, 3.5, 4.5) }),
    H2: Object.freeze({ operatingCFRatio: row(0.933, 0.594, 0.358, 0.121), cashToAssets: row(0.34, 0.174, 0.0731, 0.0292), currentRatio: row(5.03, 2.88, 1.89, 1.34), quickRatio: row(3.51, 1.8, 1.14, 0.801), liabilitiesToAssets: row(0.21, 0.38, 0.55, 0.681), roe: row(0.155, 0.0792, 0.033, -0.0387), operatingMargin: row(0.2, 0.15, 0.1, 0.05), grossMargin: row(0.694, 0.589, 0.479, 0.389), netMargin: row(0.15, 0.0742, 0.0244, -0.0369), roa: row(0.0993, 0.0505, 0.0168, -0.0301), retainedEarningsToAssets: row(0.446, 0.183, -0.152, -1.34), workingCapitalToAssets: row(0.495, 0.317, 0.143, 0.0656), debtToEBITDA: row(0.5, 2, 3, 4.5), fcfToDebt: row(0.2, 0.1, 0.05, 0), ebitdaToInterest: row(10, 7, 4, 2) }),
    H3: Object.freeze({ operatingCFRatio: row(0.947, 0.537, 0.295, 0.154), cashToAssets: row(0.136, 0.0551, 0.0241, 0.0107), currentRatio: row(1.93, 1.39, 1.06, 0.852), quickRatio: row(1.71, 1.07, 0.858, 0.625), liabilitiesToAssets: row(0.415, 0.596, 0.824, 1.04), debtToEBITDA: row(1.5, 2, 3, 4), ebitdaToInterest: row(10, 6, 3, 2), fcfToDebt: row(0.25, 0.15, 0.1, 0.05), roe: row(0.164, 0.0971, 0.0375, -0.125), operatingMargin: row(0.142, 0.085, 0.0506, 0.0185), netMargin: row(0.0719, 0.0436, 0.00696, -0.0401), roa: row(0.0611, 0.0374, 0.00621, -0.0229), retainedEarningsToAssets: row(0.228, 0.00498, -0.164, -0.51), workingCapitalToAssets: row(0.183, 0.0571, 0.00731, -0.0264) }),
    // revision 74 (owner, 2026-10-23, Part 3: Consumer products): the review's rows whose source is confirmed and sub-sector peer rows (cells of 30 or more)
    P1: Object.freeze({ operatingMargin: row(0.2, 0.15, 0.125, 0.1), debtToEBITDA: row(0.75, 2.5, 3.5, 4.5) }),
    P2: Object.freeze({ operatingMargin: row(0.2, 0.15, 0.125, 0.1), debtToEBITDA: row(0.75, 2.5, 3.5, 4.5) }),
    P3: Object.freeze({ debtToEBITDA: row(0.5, 2, 3, 4) }),
    P4: Object.freeze({ operatingCFRatio: row(0.483, 0.385, 0.248, 0.0897), cashToAssets: row(0.217, 0.128, 0.0414, 0.0167), currentRatio: row(2.91, 1.9, 1.6, 1.14), quickRatio: row(1.51, 1.13, 0.721, 0.468), liabilitiesToAssets: row(0.351, 0.515, 0.64, 0.823), debtToEBITDA: row(0.5, 2, 3, 4), roe: row(0.18, 0.106, 0.046, 0.00885), grossMargin: row(0.503, 0.393, 0.286, 0.213), netMargin: row(0.0654, 0.0436, 0.0195, 0.00127), roa: row(0.0801, 0.0514, 0.0225, 0.00176), retainedEarningsToAssets: row(0.543, 0.341, -0.0551, -0.553), workingCapitalToAssets: row(0.387, 0.248, 0.151, 0.0255), operatingMargin: row(0.17, 0.13, 0.1, 0.07) }),
    // revision 75 (owner, 2026-10-23, Part 3: Automotive, aerospace and defense): the review's rows whose source is confirmed and sub-sector peer rows (cells of 30 or more)
    V1: Object.freeze({ debtToEBITDA: row(0.5, 2.5, 3.5, 4.5), fcfToDebt: row(0.2, 0.1, 0.05, 0), operatingMargin: row(0.1, 0.07, 0.04, 0.01), cashToAssets: row(0.1595, 0.06973, 0.02443, 0.00711), currentRatio: row(2.863, 1.994, 1.442, 1.074), quickRatio: row(1.52, 1.044, 0.7376, 0.4765), liabilitiesToAssets: row(0.3541, 0.5051, 0.6446, 0.7973), roe: row(0.1396, 0.06864, 0.01424, -0.05676), grossMargin: row(0.4252, 0.3052, 0.1982, 0.1372), netMargin: row(0.07931, 0.03801, 0.006709, -0.0228), roa: row(0.06889, 0.03849, 0.009289, -0.01829), retainedEarningsToAssets: row(0.5289, 0.3099, 0.04451, -0.3221), workingCapitalToAssets: row(0.3293, 0.1983, 0.09548, 0.01111) }),
    V2: Object.freeze({ operatingCFRatio: row(0.553, 0.309, 0.204, 0.0691), cashToAssets: row(0.118, 0.0761, 0.0413, 0.0209), currentRatio: row(2.43, 1.82, 1.44, 1.19), quickRatio: row(1.34, 1.02, 0.749, 0.522), liabilitiesToAssets: row(0.525, 0.657, 0.769, 0.926), debtToEBITDA: row(0.5, 1.5, 2.5, 4), ebitdaToInterest: row(15, 10, 6, 2.5), roe: row(0.161, 0.109, 0.0615, -0.0143), grossMargin: row(0.259, 0.192, 0.14, 0.107), netMargin: row(0.051, 0.0312, 0.0111, -0.0156), roa: row(0.0625, 0.0388, 0.0136, -0.0197), retainedEarningsToAssets: row(0.463, 0.216, -0.0393, -1.11), workingCapitalToAssets: row(0.292, 0.204, 0.137, 0.0701), operatingMargin: row(0.1, 0.07, 0.04, 0.01) }),
    // revision 105 (owner, 2026-10-26): aerospace and defense (V3), its own liquidity and stability rows from aerospace and defense companies
    V3: Object.freeze({ operatingCFRatio: row(0.586, 0.331, 0.176, 0.0437), currentRatio: row(3.3, 2.39, 1.42, 1.17), quickRatio: row(1.93, 1.03, 0.67, 0.4), retainedEarningsToAssets: row(0.509, 0.303, -0.124, -0.768), workingCapitalToAssets: row(0.386, 0.261, 0.124, 0.0518), operatingMargin: row(0.15, 0.1, 0.07, 0.04), debtToEBITDA: row(0.5, 2, 3, 4), ebitdaToInterest: row(10, 5, 2.5, 1) }),
    // revision 76 (owner, 2026-10-23, Part 3: Transport outside wholesale and logistics): the review's rows whose source is confirmed and sub-sector peer rows (cells of 30 or more)
    L2: Object.freeze({ debtToEBITDA: row(0.5, 2.5, 3.5, 4.5), ebitdaToInterest: row(10, 5, 2.5, 1), operatingMargin: row(0.2, 0.15, 0.1, 0.05), fcfToDebt: row(0.175, 0.095, 0.05, 0) }),
    L3: Object.freeze({ debtToEBITDA: row(0.5, 2, 3, 4.5), operatingMargin: row(0.25, 0.2, 0.15, 0.1) }),
    L4: Object.freeze({ debtToEBITDA: row(0.5, 2.5, 3.5, 4.5), ebitdaToInterest: row(10, 5, 2.5, 1), operatingMargin: row(0.2, 0.15, 0.1, 0.05) }),
    L5: Object.freeze({ debtToEBITDA: row(1.75, 2.5, 3.5, 4.5), ebitdaToInterest: row(9, 5, 2.75, 1.75), fcfToDebt: row(0.175, 0.095, 0.05, 0) }),
    // revision 77 (owner, 2026-10-23, Part 3: Airlines): the review's rows whose source is confirmed and sub-sector peer rows (cells of 30 or more)
    L1: Object.freeze({ operatingMargin: row(0.2, 0.15, 0.1, 0.05), debtToEBITDA: row(0.5, 2, 3, 4.5) }),
    // revision 78 (owner, 2026-10-23, Part 3: Hospitality and leisure): the review's rows whose source is confirmed and sub-sector peer rows (cells of 30 or more)
    // revision 104 (owner, 2026-10-26): G1's own current ratio, quick ratio and working capital / assets from its 27 profitable,
    // established companies (the owner's override of the 30-company minimum: Manufacturing's rows came from an unrelated group)
    G1: Object.freeze({ currentRatio: row(1.36, 1.09, 0.83, 0.639), quickRatio: row(1.1, 0.813, 0.598, 0.402), workingCapitalToAssets: row(0.0421, 0.0116, -0.0227, -0.0723), cashToAssets: row(0.0868, 0.0549, 0.0402, 0.0251), liabilitiesToAssets: row(0.512, 0.753, 0.897, 1.04), debtToEBITDA: row(1.5, 2, 3, 4), fcfToDebt: row(0.25, 0.15, 0.1, 0.05), roe: row(0.339, 0.0848, 0.0166, -0.0551), operatingMargin: row(0.207, 0.14, 0.0942, 0.0387), netMargin: row(0.117, 0.0586, 0.012, -0.0257), roa: row(0.057, 0.0246, 0.00568, -0.0118), retainedEarningsToAssets: row(0.28, 0.0313, -0.097, -0.441) }),
    G2: Object.freeze({ operatingCFRatio: row(0.994, 0.66, 0.391, 0.214), cashToAssets: row(0.162, 0.078, 0.0337, 0.0165), currentRatio: row(1.83, 0.954, 0.576, 0.33), quickRatio: row(1.25, 0.754, 0.384, 0.153), liabilitiesToAssets: row(0.501, 0.692, 0.944, 1.18), debtToEBITDA: row(0.5, 2, 3, 4.5), roe: row(0.201, 0.116, 0.0579, 0.0154), operatingMargin: row(0.35, 0.25, 0.15, 0.1), netMargin: row(0.117, 0.0633, 0.0276, -0.0162), roa: row(0.0552, 0.0414, 0.0156, -0.00767), retainedEarningsToAssets: row(0.245, 0.0577, -0.0825, -0.37), workingCapitalToAssets: row(0.0844, -0.0108, -0.0771, -0.156), fcfToDebt: row(0.25, 0.15, 0.1, 0.05) }),
    // revision 79 (owner, 2026-10-23, Part 3: Telecom and media): the review's rows whose source is confirmed and sub-sector peer rows (cells of 30 or more)
    I1: Object.freeze({ operatingCFRatio: row(1.28, 0.871, 0.521, 0.29), cashToAssets: row(0.136, 0.0418, 0.0153, 0.00698), currentRatio: row(2.05, 1.27, 0.805, 0.519), quickRatio: row(1.69, 0.893, 0.556, 0.364), liabilitiesToAssets: row(0.567, 0.696, 0.888, 1.15), debtToEBITDA: row(0.5, 2, 3, 4), roe: row(0.194, 0.0745, -0.0149, -0.219), netMargin: row(0.124, 0.0478, -0.00572, -0.0762), roa: row(0.0538, 0.0242, -0.0026, -0.0338), retainedEarningsToAssets: row(0.174, -0.00685, -0.266, -1.2), workingCapitalToAssets: row(0.114, 0.0259, -0.0258, -0.0821), fcfToDebt: row(0.25, 0.15, 0.1, 0.05) }),
    I2: Object.freeze({ operatingCFRatio: row(0.62, 0.406, 0.211, 0.0443), cashToAssets: row(0.117, 0.0459, 0.0267, 0.0115), currentRatio: row(2.25, 1.46, 0.913, 0.565), quickRatio: row(1.85, 1.15, 0.705, 0.427), liabilitiesToAssets: row(0.567, 0.704, 0.882, 1.19), debtToEBITDA: row(0.5, 1.5, 2.5, 4.25), netMargin: row(0.105, 0.0452, -0.00823, -0.128), roa: row(0.0555, 0.0181, -0.00579, -0.0627), retainedEarningsToAssets: row(0.195, -0.0148, -0.442, -1.7), workingCapitalToAssets: row(0.12, 0.0536, -0.0184, -0.283), fcfToDebt: row(0.25, 0.15, 0.1, 0.05) }),
    // revision 80 (owner, 2026-10-23, Part 3: Agriculture): the review's rows whose source is confirmed and sub-sector peer rows (cells of 30 or more)
    A1: Object.freeze({ debtToEBITDA: row(0.5, 2, 3, 4), ebitdaToInterest: row(10, 7, 4, 2), liabilitiesToAssets: row(0.3, 0.4, 0.5, 0.6), operatingMargin: row(0.25, 0.2, 0.15, 0.1), netMargin: row(0.2, 0.15, 0.1, 0.05), roa: row(0.08, 0.06, 0.04, 0.01), fcfToDebt: row(0.25, 0.15, 0.1, 0.05), currentRatio: row(2, 1.5, 1.3, 1) }),
    A2: Object.freeze({ debtToEBITDA: row(1.5, 2, 3, 4), fcfToDebt: row(0.25, 0.15, 0.1, 0.05) }),
    A3: Object.freeze({ debtToEBITDA: row(0.5, 2, 3, 4), ebitdaToInterest: row(10, 7, 4, 2), fcfToDebt: row(0.25, 0.15, 0.1, 0.05), liabilitiesToAssets: row(0.4139, 0.5904, 0.7534, 0.932), grossMargin: row(0.535, 0.391, 0.306, 0.225) }),
    // revision 81 (owner, 2026-10-23, Part 3: Mining and materials): the review's rows whose source is confirmed and sub-sector peer rows (cells of 30 or more)
    // revision 106 (owner, 2026-10-26): mining and materials (N1-N3), the pooled liquidity and stability rows from mining and materials companies, pooled across N1-N3
    N1: Object.freeze({ operatingCFRatio: row(1.28, 0.753, 0.432, 0.179), currentRatio: row(2.66, 2.1, 1.67, 1.25), quickRatio: row(1.56, 1.12, 0.813, 0.567), retainedEarningsToAssets: row(0.342, 0.155, -0.0696, -0.764), workingCapitalToAssets: row(0.228, 0.156, 0.0929, 0.0182), operatingMargin: row(0.25, 0.2, 0.15, 0.1), debtToEBITDA: row(0.5, 2, 3, 4) }),
    // revision 106 (owner, 2026-10-26): mining and materials (N1-N3), the pooled liquidity and stability rows from mining and materials companies, pooled across N1-N3
    N2: Object.freeze({ operatingCFRatio: row(1.28, 0.753, 0.432, 0.179), debtToEBITDA: row(0.5, 2, 3.5, 4.5), operatingMargin: row(0.2, 0.15, 0.1, 0.05), cashToAssets: row(0.1886, 0.08246, 0.02889, 0.008407), currentRatio: row(2.484, 1.739, 1.132, 0.7112), quickRatio: row(1.422, 0.9635, 0.6313, 0.4404), liabilitiesToAssets: row(0.3848, 0.549, 0.7006, 0.8666), roe: row(0.1813, 0.1033, 0.04318, -0.02132), grossMargin: row(0.4302, 0.2962, 0.2082, 0.1522), netMargin: row(0.0919, 0.0521, 0.0206, -0.0257), roa: row(0.07424, 0.04464, 0.01654, -0.01276), retainedEarningsToAssets: row(0.3978, 0.1548, -0.0335, -0.4992), workingCapitalToAssets: row(0.2353, 0.1343, 0.03901, -0.02639) }),
    // revision 106 (owner, 2026-10-26): mining and materials (N1-N3), the pooled liquidity and stability rows from mining and materials companies, pooled across N1-N3
    N3: Object.freeze({ operatingCFRatio: row(1.28, 0.753, 0.432, 0.179), currentRatio: row(2.66, 2.1, 1.67, 1.25), quickRatio: row(1.56, 1.12, 0.813, 0.567), retainedEarningsToAssets: row(0.342, 0.155, -0.0696, -0.764), workingCapitalToAssets: row(0.228, 0.156, 0.0929, 0.0182), debtToEBITDA: row(0.5, 2, 3, 4.5), operatingMargin: row(0.2, 0.15, 0.1, 0.05), ebitdaToInterest: row(10, 7, 4, 2) }),
    // revision 82 (owner, 2026-10-23, Part 3: Consumer and other services): the review's rows whose source is confirmed and sub-sector peer rows (cells of 30 or more)
    // revision 107 (owner, 2026-10-26): consumer and other services (S1-S2), the pooled liquidity and stability rows from consumer and other services companies, pooled across S1-S2
    S1: Object.freeze({ operatingCFRatio: row(1.13, 0.585, 0.288, 0.0049), currentRatio: row(3.41, 1.78, 0.963, 0.564), quickRatio: row(2.84, 1.28, 0.607, 0.336), retainedEarningsToAssets: row(0.349, 0.0939, -0.151, -1.92), workingCapitalToAssets: row(0.329, 0.105, 0.000924, -0.206), debtToEBITDA: row(0.5, 2, 3, 4.5), operatingMargin: row(0.25, 0.2, 0.15, 0.1), fcfToDebt: row(0.25, 0.15, 0.1, 0.05), liabilitiesToAssets: row(0.3487, 0.4974, 0.6348, 0.7853) }),
    // revision 107 (owner, 2026-10-26): consumer and other services (S1-S2), the pooled liquidity and stability rows from consumer and other services companies, pooled across S1-S2
    S2: Object.freeze({ operatingCFRatio: row(1.13, 0.585, 0.288, 0.0049), currentRatio: row(3.41, 1.78, 0.963, 0.564), quickRatio: row(2.84, 1.28, 0.607, 0.336), retainedEarningsToAssets: row(0.349, 0.0939, -0.151, -1.92), workingCapitalToAssets: row(0.329, 0.105, 0.000924, -0.206), debtToEBITDA: row(0.5, 2, 3, 4.5), operatingMargin: row(0.25, 0.2, 0.15, 0.1), fcfToDebt: row(0.25, 0.15, 0.1, 0.05), liabilitiesToAssets: row(0.4195, 0.5983, 0.7636, 0.9446), roe: row(0.262, 0.184, 0.1239, 0.05939), netMargin: row(0.1286, 0.08883, 0.05733, 0.01103), roa: row(0.1077, 0.07813, 0.05003, 0.02073) }),
    // revision 83 (owner, 2026-10-23, Part 3: Construction (contractors)): the review's rows whose source is confirmed and sub-sector peer rows (cells of 30 or more)
    // revision 109 (owner, 2026-10-26): contractors (C1-C3), the pooled liquidity and stability rows from contractors, pooled across C1-C3
    C1: Object.freeze({ operatingCFRatio: row(0.458, 0.256, 0.135, -0.0358), currentRatio: row(1.89, 1.56, 1.36, 1.17), retainedEarningsToAssets: row(0.315, 0.222, 0.062, -0.185), workingCapitalToAssets: row(0.261, 0.196, 0.119, 0.0491), debtToEBITDA: row(0.5, 1.5, 2.5, 4), ebitdaToInterest: row(10, 7, 4, 2) }),
    // revision 109 (owner, 2026-10-26): contractors (C1-C3), the pooled liquidity and stability rows from contractors, pooled across C1-C3
    C2: Object.freeze({ operatingCFRatio: row(0.458, 0.256, 0.135, -0.0358), currentRatio: row(1.89, 1.56, 1.36, 1.17), retainedEarningsToAssets: row(0.315, 0.222, 0.062, -0.185), workingCapitalToAssets: row(0.261, 0.196, 0.119, 0.0491), debtToEBITDA: row(0.5, 1.5, 2.5, 4), ebitdaToInterest: row(10, 7, 4, 2) }),
    // revision 109 (owner, 2026-10-26): contractors (C1-C3), the pooled liquidity and stability rows from contractors, pooled across C1-C3
    C3: Object.freeze({ operatingCFRatio: row(0.458, 0.256, 0.135, -0.0358), currentRatio: row(1.89, 1.56, 1.36, 1.17), retainedEarningsToAssets: row(0.315, 0.222, 0.062, -0.185), workingCapitalToAssets: row(0.261, 0.196, 0.119, 0.0491), debtToEBITDA: row(0.5, 1.5, 2.5, 4), ebitdaToInterest: row(10, 7, 4, 2) }),
    // revision 108 (owner, 2026-10-26): trucking and logistics (W2-W3), the pooled liquidity and stability rows from trucking and logistics companies, pooled across W2-W3
    W2: Object.freeze({ operatingCFRatio: row(1.1, 0.508, 0.266, 0.128), currentRatio: row(1.8, 1.41, 1.24, 0.945), quickRatio: row(1.57, 1.21, 0.975, 0.649), retainedEarningsToAssets: row(0.587, 0.294, 0.0632, -0.199), workingCapitalToAssets: row(0.124, 0.0901, 0.0519, -0.0314), liabilitiesToAssets: row(0.4504, 0.6424, 0.8199, 1.014) })
});
// where each row comes from, for the band-source tag: 'industry benchmark' (a published methodology's table) or
// 'sub-sector' (the sub-sector's own sources and judgment)
export const SUBSECTOR_BAND_ORIGIN = Object.freeze({
    C4: Object.freeze({ debtToEBITDA: 'industry benchmark', ebitdaToInterest: 'industry benchmark', liabilitiesToAssets: 'sub-sector', grossMargin: 'sub-sector', netMargin: 'sub-sector', roe: 'sub-sector', roa: 'sub-sector' }),
    W3: Object.freeze({ operatingCFRatio: 'sub-sector', currentRatio: 'sub-sector', quickRatio: 'sub-sector', retainedEarningsToAssets: 'sub-sector', workingCapitalToAssets: 'sub-sector', operatingMargin: 'industry benchmark', cashToAssets: 'sub-sector', liabilitiesToAssets: 'sub-sector' }),
    B3: Object.freeze({ ebitdaToInterest: 'industry benchmark', operatingMargin: 'industry benchmark', debtToEBITDA: 'industry benchmark' }),
    B4: Object.freeze({ debtToEBITDA: 'industry benchmark', ebitdaToInterest: 'industry benchmark', liabilitiesToAssets: 'sub-sector' }),
    M3: Object.freeze({ debtToEBITDA: 'industry benchmark' }),
    M4: Object.freeze({ debtToEBITDA: 'industry benchmark', operatingMargin: 'industry benchmark' }),
    T1: Object.freeze({ grossMargin: 'sub-sector' }),
    E1: Object.freeze({ ebitdaToInterest: 'industry benchmark' }),
    E2: Object.freeze({ operatingCFRatio: 'sub-sector', cashToAssets: 'sub-sector', currentRatio: 'sub-sector', quickRatio: 'sub-sector', liabilitiesToAssets: 'sub-sector', ebitdaToInterest: 'industry benchmark', roe: 'sub-sector', operatingMargin: 'industry benchmark', netMargin: 'sub-sector', roa: 'sub-sector', retainedEarningsToAssets: 'sub-sector', workingCapitalToAssets: 'sub-sector', debtToEBITDA: 'industry benchmark' }),
    E3: Object.freeze({ operatingCFRatio: 'sub-sector', cashToAssets: 'sub-sector', currentRatio: 'sub-sector', quickRatio: 'sub-sector', liabilitiesToAssets: 'sub-sector', debtToEBITDA: 'industry benchmark', ebitdaToInterest: 'industry benchmark', roe: 'sub-sector', operatingMargin: 'sub-sector', grossMargin: 'sub-sector', netMargin: 'sub-sector', roa: 'sub-sector', workingCapitalToAssets: 'sub-sector' }),
    E4: Object.freeze({ debtToEBITDA: 'industry benchmark', cashToAssets: 'sub-sector', currentRatio: 'sub-sector', quickRatio: 'sub-sector', liabilitiesToAssets: 'sub-sector', retainedEarningsToAssets: 'sub-sector', workingCapitalToAssets: 'sub-sector' }),
    U1: Object.freeze({ cashToAssets: 'sub-sector', liabilitiesToAssets: 'sub-sector', debtToEBITDA: 'industry benchmark' }),
    U2: Object.freeze({ cashToAssets: 'sub-sector', liabilitiesToAssets: 'sub-sector' }),
    H1: Object.freeze({ debtToEBITDA: 'industry benchmark' }),
    H2: Object.freeze({ operatingCFRatio: 'sub-sector', cashToAssets: 'sub-sector', currentRatio: 'sub-sector', quickRatio: 'sub-sector', liabilitiesToAssets: 'sub-sector', roe: 'sub-sector', operatingMargin: 'industry benchmark', grossMargin: 'sub-sector', netMargin: 'sub-sector', roa: 'sub-sector', retainedEarningsToAssets: 'sub-sector', workingCapitalToAssets: 'sub-sector', debtToEBITDA: 'industry benchmark', fcfToDebt: 'industry benchmark', ebitdaToInterest: 'industry benchmark' }),
    H3: Object.freeze({ operatingCFRatio: 'sub-sector', cashToAssets: 'sub-sector', currentRatio: 'sub-sector', quickRatio: 'sub-sector', liabilitiesToAssets: 'sub-sector', debtToEBITDA: 'industry benchmark', ebitdaToInterest: 'industry benchmark', fcfToDebt: 'industry benchmark', roe: 'sub-sector', operatingMargin: 'sub-sector', netMargin: 'sub-sector', roa: 'sub-sector', retainedEarningsToAssets: 'sub-sector', workingCapitalToAssets: 'sub-sector' }),
    P1: Object.freeze({ operatingMargin: 'industry benchmark', debtToEBITDA: 'industry benchmark' }),
    P2: Object.freeze({ operatingMargin: 'industry benchmark', debtToEBITDA: 'industry benchmark' }),
    P3: Object.freeze({ debtToEBITDA: 'industry benchmark' }),
    P4: Object.freeze({ operatingCFRatio: 'sub-sector', cashToAssets: 'sub-sector', currentRatio: 'sub-sector', quickRatio: 'sub-sector', liabilitiesToAssets: 'sub-sector', debtToEBITDA: 'industry benchmark', roe: 'sub-sector', grossMargin: 'sub-sector', netMargin: 'sub-sector', roa: 'sub-sector', retainedEarningsToAssets: 'sub-sector', workingCapitalToAssets: 'sub-sector', operatingMargin: 'industry benchmark' }),
    V1: Object.freeze({ debtToEBITDA: 'industry benchmark', fcfToDebt: 'industry benchmark', operatingMargin: 'industry benchmark', cashToAssets: 'sub-sector', currentRatio: 'sub-sector', quickRatio: 'sub-sector', liabilitiesToAssets: 'sub-sector', roe: 'sub-sector', grossMargin: 'sub-sector', netMargin: 'sub-sector', roa: 'sub-sector', retainedEarningsToAssets: 'sub-sector', workingCapitalToAssets: 'sub-sector' }),
    V2: Object.freeze({ operatingCFRatio: 'sub-sector', cashToAssets: 'sub-sector', currentRatio: 'sub-sector', quickRatio: 'sub-sector', liabilitiesToAssets: 'sub-sector', debtToEBITDA: 'industry benchmark', ebitdaToInterest: 'industry benchmark', roe: 'sub-sector', grossMargin: 'sub-sector', netMargin: 'sub-sector', roa: 'sub-sector', retainedEarningsToAssets: 'sub-sector', workingCapitalToAssets: 'sub-sector', operatingMargin: 'industry benchmark' }),
    V3: Object.freeze({ operatingCFRatio: 'sub-sector', currentRatio: 'sub-sector', quickRatio: 'sub-sector', retainedEarningsToAssets: 'sub-sector', workingCapitalToAssets: 'sub-sector', operatingMargin: 'industry benchmark', debtToEBITDA: 'industry benchmark', ebitdaToInterest: 'industry benchmark' }),
    L2: Object.freeze({ debtToEBITDA: 'industry benchmark', ebitdaToInterest: 'industry benchmark', operatingMargin: 'industry benchmark', fcfToDebt: 'industry benchmark' }),
    L3: Object.freeze({ debtToEBITDA: 'industry benchmark', operatingMargin: 'industry benchmark' }),
    L4: Object.freeze({ debtToEBITDA: 'industry benchmark', ebitdaToInterest: 'industry benchmark', operatingMargin: 'industry benchmark' }),
    L5: Object.freeze({ debtToEBITDA: 'industry benchmark', ebitdaToInterest: 'industry benchmark', fcfToDebt: 'industry benchmark' }),
    L1: Object.freeze({ operatingMargin: 'industry benchmark', debtToEBITDA: 'industry benchmark' }),
    G1: Object.freeze({ currentRatio: 'sub-sector', quickRatio: 'sub-sector', workingCapitalToAssets: 'sub-sector', cashToAssets: 'sub-sector', liabilitiesToAssets: 'sub-sector', debtToEBITDA: 'industry benchmark', fcfToDebt: 'industry benchmark', roe: 'sub-sector', operatingMargin: 'sub-sector', netMargin: 'sub-sector', roa: 'sub-sector', retainedEarningsToAssets: 'sub-sector' }),
    G2: Object.freeze({ operatingCFRatio: 'sub-sector', cashToAssets: 'sub-sector', currentRatio: 'sub-sector', quickRatio: 'sub-sector', liabilitiesToAssets: 'sub-sector', debtToEBITDA: 'industry benchmark', roe: 'sub-sector', operatingMargin: 'industry benchmark', netMargin: 'sub-sector', roa: 'sub-sector', retainedEarningsToAssets: 'sub-sector', workingCapitalToAssets: 'sub-sector', fcfToDebt: 'industry benchmark' }),
    I1: Object.freeze({ operatingCFRatio: 'sub-sector', cashToAssets: 'sub-sector', currentRatio: 'sub-sector', quickRatio: 'sub-sector', liabilitiesToAssets: 'sub-sector', debtToEBITDA: 'industry benchmark', roe: 'sub-sector', netMargin: 'sub-sector', roa: 'sub-sector', retainedEarningsToAssets: 'sub-sector', workingCapitalToAssets: 'sub-sector', fcfToDebt: 'industry benchmark' }),
    I2: Object.freeze({ operatingCFRatio: 'sub-sector', cashToAssets: 'sub-sector', currentRatio: 'sub-sector', quickRatio: 'sub-sector', liabilitiesToAssets: 'sub-sector', debtToEBITDA: 'industry benchmark', netMargin: 'sub-sector', roa: 'sub-sector', retainedEarningsToAssets: 'sub-sector', workingCapitalToAssets: 'sub-sector', fcfToDebt: 'industry benchmark' }),
    A1: Object.freeze({ debtToEBITDA: 'industry benchmark', ebitdaToInterest: 'industry benchmark', liabilitiesToAssets: 'sub-sector', operatingMargin: 'sub-sector', netMargin: 'sub-sector', roa: 'sub-sector', fcfToDebt: 'industry benchmark', currentRatio: 'sub-sector' }),
    A2: Object.freeze({ debtToEBITDA: 'industry benchmark', fcfToDebt: 'industry benchmark' }),
    A3: Object.freeze({ debtToEBITDA: 'industry benchmark', ebitdaToInterest: 'industry benchmark', fcfToDebt: 'industry benchmark', liabilitiesToAssets: 'sub-sector', grossMargin: 'sub-sector' }),
    N1: Object.freeze({ operatingCFRatio: 'sub-sector', currentRatio: 'sub-sector', quickRatio: 'sub-sector', retainedEarningsToAssets: 'sub-sector', workingCapitalToAssets: 'sub-sector', operatingMargin: 'industry benchmark', debtToEBITDA: 'industry benchmark' }),
    N2: Object.freeze({ operatingCFRatio: 'sub-sector', debtToEBITDA: 'industry benchmark', operatingMargin: 'industry benchmark', cashToAssets: 'sub-sector', currentRatio: 'sub-sector', quickRatio: 'sub-sector', liabilitiesToAssets: 'sub-sector', roe: 'sub-sector', grossMargin: 'sub-sector', netMargin: 'sub-sector', roa: 'sub-sector', retainedEarningsToAssets: 'sub-sector', workingCapitalToAssets: 'sub-sector' }),
    N3: Object.freeze({ operatingCFRatio: 'sub-sector', currentRatio: 'sub-sector', quickRatio: 'sub-sector', retainedEarningsToAssets: 'sub-sector', workingCapitalToAssets: 'sub-sector', debtToEBITDA: 'industry benchmark', operatingMargin: 'industry benchmark', ebitdaToInterest: 'industry benchmark' }),
    S1: Object.freeze({ operatingCFRatio: 'sub-sector', currentRatio: 'sub-sector', quickRatio: 'sub-sector', retainedEarningsToAssets: 'sub-sector', workingCapitalToAssets: 'sub-sector', debtToEBITDA: 'industry benchmark', operatingMargin: 'industry benchmark', fcfToDebt: 'industry benchmark', liabilitiesToAssets: 'sub-sector' }),
    S2: Object.freeze({ operatingCFRatio: 'sub-sector', currentRatio: 'sub-sector', quickRatio: 'sub-sector', retainedEarningsToAssets: 'sub-sector', workingCapitalToAssets: 'sub-sector', debtToEBITDA: 'industry benchmark', operatingMargin: 'industry benchmark', fcfToDebt: 'industry benchmark', liabilitiesToAssets: 'sub-sector', roe: 'sub-sector', netMargin: 'sub-sector', roa: 'sub-sector' }),
    C1: Object.freeze({ operatingCFRatio: 'sub-sector', currentRatio: 'sub-sector', retainedEarningsToAssets: 'sub-sector', workingCapitalToAssets: 'sub-sector', debtToEBITDA: 'industry benchmark', ebitdaToInterest: 'industry benchmark' }),
    C2: Object.freeze({ operatingCFRatio: 'sub-sector', currentRatio: 'sub-sector', retainedEarningsToAssets: 'sub-sector', workingCapitalToAssets: 'sub-sector', debtToEBITDA: 'industry benchmark', ebitdaToInterest: 'industry benchmark' }),
    C3: Object.freeze({ operatingCFRatio: 'sub-sector', currentRatio: 'sub-sector', retainedEarningsToAssets: 'sub-sector', workingCapitalToAssets: 'sub-sector', debtToEBITDA: 'industry benchmark', ebitdaToInterest: 'industry benchmark' }),
    W2: Object.freeze({ operatingCFRatio: 'sub-sector', currentRatio: 'sub-sector', quickRatio: 'sub-sector', retainedEarningsToAssets: 'sub-sector', workingCapitalToAssets: 'sub-sector', liabilitiesToAssets: 'sub-sector' })
});
// Sub-sector size rows (work-order step 8, revision 66): a sub-sector's peer row for one revenue size band, where that cell
// has at least 30 profitable, established companies (the revision-32 method); over the sub-sector's all-size row
export const SUBSECTOR_SIZE_BANDS = Object.freeze({
    T1: Object.freeze({ '500M-2B': Object.freeze({ grossMargin: row(0.782, 0.703, 0.577, 0.511) }) })
});
export const subsectorSizeRowsOf = (subsector, sizeBand) => (subsector && sizeBand ? SUBSECTOR_SIZE_BANDS[subsector]?.[sizeBand] ?? null : null);
// Rows scoped by code within a sub-sector (revision 52): a scope applies to a company of that sub-sector whose SIC code (a
// reviewed row's code where it places the company) lies in one of `sic`'s ranges, or whose NAICS 2022 code (uploads) is one
// of `naics` (the scope's SIC codes' equivalents in the Census crosswalk within the sub-sector; industryCodes.test.js
// checks them). Its rows lie over the sub-sector's own; a company of the sub-sector in no scope keeps its group's rows.
// Revision 115 (owner, 2026-10-27; the simplification review): the code-scoped rows (revisions 52, 92, 94: M2 steel and
// primary smelting, N2 heavy materials, P4 leisure goods) are removed; those companies score on their sub-sector's rows.
export const SUBSECTOR_CODE_BANDS = Object.freeze({});
// a scoped row's origin: 'industry benchmark' (a published methodology's) unless the scope names another (revision 85)
// the code scope a company's profile falls in (its sub-sector given), or null
export function codeScopeOf(subsector, profile) {
    const scopes = subsector ? SUBSECTOR_CODE_BANDS[subsector] : null;
    if (!scopes) return null;
    // revision 101: also the sub-sector's own code ('SIC 1400'), which an upload's profile carries without a sic field
    const sic = Number(profile?.subsector?.asSic ?? profile?.sic ?? profile?.classification?.sic ?? String(profile?.subsector?.code ?? '').match(/^SIC (\d+)$/)?.[1]);
    const naics = String(profile?.classification?.naics ?? '').trim();
    return scopes.find((s) => (Number.isFinite(sic) && sic > 0 && s.sic.some(([lo, hi]) => sic >= lo && sic <= hi)) || (naics && s.naics.some((n) => naics.startsWith(n)))) || null;
}
export const scopeRowsOf = (subsector, scopeName) => (subsector && scopeName ? SUBSECTOR_CODE_BANDS[subsector]?.find((s) => s.scope === scopeName)?.rows ?? null : null);
export const scopeOriginOf = (subsector, scopeName, k) => { const s = subsector && scopeName ? SUBSECTOR_CODE_BANDS[subsector]?.find((x) => x.scope === scopeName) : null; return s?.rows?.[k] ? s.origin : null; };
export const subsectorRowsOf = (subsector, scopeName = null) => {
    const own = (subsector && SUBSECTOR_BANDS[subsector]) || null, scoped = scopeRowsOf(subsector, scopeName);
    return own || scoped ? { ...own, ...scoped } : null;
};
