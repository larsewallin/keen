// External review round 2, A1: when a high flag holds, the label shows the flag's own measured frequency, not the score
// range's (the flagged group fails far more often than its scores' range). Measured flags: src/content/flagRates.js
// (scripts/lookback/flag-rates.mjs). Another high flag that is not measured (EBITDA at or below zero, a payment default
// entry, data checks that could not run) shows no frequency at all. With several, the highest 12-month frequency is shown.
import { FLAG_RATES } from '../content/flagRates.js';
import { ratePct } from '../content/scoreLabels.js';

export const FLAG_NAMES = Object.freeze({
  goingConcern: 'Going-concern doubt', triggeringEvent: 'Debt acceleration (8-K item 2.04)', negativeEquityCap: 'Negative equity with large losses',
  dataCheckFailed: 'Data check failed', distressCap: 'Distress cap'
});

// flags: flagsFor(...) output; signals: the file's SEC signals ({ rows: [{ key, inWindow }] })
export function highFlagsOf(flags = [], signals = null) {
  const keys = [];
  const has = (rule, title) => flags.some((f) => f.level === 'high' && f.rule === rule && (!title || title.test(f.title)));
  if (has('Going-concern doubt')) keys.push('goingConcern');
  if ((signals?.rows || []).some((r) => r.key === 'triggeringEvent' && r.inWindow?.length)) keys.push('triggeringEvent');
  if (has('Negative equity cap')) keys.push('negativeEquityCap');
  if (has('Data check', /^Data check failed/)) keys.push('dataCheckFailed');
  if (has('Distress cap', /^Distress cap applied/)) keys.push('distressCap');
  const unmeasured = flags.some((f) => f.level === 'high' && !['Going-concern doubt', 'Negative equity cap', 'Data check', 'Distress cap'].includes(f.rule))
    || has('Data check', /could not run/);
  return { keys, unmeasured };
}

// What the label shows: null (no high flag: the range's frequency), { none: true } (a high flag, not measured), or the
// flag's frequency with its interval.
export function flagFrequencyView({ keys, unmeasured }) {
  const measured = keys.map((k) => ({ k, r: FLAG_RATES.flags[k] })).filter((x) => x.r);
  if (!measured.length) return unmeasured ? { none: true } : null;
  const { k, r } = measured.sort((a, b) => b.r.h12.rate - a.r.h12.rate)[0];
  const iv = (h) => `${ratePct(h.rate)} [${ratePct(h.lo)}, ${ratePct(h.hi)}]`;
  return { key: k, name: FLAG_NAMES[k], others: measured.length - 1,
    text: `${FLAG_NAMES[k]}: ${iv(r.h12)} of 10-Ks with this flag had a hard event within 12 months, ${iv(r.h24)} within 24 months.` };
}
