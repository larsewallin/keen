// The About page's ratio entries, the engine's side (owner, 2026-10-22: every ratio's entry generated from the engine
// with a drift test). For each scored ratio: which is better (LOWER_IS_BETTER), the statement lines it reads (the
// engine's own input list, sources.js inputsOf, on a company with every line and on a retailer with an operating lease
// line), and the special rules that set its points apart from its band position, found by scoring synthetic variants of
// one company (scoring-engine/fixtures/rich-company.js) and reading what the engine reports (ruleEffects, notes), or from
// the engine's exported constants. Writes src/content/ratioFacts.js; src/content/about.test.js fails when it is stale,
// and when an entry's text does not name every input and every rule listed here.
//   node scripts/about-ratio-facts.mjs [--check]
import fs from 'node:fs';
import {
  calculateFullScore, CATEGORY_RATIOS, LOWER_IS_BETTER, SMALL_COMPANY_BAND_ADJUSTMENTS, POOLED_PEER_RATIOS, SHARED_BENCHMARKS,
  AGENCY_RATIOS, AGENCY_GRIDS, fcfToDebtRampPoint, EARNED_CEILINGS, COVERAGE_RULES, DEFINED_ZERO_DEBT_LIMIT, DEBT_VS_CASH, CASH_COVERS_DEBT
} from '../scoring-engine/index.js';
import { richCompany } from '../scoring-engine/fixtures/rich-company.js';

const OUT = new URL('../src/content/ratioFacts.js', import.meta.url);
const B = 1e9;
const SCORED = Object.entries(CATEGORY_RATIOS).filter(([c]) => c !== 'scale').flatMap(([, ks]) => ks);
const quiet = (f) => { const s = [console.log, console.warn, console.info]; console.log = console.warn = console.info = () => {}; try { return f(); } finally { [console.log, console.warn, console.info] = s; } };
const score = (over, group = 'Industrials') => quiet(() => calculateFullScore(richCompany(over), group));
const keysOf = (o) => Object.keys(o || {}).filter((k) => SCORED.includes(k));

const base = score({});
// a retailer (the lease-heavy groups) with an operating lease line
const retail = score({ profile: { sector: 'Consumer Cyclical', industry: 'Discount Stores', sic: '5331' }, balance: { operatingLeaseLiabilities: 6 * B }, extraLines: { operatingLeaseCost: 1 * B } }, 'Retail');
const inputs = Object.fromEntries(SCORED.map((k) => [k, [...new Set([...(base.scores[k].inputs || []), ...(retail.scores[k].inputs || [])].map((i) => i.field))].sort()]));

const rules = Object.fromEntries(SCORED.map((k) => [k, new Set()]));
const add = (id, ks) => { for (const k of ks) if (rules[k]) rules[k].add(id); };
// the operating lease liability counted as debt (revision 44): ratios whose inputs list it for the retailer
add('leasesInDebt', SCORED.filter((k) => inputs[k].includes('balance.operatingLeaseLiabilities')));
// lease-adjusted EBITDA (revision 101): debt / EBITDA adds the operating lease cost where the lease line is in debt
if (retail.ruleEffects.leaseAdjustedEbitda?.adjusted) add('leaseAdjustedEbitda', ['debtToEBITDA']);
// at a loss, cash covers debt (revision 113; revision 38's share): EBITDA and free cash flow below 0, with cash above debt
add('cashCoversDebt', keysOf(score({ income: { operatingIncome: -3 * B }, cashFlow: { operatingCashFlow: -1 * B, freeCashFlow: -2.6 * B }, balance: { cashAndCashEquivalents: 30 * B } }).ruleEffects.cashCoversDebt?.ratios));
if (DEBT_VS_CASH && CASH_COVERS_DEBT) add('cashCoversDebt', []);
// debt read as 0 with interest expense (revision 45, DEFINED_ZERO_DEBT_LIMIT)
const zeroDebt = score({ balance: { totalDebt: 0, shortTermDebt: 0, longTermDebt: 0 }, income: { interestExpense: DEFINED_ZERO_DEBT_LIMIT.interestShareOver * 4 * 40 * B } });
add('definedZeroDebt', keysOf(zeroDebt.ruleEffects.definedZeroDebt?.ratios));
// no debt: the top band (defined zero)
add('noDebt', SCORED.filter((k) => score({ balance: { totalDebt: 0, shortTermDebt: 0, longTermDebt: 0 }, income: { interestExpense: 0 } }).scores[k].state === 'defined zero'));
// heavy debt: the leverage ceiling (revision 36; the leverage tail was removed in revision 115)
const heavy = score({ balance: { totalDebt: 60 * B, longTermDebt: 58.5 * B } });
if ((heavy.ruleEffects.ceilings?.applied || []).some((c) => c.id === 'leverage') && EARNED_CEILINGS.leverage) add('leverageCeiling', ['debtToEBITDA']);
// the 12-month coverage reaches its top band only from cash (revision 42, COVERAGE_RULES)
const lowCash = score({ balance: { cashAndCashEquivalents: 0.3 * B, shortTermInvestments: 0, cashAndShortTermInvestments: 0.3 * B }, cashFlow: { operatingCashFlow: 30 * B, freeCashFlow: 28.4 * B } });
if (lowCash.ruleEffects.coverageFromCash) add('coverageFromCash', ['liquidityCoverage']);
if (COVERAGE_RULES.operatingCashFlowShare < 1) add('coverageOcfShare', ['liquidityCoverage']);
if (COVERAGE_RULES.dividendShare < 1) add('coverageDividendShare', ['liquidityCoverage']);
// an accumulated deficit (revision 99, NEGATIVE_RETAINED_EARNINGS): retained earnings / assets at or below 0 scores 0
const deficit = score({ balance: { retainedEarnings: -0.01 * B } });
add('negativeRetainedEarnings', SCORED.filter((k) => /retained earnings at or below 0/.test(String(deficit.scores[k].note ?? '')) && deficit.scores[k].score === 0));
// interest cover at or below 0 (revision 43): EBITDA just below 0, where the band's fade would still give points
const loss = score({ income: { operatingIncome: -1.45 * B } });
add('interestCoverZero', SCORED.filter((k) => /interest cover <= 0/.test(String(loss.scores[k].note ?? ''))));
// free cash flow at or below 0 with debt; between 0 and the lowest band point above 0, a straight line to 0 (revision 22)
const noFcf = score({ cashFlow: { freeCashFlow: -0.5 * B, capitalExpenditure: -6.1 * B } });
add('fcfNoPoints', SCORED.filter((k) => /free cash flow <= 0/.test(String(noFcf.scores[k].note ?? ''))));
// (with debt above cash, debt against cash at a loss gives the same 0, so the probe reports it there)
if (typeof fcfToDebtRampPoint === 'function') add('fcfRamp', ['fcfToDebt']);
// the band rows: same in every group, pooled peer rows, small-company level adjustments, industry benchmarks
add('sameEveryGroup', Object.keys(SHARED_BENCHMARKS).filter((k) => SCORED.includes(k)));
add('pooled', [...POOLED_PEER_RATIOS].filter((k) => SCORED.includes(k)));
add('smallCompany', Object.keys(SMALL_COMPANY_BAND_ADJUSTMENTS).filter((k) => SCORED.includes(k)));
add('industryBenchmark', [...AGENCY_RATIOS, ...new Set(Object.values(AGENCY_GRIDS).flatMap((g) => Object.keys(g).filter((x) => SCORED.includes(x) && !AGENCY_RATIOS.includes(x))))]);

const facts = Object.fromEntries(SCORED.map((k) => [k, { better: LOWER_IS_BETTER.has(k) ? 'lower' : 'higher', inputs: inputs[k], rules: [...rules[k]].sort() }]));
const text = `// Generated by scripts/about-ratio-facts.mjs from the engine (never edit by hand): for each scored ratio, which is better,
// the statement lines it reads and the special rules the engine applies to it. The About page's entries (aboutDocument.js)
// list them; about.test.js fails when this file is stale or an entry's text leaves one out.
export const RATIO_FACTS = Object.freeze(${JSON.stringify(facts, null, 2)});
`;
if (process.argv.includes('--check')) { const now = fs.existsSync(OUT) ? fs.readFileSync(OUT, 'utf8') : ''; if (now !== text) { console.error('src/content/ratioFacts.js is stale: run node scripts/about-ratio-facts.mjs'); process.exit(1); } console.log('ratioFacts.js current'); }
else { fs.writeFileSync(OUT, text); console.log(Object.entries(facts).map(([k, f]) => `${k}: ${f.better}; ${f.inputs.length} inputs; ${f.rules.join(', ') || '-'}`).join('\n')); }
