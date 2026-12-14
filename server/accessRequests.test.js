// Beta access requests (owner, 2026-10-19, item 5): validation, the honeypot, the rate limits, what is stored.
import assert from 'node:assert/strict';
import { createMemoryDb } from './memoryDb.js';
import { submitAccessRequest, validAccessRequest, sourceHashOf, ACCESS_REQUEST_LIMITS } from './accessRequests.js';
import { handleAccessRequest } from './http.js';

let passed = 0, failed = 0;
const out = (s) => process.stdout.write(s);
async function test(name, fn) {
  try { await fn(); passed++; out(`  ✓ ${name}\n`); } catch (e) { failed++; out(`  ✗ ${name}\n      ${e.message}\n`); }
}
out('\nbeta access requests\n');
const KEY = 'test-key';
const ok = { email: 'buyer@example.com', company: 'Example Co', note: 'Trade credit for our distributors' };

await test('a valid request is stored with email, company and note; the address only as a keyed hash', async () => {
  const db = createMemoryDb();
  assert.deepEqual(await submitAccessRequest(db, { body: ok, address: '203.0.113.7', key: KEY }), { received: true });
  const [row] = db._accessRequests;
  assert.equal(row.email, ok.email); assert.equal(row.company, ok.company); assert.equal(row.note, ok.note);
  assert.equal(row.source_hash, sourceHashOf('203.0.113.7', KEY)); assert.match(row.source_hash, /^[0-9a-f]{64}$/);
  assert.ok(!JSON.stringify(row).includes('203.0.113.7'), 'the address itself is never stored');
  const listed = await db.listAccessRequests();
  assert.equal(listed[0].email, ok.email); assert.equal(listed[0].source_hash, undefined, 'the owner\'s list leaves the hash out');
});
await test('validation: a valid email and a company are required; the note is optional and limited', async () => {
  assert.throws(() => validAccessRequest({ ...ok, email: 'not-an-email' }), /valid email/);
  assert.throws(() => validAccessRequest({ ...ok, company: '  ' }), /company/);
  assert.throws(() => validAccessRequest({ ...ok, note: 'x'.repeat(ACCESS_REQUEST_LIMITS.noteMax + 1) }), /note/);
  assert.equal(validAccessRequest({ ...ok, note: '' }).note, null);
});
await test('honeypot: a filled hidden field is answered as received and nothing is stored', async () => {
  const db = createMemoryDb();
  assert.deepEqual(await submitAccessRequest(db, { body: { ...ok, website: 'http://spam.example' }, address: '1.2.3.4', key: KEY }), { received: true });
  assert.equal(db._accessRequests.length, 0);
});
await test('rate limit: per sender per hour, and in total per hour', async () => {
  const db = createMemoryDb();
  for (let i = 0; i < ACCESS_REQUEST_LIMITS.perSourcePerHour; i++) await submitAccessRequest(db, { body: ok, address: '9.9.9.9', key: KEY });
  await assert.rejects(submitAccessRequest(db, { body: ok, address: '9.9.9.9', key: KEY }), (e) => e.status === 429);
  await submitAccessRequest(db, { body: ok, address: '8.8.8.8', key: KEY });   // another sender still gets through
  const db2 = createMemoryDb();
  for (let i = 0; i < ACCESS_REQUEST_LIMITS.totalPerHour; i++) await submitAccessRequest(db2, { body: ok, address: `10.0.0.${i}`, key: KEY });
  await assert.rejects(submitAccessRequest(db2, { body: ok, address: '10.0.1.1', key: KEY }), (e) => e.status === 429);
  // an hour later the limit has passed
  await submitAccessRequest(db2, { body: ok, address: '10.0.1.1', key: KEY, now: new Date(Date.now() + 3601e3) });
});
await test('the endpoint answers POST only', async () => {
  const res = { statusCode: 0, headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(b) { this.body = b; } };
  await handleAccessRequest({ method: 'GET', headers: {} }, res, {});
  assert.equal(res.statusCode, 405);
});
out(`\n${passed} passed, ${failed} failed\n`);
if (failed) process.exit(1);
