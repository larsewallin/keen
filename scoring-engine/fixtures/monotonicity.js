// Shared helpers for the monotonicity regression tests (ebitdaOverride.test.js, adjustments.test.js):
// step an input steadily in its "better" direction, score every step, and require that the total
// never falls. Fine geometric steps so a threshold cliff (the cyclicality start,
// FCF/EBITDA 20% / 25%, the raw-score 85 skip) can't slip between steps.
import assert from 'node:assert/strict';
import { CASH_COVERS_DEBT, MAGNITUDE_RAMP } from '../index.js';

// Geometric ladder from lo to hi (both > 0), ratio `step` between consecutive values.
export function geometricLadder(lo, hi, step = 1.03) {
    const out = [];
    for (let x = lo; x <= hi; x *= step) out.push(x);
    return out;
}

// EBITDA values, steadily increasing: deeply negative, near zero, then filing x 0.02 .. 200,
// then absurd (EBITDA/Interest in the millions, as in the live Boeing case).
export function ebitdaLadder(d) {
    const base = d.income.ebitda > 0 ? d.income.ebitda : 1e9;
    return [-5 * base, -base, -0.01 * base, 1e3, ...geometricLadder(base * 0.02, base * 200), base * 1e3, base * 1e6, 1.5e16];
}

// Revision 113 (owner, 2026-10-27): the one named exception, cash covering debt fading out between a +2% and a +6% margin
// (CASH_COVERS_DEBT): a drop of at most 1 point where the step before had a ratio scored by cash covering debt at a margin
// in the fade and the step after has fewer of its points.
const FADE_FROM = MAGNITUDE_RAMP.to, FADE_TO = CASH_COVERS_DEBT.fadeTo;
export function fadeException(before, after) {
    const b = before?.ruleEffects?.cashCoversDebt;
    if (!b || before.total - after.total > 1) return false;
    // a ratio scored by cash covering debt whose margin is in the fade before the step, or reaches it with the step (from below +2%)
    const inFadeOf = (fx) => Object.values(fx?.ratios || {}).some((x) => typeof x.margin === 'number' && x.margin >= FADE_FROM - 1e-12 && x.margin < FADE_TO);
    return (inFadeOf(b) || inFadeOf(after?.ruleEffects?.cashCoversDebt)) && (after?.ruleEffects?.cashCoversDebt?.points ?? 0) < b.points - 1e-9;
}

// values: inputs in "better" order; scoreAt(v) -> engine result. Throws on the first drop (the named exception aside).
export function assertNonDecreasing(values, scoreAt, label = '') {
    let prev = null;
    for (const v of values) {
        const r = scoreAt(v), total = r.total;
        if (prev) {
            assert.ok(total >= prev.total || fadeException(prev.r, r),
                `${label}${prev.v.toExponential(3)} -> ${v.toExponential(3)}: total ${prev.total} -> ${total}`);
        }
        prev = { v, total, r };
    }
}

// Debt multiples of the filed amount, 0.5x .. 1.5x in 0.5% steps.
export const DEBT_MULTIPLES = Array.from({ length: 201 }, (_, i) => +(0.5 + i * 0.005).toFixed(3));
