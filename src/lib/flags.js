// Flags on the Score tab: a deterministic reading of an engine result, presentation only (never scores).
// Each flag names the rule behind it and the points involved, so it traces to the same rule as the score.
//   High    a failed data check (the statements contradict the filing's own arithmetic or context: identities,
//           period, form; statements/verify/runtime.js, the file record's dataChecks); a scored ratio past its "poor"
//           point (scoreRatio: below 35% of its points); EBITDA <= 0 zeroing the EBITDA leverage ratios; the distress
//           cap; the negative-equity cap when it lowered the score (revision 26); a payment-default cap (additional data)
//   Medium  a missing input (0 points); an approximate input (operating income = pre-tax income + interest; free cash flow
//           = operating cash flow - D&A);
//           a cyclicality penalty on scores before revision 33 (payment rules 3: days beyond terms and disagreeing entries are facts, not flags);
//           negative equity with a net loss or negative operating cash flow (scored since revision 25; measured on the
//           look-back); the incomplete-data flag under 80 of 100 points (revision 25)
//   Low     a derived input; a reviewed data exception on an input; the 12-month coverage's estimates
//           (last fiscal year's operating cash flow as the estimate of the next twelve months)
import { bandsFor, bandOriginOf, SUBSECTORS, SAME_IN_EVERY_GROUP, DISTRESS_CAP, NEGATIVE_EQUITY_CAP, MAGNITUDE_RAMP, DEFINED_ZERO_DEBT_LIMIT, leaseLiabilityImplausible, GOING_CONCERN_CAP } from '../../scoring-engine/index.js';

const ZERO_BY_RULE = Object.freeze(['retainedEarningsToAssets']);   // revision 115: ROE and debt to tangible net worth left the score
import { NO_BORROWINGS } from '../../statements/sec-tags.js';
import { linesNotRead } from '../../statements/canonical.js';
import { LINE_LABELS } from './statementLines.js';
import { CAPEX_NOTE } from '../content/about.js';
import { partialDataNote } from './partialData.js';
import { formatRatio, ratioLabel } from './ratioFormat.js';
import { approxEffectText } from '../content/approxEffects.js';
import { CATEGORIES, APPROX_OI_ERROR, fmtPts, fmtMultiplier, fmtMoney, OCF_ESTIMATE_SOURCE } from './scoreView.js';
import { PRODUCT_NAME } from '../content/product.js';

export const FLAG_LEVELS = ['high', 'medium', 'low'];
// Negative equity with a net loss or negative operating cash flow: the measured 12-month hard-event rates (bankruptcy,
// default or distressed exchange), look-back 2015-2025 under revision 20 (docs/negative-equity-step0-2026-10.md).
// Display only: the flag never changes the score (ROE stays not applicable at equity <= 0).
export const NEGATIVE_EQUITY_RATES = Object.freeze({ flagged: 0.130, positiveEquity: 0.010, flaggedScore40NoGc: 0.048, positiveEquityScore40NoGc: 0.004 });
const pctText = (x) => `${(x * 100).toFixed(1)}%`;
const SCORED = CATEGORIES.flatMap((c) => c.ratios);
// Under this many of 100 points with an input, the incomplete-data flag (revision 25)
// Revision 26 (docs/extremes-step0-2026-10.md, part (a)): negative equity with a net margin of -10% or worse, hard events
// within 12 months at 12-month coverage of 2.0x or more, against positive equity with the same losses and coverage
export const NEGATIVE_EQUITY_CAP_RATES = Object.freeze({ highCoverage: 0.064, positiveEquity: 0.009 });
export const LOW_COVERAGE_POINTS = 80;
// The look-back behind it (docs/score-review-step2-2026-10.md): hard events within 12 months under 80 points and at full
// coverage, and the share of company-years whose outcome is unknown (the company stopped filing)
export const LOW_COVERAGE_RATES = Object.freeze({ under: 0.0161, full: 0.0154, unknownUnder: 0.052, unknownFull: 0.020 });
const pts = (earned, max) => ({ earned: Math.round(earned * 100) / 100, max });
const ptsText = (p) => `${fmtPts(p.earned)} of ${fmtPts(p.max)} ${p.max === 1 ? 'point' : 'points'}`;

// dataChecks: the file record's runtime data checks (optional). A failed check is flagged, never scored: the score
// stands as computed, and the flag says which figure contradicts the filing's own arithmetic.
// goingConcern: the file record's going-concern finding (statements/goingConcern.js; optional). Stated doubt is a high
// flag quoting the sentence and its section; it never changes the score.
// Blank lines that are very likely in the filing (revision 28): D&A or capex with property and equipment of at least 1% of
// assets; interest with debt above 1% of assets; operating income; every debt line with interest of at least 0.5% of
// revenue; retained earnings (not for partnerships, which have partners' capital instead).
export const READING_GAP = Object.freeze({ ppeShare: 0.01, debtShare: 0.01, interestShare: 0.005 });
export function readingGaps(st) {
  if (!st?.balance || !st?.income || !st?.cashFlow) return [];
  const b = st.balance, i = st.income, c = st.cashFlow, h = st.readingHints || {};
  const blank = (v) => !(typeof v === 'number' && Number.isFinite(v));
  const ta = b.totalAssets, ppe = h.ppeNet;
  const out = [];
  const ppeOk = typeof ppe === 'number' && ta > 0 && ppe >= READING_GAP.ppeShare * ta;
  if (blank(c.depreciationAndAmortization) && ppeOk) out.push({ field: 'cashFlow.depreciationAndAmortization', line: 'D&A', why: `The company holds ${fmtMoney(ppe)} of property and equipment, so it very likely reports depreciation` });
  if (blank(c.capitalExpenditure) && ppeOk) out.push({ field: 'cashFlow.capitalExpenditure', line: 'Capital expenditure', why: `The company holds ${fmtMoney(ppe)} of property and equipment, so it very likely reports capital spending` });
  const debt = b.totalDebt ?? ((b.shortTermDebt || 0) + (b.longTermDebt || 0));
  if (blank(i.interestExpense) && ta > 0 && debt > READING_GAP.debtShare * ta) out.push({ field: 'income.interestExpense', line: 'Interest expense', why: `The company has ${fmtMoney(debt)} of debt, so it very likely reports interest expense` });
  if (blank(i.operatingIncome)) out.push({ field: 'income.operatingIncome', line: 'Operating income', why: 'Every income statement has an operating result' });
  if (blank(b.totalDebt) && blank(b.shortTermDebt) && blank(b.longTermDebt) && i.revenue > 0 && i.interestExpense >= READING_GAP.interestShare * i.revenue) out.push({ field: 'balance.totalDebt', line: 'Debt', why: `Interest expense of ${fmtMoney(i.interestExpense)} says the company borrows` });
  if (blank(b.retainedEarnings) && !h.partnership) out.push({ field: 'balance.retainedEarnings', line: 'Retained earnings', why: 'A corporation\'s balance sheet has a retained earnings (or accumulated deficit) line' });
  return out;
}

export function flagsFor(score, { dataChecks = null, goingConcern = null, statements = null } = {}) {
  if (!score?.scores) return [];
  const out = [];
  const bands = bandsFor(score.detectedIndustry, score.sizeBand, score.bandSubsector, score.bandScope) || {};   // the rows the score used (revision 32: size band)
  const add = (level, rule, title, detail, points) => out.push({ level, rule, title, detail: points ? `${detail}; ${ptsText(points)}` : detail, points: points || null });

  // ---- high ----
  for (const c of dataChecks?.failed || []) {
    add('high', 'Data check', `Data check failed: ${c.name}`, `${c.field ? `${c.field.split('.')[1]}: ` : ''}${c.detail}. The score is shown as computed; check this figure against the 10-K before relying on it`);
  }
  if (dataChecks?.error) add('high', 'Data check', 'Data checks could not run', `${dataChecks.error}; the figures are unchecked`);
  // uploaded statements answered "unknown" (owner, 2026-10-22, question 7): medium flags; bankruptcy unknown counts as no filing
  const notChecked = statements?.upload?.notChecked;
  if (notChecked?.bankruptcy) add('medium', 'Not checked', 'Bankruptcy filing not checked', 'The uploader answered "unknown" to the bankruptcy question; the score treats it as no filing');
  if (notChecked?.goingConcern) add('medium', 'Not checked', 'Going-concern doubt not checked', 'No auditor\'s report in the document, and the uploader answered "unknown"');
  if (goingConcern?.stated) add('high', 'Going-concern doubt', 'Going-concern doubt stated in the 10-K', `"${goingConcern.sentence}" (${goingConcern.location}${goingConcern.document ? `, ${goingConcern.document}` : ''}). The score is at most ${GOING_CONCERN_CAP.cap}`);
  const cap = score.ruleEffects?.distressCap;
  // revision 17: the ceiling rises with the 12-month coverage (25 at 1.0x or less since revision 25, none from 2.0x); a score the ceiling
  // did not lower is a medium flag, the condition still shown
  const covText = (c) => (typeof c === 'number' && Number.isFinite(c) ? `${c.toFixed(2)}x` : c === Infinity ? 'no 12-month uses' : 'missing');
  const capLowered = cap && (cap.lowered ?? cap.after < cap.before);
  // revision 45: the three sign tests as one margin on the magnitude ramp
  const capWhy = cap && typeof cap.margin === 'number'
    ? `EBITDA, operating cash flow and free cash flow at most ${(cap.margin * 100).toFixed(1)}% of revenue (the cap holds in full at ${Math.round(MAGNITUDE_RAMP.from * 100)}% or less and lifts at +${Math.round(MAGNITUDE_RAMP.to * 100)}%) and net margin at or below -10%`
    : 'EBITDA, operating cash flow and free cash flow at or below 0 and net margin at or below -10%';
  if (cap && capLowered) add('high', 'Distress cap', `Distress cap applied: score at most ${cap.ceiling ?? cap.after}`, `${capWhy}; ${'coverage' in cap ? `12-month coverage ${covText(cap.coverage)} sets the ceiling at ${cap.ceiling}` : `the score is capped at ${DISTRESS_CAP.cap}`} (${cap.before} -> ${cap.after})`);
  // at the lowest ceiling (coverage 1.0x or less, or missing) with a score already under it: still high, nothing lowered
  else if (cap && cap.ceiling != null && cap.ceiling <= DISTRESS_CAP.cap) add('high', 'Distress cap', `Distress signals: score at most ${cap.ceiling}`, `${capWhy}; 12-month coverage ${covText(cap.coverage)} sets the ceiling at ${cap.ceiling}; the score (${cap.before}) is already below it`);
  else if (cap) add('medium', 'Distress cap', 'Distress signals, cap lifted by liquidity', `${capWhy}; 12-month coverage ${covText(cap.coverage)} ${cap.ceiling == null ? 'removes the cap (2.0x or more)' : `sets the ceiling at ${cap.ceiling}, above the score`}`);
  const ad = score.ruleEffects?.additionalData;
  const obsOf = (i) => ad?.payment?.observations?.[i];
  const pct = (f) => `${Math.round(f * 100)}%`;
  if (ad?.defaultCap) {
    const o = obsOf(ad.defaultCap.index);
    add('high', 'Payment default (provisional rule)', `Payment default, credit-related: score at most ${Math.round(ad.defaultCap.ceiling)}`,
      `A payment default observed ${o?.observedAt} (${o?.source}) caps the score at ${ad.defaultCap.cap} while fresh; it counts ${pct(o?.default?.fade ?? 0)} as of ${ad.asOf} and fades out with age`);
  }
  // revision 26: negative equity with a net margin of -10% or worse caps the score at 40 (high when it lowered the score)
  const neCap = score.ruleEffects?.negativeEquityCap;
  // revision 45: on the magnitude ramp (equity / total assets from -2%, the cap in full, to +2%, none)
  const neRamp = (c) => (typeof c.equityToAssets === 'number' ? `, equity of ${(c.equityToAssets * 100).toFixed(1)}% of total assets,` : '');
  const neRampEnd = (c) => (c.ceiling > NEGATIVE_EQUITY_CAP.cap ? ` (${NEGATIVE_EQUITY_CAP.cap} at ${Math.round(MAGNITUDE_RAMP.from * 100)}% of total assets or less, none from +${Math.round(MAGNITUDE_RAMP.to * 100)}%)` : '');
  const neCapText = (c) => `Equity ${fmtMoney(c.equity)}${neRamp(c)} and a net margin of ${(c.netMargin * 100).toFixed(1)}% (${Math.round(NEGATIVE_EQUITY_CAP.netMarginAtOrBelow * 100)}% or worse) cap the score at ${c.ceiling}${neRampEnd(c)}. In ${PRODUCT_NAME}'s look-back, such companies had a bankruptcy, default or distressed exchange within 12 months in ${pctText(NEGATIVE_EQUITY_CAP_RATES.highCoverage)} of cases even with 12-month coverage of 2.0x or more, against ${pctText(NEGATIVE_EQUITY_CAP_RATES.positiveEquity)} with positive equity and the same losses`;
  if (neCap?.lowered) add('high', 'Negative equity cap', `Negative equity with large losses: score at most ${neCap.ceiling}`, `${neCapText(neCap)} (${neCap.before} -> ${neCap.after})`);
  // Debt/EBITDA with debt only (QA Q2). Revision 38: scored on debt against cash (ruleEffects.debtVsCash); a score from
  // revision 37 or earlier carries the "zeroed" note
  const dvc = score.ruleEffects?.debtVsCash, ccd = score.ruleEffects?.cashCoversDebt;
  // revision 113: debt / EBITDA not meaningful at a loss with debt (0 points, or its points moved to cash covering debt)
  const atLoss = /^not meaningful at a loss \(EBITDA/.test(score.scores.debtToEBITDA?.note || '') && score.scores.debtToEBITDA?.state !== 'defined zero' && (ccd?.debt ?? 1) > 0;
  const zeroed = SCORED.filter((k) => /EBITDA <= 0: ratio meaningless, zeroed/.test(score.scores[k]?.note || '')
    || (k === 'debtToEBITDA' && dvc?.ratios?.debtToEBITDA?.nonpositive && dvc.debt > 0) || (k === 'debtToEBITDA' && atLoss));
  if (zeroed.length) {
    const p = zeroed.reduce((a, k) => pts(a.earned + (score.scores[k].score || 0), a.max + score.scores[k].maxPoints), pts(0, 0));
    const how = ccd?.ratios?.debtToEBITDA
      ? `; debt ${fmtMoney(ccd.debt)} against cash ${fmtMoney(ccd.cash)} is scored in Liquidity instead (at a loss: cash covers debt)`
      : atLoss ? ', and scores 0'
      : dvc?.ratios?.debtToEBITDA?.nonpositive
      ? `; it is scored on debt ${fmtMoney(dvc.debt)} against cash ${fmtMoney(dvc.cash)} instead (debt against cash at a loss)`
      : `, and ${zeroed.length === 1 ? 'scores' : 'score'} 0`;
    add('high', 'EBITDA <= 0', 'EBITDA at or below zero', `${zeroed.map(ratioLabel).join(' and ')} ${zeroed.length === 1 ? 'is' : 'are'} not meaningful with debt and EBITDA at or below zero${how}`, p);
  }
  // One flag per ratio past its poor point; two or more are grouped into one flag listing them (ui-final-touches item
  // 37). Medium since the owner's review of 2026-10-17: not measured, and its points are already in the score.
  // the rows the ratio was scored on, by name (owner, 2026-10-25): the sub-sector's where it has its own row for the
  // ratio (Hilton: "past poor for Lodging", not its group's name), else the group's
  // owner, 2026-10-28: the company's sub-sector by name, never a band group
  const rowWord = (k) => {
    const o = bandOriginOf(score.detectedIndustry, k, score.bandSubsector, score.bandScope);
    return SUBSECTORS[o?.subsector ?? score.bandSubsector ?? statements?.profile?.subsector?.id]?.name ?? null;
  };
  const pastPoor = [];
  // Leverage (revision 29, display only; docs/leverage-step0-2026-10.md): debt / EBITDA past the industry's poor point is
  // its own medium flag with the value and the band, whatever points the ratio still earns (the leverage tail can keep
  // it above the past-poor share); it then leaves the past-poor group, so it is never flagged twice.
  const de = score.scores.debtToEBITDA, deBand = bands.debtToEBITDA;
  // Two levels (owner, 2026-10-18; display only): low past the industry's fair point, medium past its poor point.
  const deOk = de && de.state !== 'missing' && de.state !== 'defined zero' && typeof de.value === 'number' && de.value > 0 && deBand;
  const levFlag = deOk && de.value > deBand.poor;
  if (deOk && de.value > deBand.fair) {
    const past = levFlag ? 'poor' : 'fair';
    const times = de.value / deBand.poor;
    add(levFlag ? 'medium' : 'low', 'Leverage', `Debt to EBITDA ${formatRatio('debtToEBITDA', de.value)}, past ${past} for ${rowWord('debtToEBITDA') ?? 'its industry'}`,
      `${rowWord('debtToEBITDA') ? `The ${rowWord('debtToEBITDA')}` : 'The industry'} benchmarks: fair ${formatRatio('debtToEBITDA', deBand.fair)}, poor ${formatRatio('debtToEBITDA', deBand.poor)}${levFlag ? `; this is ${times.toFixed(1)}x the poor point` : ''}. The score weighs it through the ratio's points and, past the fair point, the leverage ceiling, shown as a rule line on this tab when it holds the score down`, pts(de.score, de.maxPoints));
  }
  // Operating leases (owner, 2026-10-18; docs/leases-step0-2026-10.md): the 10-K's operating lease liability. Revision 44
  // (owner, 2026-10-21; scoring-engine/leases.js): counted as debt for the lease-heavy groups (retail, restaurants,
  // airlines, transport), shown as such with no action; in the other groups not counted, and the flag carries the action
  // to enter it as additional debt (an existing liability moved into debt, totals unchanged).
  // A saved file read before the current revision's lines (owner, 2026-10-21; statements/canonical.js LINES_ADDED): scored
  // without the line until its 10-K is read again
  for (const p of linesNotRead(statements)) {
    const [section, key] = p.split('.');
    const line = (LINE_LABELS[section]?.[key] || key).replace(/\s*\(.*\)$/, '').toLowerCase();
    out.push({ level: 'low', rule: 'Lines not read', title: `Read the 10-K again to include ${line}.`,
      detail: `This score's statements were read before ${PRODUCT_NAME} read the ${line} line, so the score is computed without it`, points: null });
  }
  // the lease rule (revision 101, owner 2026-10-25): the lease liability counts as debt in every industry where the 10-K
  // gives it, and debt to EBITDA adds the operating lease cost back to EBITDA (as filed, with a note, where it is missing)
  const lease = statements?.leases, inDebt = score?.ruleEffects?.leasesInDebt, adj = score?.ruleEffects?.leaseAdjustedEbitda;
  const due = (l) => (typeof l?.current === 'number' ? ` (${fmtMoney(l.current)} due within 12 months)` : '');
  if (inDebt) {
    out.push({ level: 'low', rule: 'Leases', title: `Leases counted as debt: ${fmtMoney(inDebt.lease)}`,
      detail: `The 10-K's operating lease liability${due(lease)} is counted as debt in debt to EBITDA and free cash flow to debt, as is standard in credit analysis. ${adj?.missing ? 'The 10-K gives no operating lease cost, so EBITDA stays as filed and debt to EBITDA may be understated; free' : adj?.adjusted ? 'Debt to EBITDA adds the operating lease cost back to EBITDA; free' : 'Free'} cash flow, short-term debt and the 12-month coverage stay as filed`,
      points: null });
  } else if (typeof lease?.liability === 'number' && lease.liability > 0) {
    const tooLarge = leaseLiabilityImplausible(statements);
    out.push({ level: 'low', rule: 'Leases', title: `Leases not included in debt: ${fmtMoney(lease.liability)}`,
      detail: tooLarge
        ? `The 10-K's operating lease liability${due(lease)} is above total assets, so it is not read (see the data check)`
        : `The 10-K's operating lease liability${due(lease)} is not counted: no debt line was read to add it to. To count it for this company, add it as additional debt`,
      points: null, ...(tooLarge ? {} : { action: { label: 'Add as additional debt', debt: { type: 'supplierFinance', sitsIn: 'other', amount: lease.liability, due: typeof lease.current === 'number' ? lease.current : null, from: 'lease' } } }) });
  }
  for (const k of SCORED) {
    const r = score.scores[k];
    if (!r || ['missing', 'not applicable'].includes(r.state) || zeroed.includes(k) || !r.maxPoints) continue;
    if (k === 'debtToEBITDA' && levFlag) continue;
    if (k === 'cashCoversDebt') continue;   // revision 113: a rule with its own line, no bands and no poor point
    if (r.movedTo || /not meaningful at a loss/.test(r.note ?? '')) continue;   // revision 113: scored as cash covering debt, or 0 by rule at a loss (the EBITDA <= 0 flag names it)
    if (r.score / r.maxPoints + 1e-9 >= 0.35) continue;
    const poor = bands[k]?.poor;
    // revision 99 (owner, 2026-10-25): return on equity at equity at or below 0 and an accumulated deficit score 0 by rule,
    // not by their bands: the rule is named (the engine's note), not the poor point
    const ruleNote = ZERO_BY_RULE.includes(k) && r.score === 0 && r.note ? r.note.replace(/: 0 points$/, '') : null;
    // EBITDA to interest with no interest expense is scored on EBITDA itself (its value is EBITDA, not a cover): named, not as a multiple
    const valueText = k === 'ebitdaToInterest' && /no interest/.test(r.note ?? '') ? 'no interest expense, EBITDA at or below 0' : formatRatio(k, r.value);
    pastPoor.push({ title: `${ratioLabel(k)} ${valueText}`,
      detail: ruleNote ? ruleNote[0].toUpperCase() + ruleNote.slice(1)
        : SAME_IN_EVERY_GROUP.has(k) && !bandOriginOf(score.detectedIndustry, k, score.bandSubsector, score.bandScope)?.subsector   // a shared or pooled band is the same in every industry: no industry named (a sub-sector's own row is named: G1, U1, U2)
        ? `Past the poor point${poor != null ? ` (${formatRatio(k, poor)})` : ''}, the same in every industry`
        : `Past the ${rowWord(k) ?? 'industry\'s'} poor point${poor != null ? ` (${formatRatio(k, poor)})` : ''}`, points: pts(r.score, r.maxPoints) });
  }
  if (pastPoor.length === 1) add('medium', 'Past the poor point', pastPoor[0].title, pastPoor[0].detail, pastPoor[0].points);
  else if (pastPoor.length > 1) {
    const p = pastPoor.reduce((a, x) => pts(a.earned + x.points.earned, a.max + x.points.max), pts(0, 0));
    add('medium', 'Past the poor point', `${pastPoor.length} ratios past the poor point`, pastPoor.map((x) => x.title).join(', '), p);
    out[out.length - 1].items = pastPoor.map((x) => ({ title: x.title, detail: `${x.detail}; ${ptsText(x.points)}` }));
  }

  // ---- medium ----
  const neq = score.information?.negativeEquity;
  if (!neCap?.lowered && neq && ((neq.netIncome !== null && neq.netIncome <= 0) || (neq.operatingCashFlow !== null && neq.operatingCashFlow <= 0))) {
    const R = NEGATIVE_EQUITY_RATES;
    add('medium', 'Negative equity', 'Negative equity with a net loss or negative operating cash flow',
      `Equity ${fmtMoney(neq.equity)}, net income ${fmtMoney(neq.netIncome)}, operating cash flow ${fmtMoney(neq.operatingCashFlow)}. In ${PRODUCT_NAME}'s look-back over the 10-Ks of 2015 to 2025, companies with negative equity and a net loss or negative operating cash flow had a bankruptcy, default or distressed exchange within 12 months in ${pctText(R.flagged)} of cases, against ${pctText(R.positiveEquity)} with positive equity (${pctText(R.flaggedScore40NoGc)} against ${pctText(R.positiveEquityScore40NoGc)} at scores of 40 or more without a going-concern doubt). In the score it shows in liabilities / assets, past its poor point once liabilities reach assets${neCap ? `. With a net margin of ${(neCap.netMargin * 100).toFixed(1)}% the score is also capped at ${neCap.ceiling}; it is already below it` : ''}`);
  }
  // revision 25 (score review step 2, display only): under LOW_COVERAGE_POINTS of 100 points with an input, one flag says
  // the data is incomplete. Missing ratios still score 0 (half or full reweighting failed the look-back guard: missing
  // data partly signals a company about to stop filing), so the wording is about the data, not the company.
  // Owner's review of 2026-10-17: when the incomplete-data flag applies, the missing ratios are listed inside it (one
  // flag with the ratios and their points) instead of one flag each.
  const covPts = score.coverage?.pointsWithInput;
  const missing = SCORED.filter((k) => score.scores[k]?.state === 'missing').map((k) => {
    const r = score.scores[k];
    return { title: `${ratioLabel(k)} missing`, detail: r.note ? `${r.note}` : 'An input is not read from the filing', points: pts(0, r.maxPoints) };
  });
  if (typeof covPts === 'number' && covPts < LOW_COVERAGE_POINTS) {
    const p = missing.reduce((a, x) => pts(0, a.max + x.points.max), pts(0, 0));
    add('medium', 'Incomplete data', `Only ${fmtPts(covPts)} of 100 points had an input`,
      `Figures are missing from the filing as read, and missing figures score 0: this says the data is incomplete, not that the company is weak.${missing.length ? ` Missing: ${missing.map((x) => `${x.title.replace(/ missing$/, '')} (${fmtPts(x.points.max)})`).join(', ')}.` : ''} Fill in the missing figures from the 10-K on the Adjustments tab to complete the score`, missing.length ? p : null);
    if (missing.length) out[out.length - 1].items = missing.map((x) => ({ title: x.title, detail: `${x.detail}; ${ptsText(x.points)}` }));
  } else {
    for (const x of missing) add('medium', 'Missing input', x.title, x.detail, x.points);
  }
  // Reading gaps (revision 28, display only; docs/data-quality-step0-2026-10.md section 5): a blank line the company very
  // likely reports, so it was not read from the 10-K, not absent from it. One flag per line; it never changes the score.
  for (const g of readingGaps(statements)) add('medium', 'Reading gap', `${g.line} not read from the filing`, `${g.why}. Enter it from the 10-K on the Adjustments tab`);
  // External review round 2, A4: debt read as 0 while interest expense is at or above 0.5% of revenue (the share the
  // no-borrowings rule uses, sec-tags.js NO_BORROWINGS.interestShare): the borrowings may not have been read
  {
    const b = statements?.balance, i = statements?.income;
    const debt = b && (typeof b.totalDebt === 'number' ? b.totalDebt : (typeof b.shortTermDebt === 'number' || typeof b.longTermDebt === 'number') ? (b.shortTermDebt || 0) + (b.longTermDebt || 0) : null);
    const interest = i?.interestExpense, revenue = i?.revenue;
    if (debt === 0 && typeof interest === 'number' && typeof revenue === 'number' && revenue > 0 && interest >= NO_BORROWINGS.interestShare * revenue) {
      add('medium', 'Reading gap', 'Debt may not be read',
        `Debt is read as 0, but interest expense is ${fmtMoney(interest)} (${pctText(interest / revenue)} of revenue). Check the 10-K's notes for borrowings and enter them as additional debt on the Adjustments tab; if the company has none, confirm it there (until then debt to EBITDA and free cash flow to debt keep at most ${Math.round(DEFINED_ZERO_DEBT_LIMIT.share * 100)}% of their points)`);
    }
  }
  // approximate inputs, by the line that is approximate: operating income (pre-tax + interest) or interest (net used)
  const approxBy = (field) => SCORED.filter((k) => score.scores[k]?.state === 'derivable (approximate)'
    && (score.scores[k].inputs || []).some((i) => i.field === field && String(i.source).startsWith('approximate:')));
  const approx = approxBy('income.operatingIncome');
  if (approx.length) {
    const p = approx.reduce((a, k) => pts(a.earned + score.scores[k].score, a.max + score.scores[k].maxPoints), pts(0, 0));
    add('medium', 'Approximate input', 'Operating income is approximate',
      `Pre-tax income + interest expense, typically ${APPROX_OI_ERROR.medianPct}% and up to ${APPROX_OI_ERROR.p90Pct}% from operating income; used by ${approx.map(ratioLabel).join(', ')}. ${approxEffectText('operatingIncome')}`, p);
  }
  // revision 34: capital expenditure not filed, free cash flow = operating cash flow - D&A (D&A as maintenance capex)
  const approxFcf = approxBy('cashFlow.freeCashFlow');
  if (approxFcf.length) {
    const p = approxFcf.reduce((a, k) => pts(a.earned + score.scores[k].score, a.max + score.scores[k].maxPoints), pts(0, 0));
    add('medium', 'Approximate input', 'Free cash flow is approximate',
      `${CAPEX_NOTE} Capital expenditure is not filed: operating cash flow - D&A stands in (D&A as maintenance capex); used by ${approxFcf.map(ratioLabel).join(', ')}. ${approxEffectText('freeCashFlow')}`, p);
  }
  const netInt = approxBy('income.interestExpense');
  if (netInt.length) {
    const p = netInt.reduce((a, k) => pts(a.earned + score.scores[k].score, a.max + score.scores[k].maxPoints), pts(0, 0));
    const paid = netInt.some((k) => (score.scores[k].inputs || []).some((i) => i.field === 'income.interestExpense' && /interest paid/.test(String(i.source))));
    const incurred = netInt.some((k) => (score.scores[k].inputs || []).some((i) => i.field === 'income.interestExpense' && /interest incurred/.test(String(i.source))));
    if (incurred) add('medium', 'Approximate input', 'Interest incurred used for interest expense',
      `No interest expense is filed: interest incurred (capitalised and expensed, from the notes) stands in; used by ${netInt.map(ratioLabel).join(', ')}`, p);
    else if (paid) add('medium', 'Approximate input', 'Interest paid used for interest expense',
      `Interest expense is not a line of its own: cash interest paid (cash flow statement) stands in; used by ${netInt.map(ratioLabel).join(', ')}. ${approxEffectText('interestPaid')}`, p);
    else add('medium', 'Approximate input', 'Net interest used; interest cover may be overstated',
      `Gross interest expense is not filed: net interest (interest income netted) stands in; used by ${netInt.map(ratioLabel).join(', ')}. ${approxEffectText('netInterest')}`, p);
  }
  // Payment rules 3 (2026-10-15): days beyond terms, and entries that disagree, are facts with no level (shown in the
  // payment block), not flags; only the credit-related default cap is a flag (high).
  // Revision 33: the cyclicality rule is retired (no flag); a stored score from revision 32 or earlier still shows it.
  // The industry-risk multiplier is a rule line on the Score tab, not a flag: it applies to every company in a group.
  const cyc = score.ruleEffects?.cyclicality;
  if (cyc) add('medium', 'Cyclicality', `Cyclicality ×${fmtMultiplier(cyc.multiplier)} (a retired rule)`, `${cyc.before} -> ${cyc.after}`);

  // ---- low ----
  const adebt = score.information?.additionalDebt;
  if (adebt?.supplierFinance) add('low', 'Additional debt', `Supplier finance moved from payables to debt: ${fmtMoney(adebt.supplierFinance)}`, 'Entered as additional data; counted in the debt ratios and, for the part due within 12 months, in the 12-month coverage. Total liabilities unchanged');
  if (adebt?.otherDebt) add('low', 'Additional debt', `Debt not on the balance sheet entered: ${fmtMoney(adebt.otherDebt)}`, 'Entered as additional data; counted in the debt ratios and liabilities / assets, and the part due within 12 months in the 12-month coverage');
  if (adebt?.obligations) add('low', 'Additional debt', `12-month obligations entered: ${fmtMoney(adebt.obligations)}`, 'Entered as additional data; counted as a use in the 12-month coverage');
  for (const k of SCORED) {
    const r = score.scores[k];
    if (r?.state !== 'derivable') continue;
    add('low', 'Derived input', `${ratioLabel(k)} derived`, r.note || 'An input is derived from other statement lines', pts(r.score, r.maxPoints));
  }
  const exceptions = new Map();
  for (const k of SCORED) {
    for (const i of score.scores[k]?.inputs || []) {
      if (!String(i.source).startsWith('exception:')) continue;
      const e = exceptions.get(i.field) || { source: i.source, ratios: [] };
      e.ratios.push(k); exceptions.set(i.field, e);
    }
  }
  for (const [field, e] of exceptions) {
    const kind = e.source.replace(/^exception:\s*/, '').split(' (')[0];
    add('low', 'Data exception', `Reviewed data exception: ${kind}`, `${field.split('.')[1]} (affects ${e.ratios.map(ratioLabel).join(', ')}); listed with its evidence on the Data sources tab`);
  }
  // the partial-data note (owner, 2026-10-21, brief 2.2): every missing input line with its measured label-change rate
  for (const l of (statements ? partialDataNote(score, statements) : null) || []) add('medium', 'Partial data', l.text.split('. ')[0], l.text.split('. ').slice(1).join('. '));
  for (const n of dataChecks?.notes || []) {
    add('low', 'Data check', n.note.charAt(0).toUpperCase() + n.note.slice(1), `${n.name}: confirmed by the filing's own reported figure, so the check passes`);
  }
  // the usual estimate (last fiscal year's operating cash flow as filed) is explained with the 12-month coverage on the Score
  // and Data sources tabs (owner, 2026-10-23); a flag only when the estimate comes from another source (a correction, an entry)
  const cov = score.scores.liquidityCoverage;
  const ocfSource = (cov?.inputs || []).find((i) => i.field === 'cashFlow.operatingCashFlow')?.source;
  if (cov && ['ok', 'derivable'].includes(cov.state) && ocfSource && ocfSource !== OCF_ESTIMATE_SOURCE && ocfSource !== 'blank') {
    add('low', 'Estimate', 'Operating cash flow estimate from another source', `The 12-month coverage's estimate of the next twelve months' operating cash flow is ${ocfSource.replace(/; last fiscal year as estimate$/, '')}, not last fiscal year's as filed`, pts(cov.score, cov.maxPoints));
  }

  const rank = (f) => FLAG_LEVELS.indexOf(f.level);
  const grouped = (f) => (f.items ? 1 : 0);
  return out.sort((a, b) => rank(a) - rank(b) || grouped(a) - grouped(b) || ((b.points?.max ?? 0) - (b.points?.earned ?? 0)) - ((a.points?.max ?? 0) - (a.points?.earned ?? 0)));
}

export const flagCounts = (flags) => Object.fromEntries(FLAG_LEVELS.map((l) => [l, flags.filter((f) => f.level === l).length]));
