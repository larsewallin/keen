// Omission never helps (owner, 2026-10-20 and 2026-10-21; brief 2.2): on every gold-set 10-K, read as the SEC client reads
// it and passed through the upload shape and the upload rules (statements/upload-rules.js), marking any one scored line
// "not provided" never raises the score above full data; any rise fails (owner, 2026-10-21: no tolerated case; a company
// with no borrowings marks interest "None"). Lines the upload requires (revenue, total assets, operating cash flow, net
// income, operating income; D&A with a cash-flow statement) give no score, which is not a rise. Never calls SEC.
// Run: node statements/omission.test.js
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fromCompanyFacts } from './sec-adapter.js';
import { earlierTenKs, yearFromEarlierTenK, historyFrom, bankruptcyFiledOf, HISTORY_YEARS } from './history.js';
import { toUploadShape, fromUploadShape, BLANK } from './upload-shape.js';
import { applyLineRules } from './lineRules.js';
import { applyUploadRules } from './upload-rules.js';
import { calculateFullScore, detectIndustry } from '../scoring-engine/index.js';
import { dataFingerprint } from '../src/lib/fileContract.js';

globalThis.fetch = () => { throw new Error('live network call in a test'); };
const out = process.stdout.write.bind(process.stdout);
let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; out(`  ✓ ${name}\n`); }
  catch (e) { failed++; out(`  ✗ ${name}\n      ${String(e.message).split('\n').slice(0, 12).join('\n      ')}\n`); }
}
const AT = '2026-10-14T00:00:00.000Z';
const REQUIRED = new Set(['income.revenue', 'balance.totalAssets', 'cashFlow.operatingCashFlow']);
const quiet = (f) => { const { log, warn, info } = console; console.log = console.warn = console.info = () => {}; try { return f(); } finally { Object.assign(console, { log, warn, info }); } };
const score = (st) => quiet(() => calculateFullScore(structuredClone(st), detectIndustry(st.profile?.sector, st.profile?.industry)));
// the upload's statements from a shape: the computed lines (the adapter's rules), then the upload rules; null when blocked
function uploadStatements(shape) {
  const st = fromUploadShape(JSON.parse(JSON.stringify(shape)));
  const done = applyLineRules(st, { prefix: 'upload: computed, ' });
  for (const p of Object.keys(done)) if (/^missing:/.test(st.sources.fields[p] || '')) delete st.sources.fields[p];
  return applyUploadRules(st, shape).blocked ? null : st;
}

out('omission never helps: the gold set, one scored line not provided at a time\n');
const rises = [];
let companies = 0, cases = 0;
const historyYears = [];
for (const dir of ['./fixtures/gold/', './fixtures/gold-extended/']) {
  const D = new URL(dir, import.meta.url);
  for (const file of fs.readdirSync(D).filter((x) => x.endsWith('.json')).sort()) {
    const f = JSON.parse(fs.readFileSync(new URL(file, D), 'utf8'));
    let sec;
    try {
      sec = quiet(() => fromCompanyFacts(f.companyfacts, { submissions: f.submissions, ticker: f.ticker, fetchedAt: AT, faceTags: f.faceTags || null }));
    } catch { continue; }   // no score on the SEC path (a bank): the equivalence test covers it
    const years = [];
    for (const e of earlierTenKs(f.submissions, { before: sec.period.filed ?? '9999-12-31' }).slice(0, HISTORY_YEARS + 2)) {
      if (historyFrom(years, sec.period.end).length >= HISTORY_YEARS) break;
      years.push(quiet(() => yearFromEarlierTenK(f.companyfacts, f.submissions, e, { ticker: f.ticker })));
    }
    sec.history = historyFrom(years, sec.period.end);
    historyYears.push(...sec.history.map((y) => ({ ticker: f.ticker, y, sec })));
    sec.bankruptcyFiled = bankruptcyFiledOf(f.submissions, AT);
    const shape = toUploadShape(sec), full = uploadStatements(shape);
    if (!full) continue;
    companies++;
    const base = score(full);
    for (const [path, v] of Object.entries(shape.lines)) {
      if (v === null || REQUIRED.has(path)) continue;
      cases++;
      const x = JSON.parse(JSON.stringify(shape));
      x.lines[path] = null; x.blanks[path] = BLANK.notProvided; delete x.basis[path];
      const st = uploadStatements(x);
      if (!st) continue;   // blocked (D&A required): no score
      const r = score(st);
      if (r.total <= base.total) continue;
      rises.push(`${f.ticker} ${path}: ${base.total} -> ${r.total}`);
    }
  }
}
test(`no rise at all (${cases} cases on ${companies} gold-set 10-Ks)`, () => assert.deepEqual(rises, []));
// revision 110 (owner, 2026-10-27): each history year carries its cost of revenue, receivables, inventory and payables,
// inside the fingerprint (null where blank)
test('the history reader: the four working-capital lines on every earlier year, inside the fingerprint', () => {
  const KEYS = ['costOfRevenue', 'receivables', 'inventory', 'payables'];
  assert.ok(historyYears.length >= 150, `${historyYears.length} years`);
  for (const { ticker, y } of historyYears) for (const k of KEYS) assert.ok(k in y && (y[k] === null || Number.isFinite(y[k])), `${ticker} ${y.periodEnd} ${k}`);
  assert.ok(historyYears.filter(({ y }) => Number.isFinite(y.payables)).length >= historyYears.length * 0.8, 'payables read on most years');
  const { sec } = historyYears.find(({ y }) => Number.isFinite(y.payables));
  const moved = structuredClone(sec); moved.history[0].payables = (moved.history[0].payables ?? 0) + 1;
  assert.notEqual(dataFingerprint(sec), dataFingerprint(moved));
});
test('every gold-set 10-K the SEC path scores was compared', () => assert.ok(companies >= 95, `${companies} compared`));
out(`\n${passed} passed, ${failed} failed\n`);
if (failed) process.exit(1);
