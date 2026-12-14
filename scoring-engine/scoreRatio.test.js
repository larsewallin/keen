// Tests for scoreRatio.js (revision 12: no cliff past "poor"). Run: node scoring-engine/scoreRatio.test.js  (npm run test:scoreRatio)
// Plain node:assert. Every ratio band in every industry bucket.
import assert from 'node:assert/strict';
import { COMPLETE_INDUSTRY_BENCHMARKS, scoreRatio, ratioPercentage, pastPoorFloor, PAST_POOR_BANDS } from './index.js';

const out = process.stdout.write.bind(process.stdout);
let passed = 0, failed = 0;
function test(name, fn) {
    try { fn(); passed++; out(`  ✓ ${name}\n`); }
    catch (e) { failed++; out(`  ✗ ${name}\n      ${String(e.message).split('\n').slice(0, 4).join('\n      ')}\n`); }
}

// Every [bucket, ratio, bands, direction]; the direction follows from the band order (excellent above poor = higher is better).
const BANDS = [];
for (const [bucket, b] of Object.entries(COMPLETE_INDUSTRY_BENCHMARKS)) {
    for (const [k, v] of Object.entries(b)) {
        if (!v || typeof v !== 'object' || !['excellent', 'good', 'fair', 'poor'].every((x) => Number.isFinite(v[x]))) continue;
        if (v.excellent === v.poor) continue;
        BANDS.push([bucket, k, v, v.excellent > v.poor ? 'higher' : 'lower']);
    }
}
const width = (v) => Math.abs(v.poor - v.fair);
const towardWorse = (v, dir, d) => (dir === 'higher' ? v.poor - d : v.poor + d);

out(`\npast "poor": fade to 0 over ${PAST_POOR_BANDS} band widths (${BANDS.length} ratio bands across ${Object.keys(COMPLETE_INDUSTRY_BENCHMARKS).length} buckets)\n`);
test('PAST_POOR_BANDS is 0.35 / 0.25: the fair -> poor slope (25 points per band) run from 35% to 0', () => {
    assert.ok(Math.abs(PAST_POOR_BANDS - 1.4) < 1e-12);
});
test('continuous at poor: 35% at poor and on both sides within 1e-9', () => {
    for (const [bucket, k, v, dir] of BANDS) {
        const eps = 1e-12 * width(v);
        for (const x of [v.poor, towardWorse(v, dir, eps), towardWorse(v, dir, -eps)]) {
            const p = ratioPercentage(x, v, dir);
            assert.ok(Math.abs(p - 0.35) < 1e-9, `${bucket}.${k} at ${x}: ${p}`);
        }
    }
});
test('reaches 0 at the derived floor poor ± 1.4 x |poor - fair| (0 points, percentage within 1e-9), and stays 0 beyond it', () => {
    for (const [bucket, k, v, dir] of BANDS) {
        const floor = pastPoorFloor(v, dir);
        assert.ok(Math.abs(Math.abs(floor - v.poor) - 1.4 * width(v)) < 1e-9 * Math.max(1, width(v)), `${bucket}.${k} floor`);
        assert.ok(Math.abs(ratioPercentage(floor, v, dir)) < 1e-9, `${bucket}.${k} at the floor: ${ratioPercentage(floor, v, dir)}`);
        assert.equal(scoreRatio(floor, v, 10, dir).score, 0, `${bucket}.${k}: 0 points at the floor`);
        for (const extra of [1e-9, 0.1, 1, 10, 1e6]) {
            assert.equal(ratioPercentage(towardWorse(v, dir, 1.4 * width(v) + extra * width(v)), v, dir), 0, `${bucket}.${k} beyond the floor`);
        }
        // halfway between poor and the floor: 17.5%
        assert.ok(Math.abs(ratioPercentage(towardWorse(v, dir, 0.7 * width(v)), v, dir) - 0.175) < 1e-9, `${bucket}.${k} halfway`);
    }
});
test('never negative and monotone in the ratio\'s direction across the whole range (2,000 steps from far past the floor to beyond excellent)', () => {
    for (const [bucket, k, v, dir] of BANDS) {
        const span = Math.abs(v.excellent - v.poor) + 3 * width(v);
        const worst = towardWorse(v, dir, 2 * width(v) + span * 0.1), best = dir === 'higher' ? v.excellent + span * 0.1 : v.excellent - span * 0.1;
        let prev = -Infinity;
        for (let i = 0; i <= 2000; i++) {
            const x = worst + (best - worst) * i / 2000;
            const p = ratioPercentage(x, v, dir);
            assert.ok(p >= 0 && p <= 1, `${bucket}.${k} at ${x}: ${p}`);
            assert.ok(p >= prev - 1e-12, `${bucket}.${k}: ${prev} -> ${p} at ${x}`);
            prev = p;
        }
    }
});
test('non-finite values score as before: +-Infinity at the bad end is 0, at the good end 100%', () => {
    for (const [bucket, k, v, dir] of BANDS) {
        const bad = dir === 'higher' ? -Infinity : Infinity, good = dir === 'higher' ? Infinity : -Infinity;
        assert.equal(ratioPercentage(bad, v, dir), 0, `${bucket}.${k}`);
        assert.equal(ratioPercentage(good, v, dir), 1, `${bucket}.${k}`);
    }
});

out(`\n${passed} passed, ${failed} failed\n`);
if (failed) process.exit(1);
