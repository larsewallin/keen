// The Score tab's headline (owner, 2026-10-27; presentation only, no score change): how the score adds up, the score
// limits that hold it down, and the ratios that lost the most points against their maximum, each with its value and the
// benchmark it missed. Read from the score as computed; nothing here is scored.
//   scoreArithmetic(score): category points (to two decimals) -> their sum -> x industry risk -> rounded -> each limit -> total
//   scoreDrivers(score, fin, { n }): the binding limits first, then the n ratios with the most points lost
//   scoreLimits(score): every cap and ceiling, with whether it holds this score down
//   coverageMonths(score): the 12-month coverage in months (12 x the coverage, rounded), display only
import {
  CATEGORY_RATIOS, LOWER_IS_BETTER, SAME_IN_EVERY_GROUP, SCALE_BANDS, SUBSECTORS, SUBSECTOR_EXTRA_RATIOS, bandsFor, bandOriginOf, riskSubsectorOf
} from '../../scoring-engine/index.js';
import { PAYABLE_DAYS, dpoLevelBandOf } from '../../scoring-engine/payableDays.js';
import { formatRatio, ratioLabel } from './ratioFormat.js';
import { fmtPts, fmtMoney, possessive } from './scoreView.js';
import { CEILING_TEXT, CASH_COVERS_DEBT_TEXT, SCORE_HEADLINE, SCORE_LIMITS } from '../content/about.js';
import { fill, ABOUT_VALUES } from '../content/aboutValues.js';

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const r2 = (x) => Math.round(x * 100) / 100;
const BAND_KEYS = ['excellent', 'good', 'fair', 'poor'];
const ORDER = ['liquidity', 'financialStrength', 'profitability', 'scale', 'stability'];

// the category a scored item counts in: the general list, payable days (Liquidity), a sub-sector's own ratios
function categoryOf(k) {
  for (const [c, ks] of Object.entries(CATEGORY_RATIOS)) if (ks.includes(k)) return c;
  if (k === 'dpoChange' || k === 'dpoLevel') return PAYABLE_DAYS.category;
  for (const x of Object.values(SUBSECTOR_EXTRA_RATIOS)) if (x[k]) return x[k].category;
  return null;
}

// Each limit in the order the engine applies it, with the score before and after; only those that lowered the score
export function bindingLimits(score) {
  const fx = score.ruleEffects || {}, out = [];
  const one = (id, e) => { if (e && e.after < e.before) out.push({ id, before: e.before, after: e.after }); };
  one('distress', fx.distressCap);
  one('negativeEquity', fx.negativeEquityCap);
  one('goingConcern', fx.goingConcernCap);
  // the earned-score ceilings: the lowest binding one sets the score (CEILING_TEXT: "the lowest counts")
  const binding = (fx.ceilings?.applied || []).filter((c) => c.binding && !c.lifted).sort((a, b) => a.cap - b.cap);
  if (binding.length && fx.ceilings.after < fx.ceilings.before) out.push({ id: binding[0].id, before: fx.ceilings.before, after: fx.ceilings.after, detail: binding[0].detail ?? null, also: binding.slice(1).map((c) => c.id) });
  // a payment default entered as additional data (an Adjusted or Signed score)
  const pd = fx.additionalData;
  if (pd?.defaultCap && pd.after < pd.before) out.push({ id: 'paymentDefault', before: pd.before, after: pd.after });
  return out;
}

// How the score adds up: each category's points as shown (two decimals), their sum, the industry-risk multiplier, the
// rounding, then each limit. `exact`: the sum of the shown category points, times the multiplier and rounded, gives the
// score before the limits (the calculator test, scoreDrivers.test.js).
export function scoreArithmetic(score) {
  const categories = ORDER.filter((k) => score.categories[k]).map((k) => ({ key: k, points: r2(score.categories[k].cappedPoints), max: r2(score.categories[k].maxPoints) }));
  const sum = r2(categories.reduce((t, c) => t + c.points, 0));
  const ir = score.ruleEffects?.industryRisk;
  const multiplier = ir?.multiplier ?? 1;
  const beforeLimits = ir?.after ?? Math.min(score.maxTotal, Math.max(0, Math.round(sum)));
  const limits = bindingLimits(score);
  // the product cut (not rounded) to two decimals, so the shown figure rounds to the shown score: 47.14 x 1.05 = 49.497 shows
  // 49.49 -> 49 (rounded it read 49.50, which rounds to 50); a cut never crosses a half (k + 0.50 has two decimals)
  const product = Math.floor(sum * multiplier * 100 + 1e-9) / 100;
  return { categories, sum, multiplier, product, beforeLimits, limits, total: score.total,
    exact: Math.min(score.maxTotal, Math.max(0, Math.round(product))) === beforeLimits && (limits.length ? limits.at(-1).after : beforeLimits) === score.total };
}

// The benchmark a ratio's value missed: the best point it does not reach, in the ratio's own direction
function placeOf(value, b, lower) {
  if (!b || !isNum(value)) return null;
  const reaches = (p) => (lower ? value <= p + 1e-12 : value >= p - 1e-12);
  const at = (p) => Math.abs(value - p) <= Math.max(1e-9, Math.abs(p) * 1e-9);
  if (reaches(b.excellent)) return null;
  if (reaches(b.good)) return { word: 'short of', point: 'excellent' };
  for (const [i, k] of BAND_KEYS.entries()) if (i > 0 && at(b[k])) return { word: 'at', point: k };
  if (reaches(b.fair)) return { word: 'past', point: 'good' };
  if (reaches(b.poor)) return { word: 'past', point: 'fair' };
  return { word: 'past', point: 'poor' };
}

// whose row the ratio was scored on: the sub-sector's ("Lodging's"), the same in every industry, or the industry's
function rowOwner(score, k) {
  if (k === 'dpoChange') return { text: 'the', note: ' (the same in every industry)' };
  if (k === 'dpoLevel') return { text: 'its peers\'' };
  const o = bandOriginOf(score.detectedIndustry, k, score.bandSubsector, score.bandScope);
  if (o?.subsector && SUBSECTORS[o.subsector]) return { text: possessive(SUBSECTORS[o.subsector].name) };
  if (k === 'liquidityCoverage') return { text: 'the', note: ' (the same in every industry)' };
  if (SAME_IN_EVERY_GROUP.has(k)) return { text: 'the', note: ' (for its size, the same in most industries)' };
  return { text: 'the industry\'s' };
}

function bandsOfItem(score, fin, k) {
  if (k === 'dpoChange') return PAYABLE_DAYS.change.bands;
  if (k === 'dpoLevel') return dpoLevelBandOf(riskSubsectorOf(fin?.profile), score.detectedIndustry);
  return bandsFor(score.detectedIndustry, score.sizeBand, score.bandSubsector, score.bandScope)?.[k] ?? null;
}

// one driver's sentence: "Lost 8.2 points on debt to EBITDA of 5.20x, past the industry's fair point of 4.00x"
function driverText(score, fin, d) {
  const pts = `${fmtPts(d.lost)} ${Math.abs(d.lost - 1) < 1e-9 ? 'point' : 'points'}`;
  const head = fill(SCORE_HEADLINE.lost, { pts, ratio: /^[A-Z][a-z]/.test(d.label) ? d.label.charAt(0).toLowerCase() + d.label.slice(1) : d.label });
  if (d.key === 'cashCoversDebt') return `${head}: ${fill(d.debt > 0 ? CASH_COVERS_DEBT_TEXT.line : CASH_COVERS_DEBT_TEXT.lineNoDebt, { debt: fmtMoney(d.debt), cash: fmtMoney(d.cash) }).replace(/^At a loss: cash covers debt \(in Liquidity\): /, '')}`;
  if (d.key === 'scale') {
    if (!isNum(d.value)) return `${head}: revenue missing`;
    const next = [...SCALE_BANDS].reverse().find((b) => b.min > d.value);
    return `${head} of ${fmtMoney(d.value)}${next ? `, below the ${fmtMoney(next.min)} step` : ''}`;
  }
  const r = d.result;
  if (r.state === 'missing') return `${head}: missing${r.note ? ` (${r.note})` : ''}`;
  if (k0(d.key) && r.score === 0 && /0 or below|at or below 0/.test(r.note ?? '')) return `${head}${isNum(r.value) ? ` of ${formatRatio(d.key, r.value)}` : ''}: ${r.note.replace(/: 0 points$/, '')}`;
  if (/^(not meaningful at a loss|near breakeven)/.test(r.note ?? '')) return `${head}${isNum(r.value) ? ` of ${formatRatio(d.key, r.value)}` : ''}: ${r.note}`;
  if (d.key === 'ebitdaToInterest' && /no interest/.test(r.note ?? '')) return `${head}: no interest expense, EBITDA at or below 0`;
  const v = isNum(r.value) ? ` of ${formatRatio(d.key, r.value)}` : '';
  const b = bandsOfItem(score, fin, d.key), p = placeOf(r.value, b, d.lower);
  if (!p) return `${head}${v}${r.note ? ` (${r.note})` : ''}`;
  const o = rowOwner(score, d.key);
  return `${head}${v}, ${p.word} ${o.text} ${p.point} point of ${formatRatio(d.key, b[p.point])}${o.note ?? ''}`;
}
// the ratios scored 0 by a named rule (the engine's note says which)
const k0 = (k) => ['roe', 'retainedEarningsToAssets', 'debtToTangibleNetWorth'].includes(k);

// Every scored item's points lost against its maximum, as they count in the score: a ratio's points and its leverage
// tail times its category's reweight; the cash-covers-debt rule and Scale as they are. A ratio moved to Liquidity by the
// cash rule counts there, as the rule.
export function pointsLost(score) {
  const items = [];
  const tail = score.ruleEffects?.leverageTail?.ratios || {};
  for (const [k, r] of Object.entries(score.scores || {})) {
    const cat = categoryOf(k);
    if (!cat || !r || !isNum(r.maxPoints) || r.maxPoints <= 0 || r.movedTo || r.state === 'not applicable') continue;
    const rw = score.categories[cat]?.reweight ?? 1;
    const t = tail[k] ? tail[k].lenient - tail[k].standard : 0;
    const max = r.maxPoints * rw, earned = (r.score + t) * rw;
    items.push({ key: k, label: ratioLabel(k), category: cat, max: r2(max), earned: r2(earned), lost: r2(max - earned), lower: LOWER_IS_BETTER.has(k) || ['dpoChange', 'dpoLevel', 'debtToTangibleNetWorth', 'debtToRevenue', 'debtToCapital'].includes(k), result: r });
  }
  const cc = score.ruleEffects?.cashCoversDebt;
  if (cc) items.push({ key: 'cashCoversDebt', label: 'cash covering debt at a loss', category: 'liquidity', max: r2(cc.maxPoints), earned: r2(cc.points), lost: r2(cc.maxPoints - cc.points), debt: cc.debt, cash: cc.cash });
  const sc = score.scale;
  if (sc) items.push({ key: 'scale', label: 'Revenue', category: 'scale', max: sc.maxPoints, earned: sc.score, lost: r2(sc.maxPoints - sc.score), value: sc.value });
  return items;
}

export function scoreDrivers(score, fin = null, { n = 3 } = {}) {
  const limits = bindingLimits(score).map((l) => {
    const def = SCORE_LIMITS.find((x) => x.id === l.id);
    return { ...l, kind: 'limit', lost: l.before - l.after, text: fill(SCORE_HEADLINE.limit, { ...ABOUT_VALUES, after: l.after, before: l.before, name: fill(def?.name ?? CEILING_TEXT[l.id] ?? l.id) }) };
  });
  const ratios = pointsLost(score).filter((d) => d.lost >= 0.005).sort((a, b) => b.lost - a.lost || a.label.localeCompare(b.label)).slice(0, n)
    .map((d) => ({ ...d, kind: 'ratio', text: driverText(score, fin, d) }));
  return [...limits, ...ratios];
}

// Every cap and ceiling, in the order of SCORE_LIMITS, with `applied` where it holds this score down
export function scoreLimits(score) {
  const binding = new Set(bindingLimits(score).flatMap((l) => [l.id, ...(l.also || [])]));
  return SCORE_LIMITS.map((l) => ({ id: l.id, name: fill(l.name), condition: fill(l.condition), max: fill(l.max), applied: binding.has(l.id) }));
}

// The 12-month coverage in months (owner, 2026-10-27): 12 x the coverage, rounded; display only
export const COVERAGE_MONTHS_MAX = 120;
export function coverageMonths(score) {
  const v = score?.scores?.liquidityCoverage?.value;
  if (!isNum(v)) return null;
  const months = Math.round(v * ABOUT_VALUES.horizonMonths);
  const cover = `${v.toFixed(2)}x`;
  return months > COVERAGE_MONTHS_MAX ? { months: COVERAGE_MONTHS_MAX, over: true, text: fill(SCORE_HEADLINE.coverageMonthsOver, { months: COVERAGE_MONTHS_MAX, cover }) }
    : { months, over: false, text: fill(SCORE_HEADLINE.coverageMonths, { months, cover }) };
}
