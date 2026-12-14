// The tagged undrawn credit lines (owner, 2026-10-26): read from the XBRL instance with dimensions, the total not its parts,
// less commercial paper, scale errors not shown; a prompt only, outside the fingerprint and the score.
import assert from 'node:assert/strict';
import { undrawnFromInstance, instanceFileOf, CREDIT_LINE_RULES } from './creditLines.js';
import { dataFingerprint } from '../src/lib/fileContract.js';
import { calculateFullScore } from '../scoring-engine/index.js';

let passed = 0, failed = 0;
const out = (s) => process.stdout.write(s);
function test(name, fn) { try { fn(); passed++; out(`  ✓ ${name}\n`); } catch (e) { failed++; out(`  ✗ ${name}\n      ${e.message}\n`); } }
out('\ntagged undrawn credit lines\n');

const ctx = (id, date, dims = []) => `<xbrli:context id="${id}"><xbrli:entity><xbrli:identifier scheme="http://www.sec.gov/CIK">0000000001</xbrli:identifier>${dims.length ? `<xbrli:segment>${dims.map(([d, m]) => `<xbrldi:explicitMember dimension="${d}">${m}</xbrldi:explicitMember>`).join('')}</xbrli:segment>` : ''}</xbrli:entity><xbrli:period><xbrli:instant>${date}</xbrli:instant></xbrli:period></xbrli:context>`;
const fact = (el, c, v) => `<us-gaap:${el} contextRef="${c}" unitRef="usd" decimals="-6">${v}</us-gaap:${el}>`;
const doc = (...parts) => `<?xml version="1.0"?><xbrli:xbrl>${parts.join('\n')}</xbrli:xbrl>`;
const END = '2026-01-31', T = CREDIT_LINE_RULES.tag;
// Walmart's shape: the domestic lines' total, and the two facilities under it
const wmt = doc(
  ctx('tot', END, [['us-gaap:CreditFacilityAxis', 'us-gaap:DomesticLineOfCreditMember']]),
  ctx('f5', END, [['us-gaap:CreditFacilityAxis', 'us-gaap:DomesticLineOfCreditMember'], ['us-gaap:DebtInstrumentAxis', 'wmt:FiveYearCreditFacilityMember']]),
  ctx('f10', END, [['us-gaap:CreditFacilityAxis', 'us-gaap:DomesticLineOfCreditMember'], ['us-gaap:DebtInstrumentAxis', 'us-gaap:RevolvingCreditFacilityMember']]),
  ctx('prior', '2025-01-31', [['us-gaap:CreditFacilityAxis', 'us-gaap:DomesticLineOfCreditMember']]),
  fact(T, 'tot', 15e9), fact(T, 'f5', 5e9), fact(T, 'f10', 10e9), fact(T, 'prior', 14e9));

test('the total, not its parts: Walmart-shaped facts read $15.0B, the year-end only', () => {
  const r = undrawnFromInstance(wmt, { end: END, totalAssets: 280e9, revenue: 700e9 });
  assert.equal(r.value, 15e9); assert.equal(r.facilities, 1);
});
test('two facilities at the same level are summed; commercial paper outstanding is netted', () => {
  const x = doc(ctx('a', END, [['us-gaap:DebtInstrumentAxis', 'x:AMember']]), ctx('b', END, [['us-gaap:DebtInstrumentAxis', 'x:BMember']]), ctx('n', END),
    fact(T, 'a', 3e9), fact(T, 'b', 1e9), fact('CommercialPaper', 'n', 0.8e9));
  const r = undrawnFromInstance(x, { end: END, totalAssets: 50e9, revenue: 25e9 });
  assert.equal(r.remaining, 4e9); assert.equal(r.commercialPaper, 0.8e9); assert.equal(r.value, 3.2e9);
});
test('not shown: untagged, above half of total assets, above twice revenue, all backing commercial paper', () => {
  assert.equal(undrawnFromInstance(doc(ctx('n', END)), { end: END }).why, 'not tagged');
  const big = doc(ctx('n', END), fact(T, 'n', 60e9));
  assert.equal(undrawnFromInstance(big, { end: END, totalAssets: 100e9, revenue: 100e9 }).why, 'above half of total assets');
  assert.equal(undrawnFromInstance(big, { end: END, totalAssets: 1e12, revenue: 20e9 }).why, 'above twice revenue');
  const cp = doc(ctx('n', END), fact(T, 'n', 2e9), fact('CommercialPaper', 'n', 2e9));
  assert.equal(undrawnFromInstance(cp, { end: END, totalAssets: 50e9, revenue: 50e9 }).why, 'all backing commercial paper');
});
test('the instance file from the filing index: the inline-XBRL instance, never a linkbase', () => {
  assert.equal(instanceFileOf({ directory: { item: [{ name: 'FilingSummary.xml' }, { name: 'wmt-20260131_cal.xml' }, { name: 'wmt-20260131_htm.xml' }] } }), 'wmt-20260131_htm.xml');
  assert.equal(instanceFileOf({ directory: { item: [{ name: 'FilingSummary.xml' }, { name: 'x_lab.xml' }] } }), null);
});
test('a prompt only: outside the fingerprint, and the score never reads it', () => {
  const st = { source: 'SEC', ticker: 'T', period: { end: END }, profile: { sic: '5331' }, income: { revenue: 1000, operatingIncome: 50, netIncome: 30, costOfRevenue: 700, interestExpense: 5 },
    balance: { cashAndCashEquivalents: 20, totalCurrentAssets: 200, totalAssets: 600, totalCurrentLiabilities: 250, totalLiabilities: 400, totalStockholdersEquity: 200, totalDebt: 100, shortTermDebt: 30, longTermDebt: 70, retainedEarnings: 100 },
    cashFlow: { operatingCashFlow: 60, capitalExpenditure: -40, freeCashFlow: 20, depreciationAndAmortization: 25, netDividendsPaid: -10 }, sources: { fields: {}, origin: {} } };
  const withLines = { ...structuredClone(st), creditLines: { value: 300, remaining: 300, commercialPaper: 0, facilities: 1 } };
  assert.equal(dataFingerprint(st), dataFingerprint(withLines));
  assert.equal(calculateFullScore(structuredClone(st), 'Retail').total, calculateFullScore(structuredClone(withLines), 'Retail').total);
});
out(`\n${passed} passed, ${failed} failed\n`);
if (failed) process.exit(1);
