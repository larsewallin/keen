// Tests for router.js (parseHash, href). Run: node src/lib/router.test.js
import assert from 'node:assert/strict';
import { parseHash, href } from './router.js';

const out = process.stdout.write.bind(process.stdout);
let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; out(`  ✓ ${name}\n`); }
  catch (e) { failed++; out(`  ✗ ${name}\n      ${String(e.message).split('\n').slice(0, 4).join('\n      ')}\n`); }
}
out('\nrouter\n');
test('top-level pages and home', () => {
  for (const n of ['score', 'files', 'connectors', 'docs', 'settings']) assert.deepEqual(parseHash(`#/${n}`), { name: n, params: {} });
  assert.deepEqual(parseHash('#/about'), { name: 'docs', params: {} }, 'the About page was removed (owner, 2026-11-10): old links open Documentation');
  assert.equal(parseHash('').name, 'home'); assert.equal(parseHash('#/').name, 'home'); assert.equal(parseHash('#/files/').name, 'files');
});
test('an About section (links from the Score tab)', () => {
  assert.deepEqual(parseHash('#/about/bands'), { name: 'docs', params: { section: 'bands' } });
  assert.deepEqual(parseHash('#/docs/bands'), { name: 'docs', params: { section: 'bands' } });
  assert.deepEqual(parseHash('#/docs/ratios'), { name: 'docs', params: { section: 'ratios' } });
  assert.deepEqual(parseHash('#/about/bands/BusinessServices'), { name: 'docs', params: { section: 'bands', group: 'BusinessServices' } });
  assert.deepEqual(parseHash('#/docs/bands/BusinessServices'), { name: 'docs', params: { section: 'bands', group: 'BusinessServices' } });
  // owner, 2026-10-28: a sub-sector's benchmarks in Industries and benchmarks
  assert.deepEqual(parseHash('#/docs/industries/U1'), { name: 'docs', params: { section: 'industries', group: 'U1' } });
  assert.deepEqual(parseHash('#/docs/industries'), { name: 'docs', params: { section: 'industries' } });
  assert.equal(parseHash('#/about/scale/x').name, 'not-found'); assert.equal(parseHash('#/about/bands/x-1').name, 'not-found'); assert.equal(parseHash('#/about/Bands!').name, 'not-found');
});
test('a company file and its tabs; the default tab is score', () => {
  const id = 'file_AAPL_3b1f0000-0000-4000-8000-000000000000';
  assert.deepEqual(parseHash(`#/file/${id}`), { name: 'file', params: { id, tab: 'score' } });
  for (const tab of ['score', 'statements', 'adjustments', 'sources']) assert.equal(parseHash(`#/file/${id}/${tab}`).params.tab, tab);
  assert.equal(parseHash(`#/file/${id}/nope`).name, 'not-found');
  assert.equal(parseHash(href(`/file/${id}/sources`)).params.id, id, 'href round-trips');
});
test('the public score (owner, 2026-11-08): a ticker, upper-cased, and the three read-only tabs; the sign-in page', () => {
  assert.deepEqual(parseHash('#/company/mcd'), { name: 'company', params: { ticker: 'MCD', tab: 'score' } });
  assert.deepEqual(parseHash('#/company/BRK.B/statements'), { name: 'company', params: { ticker: 'BRK.B', tab: 'statements' } });
  assert.equal(parseHash('#/company/MCD/sources').params.tab, 'sources');
  assert.equal(parseHash('#/company/MCD/adjustments').name, 'not-found', 'no Adjustments tab without an account');
  assert.equal(parseHash('#/company/TOO-LONG-TICKER').name, 'not-found');
  assert.equal(parseHash('#/company').name, 'not-found');
  assert.deepEqual(parseHash('#/signin'), { name: 'signin', params: {} });
});
test('extra routes exist only when the caller registers them (App: the internal route, dev builds only)', () => {
  assert.equal(parseHash('#/internal/test-results').name, 'not-found');
  assert.equal(parseHash('#/internal/test-results', { extra: { 'internal/test-results': 'test-results' } }).name, 'test-results');
  assert.equal(parseHash('#/constructor', { extra: {} }).name, 'not-found', 'no prototype keys');
});
test('unknown paths are not found, never a crash', () => {
  for (const h of ['#/x', '#/file', '#/score/extra', '#/a/b/c/d', '#/%E0%A4%A']) assert.equal(parseHash(h).name, 'not-found', h);
});
out(`\n${passed} passed, ${failed} failed\n`);
if (failed) process.exit(1);
