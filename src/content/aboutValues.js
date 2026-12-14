// The numbers the About copy refers to, read from the engine's own exports (and the measured error of the
// approximate operating-income tier), and the helper that fills {placeholders}. Presentation only.
import {
  CATEGORY_MAX, MAX_TOTAL, SCALE_BANDS, INDUSTRY_RISK_MULTIPLIER, DISTRESS_CAP, PAST_POOR_BANDS, ratioPercentage, NO_BORROWINGS_MAX_LTD_TO_REVENUE, ADDITIONAL_DATA_RULES,
  ADDITIONAL_DEBT_RULES, CASH_COVERS_DEBT, GOING_CONCERN_CAP, NEGATIVE_EQUITY_CAP, TINY_RECEIVABLES_TO_REVENUE, BANDS_METHOD, DATA_BANDS_VERSION, PEER_BANDS, EARNED_CEILINGS, DEBT_VS_CASH, COVERAGE_RULES, SMALL_COMPANY_BAND_ADJUSTMENTS, MAGNITUDE_RAMP, DEFINED_ZERO_DEBT_LIMIT,
  PAYABLE_DAYS, DPO_LEVEL_BANDS, SUBSECTOR_EXTRA_RATIOS, SUBSECTORS
} from '../../scoring-engine/index.js';
import { SCORE_LABELS } from './scoreLabels.js';
import { ASSESSMENT, INDUSTRY_DATA, pointsLabel, multipliersLabel } from '../lib/assessment.js';
import { SCALE } from '../../statements/sec-tags.js';
import { TOLERANCE } from '../../statements/verify/checks.js';
import { SIGNAL_WINDOW_DAYS } from '../../statements/signals.js';
import { CANONICAL_FIELDS, CANONICAL_INFO_FIELDS, DISPLAY_ONLY_FIELDS } from '../../statements/canonical.js';
import { RESIDUAL_INDUSTRY } from './residualIndustry.js';
import { VARIANTS_TRIED } from './variantsTried.js';
import { ABOUT_RECORDS } from './aboutRecords.js';
import { APPROX_OI_ERROR, fmtMultiplier } from '../lib/scoreView.js';
import { SCORING_REVISION, MAX_FILES } from '../lib/fileContract.js';
import { GOVERNANCE_RULES } from '../lib/governance.js';
import { NOTICE, BETA, INDUSTRY_NAMES, HOLDOUT_FREEZE_TEXT } from './about.js';
import { PRODUCT_NAME } from './product.js';
import { VALIDATION } from './validationData.js';
import { LABEL_RATES } from './labelRates.js';
import { RULE_COUNTS } from './ruleCounts.js';
import { RULE_DATES } from './ruleDates.js';
import { HOLDOUT_FREEZE } from './holdoutFreeze.js';

const pct = (x) => Math.round(x * 100);
const money = (v) => (v >= 1e9 ? `$${v / 1e9}B` : `$${v / 1e6}M`);
const BAND = { excellent: 1, good: 0.9, fair: 0.7, poor: 0.5 };   // any ordered bands: the shares do not depend on them

// Scale bands in words: "$2B or more 5 · $500M to $2B 4 · …"
function scaleBandsText() {
  return SCALE_BANDS.map((b, i) => {
    const upper = i === 0 ? null : SCALE_BANDS[i - 1].min;
    const label = upper == null ? `${money(b.min)} or more` : b.min === -Infinity ? `under ${money(upper)}` : `${money(b.min)} to ${money(upper)}`;
    return `${label}: ${b.points}`;
  }).join('; ');
}

const V = VALIDATION;
const auc = (x) => (x == null ? 'n/a' : x.toFixed(2));
const infoAuc = (k, p = 'all') => auc(V.information[k]?.hard?.[p]?.auc);
const MONTH_DAYS = 30.4375;
const join = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);

export const ABOUT_VALUES = Object.freeze({
  product: PRODUCT_NAME,
  frozenRevision: HOLDOUT_FREEZE.revision,   // the beta's frozen revision (owner, 2026-10-23)
  frozenDate: new Date(`${HOLDOUT_FREEZE.date}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }),
  frozenText: HOLDOUT_FREEZE_TEXT.replace('{frozenRevision}', HOLDOUT_FREEZE.revision)
    .replace('{frozenDate}', new Date(`${HOLDOUT_FREEZE.date}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })),
  canonicalLines: Object.values(CANONICAL_FIELDS).flat().length - DISPLAY_ONLY_FIELDS.length,   // revision 44: the current lease part is display only   // the standard statement's scored lines (About, One model for every source)
  canonicalInfoLines: Object.values(CANONICAL_INFO_FIELDS).flat().length + DISPLAY_ONLY_FIELDS.length,   // its non-scoring lines (net PP&E, depreciation; brief 2.4)
  betaBanner: BETA.banner.replaceAll('{product}', PRODUCT_NAME),
  horizonMonths: Math.round(V.windowDays / MONTH_DAYS),
  horizonLongMonths: LABEL_RATES.horizonLongMonths,
  hardEventDef: LABEL_RATES.hardEvent,
  windowText: LABEL_RATES.window,
  windowLongText: LABEL_RATES.windowLong,
  populationText: LABEL_RATES.population,
  identityTol: TOLERANCE * 100,
  snapshotCompanies: V.verification.snapshotCompanies,
  snapshotFailures: V.verification.snapshotDataCheckFailures,
  goldCompanies: V.verification.goldSetCompanies,
  tinyReceivablesPct: TINY_RECEIVABLES_TO_REVENUE * 100,
  tenKs: V.population.tenKs.toLocaleString('en-US'),
  scoredTenKs: V.population.scoredTenKs.toLocaleString('en-US'),
  unknownTenKs: V.population.unknownOutcome.toLocaleString('en-US'),
  priorBankruptTenKs: V.population.afterBankruptcy.toLocaleString('en-US'),
  companies: V.population.companies.toLocaleString('en-US'),
  firstYear: V.population.firstFiled.slice(0, 4),
  lastYear: V.population.lastFiled.slice(0, 4),
  hardEvents: V.population.hardEvents.toLocaleString('en-US'),
  bankruptcies: V.population.bankruptcies.toLocaleString('en-US'),
  outOfSampleFrom: V.outOfSampleFrom.slice(0, 4),
  guardInterval: Math.round(V.guard.interval * 100),
  guardSmall: `$${V.guard.smallRevenue / 1e6}M`,
  guardOutcomes: join(V.guard.outcomes),
  guardSamples: join(V.guard.samples),
  guardHorizons: join(V.guard.horizons || []),
  guardLarge: String(V.guard.largeDecline),
  guardMateriality: String(V.guard.primaryMateriality),   // the primary sample's materiality floor (owner, 2026-10-23)
  guardOverrides: ABOUT_RECORDS.guardOverrides,   // the running count, Building Keen's Guard overrides register (about-records.mjs)
  guardReplicates: V.guard.bootstrap.replicates.toLocaleString('en-US'),
  signalMonths: Math.round(SIGNAL_WINDOW_DAYS / MONTH_DAYS),
  aucReceivableDays: infoAuc('receivableDays'), aucReceivableDays2: infoAuc('receivableDays', '2022-2025'),
  aucCashConversionCycle: infoAuc('cashConversionCycle'), aucCashConversionCycle2: infoAuc('cashConversionCycle', '2022-2025'),
  aucAssetTurnover: infoAuc('assetTurnover'), aucAssetTurnover2: infoAuc('assetTurnover', '2022-2025'),
  aucInventoryTurnover: infoAuc('inventoryTurnover'), aucInventoryTurnover2: infoAuc('inventoryTurnover', '2022-2025'),
  netDebtRho: V.netDebtVsDebt.rho.toFixed(2),
  netDebtN: V.netDebtVsDebt.n.toLocaleString('en-US'),
  bandRatios: BANDS_METHOD.ratios.map((k) => ({ assetTurnover: 'asset turnover', inventoryTurnover: 'inventory turnover', cashConversionCycle: 'the cash conversion cycle', grossMargin: 'gross margin', workingCapitalToAssets: 'working capital to assets', dso: 'receivable days (display only)' }[k] ?? k)).join(', '),
  bandFilings: BANDS_METHOD.filingsPerCompany,
  pExcellent: BANDS_METHOD.percentiles.excellent, pGood: BANDS_METHOD.percentiles.good, pFair: BANDS_METHOD.percentiles.fair, pPoor: BANDS_METHOD.percentiles.poor,
  bandEstimator: BANDS_METHOD.estimator,
  bandDigits: BANDS_METHOD.significantDigits,
  bandMin: BANDS_METHOD.minCompanies,
  peerProfitable: PEER_BANDS.method.profitableYears, peerOf: PEER_BANDS.method.ofYears,
  peerP1: PEER_BANDS.method.percentiles[0], peerP2: PEER_BANDS.method.percentiles[1], peerP3: PEER_BANDS.method.percentiles[2], peerP4: PEER_BANDS.method.percentiles[3],
  peerMin: PEER_BANDS.method.minCompanies,
  peerSizes: PEER_BANDS.sizeBands.map((b) => b.label).join(', '),
  bandRefresh: BANDS_METHOD.refreshMonths,
  bandsVersion: DATA_BANDS_VERSION,
  paymentRules: ADDITIONAL_DATA_RULES.version,
  debtRules: ADDITIONAL_DEBT_RULES.version,
  undocumentedCap: GOVERNANCE_RULES.undocumentedCap.points,
  governanceRules: GOVERNANCE_RULES.version,
  approvalPoints: GOVERNANCE_RULES.approval.upliftPoints,
  maxTotal: MAX_TOTAL,
  ...Object.fromEntries(Object.entries(CATEGORY_MAX).map(([k, v]) => [`${k}Max`, Math.round(v * 100) / 100])),   // two decimals (revision 99)
  goodShare: pct(ratioPercentage(BAND.good, BAND, 'higher')),
  fairShare: pct(ratioPercentage(BAND.fair, BAND, 'higher')),
  poorShare: pct(ratioPercentage(BAND.poor, BAND, 'higher')),
  pastPoorWidths: PAST_POOR_BANDS.toFixed(1),
  tailShare: 35,   // the leverage tail's share in revisions 44-114 (removed in revision 115), for the revision 44 line only
  irLow: Math.min(...Object.keys(INDUSTRY_RISK_MULTIPLIER).map(Number)), irHigh: Math.max(...Object.keys(INDUSTRY_RISK_MULTIPLIER).map(Number)),
  irMultipliers: Object.entries(INDUSTRY_RISK_MULTIPLIER).map(([r, m]) => `${r} → ×${fmtMultiplier(m)}`).join(', '),
  // the industry-risk sentence (owner, 2026-10-27): the levels and the multipliers at the two ends
  irLevelLow: Math.min(...Object.keys(INDUSTRY_RISK_MULTIPLIER).map(Number)), irLevelHigh: Math.max(...Object.keys(INDUSTRY_RISK_MULTIPLIER).map(Number)),
  irBest: `×${fmtMultiplier(INDUSTRY_RISK_MULTIPLIER[Math.min(...Object.keys(INDUSTRY_RISK_MULTIPLIER).map(Number))])}`, irWorst: `×${fmtMultiplier(INDUSTRY_RISK_MULTIPLIER[Math.max(...Object.keys(INDUSTRY_RISK_MULTIPLIER).map(Number))])}`,
  noBorrowingsPct: NO_BORROWINGS_MAX_LTD_TO_REVENUE * 100,
  // additional data (payment rules 3, provisional: days beyond terms takes no points)
  payDisagree: ADDITIONAL_DATA_RULES.payment.disagreementDays,
  payFadeFull: ADDITIONAL_DATA_RULES.payment.fade.fullUntilMonths,
  payFadeZero: ADDITIONAL_DATA_RULES.payment.fade.zeroAtMonths,
  defCap: ADDITIONAL_DATA_RULES.paymentDefault.cap,
  defDays: ADDITIONAL_DATA_RULES.paymentDefault.minDaysPastDue,
  defFadeFull: ADDITIONAL_DATA_RULES.paymentDefault.fade.fullUntilMonths,
  defFadeZero: ADDITIONAL_DATA_RULES.paymentDefault.fade.zeroAtMonths,
  distressMargin: pct(DISTRESS_CAP.netMarginAtOrBelow),
  distressCap: DISTRESS_CAP.cap,
  // revision 36: earned-score ceilings
  variantsTried: VARIANTS_TRIED.variants, revisionsAdopted: VARIANTS_TRIED.revisionsAdopted,
  residualLow: RESIDUAL_INDUSTRY.low, residualHigh: RESIDUAL_INDUSTRY.high, residualPeriod: RESIDUAL_INDUSTRY.period, residualLaterPeriod: RESIDUAL_INDUSTRY.laterPeriod,
  debtVsCashPct: Math.round(DEBT_VS_CASH.share * 100),
  // revision 42: the 12-month coverage (operating cash flow at a share; excellent only from cash), the small-company band
  // adjustments, the scale rules
  coverageOcfPct: Math.round(COVERAGE_RULES.operatingCashFlowShare * 100),
  coverageDividendPct: Math.round(COVERAGE_RULES.dividendShare * 100),
  coverageGoodPct: Math.round(COVERAGE_RULES.excellentFromCash.goodShare * 100),
  smallBandsBelow: `$${Math.max(...PEER_BANDS.sizeBands.filter((x) => SMALL_COMPANY_BAND_ADJUSTMENTS.sizeBands.includes(x.key)).map((x) => x.hi)) / 1e6}M`,
  smallCashFactor: SMALL_COMPANY_BAND_ADJUSTMENTS.cashToAssets.factor,
  smallLiabShiftPts: Math.round(SMALL_COMPANY_BAND_ADJUSTMENTS.liabilitiesToAssets.shift * 1000) / 10,
  scaleMismatchTimes: Math.round(1 / SCALE.mismatchBelow).toLocaleString('en-US'),
  ceil85: EARNED_CEILINGS.profit85.cap, ceil85Plus: EARNED_CEILINGS.profit85.cap + 1, ceil70: EARNED_CEILINGS.profit70.cap, ceil70Plus: EARNED_CEILINGS.profit70.cap + 1,
  ceilProfitYears: EARNED_CEILINGS.profit85.years, ceilProfitOf: EARNED_CEILINGS.profit70.positiveOf,
  // revision 45: the magnitude ramp (briefs 2.11) and defined-zero debt with interest (2.12)
  rampFrom: `${Math.round(MAGNITUDE_RAMP.from * 100)}%`, rampTo: `+${Math.round(MAGNITUDE_RAMP.to * 100)}%`,
  // revision 113: the cash-covers-debt fade's end, and the ramp's top without its sign, for the Score tab sentence
  fadeTo: `+${Math.round(CASH_COVERS_DEBT.fadeTo * 100)}%`, fadeToPlain: `${Math.round(CASH_COVERS_DEBT.fadeTo * 100)}%`, rampToPlain: `${Math.round(MAGNITUDE_RAMP.to * 100)}%`,
  dzInterestPct: String(DEFINED_ZERO_DEBT_LIMIT.interestShareOver * 100), dzSharePct: Math.round(DEFINED_ZERO_DEBT_LIMIT.share * 100),
  ceilStale: EARNED_CEILINGS.stale.cap, ceilStaleMonths: EARNED_CEILINGS.stale.months, ceilLeverage: EARNED_CEILINGS.leverage.cap, ceilLeverageFrom: EARNED_CEILINGS.leverage.from, ceilBankruptcy: EARNED_CEILINGS.bankruptcy.cap,
  distressCovFrom: DISTRESS_CAP.coverageFrom.toFixed(1),
  distressCovTo: DISTRESS_CAP.coverageTo.toFixed(1),
  scaleBands: scaleBandsText(),
  approxN: APPROX_OI_ERROR.n,
  approxMedian: APPROX_OI_ERROR.medianPct,
  approxP90: APPROX_OI_ERROR.p90Pct,
  // revision 114: payable days in Liquidity
  dpoChangePts: PAYABLE_DAYS.change.points, dpoLevelPts: PAYABLE_DAYS.level.points, dpoTotalPts: PAYABLE_DAYS.change.points + PAYABLE_DAYS.level.points,
  dpoChangeExcellent: PAYABLE_DAYS.change.bands.excellent, dpoChangeGood: PAYABLE_DAYS.change.bands.good, dpoChangeFair: PAYABLE_DAYS.change.bands.fair, dpoChangePoor: PAYABLE_DAYS.change.bands.poor,
  dpoMinCostPct: pct(PAYABLE_DAYS.minCostShare), dpoPriorMin: PAYABLE_DAYS.priorYearDays.min, dpoPriorMax: PAYABLE_DAYS.priorYearDays.max,
  dpoSubsectorCount: Object.keys(DPO_LEVEL_BANDS.subsector).length, dpoGroupCount: Object.keys(DPO_LEVEL_BANDS.group).length,
  // the Questions section (owner, 2026-10-27): the 70-84 range's measured 12-month hard events, the going-concern cap
  strongEvents: LABEL_RATES.bands.find((b) => b.min === 70).hardEvent.events, strongOf: LABEL_RATES.bands.find((b) => b.min === 70).companyYears.toLocaleString('en-US'),
  goingConcernCap: GOING_CONCERN_CAP.cap,
  // the rule count (owner, 2026-10-27): scored ratios / limits on the total / exceptions (ruleCounts.js)
  ruleRatios: RULE_COUNTS.ratios, ruleLimits: RULE_COUNTS.limits, ruleExceptions: RULE_COUNTS.exceptions,
  // the score limits list (owner, 2026-10-27): the negative-equity cap and the payment-default cap (an entry)
  negEqCap: NEGATIVE_EQUITY_CAP.cap, negEqMargin: Math.round(NEGATIVE_EQUITY_CAP.netMarginAtOrBelow * 100),
  pdCap: ADDITIONAL_DATA_RULES.paymentDefault.cap, pdDays: ADDITIONAL_DATA_RULES.paymentDefault.minDaysPastDue,
  pdFull: ADDITIONAL_DATA_RULES.paymentDefault.fade.fullUntilMonths, pdZero: ADDITIONAL_DATA_RULES.paymentDefault.fade.zeroAtMonths,
  revision: SCORING_REVISION,
  // the current rules by their date (owner, 2026-10-27; ruleDates.js)
  rulesDate: ((iso) => { const [y, m, d] = iso.split('-').map(Number); return `${d} ${['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][m - 1]} ${y}`; })(RULE_DATES[SCORING_REVISION]),
  maxFiles: MAX_FILES,
  // Documentation restructure (owner, 2026-10-28): the industries and scored sub-sectors users see; the AUC in plain words
  industryCount: new Set(Object.values(SUBSECTORS).filter((x) => x.status !== 'refused').map((x) => x.industry)).size,
  subsectorCount: Object.values(SUBSECTORS).filter((x) => x.status !== 'refused').length,
  aucAll: V.auc.hard.all.auc.toFixed(2), aucAllPct: Math.round(V.auc.hard.all.auc * 100),
  topLabel: SCORE_LABELS.bands[0].label, bottomLabel: SCORE_LABELS.bands.at(-1).label,
  // the sources' labels (owner, 2026-10-28): judgment values "Keen's assessment", every other "Industry data" (assessment.js)
  assessment: ASSESSMENT, industryData: INDUSTRY_DATA, pointsSource: pointsLabel(), multiplierSource: multipliersLabel() ?? `${INDUSTRY_DATA} or ${ASSESSMENT}`,
  noticeFull: NOTICE.full.replaceAll('{product}', PRODUCT_NAME)   // the notice names the product itself
});

// "{name}" -> value; an unknown placeholder throws (tests check that every placeholder resolves).
export function fill(text, values = ABOUT_VALUES) {
  return String(text).replace(/\{(\w+)\}/g, (m, k) => {
    if (!(k in values)) throw new Error(`About copy: no value for {${k}}`);
    return String(values[k]);
  });
}
