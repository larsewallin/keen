// Tests for GET /api/admin (server/http.js handleAdmin) without accounts, and the calibration data it serves.
// The admin check against app_admins is tested live by scripts/rls-live-test.mjs. Run: node server/admin.test.js
import assert from 'node:assert/strict';
import { handleAdmin } from './http.js';
import { calibrationData } from './calibration/index.js';
import { calibrationStats } from '../src/lib/ratings.js';

const out = process.stdout.write.bind(process.stdout);
let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); passed++; out(`  ✓ ${name}\n`); }
  catch (e) { failed++; out(`  ✗ ${name}\n      ${String(e.message).split('\n').slice(0, 4).join('\n      ')}\n`); }
}
function fakeRes() {
  const r = { statusCode: 0, headers: {}, body: '' };
  r.setHeader = (k, v) => { r.headers[k] = v; };
  r.end = (b) => { r.body = b; };
  return r;
}
const NO_SUPABASE = { SEC_USER_AGENT: 'File test test@example.com' };

out('/api/admin\n');
await test('a deployed function without accounts answers 404 (no data)', async () => {
  const res = fakeRes();
  await handleAdmin({ method: 'GET', headers: {} }, res, NO_SUPABASE);
  assert.equal(res.statusCode, 404);
  assert.ok(!res.body.includes('externalRating'));
});
await test('the dev server in local mode serves the calibration data', async () => {
  const res = fakeRes();
  await handleAdmin({ method: 'GET', headers: {} }, res, NO_SUPABASE, { local: true });
  assert.equal(res.statusCode, 200);
  assert.equal(JSON.parse(res.body).companies.length, 51);
});
await test('GET only', async () => {
  const res = fakeRes();
  await handleAdmin({ method: 'POST', headers: {} }, res, NO_SUPABASE, { local: true });
  assert.equal(res.statusCode, 405);
});
await test('the calibration on the snapshot: MAE 8.00 over 22 rated, 9 within ±5, 15 within ±10 (revision 119: U1 debt / EBITDA without the notch; U2 on its own point set; 8.18, 9 and 15 before; revision 118: U1 on its own point set; 8.55, 9 and 13 before; revision 117: dividends at 50% in the 12-month coverage; 9.14, 9 and 13 before; revision 116: points by industry, 18 sets; 8.82, 9 and 15 before; revision 115: the simplification review: seven rules removed; 9.00, 8 and 15 before; revision 114: B as BTLp, payable days in Liquidity; 9.05, 8 and 15 before; revision 111: D1, U1 and U2 on their own cash / assets and liabilities / assets rows; 9.14, 7 and 15 before; revision 105: aerospace and defense on its own liquidity and stability rows; 9.23, 7 and 15 before; revision 100: the code ranges on their sub-sector’s group; 8.86, 7 and 15 before; revision 99: the benchmark levels (V3 + V4 + V6 + V5); 8.45, 7 and 15 before; the calibration tickers by code, owner 2026-10-23: UNH refused as managed care by its code, Helen of Troy and Spectrum Brands placed by code / reviewed row; 8.39 over 23, 7 and 16 before; revision 77: the airlines rows and weights; 8.30, 7 and 16 before; revision 71: the utility weights and debt to capital; MAE 8.30 also in revision 70; 8.30, 7 and 14 before; revision 66: T1 gross margin on its own peers; 9.04 before; revision 63: the Technology weights; 9.00 before; revision 61: the Restaurants weights; 8.96 before; revision 57: the Retail weights; 8.91 in revisions 48-56: the industry-risk multiplier by sub-sector; 8.78 in revisions 45-47: debt / EBITDA one notch stricter; 8.87 in revision 44: the leverage tail from the poor point, the snapshot has no lease line; 8.74 in revision 43, actual capex in the coverage; 8.48 in revision 42, the coverage counting half of operating cash flow; 7.17 in revision 41 with WMT, TGT, OLLI on Retail; 7.22 in revisions 36-41; 7.65 in revisions 33-35)', () => {
  const { companies } = calibrationData();
  const s = calibrationStats(companies.filter((c) => c.delta !== null).map((c) => c.delta));
  assert.equal(s.n, 22);
  assert.equal(s.mae.toFixed(2), '8.00');
  assert.equal(s.withinFive, 9);
  assert.equal(s.withinTen, 15);
});

out(`\n${passed} passed, ${failed} failed\n`);
if (failed) process.exit(1);
