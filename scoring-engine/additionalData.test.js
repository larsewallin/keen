// Tests for additionalData.js (step 4, first slice: trade payment experience). Run: node scoring-engine/additionalData.test.js
import assert from 'node:assert/strict';
import { calculateFullScore, detectIndustry, ADDITIONAL_DATA_RULES, applyAdditionalData, fadeFactor, ageMonths, validatePaymentObservation } from './index.js';
import { BATCH_FIXTURES } from './fixtures/batch-fixtures.js';

console.log = console.warn = () => {}; // engine emits verbose debug logging
const out = process.stdout.write.bind(process.stdout);
let passed = 0, failed = 0;
function test(name, fn) {
    try { fn(); passed++; out(`  ✓ ${name}\n`); }
    catch (e) { failed++; out(`  ✗ ${name}\n      ${String(e.message).split('\n').slice(0, 4).join('\n      ')}\n`); }
}
const R = ADDITIONAL_DATA_RULES;
const scoreOf = (d) => calculateFullScore(structuredClone(d), detectIndustry(d.profile.sector, d.profile.industry));
const SCORES = Object.entries(BATCH_FIXTURES).map(([name, d]) => [name, scoreOf(d)]);
const AS_OF = '2026-10-13';
const obs = (over = {}) => ({ observedAt: '2026-09-30', dbt: 30, tradeLines: 8, source: 'Trade data provider', level: 'third-party', default: null, ...over });
const addDays = (date, n) => new Date(Date.parse(`${date}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const totalWith = (score, list, asOf = AS_OF) => applyAdditionalData(score, list, { asOf }).total;

out('\nAdditional data: rules\n');
test('every number in ADDITIONAL_DATA_RULES sits in a group marked provisional', () => {
    assert.equal(R.provisional, true);
    (function walk(o, path) {
        for (const [k, v] of Object.entries(o)) {
            if (typeof v === 'number' && k !== 'version') assert.equal(o.provisional, true, `${path}.${k} is not marked provisional`);
            else if (v && typeof v === 'object') walk(v, `${path}.${k}`);
        }
    })(R, 'ADDITIONAL_DATA_RULES');
    assert.ok(Object.isFrozen(R.payment.fade), 'the rules are frozen');
});
test('the Filed score is identical for any as-of date (no observations: the score object comes back unchanged)', () => {
    for (const [name, s] of SCORES) {
        for (const asOf of ['2020-01-01', AS_OF, '2040-12-31']) assert.equal(applyAdditionalData(s, [], { asOf }), s, name);
        assert.deepEqual(scoreOf(BATCH_FIXTURES[name]), s, `${name}: the Filed score has no as-of input`);
    }
});
test('determinism: identical observations and as-of date give an identical result', () => {
    const s = SCORES[0][1];
    const list = [obs({ dbt: 40 }), obs({ dbt: 12, level: 'signed-document', observedAt: '2026-08-01' })];
    assert.deepEqual(applyAdditionalData(s, list, { asOf: AS_OF }), applyAdditionalData(structuredClone(s), structuredClone(list), { asOf: AS_OF }));
});
test('refusals: bad dates, DBT, trade lines, source or evidence level; asOf required with observations', () => {
    assert.throws(() => validatePaymentObservation(obs({ observedAt: '30/09/2026' })), /observedAt/);
    assert.throws(() => validatePaymentObservation(obs({ dbt: NaN })), /dbt/);
    assert.throws(() => validatePaymentObservation(obs({ tradeLines: 0 })), /tradeLines/);
    assert.throws(() => validatePaymentObservation(obs({ source: ' ' })), /source/);
    assert.throws(() => validatePaymentObservation(obs({ level: 'rumour' })), /level/);
    assert.throws(() => applyAdditionalData(SCORES[0][1], [obs()], {}), /asOf/);
    assert.throws(() => validatePaymentObservation(obs({ dbt: null })), /days beyond terms or a default/);
    assert.doesNotThrow(() => validatePaymentObservation(obs({ dbt: null, tradeLines: undefined, level: 'own-records', default: { daysPastDue: 120, nature: 'credit' } })), 'rules 3: a default alone, own records, no trade lines');
});

out('\nAdditional data: bad news weighs more\n');
test('rules 3: days beyond terms is a fact: swept -365 to 3650 days at every evidence level, it never moves the total, on every fixture', () => {
    assert.equal(R.version, 3);
    for (const [name, s] of SCORES) {
        for (let d = -365; d <= 3650; d += 5) for (const level of ['own-records', 'third-party', 'customer-word']) {
            const r = applyAdditionalData(s, [obs({ dbt: d, level })], { asOf: AS_OF });
            assert.equal(r.total, s.total, `${name}: dbt ${d}`);
            assert.equal(r.ruleEffects.additionalData.payment.points, 0);
        }
    }
});
test('rules 3: only a qualifying credit-related default moves the total', () => {
    for (const [name, s] of SCORES) {
        assert.equal(totalWith(s, [obs({ dbt: 300, default: { daysPastDue: 89, nature: 'credit' } })]), s.total, `${name}: 89 days`);
        assert.equal(totalWith(s, [obs({ dbt: 300, default: { daysPastDue: 400, creditorNotice: true, nature: 'dispute' } })]), s.total, `${name}: dispute`);
        assert.equal(totalWith(s, [obs({ dbt: null, default: { daysPastDue: 90, nature: 'credit' } })]), Math.min(s.total, R.paymentDefault.cap), `${name}: 90 days, credit-related`);
    }
});
test('adding an adverse observation, or a payment default, never raises the score; at any evidence level it counts in full', () => {
    for (const [name, s] of SCORES) {
        const one = totalWith(s, [obs({ dbt: 25 })]);
        assert.ok(totalWith(s, [obs({ dbt: 25 }), obs({ dbt: 50, level: 'customer-word' })]) <= one, name);
        assert.ok(totalWith(s, [obs({ dbt: 25 }), obs({ dbt: 25, default: { daysPastDue: 120, amount: 250000, nature: 'credit' } })]) <= one, name);
        assert.equal(totalWith(s, [obs({ dbt: 50, level: 'customer-word' })]), totalWith(s, [obs({ dbt: 50, level: 'sec-filing' })]), `${name}: adverse counts at any level`);
    }
});
test('more good news never lowers the score, and good payment data earns no points in this slice', () => {
    for (const [name, s] of SCORES) {
        assert.equal(totalWith(s, [obs({ dbt: 0, level: 'sec-filing' })]), s.total, `${name}: on-terms payment adds nothing`);
        assert.equal(totalWith(s, [obs({ dbt: -10, level: 'signed-document' })]), s.total, `${name}: early payment adds nothing`);
        const bad = totalWith(s, [obs({ dbt: 45 })]);
        assert.ok(totalWith(s, [obs({ dbt: 45 }), obs({ dbt: 0, level: 'sec-filing', observedAt: '2026-10-10' })]) >= bad, `${name}: good news added`);
        let prev = -Infinity;
        for (let d = 120; d >= 0; d--) { const t = totalWith(s, [obs({ dbt: d })]); assert.ok(t >= prev, `${name}: dbt down to ${d}`); prev = t; }
    }
});
test('the waterfall picks the primary one (strongest level, then newest); disagreement is listed; nothing is counted as a penalty', () => {
    const s = SCORES[0][1];
    const r = applyAdditionalData(s, [obs({ dbt: 10, level: 'signed-document' }), obs({ dbt: 40, level: 'third-party', observedAt: '2026-10-01' })], { asOf: AS_OF }).ruleEffects.additionalData;
    assert.equal(r.payment.primaryIndex, 0, 'signed document before third party');
    assert.equal(r.payment.countedIndex, null, 'rules 3: no observation is counted as a penalty');
    assert.deepEqual(r.payment.disagreement, [[0, 1]], '30 days apart: more than the threshold');
    assert.equal(r.payment.points, 0);
});
test('within 0 and 100: the total never goes below 0 or above the maximum', () => {
    for (const [, s] of SCORES) {
        const t = totalWith(s, [obs({ dbt: 500, default: { creditorNotice: true, nature: 'credit' } })]);
        assert.ok(t >= 0 && t <= s.maxTotal);
    }
});

out('\nAdditional data: fading\n');
test('fading is continuous; days beyond terms never moves the total at any age', () => {
    const f = R.payment.fade;
    for (let a = 0; a <= 24; a += 0.01) {
        const step = Math.abs(fadeFactor(a + 0.01, f) - fadeFactor(a, f));
        assert.ok(step <= 0.01 / (f.zeroAtMonths - f.fullUntilMonths) + 1e-12, `fade jumps at ${a.toFixed(2)} months`);
    }
    for (const [name, s] of SCORES) {
        let prev = null;
        for (let day = 0; day <= 600; day++) {
            const t = totalWith(s, [obs({ dbt: 60, observedAt: '2025-01-01' })], addDays('2025-01-01', day));
            assert.equal(t, s.total, `${name}: day ${day}`);
            prev = t;
        }
    }
});
test('the payment-default cap fades out without a sudden jump: a continuous ceiling from the cap to the maximum', () => {
    const d = R.paymentDefault;
    const defaulted = obs({ dbt: 0, observedAt: '2024-01-01', default: { daysPastDue: 120, amount: 500000, nature: 'credit' } });
    for (const [name, s] of SCORES) {
        let prev = null;
        for (let day = 0; day <= 800; day++) {
            const asOf = addDays('2024-01-01', day);
            const r = applyAdditionalData(s, [defaulted], { asOf });
            const age = ageMonths('2024-01-01', asOf);
            if (age <= d.fade.fullUntilMonths) assert.ok(r.total <= d.cap, `${name}: capped at ${d.cap} while fresh`);
            if (prev != null) { assert.ok(Math.abs(r.total - prev) <= 1, `${name}: day ${day}: ${prev} -> ${r.total}`); assert.ok(r.total >= prev, `${name}: an older default lowered the score`); }
            prev = r.total;
        }
        assert.equal(prev, s.total, `${name}: after ${d.fade.zeroAtMonths} months the cap is gone`);
    }
    assert.equal(applyAdditionalData(SCORES[0][1], [obs({ dbt: 0, default: { daysPastDue: 30, amount: 500000, nature: 'credit' } })], { asOf: AS_OF }).ruleEffects.additionalData.defaultCap, null, 'under 90 days past due: no cap');
    assert.notEqual(applyAdditionalData(SCORES[0][1], [obs({ dbt: 0, default: { creditorNotice: true, nature: 'credit' } })], { asOf: AS_OF }).ruleEffects.additionalData.defaultCap, null, 'a creditor notice caps');
});
test('a commercial dispute never triggers the cap (and its days beyond terms are a fact); dispute -> credit-related never raises the score', () => {
    const cap = (d, dbt = 0) => applyAdditionalData(SCORES[0][1], [obs({ dbt, default: d })], { asOf: AS_OF }).ruleEffects.additionalData;
    assert.equal(cap({ daysPastDue: 200, amount: 1e6, creditorNotice: true, nature: 'dispute' }).defaultCap, null, 'a dispute never caps');
    assert.equal(cap({ daysPastDue: 200, amount: 1e6, nature: 'dispute' }, 45).payment.points, 0, 'rules 3: days beyond terms takes no points');
    for (const [name, s] of SCORES) {
        const d = { daysPastDue: 150, amount: 500000 };
        const dispute = totalWith(s, [obs({ dbt: 30, default: { ...d, nature: 'dispute' } })]);
        const credit = totalWith(s, [obs({ dbt: 30, default: { ...d, nature: 'credit' } })]);
        assert.ok(credit <= dispute, `${name}: confirming credit-related never raises the score`);
    }
    assert.throws(() => validatePaymentObservation(obs({ default: { nature: 'maybe' } })), /nature/);
});
test('older observations without the choice: credit-related only with a creditor\'s default notice (documentary evidence); days past due alone does not cap', () => {
    const ad = (d) => applyAdditionalData(SCORES[0][1], [obs({ dbt: 0, default: d })], { asOf: AS_OF }).ruleEffects.additionalData;
    assert.notEqual(ad({ creditorNotice: true }).defaultCap, null);
    assert.equal(ad({ daysPastDue: 200, amount: 1e6 }).defaultCap, null);
});
test('no amount threshold: a small credit-related default 90+ days past due caps like a large one', () => {
    for (const amount of [1, 5000, 1e9, undefined]) {
        assert.notEqual(applyAdditionalData(SCORES[0][1], [obs({ dbt: 0, default: { daysPastDue: 95, amount, nature: 'credit' } })], { asOf: AS_OF }).ruleEffects.additionalData.defaultCap, null, `amount ${amount}`);
    }
});

out(`\n${passed} passed, ${failed} failed\n`);
if (failed) process.exit(1);
