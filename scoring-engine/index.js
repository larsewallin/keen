// File scoring engine - single source of truth for scoring logic.
// Pure, deterministic, no DOM/network access.
export { calculateFullScore, earnedCeilingsOf, EARNED_CEILINGS, distressCeiling, LOWER_IS_BETTER, DISTRESS_CAP, NEGATIVE_EQUITY_CAP, GOING_CONCERN_CAP, DEBT_VS_CASH, CASH_COVERS_DEBT, fcfToDebtRampPoint, MAGNITUDE_RAMP, magnitudeShare, isApproximate, DEFINED_ZERO_DEBT_LIMIT, NEGATIVE_RETAINED_EARNINGS } from './calculateScore.js';
export { CATEGORY_MAX, CATEGORY_RATIOS, RATIO_MAX_POINTS, MAX_TOTAL, capCategory, scoreCategory, scoreScale, SCALE_BANDS, categoryMaxesOf, categoryMaxOf, totalOf } from './categories.js';
export { resolveInputs, STATES, STATEMENT_RATIO_KEYS, NO_BORROWINGS_MAX_LTD_TO_REVENUE, TINY_RECEIVABLES_TO_REVENUE } from './inputStates.js';
export { industryOf, sicEntry, naicsEntry, subsectorOf } from './classification.js';
export { SUBSECTORS, SIC_RANGES, NAICS_PREFIXES, INDUSTRY_CODES_VERSION, CODE_SOURCES } from './industryCodes.js';
export { detectIndustry, detectUtilityType, SMALL_COMPANY_BAND_ADJUSTMENTS, COMPLETE_INDUSTRY_BENCHMARKS, SHARED_BENCHMARKS, SAME_IN_EVERY_GROUP, POOLED_PEER_RATIOS, bandSourceOf, bandsFor, bandOriginOf, sizeBandOf, PEER_BANDS, PEER_BANDS_VERSION } from './industries.js';
export { DATA_BANDS, DATA_BANDS_VERSION } from './dataBands.js';
export { AGENCY_TABLES, AGENCY_GRIDS, AGENCY_INDUSTRY_RISK, AGENCY_RATIOS, agencyRowsOf, volatilityOf } from './agencyBands.js';
export { BANDS_METHOD } from './bandsMethod.js';
export { scoreRatio, ratioPercentage, pastPoorFloor, PAST_POOR_BANDS } from './scoreRatio.js';
export { ADJUSTMENT_TYPES, applyAdjustments, scoreWithAdjustments, diffBreakdowns } from './adjustments.js';
export { scoreWithEbitdaOverride, effectiveTaxRate, FALLBACK_TAX_RATE } from './ebitdaOverride.js';
export { scoreWithCorrections, applyCorrections, listCorrectableFields, filingValue, CORRECTABLE_FIELDS, DERIVED_FIELDS, RATIOS_REACHED } from './corrections.js';
export { STATEMENT_RATIOS, RATIO_INPUTS, statementRatio, ebitdaOf, liquidityCoverageParts, COVERAGE_RULES, cashToAssetsOf, liabilitiesToAssetsOf, shortTermDebtOf, totalLiabilitiesOf } from './statementRatios.js';
export { ADDITIONAL_DATA_RULES, EVIDENCE_RANK, PAYMENT_FIELD, DEFAULT_NATURES, applyAdditionalData, validatePaymentObservation, ageMonths, fadeFactor } from './additionalData.js';
export { DEBT_FIELD, OBLIGATION_FIELD, ADDITIONAL_DEBT_RULES, DEBT_TYPES, SUPPLIER_FINANCE_LINES, FUNDED_ASSETS, OBLIGATION_TYPES, REFUSED_OBLIGATIONS, normalizeDebtItem, normalizeObligationItem, applyAdditionalDebt, addsDebt, leaseEntryIgnored, LEASE_ENTRY_IGNORED, DEBT_ENTRY_SOURCES } from './additionalDebt.js';
export { INDUSTRY_RISK_MULTIPLIER, industryRiskOf, SUBSECTOR_INDUSTRY_RISK, riskSubsectorOf } from './industryRisk.js';
export { LEASES_IN_DEBT, leasesInDebtApplies, withLeasesInDebt, leaseLineCounted, LEASE_ADJUSTED_EBITDA, LEASE_PLAUSIBILITY, leaseLiabilityImplausible } from './leases.js';
export { SUBSECTOR_BANDS, SUBSECTOR_BAND_ORIGIN, subsectorRowsOf, SUBSECTOR_CODE_BANDS, codeScopeOf, SUBSECTOR_SIZE_BANDS } from './subsectorBands.js';
export { SUBSECTOR_POINTS, pointsOf, SUBSECTOR_EXTRA_RATIOS, extraRatiosOf } from './industryPoints.js';
export { PAYABLE_DAYS, DPO_LEVEL_BANDS, dpoLevelBandOf } from './payableDays.js';
export { NEW_RATIOS, newRatiosOf } from './newRatios.js';
