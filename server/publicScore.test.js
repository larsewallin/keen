// Public scoring (owner, 2026-11-08; docs/public-launch-step0-2026-11.md, part 2): the switch and the status answer, the
// Turnstile check, the per-visitor and global limits, the rows recorded (hashed), and the public SEC client giving way.
// A memory database, a fake Turnstile and a fake SEC; nothing is fetched. Run: node server/publicScore.test.js
import assert from 'node:assert/strict';
import { createMemoryDb } from './memoryDb.js';
import { publicGate, publicSettings, visitorOf, verifyTurnstile, PUBLIC_LIMITS, PUBLIC_MAX_WAIT_S, PUBLIC_MESSAGES, TURNSTILE_ACTION, TURNSTILE_VERIFY_URL } from './publicScore.js';
import { sourceHashOf } from './accessRequests.js';
import { handlePublicScore } from './http.js';
import { createSharedSec, MAX_WAIT_S } from './secShared.js';

console.log = console.warn = () => {};
const out = process.stdout.write.bind(process.stdout);
let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); passed++; out(`  ✓ ${name}\n`); }
  catch (e) { failed++; out(`  ✗ ${name}\n      ${String(e.message).split('\n').slice(0, 4).join('\n      ')}\n`); }
}
const KEY = 'test-service-key';
const NOW = new Date();   // the memory database stamps rows with the clock, as the database's default does
const pass = async () => true;
const gate = (db, { address = '203.0.113.7', fresh = true, verify = pass, now = NOW, ticker = 'MCD' } = {}) =>
  publicGate(db, { ticker, token: 'tok', address, key: KEY, secret: 's', isFresh: async () => fresh, verify, now });
const code = async (p) => { try { await p; return 'ok'; } catch (e) { return `${e.status} ${e.code}`; } };
// a fake response object for the handler
function call(handler, url, env, headers = {}) {
  return new Promise((resolve) => {
    const res = { headers: {}, statusCode: 0, setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, end(body) { resolve({ status: this.statusCode, headers: this.headers, body: JSON.parse(body) }); } };
    handler({ method: 'GET', url, headers }, res, env);
  });
}

out('\npublic scoring: the switch and the status answer\n');
await test('off unless FILE_PUBLIC_SCORING=on and both Turnstile keys are set', () => {
  assert.equal(publicSettings({}).on, false);
  assert.equal(publicSettings({ FILE_PUBLIC_SCORING: 'on' }).on, false);
  assert.equal(publicSettings({ FILE_PUBLIC_SCORING: 'on', FILE_TURNSTILE_SITE_KEY: 'site' }).on, false);
  assert.equal(publicSettings({ FILE_PUBLIC_SCORING: 'yes', FILE_TURNSTILE_SITE_KEY: 'site', FILE_TURNSTILE_SECRET: 's' }).on, false);
  assert.equal(publicSettings({ FILE_PUBLIC_SCORING: 'on', FILE_TURNSTILE_SITE_KEY: 'site', FILE_TURNSTILE_SECRET: 's' }).on, true);
});
await test('the status answer: { on: false } and no site key while off; a ticker is 404 while off', async () => {
  const env = { FILE_TURNSTILE_SITE_KEY: 'site-key-visible', FILE_TURNSTILE_SECRET: 'secret-never-sent' };
  const st = await call(handlePublicScore, '/api/public-score', env);
  assert.equal(st.status, 200); assert.deepEqual(st.body, { on: false });
  assert.equal(st.headers['cache-control'], 'no-store');
  const t = await call(handlePublicScore, '/api/public-score?ticker=MCD', env);
  assert.equal(t.status, 404);
});
await test('on without Keen\'s Supabase configured (local mode) still answers off: the limits need the database', async () => {
  const env = { FILE_PUBLIC_SCORING: 'on', FILE_TURNSTILE_SITE_KEY: 'site', FILE_TURNSTILE_SECRET: 's' };
  assert.deepEqual((await call(handlePublicScore, '/api/public-score', env)).body, { on: false });
  assert.equal((await call(handlePublicScore, '/api/public-score?ticker=MCD', env)).status, 404);
});
await test('the secret is never in an answer', async () => {
  const st = await call(handlePublicScore, '/api/public-score', { FILE_PUBLIC_SCORING: 'on', FILE_TURNSTILE_SITE_KEY: 'site', FILE_TURNSTILE_SECRET: 'secret-never-sent' });
  assert.ok(!JSON.stringify(st).includes('secret-never-sent'));
});
await test('POST is refused', async () => {
  const r = await new Promise((resolve) => { const res = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(b) { resolve({ status: this.statusCode, body: JSON.parse(b) }); } }; handlePublicScore({ method: 'POST', url: '/api/public-score', headers: {} }, res, {}); });
  assert.equal(r.status, 405);
});

out('\npublic scoring: the Turnstile check\n');
await test('a failed or missing check is 403 and records nothing', async () => {
  const db = createMemoryDb();
  assert.equal(await code(gate(db, { verify: async () => false })), '403 bot-check');
  assert.equal(db._publicRequests.length, 0);
});
await test('verifyTurnstile: posts the secret and token to Cloudflare, passes only on success for the public score\'s action', async () => {
  const sent = [];
  const fetchImpl = (answer) => async (url, init) => { sent.push({ url, init }); return { ok: true, json: async () => answer }; };
  assert.equal(await verifyTurnstile({ token: 't1', secret: 'live-secret', fetchImpl: fetchImpl({ success: true, action: TURNSTILE_ACTION }) }), true);
  assert.equal(sent[0].url, TURNSTILE_VERIFY_URL);
  assert.equal(sent[0].init.method, 'POST');
  const form = new URLSearchParams(sent[0].init.body);
  assert.deepEqual([form.get('secret'), form.get('response'), form.get('remoteip')], ['live-secret', 't1', null]);   // the visitor's address is not sent
  assert.equal(await verifyTurnstile({ token: 't2', secret: 'live-secret', fetchImpl: fetchImpl({ success: true, action: 'other' }) }), false);
  assert.equal(await verifyTurnstile({ token: 't3', secret: 'live-secret', fetchImpl: fetchImpl({ success: false }) }), false);
  // Cloudflare's published always-pass test secret, for local development
  assert.equal(await verifyTurnstile({ token: 't4', secret: '1x0000000000000000000000000000000AA', fetchImpl: fetchImpl({ success: true, action: 'test' }) }), true);
});
await test('verifyTurnstile: no token, or one too long, fails without asking Cloudflare', async () => {
  let asked = 0;
  const fetchImpl = async () => { asked++; return { ok: true, json: async () => ({ success: true, action: TURNSTILE_ACTION }) }; };
  assert.equal(await verifyTurnstile({ token: null, secret: 's', fetchImpl }), false);
  assert.equal(await verifyTurnstile({ token: 'x'.repeat(2049), secret: 's', fetchImpl }), false);
  assert.equal(asked, 0);
});
await test('verifyTurnstile: Cloudflare unreachable is 503, never a pass', async () => {
  assert.equal(await code(verifyTurnstile({ token: 't', secret: 's', fetchImpl: async () => { throw new Error('down'); } })), '503 bot-check-unavailable');
  assert.equal(await code(verifyTurnstile({ token: 't', secret: 's', fetchImpl: async () => ({ ok: false, status: 500 }) })), '503 bot-check-unavailable');
});

out('\npublic scoring: the limits\n');
await test(`${PUBLIC_LIMITS.perSourcePerHour} scores an hour per visitor; the next is 429 with the sign-up message`, async () => {
  const db = createMemoryDb();
  for (let i = 0; i < PUBLIC_LIMITS.perSourcePerHour; i++) assert.equal(await code(gate(db)), 'ok');
  try { await gate(db); assert.fail('not limited'); } catch (e) { assert.equal(e.status, 429); assert.equal(e.message, PUBLIC_MESSAGES.visitorLimit); }
  assert.equal(await code(gate(db, { address: '198.51.100.4' })), 'ok');   // another visitor is not limited
});
await test(`${PUBLIC_LIMITS.perSourcePerDay} a day per visitor, across the hours`, async () => {
  const db = createMemoryDb();
  const sh = sourceHashOf('203.0.113.7', KEY);
  for (let h = 0; h < 3; h++) for (let i = 0; i < 10; i++) db._publicRequests.push({ source_hash: sh, sec_read: false, at: new Date(NOW.getTime() - (h * 3 + 2) * 3600e3).toISOString() });
  assert.equal(await code(gate(db)), '429 visitor-limit');
  // a day later the oldest have dropped out of the window
  assert.equal(await code(gate(db, { now: new Date(NOW.getTime() + 864e5 - 3 * 3600e3) })), 'ok');
});
await test('cached answers count toward the visitor\'s limit too', async () => {
  const db = createMemoryDb();
  for (let i = 0; i < PUBLIC_LIMITS.perSourcePerHour; i++) await gate(db, { fresh: true });
  assert.equal(await code(gate(db, { fresh: true })), '429 visitor-limit');
});
await test(`all public requests: ${PUBLIC_LIMITS.totalPerHour} an hour, then 503 busy`, async () => {
  const db = createMemoryDb();
  const at = new Date(NOW.getTime() - 60e3).toISOString();
  for (let i = 0; i < PUBLIC_LIMITS.totalPerHour; i++) db._publicRequests.push({ source_hash: `h${i}`, sec_read: false, at });
  assert.equal(await code(gate(db)), '503 busy');
});
await test(`SEC reads: ${PUBLIC_LIMITS.secReadsPerHour} an hour and ${PUBLIC_LIMITS.secReadsPerDay} a day, only for statements not in the cache`, async () => {
  const db = createMemoryDb();
  const at = new Date(NOW.getTime() - 60e3).toISOString();
  for (let i = 0; i < PUBLIC_LIMITS.secReadsPerHour; i++) db._publicRequests.push({ source_hash: `h${i}`, sec_read: true, at });
  assert.equal(await code(gate(db, { fresh: false })), '503 busy');
  assert.equal(await code(gate(db, { fresh: true })), 'ok');   // a cached ticker needs no SEC read
  const db2 = createMemoryDb();
  for (let i = 0; i < PUBLIC_LIMITS.secReadsPerDay; i++) db2._publicRequests.push({ source_hash: `h${i}`, sec_read: true, at: new Date(NOW.getTime() - (2 + (i % 20)) * 3600e3).toISOString() });
  assert.equal(await code(gate(db2, { fresh: false })), '503 busy');
});
await test('a request is recorded once, as a keyed hash of the visitor, with whether it needed SEC; old rows are pruned', async () => {
  const db = createMemoryDb();
  db._publicRequests.push({ source_hash: 'old', sec_read: false, at: new Date(Date.now() - 3 * 864e5).toISOString() });
  await gate(db, { fresh: false });
  assert.deepEqual(db._publicRequests.map((r) => [r.source_hash, r.sec_read]), [[sourceHashOf('203.0.113.7', KEY), true]]);
  assert.ok(!JSON.stringify(db._publicRequests).includes('203.0.113.7'));
  assert.match(db._publicRequests[0].source_hash, /^[0-9a-f]{64}$/);   // the migration's check
});
await test('the limits come after the bot check: a refused check never counts against the visitor', async () => {
  const db = createMemoryDb();
  for (let i = 0; i < 20; i++) await code(gate(db, { verify: async () => false }));
  assert.equal(await code(gate(db)), 'ok');
});

out('\npublic scoring: the visitor\n');
await test('IPv4 as is; IPv6 by its /64; an IPv4-mapped address as its IPv4', () => {
  assert.equal(visitorOf('203.0.113.7'), '203.0.113.7');
  assert.equal(visitorOf('2001:db8:85a3:12:1:2:3:4'), '2001:db8:85a3:12::/64');
  assert.equal(visitorOf('2001:0db8:85a3:0012:ffff::1'), '2001:db8:85a3:12::/64');
  assert.equal(visitorOf('2001:db8::1'), '2001:db8:0:0::/64');
  assert.equal(visitorOf('2001:db8::'), visitorOf('2001:db8:0:0:9::1'));
  assert.equal(visitorOf('::ffff:198.51.100.4'), '198.51.100.4');
  assert.equal(visitorOf('fe80::1%en0'), 'fe80:0:0:0::/64');
  assert.equal(visitorOf(''), 'unknown');
});
await test('two addresses in one IPv6 /64 share one limit', async () => {
  const db = createMemoryDb();
  for (let i = 0; i < PUBLIC_LIMITS.perSourcePerHour; i++) await gate(db, { address: `2001:db8:1:2::${(i + 1).toString(16)}` });
  assert.equal(await code(gate(db, { address: '2001:db8:1:2:ffff::9' })), '429 visitor-limit');
  assert.equal(await code(gate(db, { address: '2001:db8:1:3::1' })), 'ok');
});

out('\npublic scoring: the public SEC client gives way\n');
await test(`visitors give way at ${PUBLIC_MAX_WAIT_S} s in the shared queue; signed-in users wait up to ${MAX_WAIT_S} s`, async () => {
  const mk = (maxWaitS) => createSharedSec({ db: { takeSecToken: async () => 2, secCacheGet: async () => null, secCacheSet: async () => {} }, userAgent: 'Keen test test@example.com', fetchImpl: async () => { throw new Error('not reached'); }, sleep: async () => {}, ...(maxWaitS ? { maxWaitS } : {}) });
  assert.equal(await code(mk(PUBLIC_MAX_WAIT_S)('MCD')), 'undefined sec-busy');
  // the signed-in client waits the 2 s and goes on to SEC (here the fake SEC throws: a different error, not "busy")
  const e = await code(mk(null)('MCD'));
  assert.notEqual(e, 'undefined sec-busy');
});
await test('isFresh: true only for statements in the cache under 24 hours old', async () => {
  const now = Date.parse('2026-11-09T12:00:00Z');
  const rows = { fresh: { value: {}, fetched_at: '2026-11-09T01:00:00Z' }, old: { value: {}, fetched_at: '2026-11-08T01:00:00Z' } };
  const sec = createSharedSec({ db: { secCacheGet: async (k) => (k.endsWith(':NEW') ? rows.fresh : k.endsWith(':OLD') ? rows.old : null) }, userAgent: 'x', now: () => now });
  assert.equal(await sec.isFresh('NEW'), true);
  assert.equal(await sec.isFresh('OLD'), false);
  assert.equal(await sec.isFresh('NONE'), false);
});

out(`\n${passed} passed, ${failed} failed\n`);
if (failed) process.exit(1);
