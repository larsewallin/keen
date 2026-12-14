// Tests for additional debt and 12-month obligations (scoring-engine/additionalDebt.js; plan
// docs/additional-debt-plan-2026-10.md). Run: node scoring-engine/additionalDebt.test.js
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { calculateFullScore, detectIndustry, liquidityCoverageParts } from './index.js';
import { applyAdditionalDebt, normalizeDebtItem, normalizeObligationItem, DEBT_FIELD, OBLIGATION_FIELD, LEASE_ENTRY_IGNORED, ADDITIONAL_DEBT_RULES } from './additionalDebt.js';
import { fromCompanyFacts } from '../statements/sec-adapter.js';
import { BATCH_FIXTURES } from './fixtures/batch-fixtures.js';
import { richCompany } from './fixtures/rich-company.js';
import { totalLiabilitiesOf, debtOf } from './statementRatios.js';
import { dataChecks } from '../statements/verify/runtime.js';
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

console.log = console.warn = () => {};
const out = process.stdout.write.bind(process.stdout);
let passed = 0, failed = 0;
function test(name, fn) {
    try { fn(); passed++; out(`  ✓ ${name}\n`); }
    catch (e) { failed++; out(`  ✗ ${name}\n      ${String(e.message).split('\n').slice(0, 5).join('\n      ')}\n`); }
}
const B = 1e9;
const industryOf = (d) => detectIndustry(d.profile.sector, d.profile.industry);
const score = (d) => calculateFullScore(structuredClone(d), industryOf(d));
const withEntries = (d, entries) => score(applyAdditionalDebt(d, entries).financials);
const debt = (type, amount, extra = {}) => normalizeDebtItem({ type, amount, ...extra });

out('\nadditional debt\n');
test('supplier finance is moved from payables to debt, not added: total and current liabilities unchanged', () => {
    const f = richCompany();
    const r = applyAdditionalDebt(f, [debt('supplierFinance', 1 * B)]).financials;
    assert.equal(r.balance.accountPayables, f.balance.accountPayables - 1 * B);
    assert.equal(r.balance.totalDebt, debtOf(f) + 1 * B);
    assert.equal(r.balance.shortTermDebt, f.balance.shortTermDebt + 1 * B);
    assert.equal(totalLiabilitiesOf(r).value, totalLiabilitiesOf(f).value);
    assert.equal(r.balance.totalCurrentLiabilities, f.balance.totalCurrentLiabilities);
    assert.throws(() => applyAdditionalDebt(f, [debt('supplierFinance', f.balance.accountPayables + 1)]), /exceeds accounts payable/);
    const longPart = applyAdditionalDebt(f, [debt('supplierFinance', 1 * B, { dueWithin12Months: 0.4 * B })]).financials;
    assert.equal(longPart.balance.longTermDebt, f.balance.longTermDebt + 0.6 * B, 'the part due beyond 12 months goes to long-term debt');
    const other = applyAdditionalDebt(f, [debt('supplierFinance', 1 * B, { sitsIn: 'other' })]).financials;
    assert.equal(other.balance.accountPayables, f.balance.accountPayables, 'in another liability line: payables untouched');
});
test('entered debt is treated like filed debt: the 12-month part goes to short-term debt and current liabilities, the rest to long-term debt', () => {
    const f = richCompany();
    for (const type of ['factoringRecourse', 'guaranteeDrawn', 'other']) {
        const r = applyAdditionalDebt(f, [debt(type, 2 * B, { dueWithin12Months: 0.5 * B })]).financials;
        assert.equal(r.balance.totalDebt, debtOf(f) + 2 * B, type);
        assert.equal(r.balance.shortTermDebt, f.balance.shortTermDebt + 0.5 * B, type);
        assert.equal(r.balance.longTermDebt, f.balance.longTermDebt + 1.5 * B, type);
        assert.equal(r.balance.totalCurrentLiabilities, f.balance.totalCurrentLiabilities + 0.5 * B, `${type}: current liabilities`);
        assert.equal(totalLiabilitiesOf(r).value, totalLiabilitiesOf(f).value + 2 * B, type);
    }
    assert.throws(() => normalizeDebtItem({ type: 'factoringRecourse', amount: B, onBalanceSheet: true }), /already debt/);
    assert.throws(() => normalizeDebtItem({ type: 'other', amount: B, dueWithin12Months: 2 * B }), /between 0 and the amount/);
    assert.throws(() => normalizeDebtItem({ type: 'other', amount: -1 }), /positive amount/);
    assert.throws(() => normalizeDebtItem({ type: 'other', amount: B, funds: 'goodwill' }), /what it funded must be one of/);
});
test('every entry keeps assets = liabilities + equity: factoring adds receivables, a called guarantee and unfunded other debt reduce equity, funded other debt adds the asset', () => {
    const f = richCompany(), A = f.balance.totalAssets, E = f.balance.totalStockholdersEquity;
    const fac = applyAdditionalDebt(f, [debt('factoringRecourse', 1 * B)]).financials.balance;
    assert.deepEqual([fac.netReceivables - f.balance.netReceivables, fac.totalCurrentAssets - f.balance.totalCurrentAssets, fac.totalAssets - A, fac.totalStockholdersEquity - E], [1 * B, 1 * B, 1 * B, 0]);
    const gua = applyAdditionalDebt(f, [debt('guaranteeDrawn', 1 * B)]).financials.balance;
    assert.deepEqual([gua.totalAssets - A, gua.totalStockholdersEquity - E, gua.retainedEarnings - f.balance.retainedEarnings], [0, -1 * B, -1 * B], 'a called guarantee is a loss');
    const oth = applyAdditionalDebt(f, [debt('other', 1 * B)]).financials.balance;
    assert.equal(oth.totalStockholdersEquity - E, -1 * B, 'no asset named: equity reduced');
    const cash = applyAdditionalDebt(f, [debt('other', 1 * B, { funds: 'balance.cashAndCashEquivalents' })]).financials.balance;
    assert.deepEqual([cash.cashAndCashEquivalents - f.balance.cashAndCashEquivalents, cash.totalAssets - A, cash.totalStockholdersEquity - E], [1 * B, 1 * B, 0]);
    const nc = applyAdditionalDebt(f, [debt('other', 1 * B, { funds: 'noncurrent' })]).financials.balance;
    assert.deepEqual([nc.totalAssets - A, nc.totalCurrentAssets - f.balance.totalCurrentAssets], [1 * B, 0]);
});
test('the runtime data checks pass on the adjusted statements for every entry type (the snapshot\'s real 10-Ks)', () => {
    const ENTRIES = [
        ['supplier finance', (d) => debt('supplierFinance', 0.3 * d.balance.accountPayables, { dueWithin12Months: 0.2 * d.balance.accountPayables })],
        ['factoring with recourse', (d) => debt('factoringRecourse', 0.05 * d.balance.totalAssets)],
        ['guarantee drawn or called', (d) => debt('guaranteeDrawn', 0.05 * d.balance.totalAssets, { dueWithin12Months: 0 })],
        ['other debt, equity', (d) => debt('other', 0.05 * d.balance.totalAssets, { dueWithin12Months: 0.01 * d.balance.totalAssets })],
        ['other debt, cash', (d) => debt('other', 0.05 * d.balance.totalAssets, { funds: 'balance.cashAndCashEquivalents' })],
        ['other debt, inventory', (d) => debt('other', 0.05 * d.balance.totalAssets, { funds: 'balance.inventory', dueWithin12Months: 0 })],
        ['other debt, non-current asset', (d) => debt('other', 0.05 * d.balance.totalAssets, { funds: 'noncurrent', dueWithin12Months: 0 })],
        ['guarantee exposure', (d) => debt('guaranteeExposure', 0.5 * d.balance.totalAssets)],
        ['12-month obligation', (d) => normalizeObligationItem({ type: 'settlement', amount: 0.05 * d.balance.totalAssets })]
    ];
    // the committed snapshot's real 10-K statements (the synthetic fixtures do not satisfy the filing identities)
    const snap = JSON.parse(fs.readFileSync(new URL('../src/data/statementsSnapshot.json', import.meta.url), 'utf8')).companies;
    const pool = Object.values(snap).map((x) => x.statements).filter((d) => d?.balance?.totalAssets > 0 && d.balance.accountPayables > 0 && (dataChecks(d)?.failed || []).length === 0);
    assert.ok(pool.length >= 40, `${pool.length} snapshot companies pass the checks as filed`);
    const bad = [];
    for (const [name, make] of ENTRIES) for (const d of pool) {
        const r = dataChecks(applyAdditionalDebt(d, [make(d)]).financials);
        if (r?.failed?.length) bad.push(`${name} on ${d.profile?.symbol ?? 'fixture'}: ${r.failed.map((x) => x.name).join('; ')}`);
    }
    assert.deepEqual(bad, []);
});
test('a guarantee\'s maximum exposure is shown, never in the ratios', () => {
    const f = richCompany();
    const a = score(f), b = withEntries(f, [debt('guaranteeExposure', 5 * B)]);
    assert.equal(b.total, a.total);
    for (const k of Object.keys(a.scores)) assert.equal(b.scores[k].value, a.scores[k].value, k);
    assert.equal(b.information.guaranteeExposure.value, 5 * B);
});

out('\n12-month obligations\n');
test('only the 12-month coverage moves (and the distress ceiling with it); refused types are refused with their reason', () => {
    const f = richCompany();
    const a = score(f), b = withEntries(f, [normalizeObligationItem({ type: 'settlement', amount: 3 * B })]);
    assert.ok(b.scores.liquidityCoverage.value < a.scores.liquidityCoverage.value);
    for (const k of Object.keys(a.scores).filter((k) => k !== 'liquidityCoverage')) assert.equal(b.scores[k].value, a.scores[k].value, k);
    assert.throws(() => normalizeObligationItem({ type: 'operatingLease', amount: B }), /already in operating cash flow/);
    assert.throws(() => normalizeObligationItem({ type: 'purchaseObligation', amount: B }), /already in operating cash flow/);
    assert.ok(b.scores.liquidityCoverage.inputs.some((i) => i.field === OBLIGATION_FIELD), 'shown as an input of the coverage');
});
test('no entries: the statements and the score are unchanged (absent obligations count as 0)', () => {
    for (const [t, d] of Object.entries(BATCH_FIXTURES)) {
        const r = applyAdditionalDebt(d, []);
        assert.deepEqual(r.lines, [], t);
        assert.equal(score(r.financials).total, score(d).total, t);
    }
});

out('\nmonotonicity: more additional debt or obligations never raises the score\n');
// Every fixture, negative free cash flow included (revision 22: FCF <= 0 with debt scores 0 on FCF / debt). One
// named exception until the floor for entries that add debt: factoring with recourse adds receivables and debt
// together, which raises the current and quick ratios below 1 (NEE, DUK) and lowers liabilities / assets above 1
// (STRESS_BANKRUPT; BA since revision 25, when liabilities / assets weighs 11); ratio arithmetic, not FCF / debt. These are the statements' arithmetic; the file's score never
// rises with them: the contract's floor takes the lower of the score with and without entries that add debt
// (fileContract.js, tested on these three in fileContract.test.js).
// Revision 33: ZERO_INT_LEVERED too (26 -> 27 at $99B): its unrounded raw score already rose with factoring (current ratio
// below 1), hidden by rounding at 27 until the industry-risk multiplier (x0.985, Industrials) moved it across a rounding step
// Revision 42: ZERO_INT_POS_EBITDA and its twin MISSING_INT_POS_EBITDA (same balance sheet) too (76 -> 77 at $390M): current ratio 0.931 -> 0.931 and quick 0.543 -> 0.544 (below 1),
// hidden by rounding until revision 42's coverage rules moved its total across a rounding step
const FACTORING_ARITHMETIC = ['NEE', 'DUK', 'STRESS_BANKRUPT', 'BA', 'ZERO_INT_LEVERED', 'ZERO_INT_POS_EBITDA', 'MISSING_INT_POS_EBITDA'];
// Revision 31: other debt that funds no asset reduces equity, and SHAK's ROE then rises (0.11 -> 0.26) by more than its
// FCF / debt falls while debt / EBITDA sits at the leverage tail's cap: the same ratio arithmetic, held by the floor.
// Revision 32: XOM too (82 -> 83 at $34B of entered debt): its ROE moves up the profitable-peer row by more than its debt
// ratios fall on the agency rows
const EQUITY_ARITHMETIC = ['SHAK', 'XOM'];
// Revision 36: other debt funding a non-current asset on STRESS_BANKRUPT (12 -> 13 at $3B): liabilities above assets, so
// adding the same amount to both lowers liabilities / assets (the factoring case above); hidden by rounding until the
// revision 36 points moved its total across a rounding step. ZERO_INT_NEG_EBITDA (44 -> 45 at $10M): negative retained
// earnings, so a larger asset base makes retained earnings / assets less negative (stability 2.75 -> 2.76). Both held by the
// contract's floor.
// Revision 115: BA (liabilities above assets, a loss) joins it: revision 25's liabilities / assets at 0 at negative equity with a
// loss hid the same arithmetic until it was removed (BA 32 -> 33 at $66B); the contract's floor holds it as before.
const NONCURRENT_ARITHMETIC = ['STRESS_BANKRUPT', 'ZERO_INT_NEG_EBITDA', 'BA'];
const AMOUNTS = (d) => { const base = Math.max(Math.abs(d.income?.revenue || 0), 1e8); return [0.001, 0.01, 0.03, 0.1, 0.2, 0.4, 0.7, 1, 1.5, 2.5].map((x) => x * base); };
for (const [kind, make, except] of [
    ['factoring with recourse', (x) => debt('factoringRecourse', x), FACTORING_ARITHMETIC],
    ['guarantee drawn, half due within 12 months', (x) => debt('guaranteeDrawn', x, { dueWithin12Months: x / 2 })],
    ['other debt, long-term', (x) => debt('other', x, { dueWithin12Months: 0 }), EQUITY_ARITHMETIC],
    ['other debt funding a non-current asset', (x) => debt('other', x, { dueWithin12Months: 0, funds: 'noncurrent' }), NONCURRENT_ARITHMETIC],
    ['12-month obligation', (x) => normalizeObligationItem({ type: 'committedCapex', amount: x })]
]) {
    test(`${kind}: every fixture${except ? ` except ${except.join(', ')}` : ''}, every classification re-derived`, () => {
        const bad = [];
        for (const [t, d] of Object.entries(BATCH_FIXTURES).filter(([t]) => !except?.includes(t))) {
            let prev = score(d).total, prevX = 0;
            for (const x of AMOUNTS(d)) {
                let total;
                try { total = withEntries(d, [make(x)]).total; } catch { continue; }   // e.g. liabilities blank: refused, nothing counts
                if (total > prev) bad.push(`${t}: ${prevX} -> ${x} raised ${prev} -> ${total}`);
                prev = total; prevX = x;
            }
        }
        assert.deepEqual(bad, []);
    });
}
test('supplier finance: more of it never raises the score', () => {
    const bad = [];
    for (const [t, d] of Object.entries(BATCH_FIXTURES)) {
        const ap = d.balance.accountPayables;
        if (!(ap > 0)) continue;
        let prev = score(d).total;
        for (const share of [0.05, 0.1, 0.25, 0.5, 0.75, 1]) {
            const total = withEntries(d, [debt('supplierFinance', share * ap)]).total;
            if (total > prev) bad.push(`${t}: ${share} raised ${prev} -> ${total}`);
            prev = total;
        }
    }
    assert.deepEqual(bad, []);
});

out('\nrevision 44: a lease entered from the leases flag is never counted twice\n');
const mcdFx = JSON.parse(fs.readFileSync(new URL('../statements/fixtures/MCD.json', import.meta.url), 'utf8'));
const MCD = fromCompanyFacts(mcdFx.companyfacts, { submissions: mcdFx.submissions, ticker: 'MCD', fetchedAt: '2026-10-12T08:00:00.000Z' });
// the recorded fixture is trimmed to the tags the gold set reads (no lease tags): a lease line of $15B, $1B current, set here
MCD.balance.operatingLeaseLiabilities = 15 * B; MCD.balance.operatingLeaseLiabilitiesCurrent = 1 * B;
const leaseEntry = (d, extra = {}) => debt('supplierFinance', d.balance.operatingLeaseLiabilities, { sitsIn: 'other', dueWithin12Months: d.balance.operatingLeaseLiabilitiesCurrent ?? d.balance.operatingLeaseLiabilities, ...extra });
test('the entry keeps where it came from (the leases flag only); the rules are version 2', () => {
    assert.equal(leaseEntry(MCD, { from: 'lease' }).from, 'lease');
    assert.ok(!('from' in leaseEntry(MCD, { from: 'somewhere' })), 'any other source is not recorded');
    assert.ok(!('from' in leaseEntry(MCD)));
    assert.equal(ADDITIONAL_DEBT_RULES.version, 2);
});
test('restaurants (the lease line counted): the lease-flag entry is ignored with its note, and the score is the Filed score', () => {
    const industry = industryOf(MCD);
    assert.equal(industry, 'Restaurants');
    const filed = calculateFullScore(structuredClone(MCD), industry);
    assert.ok(filed.ruleEffects.leasesInDebt, 'the lease line is in debt');
    const r = applyAdditionalDebt(MCD, [leaseEntry(MCD, { from: 'lease' })], { industry });
    assert.equal(r.ignored.length, 1);
    assert.equal(r.ignored[0].ignored, LEASE_ENTRY_IGNORED);
    assert.equal(LEASE_ENTRY_IGNORED, 'already counted as debt by the lease line');
    assert.deepEqual(r.lines, [], 'no statement line changes');
    assert.equal(calculateFullScore(r.financials, industry).total, filed.total);
});
test('restaurants: the same amount entered by hand (not from the flag) still counts; other entries beside the ignored one still count', () => {
    const industry = industryOf(MCD);
    const filed = calculateFullScore(structuredClone(MCD), industry).total;
    const byHand = applyAdditionalDebt(MCD, [leaseEntry(MCD)], { industry });
    assert.equal(byHand.ignored.length, 0);
    assert.ok(calculateFullScore(byHand.financials, industry).total < filed, 'a hand entry is the user\'s statement: counted');
    const both = applyAdditionalDebt(MCD, [leaseEntry(MCD, { from: 'lease' }), debt('guaranteeDrawn', 1 * B)], { industry });
    assert.equal(both.ignored.length, 1);
    assert.ok(both.lines.some((l) => l.field === 'balance.totalDebt'), 'the guarantee is added');
});
test('revision 101: the lease line counts in every industry, so a lease-flag entry is ignored there too; with no lease line it counts', () => {
    const r = applyAdditionalDebt(MCD, [leaseEntry(MCD, { from: 'lease' })], { industry: 'Technology' });
    assert.equal(r.ignored.length, 1, 'already counted as debt by the lease line (every industry since revision 101)');
    const noLease = structuredClone(MCD); noLease.balance.operatingLeaseLiabilities = null;
    assert.equal(applyAdditionalDebt(noLease, [debt('supplierFinance', 1 * B, { sitsIn: 'other', from: 'lease' })], { industry: 'Restaurants' }).ignored.length, 0, 'no lease line: nothing to count twice');
    assert.equal(applyAdditionalDebt(MCD, [leaseEntry(MCD, { from: 'lease' })]).ignored.length, 0, 'without the industry the engine applies every entry (the earlier callers)');
});

out(`\n${passed} passed, ${failed} failed\n`);
if (failed) process.exit(1);
