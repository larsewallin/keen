// Earned-score ceilings (revision 36, calculateScore.js EARNED_CEILINGS): each ceiling's trigger, the lowest wins, they never
// raise a score, statements without history hold the profit ceilings (revision 42), and the dry-run option lifts only what it names.
import assert from 'node:assert/strict';
import { calculateFullScore, detectIndustry, EARNED_CEILINGS, earnedCeilingsOf, bandsFor } from './index.js';
import { ebitdaOf } from './statementRatios.js';
import { richCompany } from './fixtures/rich-company.js';
import { BATCH_FIXTURES } from './fixtures/batch-fixtures.js';
import { positiveImpactsOf, enterableImpactsOf } from '../src/lib/positiveImpact.js';

const out = process.stdout.write.bind(process.stdout);
let passed = 0, failed = 0;
function test(name, fn) { try { fn(); passed++; out(`  ✓ ${name}\n`); } catch (e) { failed++; out(`  ✗ ${name}\n      ${String(e.message).split('\n').slice(0, 4).join('\n      ')}\n`); } }
const B = 1e9;
const { log, warn } = console;
const score = (d, opts) => { console.log = console.warn = () => {}; try { return calculateFullScore(structuredClone(d), detectIndustry(d.profile.sector, d.profile.industry), opts); } finally { console.log = log; console.warn = warn; } };
const year = (end, oi, ocf) => ({ periodEnd: end, operatingIncome: oi, operatingCashFlow: ocf, revenue: 40 * B });
// a strong company with a profit record and its period
const strong = (over = {}) => {
    const d = richCompany(over);
    d.period = { end: '2025-12-31' }; d.fetchedAt = '2026-03-01T00:00:00.000Z';
    d.history = [year('2024-12-31', 5 * B, 5 * B), year('2023-12-31', 4 * B, 4 * B)];
    d.bankruptcyFiled = null;
    return d;
};
const ids = (r) => r.ruleEffects.ceilings.applied.map((c) => c.id);

out('\nearned-score ceilings (revision 36)\n');
test('a profit record and no other trigger: no ceiling applies', () => {
    const r = score(strong());
    assert.deepEqual(ids(r), []); assert.equal(r.ruleEffects.ceilings.lowered, false); assert.deepEqual(r.ruleEffects.ceilings.notChecked, []);
});
test('profit85: an operating loss or cash outflow in any of the 3 years, or fewer than 3 years, caps at 84', () => {
    const d = strong(); d.history[1].operatingIncome = -1 * B;
    const c = score(d).ruleEffects.ceilings.applied.find((x) => x.id === 'profit85');
    assert.equal(c.cap, EARNED_CEILINGS.profit85.cap); assert.match(c.detail, /operating margin -2\.5% in FY2023/);
    const e = strong(); e.history = [e.history[0]];
    assert.ok(ids(score(e)).includes('profit85'), 'two years on file');
    const f = strong(); f.history[0].operatingCashFlow = -1 * B;
    assert.ok(ids(score(f)).includes('profit85') && !ids(score(f)).includes('profit70'), 'an earlier cash outflow: 85 only');
});
test('profit70: an operating loss latest, operating income in only 1 of 3 years, or an operating cash outflow latest caps at 69', () => {
    assert.ok(ids(score(strong({ income: { operatingIncome: -0.5 * B } }))).includes('profit70'));
    const d = strong(); d.history[0].operatingIncome = -1 * B; d.history[1].operatingIncome = -1 * B;
    assert.ok(ids(score(d)).includes('profit70'));
    const e = strong(); e.history[0].operatingIncome = -1 * B;   // 2 of 3: no profit70
    assert.ok(!ids(score(e)).includes('profit70') && ids(score(e)).includes('profit85'));
    assert.ok(ids(score(strong({ cashFlow: { operatingCashFlow: -0.1 * B } }))).includes('profit70'));
});
test('statements without history (read before revision 36, or an upload without earlier years): the profit ceilings hold (revision 42), and say so', () => {
    const d = strong(); delete d.history; delete d.bankruptcyFiled;
    const r = score(d);
    assert.deepEqual(ids(r).filter((x) => /^profit/.test(x)).sort(), ['profit70', 'profit85']); assert.deepEqual(r.ruleEffects.ceilings.notChecked, ['history', 'bankruptcy']);
    assert.ok(r.total <= EARNED_CEILINGS.profit70.cap);
    // missing history never raises a score: the same company with a full profit record scores at least as high
    assert.ok(score(strong()).total >= r.total);
    assert.ok(r.ruleEffects.ceilings.applied.filter((c) => /^profit/.test(c.id)).every((c) => /earlier fiscal years not read/.test(c.detail)));
});
test('revision 45: no small-revenue ceiling (removed; revisions 36-44: revenue under $100M, at most 84)', () => {
    assert.equal(EARNED_CEILINGS.smallRevenue, undefined);
    for (const rev of [2e6, 24.9e6, 99.9e6, 100e6]) assert.deepEqual(earnedCeilingsOf({ ...strong(), income: { ...strong().income, revenue: rev, operatingIncome: 0.13 * rev } }).applied.map((c) => c.id), [], String(rev));
});
test('revision 45: the profit ceilings on each year\'s own margin, -2% (in full) to +2% (none), a straight line between', () => {
    const at = (m) => { const d = strong(); d.history[1].operatingIncome = m * 40 * B; return score(d).ruleEffects.ceilings.applied.find((c) => c.id === 'profit85')?.cap ?? null; };
    assert.equal(at(-0.02), 84); assert.equal(at(-0.05), 84);
    assert.equal(at(0), 92, 'margin 0: 84 + 16 x 0.5');
    assert.equal(at(0.01), 96); assert.equal(at(0.02), null, '+2%: none');
    let prev = 0;
    for (let i = 0; i <= 80; i++) { const c = at(-0.04 + i * 0.001) ?? 101; assert.ok(c >= prev, `non-decreasing at ${i}`); prev = c; }
    // a loss of 0.1% of revenue is not a loss of 50%
    assert.ok(at(-0.001) > at(-0.5) && at(-0.5) === 84);
});
test('revision 45: one exceptional year does not outweigh two loss years (the weakest-year form; MRNA FY2021)', () => {
    const d = strong({ income: { operatingIncome: 20 * B } });   // latest year: 50% operating margin
    d.history[0].operatingIncome = -0.2 * 40 * B; d.history[1].operatingIncome = -0.3 * 40 * B;
    const c = score(d).ruleEffects.ceilings.applied;
    assert.equal(c.find((x) => x.id === 'profit70').cap, 69, 'the second-strongest year is a loss of 20%');
    assert.equal(c.find((x) => x.id === 'profit85').cap, 84);
});
test('revision 45: a year whose revenue reads 0 or below keeps its sign test', () => {
    const d = strong(); d.history[0].revenue = 0; d.history[1].revenue = -1e8;   // PSMT, PLXS: earlier revenue read as 0 or below
    assert.deepEqual(ids(score(d)), [], 'positive operating income and cash flow: passes');
    d.history[1].operatingIncome = -1;
    const c = score(d).ruleEffects.ceilings.applied.find((x) => x.id === 'profit85');
    assert.equal(c.cap, 84); assert.match(c.detail, /operating loss in FY2023 \(revenue not read\)/);
});
test('revision 45: an approximate latest operating income never triggers a ceiling; what it would have set is recorded', () => {
    const mk = (approx) => { const d = strong({ income: { operatingIncome: -0.05 * 40 * B } }); if (approx) d.sources = { fields: { 'income.operatingIncome': 'approximate: pre-tax income + interest expense' } }; return score(d); };
    const e = mk(false), a = mk(true);
    assert.ok(ids(e).includes('profit70') && ids(e).includes('leverage'));
    assert.ok(!ids(a).includes('profit70') && !ids(a).includes('leverage'), JSON.stringify(ids(a)));
    const na = a.ruleEffects.approximateNotApplied.map((c) => c.id).sort();
    assert.deepEqual(na, ['leverage', 'profit70', 'profit85']);
    assert.ok(a.total >= e.total);
    // the earlier years are not approximate: a loss there still holds 85+
    const d = strong(); d.history[1].operatingIncome = -1 * B; d.sources = { fields: { 'income.operatingIncome': 'approximate: pre-tax income + interest expense' } };
    assert.ok(ids(score(d)).includes('profit85'));
});
test('stale: a fiscal year that ended more than 15 months before the statements were read caps at 69', () => {
    const d = strong(); d.fetchedAt = '2027-03-31T00:00:00.000Z';
    assert.ok(!ids(score(d)).includes('stale'), 'exactly 15 months');
    d.fetchedAt = '2027-04-01T00:00:00.000Z';
    assert.equal(score(d).ruleEffects.ceilings.applied.find((c) => c.id === 'stale').cap, EARNED_CEILINGS.stale.cap);
});
test('leverage: debt / EBITDA past the poor point, or debt with EBITDA at or below 0, caps at 69; no debt never', () => {
    assert.ok(ids(score(strong({ balance: { totalDebt: 60 * B, longTermDebt: 57.2 * B } }))).includes('leverage'));
    const neg = strong({ income: { operatingIncome: -2 * B } });
    assert.equal(neg.cashFlow.depreciationAndAmortization + neg.income.operatingIncome < 0, true);
    assert.ok(ids(score(neg)).includes('leverage'), 'debt with negative EBITDA');
    const none = strong({ income: { operatingIncome: -2 * B }, balance: { totalDebt: 0, shortTermDebt: 0, longTermDebt: 0 } });
    assert.ok(!ids(score(none)).includes('leverage'), 'no debt');
});
test('leverage is continuous: none to the fair point, 100 -> 69 in a straight line to the poor point, 69 past it', () => {
    const d = strong(), r0 = score(d);
    const band = bandsFor(r0.detectedIndustry, r0.sizeBand).debtToEBITDA;
    const cap = (x) => earnedCeilingsOf(d, { debtToEBITDA: x, debtToEBITDAFair: band.fair, debtToEBITDAPoor: band.poor }).applied.find((c) => c.id === 'leverage')?.cap ?? null;
    assert.equal(cap(band.fair), null, 'at fair: none');
    assert.equal(cap((band.fair + band.poor) / 2), Math.round(100 - 31 / 2), 'half way: 84.5 -> 85 (rounded)');
    assert.equal(cap(band.poor), EARNED_CEILINGS.leverage.cap); assert.equal(cap(band.poor * 3), EARNED_CEILINGS.leverage.cap);
});
test('the PFE fixture (76 -> 69 at the poor point in the first build) swept across its band: continuous, never rises with more debt', () => {
    const d = structuredClone(BATCH_FIXTURES.PFE), r0 = score(d);
    const band = bandsFor(r0.detectedIndustry, r0.sizeBand).debtToEBITDA, e = ebitdaOf(d);
    let prev = null, steps = 0;
    for (let i = 0; i <= 400; i++) {
        const ratio = band.fair * 0.8 + (band.poor * 1.2 - band.fair * 0.8) * (i / 400);
        const x = structuredClone(d); const debt = ratio * e;
        x.balance.totalDebt = debt; x.balance.longTermDebt = debt - (x.balance.shortTermDebt || 0);
        const t = score(x).total;
        if (prev !== null) { assert.ok(t <= prev, `more debt raised the score at ${ratio.toFixed(3)}x: ${prev} -> ${t}`); assert.ok(prev - t <= 2, `a step of ${prev - t} at ${ratio.toFixed(3)}x`); if (t < prev) steps++; }
        prev = t;
    }
    assert.ok(steps > 3, 'it moves in small steps across the band');
});
test('bankruptcy filed (8-K 1.03): at most 10', () => {
    const d = strong(); d.bankruptcyFiled = { date: '2026-02-01', accession: 'x' };
    const r = score(d);
    assert.equal(r.total, EARNED_CEILINGS.bankruptcy.cap);
});
test('the lowest ceiling wins; the before is the score after every other rule; lifting names only what it lifts', () => {
    const d = strong({ income: { operatingIncome: -0.5 * B } }); d.fetchedAt = '2027-06-01T00:00:00.000Z';
    const r = score(d);
    assert.equal(r.total, Math.min(r.ruleEffects.ceilings.before, ...r.ruleEffects.ceilings.applied.map((c) => c.cap)));
    const lifted = score(d, { liftCeilings: ['profit70'] });
    assert.ok(lifted.total >= r.total);
    assert.ok(lifted.ruleEffects.ceilings.applied.find((c) => c.id === 'profit70').lifted);
});
test('every fixture: the ceilings never raise a score', () => {
    for (const [t, d] of Object.entries(BATCH_FIXTURES)) { const r = score(d); assert.ok(r.total <= r.ruleEffects.ceilings.before, t); }
});

out('\n"could have a positive impact" (src/lib/positiveImpact.js)\n');
test('each item lifts the score; a profit record lifts both profit ceilings', () => {
    const d = strong(); d.history[0].operatingIncome = -1 * B; d.history[1].operatingIncome = -1 * B;
    const r = score(d), items = positiveImpactsOf(r, d, detectIndustry(d.profile.sector, d.profile.industry));
    assert.ok(items.length > 0);
    for (const it of items) if (it.after != null) assert.ok(it.after > r.total && it.effect === it.after - r.total, it.id);
    assert.ok(items.some((it) => it.id === 'profit70'));
});
test('shown on the Score tab: only what can be entered today (credit lines, a missing line); the profit ceilings are hidden until the form for earlier years exists', () => {
    const d = strong(); d.history[0].operatingIncome = -1 * B; d.history[1].operatingIncome = -1 * B; delete d.income.interestExpense;
    const r = score(d), ind = detectIndustry(d.profile.sector, d.profile.industry);
    assert.ok(positiveImpactsOf(r, d, ind).some((it) => it.id === 'profit70'), 'computed');
    const shown = enterableImpactsOf(r, d, ind);
    assert.ok(!shown.some((it) => /^profit|^stale|^leverage/.test(it.id)), JSON.stringify(shown.map((x) => x.id)));
    assert.ok(shown.every((it) => /^creditLines$|^missing\./.test(it.id)));
});
test('nothing to suggest: no binding ceiling, no missing line, coverage at 1.2x or more', () => {
    const d = strong(), r = score(d);
    assert.deepEqual(positiveImpactsOf(r, d, detectIndustry(d.profile.sector, d.profile.industry)), []);
});
test('a ceiling that would not lift the score is not listed (another, lower ceiling still holds)', () => {
    const d = strong(); d.history[0].operatingIncome = -1 * B; d.history[1].operatingIncome = -1 * B; d.fetchedAt = '2027-06-01T00:00:00.000Z';
    const r = score(d), items = positiveImpactsOf(r, d, detectIndustry(d.profile.sector, d.profile.industry));
    // profit70 and stale both cap at 69: lifting either alone leaves 69, so neither is listed
    assert.ok(!items.some((it) => it.id === 'profit70' || it.id === 'stale'), JSON.stringify(items.map((x) => x.id)));
});

out(`\n${passed} passed, ${failed} failed\n`);
if (failed) process.exit(1);
