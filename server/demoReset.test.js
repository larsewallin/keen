// The demo's nightly reset (owner, 2026-11-09; server/demoReset.js): only in the first hour after New York midnight, in
// winter and summer time; once per New York day; the same as demo-reset (a fresh demo organisation, every demo session
// ended); logged in audit_log; the cron route refuses without CRON_SECRET or with the wrong one; the hourly schedule.
// A memory database; nothing is fetched. Run: node server/demoReset.test.js
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createMemoryDb } from './memoryDb.js';
import { nightlyDemoReset, nyHour, cronAuthorized, NIGHTLY_ACTION, CRON_SECRET_MIN } from './demoReset.js';
import { handleDemoReset } from './http.js';
import { DEMO_ORG_NAME } from './demo.js';

console.log = console.warn = () => {};
const out = process.stdout.write.bind(process.stdout);
let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); passed++; out(`  ✓ ${name}\n`); }
  catch (e) { failed++; out(`  ✗ ${name}\n      ${String(e.message).split('\n').slice(0, 4).join('\n      ')}\n`); }
}
function setup() {
  const db = createMemoryDb();
  db._addOrg('demo-org', DEMO_ORG_NAME, { demo: true }); db._addMember('demo-org', 'demo-user'); db._addUser('demo-user', 'demo-internal@demo.keencredit.invalid');
  return db;
}
// the memory database stamps audit rows with the clock: a run "at" a given time is checked against rows stamped now, so
// the once-a-day test stamps them itself
const at = (iso) => new Date(iso);

out('\nthe demo\'s nightly reset: when\n');
await test('New York hour: winter (UTC-5) and summer (UTC-4) time', () => {
  assert.equal(nyHour(at('2026-01-15T05:05:00Z')), 0);   // EST: 00:05 in New York
  assert.equal(nyHour(at('2026-01-15T04:05:00Z')), 23);
  assert.equal(nyHour(at('2026-07-15T04:05:00Z')), 0);   // EDT: 00:05 in New York
  assert.equal(nyHour(at('2026-07-15T05:05:00Z')), 1);
});
await test('an hourly run resets exactly once a day, through both daylight-saving changes (24 runs a day, 2026-03-07 to 2026-03-09 and 2026-10-31 to 2026-11-02)', async () => {
  for (const start of ['2026-03-07T00:05:00Z', '2026-10-31T00:05:00Z']) {
    const db = setup();
    const resets = [];
    for (let h = 0; h < 72; h++) {
      const now = new Date(Date.parse(start) + h * 3600e3);
      const r = await nightlyDemoReset(db, { now });
      if (r.reset) { resets.push(now.toISOString()); db._audit.at(-1).at = now.toISOString(); }
    }
    assert.equal(resets.length, 3, `${start}: ${resets.join(', ')}`);
    for (const t of resets) assert.equal(nyHour(new Date(t)), 0);
  }
});
await test('outside the first hour after New York midnight: nothing', async () => {
  const db = setup();
  assert.deepEqual(await nightlyDemoReset(db, { now: at('2026-11-10T15:05:00Z') }), { reset: false, reason: 'not the first hour after New York midnight' });
  assert.equal(db._members.find((m) => m.user_id === 'demo-user').org_id, 'demo-org');
});
await test('a second run in the same New York day (a retried cron) does nothing', async () => {
  const db = setup();
  const first = at('2026-11-10T05:05:00Z'), retry = at('2026-11-10T05:40:00Z');
  assert.equal((await nightlyDemoReset(db, { now: first })).reset, true);
  db._audit.at(-1).at = first.toISOString();
  assert.deepEqual(await nightlyDemoReset(db, { now: retry }), { reset: false, reason: 'already reset this New York day' });
  assert.equal(db._audit.filter((a) => a.action === NIGHTLY_ACTION).length, 1);
  assert.equal(db._signedOut.length, 1);
});

out('\nthe demo\'s nightly reset: what\n');
await test('the same as demo-reset: a fresh demo organisation, the old one kept, every demo session ended, logged in audit_log', async () => {
  const db = setup();
  const r = await nightlyDemoReset(db, { now: at('2026-11-10T05:05:00Z') });
  assert.equal(r.reset, true); assert.equal(r.sessionsEnded, true);
  const m = db._members.filter((x) => x.user_id === 'demo-user');
  assert.equal(m.length, 1); assert.equal(m[0].org_id, r.organisation); assert.notEqual(r.organisation, 'demo-org');
  assert.ok(db._orgs.get('demo-org'), 'the old organisation is kept');
  assert.equal(db._orgs.get(r.organisation).name, DEMO_ORG_NAME); assert.equal(db._orgs.get(r.organisation).is_demo, true);
  assert.deepEqual(db._signedOut, ['demo-internal@demo.keencredit.invalid']);
  const row = db._audit.find((a) => a.action === NIGHTLY_ACTION);
  assert.deepEqual(row.detail, { old_organisation: 'demo-org', new_organisation: r.organisation });
  assert.equal(row.user_id, null);
});
await test('no demo user: nothing, and nothing logged', async () => {
  const db = createMemoryDb();
  assert.deepEqual(await nightlyDemoReset(db, { now: at('2026-11-10T05:05:00Z') }), { reset: false, reason: 'no demo user' });
  assert.equal(db._audit.length, 0);
});
await test('a failed sign-out is logged; the reset still counts for the day', async () => {
  const db = setup();
  const r = await nightlyDemoReset({ ...db, signOutUser: async () => { throw new Error('auth down'); } }, { now: at('2026-11-10T05:05:00Z') });
  assert.equal(r.reset, true); assert.equal(r.sessionsEnded, false);
  assert.ok(db._audit.some((a) => a.action === `${NIGHTLY_ACTION}: sessions not ended`));
  assert.equal(db._audit.filter((a) => a.action === NIGHTLY_ACTION).length, 1);
});

out('\nthe cron route\n');
function call(headers, env) {
  return new Promise((resolve) => {
    const res = { headers: {}, statusCode: 0, setHeader(k, v) { this.headers[k] = v; }, end(b) { resolve({ status: this.statusCode, body: JSON.parse(b) }); } };
    handleDemoReset({ method: 'GET', url: '/api/cron/demo-reset', headers }, res, env);
  });
}
await test('without CRON_SECRET (or Keen\'s Supabase) the route does nothing: 503', async () => {
  assert.equal((await call({ authorization: 'Bearer x' }, {})).status, 503);
  assert.equal((await call({ authorization: 'Bearer a-long-enough-secret' }, { CRON_SECRET: 'a-long-enough-secret' })).status, 503);
});
await test('the secret: only "Bearer <CRON_SECRET>" passes, and a short secret never does', () => {
  const secret = 'x'.repeat(CRON_SECRET_MIN);
  assert.equal(cronAuthorized(`Bearer ${secret}`, secret), true);
  assert.equal(cronAuthorized(secret, secret), false);
  assert.equal(cronAuthorized(`Bearer ${secret}x`, secret), false);
  assert.equal(cronAuthorized(undefined, secret), false);
  assert.equal(cronAuthorized('Bearer short', 'short'), false);
});
await test('vercel.json: the route is called every hour (New York\'s daylight saving needs no second schedule)', () => {
  const v = JSON.parse(fs.readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
  const c = v.crons?.find((x) => x.path === '/api/cron/demo-reset');
  assert.ok(c); assert.match(c.schedule, /^\d{1,2} \* \* \* \*$/);
  assert.ok(fs.existsSync(new URL('../api/cron/demo-reset.js', import.meta.url)));
});

out(`\n${passed} passed, ${failed} failed\n`);
if (failed) process.exit(1);
