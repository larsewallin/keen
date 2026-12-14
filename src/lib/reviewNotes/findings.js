// Review notes: the deterministic findings (no AI). Each finding comes from one rule in REVIEW_RULES, with its trigger
// and the rows it rests on; the AI (prompt ai-summary-4) only writes them as plain sentences, and the fact check holds
// every sentence to its finding. Display only: nothing here changes a score, and an adjustment is never applied.
// Effects of adjustments are the engine's own dry run on a copy of the statements ("up to +N"), never estimated.
//   buildReview(file, fin, { payments, asOf }) -> { rows, findings }
import { summaryRows } from '../aiSummary/rows.js';
import { CATEGORIES, categoriesOf, fmtPts, fmtMultiplier, fmtMoney } from '../scoreView.js';
import { ratioLabel, formatRatio } from '../ratioFormat.js';
import { flagsFor } from '../flags.js';
import { LINE_LABELS } from '../statementLines.js';
import { monthsSince } from '../period.js';
import { calculateFullScore, ebitdaOf, liquidityCoverageParts, COMPLETE_INDUSTRY_BENCHMARKS, ADDITIONAL_DATA_RULES, ageMonths, fadeFactor, SUBSECTORS } from '../../../scoring-engine/index.js';

// Thresholds of the rules (shown on the About page from here).
export const REVIEW_THRESHOLDS = Object.freeze({
  topCategories: 2, topRatios: 3, minPointsLost: 1, pastPoorListed: 3,
  industryRisk: 3,   // revision 33: the industry-risk multiplier applies to every company in a group; a finding only when it moves the score by this many points or more (display only)
  material: 1,   // materiality: a finding about points (lost, at stake, added or an effect) needs at least this many
  staleMonths: 9, ebitdaGap: 0.05, coverageLow: 1.2, capexHeavy: 0.15, payableDaysHigh: 90, goodsCostShare: 0.5
});
const T = REVIEW_THRESHOLDS;
export const REVIEW_SECTIONS = Object.freeze([
  ['summary', 'Bottom line'], ['reason', 'Main reason for the score'], ['flags', 'Red flags'], ['outliers', 'Outliers and rules that moved the score'],
  ['uncertain', 'Missing or uncertain figures'], ['adjustments', 'Adjustments to consider']
]);
const pct = (x) => `${Math.round(x * 100)}%`;
// Every rule, as the About page lists it (section, trigger, what it says or suggests).
export const REVIEW_RULES = Object.freeze([
  { id: 'summary.bottomLine', section: 'summary', trigger: 'Always: the first note', says: 'The Filed score, its label and the single main driver in credit terms (the distress cap or the negative-equity cap when it applies, else the category that lost the most points to weak ratios)' },
  { id: 'reason.categories', section: 'reason', trigger: `The ${T.topCategories} categories that lost the most points to weak ratios (at least ${T.material} point), ranked by those points; points without an input are stated separately and never counted as weakness`, says: 'Where the score was lost, and how many points had no input' },
  { id: 'reason.ratios', section: 'reason', trigger: `The ${T.topRatios} scored ratios that lost the most points (at least ${T.minPointsLost}; missing inputs excluded), ranked by points lost, each with its category`, says: 'Which ratios cost the most' },
  { id: 'flags.flag', section: 'flags', trigger: 'Every high or medium flag on the Score tab that is not listed in another section (distress cap, negative-equity cap, EBITDA at or below zero, going-concern doubt, negative equity, payment default, failed data check)', says: 'The flag and its rule' },
  { id: 'flags.paymentDefault', section: 'flags', trigger: `A payment experience entry records a credit-related default (a default notice, or ${ADDITIONAL_DATA_RULES.paymentDefault.minDaysPastDue} or more days past due), while its cap applies: ${ADDITIONAL_DATA_RULES.paymentDefault.fade.zeroAtMonths} months from the date observed, also once it is paid in full; days beyond terms alone is a fact, not a flag`, says: 'The entry and its date (from your own records), and the date it was paid in full where it was' },
  { id: 'flags.signal', section: 'flags', trigger: 'One or more SEC filing signals with a level, filed in the 12 months before the scoring date', says: 'The filings and their levels, highest first, in one finding' },
  { id: 'outliers.pastPoor', section: 'outliers', trigger: `Ratios past their industry poor point (under 35% of their points) that are not already named above; at most ${T.pastPoorListed}, then "and N more"`, says: 'Which other ratios are far outside their bands' },
  { id: 'outliers.industryRisk', section: 'outliers', trigger: `The industry-risk multiplier moved the score by at least ${T.industryRisk} points`, says: 'The sub-sector, the multiplier and the score before and after' },
  { id: 'uncertain.approximate', section: 'uncertain', trigger: 'A ratio rests on an approximate or derived line', says: 'Which ratios, and that the figure is not filed as such' },
  { id: 'uncertain.exception', section: 'uncertain', trigger: 'A reviewed data exception applies to the filing', says: 'The line and the exception' },
  { id: 'uncertain.dataCheck', section: 'uncertain', trigger: 'A data check failed', says: 'The failed check' },
  { id: 'uncertain.periodAge', section: 'uncertain', trigger: `The fiscal year ended more than ${T.staleMonths} months before the scoring date`, says: 'The age of the figures' },
  { id: 'uncertain.ebitdaGap', section: 'uncertain', trigger: `The source's reported EBITDA differs from operating income + D&A by more than ${pct(T.ebitdaGap)}`, says: 'Both figures' },
  { id: 'adjust.restatement', section: 'adjustments', trigger: `Reported EBITDA differs by more than ${pct(T.ebitdaGap)}`, says: 'Consider a restatement for one-time items' },
  { id: 'adjust.missing', section: 'adjustments', trigger: `A blank statement line leaves scored ratios without an input, with at least ${T.material} point at stake; one note per blank line (operating income, D&A, interest expense, capital expenditure…), never EBITDA itself`, says: 'Consider filling in that line from the 10-K: the ratios it restores and the total points at stake (for interest expense with borrowings, also the engine\'s dry run with the ratio at its top band, an upper bound)' },
  { id: 'adjust.creditLines', section: 'adjustments', trigger: `12-month liquidity coverage under ${T.coverageLow}x for a utility or a capital-heavy company (capital expenditure at least ${pct(T.capexHeavy)} of revenue) with positive operating cash flow, when the line that would bring coverage to ${T.coverageLow}x moves the score by at least ${T.material} point`, says: `Consider undrawn committed credit lines: "a line of $X would bring coverage to ${T.coverageLow}x", with the engine's dry-run effect of that line` },
  { id: 'adjust.supplierFinance', section: 'adjustments', trigger: `Payable days above ${T.payableDaysHigh} (trade payables ÷ cost of revenue × 365) in a goods business (cost of revenue at least ${pct(T.goodsCostShare)} of revenue)`, says: 'Check for supplier finance; if found, entering it as debt would lower the score' },
  { id: 'adjust.buybacks', section: 'adjustments', trigger: 'Equity at or below zero with a net profit', says: 'Check whether share buybacks explain the negative equity' },
  { id: 'adjust.latest10Q', section: 'adjustments', trigger: `The 10-K's fiscal year ended more than ${T.staleMonths} months before the scoring date`, says: 'Check the latest 10-Q' }
]);

// a ratio's category on this score (revision 99: categoriesOf follows score.categoryRatios)
const catsOfScore = (s) => Object.fromEntries(categoriesOf(s).flatMap((c) => c.ratios.map((k) => [k, c])));

// file: the record; fin: its statements; payments: current payment entries; asOf: the scoring date (YYYY-MM-DD).
export function buildReview(file, fin, { payments = [], asOf } = {}) {
  const s = file.baseScore;
  const catOfRatio = catsOfScore(s);
  const rows = summaryRows(file, fin, { payments });
  const byKey = new Map(rows.map((r) => [r.key, r]));
  const addRow = (key, label, value, meta = {}) => { if (!byKey.has(key)) { const r = { key, label, value: String(value), meta }; rows.push(r); byKey.set(key, r); } return key; };
  const findings = [];
  const add = (f) => { const kept = f.rows.filter((k) => byKey.has(k)); findings.push({ facts: [], ...f, rows: kept.length ? kept : ['score.total'] }); };
  const flags = flagsFor(s, { dataChecks: file.dataChecks ?? fin?.dataChecks ?? null, goingConcern: file.goingConcern ?? fin?.goingConcern ?? null, statements: fin });
  const flagKey = (f) => `flag.${flags.indexOf(f)}`;
  const industry = file.industry ?? s.detectedIndustry;

  // a. main reason: points lost to weak ratios (missing inputs are not weakness, stated separately), by category and ratio
  const missingRatios = Object.entries(s.scores).filter(([k, r]) => r?.state === 'missing' && catOfRatio[k] && r.maxPoints);
  const missingIn = (cat) => missingRatios.filter(([k]) => catOfRatio[k].key === cat).reduce((a, [, r]) => a + r.maxPoints, 0);
  const missingTotal = missingRatios.reduce((a, [, r]) => a + r.maxPoints, 0);
  const cats = categoriesOf(s).map((c) => ({ c, max: s.categories[c.key].maxPoints, got: s.categories[c.key].cappedPoints }))
    .map((x) => { const lost = x.max - x.got, miss = Math.min(lost, missingIn(x.c.key)); return { ...x, lost, miss, weak: lost - miss, share: x.max ? x.got / x.max : 1 }; })
    .filter((x) => x.weak >= T.material).sort((a, b) => b.weak - a.weak);
  // the binding cap, if any: the distress cap, else the negative-equity cap (revision 26), whichever left the score lower
  const capped = flags.find((x) => x.rule === 'Distress cap' && x.level === 'high') || flags.find((x) => x.rule === 'Negative equity cap');
  // the main driver in credit terms, neutral (the band words come from the rows, not from the driver)
  const CREDIT_TERMS = { liquidity: 'cash cover for the next 12 months', financialStrength: 'financial strength (leverage and debt service)',
    profitability: 'profitability', stability: 'the balance-sheet cushion (retained earnings and working capital)', scale: 'company size' };
  {
    const label = byKey.get('score.label')?.value;
    const driver = capped ? (capped.rule === 'Negative equity cap' ? 'the negative-equity cap: negative equity with large losses' : 'the distress cap: losses and cash burn with little liquidity') : cats.length ? CREDIT_TERMS[cats[0].c.key] : 'no material weakness';
    add({ id: 'summary.bottomLine', rule: 'summary.bottomLine', section: 'summary', title: 'Bottom line', trigger: 'always',
      rows: ['score.total', ...(label ? ['score.label'] : []), ...(capped ? [flagKey(capped)] : cats.length ? [`category.${cats[0].c.key}`] : [])],
      facts: [`Filed score ${s.total} of ${s.maxTotal}${label ? `, ${label} (beta)` : ''}`, `main driver: ${driver}`] });
  }
  if (cats.length) {
    const top = cats.slice(0, T.topCategories);
    add({ id: 'reason.categories', rule: 'reason.categories', section: 'reason', title: 'Categories that lost the most points to weak ratios',
      trigger: `${s.maxTotal - s.total} of ${s.maxTotal} points not earned`, rows: top.map((x) => `category.${x.c.key}`),
      facts: [...top.map((x) => `${x.c.label} lost ${fmtPts(x.weak)} points to weak ratios${x.miss >= 0.005 ? ` and ${fmtPts(x.miss)} to missing inputs` : ''} (${fmtPts(x.got)} of ${fmtPts(x.max)} earned)`),
        ...(missingTotal >= T.material ? [`${fmtPts(missingTotal)} points had no input (missing figures, not weakness)`] : [])],
      ranking: { basis: 'points lost to weak ratios', items: top.map((x) => x.c.label) } });
  }
  const ratios = Object.entries(s.scores).filter(([k, r]) => r && catOfRatio[k] && !['not applicable', 'missing'].includes(r.state) && r.maxPoints)
    .map(([k, r]) => ({ k, r, lost: r.maxPoints - r.score })).filter((x) => x.lost >= T.minPointsLost).sort((a, b) => b.lost - a.lost).slice(0, T.topRatios);
  if (ratios.length) add({ id: 'reason.ratios', rule: 'reason.ratios', section: 'reason', title: 'Ratios that lost the most points',
    trigger: `at least ${T.minPointsLost} point lost`, rows: ratios.map((x) => `ratio.${x.k}`),
    facts: ratios.map((x) => `${ratioLabel(x.k)} (${catOfRatio[x.k].label}) lost ${fmtPts(x.lost)} of ${fmtPts(x.r.maxPoints)} points`),
    ranking: { basis: 'points lost', items: ratios.map((x) => ratioLabel(x.k)) } });
  const named = new Set(ratios.map((x) => x.k));

  // b. red flags (high and medium, not listed elsewhere) and signals in the window
  const ELSEWHERE = new Set(['Past the poor point', 'Missing input', 'Reading gap', 'Approximate input', 'Cyclicality', 'Data exception', 'Estimate']);
  for (const f of flags.filter((x) => (x.level === 'high' || x.level === 'medium') && !ELSEWHERE.has(x.rule))) {
    add({ id: `flags.${flagKey(f)}`, rule: 'flags.flag', section: 'flags', title: f.title, trigger: `${f.level} flag: ${f.rule}`, rows: [flagKey(f)], level: f.level });
  }
  for (const e of payments.filter((x) => x.current && x.current.state !== 'removed')) {
    const c = e.current;
    const isDefault = c.creditorNotice === true || (typeof c.daysPastDue === 'number' && c.daysPastDue >= ADDITIONAL_DATA_RULES.paymentDefault.minDaysPastDue);
    // owner, 2026-10-28: the engine keeps the cap after a default is paid in full (the fade is unchanged), so the flag stays
    // while the cap applies, and says when it was paid
    const capApplies = !asOf || !c.observedAt || fadeFactor(ageMonths(c.observedAt, asOf), ADDITIONAL_DATA_RULES.paymentDefault.fade) > 0;
    if (isDefault && c.nature !== 'dispute' && capApplies) add({ id: `flags.payment.${e.entry_id}`, rule: 'flags.paymentDefault', section: 'flags', title: `A credit-related payment default in your records${c.curedAt ? `, paid in full ${c.curedAt}` : ''}`, trigger: 'default notice or days past due', rows: [`payment.${e.entry_id}`], level: 'high' });
  }
  // every SEC filing signal with a level in one finding (the model merged separate ones into one note citing only the
  // first, PRPL 2026-10-16); highest level first
  const sigRows = rows.filter((x) => x.meta?.kind === 'signal' && x.meta.level)
    .sort((a, b) => ['high', 'medium', 'low'].indexOf(a.meta.level) - ['high', 'medium', 'low'].indexOf(b.meta.level));
  if (sigRows.length) {
    add({ id: 'flags.signals', rule: 'flags.signal', section: 'flags', title: sigRows.length === 1 ? sigRows[0].label : 'SEC filing signals', trigger: 'filed in the 12 months before the scoring date',
      rows: sigRows.map((r) => r.key), level: sigRows[0].meta.level });
  }

  // c. outliers and rules that moved the score
  const pastPoor = flags.find((x) => x.rule === 'Past the poor point');
  if (pastPoor) {
    const far = Object.entries(s.scores).filter(([k, r]) => r?.maxPoints && catOfRatio[k] && !['missing', 'not applicable'].includes(r.state) && r.score / r.maxPoints + 1e-9 < 0.35 && !named.has(k)).map(([k]) => k);
    const listed = far.slice(0, T.pastPoorListed), more = far.length - listed.length;
    if (listed.length) add({ id: 'outliers.pastPoor', rule: 'outliers.pastPoor', section: 'outliers', title: 'Other ratios past the poor point', trigger: 'under 35% of their points, not named above',
      rows: [flagKey(pastPoor), ...listed.map((k) => `ratio.${k}`)], facts: [`also past the poor point: ${listed.map((k) => `${ratioLabel(k)} (${catOfRatio[k].label})`).join(', ')}${more > 0 ? ` and ${more} more` : ''}`] });
  }
  const ir = s.ruleEffects?.industryRisk;
  if (ir && Math.abs(ir.before - ir.after) >= T.industryRisk) add({ id: 'outliers.industryRisk', rule: 'outliers.industryRisk', section: 'outliers', title: `Industry risk ${ir.after < ir.before ? 'lowered' : 'raised'} the score`,
    trigger: `×${fmtMultiplier(ir.multiplier)}`, rows: ['rule.industryRisk', 'score.total'], facts: [`score ${ir.before} before and ${ir.after} after the industry-risk multiplier of ${SUBSECTORS[ir.subsector ?? fin?.profile?.subsector?.id]?.name ?? 'its industry'} (×${ir.multiplier}, industry risk ${ir.risk})`] });
  // the leverage tail's finding was removed with the rule (revision 115; owner, 2026-10-28)

  // d. missing or uncertain figures
  const approx = Object.entries(s.scores).filter(([k, r]) => catOfRatio[k] && (r?.state === 'derivable (approximate)' || r?.state === 'derivable'));
  if (approx.length) add({ id: 'uncertain.approximate', rule: 'uncertain.approximate', section: 'uncertain', title: 'Approximate or derived inputs', trigger: 'a line is approximate or derived', rows: approx.map(([k]) => `ratio.${k}`) });
  for (const f of flags.filter((x) => x.rule === 'Data exception')) add({ id: `uncertain.${flagKey(f)}`, rule: 'uncertain.exception', section: 'uncertain', title: f.title, trigger: 'a reviewed data exception', rows: [flagKey(f)] });
  if (byKey.get('dataChecks') && /failed/.test(byKey.get('dataChecks').value)) add({ id: 'uncertain.dataCheck', rule: 'uncertain.dataCheck', section: 'uncertain', title: 'A data check failed', trigger: 'failed data check', rows: ['dataChecks'] });
  const end = fin?.period?.end ?? file.display?.periodEnd ?? null;
  const months = end && asOf ? monthsSince(end, new Date(`${asOf}T00:00:00Z`)) : null;
  if (months != null && months > T.staleMonths) {
    addRow('info.periodAge', 'Age of the figures', `fiscal year ended ${end}, ${months} months before ${asOf}`, { kind: 'info' });
    add({ id: 'uncertain.periodAge', rule: 'uncertain.periodAge', section: 'uncertain', title: 'The figures are old', trigger: `more than ${T.staleMonths} months`, rows: ['info.periodAge'] });
  }
  const ebitda = ebitdaOf(fin), reported = fin?.income?.ebitdaReported;
  const gap = Number.isFinite(ebitda) && Number.isFinite(reported) && ebitda !== 0 ? Math.abs(reported - ebitda) / Math.abs(ebitda) : null;
  if (gap != null && gap > T.ebitdaGap) {
    addRow('info.ebitda', 'EBITDA', `${fmtMoney(ebitda)} (operating income + D&A); the source reports ${fmtMoney(reported)}`, { kind: 'info' });
    add({ id: 'uncertain.ebitdaGap', rule: 'uncertain.ebitdaGap', section: 'uncertain', title: 'Reported EBITDA differs', trigger: `gap ${pct(gap)}`, rows: ['info.ebitda'], facts: [`a gap of ${pct(gap)}`] });
    add({ id: 'adjust.restatement', rule: 'adjust.restatement', section: 'adjustments', title: 'Consider a restatement for one-time items', trigger: `reported EBITDA differs by ${pct(gap)}`, rows: ['info.ebitda'], facts: [`a gap of ${pct(gap)}`] });
  }

  // e. adjustments to consider (never applied; effects from the engine's dry run on a copy)
  const dryRun = (edit) => { const copy = structuredClone(fin); edit(copy); const { log, warn } = console; console.log = console.warn = () => {}; try { return calculateFullScore(copy, industry).total - s.total; } finally { console.log = log; console.warn = warn; } };
  // missing inputs: one suggestion per blank statement line, with every ratio it restores and the points at stake
  const lineName = (path) => { const [sec, key] = path.split('.'); return (LINE_LABELS[sec]?.[key] || path).replace(/^./, (c) => c.toLowerCase()); };
  const groups = new Map();
  for (const [k, r] of missingRatios) {
    const blanks = (r.inputs || []).filter((x) => x.source === 'blank').map((x) => x.field).sort();
    const key = blanks.length ? blanks.join('+') : `note:${r.note || k}`;
    if (!groups.has(key)) groups.set(key, { blanks, note: r.note, ratios: [] });
    groups.get(key).ratios.push([k, r]);
  }
  for (const [key, g] of groups) {
    const points = g.ratios.reduce((a, [, r]) => a + r.maxPoints, 0);
    if (points < T.material) continue;
    const line = g.blanks.length ? g.blanks.map(lineName).join(' and ') : (g.note || 'the missing line');
    const interestOnly = g.blanks.length === 1 && g.blanks[0] === 'income.interestExpense';
    const up = interestOnly && Number.isFinite(ebitda) && ebitda > 0 ? dryRun((c) => { c.income.interestExpense = 1; }) : 0;
    add({ id: `adjust.missing.${key.replace(/[^\w+]/g, '_')}`, rule: 'adjust.missing', section: 'adjustments', title: `Consider filling in ${line} from the 10-K`,
      trigger: `blank: ${line}`, rows: g.ratios.map(([k]) => `ratio.${k}`),
      facts: [`${line} is blank; it restores ${g.ratios.map(([k]) => `${ratioLabel(k)} (${catOfRatio[k].label})`).join(', ')}`, `${fmtPts(points)} points at stake`, ...(up >= T.material ? [`would change the score by up to +${up}`] : [])],
      ...(up >= T.material ? { effect: up } : {}) });
  }
  const lc = s.scores.liquidityCoverage, parts = fin ? liquidityCoverageParts(fin) : null;
  const capexShare = Number.isFinite(fin?.cashFlow?.capitalExpenditure) && fin?.income?.revenue > 0 ? Math.abs(fin.cashFlow.capitalExpenditure) / fin.income.revenue : null;
  const heavy = /^Utilities/.test(industry || '') || (capexShare != null && capexShare >= T.capexHeavy);
  const ocfPositive = Number.isFinite(fin?.cashFlow?.operatingCashFlow) && fin.cashFlow.operatingCashFlow > 0;
  if (Number.isFinite(lc?.value) && lc.value < T.coverageLow && heavy && ocfPositive && parts && parts.uses > 0) {
    const needed = Math.max(0, T.coverageLow * parts.uses - parts.sources);
    const up = needed > 0 ? dryRun((c) => { c.balance.undrawnCommittedFacilities = needed; }) : 0;
    if (up >= T.material) {
      addRow('info.capexIntensity', 'Capital expenditure / revenue', pct(capexShare ?? 0), { kind: 'info' });
      add({ id: 'adjust.creditLines', rule: 'adjust.creditLines', section: 'adjustments', title: 'Consider undrawn committed credit lines', trigger: `coverage ${formatRatio('liquidityCoverage', lc.value)} under ${T.coverageLow}x`,
        rows: ['ratio.liquidityCoverage', 'info.capexIntensity'], facts: [`a line of ${fmtMoney(needed)} would bring coverage to ${T.coverageLow}x`, `would change the score by up to +${up}`], effect: up });
    }
  }
  const payables = fin?.balance?.accountPayables, cor = fin?.income?.costOfRevenue;
  if (Number.isFinite(payables) && cor > 0 && fin.income.revenue > 0 && cor / fin.income.revenue >= T.goodsCostShare && payables / cor * 365 > T.payableDaysHigh) {
    const days = Math.round(payables / cor * 365);
    addRow('info.payableDays', 'Payable days (trade payables ÷ cost of revenue × 365)', `${days} days`, { kind: 'info', level: 'high' });
    add({ id: 'adjust.supplierFinance', rule: 'adjust.supplierFinance', section: 'adjustments', title: 'Check for supplier finance', trigger: `payable days ${days} above ${T.payableDaysHigh}`, rows: ['info.payableDays'] });
  }
  const eq = fin?.balance?.totalStockholdersEquity, ni = fin?.income?.netIncome;
  if (Number.isFinite(eq) && eq <= 0 && ni > 0) {
    addRow('info.equity', 'Equity and net income', `equity ${fmtMoney(eq)}; net income ${fmtMoney(ni)}`, { kind: 'info' });
    add({ id: 'adjust.buybacks', rule: 'adjust.buybacks', section: 'adjustments', title: 'Check whether buybacks explain the negative equity', trigger: 'negative equity with a profit', rows: ['info.equity'] });
  }
  if (months != null && months > T.staleMonths) add({ id: 'adjust.latest10Q', rule: 'adjust.latest10Q', section: 'adjustments', title: 'Check the latest 10-Q', trigger: `the fiscal year ended ${months} months ago`, rows: ['info.periodAge'] });

  const order = REVIEW_SECTIONS.map(([k]) => k);
  findings.sort((a, b) => order.indexOf(a.section) - order.indexOf(b.section));
  return { rows, findings };
}

// What the model receives for each finding.
export const findingsForModel = (findings) => findings.map(({ id, section, title, trigger, rows, facts, ranking }) => ({ id, section, title, trigger, rows, facts, ...(ranking ? { ranking } : {}) }));
