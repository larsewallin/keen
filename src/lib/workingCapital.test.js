// The working-capital panel (owner, 2026-10-26; docs/outside-review-step0-2026-10.md, item A): information only, outside the
// statements fingerprint, never a score change; the earlier years from the earlier 10-Ks, "Read the 10-K again" for a file
// read before them; the peer rows generated from the look-back; the points that rest on an approximate operating income.
import assert from 'node:assert/strict';
import { daysOf, percentileOf, percentileText, peerRowOf, workingCapitalPanel, WC_WORDING } from './workingCapital.js';
import { approxOperatingIncomePoints, approxPointsText } from './scoreView.js';
import { WC_PEERS, WC_PERCENTILES, WC_PEERS_SOURCE } from '../content/workingCapitalPeers.js';
import { dataFingerprint } from './fileContract.js';
import { calculateFullScore } from '../../scoring-engine/index.js';
import { LINES_VERSION, linesNotRead } from '../../statements/canonical.js';
import { BANDS_METHOD } from '../../scoring-engine/bandsMethod.js';

let passed = 0, failed = 0;
const out = (s) => process.stdout.write(s);
function test(name, fn) { try { fn(); passed++; out(`  ✓ ${name}\n`); } catch (e) { failed++; out(`  ✗ ${name}\n      ${e.message}\n`); } }
out('\nworking-capital panel\n');

// a synthetic manufacturer in M1 (a sub-sector with a peer row for all three days)
const base = () => ({
  source: 'SEC', ticker: 'TEST', period: { end: '2025-12-31', fiscalYear: 2025, accession: 'a3' },
  profile: { sic: '3560', subsector: { id: 'M1' } },
  income: { revenue: 1000, costOfRevenue: 600, operatingIncome: 80, interestExpense: 10, netIncome: 50, incomeBeforeTax: 70 },
  balance: { cashAndCashEquivalents: 100, netReceivables: 200, inventory: 150, totalCurrentAssets: 500, totalAssets: 1200, accountPayables: 120, totalCurrentLiabilities: 300, totalLiabilities: 700, totalStockholdersEquity: 500, totalDebt: 300, shortTermDebt: 50, longTermDebt: 250, retainedEarnings: 200 },
  cashFlow: { operatingCashFlow: 90, capitalExpenditure: -30, freeCashFlow: 60, depreciationAndAmortization: 40, netDividendsPaid: -10 },
  history: [{ periodEnd: '2024-12-31', accession: 'a2', operatingIncome: 70, operatingCashFlow: 80, revenue: 900 }, { periodEnd: '2023-12-31', accession: 'a1', operatingIncome: 60, operatingCashFlow: 70, revenue: 800 }],
  sources: { linesVersion: LINES_VERSION, fields: {}, origin: {} }
});
const withWc = () => ({ ...base(), workingCapitalHistory: [
  { periodEnd: '2024-12-31', accession: 'a2', revenue: 900, costOfRevenue: 540, receivables: 150, inventory: 140, payables: 90 },
  { periodEnd: '2023-12-31', accession: 'a1', revenue: 800, costOfRevenue: 480, receivables: 100, inventory: 130, payables: 70 }] });

test('the peer rows: generated from a pinned look-back run, percentiles ordered, every row with 30 companies or more', () => {
  assert.ok(WC_PEERS_SOURCE.run && WC_PEERS_SOURCE.data && WC_PEERS_SOURCE.commit);
  for (const scope of ['subsectors', 'groups']) for (const [id, row] of Object.entries(WC_PEERS[scope])) for (const k of ['dso', 'dio', 'dpo']) {
    if (!row[k].p) { assert.ok(row[k].n < BANDS_METHOD.minCompanies, `${id} ${k}`); continue; }
    assert.ok(row[k].n >= BANDS_METHOD.minCompanies, `${id} ${k}`);
    assert.equal(row[k].p.length, WC_PERCENTILES.length);
    for (let i = 1; i < row[k].p.length; i++) assert.ok(row[k].p[i] >= row[k].p[i - 1], `${id} ${k} ordered`);
  }
});
test('days: DIO and DPO not applicable without cost of revenue, DIO without inventory (the owner\'s rule)', () => {
  assert.equal(Math.round(daysOf({ revenue: 365, receivables: 100, costOfRevenue: 365, inventory: 50, payables: 30 }).dso.value), 100);
  const noCost = daysOf({ revenue: 365, receivables: 100, costOfRevenue: null, inventory: 50, payables: 30 });
  assert.equal(noCost.dio.state, 'not applicable'); assert.equal(noCost.dpo.state, 'not applicable');
  assert.equal(daysOf({ revenue: 365, receivables: 100, costOfRevenue: 365, inventory: null, payables: 30 }).dio.state, 'not applicable');
  assert.equal(daysOf({ revenue: 365, receivables: null, costOfRevenue: 365, inventory: 10, payables: 30 }).dso.state, 'missing');
});
test('percentiles: interpolated, with the ends named', () => {
  const p = WC_PERCENTILES.map((x) => x);   // a row equal to its percentiles
  assert.deepEqual(percentileOf(50, p), { at: 50 });
  assert.deepEqual(percentileOf(62.5, p), { at: 63 });
  assert.equal(percentileText(percentileOf(1, p)), 'below the 5th percentile');
  assert.equal(percentileText(percentileOf(99, p)), 'above the 95th percentile');
});
test('the sub-sector\'s row, else the band group\'s', () => {
  const sub = Object.entries(WC_PEERS.subsectors).find(([, r]) => r.dso.p)[0];
  assert.equal(peerRowOf('dso', sub, null).scope, 'sub-sector');
  const g = Object.entries(WC_PEERS.groups).find(([, r]) => r.dso.p)[0];
  assert.equal(peerRowOf('dso', 'no-such-subsector', g).scope, 'group');
  assert.equal(peerRowOf('dso', null, null), null);
});
test('three years from the earlier 10-Ks; the latest year is the score\'s own component', () => {
  const st = withWc(), score = calculateFullScore(structuredClone(st), 'Manufacturing');
  const p = workingCapitalPanel(st, score);
  assert.deepEqual(p.years, ['2025-12-31', '2024-12-31', '2023-12-31']);
  const dso = p.rows.find((r) => r.key === 'dso');
  assert.equal(dso.values[0].value, score.information.cashConversionCycle.components.dso.value);
  assert.equal(Math.round(dso.values[1].value), Math.round((150 / 900) * 365));
  assert.deepEqual({ years: dso.change.years, change: Math.round(dso.change.change) }, { years: 2, change: Math.round((200 / 1000) * 365 - (100 / 800) * 365) });
  assert.equal(p.readAgain, false);
});
test('a sentence only outside the middle half of the peers, neutral, with a change of 10 days or more', () => {
  const p = workingCapitalPanel(withWc(), calculateFullScore(structuredClone(withWc()), 'Manufacturing'));
  for (const s of p.sentences) assert.match(s, /^(Collects|Holds|Pays) .* (sub-sector|industry group) \((below the |above the )?\d+(st|nd|rd|th) percentile(, (up|down) \d+ days in (two years|a year))?\)\.$/);
  for (const r of p.rows.filter((x) => x.percentile?.at != null && x.percentile.at >= WC_WORDING.below && x.percentile.at <= WC_WORDING.above)) assert.ok(!p.sentences.some((s) => s.startsWith(r.above) || s.startsWith(r.below)), r.key);
  for (const s of p.sentences) assert.doesNotMatch(s, /risk|warning|stretched|concern/i);
});
test('a saved file read before the earlier years\' lines: "Read the 10-K again", the prior year\'s DSO from the comparative balance sheet', () => {
  const st = { ...base(), sources: { linesVersion: 4, fields: {}, origin: {} }, prior: { periodEnd: '2024-12-31', balance: { netReceivables: 150 } } };
  const p = workingCapitalPanel(st, calculateFullScore(structuredClone(st), 'Manufacturing'));
  assert.equal(p.readAgain, true);
  assert.deepEqual(p.years, ['2025-12-31', '2024-12-31']);
  assert.equal(Math.round(p.rows[0].values[1].value), Math.round((150 / 900) * 365));
  assert.equal(p.rows[1].values[1].state, 'not read');
  assert.deepEqual(linesNotRead(st), [], 'no score flag: the lines are display only');
});
test('outside the statements fingerprint, and no score change', () => {
  const a = base(), b = withWc();
  assert.equal(dataFingerprint(a), dataFingerprint(b));
  assert.equal(calculateFullScore(structuredClone(a), 'Manufacturing').total, calculateFullScore(structuredClone(b), 'Manufacturing').total);
});
test('the points that rest on an approximate operating income (item D): the ratios read from it, none when it is filed', () => {
  const st = base();
  st.sources.fields['income.operatingIncome'] = 'approximate: pre-tax income + interest expense (includes non-operating items)';
  const score = calculateFullScore(structuredClone(st), 'Manufacturing');
  const ap = approxOperatingIncomePoints(score, st);
  assert.ok(ap && ap.points > 0, 'points');
  assert.ok(ap.ratios.includes('ebitdaToInterest') && ap.ratios.includes('debtToEBITDA'), ap.ratios.join());   // revision 115: the operating margin is information
  assert.match(approxPointsText(ap), /^; [\d.]+ of the score's points rest on it$/);
  assert.equal(approxOperatingIncomePoints(calculateFullScore(structuredClone(base()), 'Manufacturing'), base()), null);
});
out(`\n${passed} passed, ${failed} failed\n`);
if (failed) process.exit(1);
