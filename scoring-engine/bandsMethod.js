// The method behind industry bands from data (revision 19; docs/industry-bands-2026-10.md): read by the band builder
// (scripts/lookback/bands-build.mjs) and by the About page, so the page states the method that built the bands.
export const BANDS_METHOD = Object.freeze({
    minCompanies: 30,            // a ratio gets a data band only with at least this many companies
    filingsPerCompany: 3,        // one value per company: the median of its last this-many scored 10-Ks in the window
    percentiles: Object.freeze({ excellent: 80, good: 60, fair: 40, poor: 20 }),   // mirrored for lower-is-better
    estimator: 'Harrell-Davis',
    significantDigits: 3,
    refreshMonths: 12,           // refreshed once a year
    // business-model ratios only (dso: receivable days, display only)
    ratios: Object.freeze(['assetTurnover', 'inventoryTurnover', 'cashConversionCycle', 'grossMargin', 'workingCapitalToAssets', 'dso'])
});
