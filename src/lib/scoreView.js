// Presentation helpers for the Score page and the file contract: category layout, band labels
// and money formatting. No scoring math lives here.
import { SCALE_BANDS, bandOriginOf, liquidityCoverageParts, COVERAGE_RULES, SUBSECTORS, CATEGORY_RATIOS } from '../../scoring-engine/index.js';
import { readableStamp } from './statementLines.js';
import { INDUSTRY_NAMES } from '../content/about.js';
import { PRODUCT_NAME } from '../content/product.js';
import { INDUSTRY_DATA, sourceLabel, flaggedPoints } from './assessment.js';

// Display order: the primary drivers first, then the shorter rows.
// `ratios` lists every ratio key a category has had since revision 11 (16 scored since revision 21; the CCC left in
// revision 20, net debt / EBITDA and the turnovers in 21). Files scored before keep those rows, and pages show a ratio
// only when the score has it. Receivables was
// scored up to revision 17 (`retired`): files scored then still carry it, and pages show a category only when the
// score has it (`categoriesOf`).
export const CATEGORIES = [
  { key: 'liquidity', label: 'Liquidity', engineLabel: 'Liquidity', driver: true,
    ratios: ['liquidityCoverage', 'operatingCFRatio', 'cashToAssets', 'currentRatio', 'quickRatio', 'dpoChange', 'dpoLevel', 'cashCoversDebt', 'cashConversionCycle'] },
  { key: 'financialStrength', label: 'Financial strength', engineLabel: 'Financial strength', driver: true,
    ratios: ['debtToEBITDA', 'debtToRevenue', 'debtToCapital', 'ebitdaToInterest', 'fcfToDebt', 'liabilitiesToAssets', 'netDebtToEBITDA', 'roe', 'operatingMargin'] },
  { key: 'receivables', label: 'Receivables quality', engineLabel: 'Receivables quality', driver: true, retired: 18,
    ratios: ['receivablesTurnover', 'arToSales'] },
  { key: 'profitability', label: 'Profitability', engineLabel: 'Profitability', driver: false,
    ratios: ['grossMargin', 'netMargin', 'roa', 'assetTurnover', 'inventoryTurnover'] },
  { key: 'scale', label: 'Scale', engineLabel: 'Scale', driver: false, ratios: [] },
  { key: 'stability', label: 'Stability', engineLabel: 'Stability', driver: false,
    ratios: ['retainedEarningsToAssets', 'workingCapitalToAssets'] }
];

// Information rows (no points) and the category each is shown under: the CCC and receivable days (revisions 20, 18),
// net debt / EBITDA, asset turnover and inventory turnover (revision 21).
export const INFORMATION_CATEGORY = Object.freeze({ cashConversionCycle: 'liquidity', receivableDays: 'liquidity', netDebtToEBITDA: 'financialStrength', assetTurnover: 'profitability', inventoryTurnover: 'profitability', cashNetOfAirTrafficLiability: 'liquidity',
  roe: 'profitability', operatingMargin: 'profitability', workingCapitalToAssets: 'stability' });   // revision 115: information

// The categories a score has (a file scored before revision 18 also has Receivables).
// Revision 99: a score carries its engine's category of each scored ratio (score.categoryRatios; ROE and the operating
// margin count in Profitability); a ratio is shown under that category. Scores from earlier revisions keep CATEGORIES.
const ALL_RATIOS = CATEGORIES.flatMap((c) => c.ratios);
export const categoriesOf = (score) => {
  const own = score?.categoryRatios ? Object.fromEntries(Object.entries(score.categoryRatios).flatMap(([cat, ks]) => ks.map((k) => [k, cat]))) : null;
  return CATEGORIES.filter((c) => score?.categories?.[c.key]).map((c) => (!own ? c
    : { ...c, ratios: [...c.ratios.filter((k) => !own[k] || own[k] === c.key), ...ALL_RATIOS.filter((k) => own[k] === c.key && !c.ratios.includes(k))] }));
};

// Benchmark band, derived from the points awarded. scoreRatio() returns only
// { value, score, maxPoints }, but its interpolation pins each band to a fixed share of
// maxPoints: 100% = at/above "excellent", 82-100% = good, 60-82% = fair, 35-60% = poor. Past poor (revision 12)
// the points fade to 0 over 1.4 band widths: "below poor (fading)" while it still earns points, then "below poor".
// A ratio with no input to score says so instead (input states, scoring-engine/inputStates.js).
export function bandFor(key, r) {
  if (!r) return 'not scored';   // a file scored on an older revision, before this ratio existed
  if (r.state === 'not applicable') return 'n/a';
  if (r.state === 'missing') return 'missing';
  if ((key === 'debtToEBITDA' || key === 'netDebtToEBITDA') && r.value < 0 && r.score === 0) return 'n/a, EBITDA ≤ 0';
  if (/^negative equity/.test(String(r.note ?? '')) && r.score === 0) return '0, negative equity';   // revision 25 (revision 99: at any earnings)
  if (/^retained earnings at or below 0/.test(String(r.note ?? '')) && r.score === 0) return '0, accumulated deficit';   // revision 99
  // The engine rounds a ratio's points to the cent and keeps its maximum unrounded (10.53 of 10.5324), so the word
  // compares the points with each band's share of the maximum rounded the same way: the word the points as shown give
  // (owner, 2026-10-22, must-fix: 10.53 of 10.53 at excellent read "good", 99.98% of the unrounded maximum; a rule's
  // 60% read "poor"). Rounding is monotone, so this is the band position's word except within half a cent of a
  // boundary, where the shown points decide.
  const at = (share) => r.maxPoints > 0 && r.score + 1e-9 >= Math.round(share * r.maxPoints * 100) / 100;
  if (at(1)) return 'excellent';
  if (at(0.82)) return 'good';
  if (at(0.6)) return 'fair';
  if (at(0.35)) return 'poor';
  return pastPoorLabel(r.score, r.maxPoints);
}

// Where the value sits between the benchmarks (owner, 2026-10-25): the band word names a zone, so "good" can earn 98% of
// the points and "poor" 45%; the Score and Data sources tabs say where the value sits, next to the points. At exactly a
// benchmark's share (as shown, rounded to the cent): "at good", "at fair", "at poor". The same words as About's Band words.
export const BAND_PLACE = Object.freeze({ excellent: 'at or beyond excellent', good: 'between good and excellent', fair: 'between fair and good', poor: 'between poor and fair', past: 'past poor' });
const BAND_SHARE = { good: 0.82, fair: 0.6, poor: 0.35 };
export function bandPlace(key, r) {
  const w = bandFor(key, r);
  if (/^below poor/.test(w)) return BAND_PLACE.past;
  if (!BAND_PLACE[w]) return w;   // not scored, n/a, missing and the rule words
  if (BAND_SHARE[w] && Math.abs(r.score - Math.round(BAND_SHARE[w] * r.maxPoints * 100) / 100) < 1e-9) return `at ${w}`;
  return BAND_PLACE[w];
}

// Below 35% of a ratio's points: fading (still earning points past poor) or below poor (0 points).
export const pastPoorLabel = (score, maxPoints) => (maxPoints && score > 0 ? 'below poor (fading)' : 'below poor');

// The approximate operating-income tier (pre-tax income + interest expense) against the operating income the
// 10-K reports, measured on the 32 calibration tickers that report all three (scripts/approx-ebit-accuracy.mjs,
// SEC data of 2026-10-12): absolute error median 8.6%, p90 37.7%, max 219.6%.
export const APPROX_OI_ERROR = Object.freeze({ medianPct: 9, p90Pct: 38, n: 32, measured: '2026-10-12' });
export const APPROX_OI_WARNING = `approximate, can differ materially from operating income (typically ${APPROX_OI_ERROR.medianPct}%, up to ${APPROX_OI_ERROR.p90Pct}% for 9 in 10 companies measured)`;
// The points that rest on an approximate operating income (owner, 2026-10-26; docs/outside-review-step0-2026-10.md, item D):
// what the ratios read from it earned (operating margin, debt to EBITDA, EBITDA to interest, and any other ratio scored on
// it), before the industry multiplier and the rules. Null when operating income is not approximate.
export function approxOperatingIncomePoints(score, fin) {
  if (!/^approximate:/.test(fin?.sources?.fields?.['income.operatingIncome'] ?? '')) return null;
  const ratios = Object.entries(score?.scores || {}).filter(([, r]) => r?.state === 'derivable (approximate)' && (r.inputs || []).some((i) => i.field === 'income.operatingIncome'));
  return ratios.length ? { points: ratios.reduce((a, [, r]) => a + (r.score || 0), 0), ratios: ratios.map(([k]) => k) } : null;
}
export const approxPointsText = (ap) => (ap ? `; ${fmtPts(ap.points)} of the score's points rest on it` : '');

// How a ratio's input state reads on the page (the state itself, in words, not a color).
// The input states in words (owner, 2026-10-23: the same names as the About page's input states, each with what it means
// and how its points were treated; the Data sources tab's legend and the hover text on each state)
export const INPUT_STATE_TEXT = {
  ok: ['filed', 'Computed from lines of the filed statements. Scored on its benchmarks.'],
  derivable: ['derived', 'A line it needs was blank and was worked out from other filed lines (for example total liabilities = total assets − equity). Scored on its benchmarks.'],
  'derivable (approximate)': ['approximate', 'A line it needs was not filed, so an estimate stands in (for example operating income = pre-tax income + interest expense). Scored on its benchmarks; read the value with care.'],
  'defined zero': ['defined zero', 'The line is truly zero (no debt, no interest expense, nothing due within 12 months), so the ratio is set by rule: its full points, or with no debt but a loss, part of its points.'],
  'not applicable': ['not applicable', 'The ratio does not apply to this company (for example no cost of revenue, so no gross margin). Its points move to the other ratios of its category and count as having an input.'],
  missing: ['missing', 'A line it needs is not in the filing and cannot be worked out: 0 points, flagged, and these points count as having no input. A correction on the Adjustments tab can fill it in.']
};
export const STATE_LABEL = Object.fromEntries(Object.entries(INPUT_STATE_TEXT).map(([k, [label]]) => [k, label]));
export const stateHelp = (state) => INPUT_STATE_TEXT[state]?.[1] ?? null;

export function fmtMoney(raw) {
  if (raw == null || !Number.isFinite(raw)) return '—';
  const a = Math.abs(raw), s = raw < 0 ? '-' : '';
  const trim = (n) => (n >= 100 ? n.toFixed(0) : n >= 10 ? n.toFixed(1) : n.toFixed(2)).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
  if (a >= 1e12) return `${s}$${trim(a / 1e12)}T`;
  if (a >= 1e9) return `${s}$${trim(a / 1e9)}B`;
  if (a >= 1e6) return `${s}$${trim(a / 1e6)}M`;
  if (a >= 1e3) return `${s}$${trim(a / 1e3)}K`;
  return `${s}$${a.toFixed(0)}`;
}

// "$500M – $2B" style label for the Scale band a revenue figure falls into.
export function scaleBandLabel(scale) {
  if (scale.missing) return 'missing';
  const i = SCALE_BANDS.findIndex((b) => scale.value >= b.min);
  const lo = SCALE_BANDS[i].min, hi = SCALE_BANDS[i - 1]?.min;
  if (hi == null) return `≥ ${fmtMoney(lo)}`;
  if (lo === -Infinity) return `< ${fmtMoney(hi)}`;
  return `${fmtMoney(lo)} – ${fmtMoney(hi)}`;
}

// Points: up to 2 decimals, trailing zeros dropped.
// An input's source stamp as the page shows it. Undrawn committed credit lines are additional data (step 3): the
// engine stamps them "filled in" (stored records unchanged), the page says "additional data". Presentation only.
const ADDITIONAL_DATA_FIELDS = new Set(['balance.undrawnCommittedFacilities']);
export const sourceText = (field, source) =>
  readableStamp(ADDITIONAL_DATA_FIELDS.has(field) ? String(source ?? '').replace(/^filled in\b/, 'additional data') : source);

// Number display (owner, 2026-10-19), one rule everywhere: points at most 2 decimals, ratios 2, percentages 1, money as
// fmtMoney. Named exceptions (owner, 2026-10-19): a multiplier keeps its 3 decimals (×0.985), and the About page's
// statistics keep theirs (AUC 0.904, a difference +0.0023); scripts/rendered-numbers.test.mjs allows exactly these.
export const fmtPts = (n) => String(Math.round(n * 100) / 100);
export const fmtMultiplier = (m) => String(m);


// A "$ millions" text field -> raw units of currency (what the engine and the file contract use).
// Returns null for empty or non-numeric input.
export function millionsToRaw(text) {
  // text inputs (no spinners): thousands separators, spaces and a typographic minus are accepted
  const t = String(text ?? '').trim().replace(/[,\s]/g, '').replace(/^[\u2212\u2013]/, '-');
  if (t === '') return null;
  const n = Number(t);
  return Number.isFinite(n) ? Math.round(n * 1e6) : null;
}

// Where a score's bands come from (revision 19: business-model bands from data for some industries), in words for the
// page: n, years, version. null for hand-set bands (the result carries no bandSource).
// the information ratios only (a score from revisions 19-31 also lists gross margin and working capital / assets, scored
// then; their rows carry their own source tag)
const DATA_RATIO_NAMES = { assetTurnover: 'asset turnover', inventoryTurnover: 'inventory turnover', cashConversionCycle: 'cash conversion cycle', dso: 'receivable days' };
export function bandSourceText(bs) {
  if (!bs) return null;
  const rows = Object.keys(bs.fromData).filter((k) => DATA_RATIO_NAMES[k]).map((k) => DATA_RATIO_NAMES[k]).join(', ');
  // owner, 2026-10-28: every benchmark's source is "Industry data"; no group name, no company counts
  return rows ? `Information ratios compared with ${INDUSTRY_DATA}, no points: ${rows}` : null;
}
// A ratio's benchmark source on the Data sources tab (owner, 2026-10-28): "Industry data", or "Keen's assessment" for the
// points the source register marks as judgment (src/lib/assessment.js; the sources themselves, with their dates, are in the
// register and docs/internal/industry-data-sources.md, never in the product). null where the score carries no benchmark
// for the ratio. `size`: the score's revenue size band (score.sizeBand).
export { INDUSTRY_DATA };
export const INDUSTRY_BENCHMARK_TAG = INDUSTRY_DATA;
export const bandSourceTag = (bs, k, bucket, subsector = null, scope = null, size = null) => {
  if (bs?.fromData?.[k]) return INDUSTRY_DATA;
  const o = bucket ? bandOriginOf(bucket, k, subsector, scope) : null;
  return o?.kind ? sourceLabel(flaggedPoints(k, { subsector, group: bucket, size })) : null;
};

// "Scored on Industrials bands (interim; no bands yet for this industry)": for a company whose industry has no bands
// yet (statements/sic.js INTERIM: services, wholesale / distribution). Display only. null otherwise.
// Also for any fallback: no sector (the engine's Manufacturing fallback), or a placeholder sector (Financial Services,
// Real Estate: scored on Manufacturing / Industrials bands; CLAUDE.md Known gaps).
const PLACEHOLDER_SECTORS = new Set(['Financial Services', 'Real Estate']);
export function interimBandsNote(statements, bucket) {
  const p = statements?.profile;
  const i = p?.classification?.interim;
  if (!bucket || !p) return null;
  if (i) return `Scored on interim benchmarks (no benchmarks yet for this industry: ${i.industry})`;
  if (!p.sector || PLACEHOLDER_SECTORS.has(p.sector)) return `Scored on interim benchmarks (no benchmarks yet for this industry: ${p.industry || p.sicDescription || 'not classified'})`;
  return null;
}

export const groupShortName = (bucket) => (INDUSTRY_NAMES[bucket] ?? bucket).replace(/ \(.*\)$/, '');
// a sub-sector's name as a possessive: "Lodging's", "Education & social services'" (a bracketed note dropped)
export const possessive = (name) => { const n = name.replace(/ \(.*\)$/, ''); return n.endsWith('s') ? `${n}'` : `${n}'s`; };
// Documentation restructure (owner, 2026-10-28): users see the industries and their sub-sectors only, never a band group,
// so a company placed in a sub-sector shows no line: its benchmarks are its sub-sector's (Documentation lists them). The
// interim line stays for a company with no sub-sector.
export function benchmarksNote(statements, bucket, score) {
  const interim = interimBandsNote(statements, bucket);
  if (!interim) return null;
  return SUBSECTORS[score?.bandSubsector ?? statements?.profile?.subsector?.id] ? null : interim;
}

// "Sub-sector: Restaurants & bars (SIC 5812)" (revision 47, owner 2026-10-22: the score shows the company's sub-sector,
// from Keen's industry codes; owner 2026-10-23: by name, without the internal id). null for statements read before
// revision 47 (no sub-sector) or without a classification.
// the industry-risk line's name (revision 48; owner 2026-10-23: the sub-sector's name wherever an industry is shown): the
// sub-sector whose risk was used; else the company's sub-sector with the group whose risk it takes; else the group's name
export function industryRiskName(ir, groupName, statements = null) {
  const s = ir?.subsector ? SUBSECTORS[ir.subsector] : null;
  if (s) return s.name;
  const own = statements?.profile?.subsector?.name;
  return own ?? groupName;   // owner, 2026-10-28: the sub-sector's name, never a band group's beside it
}
export function subsectorNote(statements) {
  const s = statements?.profile?.subsector;
  return s?.name ? `Sub-sector: ${s.name} (${s.code})` : null;
}
// the industry shown for a file (the header, Scored companies): Keen's sub-sector name, else the stored industry label
export const subsectorNameOf = (statements) => statements?.profile?.subsector?.name ?? null;

// Why a Signed score needs a recompute (signedScoreStatus): an older scoring revision, or a days-beyond-terms penalty from
// payment rules 1-2 (rules 3, 2026-10-15: days beyond terms is a fact with no points). Never recomputed silently.
export function staleReason(status) {
  const parts = [];
  if (status.revision < status.current) parts.push(`${PRODUCT_NAME}'s rules have changed since this score.`);   // owner, 2026-10-27: no revision numbers in user-facing text
  if (status.paymentRules) parts.push(`It took ${Math.abs(Math.round(status.paymentRules.penalty * 100) / 100)} points off for days beyond terms under payment rules ${status.paymentRules.from}; under rules ${status.paymentRules.to} days beyond terms is shown as a fact with no points.`);
  return `${parts.join(' ')} The accepted figures and payment entries stay the same.`;
}

// the 12-month coverage's operating cash flow: the usual estimate (scoring-engine/sources.js stamps the filed figure so),
// explained with the coverage on the Score and Data sources tabs (owner, 2026-10-23: no longer a flag on every file)
export const OCF_ESTIMATE_SOURCE = 'last fiscal year as estimate';
export const COVERAGE_OCF_NOTE = 'Last fiscal year\'s operating cash flow is used as the estimate of the next twelve months.';

// The 12-month coverage spelled out for the Data sources tab, from the engine's own parts (liquidityCoverageParts), so
// the listed amounts add up to the sources and uses it divides (owner, 2026-10-21: operating cash flow at the share that
// counts, revision 42, with the full figure beside it). Display only. null when the coverage has no parts.
export function coverageBreakdown(fin) {
  const p = liquidityCoverageParts(fin);
  if (!p) return null;
  const pct = Math.round(COVERAGE_RULES.operatingCashFlowShare * 100);
  const stiReported = Number.isFinite(fin.balance?.shortTermInvestments);
  const sources = [
    { key: 'cash', label: 'cash', amount: p.cash },
    { key: 'shortTermInvestments', label: 'short-term investments', amount: p.shortTermInvestments, note: stiReported ? null : 'not reported' },
    { key: 'operatingCashFlow', label: `${pct}% of operating cash flow`, amount: p.operatingCashFlowCounted,
      note: p.operatingCashFlow > 0 ? `of ${fmtMoney(p.operatingCashFlow)}, last fiscal year as estimate` : 'operating cash flow not positive' },
    { key: 'undrawnFacilities', label: 'undrawn committed credit lines', amount: p.undrawnFacilities, note: p.undrawnFacilities ? null : 'not in the statements' }
  ];
  const uses = [
    { key: 'shortTermDebt', label: 'short-term debt', amount: p.shortTermDebt, note: p.shortTermDebtDerived ? 'derived: total debt - long-term debt' : null },
    ...(p.operatingCashFlow < 0 ? [{ key: 'cashBurn', label: 'cash burn', amount: -p.operatingCashFlow }] : []),
    p.capexFromDA ? { key: 'capex', label: 'D&A in place of capex', amount: p.capexTerm, note: 'capex not filed; actual capex is usually higher' }
      : { key: 'capex', label: 'capex', amount: p.capexTerm },
    { key: 'dividends', label: `${Math.round(COVERAGE_RULES.dividendShare * 100)}% of dividends paid`, amount: p.dividendsCounted,
      note: p.dividends > 0 ? `of ${fmtMoney(p.dividends)}, last fiscal year` : null },
    ...(p.obligations ? [{ key: 'obligations', label: '12-month obligations', amount: p.obligations, note: 'entered' }] : [])
  ];
  const line = (total, parts) => `${fmtMoney(total)} = ${parts.map((x) => `${x.label} ${fmtMoney(x.amount)}${x.note ? ` (${x.note})` : ''}`).join(' + ')}`;
  return { sources: p.sources, uses: p.uses, sourceParts: sources, useParts: uses,
    sourcesText: `Sources ${line(p.sources, sources)}`, usesText: `Uses ${line(p.uses, uses)}`,
    coverageText: p.uses === 0 ? 'No 12-month uses: defined zero (full points)' : `Coverage ${(p.sources / p.uses).toFixed(2)}x` };
}
