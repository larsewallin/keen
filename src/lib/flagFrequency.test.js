// External review round 2, A1: a high flag's own frequency replaces the score range's next to the label.
import assert from 'node:assert/strict';
import { highFlagsOf, flagFrequencyView, FLAG_NAMES } from './flagFrequency.js';
import { FLAG_RATES } from '../content/flagRates.js';
import { LABEL_RATES } from '../content/labelRates.js';

let passed = 0, failed = 0;
const out = (s) => process.stdout.write(s);
function test(name, fn) { try { fn(); passed++; out(`  ✓ ${name}\n`); } catch (e) { failed++; out(`  ✗ ${name}\n      ${e.message}\n`); } }
out('\nhigh-flag frequencies\n');
const f = (rule, title) => ({ level: 'high', rule, title });
test('measured for the current scoring revision (re-run scripts/lookback/flag-rates.mjs after a revision)', () => {
  assert.equal(FLAG_RATES.scoringRevision, LABEL_RATES.scoringRevision);
  for (const k of Object.keys(FLAG_NAMES)) for (const h of ['h12', 'h24']) { const r = FLAG_RATES.flags[k][h]; assert.ok(r.of > 0 && r.lo <= r.rate && r.rate <= r.hi, `${k} ${h}`); }
});
test('no high flag: the range frequency stays (null)', () => {
  assert.equal(flagFrequencyView(highFlagsOf([{ level: 'medium', rule: 'Leverage', title: 'x' }])), null);
});
test('a going-concern doubt: its own frequency with the interval, at 12 and 24 months', () => {
  const v = flagFrequencyView(highFlagsOf([f('Going-concern doubt', 'Going-concern doubt stated in the 10-K')]));
  assert.equal(v.key, 'goingConcern'); assert.match(v.text, /^Going-concern doubt: [\d.]+% \[[\d.]+%, [\d.]+%\] of 10-Ks with this flag had a hard event within 12 months, [\d.]+% \[/);
});
test('several: the highest 12-month frequency, the others counted; an 8-K 2.04 in the window counts', () => {
  const v = flagFrequencyView(highFlagsOf([f('Distress cap', 'Distress cap applied: score at most 25'), f('Data check', 'Data check failed: x')], { rows: [{ key: 'triggeringEvent', inWindow: [{}] }] }));
  const top = ['distressCap', 'dataCheckFailed', 'triggeringEvent'].sort((a, b) => FLAG_RATES.flags[b].h12.rate - FLAG_RATES.flags[a].h12.rate)[0];
  assert.equal(v.key, top); assert.equal(v.others, 2);
});
test('a high flag that is not measured (EBITDA at or below zero): no frequency', () => {
  assert.deepEqual(flagFrequencyView(highFlagsOf([f('EBITDA <= 0', 'EBITDA at or below zero')])), { none: true });
});
out(`\n${passed} passed, ${failed} failed\n`);
if (failed) process.exit(1);
