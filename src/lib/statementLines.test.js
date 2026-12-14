// Tests for statementLines.js (Statements / Data sources presentation). Run: node src/lib/statementLines.test.js
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { CANONICAL_FIELDS } from '../../statements/canonical.js';
import { LINE_LABELS, lineInfo, edgarFilingUrl, appliedToFiling, blankLineText } from './statementLines.js';
import { calculateFullScore } from '../../scoring-engine/index.js';
import { richCompany } from '../../scoring-engine/fixtures/rich-company.js';

const out = process.stdout.write.bind(process.stdout);
let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; out(`  ✓ ${name}\n`); }
  catch (e) { failed++; out(`  ✗ ${name}\n      ${String(e.message).split('\n').slice(0, 4).join('\n      ')}\n`); }
}
const snap = JSON.parse(fs.readFileSync(new URL('../data/statementsSnapshot.json', import.meta.url), 'utf8')).companies;
const st = (t) => snap[t].statements;

out('\nstatement lines\n');
test('every canonical line has a label', () => {
  for (const [s, keys] of Object.entries(CANONICAL_FIELDS)) for (const k of keys) assert.ok(LINE_LABELS[s][k], `${s}.${k}`);
});
test('line kinds: filing tag, computed rule, approximate, exception, missing (guard), printed statement, absent', () => {
  assert.equal(lineInfo(st('MCD'), 'income', 'revenue').kind, 'filing');
  assert.equal(lineInfo(st('MCD'), 'balance', 'totalDebt').kind, 'computed');
  const xom = lineInfo(st('XOM'), 'income', 'operatingIncome');
  assert.equal(xom.kind, 'approximate'); assert.match(xom.origin, /^approximate: pre-tax income \+ interest expense/);
  assert.equal(lineInfo(st('CVX'), 'income', 'costOfRevenue').kind, 'exception');
  assert.equal(lineInfo(st('CVX'), 'income', 'costOfRevenue').origin.startsWith('exception:'), true);
  const vst = lineInfo(st('VST'), 'balance', 'inventory');   // revision 16: filed only per member, read from the printed balance sheet
  assert.equal(vst.kind, 'printed'); assert.match(vst.origin, /Materials and supplies/);
  assert.equal(lineInfo(st('WING'), 'balance', 'inventory').kind, 'missing');
  const neeCapex = lineInfo(st('NEE'), 'cashFlow', 'capitalExpenditure');   // 2026-10-15: read from its four printed lines (FACE_LINES)
  assert.equal(neeCapex.kind, 'exception'); assert.match(neeCapex.origin, /printed lines summed/);
  assert.equal(lineInfo(st('EHC'), 'income', 'operatingIncome').kind, 'derived');
});
test('the EDGAR filing link uses the registrant CIK and accession (XOM: the predecessor)', () => {
  assert.equal(edgarFilingUrl(st('MCD')), 'https://www.sec.gov/Archives/edgar/data/63908/000006390826000035/0000063908-26-000035-index.htm');
  assert.match(edgarFilingUrl(st('XOM')), /\/data\/34088\//);
  assert.equal(edgarFilingUrl({}), null);
});
test('applied to the filing: successor, classification, exceptions, guard, approximate', () => {
  const kinds = (t) => appliedToFiling(st(t)).map((a) => a.kind);
  assert.deepEqual(kinds('XOM').slice(0, 2), ['Successor registrant', 'Classification']);
  assert.ok(kinds('XOM').includes('Approximate line'));
  assert.ok(kinds('UNH').includes('Reviewed data exception'));
  assert.ok(kinds('WING').includes('Inventory guard'));   // GOOGL's last inventory tag (FY2022) is outside the two-filing look-back since revision 16
  assert.ok(kinds('NEE').includes('Printed statement line'));
  assert.deepEqual(kinds('AAPL'), ['Classification']);
});
test('a blank line says what was checked and what the Filed score did with it (owner, 2026-10-23)', () => {
  const quiet = (f) => { const l = console.log; console.log = () => {}; try { return f(); } finally { console.log = l; } };
  const sc = (over) => quiet(() => calculateFullScore(richCompany(over), 'Industrials'));
  const head = 'Not reported in this 10-K (no tagged or printed line found)';
  assert.equal(blankLineText(sc({ balance: { totalCurrentLiabilities: null } }), 'balance.totalCurrentLiabilities'), `${head}; operating cash flow ratio, current ratio, quick ratio missing: 0 points`);   // revision 115: working capital / assets is information
  assert.match(blankLineText(sc({ cashFlow: { netDividendsPaid: null } }), 'cashFlow.netDividendsPaid'), /; counted as 0 in 12-month liquidity coverage$/i);
  assert.match(blankLineText(sc({ income: { costOfRevenue: null } }), 'income.costOfRevenue'), /gross margin not applicable \(its points move to the category's other ratios\)/);
  assert.match(blankLineText(sc({ cashFlow: { capitalExpenditure: null } }), 'cashFlow.capitalExpenditure'), /worked out from other lines/);
  assert.equal(blankLineText(null, 'balance.inventory'), head);
  assert.equal(blankLineText(null, 'balance.inventory', { sec: false }), 'Not in the statements');
});
out(`\n${passed} passed, ${failed} failed\n`);
if (failed) process.exit(1);
