// Tests for private companies on the upload path (statements/privateCompany.js; owner, 2026-10-21). Run:
// node statements/privateCompany.test.js
// (2) of the owner's decision: no SEC path (fetch, refresh, older-revision lookup, signals) ever runs on a PRIVATE: id.
// Every entry point is called with a PRIVATE: id and a fetch that fails the test if it is ever called.
import assert from 'node:assert/strict';

const mem = new Map();
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k),
    clear: () => mem.clear(), key: (i) => [...mem.keys()][i] ?? null, get length() { return mem.size; }
  }
});
let fetched = 0;
const noFetch = () => { fetched++; throw new Error('a SEC request was made for a private company'); };
globalThis.fetch = noFetch;

const P = await import('./privateCompany.js');
const { createSecClient } = await import('./sec-fetch.js');
const { statementsResponse } = await import('./handler.js');
const { createSharedSec } = await import('../server/secShared.js');
const { fetchStatements, loadStatements } = await import('../src/lib/statementsSource.js');
const C = await import('../src/lib/fileContract.js');

console.log = console.warn = () => {};
const out = process.stdout.write.bind(process.stdout);
let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); passed++; out(`  ✓ ${name}\n`); }
  catch (e) { failed++; out(`  ✗ ${name}\n      ${String(e.message).split('\n').slice(0, 4).join('\n      ')}\n`); }
}
const ID = '0b6d7c1e-3a2f-4c55-9d1e-2f3a4b5c6d7e';
const T = P.privateTicker(ID);

out('private companies (upload path)\n');
await test('a private company\'s ticker is PRIVATE:<uuid>; anything else is refused as an id', () => {
  assert.equal(T, `PRIVATE:${ID}`);
  assert.ok(P.isPrivateTicker(T) && P.isPrivateTicker(`private:${ID}`) && !P.isPrivateTicker('MCD') && !P.isPrivateTicker(null));
  assert.equal(P.privateIdOf(T), ID);
  assert.throws(() => P.privateTicker('acme'), /random UUID/);
});

await test('the duplicate check: names match after case, punctuation, "the" and legal forms, or within 2 edits', () => {
  const list = [{ id: 'a', name: 'Acme Widgets, Inc.' }, { id: 'b', name: 'Northwind Traders LLC' }, { id: 'c', name: 'Blue Harbor Foods' }];
  assert.equal(P.nameKey('The Acme Widgets, Inc.'), 'acmewidgets');
  assert.deepEqual(P.similarCompanies('ACME WIDGETS', list).map((c) => c.id), ['a']);
  assert.deepEqual(P.similarCompanies('Acme Widgets Holdings Corp', list).map((c) => c.id), ['a']);
  assert.deepEqual(P.similarCompanies('Northwind Trader', list).map((c) => c.id), ['b'], 'one edit');
  assert.deepEqual(P.similarCompanies('Blue Harbour Foods Ltd', list).map((c) => c.id), ['c'], 'a spelling variant');
  assert.deepEqual(P.similarCompanies('Contoso Pharma', list), [], 'a different company');
  assert.deepEqual(P.similarCompanies('', list), []);
  assert.deepEqual(P.similarCompanies('Co', [{ id: 'x', name: 'Co' }, { id: 'y', name: 'Coastal Logistics' }]).map((c) => c.id), ['x'], 'a short name is not matched by containment');
});

out('\nno SEC path runs on a PRIVATE: id\n');
await test('the SEC client: statements (with signals, history, going-concern reads) and the ticker lookup refuse before any request', async () => {
  const client = createSecClient({ userAgent: 'Keen test test@example.com', fetchImpl: noFetch });
  await assert.rejects(client.statements(T), (e) => e.code === 'private-company');
  await assert.rejects(client.cikFor(T), (e) => e.code === 'private-company');
  const b = await client.batch([T]);
  assert.equal(b[0].error.code, 'private-company');
  assert.equal(fetched, 0);
});
await test('GET /api/statements answers 400 private-company without a client', async () => {
  const r = await statementsResponse({ ticker: T }, {}, { client: { statements: () => { fetched++; throw new Error('called'); } } });
  assert.equal(r.status, 400); assert.equal(r.body.error.code, 'private-company');
  assert.equal(fetched, 0);
});
await test('the shared SEC cache (the server\'s statements, refresh) refuses before the cache or the limiter', async () => {
  let dbCalls = 0;
  const db = { secCacheGet: async () => { dbCalls++; return null; }, secCacheSet: async () => { dbCalls++; }, takeSecToken: async () => { dbCalls++; return 0; } };
  const sec = createSharedSec({ db, userAgent: 'Keen test test@example.com', fetchImpl: noFetch });
  await assert.rejects(sec(T), (e) => e.code === 'private-company');
  assert.equal(dbCalls, 0); assert.equal(fetched, 0);
});
await test('the browser: the statements service and its cache refuse', async () => {
  await assert.rejects(fetchStatements(T, { fetchImpl: noFetch }), (e) => e.code === 'private-company');
  await assert.rejects(loadStatements(T, { fetchImpl: noFetch }), (e) => e.code === 'private-company');
  assert.equal(fetched, 0);
});
await test('the contract: openFile by ticker (also the older-revision re-score, which opens the ticker again) refuses on SEC and FMP', async () => {
  await assert.rejects(C.openFile(T), (e) => e.code === 'private-company');
  await assert.rejects(C.openFile(T, { source: 'fmp', raw: {} }), (e) => e.code === 'private-company');
  await assert.rejects(C.openFile(`private:${ID}`), (e) => e.code === 'private-company', 'in any case');
  assert.equal(fetched, 0);
});

out(`\n${passed} passed, ${failed} failed\n`);
if (failed) process.exit(1);
