// The rule count (owner, 2026-10-27; the simplification review, docs/simplification-step0-2026-10.md): scored ratios / limits
// on the total / exceptions and special treatments. Scored ratios are counted from the engine; the limits and exceptions are
// listed here, each tied to the engine export (or the engine source line) that carries it, and counted from the lists.
// about.test.js checks every anchor against the engine, and the counts against CLAUDE.md's line for the current revision
// ("revision N: a / b / c"). A rule removed from the engine fails the test until it leaves this list.
import { CATEGORY_RATIOS, SUBSECTOR_EXTRA_RATIOS } from '../../scoring-engine/index.js';
import { PAYABLE_DAYS } from '../../scoring-engine/payableDays.js';

// { name, export } (a named export of scoring-engine/index.js, optionally a key inside it) or { name, source, match }
export const RULE_LIMITS = Object.freeze([
  { name: 'the industry-risk multiplier', export: 'INDUSTRY_RISK_MULTIPLIER' },
  { name: 'the distress cap', export: 'DISTRESS_CAP' },
  { name: 'the negative-equity cap', export: 'NEGATIVE_EQUITY_CAP' },
  { name: 'the going-concern cap', export: 'GOING_CONCERN_CAP' },
  { name: 'the profit record for the top range', export: 'EARNED_CEILINGS', key: 'profit85' },
  { name: 'the profit record for a strong score', export: 'EARNED_CEILINGS', key: 'profit70' },
  { name: 'the age of the statements', export: 'EARNED_CEILINGS', key: 'stale' },
  { name: 'the leverage ceiling', export: 'EARNED_CEILINGS', key: 'leverage' },
  { name: 'a bankruptcy filing', export: 'EARNED_CEILINGS', key: 'bankruptcy' },
  { name: 'the upload leverage hold', source: 'scoring-engine/calculateScore.js', match: 'debtToEBITDANotProvided' },
  { name: 'the category maximums', export: 'capCategory' }
]);
export const RULE_EXCEPTIONS = Object.freeze([
  { name: 'the past-poor fade', export: 'PAST_POOR_BANDS' },
  { name: 'the margin ramp', export: 'MAGNITUDE_RAMP' },
  { name: 'free cash flow to debt running to 0 at 0', export: 'fcfToDebtRampPoint' },
  { name: 'at a loss: cash covers debt', export: 'CASH_COVERS_DEBT' },
  { name: 'operating cash flow and dividends at half in the coverage (revision 117: dividends, a constant of the same rule)', export: 'COVERAGE_RULES', key: 'operatingCashFlowShare' },
  { name: 'the coverage\'s top points only from cash', export: 'COVERAGE_RULES', key: 'excellentFromCash' },
  { name: 'the debt-read-as-0 limit and its confirmation', export: 'DEFINED_ZERO_DEBT_LIMIT' },
  { name: 'the no-borrowings test', export: 'NO_BORROWINGS_MAX_LTD_TO_REVENUE' },
  { name: 'interest cover at or below 0 scores 0', source: 'scoring-engine/calculateScore.js', match: 'ebitdaToInterest' },
  { name: 'an accumulated deficit scores 0', export: 'NEGATIVE_RETAINED_EARNINGS' },
  { name: 'not-applicable reweighting', export: 'scoreCategory' },
  { name: 'the defined-zero states', export: 'STATES', key: 'DEFINED_ZERO' },
  { name: 'operating leases in debt', export: 'LEASES_IN_DEBT' },
  { name: 'lease-adjusted EBITDA', export: 'LEASE_ADJUSTED_EBITDA' },
  { name: 'the lease plausibility test', export: 'LEASE_PLAUSIBILITY' },
  { name: 'an approximate operating income never triggers a limit', export: 'isApproximate' },
  { name: 'the small-company band adjustments', export: 'SMALL_COMPANY_BAND_ADJUSTMENTS' },
  { name: 'peer rows by revenue size band', export: 'PEER_BANDS', key: 'sizeBands' },
  { name: 'sub-sector band rows', export: 'SUBSECTOR_BANDS' },
  { name: 'sub-sector size rows', export: 'SUBSECTOR_SIZE_BANDS' },
  { name: 'sub-sector industry risks', export: 'SUBSECTOR_INDUSTRY_RISK' },
  { name: 'point sets by industry', export: 'SUBSECTOR_POINTS' },
  { name: 'regulated utilities\' debt to EBITDA without the one-notch-stricter rule (revision 119)', source: 'scoring-engine/subsectorBands.js', match: 'debtToEBITDA: row(3, 4, 5, 6)' },
  { name: 'payable days funded from three liquidity ratios', export: 'PAYABLE_DAYS', key: 'fundedFrom' },
  { name: 'an upload line not provided makes payable days missing', source: 'scoring-engine/calculateScore.js', match: 'not provided: ' }
]);

// the scored ratios: the standard list, revenue (Scale), the payable-days items and any sub-sector's own ratios
export const SCORED_RATIO_COUNT = Object.values(CATEGORY_RATIOS).flat().length + 1
  + ['change', 'level'].filter((k) => PAYABLE_DAYS[k]?.points > 0).length
  + new Set(Object.values(SUBSECTOR_EXTRA_RATIOS).flatMap((x) => Object.keys(x))).size;
export const RULE_COUNTS = Object.freeze({ ratios: SCORED_RATIO_COUNT, limits: RULE_LIMITS.length, exceptions: RULE_EXCEPTIONS.length });
