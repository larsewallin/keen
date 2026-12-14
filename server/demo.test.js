// The shared demo (owner, 2026-10-28; docs/demo-access-step0-2026-10.md, security checks 3-11): the sign-in route's
// address check and rate limit, the demo key, the per-session terms, the guards, "Demo user" and the daily cap.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createMemoryDb } from './memoryDb.js';
import { createFileService, BETA_TERMS_VERSION } from './fileService.js';
import { signIn, demoSettings, isDemoAddress, demoKeyOf, demoKeyValid, sessionIdOf, nyDayStart, SIGNIN_LIMITS, DEMO_USER_NAME, DEMO_MESSAGES, DEMO_DAILY_CAP_DEFAULT } from './demo.js';
import { sourceHashOf } from './accessRequests.js';
import { fromCompanyFacts } from '../statements/sec-adapter.js';

console.log = console.warn = () => {};
const out = process.stdout.write.bind(process.stdout);
let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); passed++; out(`  ✓ ${name}\n`); }
  catch (e) { failed++; out(`  ✗ ${name}\n      ${String(e.message).split('\n').slice(0, 4).join('\n      ')}\n`); }
}
const KEY = 'test-service-key';
const ADDR = 'try-keen-7f3a@demo.example';
const fx = JSON.parse(fs.readFileSync(new URL('../statements/fixtures/MCD.json', import.meta.url), 'utf8'));
const MCD = fromCompanyFacts(fx.companyfacts, { submissions: fx.submissions, ticker: 'MCD', fetchedAt: '2026-10-12T08:00:00.000Z' });

// a memory database with the demo user (its own internal address) in the demo organisation, and a normal user
function setup({ cap = 200, settings = {} } = {}) {
  const db = createMemoryDb();
  db._addOrg('demo-org', 'Keen demo', { demo: true }); db._addMember('demo-org', 'demo-user'); db._addUser('demo-user', 'demo-internal@demo.keencredit.invalid');
  db._addOrg('org-a', 'Customer A'); db._addMember('org-a', 'user-a'); db._addUser('user-a', 'a@test.example');
  let sec = 0;
  const service = createFileService({ db, secStatements: async () => { sec++; return { statements: structuredClone(MCD), fetchedAt: MCD.fetchedAt, origin: 'sec' }; }, demo: { email: ADDR, dailyCap: cap }, ...settings });
  return { db, service, secCalls: () => sec };
}
const attempt = (db, email, { address = '203.0.113.9', demoEmail = ADDR, now } = {}) =>
  signIn(db, { body: { email }, address, key: KEY, demoEmail, createSession: () => db.demoSession(), ...(now ? { now } : {}) });
// a demo session through the route, as the browser gets it; the user the server then verifies
async function demoSession(db, address) {
  const r = await attempt(db, ADDR, { address });
  return { user: { id: 'demo-user', email: 'demo-internal@demo.keencredit.invalid', sessionId: sessionIdOf(r.session.access_token) }, meta: { demoKey: r.key, sourceHash: sourceHashOf(address ?? '203.0.113.9', KEY) } };
}

out('\nthe shared demo: the sign-in route\n');
await test('3. FILE_DEMO_EMAIL unset: every address, the demo one included, gets { method: "email" }', async () => {
  const { db } = setup();
  assert.equal(demoSettings({}).email, null);
  for (const e of [ADDR, 'a@test.example']) assert.deepEqual(await attempt(db, e, { demoEmail: demoSettings({}).email }), { method: 'email' });
  assert.equal(db._sessions.length, 0, 'no session is made');
});
await test('4. the demo address, any case and spacing, returns a session for the demo user and its key; no email is sent', async () => {
  const { db } = setup();
  assert.equal(demoSettings({ FILE_DEMO_EMAIL: `  ${ADDR.toUpperCase()} ` }).email, ADDR);
  const r = await attempt(db, `  Try-Keen-7F3A@Demo.Example `);
  assert.equal(r.method, 'demo');
  assert.deepEqual(Object.keys(r.session).sort(), ['access_token', 'refresh_token']);
  const sessionId = sessionIdOf(r.session.access_token);
  assert.equal(db._sessions.at(-1).user_id, 'demo-user', 'a session of the demo user (its own address, not the typed one)');
  assert.equal(r.key, demoKeyOf(ADDR, sessionId), 'the key of that session');
  assert.ok(!JSON.stringify(r).includes('demo-internal'), 'the demo user\'s own address is not sent');
  // the session is made on the server (db.sessionFor: the admin API's link, verified at once); the route never calls a mail path
  assert.equal(typeof db.sendMagicLink, 'undefined');
});
await test('5. any other address returns { method: "email" } and nothing else; the comparison is constant-time and the same for near guesses', async () => {
  const { db } = setup();
  for (const e of ['a@test.example', 'try-keen-7f3b@demo.example', 'try-keen-7f3a@demo.exampl', `${ADDR}x`]) assert.deepEqual(await attempt(db, e, { address: e }), { method: 'email' });
  // the compare hashes both sides to the same length first: a near guess runs the same steps as a far one
  assert.equal(isDemoAddress('try-keen-7f3b@demo.example', ADDR), false);
  assert.equal(isDemoAddress('x@y.z', ADDR), false);
  assert.equal(isDemoAddress(ADDR, null), false, 'a demo that is off still compares, and says no');
  await assert.rejects(attempt(db, 'not-an-address'), (e) => e.status === 400);
});
await test('6. the rate limit applies to every attempt, the demo address included: the 11th attempt in an hour from one sender is refused', async () => {
  const { db } = setup();
  for (let i = 0; i < SIGNIN_LIMITS.perSourcePerHour; i++) await attempt(db, i % 2 ? ADDR : `guess${i}@x.example`, { address: '198.51.100.1' });
  await assert.rejects(attempt(db, ADDR, { address: '198.51.100.1' }), (e) => e.status === 429 && e.message === DEMO_MESSAGES.rateLimited, 'the demo address too');
  await assert.rejects(attempt(db, 'a@test.example', { address: '198.51.100.1' }), (e) => e.status === 429, 'and a normal address: the answer says nothing about the address');
  assert.equal((await attempt(db, 'a@test.example', { address: '198.51.100.2' })).method, 'email', 'another sender is not limited');
  assert.ok(db._signinAttempts.every((a) => /^[0-9a-f]{64}$/.test(a.source_hash) && !JSON.stringify(a).includes('198.51.100')), 'only the keyed hash is stored');
  // in total: 300 an hour
  const { db: db2 } = setup();
  for (let i = 0; i < SIGNIN_LIMITS.totalPerHour; i++) await db2.addSigninAttempt({ source_hash: `h${i}` });
  await assert.rejects(attempt(db2, 'a@test.example', { address: '192.0.2.50' }), (e) => e.status === 429);
  // an hour later the sender may try again, and attempts older than two days are pruned
  const later = new Date(Date.now() + 3601e3);
  assert.equal((await attempt(db, 'a@test.example', { address: '198.51.100.1', now: later })).method, 'email');
  await db.addSigninAttempt({ source_hash: 'old', at: new Date(Date.now() - 3 * 864e5).toISOString() });
  await db.pruneSigninAttempts();
  assert.ok(!db._signinAttempts.some((a) => a.source_hash === 'old'));
});

out('\nthe shared demo: the key, the terms, the guards\n');
await test('7. a demo request without the key, with another session\'s key, or with a key made from an old FILE_DEMO_EMAIL answers 401 "Please sign in again"', async () => {
  const { db, service } = setup();
  const s1 = await demoSession(db, '203.0.113.10'), s2 = await demoSession(db, '203.0.113.11');
  const who = (s, meta, svc = service) => svc.handle({ user: s.user, op: 'whoami', meta });
  assert.equal((await who(s1, s1.meta)).demo, true);
  const refused = (e) => e.status === 401 && e.code === 'demo-signed-out' && e.message === DEMO_MESSAGES.signInAgain;
  await assert.rejects(who(s1, {}), refused, 'no key');
  await assert.rejects(who(s1, s2.meta), refused, 'another session\'s key');
  await assert.rejects(who(s1, { demoKey: demoKeyOf('old-address@demo.example', s1.user.sessionId) }), refused, 'a key from an old address');
  // FILE_DEMO_EMAIL changed (a redeploy): every open session's key stops matching; unset: the demo is off
  const changed = createFileService({ db, secStatements: async () => { throw new Error('not used'); }, demo: { email: 'new-address@demo.example' } });
  await assert.rejects(who(s1, s1.meta, changed), refused);
  const off = createFileService({ db, secStatements: async () => { throw new Error('not used'); }, demo: { email: null } });
  await assert.rejects(who(s1, s1.meta, off), refused);
  assert.equal(demoKeyValid(ADDR, s1.user.sessionId, s1.meta.demoKey), true);
  assert.equal(demoKeyValid(ADDR, s1.user.sessionId, 'zz'), false);
  // a normal user needs no key
  assert.equal((await service.handle({ user: { id: 'user-a', email: 'a@test.example' }, op: 'whoami' })).demo, false);
});
await test('8. the terms gate is per session for the demo user (recorded with the sender\'s keyed hash) and once per user for everyone else', async () => {
  const { db, service } = setup();
  const s1 = await demoSession(db, '203.0.113.20');
  const call = (s, op, args) => service.handle({ user: s.user, op, args, meta: s.meta });
  assert.equal((await call(s1, 'whoami')).betaTerms.acceptedAt, null);
  await assert.rejects(call(s1, 'state'), (e) => e.status === 403 && e.code === 'beta-terms');
  await call(s1, 'acceptBetaTerms', { version: BETA_TERMS_VERSION });
  assert.ok((await call(s1, 'whoami')).betaTerms.acceptedAt);
  await call(s1, 'state');
  assert.deepEqual(db._demoTerms.map((t) => [t.user_id, t.session_id, t.terms_version, t.source_hash]), [['demo-user', s1.user.sessionId, BETA_TERMS_VERSION, sourceHashOf('203.0.113.20', KEY)]]);
  assert.equal(db._betaTerms.filter((b) => b.user_id === 'demo-user').length, 0, 'never the once-per-user record');
  const s2 = await demoSession(db, '203.0.113.21');
  assert.equal((await call(s2, 'whoami')).betaTerms.acceptedAt, null, 'the next visit (a new session) accepts them again');
  await assert.rejects(call(s2, 'state'), (e) => e.status === 403);
  // everyone else: unchanged, once per user and version
  const A = { id: 'user-a', email: 'a@test.example' };
  await service.handle({ user: A, op: 'acceptBetaTerms', args: { version: BETA_TERMS_VERSION } });
  assert.equal(db._betaTerms.filter((b) => b.user_id === A.id).length, 1);
  assert.equal(db._demoTerms.length, 1);
  await service.handle({ user: A, op: 'state' });
});
await test('9. AI, uploads, evidence documents and the Admin page are off for the demo user, even with every switch on and its organisation listed', async () => {
  const db = createMemoryDb();
  db._addOrg('demo-org', 'Keen demo', { demo: true }); db._addMember('demo-org', 'demo-user'); db._addUser('demo-user', 'demo-internal@demo.keencredit.invalid');
  db._addAdmin('demo-user');   // the database refuses this (demo_admin_guard); the server ignores it all the same
  const service = createFileService({ db, secStatements: async () => ({ statements: structuredClone(MCD), fetchedAt: MCD.fetchedAt, origin: 'sec' }), demo: { email: ADDR },
    summarizer: { enabled: true, model: 'm', write: async () => { throw new Error('never called'); } }, ai: { on: true },
    evidence: { enabled: true }, uploads: { enabled: true, orgs: ['demo-org'] }, documents: { enabled: true, confirmAllOrgs: ['demo-org'] } });
  const s = await demoSession(db, '203.0.113.30');
  const call = (op, args) => service.handle({ user: s.user, op, args, meta: s.meta });
  await call('acceptBetaTerms', { version: BETA_TERMS_VERSION });
  const w = await call('whoami');
  assert.deepEqual([w.admin, w.aiSummary.enabled, w.ai.enabled, w.uploads.enabled, w.documents.enabled, w.evidence.enabled, w.shares.length], [false, false, false, false, false, false, 0]);
  const f = await call('openFile', { ticker: 'MCD' });
  await assert.rejects(call('writeSummary', { fileId: f.file_id }), (e) => e.status === 409 && e.code === 'demo-off', 'no review notes');
  await assert.rejects(call('statementUploadUrl', { name: 'keen.xlsx', bytes: 10 }), (e) => e.code === 'uploads-off', 'no uploads');
  await assert.rejects(call('documentUploadUrl', { name: 'a.pdf', bytes: 10 }), (e) => e.code === 'documents-off', 'no document reader');
  await assert.rejects(call('evidenceUploadUrl', { fileId: f.file_id, name: 'a.pdf', mediaType: 'application/pdf', bytes: 10 }), (e) => e.code === 'evidence-off', 'no evidence documents');
  await assert.rejects(call('enter', { fileId: f.file_id, args: { input: 'correction', corrections: [{ field: 'balance.cashAndCashEquivalents', value: 1 }], reason: 'x', documents: [{ kind: 'filing', accession: '0000000000-26-000001' }] } }), (e) => e.code === 'evidence-off', 'no cited documents either');
  await assert.rejects(call('openFile', { ticker: 'MCD', statements: structuredClone(MCD) }), (e) => e.status === 403, 'never an admin: no snapshot statements');
  await assert.rejects(call('import', { records: [], caches: {} }), (e) => e.code === 'demo-off', 'no import from a browser');
});
await test('10. signatures, decisions and entries read "Demo user", never an email', async () => {
  const { db, service } = setup();
  const s = await demoSession(db, '203.0.113.40');
  const call = (op, args) => service.handle({ user: s.user, op, args, meta: s.meta });
  await call('acceptBetaTerms', { version: BETA_TERMS_VERSION });
  assert.equal((await call('whoami')).user.email, DEMO_USER_NAME);
  const f = await call('openFile', { ticker: 'MCD' });
  await call('enter', { fileId: f.file_id, args: { input: 'correction', corrections: [{ field: 'balance.cashAndCashEquivalents', value: 1e9 }], reason: 'a tester correction' } });
  await call('enterPayment', { fileId: f.file_id, entry: { observedAt: '2026-10-01', daysPastDue: 120, nature: 'credit', note: 'n' }, reason: 'as observed' });
  await call('signScore', { fileId: f.file_id, by: 'a typed name' });
  const v = await call('file', { fileId: f.file_id });
  assert.equal(v.record.signedScore.signedBy, DEMO_USER_NAME);
  const p = v.record.proposals[0];
  assert.equal(p.requester.name, DEMO_USER_NAME);
  assert.equal(p.status.by, DEMO_USER_NAME);
  const all = JSON.stringify([v, db._audit, db._versions]);
  assert.ok(!all.includes('demo-internal@') && !all.includes(ADDR), 'neither the demo user\'s own address nor the demo address is recorded');
});
await test('11. the daily cap: at most FILE_DEMO_DAILY_CAP scores opened per New York day by the demo user (cache hits too, across its organisations); never the beta\'s users', async () => {
  const { db, service } = setup({ cap: 3 });
  const s = await demoSession(db, '203.0.113.50');
  const call = (op, args) => service.handle({ user: s.user, op, args, meta: s.meta });
  await call('acceptBetaTerms', { version: BETA_TERMS_VERSION });
  await call('openFile', { ticker: 'MCD' }); await call('openFile', { ticker: 'MCD' });
  await db.demoNewOrganisation('demo-user', 'Keen demo');   // a reset does not reset the count
  await call('openFile', { ticker: 'MCD' });
  await assert.rejects(call('openFile', { ticker: 'MCD' }), (e) => e.status === 429 && e.code === 'demo-limit' && e.message === DEMO_MESSAGES.limit);
  await assert.rejects(service.checkRequest({ user: s.user, meta: s.meta }), (e) => e.status === 429, '/api/statements refuses too');
  // yesterday's opens (New York) do not count
  for (const a of db._audit) if (a.action.startsWith('open file')) a.at = new Date(Date.parse(nyDayStart(new Date())) - 1000).toISOString();
  await call('openFile', { ticker: 'MCD' });
  // a beta user is never capped by the demo
  const A = { id: 'user-a', email: 'a@test.example' };
  await service.handle({ user: A, op: 'acceptBetaTerms', args: { version: BETA_TERMS_VERSION } });
  for (let i = 0; i < 5; i++) await service.handle({ user: A, op: 'openFile', args: { ticker: 'MCD' } });
  assert.equal(demoSettings({}).dailyCap, DEMO_DAILY_CAP_DEFAULT);
  assert.equal(demoSettings({ FILE_DEMO_DAILY_CAP: '50' }).dailyCap, 50);
  assert.equal(demoSettings({ FILE_DEMO_DAILY_CAP: 'lots' }).dailyCap, DEMO_DAILY_CAP_DEFAULT);
});
await test('the New York day starts at midnight New York time, daylight time included', () => {
  assert.equal(nyDayStart(new Date('2026-10-28T15:00:00Z')), '2026-10-28T04:00:00.000Z');   // EDT
  assert.equal(nyDayStart(new Date('2026-10-28T03:59:00Z')), '2026-10-27T04:00:00.000Z');
  assert.equal(nyDayStart(new Date('2026-12-15T12:00:00Z')), '2026-12-15T05:00:00.000Z');   // EST
  assert.equal(nyDayStart(new Date('2026-11-01T12:00:00Z')), '2026-11-01T04:00:00.000Z');   // the day daylight time ends: midnight was still EDT
  assert.equal(nyDayStart(new Date('2026-03-08T12:00:00Z')), '2026-03-08T05:00:00.000Z');   // the day it starts: midnight was EST
});
await test('/api/statements for the demo: the key, this session\'s terms and the cap; a normal user passes as before', async () => {
  const { db, service } = setup();
  const s = await demoSession(db, '203.0.113.60');
  await assert.rejects(service.checkRequest({ user: s.user, meta: {} }), (e) => e.status === 401);
  await assert.rejects(service.checkRequest({ user: s.user, meta: s.meta }), (e) => e.status === 403);
  await service.handle({ user: s.user, op: 'acceptBetaTerms', args: { version: BETA_TERMS_VERSION }, meta: s.meta });
  assert.deepEqual(await service.checkRequest({ user: s.user, meta: s.meta }), { demo: true });
  assert.deepEqual(await service.checkRequest({ user: { id: 'user-a', email: 'a@test.example' } }), { demo: false });
});
await test('no demo user (none made, or two by mistake): the demo address gets 503 "not available", never another account', async () => {
  const db = createMemoryDb();
  await assert.rejects(attempt(db, ADDR), (e) => e.status === 503 && e.code === 'demo-off');
  db._addOrg('d1', 'Keen demo', { demo: true }); db._addMember('d1', 'u1'); db._addUser('u1', 'u1@demo.keencredit.invalid');
  db._addOrg('d2', 'Keen demo', { demo: true }); db._addMember('d2', 'u2'); db._addUser('u2', 'u2@demo.keencredit.invalid');
  await assert.rejects(attempt(db, ADDR, { address: '192.0.2.99' }), (e) => e.status === 503);
});

out(`\n${passed} passed, ${failed} failed\n`);
if (failed) process.exit(1);
