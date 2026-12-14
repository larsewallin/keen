// Tests for the shared SEC layer (server/secShared.js): the wait cap on File's shared limiter and the cache fallback.
// A fake database and a fake SEC; nothing is fetched. Run: node server/secShared.test.js
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createSharedSec, MAX_WAIT_S } from './secShared.js';

console.log = console.warn = () => {};
const out = process.stdout.write.bind(process.stdout);
let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); passed++; out(`  ✓ ${name}\n`); }
  catch (e) { failed++; out(`  ✗ ${name}\n      ${String(e.message).split('\n').slice(0, 4).join('\n      ')}\n`); }
}
const fx = JSON.parse(fs.readFileSync(new URL('../statements/fixtures/MCD.json', import.meta.url), 'utf8'));
const NOW = Date.parse('2026-10-14T12:00:00Z');

// waits: the limiter's answers in order (seconds); cache: a sec_cache row or null.
function setup({ waits = [], cache = null } = {}) {
  const calls = { fetch: 0, sleeps: [] };
  const db = {
    takeSecToken: async () => (waits.length ? waits.shift() : 0),
    secCacheGet: async () => cache,
    secCacheSet: async () => {},
  };
  const fetchImpl = async (url) => {
    calls.fetch++;
    (calls.urls ||= []).push(url);
    // filing documents (the face statements, revision 15 D9): not served here; the lookup goes on without them
    if (url.includes('/Archives/')) return { ok: false, status: 404, headers: { get: () => null } };
    const body = url.includes('company_tickers') ? { 0: { ticker: 'MCD', cik_str: 63908, title: "McDonald's" } }
      : url.includes('submissions') ? fx.submissions : fx.companyfacts;
    return { ok: true, status: 200, headers: { get: () => null }, json: async () => body };
  };
  const sec = createSharedSec({ db, userAgent: 'File test test@example.com', fetchImpl, sleep: async (ms) => { calls.sleeps.push(ms); }, now: () => NOW });
  return { sec, calls };
}
const STALE = { value: { ticker: 'MCD', stale: true }, fetched_at: new Date(NOW - 3 * 24 * 3600 * 1000).toISOString() };

out('SEC wait cap\n');
await test(`the cap is 5 seconds`, () => assert.equal(MAX_WAIT_S, 5));
await test('a wait above 5 s: no wait, no SEC request, "SEC is busy"', async () => {
  const { sec, calls } = setup({ waits: [6] });
  await assert.rejects(sec('MCD'), (e) => e.code === 'sec-busy' && /SEC is busy/.test(e.message));
  assert.equal(calls.fetch, 0);
  assert.deepEqual(calls.sleeps, []);
});
await test('a wait of 5.01 s is refused too', async () => {
  const { sec, calls } = setup({ waits: [5.01] });
  await assert.rejects(sec('MCD'), (e) => e.code === 'sec-busy');
  assert.equal(calls.fetch, 0);
});
await test('a wait above 5 s with a stale cache: the cached statements, marked stale', async () => {
  const { sec, calls } = setup({ waits: [8], cache: STALE });
  const r = await sec('MCD');
  assert.equal(r.origin, 'cache (stale)');
  assert.equal(r.statements.stale, true);
  assert.equal(calls.fetch, 0);
});
await test('a wait of 5 s or less: waits, then fetches from SEC', async () => {
  const { sec, calls } = setup({ waits: [4.9, 5, 0] });
  const r = await sec('MCD');
  assert.equal(r.origin, 'sec');
  // revision 36: plus the FilingSummary of each earlier 10-K read for the history (two in this fixture)
  // owner, 2026-10-26: plus the filing's index for the tagged undrawn credit lines (statements/creditLines.js; no instance in this fixture)
  assert.equal(calls.fetch, 7, 'tickers, submissions, companyfacts, the filing\'s FilingSummary (face tags), two earlier 10-Ks\' FilingSummary and the filing\'s index');
  assert.ok(calls.urls.slice(4, 6).every((u) => /FilingSummary\.xml$/.test(u)), 'the history reads earlier 10-Ks\' face statements');
  assert.match(calls.urls[6], /index\.json$/);
  assert.match(calls.urls[3], /FilingSummary\.xml$/);
  assert.ok(calls.sleeps.includes(4900) && calls.sleeps.includes(5000));
});
await test('a fresh cache is used without asking the limiter', async () => {
  const { sec, calls } = setup({ waits: [99], cache: { ...STALE, fetched_at: new Date(NOW - 3600 * 1000).toISOString() } });
  assert.equal((await sec('MCD')).origin, 'cache');
  assert.equal(calls.fetch, 0);
});

out(`\n${passed} passed, ${failed} failed\n`);
if (failed) process.exit(1);
