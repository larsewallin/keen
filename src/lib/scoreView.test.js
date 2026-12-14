// Tests for scoreView.js formatting. Run: node src/lib/scoreView.test.js  (npm run test:view)
import assert from 'node:assert/strict';
import { fmtMoney, millionsToRaw, scaleBandLabel, bandFor, bandPlace, BAND_PLACE, pastPoorLabel, sourceText, interimBandsNote, benchmarksNote, groupShortName, coverageBreakdown } from './scoreView.js';
import { BATCH_FIXTURES } from '../../scoring-engine/fixtures/batch-fixtures.js';
import { richCompany } from '../../scoring-engine/fixtures/rich-company.js';
import { classifyFromSic } from '../../statements/sic.js';
import { scoreRatio, calculateFullScore } from '../../scoring-engine/index.js';
import { debtSentence, leaseNotFiled, isLeaseDebtEntry } from './debtSentence.js';
import { BAND_WORDS as ABOUT_BAND_WORDS, LEASE_NOT_FILED_TEXT } from '../content/about.js';
import { errorTitleOf, REFUSAL_CODES } from './secErrors.js';
import fs from 'node:fs';
import { classify, refusalOf } from '../../statements/sec-adapter.js';
import { industryOf } from '../../scoring-engine/classification.js';
import { bandOriginOf, CATEGORY_RATIOS, SUBSECTORS, detectIndustry } from '../../scoring-engine/index.js';
import { scoreArithmetic, scoreDrivers, pointsLost, scoreLimits, bindingLimits, coverageMonths, COVERAGE_MONTHS_MAX } from './scoreDrivers.js';
import { fromCompanyFacts } from '../../statements/sec-adapter.js';
import { SCORE_LIMITS } from '../content/about.js';

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log(`  ✓ ${name}`); }
  catch (e) { failed++; console.log(`  ✗ ${name}\n      ${e.message.split('\n').slice(0, 4).join('\n      ')}`); }
}

console.log('\nthe coverage breakdown on the Data sources tab (owner, 2026-10-21: the listed parts add up to the totals)');
test('every batch fixture and the rich company: the sources and uses listed add up to the totals the coverage divides', () => {
  const cases = [...Object.entries(BATCH_FIXTURES), ['rich', richCompany()]];
  let n = 0;
  for (const [t, f] of cases) {
    const k = coverageBreakdown(structuredClone(f));
    if (!k) continue;
    n++;
    const sum = (xs) => xs.reduce((a, x) => a + x.amount, 0);
    assert.ok(Math.abs(sum(k.sourceParts) - k.sources) <= 1e-6 * Math.max(1, Math.abs(k.sources)), `${t}: sources`);
    assert.ok(Math.abs(sum(k.useParts) - k.uses) <= 1e-6 * Math.max(1, Math.abs(k.uses)), `${t}: uses`);
  }
  assert.ok(n >= 10, `${n} fixtures with a coverage`);
});
test('operating cash flow at the share that counts, with the full figure beside it; a cash burn, D&A in place of capex and entered obligations add up too', () => {
  const f = richCompany(), ocf = f.cashFlow.operatingCashFlow;
  const k = coverageBreakdown(structuredClone(f));
  const o = k.sourceParts.find((x) => x.key === 'operatingCashFlow');
  assert.equal(o.amount, 0.5 * ocf);
  assert.match(k.sourcesText, new RegExp(`50% of operating cash flow ${fmtMoney(0.5 * ocf).replace('$', '\\$')} \\(of ${fmtMoney(ocf).replace('$', '\\$')}, last fiscal year as estimate\\)`));
  const g = richCompany(); g.cashFlow.operatingCashFlow = -0.3 * Math.abs(ocf); delete g.cashFlow.capitalExpenditure; g.obligations = { next12Months: 1e8 };
  const m = coverageBreakdown(g), sum = (xs) => xs.reduce((a, x) => a + x.amount, 0);
  assert.ok(m.useParts.some((x) => x.key === 'cashBurn') && m.useParts.some((x) => x.label === 'D&A in place of capex') && m.useParts.some((x) => x.key === 'obligations'));
  assert.ok(Math.abs(sum(m.sourceParts) - m.sources) < 1e-3 && Math.abs(sum(m.useParts) - m.uses) < 1e-3);
});

console.log('\nfmtMoney / scaleBandLabel');
test('a ratio absent from an older file\'s score reads "not scored" instead of crashing', () => {
  assert.equal(bandFor('liquidityCoverage', undefined), 'not scored');
});
test('undrawn credit lines show as additional data; other stamps unchanged', () => {
  assert.equal(sourceText('balance.undrawnCommittedFacilities', 'filled in'), 'additional data');
  assert.equal(sourceText('balance.undrawnCommittedFacilities', 'filled in; last fiscal year as estimate'), 'additional data; last fiscal year as estimate');
  assert.equal(sourceText('balance.undrawnCommittedFacilities', 'not in the statements (counted as 0)'), 'not in the statements (counted as 0)');
  assert.equal(sourceText('income.interestExpense', 'filled in'), 'filled in');
});
test('keeps significant trailing zeros in whole numbers', () => {
  for (const [v, s] of [[150e9, '$150B'], [100e6, '$100M'], [20e9, '$20B'], [500e6, '$500M'], [2e9, '$2B'], [1e12, '$1T'], [-40e9, '-$40B']]) {
    assert.equal(fmtMoney(v), s);
  }
});
test('drops only zeros after the decimal point', () => {
  for (const [v, s] of [[3.2e9, '$3.2B'], [1.5e9, '$1.5B'], [1.25e9, '$1.25B'], [10.5e6, '$10.5M'], [208.4e9, '$208B'], [25e6, '$25M']]) {
    assert.equal(fmtMoney(v), s);
  }
});
test('Scale band labels', () => {
  const label = (value) => scaleBandLabel({ value, missing: false });
  assert.equal(label(1e6), '< $25M');
  assert.equal(label(30e6), '$25M – $100M');
  assert.equal(label(100e6), '$100M – $500M');
  assert.equal(label(600e6), '$500M – $2B');
  assert.equal(label(3e9), '$2B – $10B');
  assert.equal(label(12e9), '$10B – $25B');
  assert.equal(label(30e9), '≥ $25B');   // revision 36: seven steps
  assert.equal(scaleBandLabel({ value: null, missing: true }), 'missing');
});

test('millionsToRaw accepts thousands separators and a typographic minus (text inputs)', () => {
  assert.equal(millionsToRaw('1,234.5'), 1234500000); assert.equal(millionsToRaw('\u2212250'), -250000000); assert.equal(millionsToRaw('12 000'), 12000000000);
  assert.equal(millionsToRaw('abc'), null);
});
test('millionsToRaw: "7359" ($M) is 7,359,000,000 raw, not 7.359e15', () => {
  assert.equal(millionsToRaw('7359'), 7359000000);
  assert.equal(millionsToRaw(' 7359 '), 7359000000);
  assert.equal(millionsToRaw('7359.5'), 7359500000);
  assert.equal(millionsToRaw('-500'), -500000000);
  assert.equal(millionsToRaw('0.1'), 100000);
  for (const bad of ['', '  ', 'abc', null, undefined]) assert.equal(millionsToRaw(bad), null);
});

test('bands past poor (revision 12): "below poor (fading)" while it earns points, "below poor" at 0', () => {
  const b = { excellent: 2.0, good: 1.5, fair: 1.2, poor: 1.0 };   // floor at 1.0 - 1.4 x 0.2 = 0.72
  const at = (v) => bandFor('liquidityCoverage', { ...scoreRatio(v, b, 10, 'higher'), state: 'ok' });
  assert.equal(at(1.0), 'poor');
  assert.equal(at(0.99), 'below poor (fading)');
  assert.equal(at(0.8), 'below poor (fading)');
  assert.equal(at(0.72), 'below poor');
  assert.equal(at(0.5), 'below poor');
  assert.equal(pastPoorLabel(1.2, 10), 'below poor (fading)');
  assert.equal(pastPoorLabel(0, 10), 'below poor');
  const lower = { excellent: 1.6, good: 2.6, fair: 3.8, poor: 5.2 };   // Debt/EBITDA (Industrials): floor 5.2 + 1.4 x 1.4 = 7.16
  const atL = (v) => bandFor('debtToEBITDA', { ...scoreRatio(v, lower, 8, 'lower'), state: 'ok' });
  assert.equal(atL(5.2), 'poor');
  assert.equal(atL(6), 'below poor (fading)');
  assert.equal(atL(7.2), 'below poor');
});

test('the band word follows the points as shown (owner, 2026-10-22, must-fix: OLLI read "good" at full points)', () => {
  // OLLI FY2025 as read live on 2026-10-22 (Retail, over $2B): the maximum is unrounded (35.81 spread pro rata), the
  // points are rounded to the cent; at or beyond excellent the word is "excellent"
  const max = { liabilitiesToAssets: 10.532352941176471, retainedEarningsToAssets: 3.444, grossMargin: 2.8718181818181816, roa: 3.8290909090909087 };
  const lower = { excellent: 0.531, good: 0.653, fair: 0.769, poor: 0.914 };
  assert.equal(bandFor('liabilitiesToAssets', { ...scoreRatio(0.361, lower, max.liabilitiesToAssets, 'lower'), state: 'ok' }), 'excellent');
  assert.equal(bandFor('retainedEarningsToAssets', { ...scoreRatio(0.544, { excellent: 0.377, good: 0.211, fair: -0.0164, poor: -0.265 }, max.retainedEarningsToAssets, 'higher'), state: 'ok' }), 'excellent');
  assert.equal(bandFor('grossMargin', { ...scoreRatio(0.405, { excellent: 0.395, good: 0.336, fair: 0.239, poor: 0.158 }, max.grossMargin, 'higher'), state: 'ok' }), 'excellent');
  // between good and excellent the word stays "good" (OLLI's ROA 8.1% against an excellent point of 8.4%: 3.77 of 3.83)
  const roa = { ...scoreRatio(0.0814, { excellent: 0.0842, good: 0.0537, fair: 0.0193, poor: -0.0192 }, max.roa, 'higher'), state: 'ok' };
  assert.equal(roa.score, 3.77);
  assert.equal(bandFor('roa', roa), 'good');
  // a rule's 60% (defined-zero debt with interest, debt against cash) is "fair", not "poor": 6.92 of 11.5377
  assert.equal(bandFor('debtToEBITDA', { value: 0, score: Math.round(0.6 * 11.537713903743319 * 100) / 100, maxPoints: 11.537713903743319, state: 'defined zero' }), 'fair');
  // every share of every maximum used: the word never contradicts the points shown (rounded to the cent)
  for (const m of [...Object.values(max), 11.85, 9.48, 5.925, 4.74, 11.537713903743319, 5.495973262032087, 1.8287994652406419, 0.9191871657754012, 2.296]) {
    for (let i = 0; i <= 1000; i++) {
      const score = Math.round(i / 1000 * m * 100) / 100, word = bandFor('roa', { value: 1, score, maxPoints: m, state: 'ok' });
      const shown = (x) => Math.round(x * m * 100) / 100;
      const want = score >= shown(1) ? 'excellent' : score >= shown(0.82) ? 'good' : score >= shown(0.6) ? 'fair' : score >= shown(0.35) ? 'poor' : pastPoorLabel(score, m);
      assert.equal(word, want, `${score} of ${m}`);
      if (Math.abs(score - shown(1)) < 1e-9) assert.equal(word, 'excellent', `full points read excellent: ${score} of ${m}`);
    }
  }
});

test('where the value sits, next to the points (owner, 2026-10-25): the zone between two benchmarks, not the lower one\'s word', () => {
  const b = { excellent: 2.0, good: 1.5, fair: 1.2, poor: 1.0 };
  const at = (v) => bandPlace('liquidityCoverage', { ...scoreRatio(v, b, 10, 'higher'), state: 'ok' });
  assert.equal(at(2.5), 'at or beyond excellent');
  assert.equal(at(2.0), 'at or beyond excellent');
  assert.equal(at(1.95), 'between good and excellent');   // 98% of the points: "good" read as if it were the good point
  assert.equal(at(1.5), 'at good');
  assert.equal(at(1.35), 'between fair and good');
  assert.equal(at(1.2), 'at fair');
  assert.equal(at(1.1), 'between poor and fair');   // 47.5%: "poor" alone
  assert.equal(at(1.0), 'at poor');
  assert.equal(at(0.9), 'past poor');
  assert.equal(at(0.5), 'past poor');
  const low = { excellent: 1.5, good: 2.5, fair: 3.5, poor: 4.5 };
  assert.equal(bandPlace('debtToEBITDA', { ...scoreRatio(4.0, low, 8, 'lower'), state: 'ok' }), 'between poor and fair');
  assert.equal(bandPlace('roe', { state: 'missing', score: 0, maxPoints: 1 }), 'missing');
  assert.equal(bandPlace('roe', { state: 'not applicable', score: 0, maxPoints: 1 }), 'n/a');
  // the same words as About's Band words
  for (const w of Object.values(BAND_PLACE)) assert.ok(w in ABOUT_BAND_WORDS, w);
});

test('operating leases not in the filing (owner, 2026-10-25): debt to EBITDA and FCF to debt say so in every industry (revision 101), in neutral words (owner, 2026-10-25)', () => {
  const fin = (sic, lease) => { const f = richCompany(); return { ...f, profile: { ...f.profile, sic }, balance: { ...f.balance, operatingLeaseLiabilities: lease } }; };
  const sc = (f, g) => calculateFullScore(structuredClone(f), g);
  const none = fin('5331', null), s0 = sc(none, 'Retail');
  assert.deepEqual(['debtToEBITDA', 'fcfToDebt', 'roe'].map((k) => leaseNotFiled(s0, none, k)), ['not filed', 'not filed', false]);
  const filed = fin('5331', 14.3e9);
  assert.equal(leaseNotFiled(sc(filed, 'Retail'), filed, 'debtToEBITDA'), false, 'counted');
  const zero = fin('5331', 0);
  assert.equal(leaseNotFiled(sc(zero, 'Retail'), zero, 'debtToEBITDA'), false, 'filed as zero');
  const tech = fin('7372', null);
  assert.equal(leaseNotFiled(sc(tech, 'Technology'), tech, 'debtToEBITDA'), 'not filed', 'revision 101: the rule applies in every industry');
  const truck = fin('4213', null);
  assert.equal(leaseNotFiled(sc(truck, 'Industrials'), truck, 'fcfToDebt'), 'not filed', 'transport by SIC in another group');
  // entries behind the score shown (owner, 2026-10-25): a lease-type entry hides the note; any other debt entry keeps it,
  // with "unless the debt you entered includes them"
  const leaseEntry = { field: 'balance.additionalDebt', type: 'supplierFinance', sitsIn: 'other', amount: 2e9, dueWithin12Months: 3e8, from: 'lease' };
  const otherEntry = { field: 'balance.additionalDebt', type: 'other', amount: 1e9, dueWithin12Months: 1e9, funds: 'equity' };
  const obligation = { field: 'obligations.next12Months', type: 'purchase', amount: 1e8 };
  assert.equal(leaseNotFiled(s0, none, 'debtToEBITDA', [leaseEntry]), false, 'a lease-type entry hides it');
  assert.equal(leaseNotFiled(s0, none, 'fcfToDebt', [otherEntry, leaseEntry]), false, 'a lease-type entry among others hides it');
  assert.equal(leaseNotFiled(s0, none, 'debtToEBITDA', [otherEntry]), 'unless', 'another debt entry keeps it');
  assert.equal(leaseNotFiled(s0, none, 'debtToEBITDA', [obligation]), 'not filed', 'a 12-month obligation is not debt');
  assert.equal(leaseNotFiled(s0, none, 'debtToEBITDA', [{ field: 'balance.additionalDebt', type: 'guaranteeExposure', amount: 5e8 }]), 'not filed', 'a guarantee\'s exposure is not in the ratios');
  assert.ok(isLeaseDebtEntry(leaseEntry) && !isLeaseDebtEntry(otherEntry));
  assert.equal(`${LEASE_NOT_FILED_TEXT.before}${LEASE_NOT_FILED_TEXT.link}${LEASE_NOT_FILED_TEXT.unless}`, 'No operating lease liability in the filing, so none is counted as debt. If the company has leases, add them on the Adjustments tab, unless the debt you entered includes them.');
  const old = { ...none, source: 'SEC', sources: { linesVersion: 1 }, balance: { ...none.balance } };
  delete old.balance.operatingLeaseLiabilities;
  assert.equal(leaseNotFiled(sc(old, 'Retail'), old, 'debtToEBITDA'), false, 'read before the lease line existed: "Read the 10-K again" instead');
  const now = { ...none, source: 'SEC', sources: { linesVersion: 4 } };
  assert.equal(leaseNotFiled(sc(now, 'Retail'), now, 'debtToEBITDA'), 'not filed', 'read with the lease line, none filed');
  assert.equal(`${LEASE_NOT_FILED_TEXT.before}${LEASE_NOT_FILED_TEXT.link}${LEASE_NOT_FILED_TEXT.after}`, 'No operating lease liability in the filing, so none is counted as debt. If the company has leases, add them on the Adjustments tab.');
});

test('the Financial summary\'s debt sentence follows the lease rule (owner, 2026-10-22, must-fix: WMT read "operating leases are excluded")', () => {
  const fin = (sic, lease) => { const f = richCompany(); return { ...f, profile: { ...f.profile, sic }, balance: { ...f.balance, operatingLeaseLiabilities: lease } }; };
  // retail with a lease line: counted, with the amount (from the score's own rule effect)
  const retail = fin('5331', 14.3e9);
  const s = calculateFullScore(structuredClone(retail), 'Retail');
  assert.equal(s.ruleEffects.leasesInDebt.lease, 14.3e9);
  assert.equal(debtSentence(s, retail, 'Retail'), 'Total debt includes finance leases, not operating leases. The operating lease liability ($14,300M) is added to debt in debt to EBITDA and free cash flow to debt.');
  // retail with no lease line: the rule applies, nothing counted
  const none = fin('5331', null);
  assert.match(debtSentence(calculateFullScore(structuredClone(none), 'Retail'), none, 'Retail'), /none is counted on this 10-K\.$/);
  // transport by SIC in another group (trucking, SIC 4213, on Industrials)
  const truck = fin('4213', 2e9);
  assert.match(debtSentence(calculateFullScore(structuredClone(truck), 'Industrials'), truck, 'Industrials'), /\(\$2,000M\) is added to debt/);
  // revision 101: every industry counts it (technology too)
  const tech = fin('7372', 5e9);
  assert.match(debtSentence(calculateFullScore(structuredClone(tech), 'Technology'), tech, 'Technology'), /\(\$5,000M\) is added to debt/);
});

test('interim benchmarks: unmapped services say they are scored on interim benchmarks, never naming a band group; mapped industries say nothing', () => {
  const st = (sic) => ({ profile: classifyFromSic(sic) });
  // revision 19: business services and wholesale have business-model bands from data, no interim note
  assert.equal(interimBandsNote(st(7363), 'BusinessServices'), null);
  assert.equal(interimBandsNote(st(5045), 'Industrials_Wholesale'), null);
  assert.equal(interimBandsNote(st(7830), 'Manufacturing'), 'Scored on interim benchmarks (no benchmarks yet for this industry: Services)');
  for (const sic of [7372, 8062, 3571, 5651]) assert.equal(interimBandsNote(st(sic), 'Technology'), null, `SIC ${sic}`);
  // any fallback: a placeholder sector (SIC 6411 -> Financial Services) or no sector at all
  assert.match(interimBandsNote(st(6411), 'Manufacturing'), /^Scored on interim benchmarks \(no benchmarks yet for this industry/);
  assert.match(interimBandsNote({ profile: { sector: null, industry: null, sicDescription: 'Services-Personal Services', classification: {} } }, 'Manufacturing'), /Services-Personal Services\)$/);
});

test('the benchmarks line (owner, 2026-10-28): a company placed in a sub-sector shows none, its benchmarks are its sub-sector\'s; no band group is ever named, for every SEC SIC code', () => {
  const quiet = (f) => { const l = console.log; console.log = () => {}; try { return f(); } finally { console.log = l; } };
  const open = (sic) => {
    const f = richCompany(); f.profile = { ...f.profile, ...classify(null, sic), sic: String(sic) };
    if (refusalOf(f.profile)) return null;
    const g = industryOf(f.profile);
    return { f, g, s: quiet(() => calculateFullScore(structuredClone(f), g)) };
  };
  const codes = JSON.parse(fs.readFileSync(new URL('../../scripts/refs/codes/sec-sic-codes.json', import.meta.url), 'utf8')).codes.map((c) => c[0]);
  let checked = 0;
  for (const sic of codes) {
    const o = open(sic); if (!o) continue;
    const now = benchmarksNote(o.f, o.g, o.s);
    if (SUBSECTORS[o.s.bandSubsector ?? o.f.profile?.subsector?.id]) assert.equal(now, null, `SIC ${sic}: placed in a sub-sector`);
    if (now) assert.doesNotMatch(now, new RegExp(`${o.g}|${groupShortName(o.g)} group|\\bbands?\\b`), `SIC ${sic}: ${now}`);
    checked++;
  }
  assert.ok(checked > 400);
  // a company with no sub-sector keeps the interim line; with one, none
  const g = { profile: { sector: null, industry: null, classification: { interim: { industry: 'Services' } } } };
  assert.equal(benchmarksNote(g, 'Manufacturing', { bandSubsector: null }), 'Scored on interim benchmarks (no benchmarks yet for this industry: Services)');
  assert.equal(benchmarksNote({ ...g, profile: { ...g.profile, subsector: { id: 'G1' } } }, 'Manufacturing', { bandSubsector: null }), null);
});

test('a refusal has its own heading; "No statements, no score" only where no statements could be read (owner, 2026-10-24)', () => {
  for (const code of REFUSAL_CODES) assert.equal(errorTitleOf('TRV', code), 'Not scored: TRV');
  for (const code of ['unknown-ticker', 'no-10k', 'foreign-filer', 'non-usd', 'missing-required', 'fetch-failed', 'sec-busy']) assert.equal(errorTitleOf('TRV', code), 'No statements, no score for TRV');
  assert.equal(errorTitleOf('', 'bank'), 'Nothing to score');
});

console.log('\nthe Score tab headline (owner, 2026-10-27): the calculator test, the drivers, the limits, coverage in months');
// every recorded gold-set 10-K (scored offline), every batch fixture and the rich company
const quiet = (fn) => { const l = console.log, w = console.warn; console.log = console.warn = () => {}; try { return fn(); } finally { console.log = l; console.warn = w; } };
const CALC = [...Object.entries(BATCH_FIXTURES).map(([k, f]) => [k, f, null]), ['rich', richCompany(), null]];
for (const dir of ['gold', 'gold-extended']) {
  const D = new URL(`../../statements/fixtures/${dir}/`, import.meta.url);
  for (const file of fs.readdirSync(D).filter((x) => x.endsWith('.json')).sort()) {
    const g = JSON.parse(fs.readFileSync(new URL(file, D), 'utf8'));
    try { const st = quiet(() => fromCompanyFacts(g.companyfacts, { submissions: g.submissions, ticker: g.ticker, fetchedAt: '2026-10-12T00:00:00.000Z', faceTags: g.faceTags || null })); CALC.push([g.ticker, st, st]); } catch { /* refused on the SEC path */ }
  }
}
const scoreOf = (f) => quiet(() => calculateFullScore(structuredClone(f), f.profile?.subsector ? industryOf(f.profile) : detectIndustry(f.profile.sector, f.profile.industry)));
test('the calculator test: the category points shown (two decimals) add up, times industry risk and rounded, to the score before the limits, and the limits give the score', () => {
  let n = 0;
  for (const [name, f] of CALC) {
    const s = scoreOf(f), a = scoreArithmetic(s);
    assert.ok(a.exact, `${name}: ${a.categories.map((c) => c.points).join(' + ')} = ${a.sum} x ${a.multiplier} -> ${a.beforeLimits}, total ${s.total}`);
    assert.equal(a.sum, Math.round(a.categories.reduce((t, c) => t + c.points * 100, 0)) / 100);
    n++;
  }
  assert.ok(n > 80, `${n} companies`);
});
test('each driver checks by hand: points lost = its maximum - its points, and a category\'s items add up to its points', () => {
  for (const [name, f, fin] of CALC) {
    const s = scoreOf(f), items = pointsLost(s);
    for (const d of items) assert.ok(Math.abs(d.lost - Math.round((d.max - d.earned) * 100) / 100) < 0.011, `${name} ${d.key}`);
    for (const [cat, c] of Object.entries(s.categories)) {
      if (c.capped) continue;
      const sum = items.filter((d) => d.category === cat).reduce((t, d) => t + d.earned, 0);
      assert.ok(Math.abs(sum - c.cappedPoints) < 0.06, `${name} ${cat}: items ${sum.toFixed(2)} against ${c.cappedPoints.toFixed(2)}`);
    }
    const drv = scoreDrivers(s, fin), ratios = drv.filter((d) => d.kind === 'ratio');
    assert.ok(ratios.length <= 3);
    const top = [...items].filter((d) => d.lost >= 0.005).sort((a, b) => b.lost - a.lost).slice(0, 3).map((d) => d.lost);
    assert.deepEqual(ratios.map((d) => d.lost), top, name);
    // a binding limit comes first, then the ratios
    const firstRatio = drv.findIndex((d) => d.kind === 'ratio');
    assert.ok(firstRatio === -1 || drv.slice(firstRatio).every((d) => d.kind === 'ratio'), name);
    for (const d of ratios) assert.match(d.text, /^Lost \d+(\.\d+)? points? on /, d.text);
  }
});
test('a driver names the value and the benchmark it missed', () => {
  const lev = CALC.find(([, f]) => { const s = scoreOf(f); return scoreDrivers(s).some((d) => d.key === 'debtToEBITDA' && /, past .* point of /.test(d.text)); });
  assert.ok(lev, 'a debt to EBITDA driver past a benchmark');
  const d = scoreDrivers(scoreOf(lev[1])).find((x) => x.key === 'debtToEBITDA');
  assert.match(d.text, /^Lost [\d.]+ points on debt to EBITDA of [\d.-]+x, past (the industry's|.+'s?) (good|fair|poor) point of [\d.]+x/);
});
test('score limits: every cap and ceiling once, the binding ones marked; a binding limit leads the drivers', () => {
  assert.deepEqual(SCORE_LIMITS.map((l) => l.id), ['distress', 'negativeEquity', 'goingConcern', 'profit85', 'profit70', 'stale', 'leverage', 'bankruptcy', 'paymentDefault']);
  let bound = 0;
  for (const [name, f] of CALC) {
    const s = scoreOf(f), b = bindingLimits(s), list = scoreLimits(s);
    assert.equal(list.length, SCORE_LIMITS.length);
    for (const l of b) assert.ok(list.find((x) => x.id === l.id)?.applied, `${name} ${l.id}`);
    if (b.length) { bound++; assert.equal(scoreDrivers(s)[0].kind, 'limit'); assert.match(scoreDrivers(s)[0].text, /^Held to \d+ by .+ \(from \d+\)$/); }
    for (const l of list) assert.doesNotMatch(`${l.name} ${l.condition} ${l.max}`, /\{\w+\}/);
  }
  assert.ok(bound > 10, `${bound} companies held by a limit`);
});
test('12-month coverage in months: 12 x the coverage, rounded; capped in the wording at the maximum', () => {
  const mk = (v) => ({ scores: { liquidityCoverage: { value: v } } });
  assert.equal(coverageMonths(mk(1.25)).months, 15);
  assert.match(coverageMonths(mk(1.25)).text, /^covers about 15 months of short-term debt, capital spending and half of dividends \(1\.25x\)$/);
  assert.equal(coverageMonths(mk(0.43)).months, 5);
  assert.ok(coverageMonths(mk(40)).over && coverageMonths(mk(40)).months === COVERAGE_MONTHS_MAX);
  assert.equal(coverageMonths(mk(Infinity)), null);
  assert.equal(coverageMonths(mk(null)), null);
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
