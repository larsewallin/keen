// Gold set (data verification phase 2): File's SEC adapter, on the recorded companyfacts of 18 companies across the
// industry groups, must give every line as printed in the 10-K document (statements/fixtures/gold/<TICKER>.json,
// prepared by scripts/gold-prepare.mjs, listed with page references in docs/gold-set-2026-10.md for the hand check).
// Never calls SEC. Run: node statements/gold.test.js
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fromCompanyFacts } from './sec-adapter.js';
import { completeness } from './verify/completeness.js';
// revision 47: the gold set checks reading; a gold company that is refused by its classification (UNH, managed care: "not
// scored for now") is read with the measurement option, and its refusal is asserted on its own
const READ_ONLY = (gold) => (gold.ticker === 'UNH' ? { classificationRefusals: false } : {});

globalThis.fetch = () => { throw new Error('live network call in a test'); };
const out = process.stdout.write.bind(process.stdout);
let passed = 0, failed = 0;
function test(name, fn) {
    try { fn(); passed++; out(`  ✓ ${name}\n`); }
    catch (e) { failed++; out(`  ✗ ${name}\n      ${String(e.message).split('\n').slice(0, 6).join('\n      ')}\n`); }
}
const DIR = new URL('./fixtures/gold/', import.meta.url);
const FILES = fs.readdirSync(DIR).filter((f) => f.endsWith('.json')).sort();
// the extended gold set (2026-10-18, docs/gold-set-100-2026-10.md): 81 more companies, two thirds under $2B revenue, every
// line located by scripts/gold-prepare.mjs; lines the script could not place wait for a person and are not tested
const EXT = new URL('./fixtures/gold-extended/', import.meta.url);
const EXT_FILES = fs.readdirSync(EXT).filter((f) => f.endsWith('.json')).sort();
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const m = (v) => (isNum(v) ? `${(v / 1e6).toLocaleString('en-US', { maximumFractionDigits: 3 })}M` : 'blank');
// half of each printed unit ("1,234" in millions: 0.5M; "34.3" billion: 0.05B), summed over the printed parts
const unitOf = (x) => x.scale / 10 ** ((String(x.printed).match(/\.(\d+)/) || ['', ''])[1].length);
const slack = (line, gold) => (line.lines ? line.lines.reduce((a, x) => a + 0.51 * unitOf(x), 0)
    : (line.from || []).reduce((a, p) => a + slack(gold.lines[p] || {}, gold), 0) || 0.51e6);

out('gold set: File\'s figures against the printed 10-K\n');
test(`${FILES.length + EXT_FILES.length} companies, every industry group`, () => assert.ok(FILES.length + EXT_FILES.length >= 100, `only ${FILES.length + EXT_FILES.length} gold companies`));
for (const [dir, f] of [...FILES.map((x) => [DIR, x]), ...EXT_FILES.map((x) => [EXT, x])]) {
    const gold = JSON.parse(fs.readFileSync(new URL(f, dir), 'utf8'));
    // a refusal the fixture records (revision 34: a bank is refused) must stay a refusal with that code
    if (gold.refused) {
        test(`${gold.ticker} ${gold.form} FY${gold.fiscalYear}: refused (${gold.refused.code}), as recorded`, () => {
            assert.throws(() => fromCompanyFacts(gold.companyfacts, { submissions: gold.submissions, ticker: gold.ticker, fetchedAt: '2026-10-12T00:00:00.000Z', faceTags: gold.faceTags }), (e) => e.code === gold.refused.code);
        });
        continue;
    }
    test(`${gold.ticker} ${gold.form} FY${gold.fiscalYear}: every printed line, blanks stay blank, known differences as recorded`, () => {
        const st = fromCompanyFacts(gold.companyfacts, { submissions: gold.submissions, ticker: gold.ticker, fetchedAt: '2026-10-12T00:00:00.000Z', faceTags: gold.faceTags, ...READ_ONLY(gold) });
        assert.equal(st.period.accession, gold.accession, 'the fixture reads the gold filing');
        const bad = [];
        for (const [path, line] of Object.entries(gold.lines)) {
            const [s, k] = path.split('.');
            const file = st[s]?.[k];
            if (line.how === 'absent') { if (isNum(file)) bad.push(`${path}: File ${m(file)}, the gold says the filing's tags hold no such line`); continue; }
            if (line.how === 'unlocated' || !isNum(line.gold)) continue;
            // the extended set: the gold script infers the tax sign from pre-tax minus net income, which discontinued
            // operations break (SWX); the printed sign is ambiguous, so income tax is compared by size there
            const bySize = dir === EXT && path === 'income.incomeTaxExpense';
            const off = isNum(file) ? (bySize ? Math.abs(Math.abs(file) - Math.abs(line.gold)) : Math.abs(file - line.gold)) : Infinity;
            const tol = slack(line, gold);
            if (line.knownDifference) {
                // the difference is recorded with its reason (a pending finding); it may only change on purpose
                if (off <= tol) bad.push(`${path}: the known difference is gone (File ${m(file)} = gold ${m(line.gold)}); update the gold line and its finding`);
                if (isNum(line.knownDifference.file) && file !== line.knownDifference.file) bad.push(`${path}: File ${m(file)}, recorded ${m(line.knownDifference.file)}`);
                continue;
            }
            if (off > tol) bad.push(`${path}: File ${m(file)} vs printed ${m(line.gold)} (${line.how}${line.lines ? `: ${line.lines.map((x) => `"${x.label}" ${x.printed} p. ${x.page}`).join(' + ')}` : ''})`);
        }
        assert.deepEqual(bad, []);
    });
    // completeness (2026-10-18): the lines File builds from several printed lines hold every printed line of their role,
    // or the shortfall is a known, documented difference in the fixture
    test(`${gold.ticker}: complete: every printed borrowing, receivable, D&A and capex line read, or a documented difference`, () => {
        const st = fromCompanyFacts(gold.companyfacts, { submissions: gold.submissions, ticker: gold.ticker, fetchedAt: '2026-10-12T00:00:00.000Z', faceTags: gold.faceTags, ...READ_ONLY(gold) });
        const known = gold.completeness || {}, bad = [];
        const res = gold.faceTags?.rows ? completeness(st, gold.faceTags) : [];
        for (const c of res) {
            if (!c.complete && !known[c.path]?.reason) bad.push(`${c.path}: File ${m(c.read)} holds less than the printed ${m(c.printed)} (${c.rows.join(' + ')}); read it or document the difference`);
            if (c.complete && known[c.path]) bad.push(`${c.path}: the documented difference is gone; remove it from the fixture`);
        }
        for (const path of Object.keys(known)) if (!res.some((c) => c.path === path)) bad.push(`${path}: documented, but nothing of its role is printed`);
        assert.deepEqual(bad, []);
    });
}

out(`\n${passed} passed, ${failed} failed\n`);
if (failed) process.exit(1);
