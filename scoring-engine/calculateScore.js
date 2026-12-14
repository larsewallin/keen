import { COMPLETE_INDUSTRY_BENCHMARKS, detectUtilityType, bandSourceOf, bandsFor, sizeBandOf, PEER_BANDS_VERSION } from './industries.js';
import { agencyRowsOf, AGENCY_TABLES } from './agencyBands.js';
import { industryRiskOf, riskSubsectorOf } from './industryRisk.js';
import { subsectorRowsOf, codeScopeOf } from './subsectorBands.js';
import { pointsOf, extraRatiosOf } from './industryPoints.js';
import { newRatiosOf } from './newRatios.js';
import { PAYABLE_DAYS, dpoNow, dpoPrior, dpoLevelBandOf } from './payableDays.js';
import { DATA_BANDS } from './dataBands.js';
import { scoreRatio } from './scoreRatio.js';
import { CATEGORY_MAX, CATEGORY_RATIOS, MAX_TOTAL, RATIO_MAX_POINTS, capCategory, scoreCategory, scoreScale, categoryMaxOf } from './categories.js';
import { resolveInputs, STATES } from './inputStates.js';
import { inputsOf, sourceOf } from './sources.js';
import { ebitdaOf, equityOf, debtOf, statementRatio, liquidityCoverageParts, COVERAGE_RULES } from './statementRatios.js';
import { withLeasesInDebt, leasesInDebtApplies, LEASE_ADJUSTED_EBITDA } from './leases.js';

// Extracted from index.html (V2.9).
//
// options.gates: the classification decisions of an earlier run (its result.gates), reused instead of re-derived (only
// the keys given are frozen). Until revision 32 the one gate was the cyclicality verdict; revision 33 removed the rule, so
// no gate is derived today and the option only carries keys through. Entry points that score changed inputs
// (scoreWithEbitdaOverride, scoreWithAdjustments) still pass the filing's gates, so a future gate is frozen by default.
// The rule constants below are read by calculateFullScore and exported for the About page, so the page
// describes exactly what scores. Changing one changes scores: same sign-off rules as the bands.

// Revision 115 (owner, 2026-10-27; the simplification review): the leverage tail (revision 4; from the poor point since
// revision 44) is removed: past the poor point debt / EBITDA and FCF / debt fade on the past-poor slope like every ratio.

// FCF / debt for a company with debt (revision 22, 2026-10-15, docs/fcf-debt-revision-22-2026-10.md; calibration policy
// reason 2). With negative free cash flow the ratio gets less negative as debt grows, so more debt lifted its points.
// Now free cash flow <= 0 with debt scores 0 and gets no leverage-tail points, whatever the debt. To keep the score
// continuous at 0, the points between 0 and the bucket's lowest band point above 0 (its poor point in most industries)
// run in a straight line from 0 at FCF / debt = 0 to the points (tail included) at that band point; they only fall
// against the old rule. A company with no debt keeps its defined zero (top band).
export const fcfToDebtRampPoint = (bands) => [bands.poor, bands.fair, bands.good, bands.excellent].find((v) => v > 0);
export function fcfToDebtPoints(value, bands, maxPoints) {
    const r2 = (x) => Math.round(x * 100) / 100;
    if (!(value > 0)) return { standard: 0, note: 'free cash flow <= 0 with debt: no points' };
    const standard = scoreRatio(value, bands, maxPoints, 'higher').score;
    const a = fcfToDebtRampPoint(bands);
    if (!(value < a)) return { standard };
    const atA = scoreRatio(a, bands, maxPoints, 'higher').score;   // revision 115: no tail (at or above the poor point it added nothing)
    return { standard: Math.min(standard, r2(atA * value / a)), rampFrom: a };
}

// Cyclicality (revisions 9-32) is removed in revision 33: the industry-risk multiplier (industryRisk.js) is the one
// industry adjustment. Since revision 25 the cyclicality verdict was an unsourced industry list (baseline +2 / +1 ->
// x0.95), in effect a second industry multiplier (docs/industry-adjustment-step0-2026-10.md).

// Distress cap (V2.9): EBITDA, operating cash flow and free cash flow all at or below 0 and net margin at or below
// -10% cap the score. Revision 17 (2026-10-15, look-back baseline, docs/lookback-baseline-2026-10.md): the ceiling
// rises with the 12-month liquidity coverage, continuously: 15 at coverage <= 1.0x, linear to no cap at >= 2.0x
// (15 + 85 x (coverage - 1) in between). Coverage missing keeps 15. The thresholds were set before the test, not
// fitted. More cash raises coverage and so never lowers the ceiling. Revision 25 (2026-10-17, score review step 2,
// docs/score-review-step2-2026-10.md): the ceiling at coverage <= 1.0x is 25 (was 15): capped companies at 15 failed at
// 4.35% within 12 months, the rate of uncapped companies scoring 30-39; 25 keeps a company failing all four tests below 30,
// where small trade-credit limits start (owner's choice). The lift is unchanged: 25 + 75 x (coverage - 1).
export const DISTRESS_CAP = Object.freeze({ cap: 25, netMarginAtOrBelow: -0.10, coverageFrom: 1.0, coverageTo: 2.0 });
// Revision 38 (owner, 2026-10-19; docs/no-debt-cliff-candidates-2026-10.md, candidate b+): debt against cash at a loss.
// With EBITDA <= 0, debt / EBITDA earns share x (1 - debt / (cash + short-term investments)) of its points, floored at 0
// (no debt: the share; debt equal to cash: 0); with free cash flow <= 0, FCF / debt the same. Above 0 with debt, each
// ratio earns the higher of its own points and that figure, so nothing rises as EBITDA or FCF falls through 0. share is
// the bands' fair point (60%: scoreRatio's points at fair), the value #93 measured; not fitted.
export const DEBT_VS_CASH = Object.freeze({ share: 0.6 });
// Revision 113 (owner, 2026-10-27; E1fp's A as R1f, docs/package-step0-2026-10.md part A and check 1): debt / EBITDA and FCF
// / debt measure debt against cash flow. Each earns the better of (a) its own points x the margin ramp (MAGNITUDE_RAMP on the
// EBITDA, or free cash flow, margin; with debt, 0 at EBITDA (FCF) <= 0: not meaningful at a loss; with no debt, its full
// points) and (b) the cash-covers-debt points: DEBT_VS_CASH's share x (1 - debt / (cash + STI)) of its points (the share at
// no debt), in full up to the ramp's top (+2%) and fading in a straight line to none at `fadeTo` (+6%). Where (b) wins, the
// ratio's maximum and points move to Liquidity as the rule "At a loss: cash covers debt" (the file's category maxima move
// with them; the total stays 100). (Until revision 115 the leverage tail followed the ramp; the tail is removed.)
// Revision 38's lift above 0 (the higher of the two at any margin) ends at +6%. fadeTo is the owner's choice (judgment):
// the fade spreads the end of the lift into steps of at most 1 point between +2% and +6% (a named exception in the
// monotonicity sweeps), and none at a loss.
export const CASH_COVERS_DEBT = Object.freeze({ fadeTo: 0.06, ratios: Object.freeze(['debtToEBITDA', 'fcfToDebt']), category: 'liquidity' });
// Revision 99 (owner, 2026-10-25; docs/benchmark-levels-step0-2026-10.md, V3): an accumulated deficit (retained earnings /
// assets at or below 0) scores 0 on retained earnings / assets. A sign test (0 is the boundary, not fitted). (Revision 99's
// ROE 0 at equity <= 0 ended in revision 115, when ROE became information.)
export const NEGATIVE_RETAINED_EARNINGS = Object.freeze({ atOrBelow: 0, share: 0 });

// Negative equity with large losses (revision 26, 2026-10-17, docs/extremes-step0-2026-10.md, option A2): equity at or
// below 0 and net margin at or below -10% cap the score at 40, after the distress cap. On the look-back such companies
// failed at 6.4% within 12 months at 12-month coverage of 2.0x or more (where the distress cap does not bind), 2.5 times
// what their scores implied; with positive equity and the same losses and coverage, 0.9%. A cap at 25 failed the guard
// in 2022-2025, and removing the distress cap's coverage lift failed everywhere. Improving either input past its threshold
// only lifts the cap.
export const NEGATIVE_EQUITY_CAP = Object.freeze({ cap: 40, netMarginAtOrBelow: -0.10 });

// Going-concern doubt (revision 103, owner 2026-10-25; docs/loss-makers-step0-2026-10.md, C2 at 24): substantial doubt about
// the company's ability to continue as a going concern, stated in the 10-K (statements.goingConcern, read by
// statements/goingConcern.js: affirmative, not resolved, not an earlier period's), caps the score at 24, the top of the 0-24
// range: on the look-back the capped 10-Ks failed at 16.9% within 12 months, that range's rate. A statement not checked or
// an upload (no reading yet) applies no cap.
export const GOING_CONCERN_CAP = Object.freeze({ cap: 24 });

// Magnitude, not sign (revision 45, brief 2.11, owner 2026-10-22; docs/size-ceilings-debt-2-10-12-step0-2026-10.md): the
// sign tests of the profit-record ceilings, the distress cap and the negative-equity cap read as a margin on one
// straight-line ramp: at `from` or below the rule holds in full, at `to` or above it does not apply, and between them the
// ceiling rises in a straight line to no ceiling (rounded to a whole point). A loss of 0.1% of revenue no longer counts as
// a loss of 50%. Judgment (the brief's example), in the source register.
export const MAGNITUDE_RAMP = Object.freeze({ from: -0.02, to: 0.02 });
// 0 at `from` or below (the rule in full), 1 at `to` or above (not applied); a margin that is not a number holds the rule
export const magnitudeShare = (m) => (isNumber(m) ? Math.max(0, Math.min(1, (m - MAGNITUDE_RAMP.from) / (MAGNITUDE_RAMP.to - MAGNITUDE_RAMP.from))) : 0);
// the ceiling on the ramp: `cap` in full, rising to MAX_TOTAL (Infinity: no ceiling)
const onRamp = (cap, share) => (share >= 1 || !Number.isFinite(cap) ? Infinity : Math.round(cap + (MAX_TOTAL - cap) * share));
// An approximate input (revision 45, owner 2026-10-22): a line the source stamped "approximate: ..." (operating income
// from pre-tax income + interest expense) never triggers a ceiling or cap; ruleEffects records where one would have.
export const isApproximate = (data, path) => [data.sources?.fields?.[path], data.sources?.origin?.[path]].some((x) => typeof x === 'string' && /^approximate:/.test(x));

// Defined-zero debt with interest (revision 45, brief 2.12, owner 2026-10-22): debt read as 0 (debt / EBITDA or FCF / debt
// a defined zero) while interest expense is above 0.5% of revenue (the "Debt may not be read" flag's threshold) keeps at
// most 60% of those ratios' points (the debt-against-cash share) until the user confirms there are no borrowings
// (data.confirmations.noBorrowings, a one-click confirmation on the Adjustments tab; the Filed score keeps the limit).
export const DEFINED_ZERO_DEBT_LIMIT = Object.freeze({ interestShareOver: 0.005, share: 0.6 });

// Earned-score ceilings (revision 36, 2026-10-19, owner's policy decision; docs/earned-scores-step0-2026-10.md): after
// the additive score, the industry-risk multiplier and the existing caps, each ceiling that applies limits the total (the
// lowest wins). A policy choice: scores above 69 and 84 must be earned by a profit record. On the look-back they neither
// improve nor worsen ranking (the passing set of step 0; the guard at 12 and 24 months). Only evidence the user enters
// (Adjustments, signed) lifts one; the Filed score never changes.
//  - profit85: 85+ needs operating income > 0 and operating cash flow > 0 in each of the last 3 fiscal years, else 84;
//  - profit70: 70+ needs operating income > 0 in the latest year and in 2 of the last 3, and operating cash flow > 0 in
//    the latest, else 69;
//  (revision 45: each sign test above reads as a margin on MAGNITUDE_RAMP, each year's own margin: 85+ on the weakest
//    year's operating and operating cash flow margins, 70+ on the latest year's two and the second-strongest year's
//    operating margin, its "2 of the last 3"; a year whose revenue reads 0 or below keeps its sign test)
//  - smallRevenue (revisions 36-44: revenue under $100M, 84) is removed in revision 45 (owner, 2026-10-22): it did no work
//    on outcomes (none of 281 10-Ks it held had a hard event within 12 months) and counted size a fourth time;
//  - stale: a fiscal year that ended more than 15 months before the statements were read: 69;
//  - leverage (continuous, owner 2026-10-19): none up to the fair point of debt / EBITDA in the rows the company is scored
//    on; between fair and poor the ceiling falls in a straight line from 100 to 69 (rounded to a whole point); 69 past poor,
//    and 69 for debt with EBITDA at or below zero (worse than any poor point; without it a better EBITDA, from negative to
//    just positive, would lower the score);
//  - bankruptcy: an 8-K item 1.03 (bankruptcy or receivership) in the 12 months before the statements were read: 10.
// Inputs: data.history (the two previous fiscal years, newest first, read point in time from the previous 10-Ks; absent
// on statements read before revision 36: until revision 41 the two profit ceilings were then skipped; since revision 42
// they hold, as for a company with the latest year only on file, and ruleEffects.ceilings.notChecked says 'history'),
// data.bankruptcyFiled (absent: not checked), data.period.end and data.fetchedAt (the date the statements were read: the
// scoring date, so the engine never reads the clock).
export const EARNED_CEILINGS = Object.freeze({
    profit85: Object.freeze({ cap: 84, years: 3 }),
    profit70: Object.freeze({ cap: 69, years: 3, positiveOf: 2 }),
    stale: Object.freeze({ cap: 69, months: 15 }),
    leverage: Object.freeze({ cap: 69, from: 100 }),
    bankruptcy: Object.freeze({ cap: 10 })
});
const isNumber = (x) => typeof x === 'number' && Number.isFinite(x);
const addMonths = (iso, m) => { const d = new Date(`${String(iso).slice(0, 10)}T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + m); return d.toISOString().slice(0, 10); };
// The ceilings that apply to these statements: [{ id, cap, detail }], plus what could not be checked.
export function earnedCeilingsOf(data, { debtToEBITDA, debtToEBITDAFair, debtToEBITDAPoor, debtWithNonPositiveEBITDA = false, debtToEBITDANotProvided = false, approximateOperatingIncome = false } = {}) {
    const C = EARNED_CEILINGS, out = [], notChecked = [], approximate = [];
    const cur = { periodEnd: data.period?.end ?? null, operatingIncome: data.income?.operatingIncome, operatingCashFlow: data.cashFlow?.operatingCashFlow, revenue: data.income?.revenue };
    const fy = (y) => String(y.periodEnd ?? '').slice(0, 4);
    // revision 42 (owner, 2026-10-21): statements without a history (read before revision 36, or an upload without earlier
    // years) hold both profit ceilings as a company with the latest year only on file; missing history never raises a score
    const noHistory = !Array.isArray(data.history);
    if (noHistory) notChecked.push('history');
    {
        const years = [cur, ...(noHistory ? [] : data.history.slice(0, C.profit85.years - 1))];
        const short = years.length < C.profit85.years;
        const pct = (m) => `${(m * 100).toFixed(1)}%`;
        // revision 45: a year's margin of one line; a year whose revenue reads 0 or below keeps its sign test (the ramp's end
        // for its sign); the latest operating income, when approximate, at the ramp's top (it never triggers: `exact` reads it)
        const LINE = { operatingIncome: ['operating margin', 'operating income'], operatingCashFlow: ['operating cash flow margin', 'operating cash flow'] };
        const marginOf = (y, key, exact) => {
            if (!exact && y === cur && key === 'operatingIncome' && approximateOperatingIncome) return { m: MAGNITUDE_RAMP.to, y, key };
            const v = y[key];
            if (!isNumber(v)) return { m: -Infinity, y, key, text: `${LINE[key][1]} not read in FY${fy(y)}` };
            if (isNumber(y.revenue) && y.revenue > 0) return { m: v / y.revenue, y, key, text: `${LINE[key][0]} ${pct(v / y.revenue)} in FY${fy(y)}` };
            return { m: v > 0 ? MAGNITUDE_RAMP.to : MAGNITUDE_RAMP.from, y, key, text: `${v > 0 ? LINE[key][1] : key === 'operatingIncome' ? 'operating loss' : 'operating cash outflow'} in FY${fy(y)} (revenue not read)` };
        };
        const lowest = (xs) => xs.reduce((a, b) => (b.m < a.m ? b : a));
        // the k-th strongest year's operating margin (k = 2: the "2 of the last 3"); fewer years: none (the rule in full)
        const kth = (k, exact) => { const ms = years.map((y) => marginOf(y, 'operatingIncome', exact)).sort((a, b) => b.m - a.m); return ms[k - 1] ?? { m: -Infinity, text: noHistory ? 'earlier fiscal years not read' : `${years.length} fiscal year${years.length === 1 ? '' : 's'} on file` }; };
        const ceiling85 = (exact) => (short ? { cap: C.profit85.cap, detail: noHistory ? 'earlier fiscal years not read' : `${years.length} fiscal year${years.length === 1 ? '' : 's'} on file` }
            : (() => { const w = lowest(years.flatMap((y) => [marginOf(y, 'operatingIncome', exact), marginOf(y, 'operatingCashFlow', exact)])); return { cap: onRamp(C.profit85.cap, magnitudeShare(w.m)), detail: w.text, margin: isNumber(w.m) ? w.m : null }; })());
        const ceiling70 = (exact) => { const w = lowest([marginOf(cur, 'operatingIncome', exact), kth(C.profit70.positiveOf, exact), marginOf(cur, 'operatingCashFlow', exact)]); return { cap: onRamp(C.profit70.cap, magnitudeShare(w.m)), detail: w.text, margin: isNumber(w.m) ? w.m : null }; };
        for (const [id, f] of [['profit85', ceiling85], ['profit70', ceiling70]]) {
            const c = f(false);
            if (Number.isFinite(c.cap)) out.push({ id, cap: c.cap, years: years.map(fy), detail: c.detail, ...(c.margin !== undefined ? { margin: c.margin } : {}) });
            if (approximateOperatingIncome) { const e = f(true); if (e.cap < c.cap) approximate.push({ id, cap: e.cap, detail: e.detail }); }
        }
    }
    const asOf = data.fetchedAt ? String(data.fetchedAt).slice(0, 10) : null;
    if (asOf && cur.periodEnd && asOf > addMonths(cur.periodEnd, C.stale.months)) out.push({ id: 'stale', cap: C.stale.cap, detail: `fiscal year ended ${cur.periodEnd}, read ${asOf}` });
    {
        let lev = null;
        if (debtWithNonPositiveEBITDA) lev = { id: 'leverage', cap: C.leverage.cap, detail: 'debt with EBITDA at or below zero' };
        // revision 45 (owner, 2026-10-22, the omission test): on an upload, debt / EBITDA missing because a line it needs was
        // not provided holds the ceiling past the poor point, as missing history holds the profit ceilings: leaving a line
        // out never raises a score (EZPW-shaped: its operating lease line, counted as debt for retail, puts debt / EBITDA
        // past the poor point; left out, the ratio scored 0 but no ceiling held it, 69 -> 75)
        else if (debtToEBITDANotProvided) lev = { id: 'leverage', cap: C.leverage.cap, detail: 'debt / EBITDA not computed: a line it needs was not provided' };
        else if (isNumber(debtToEBITDA) && debtToEBITDA > 0 && isNumber(debtToEBITDAFair) && isNumber(debtToEBITDAPoor) && debtToEBITDAPoor > debtToEBITDAFair && debtToEBITDA > debtToEBITDAFair) {
            const t = Math.min(1, (debtToEBITDA - debtToEBITDAFair) / (debtToEBITDAPoor - debtToEBITDAFair));
            const cap = Math.round(C.leverage.from - (C.leverage.from - C.leverage.cap) * t);
            lev = { id: 'leverage', cap, detail: `debt / EBITDA ${debtToEBITDA.toFixed(1)}x; fair point ${debtToEBITDAFair}x, poor point ${debtToEBITDAPoor}x` };
        }
        // revision 45: EBITDA from an approximate operating income never triggers it
        if (lev && approximateOperatingIncome) approximate.push(lev);
        else if (lev) out.push(lev);
    }
    if (data.bankruptcyFiled === undefined) notChecked.push('bankruptcy');
    else if (data.bankruptcyFiled) out.push({ id: 'bankruptcy', cap: C.bankruptcy.cap, detail: `8-K item 1.03 filed ${data.bankruptcyFiled.date}` });
    return { applied: out, notChecked, ...(approximate.length ? { approximate } : {}) };
}

// The distress ceiling at a 12-month liquidity coverage (Infinity: no cap)
export function distressCeiling(coverage) {
    const { cap, coverageFrom: lo, coverageTo: hi } = DISTRESS_CAP;
    if (typeof coverage !== 'number' || Number.isNaN(coverage)) return cap;
    if (coverage <= lo) return cap;
    if (coverage >= hi) return Infinity;
    return cap + (MAX_TOTAL - cap) * (coverage - lo) / (hi - lo);
}

// Ratios where a lower value is better (scored in that direction; their bands run excellent < ... < poor).
export const LOWER_IS_BETTER = new Set(['cashConversionCycle', 'debtToEBITDA', 'netDebtToEBITDA', 'liabilitiesToAssets']);

// options.liftCeilings (revision 36): ceiling ids to leave out, for the dry runs of "could have a positive impact" (what the
// score would be if the evidence that lifts a ceiling were entered); never set for a filed, adjusted or signed score.
// options.industryRisk (work-order step 4, measurement only; scripts/lookback/score.mjs --risk): { bySubsector } replaces the
// decided sub-sector risk map; { table: true } also moves the volatility table with the sub-sector's risk. Never set in the app.
export function calculateFullScore(data, industry, { gates = null, liftCeilings = null, industryRisk: riskOptions = null } = {}) {
    const { income, cashFlow } = data;
    
    // Utility type from FMP's industry name (industries.js); not a gate, it does not depend on the inputs.
    const detectedIndustry = detectUtilityType(data, industry);
    // Revision 44 (leases.js): for the lease-heavy groups the operating lease liability counts as debt; every ratio below
    // reads these statements
    const leasesInDebt = withLeasesInDebt(data, detectedIndustry);
    data = leasesInDebt.data;
    // revision 32: the peer rows of the company's revenue size band over its group's (industries.js bandsFor)
    const sizeBand = sizeBandOf(income?.revenue);
    // Industry risk (revision 33; by sub-sector since work-order step 4): the sub-sector's score where the owner set one
    const riskSubsector = riskSubsectorOf(data.profile);
    // revision 49 (work-order step 5): the sub-sector's own band rows, where it has any, replace the group's and the size
    // band's for those ratios (subsectorBands.js)
    // revision 52: within a sub-sector, a code scope's rows (steel codes, primary smelters)
    const bandScope = codeScopeOf(riskSubsector, data.profile)?.scope ?? null;
    const bandSubsector = subsectorRowsOf(riskSubsector, bandScope) ? riskSubsector : null;
    let benchmarks = bandsFor(detectedIndustry, sizeBand, bandSubsector, bandScope);
    const industryRisk = industryRiskOf(detectedIndustry, { subsector: riskSubsector, ...(riskOptions?.bySubsector ? { bySubsector: riskOptions.bySubsector } : {}) });
    if (riskOptions?.table && industryRisk.source === 'subsector') {
        // measurement only: the volatility table follows the sub-sector's risk for the ratios the group takes from a table
        const { origin } = agencyRowsOf(detectedIndustry), t = AGENCY_TABLES[industryRisk.risk <= 1 ? 'low' : industryRisk.risk === 2 ? 'medial' : 'standard'];
        benchmarks = { ...benchmarks };
        for (const [k, o] of Object.entries(origin)) if (o === 'table') benchmarks[k] = t[k];
    }

    // INPUT STATES (inputStates.js): each ratio is ok, derivable from the statements, a defined zero,
    // not applicable, or missing. Scored from its value unless not applicable (excluded, reweighted
    // within its category below) or missing (0 points, flagged).
    const inputs = resolveInputs(data, { interestBasis: agencyRowsOf(detectedIndustry).interestBasis, leasesInDebt: leasesInDebtApplies(data, detectedIndustry) });
    // Revision 101 (owner, 2026-10-25; LEASE_ADJUSTED_EBITDA): where the lease line counts as debt, debt / EBITDA reads EBITDA
    // plus the operating lease cost (the methodologies adjust both sides); without that line EBITDA stays as filed and the
    // ratio says so. EBITDA's sign rules (EBITDA <= 0) read EBITDA as filed.
    let leaseAdjusted = null;
    if (leasesInDebt.applied) {
        const rent = data.extraLines?.operatingLeaseCost, d = inputs.debtToEBITDA, e0 = ebitdaOf(data);
        const scored = [STATES.OK, STATES.DERIVABLE, STATES.DERIVABLE_APPROX].includes(d.state) && Number.isFinite(d.value);
        if (typeof rent === 'number' && Number.isFinite(rent) && rent > 0) {
            leaseAdjusted = { operatingLeaseCost: rent, ebitda: e0, adjusted: scored && e0 > 0 };
            if (leaseAdjusted.adjusted) inputs.debtToEBITDA = { ...d, value: d.value * e0 / (e0 + rent) };
        } else leaseAdjusted = { operatingLeaseCost: null, adjusted: false, missing: true };
    }
    // work-order step 6 (revision 54 on): the sub-sector's points where it has its own (industryPoints.js)
    const pointsSubsector = pointsOf(riskSubsector) ? riskSubsector : null;
    const MAX_POINTS = { ...(pointsOf(pointsSubsector) ?? RATIO_MAX_POINTS) };
    // work-order step 7, part B (revision 64 on): a sub-sector's scored NEW ratio (industryPoints.js SUBSECTOR_EXTRA_RATIOS),
    // scored only under the master's condition, its points otherwise given to `elseTo`
    const extraSpecs = extraRatiosOf(pointsSubsector), ebitdaNow = ebitdaOf(data), extraScored = {};
    for (const [k, x] of Object.entries(extraSpecs)) {
        if (x.when === 'always' || (x.when === 'ebitdaAtOrBelowZero' && Number.isFinite(ebitdaNow) && ebitdaNow <= 0)) extraScored[k] = x;
        else MAX_POINTS[x.elseTo] += x.points;
    }
    // Revision 114 (payableDays.js): the change in payable days and payable days against peers, in Liquidity, each only where
    // its inputs are read, funded from the current ratio, quick ratio and cash / assets pro rata
    const payableDays = {};
    {
        const now = dpoNow(data, inputs.dpo), before = dpoPrior(data), band = dpoLevelBandOf(riskSubsector, detectedIndustry);
        if (now !== null && before !== null) payableDays.dpoChange = { points: PAYABLE_DAYS.change.points, value: now - before, bands: PAYABLE_DAYS.change.bands, prior: before };
        if (now !== null && band) payableDays.dpoLevel = { points: PAYABLE_DAYS.level.points, value: now, bands: band };
        // an upload line marked not provided (payables or cost of revenue): the level is missing, 0 of its point, never dropped,
        // so leaving a line out never raises a score (the omission test; owner, 2026-10-21)
        else if (band && now === null) {
            const gone = ['balance.accountPayables', 'income.costOfRevenue'].filter((f) => /^missing: not provided/.test(String(data.sources?.fields?.[f] ?? '')));
            if (gone.length) payableDays.dpoLevel = { points: PAYABLE_DAYS.level.points, value: null, bands: band, missing: `not provided: ${gone.join(', ')}` };
        }
        const take = Object.values(payableDays).reduce((t, x) => t + x.points, 0), from = PAYABLE_DAYS.fundedFrom, tot = from.reduce((t, k) => t + MAX_POINTS[k], 0);
        if (take > 0 && tot > 0) for (const k of from) MAX_POINTS[k] -= take * MAX_POINTS[k] / tot;
        for (const [k, x] of Object.entries(payableDays)) extraScored[k] = { category: PAYABLE_DAYS.category, points: x.points, direction: 'lower' };
    }
    let scores = {};
    for (const k of Object.values(CATEGORY_RATIOS).flat()) {
        const x = inputs[k];
        const tag = { state: x.state, ...(x.note ? { note: x.note } : {}) };
        const src = { inputs: inputsOf(data, k, x.state) };   // [{ field, source }] (sources.js)
        scores[k] = x.state === STATES.NA || x.state === STATES.MISSING
            ? { value: null, score: 0, maxPoints: MAX_POINTS[k], ...tag, ...(x.state === STATES.MISSING ? { missing: true } : {}), ...src }
            : { ...scoreRatio(x.value, benchmarks[k], MAX_POINTS[k], LOWER_IS_BETTER.has(k) ? 'lower' : 'higher'), ...tag, ...src };
    }

    // the scored NEW ratios (debt / revenue): debt as the leverage ratios read it; no debt (the defined zero of debt / EBITDA) at the top band
    for (const [k, x] of Object.entries(extraScored)) {
        if (payableDays[k]) {
            // revision 114: days, lower is better; the change reads this year's and the previous fiscal year's DPO
            const p = payableDays[k], src = [...inputsOf(data, 'dpo', inputs.dpo.state), ...(k === 'dpoChange' ? [{ field: 'history[0].payables', source: 'earlier 10-K as filed' }, { field: 'history[0].costOfRevenue', source: 'earlier 10-K as filed' }] : [])];
            scores[k] = p.missing ? { value: null, score: 0, maxPoints: x.points, state: STATES.MISSING, missing: true, note: p.missing, inputs: src }
                : { ...scoreRatio(p.value, p.bands, x.points, 'lower'), state: STATES.OK, ...(k === 'dpoChange' ? { prior: p.prior } : {}), inputs: src };
            continue;
        }
        const rev = data.income?.revenue, debtInput = inputs.debtToEBITDA;
        const src = [...inputsOf(data, 'debtToEBITDA', debtInput.state).filter((i) => /debt|lease/i.test(i.field)), ...inputsOf(data, 'netMargin', STATES.OK).filter((i) => i.field === 'income.revenue')];
        if (debtInput.state === STATES.DEFINED_ZERO) { scores[k] = { ...scoreRatio(0, benchmarks[k], x.points, x.direction), state: STATES.DEFINED_ZERO, note: 'no debt', inputs: src }; continue; }
        if (k === 'debtToCapital') {
            // revision 65: debt / (debt + equity); equity blank: missing; debt + equity at 0 or below: no capital to compare, 0 points
            const eq = equityOf(data), d = debtOf(data), srcC = [...src.filter((i) => !/revenue/.test(i.field)), ...inputsOf(data, 'roe', STATES.OK).filter((i) => /equity/i.test(i.field))];
            if (debtInput.state === STATES.MISSING || !Number.isFinite(eq)) scores[k] = { value: null, score: 0, maxPoints: x.points, state: STATES.MISSING, missing: true, inputs: srcC };
            else if (!(d + eq > 0)) scores[k] = { value: null, score: 0, maxPoints: x.points, state: STATES.OK, note: 'debt plus equity is 0 or below (negative equity): 0 points', inputs: srcC };
            else scores[k] = { ...scoreRatio(d / (d + eq), benchmarks[k], x.points, x.direction), state: STATES.OK, inputs: srcC };
            continue;
        }
        if (!(Number.isFinite(rev) && rev > 0) || debtInput.state === STATES.MISSING) scores[k] = { value: null, score: 0, maxPoints: x.points, state: STATES.MISSING, missing: true, inputs: src };
        else scores[k] = { ...scoreRatio(debtOf(data) / rev, benchmarks[k], x.points, x.direction), state: STATES.OK, note: 'EBITDA is 0 or below: debt to revenue is scored in place of part of debt to EBITDA', inputs: src };
    }

    // revision 101: the lease-adjusted debt / EBITDA lists the lease cost among its inputs; without the line, the note
    if (leaseAdjusted?.adjusted) scores.debtToEBITDA = { ...scores.debtToEBITDA, note: `${scores.debtToEBITDA.note ? `${scores.debtToEBITDA.note}; ` : ''}EBITDA plus the operating lease cost (the lease liability is in debt)`, inputs: [...(scores.debtToEBITDA.inputs || []), { field: LEASE_ADJUSTED_EBITDA.line, source: sourceOf(data, LEASE_ADJUSTED_EBITDA.line) }] };
    else if (leaseAdjusted?.missing && [STATES.OK, STATES.DERIVABLE, STATES.DERIVABLE_APPROX].includes(scores.debtToEBITDA.state)) scores.debtToEBITDA = { ...scores.debtToEBITDA, note: `${scores.debtToEBITDA.note ? `${scores.debtToEBITDA.note}; ` : ''}${LEASE_ADJUSTED_EBITDA.note}` };

    // FCF / debt with debt (revision 22): free cash flow <= 0 scores 0, and the points run to 0 at 0 (fcfToDebtPoints).
    const fcfRule = [STATES.OK, STATES.DERIVABLE, STATES.DERIVABLE_APPROX].includes(scores.fcfToDebt.state) && Number.isFinite(scores.fcfToDebt.value)
        ? fcfToDebtPoints(scores.fcfToDebt.value, benchmarks.fcfToDebt, MAX_POINTS.fcfToDebt) : null;
    if (fcfRule) scores.fcfToDebt = { ...scores.fcfToDebt, score: fcfRule.standard, ...(fcfRule.note ? { note: fcfRule.note } : {}) };

    // Information, no points. Where the bucket has bands from data for the ratio (dataBands.js, revision 19), the
    // position in them as a share of a band like a scored ratio's (display only).
    const infoRow = (k, band, dir = 'lower') => {
        const x = inputs[k];
        return { value: x.value, state: x.state, ...(x.note ? { note: x.note } : {}), inputs: inputsOf(data, k, x.state),
            ...(band && !band.kept && typeof x.value === 'number' && Number.isFinite(x.value)
                ? { bands: { excellent: band.excellent, good: band.good, fair: band.fair, poor: band.poor }, share: scoreRatio(x.value, band, 1, dir).score } : {}) };
    };
    const dataBands = DATA_BANDS[detectedIndustry]?.ratios || {};
    const information = {
        // Receivable days (DSO), revision 18: receivables turnover and receivables / sales left the score (no signal on the
        // look-back). Same value and state as the CCC's DSO component.
        receivableDays: infoRow('dso', dataBands.dso),
        // The cash conversion cycle, revision 20: it left Liquidity (no signal on the look-back; a company that stops
        // paying its suppliers shortens its cycle). DSO, DIO and DPO (not scored since revision 11) are its components.
        cashConversionCycle: { ...infoRow('cashConversionCycle', dataBands.cashConversionCycle),
            components: Object.fromEntries(['dso', 'dio', 'dpo'].map((k) => [k,
                { value: inputs[k].value, state: inputs[k].state, ...(inputs[k].note ? { note: inputs[k].note } : {}), inputs: inputsOf(data, k, inputs[k].state) }])) },
        // Revision 21 (the category-weights review): asset turnover and inventory turnover (no signal out of sample) and
        // net debt / EBITDA (a duplicate of debt / EBITDA) left the score; shown with their values, states and, for the
        // turnovers, the bucket's bands from data where it has them.
        assetTurnover: infoRow('assetTurnover', dataBands.assetTurnover, 'higher'),
        inventoryTurnover: infoRow('inventoryTurnover', dataBands.inventoryTurnover, 'higher'),
        netDebtToEBITDA: infoRow('netDebtToEBITDA'),
        // Revision 115 (owner, 2026-10-27; the simplification review): ROE, the operating margin and working capital / assets
        // left the score (their points to the rest of their category pro rata); shown with their values, no points.
        roe: infoRow('roe'), operatingMargin: infoRow('operatingMargin'), workingCapitalToAssets: infoRow('workingCapitalToAssets')
    };
    // Cash net of air traffic liability (2026-10-15, docs/airlines-step0-2026-10.md): passengers' prepaid tickets are
    // cash the airline owes in service. Information only: the 12-month coverage it would imply, never scored. The line
    // comes from the printed balance sheet (data.airTraffic, read by the SEC adapter), labelled with its source.
    const atl = data.airTraffic;
    if (atl && typeof atl.value === 'number' && Number.isFinite(atl.value) && typeof data.balance.cashAndCashEquivalents === 'number') {
        const cashAndSti = data.balance.cashAndCashEquivalents + (typeof data.balance.shortTermInvestments === 'number' ? data.balance.shortTermInvestments : 0);
        const parts = liquidityCoverageParts(data);
        information.cashNetOfAirTrafficLiability = { value: cashAndSti - atl.value, state: 'ok', cashAndShortTermInvestments: cashAndSti, airTrafficLiability: atl.value,
            source: `${atl.label} (${atl.tag}, ${atl.how})`,
            inputs: [...inputsOf(data, 'cashToAssets', 'ok').filter((i) => i.field !== 'balance.totalAssets'), { field: 'balance.airTrafficLiability', source: `printed balance sheet: "${atl.label}" (${atl.tag}, ${atl.how})` }],
            ...(parts && parts.uses > 0 ? { coverage: (parts.sources - Math.min(atl.value, cashAndSti)) / parts.uses, coverageAsScored: parts.sources / parts.uses } : {}) };
    }
    // Guarantees given, maximum exposure (additional data, docs/additional-debt-plan-2026-10.md): shown, never scored.
    // A fact with no level (a user entry, unmeasured; decided 2026-10-15), shown against cash and equity.
    if (typeof data.guaranteeExposure === 'number' && data.guaranteeExposure > 0) {
        const n = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
        const cash = n(data.balance.cashAndCashEquivalents) === null ? null : data.balance.cashAndCashEquivalents + (n(data.balance.shortTermInvestments) ?? 0);
        const equity = n(data.balance.totalStockholdersEquity ?? data.balance.totalEquity);
        information.guaranteeExposure = { value: data.guaranteeExposure, cashAndShortTermInvestments: cash, equity,
            ...(cash > 0 ? { timesCash: data.guaranteeExposure / cash } : {}), ...(equity > 0 ? { shareOfEquity: data.guaranteeExposure / equity } : {}) };
    }
    // Additional debt and 12-month obligations entered by the user (additionalDebt.js): what they add, for the flags.
    if (data.additionalDebtSummary) information.additionalDebt = { ...data.additionalDebtSummary };
    // Negative equity (2026-10-15, docs/negative-equity-step0-2026-10.md): the figures behind the display-only flag
    // "Negative equity with a net loss or negative operating cash flow" (src/lib/flags.js). Information only: ROE stays
    // not applicable at equity <= 0 and nothing here is scored.
    const eq = equityOf(data);
    if (typeof eq === 'number' && Number.isFinite(eq) && eq <= 0) {
        const fin = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
        information.negativeEquity = { equity: eq, netIncome: fin(income.netIncome), operatingCashFlow: fin(cashFlow.operatingCashFlow) };
    }

    // EBITDA = operating income + D&A; NaN when a part is blank (so every EBITDA rule below is off).
    const ebitda = ebitdaOf(data) ?? NaN;

    // V2.9 FIX: When EBITDA is negative, debt/EBITDA ratios produce misleading positive values
    // (negative/negative = positive). Zero them so a distressed company doesn't score maximum points.
    // Revision 23 (2026-10-16, docs/nodebt-ebitda-step0-2026-10.md, option K): a company with no debt (a defined zero)
    // keeps its top band; no debt is not poor leverage. With debt, Debt/EBITDA still scores 0 (and gets no tail).
    if (ebitda <= 0) {
        // Revision 21: net debt / EBITDA is information (noted there, never scored)
        if (scores.debtToEBITDA.state !== STATES.MISSING && scores.debtToEBITDA.state !== STATES.DEFINED_ZERO) scores.debtToEBITDA = { ...scores.debtToEBITDA, score: 0, note: 'EBITDA <= 0: ratio meaningless, zeroed' };
        if (information.netDebtToEBITDA.state !== STATES.MISSING) information.netDebtToEBITDA.note = 'EBITDA <= 0: ratio meaningless';
    }
    // Revision 113 (CASH_COVERS_DEBT, above): the two ratios on the margin ramp, and cash covering debt where it scores more.
    // Replaces revision 38's debt against cash (DEBT_VS_CASH's share is unchanged).
    let cashCoversDebt = null;
    {
        const isN = (x) => typeof x === 'number' && Number.isFinite(x);
        const b = data.balance || {};
        const debt = debtOf(data) || 0;
        // cash and short-term investments as every other ratio reads them (cash + STI), never a combined line (round 2)
        const cash = (isN(b.cashAndCashEquivalents) ? b.cashAndCashEquivalents : 0) + (isN(b.shortTermInvestments) ? b.shortTermInvestments : 0);
        const share = debt <= 0 ? DEBT_VS_CASH.share : cash > 0 ? DEBT_VS_CASH.share * Math.max(0, 1 - debt / cash) : 0;
        const fcf = cashFlow.freeCashFlow, rev = income?.revenue;
        const marginOf = (x) => (isN(rev) && rev > 0 ? x / rev : x > 0 ? MAGNITUDE_RAMP.to : MAGNITUDE_RAMP.from);
        const ratios = {};
        let points = 0, maxPoints = 0;
        const apply = (k, x, what) => {
            const r = scores[k];
            if (!r || r.state === STATES.MISSING || !isN(x)) return;
            const m = marginOf(x), sh = magnitudeShare(m);
            const noDebt = r.state === STATES.DEFINED_ZERO || debt <= 0;   // the engine's no-borrowings test (revision 41)
            const own = noDebt ? MAX_POINTS[k] : x > 0 ? r.score : 0;
            const fade = m <= MAGNITUDE_RAMP.to ? 1 : Math.max(0, 1 - (m - MAGNITUDE_RAMP.to) / (CASH_COVERS_DEBT.fadeTo - MAGNITUDE_RAMP.to));
            const cashPts = Math.round(share * MAX_POINTS[k] * fade * 100) / 100, ownPts = Math.round(own * sh * 100) / 100;
            const pct = (v) => `${v >= 0 ? '+' : ''}${(v * 100).toFixed(1)}%`;
            if (cashPts > ownPts) {
                points += cashPts; maxPoints += MAX_POINTS[k];
                ratios[k] = { margin: isN(rev) && rev > 0 ? m : null, own: ownPts, cash: cashPts, maxPoints: MAX_POINTS[k] };
                scores[k] = { ...r, score: 0, movedTo: CASH_COVERS_DEBT.category,
                    note: `${x <= 0 ? `not meaningful at a loss (${what} at or below 0)` : `${what} margin ${pct(m)}`}: scored in Liquidity as cash covering debt` };
            } else {
                scores[k] = { ...r, score: ownPts, ...(x <= 0 ? { note: `not meaningful at a loss (${what} at or below 0)` } : sh < 1 ? { note: `near breakeven: on the margin ramp (${what} margin ${pct(m)})` } : {}) };
            }
        };
        apply('debtToEBITDA', ebitda, 'EBITDA');
        apply('fcfToDebt', fcf, 'free cash flow');
        if (maxPoints > 0) {
            cashCoversDebt = { points: Math.round(points * 100) / 100, maxPoints, share, debt, cash, ratios };
            scores.cashCoversDebt = { value: debt > 0 ? cash / debt : null, score: cashCoversDebt.points, maxPoints, state: STATES.OK,
                note: debt > 0 ? `cash and short-term investments against debt: ${Math.round(share * 1000) / 10}% of the points${Object.values(ratios).some((x) => x.cash < Math.round(share * x.maxPoints * 100) / 100 - 0.005) ? ', fading above a 2% margin' : ''}` : `no debt: ${Math.round(share * 1000) / 10}% of the points`,
                inputs: [...inputsOf(data, 'cashToAssets', STATES.OK).filter((i) => i.field !== 'balance.totalAssets'), ...inputsOf(data, 'debtToEBITDA', scores.debtToEBITDA.state).filter((i) => /debt|lease/i.test(i.field))] };
            extraScored.cashCoversDebt = { category: CASH_COVERS_DEBT.category, points: maxPoints, rule: true };
        }
    }
    const debtVsCash = null;   // revision 38's rule, replaced by revision 113's (scores from earlier revisions keep theirs)
    // Revision 45 (brief 2.12): defined-zero debt with interest above DEFINED_ZERO_DEBT_LIMIT.interestShareOver of revenue
    // keeps at most its share of debt / EBITDA's and FCF / debt's points until the user confirms no borrowings
    let definedZeroDebt = null;
    {
        const rev = income?.revenue, interest = income?.interestExpense;
        // a reviewed captive-finance read (statements/captiveFinance.js: the debt printed by member, the finance arm left out)
        // was read, not missed: the limit, which is for debt that may not have been read, does not apply (owner, 2026-10-22)
        const captiveRead = String(data.sources?.fields?.['balance.totalDebt'] ?? '').startsWith('derived: industrial debt only');
        if (!captiveRead && isNumber(rev) && rev > 0 && isNumber(interest) && interest > DEFINED_ZERO_DEBT_LIMIT.interestShareOver * rev) {
            const confirmed = data.confirmations?.noBorrowings || null;
            const ratios = {};
            for (const k of ['debtToEBITDA', 'fcfToDebt']) {
                const r = scores[k], limit = Math.round(DEFINED_ZERO_DEBT_LIMIT.share * MAX_POINTS[k] * 100) / 100;
                if (r?.state !== STATES.DEFINED_ZERO || !(r.score > limit)) continue;
                ratios[k] = { before: r.score, after: confirmed ? r.score : limit };
                if (!confirmed) scores[k] = { ...r, score: limit, note: `debt read as 0 with interest expense of ${(interest / rev * 100).toFixed(1)}% of revenue: at most ${Math.round(DEFINED_ZERO_DEBT_LIMIT.share * 100)}% of the points until no borrowings are confirmed` };
            }
            if (Object.keys(ratios).length) definedZeroDebt = { interestShare: interest / rev, ratios, limited: !confirmed, ...(confirmed ? { confirmed } : {}) };
        }
    }
    // Revision 31: interest cover of 0 or less (EBITDA, or EBIT on an EBIT grid, at or below 0) scores 0. The rating-agency
    // grids put some groups' fade-out floor below 0 (Energy -2.4x), where a loss would otherwise earn points. Revision 43
    // (owner, 2026-10-21): in every input state with a value (ok, derived, approximate), not only ok: a derived or
    // approximate input let a negative cover keep points (107 look-back 10-Ks, mean 0.54 points)
    const ic = scores.ebitdaToInterest;
    if (typeof ic.value === 'number' && Number.isFinite(ic.value) && ic.value <= 0 && ic.score > 0) {
        scores.ebitdaToInterest = { ...scores.ebitdaToInterest, score: 0, note: 'interest cover <= 0: scores 0' };
    }

    // Revision 42 (brief 2.6, b2; COVERAGE_RULES.excellentFromCash): the 12-month coverage earns more than the good point's
    // share of its points (82%) only as far as cash, short-term investments and undrawn committed lines alone would earn
    // against the same uses; operating cash flow, a forecast, lifts it to the good point and no further. Continuous: at
    // most the higher of the two; more cash never lowers it.
    let coverageFromCash = null;
    {
        const lc = scores.liquidityCoverage;
        const parts = [STATES.OK, STATES.DERIVABLE, STATES.DERIVABLE_APPROX].includes(lc.state) ? liquidityCoverageParts(data) : null;
        if (parts && parts.uses > 0) {
            const cashOnly = (parts.cash + parts.shortTermInvestments + parts.undrawnFacilities) / parts.uses;
            const atGood = Math.round(COVERAGE_RULES.excellentFromCash.goodShare * MAX_POINTS.liquidityCoverage * 100) / 100;
            const fromCash = scoreRatio(cashOnly, benchmarks.liquidityCoverage, MAX_POINTS.liquidityCoverage, 'higher').score;
            const limit = Math.max(atGood, fromCash);
            if (lc.score > limit) {
                coverageFromCash = { before: lc.score, after: limit, cashOnly, atGood, fromCash };
                scores.liquidityCoverage = { ...lc, score: limit, note: `${lc.note ? `${lc.note}; ` : ''}excellent only from cash: cash, short-term investments and committed lines alone cover the uses ${cashOnly.toFixed(2)}x` };
            }
        }
    }

    // Revision 115 (owner, 2026-10-27): ROE is information (no points), so revision 99's ROE 0 at equity <= 0 has nothing to act
    // on; liabilities / assets at 0 at negative equity with a loss (revision 25) is removed: it scores on its bands.
    // Negative retained earnings (revision 99, owner 2026-10-25; docs/benchmark-levels-step0-2026-10.md, V3;
    // NEGATIVE_RETAINED_EARNINGS): retained earnings / assets at or below 0 (an accumulated deficit) scores 0, in every
    // input state with a value; before, a small deficit kept part of its points on the fade past poor.
    {
        const re = scores.retainedEarningsToAssets;
        if (re && [STATES.OK, STATES.DERIVABLE, STATES.DERIVABLE_APPROX].includes(re.state) && typeof re.value === 'number' && Number.isFinite(re.value) && re.value <= NEGATIVE_RETAINED_EARNINGS.atOrBelow && re.score > 0) {
            scores.retainedEarningsToAssets = { ...re, score: NEGATIVE_RETAINED_EARNINGS.share * re.maxPoints, note: 'retained earnings at or below 0 (an accumulated deficit): 0 points' };
        }
    }

    const missingRatios = Object.keys(scores).filter((k) => scores[k].state === STATES.MISSING);
    const dataQualityWarning = missingRatios.length
        ? `Missing inputs, scored 0: ${missingRatios.join(', ')}` : null;

    // SCALE (5 points) - discrete bands on latest-fiscal-year revenue (see categories.js).
    // No market-cap input and no fallback: missing revenue scores 0 with missing: true.
    const scaleResult = { ...scoreScale(income.revenue), inputs: [{ field: 'income.revenue', source: sourceOf(data, 'income.revenue') }] };
    const scale = capCategory([scaleResult.score], CATEGORY_MAX.scale);

    // Categories: not-applicable ratios are excluded and their points reweighted across the rest of
    // the category, pro rata to maxPoints, so the category max (and the total of 100) is unchanged.
    // revision 113: a ratio whose points moved (movedTo: cash covering debt) counts in no category; the rule (extraScored
    // rule: true) is added on top of Liquidity below, outside its reweighting
    const catKeys = (cat) => [...CATEGORY_RATIOS[cat].filter((k) => !scores[k].movedTo), ...Object.keys(extraScored).filter((k) => extraScored[k].category === cat && !extraScored[k].rule)];
    const sumOf = (cat) => scoreCategory(catKeys(cat).map((k) => ({
        points: scores[k].score, maxPoints: scores[k].maxPoints, applicable: scores[k].state !== STATES.NA
    })), categoryMaxOf(cat, catKeys(cat).reduce((t, k) => t + scores[k].maxPoints, 0)));   // revision 99: the category's own ratios' points (CATEGORY_MAX for the default points)
    // revision 113: cash covering debt's points and maximum on top of Liquidity's own: a not-applicable liquidity ratio's
    // points stay with the liquidity ratios, never spread onto the rule (MoneyGram, no current assets: 50 -> 40 otherwise)
    const liquidity0 = sumOf('liquidity'), ccdRule = scores.cashCoversDebt;
    const liquidity = ccdRule ? { ...liquidity0, rawSum: liquidity0.rawSum + ccdRule.score, cappedPoints: liquidity0.cappedPoints + ccdRule.score, maxPoints: liquidity0.maxPoints + ccdRule.maxPoints, cashCoversDebt: ccdRule.score } : liquidity0;
    const financialStrength = sumOf('financialStrength');
    const profitability = sumOf('profitability');
    const stability = sumOf('stability');

    // Calculate totals from each category's capped points
    const categories = { liquidity, financialStrength, profitability, scale, stability };

    // COVERAGE: how many of the 100 points had an input. A missing ratio's points (after its
    // category's reweighting) count as uncovered; not-applicable points were reweighted onto ratios
    // that have inputs, so they count as covered.
    const byState = (st) => Object.keys(scores).filter((k) => scores[k].state === st);
    let uncovered = scaleResult.missing ? CATEGORY_MAX.scale : 0;
    for (const cat of Object.keys(CATEGORY_RATIOS)) {
        for (const k of catKeys(cat)) if (scores[k].state === STATES.MISSING) uncovered += scores[k].maxPoints * categories[cat].reweight;
    }
    const coverage = {
        pointsWithInput: Math.round((MAX_TOTAL - uncovered) * 100) / 100,
        outOf: MAX_TOTAL,
        missing: byState(STATES.MISSING).length + (scaleResult.missing ? 1 : 0),
        notApplicable: byState(STATES.NA).length,
        derived: byState(STATES.DERIVABLE).length + byState(STATES.DERIVABLE_APPROX).length,
        approximate: byState(STATES.DERIVABLE_APPROX).length,
        definedZero: byState(STATES.DEFINED_ZERO).length,
        missingInputs: [...byState(STATES.MISSING), ...(scaleResult.missing ? ['scale'] : [])]
    };
    let rawScore = Object.values(categories).reduce((sum, c) => sum + c.cappedPoints, 0);
    
    // Points added or multipliers applied outside the six categories, reported in the result
    // so every point stays traceable (they are not part of any category total).
    const ruleEffects = { leverageTail: null, industryRisk: null, distressCap: null, negativeEquityCap: null, goingConcernCap: null, ceilings: null, debtVsCash, ...(cashCoversDebt ? { cashCoversDebt } : {}), ...(definedZeroDebt ? { definedZeroDebt } : {}), ...(coverageFromCash ? { coverageFromCash } : {}), ...(leasesInDebt.applied ? { leasesInDebt: leasesInDebt.applied } : {}), ...(leaseAdjusted ? { leaseAdjustedEbitda: leaseAdjusted } : {}) };

    // Industry risk (revision 33): the one industry adjustment, the group's industry-risk multiplier on the whole score
    // (industryRisk.js; benchmarks.riskMultiplier). It replaces the cyclicality rule.
    const beforeIndustry = Math.min(MAX_TOTAL, Math.max(0, Math.round(rawScore)));
    let adjustedScore = Math.min(MAX_TOTAL, Math.max(0, Math.round(rawScore * industryRisk.multiplier)));
    ruleEffects.industryRisk = { group: detectedIndustry, risk: industryRisk.risk, multiplier: industryRisk.multiplier, before: beforeIndustry, after: adjustedScore,
        ...(industryRisk.source === 'subsector' ? { subsector: riskSubsector } : {}) };

    // V2.9 BANKRUPTCY / SEVERE DISTRESS DETECTION
    // A company simultaneously burning cash, losing money, and with
    // negative EBITDA is either bankrupt or in severe distress.
    // No score above 15 is defensible in that situation.
    // Net margin = net income / revenue from the statements (the same net income as the scored ratio);
    // blank counts as 0, so a company without both lines is never capped. External review round 2 (revision 41): a blank
    // operating cash flow is unknown, not 0, so the test does not hold; a blank free cash flow takes operating cash flow
    // (free cash flow = operating cash flow - capex, never above it).
    const ocfKnown         = typeof cashFlow.operatingCashFlow === 'number' && Number.isFinite(cashFlow.operatingCashFlow);
    const operatingCF_bk   = ocfKnown ? cashFlow.operatingCashFlow : NaN;
    const fcf_bk           = typeof cashFlow.freeCashFlow === 'number' && Number.isFinite(cashFlow.freeCashFlow) ? cashFlow.freeCashFlow : operatingCF_bk;
    const netMargin_bk     = statementRatio(data, 'netMargin') || 0;

    // Revision 45 (MAGNITUDE_RAMP): the three sign tests as one margin, the highest of EBITDA, operating cash flow and free
    // cash flow over revenue; the coverage's ceiling holds in full at -2% or less and rises to none at +2%. EBITDA from an
    // approximate operating income never triggers it (ruleEffects.distressCap.approximate records the cap it would set).
    const approxOI = isApproximate(data, 'income.operatingIncome');
    const notAppliedApprox = [];   // revision 45: what an approximate operating income would have set (ruleEffects.approximateNotApplied)
    const isBankruptOrDistressed = ocfKnown && isNumber(ebitda) && isNumber(income.revenue) && income.revenue > 0 && netMargin_bk <= DISTRESS_CAP.netMarginAtOrBelow;
    if (isBankruptOrDistressed) {
        const beforeCap = adjustedScore;
        const coverage = scores.liquidityCoverage?.state === STATES.MISSING ? null : scores.liquidityCoverage?.value ?? null;
        const ceiling = distressCeiling(coverage);
        const rev = income.revenue, ocfM = operatingCF_bk / rev, fcfM = fcf_bk / rev;
        const margin = (ebitdaM) => Math.max(ebitdaM, ocfM, fcfM);
        const cap = onRamp(Number.isFinite(ceiling) ? ceiling : Infinity, magnitudeShare(margin(approxOI ? MAGNITUDE_RAMP.to : ebitda / rev)));
        const exactCap = onRamp(Number.isFinite(ceiling) ? ceiling : Infinity, magnitudeShare(margin(ebitda / rev)));
        // reported whenever the ramp sets a ceiling or the coverage lifts it; lowered: false when the ceiling is above the score
        if (Number.isFinite(cap) || (!Number.isFinite(ceiling) && magnitudeShare(margin(ebitda / rev)) < 1 && !approxOI)) {
            adjustedScore = Math.min(adjustedScore, cap);
            ruleEffects.distressCap = { before: beforeCap, after: adjustedScore, coverage, ceiling: Number.isFinite(cap) ? cap : null, margin: margin(ebitda / rev), lowered: adjustedScore < beforeCap };
        }
        if (approxOI && exactCap < cap) notAppliedApprox.push({ id: 'distress', cap: exactCap, detail: `EBITDA, operating cash flow and free cash flow at most ${(margin(ebitda / rev) * 100).toFixed(1)}% of revenue, net margin ${(netMargin_bk * 100).toFixed(1)}%` });
    }

    // Negative equity with large losses (revision 26): at most NEGATIVE_EQUITY_CAP.cap, after the distress cap. Revision 45
    // (MAGNITUDE_RAMP): on equity / total assets, 40 in full at -2% or less, rising to no cap at +2%; total assets not above
    // 0: the sign test (equity at or below 0)
    {
        const eqNL = equityOf(data), nmNL = statementRatio(data, 'netMargin'), ta = data.balance?.totalAssets;
        if (isNumber(eqNL) && isNumber(nmNL) && nmNL <= NEGATIVE_EQUITY_CAP.netMarginAtOrBelow) {
            const share = isNumber(ta) && ta > 0 ? magnitudeShare(eqNL / ta) : eqNL <= 0 ? 0 : 1;
            const cap = onRamp(NEGATIVE_EQUITY_CAP.cap, share);
            if (Number.isFinite(cap)) {
                const beforeNL = adjustedScore;
                adjustedScore = Math.min(adjustedScore, cap);
                ruleEffects.negativeEquityCap = { before: beforeNL, after: adjustedScore, ceiling: cap, equity: eqNL, netMargin: nmNL, ...(isNumber(ta) && ta > 0 ? { equityToAssets: eqNL / ta } : {}), lowered: adjustedScore < beforeNL };
            }
        }
    }

    // Revision 103: going-concern doubt stated in the 10-K caps the score (GOING_CONCERN_CAP), after the other caps
    if (data.goingConcern?.checked !== false && data.goingConcern?.stated === true) {
        const beforeGC = adjustedScore;
        adjustedScore = Math.min(adjustedScore, GOING_CONCERN_CAP.cap);
        ruleEffects.goingConcernCap = { before: beforeGC, after: adjustedScore, ceiling: GOING_CONCERN_CAP.cap, lowered: adjustedScore < beforeGC,
            ...(data.goingConcern.sentence ? { sentence: data.goingConcern.sentence } : {}), ...(data.goingConcern.location ? { location: data.goingConcern.location } : {}) };
    }
    // Earned-score ceilings (revision 36): the lowest that applies limits the total, after every other rule
    {
        const de = scores.debtToEBITDA;
        const deOk = de && de.state !== STATES.MISSING && de.state !== STATES.DEFINED_ZERO;
        const debt = debtOf(data);
        const { applied, notChecked, approximate } = earnedCeilingsOf(data, { debtToEBITDA: deOk ? de.value : null, debtToEBITDAFair: benchmarks?.debtToEBITDA?.fair, debtToEBITDAPoor: benchmarks?.debtToEBITDA?.poor,
            debtWithNonPositiveEBITDA: isNumber(debt) && debt > 0 && isNumber(ebitda) && ebitda <= 0, debtToEBITDANotProvided: de?.state === STATES.MISSING && /^not provided/.test(String(de.note ?? '')), approximateOperatingIncome: approxOI });
        const before = adjustedScore, lifted = new Set(liftCeilings || []);
        for (const c of applied) if (!lifted.has(c.id)) adjustedScore = Math.min(adjustedScore, c.cap);
        // revision 45: the ceilings an approximate operating income would have set, not applied (shown on the score where
        // one would have lowered it)
        ruleEffects.ceilings = { before, after: adjustedScore, applied: applied.map((c) => ({ ...c, binding: c.cap < before, ...(lifted.has(c.id) ? { lifted: true } : {}) })), notChecked, lowered: adjustedScore < before };
        notAppliedApprox.push(...(approximate || []));
    }
    // revision 45: each ceiling or cap an approximate operating income would have set, with whether it would have lowered
    // the score as it stands (the Score tab shows a line for those)
    if (notAppliedApprox.length) ruleEffects.approximateNotApplied = notAppliedApprox.map((c) => ({ ...c, wouldLower: c.cap < adjustedScore }));

    return {
        total: adjustedScore,
        // Sum of this run's category maxes (= MAX_TOTAL = 100); the score is out of this.
        maxTotal: Math.round(Object.values(categories).reduce((sum, c) => sum + c.maxPoints, 0) * 1e9) / 1e9,
        rawScore: Math.round(rawScore),
        categoryTotals: Object.fromEntries(
            Object.entries(categories).map(([k, c]) => [k, Math.round(c.cappedPoints)])
        ),
        // Per category: rawSum (uncapped sum of ratio points), cappedPoints (counted toward the
        // score, never above maxPoints), maxPoints, capped.
        categories,
        scores,
        scale: scaleResult,
        information,
        detectedIndustry,
        // revision 32: the revenue size band whose peer rows were used (null: every-size rows) and the peer-bands version
        sizeBand, peerBandsVersion: PEER_BANDS_VERSION,
        bandSubsector,   // revision 49: the sub-sector whose own band rows were used (subsectorBands.js), or null
        pointsSubsector,   // revision 54: the sub-sector whose own points were used (industryPoints.js), or null
        categoryRatios: CATEGORY_RATIOS,   // revision 99: which category each scored ratio counts in (ROE and the operating margin moved to Profitability); pages read it, older scores lack it
        newRatios: newRatiosOf(data, riskSubsector),   // work-order step 7, part A: the industry master's NEW ratios, information only (newRatios.js)
        bandScope,   // revision 52: the code scope within it whose rows were used ('steel', 'primary smelting'), or null
        bandSource: bandSourceOf(detectedIndustry),   // bands from data (n, years, version) or null (hand-set bands)   // benchmark bucket (utility type from FMP's industry name)
        riskMultiplier: industryRisk.multiplier,
        ruleEffects,
        coverage,
        gates: {
            ...(gates || {})   // frozen keys are reported exactly as given (none is derived since revision 33)
        },
        dataQualityWarning: dataQualityWarning
    };
}
