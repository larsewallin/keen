// Score labels: shown to beta testers with a beta tag and the measured rate of their range (owner's decision
// 2026-10-16); the rates kept in step with the scoring revision.
// Run: node src/content/scoreLabels.test.js
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { UNVALIDATED_GROUPS, SCORE_LABELS, labelFor, labelView, ratePct, PRIVATE_FREQUENCY_NOTE } from './scoreLabels.js';
import { LABEL_RATES } from './labelRates.js';
import { SCORING_REVISION } from '../lib/fileContract.js';

const out = process.stdout.write.bind(process.stdout);
let passed = 0, failed = 0;
const { aboutDocument } = await import('./aboutDocument.js');
function test(name, fn) { try { fn(); passed++; out(`  ✓ ${name}\n`); } catch (e) { failed++; out(`  ✗ ${name}\n      ${e.message.split('\n')[0]}\n`); } }

out('score labels (beta)\n');
test('shown to beta users (owner, 2026-10-27: "users", not "testers"), tagged beta, legal review still pending before public access', () => {
    assert.equal(SCORE_LABELS.status, 'beta'); assert.equal(SCORE_LABELS.tag, 'beta'); assert.equal(SCORE_LABELS.shownTo, 'beta users');
    assert.match(SCORE_LABELS.legalReview, /pending/);
});
test('the ranges cover 0-100 in whole points, without gaps or overlaps', () => {
    const covered = new Map();
    for (const b of SCORE_LABELS.bands) for (let s = b.min; s <= b.max; s++) { assert.ok(!covered.has(s), `${s} twice`); covered.set(s, b.label); }
    for (let s = 0; s <= 100; s++) assert.ok(covered.has(s), `${s} has no label`);
    assert.equal(labelFor(84.4).label, 'Strong'); assert.equal(labelFor(84.6).label, 'Very strong'); assert.equal(labelFor(null), null);
});
test('no event words in a label (a label describes the position, not a prediction)', () => {
    for (const b of SCORE_LABELS.bands) assert.ok(!/bankrupt|default|fail|insolv|distress/i.test(b.label), b.label);
    assert.deepEqual(SCORE_LABELS.bands.map((b) => b.label), ['Very strong', 'Strong', 'Adequate', 'Watch', 'Elevated risk', 'High risk']);
});
test('each label is shown with its beta tag and the measured rate of its own range', () => {
    for (const b of SCORE_LABELS.bands) for (const score of [b.min, b.max]) {
        const v = labelView(score), r = LABEL_RATES.bands.find((x) => x.min === b.min).hardEvent;
        assert.equal(v.label, b.label); assert.equal(v.tag, 'beta'); assert.equal(v.rate, r.rate);
        assert.ok(v.rateText.includes(ratePct(r.rate)) && v.rateText.includes(`${b.min} to ${b.max}`), v.rateText);
        assert.match(v.basis, /^Look-back, current rules;/); assert.doesNotMatch(v.basis, /revision/);   // owner, 2026-10-27: no revision number
        assert.doesNotMatch(v.rateText + v.basis, /S&P|Moody|Fitch|\bAAA\b|\bBBB|rating\b/);
    }
    assert.equal(labelView(null), null); assert.equal(ratePct(0.0005), '0.05%'); assert.equal(ratePct(0.043), '4.3%');
});
test('the label sits next to the score on the Score tab through ScoreLabel; elsewhere only About and the AI summary', () => {
    // lib/governance.js reads the label ranges as a rule: undocumented entries never lift a score into a higher label (Workstream 4 step 4)
    const files = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(d, e.name)) : [path.join(d, e.name)]));
    const root = new URL('../', import.meta.url).pathname;
    const src = files(root).filter((f) => /\.(jsx?|mjs)$/.test(f) && !/scoreLabels|labelRates|\.test\.js$/.test(f));
    assert.deepEqual(src.filter((f) => /scoreLabels/.test(fs.readFileSync(f, 'utf8'))).map((f) => path.relative(root, f)).sort(), ['components/ScoreLabel.jsx', 'content/aboutDocument.js', 'content/aboutValues.js', 'lib/aiSummary/factCheck.js', 'lib/aiSummary/rows.js', 'lib/flagFrequency.js', 'lib/governance.js'], 'the labels: the ScoreLabel component, the About document and its values (the Label definition names the top and bottom labels), the AI summary (its rows and its check), and the high-flag frequency (its percentage format only)');
    assert.match(fs.readFileSync(path.join(root, 'pages/file/ScoreTab.jsx'), 'utf8'), /<ScoreLabel score=\{score\.total\} revision=\{shownRevision\} industry=\{score\.detectedIndustry\} flagView=\{flagFrequencyView\(highFlagsOf\(flags, file\.signals \?\? fin\?\.signals \?\? null\)\)\} uploaded=\{isUpload\(file\)\} \/>/);
});
test('the About page lists each label in the score-range table', () => {
    const text = JSON.stringify(aboutDocument());
    for (const b of SCORE_LABELS.bands) assert.ok(text.includes(b.label), `label "${b.label}" missing on the About page`);
});
test('the measured rates cover the same ranges, under the current scoring revision', () => {
    assert.deepEqual(LABEL_RATES.bands.map((b) => [b.min, b.max]), SCORE_LABELS.bands.map((b) => [b.min, b.max]));
    assert.equal(LABEL_RATES.scoringRevision, SCORING_REVISION, 'the scoring revision changed: re-run scripts/lookback/labels.mjs on the new revision');
    for (const b of LABEL_RATES.bands) for (const k of ['hardEvent', 'bankruptcy']) { const r = b[k]; assert.ok(r.of > 0 && r.events <= r.of && r.lo <= r.rate && r.rate <= r.hi, `${b.min}-${b.max} ${k}`); }
    // the rates fall as the score rises (the ordering the baseline checks)
    const h = LABEL_RATES.bands.map((b) => b.hardEvent.rate);
    for (let i = 1; i < h.length; i++) assert.ok(h[i] >= h[i - 1], `hard-event rate not ordered at ${LABEL_RATES.bands[i].min}-${LABEL_RATES.bands[i].max}`);
});
test('managed care is unvalidated: no insurers in the look-back, so no frequency (external review round 2, A2)', () => {
    assert.equal(UNVALIDATED_GROUPS.Healthcare_ManagedCare, 'unvalidated: no insurers in the look-back');
    const src = fs.readFileSync(new URL('../components/ScoreLabel.jsx', import.meta.url), 'utf8');
    assert.match(src, /unvalidated\s*\n?\s*\? <p/, 'the unvalidated text replaces the frequency');
});
test('2.13: a score on uploaded statements shows its frequency with the private-company note', () => {
    assert.equal(PRIVATE_FREQUENCY_NOTE, 'Frequency measured on listed companies; not yet measured on private companies');
    const c = fs.readFileSync(new URL('../components/ScoreLabel.jsx', import.meta.url), 'utf8');
    assert.equal((c.match(/\{privateNote\}/g) || []).length, 2, 'beside the range\'s frequency and beside a high flag\'s');
});

out(`\n${passed} passed, ${failed} failed\n`);
if (failed) process.exit(1);
