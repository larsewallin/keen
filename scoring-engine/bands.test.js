// Band-order test (revision 13). Run: node scoring-engine/bands.test.js  (npm run test:bands)
// For every bucket and every scored ratio, the four band points are strictly ordered excellent -> poor
// in the ratio's own direction, so an inverted row (the Technology WC/assets row before revision 13,
// which acted as one cliff at -5%) cannot recur.
import assert from 'node:assert/strict';
import { COMPLETE_INDUSTRY_BENCHMARKS, CATEGORY_RATIOS, LOWER_IS_BETTER } from './index.js';

const out = process.stdout.write.bind(process.stdout);
let passed = 0, failed = 0;
function test(name, fn) {
    try { fn(); passed++; out(`  ✓ ${name}\n`); }
    catch (e) { failed++; out(`  ✗ ${name}\n      ${String(e.message).split('\n').slice(0, 6).join('\n      ')}\n`); }
}
const SCORED = Object.values(CATEGORY_RATIOS).flat();
out(`\nband order: ${SCORED.length} scored ratios x ${Object.keys(COMPLETE_INDUSTRY_BENCHMARKS).length} buckets\n`);
test('every scored ratio has all four band points, finite, in every bucket', () => {
    for (const [bucket, b] of Object.entries(COMPLETE_INDUSTRY_BENCHMARKS)) {
        for (const k of SCORED) {
            for (const p of ['excellent', 'good', 'fair', 'poor']) assert.ok(Number.isFinite(b[k]?.[p]), `${bucket}.${k}.${p}`);
        }
    }
});
test('strictly ordered excellent -> good -> fair -> poor in the ratio\'s own direction (LOWER_IS_BETTER)', () => {
    const bad = [];
    for (const [bucket, b] of Object.entries(COMPLETE_INDUSTRY_BENCHMARKS)) {
        for (const k of SCORED) {
            const { excellent: e, good: g, fair: f, poor: p } = b[k];
            const ok = LOWER_IS_BETTER.has(k) ? e < g && g < f && f < p : e > g && g > f && f > p;
            if (!ok) bad.push(`${bucket}.${k} (${LOWER_IS_BETTER.has(k) ? 'lower' : 'higher'} is better): ${e} / ${g} / ${f} / ${p}`);
        }
    }
    assert.deepEqual(bad, []);
});
out(`\n${passed} passed, ${failed} failed\n`);
if (failed) process.exit(1);
