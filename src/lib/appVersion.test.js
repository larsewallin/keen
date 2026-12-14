// Tests for appVersion.js and server/version.js (owner, 2026-10-28: a page from an earlier deploy asks for a reload, never a
// re-score; no score change). Run: node src/lib/appVersion.test.js
import assert from 'node:assert/strict';
import { APP_VERSION, formatVersion, parseVersion, versionDiffers, revisionStatus, noteServerVersion, updateState, holdScoreNotice, startVersionCheck, VERSION_HEADER } from './appVersion.js';
import { SCORING_REVISION } from './fileContract.js';
import { scoredUnderText } from './rulesDate.js';
import { RULES_TEXT } from '../content/about.js';
import { LABEL_RATES } from '../content/labelRates.js';
import { handleContract } from '../../server/http.js';
import { serverVersion } from '../../server/version.js';

const out = process.stdout.write.bind(process.stdout);
let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); passed++; out(`  ✓ ${name}\n`); }
  catch (e) { failed++; out(`  ✗ ${name}\n      ${String(e.message).split('\n').slice(0, 4).join('\n      ')}\n`); }
}
out('\nappVersion\n');

await test('the version header round-trips; unreadable values are null', () => {
  assert.deepEqual(parseVersion(formatVersion({ revision: 121, build: '1330ed0abcde' })), { revision: 121, build: '1330ed0abcde' });
  assert.deepEqual(parseVersion('120'), { revision: 120, build: '' });
  for (const x of [null, undefined, '', 'abc', '120+', '120+zz']) assert.equal(parseVersion(x), null, String(x));
  assert.equal(APP_VERSION.revision, SCORING_REVISION);
});

await test('another revision or another build differs; an unknown build compares the revision only', () => {
  const app = { revision: 120, build: 'aaaaaaaaaaaa' };
  assert.equal(versionDiffers({ revision: 120, build: 'aaaaaaaaaaaa' }, app), false);
  assert.equal(versionDiffers({ revision: 121, build: 'aaaaaaaaaaaa' }, app), true);
  assert.equal(versionDiffers({ revision: 120, build: 'bbbbbbbbbbbb' }, app), true);
  assert.equal(versionDiffers({ revision: 120, build: '' }, app), false);
  assert.equal(versionDiffers({ revision: 120, build: 'bbbbbbbbbbbb' }, { revision: 120, build: '' }), false);
  assert.equal(versionDiffers(null, app), false);
});

await test('a score newer than the app is "newer" (reload), not "older" (re-score)', () => {
  assert.equal(revisionStatus(SCORING_REVISION + 1), 'newer');
  assert.equal(revisionStatus(SCORING_REVISION), 'current');
  assert.equal(revisionStatus(SCORING_REVISION - 2), 'older');
  assert.equal(revisionStatus(null), 'unknown');
  // the reported case: the server on 120, a page still on 118
  assert.equal(revisionStatus(120, 118), 'newer');
});

await test('a newer score reads "newer rules", never "earlier rules" or a revision number', () => {
  const t = scoredUnderText(LABEL_RATES.scoringRevision + 1);
  assert.equal(t, RULES_TEXT.scoredUnderNewer);
  assert.doesNotMatch(t, /\d/);
  assert.equal(scoredUnderText(120, 118), RULES_TEXT.scoredUnderNewer);
  assert.notEqual(scoredUnderText(LABEL_RATES.scoringRevision), RULES_TEXT.scoredUnderNewer);
  assert.match(RULES_TEXT.updated, /^\{product\} has been updated\. Reload the page to see this score with the latest version\.$/);
});

await test('the periodic check reads the header, and stops cleanly', async () => {
  const listeners = {};
  globalThis.document = { visibilityState: 'visible', addEventListener: (k, f) => { listeners[k] = f; }, removeEventListener: (k) => { delete listeners[k]; } };
  const calls = [];
  const fetchImpl = async (url, opts) => { calls.push([url, opts]); return { ok: true, headers: { get: (k) => (k === VERSION_HEADER ? formatVersion(APP_VERSION) : null) }, json: async () => ({}) }; };
  const stop = startVersionCheck({ fetchImpl, every: 60_000 });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(calls[0][0], '/api/contract?version');
  assert.equal(calls[0][1].cache, 'no-store');
  assert.ok(listeners.visibilitychange);
  stop();
  assert.equal(listeners.visibilitychange, undefined);
  delete globalThis.document;
});

await test('the server answers GET ?version signed out and sends its version on every contract answer', async () => {
  const res = () => { const h = {}; return { headers: h, statusCode: 0, body: '', setHeader(k, v) { h[k] = v; }, end(b) { this.body = b; } }; };
  const env = { VERCEL_GIT_COMMIT_SHA: '1330ed0abcdef0123456789' };
  const a = res();
  await handleContract({ method: 'GET', url: '/api/contract?version', headers: {} }, a, env);
  assert.equal(a.statusCode, 200);
  assert.deepEqual(JSON.parse(a.body), { version: { revision: SCORING_REVISION, build: '1330ed0abcde' } });
  assert.equal(a.headers[VERSION_HEADER], `${SCORING_REVISION}+1330ed0abcde`);
  assert.equal(a.headers['Cache-Control'], 'no-store');
  const b = res();
  await handleContract({ method: 'POST', url: '/api/contract', headers: {} }, b, env);   // not configured: an error, still versioned
  assert.equal(b.headers[VERSION_HEADER], `${SCORING_REVISION}+1330ed0abcde`);
  assert.deepEqual(serverVersion({}), { revision: SCORING_REVISION, build: '' });
});

// after the periodic check: the prompt, once on, stays on until the reload
await test('the same version leaves the prompt off; a newer server turns it on; a score notice hides the app-wide one', () => {
  noteServerVersion(formatVersion(APP_VERSION));
  noteServerVersion(null);
  assert.equal(updateState().updated, false);
  noteServerVersion(formatVersion({ revision: SCORING_REVISION + 1, build: '' }));
  assert.equal(updateState().updated, true);
  const release = holdScoreNotice();
  assert.equal(updateState().scoreNotices, 1);
  release();
  assert.equal(updateState().scoreNotices, 0);
});

out(`\n${passed} passed, ${failed} failed\n`);
if (failed) process.exit(1);
