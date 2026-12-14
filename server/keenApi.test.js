// Keen API v1 (owner, 2026-11-13; server/keenApi.js): keys, limits, refusals and the scored answer. A recorded SEC fixture
// (Apple) through the same adapter the live path uses; nothing is fetched. Run: node server/keenApi.test.js
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { scoreResponse, templateResponse, reasonsOf, keyMatches, apiKeys, createRateLimiter, API_LIMITS } from './keenApi.js';
import { TEMPLATE_VERSION, TEMPLATE_LINES, STATUS } from '../statements/upload-template.js';
import { handleKeenScore } from './http.js';
import { fromCompanyFacts } from '../statements/sec-adapter.js';
import { NoStatementsError } from '../statements/canonical.js';
import { calculateFullScore, industryOf } from '../scoring-engine/index.js';

console.log = console.warn = () => {};
const out = process.stdout.write.bind(process.stdout);
let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); passed++; out(`  ✓ ${name}\n`); }
  catch (e) { failed++; out(`  ✗ ${name}\n      ${String(e.message).split('\n').slice(0, 4).join('\n      ')}\n`); }
}

const KEY = 'k'.repeat(64);
const env = { KEEN_API_KEYS: `${'x'.repeat(40)}, ${KEY}` };
const g = JSON.parse(fs.readFileSync(new URL('../statements/fixtures/AAPL.json', import.meta.url), 'utf8'));
const AAPL = fromCompanyFacts(g.companyfacts, { submissions: g.submissions, ticker: 'AAPL', fetchedAt: '2026-10-12T00:00:00.000Z' });
const sec = async (t) => {
  if (t === 'AAPL') return { statements: structuredClone(AAPL), fetchedAt: '2026-10-12T00:00:00.000Z' };
  if (t === 'BUSY') throw Object.assign(new Error('busy'), { code: 'sec-busy' });
  throw new NoStatementsError('unknown-ticker', `No SEC filer has the ticker ${t}`);
};
const call = (body, { auth = `Bearer ${KEY}`, method = 'POST', e = env, limiter = () => true } = {}) =>
  scoreResponse({ method, authorization: auth, body }, e, { secStatements: sec, limiter, now: () => '2026-03-31T00:00:00.000Z' });

// a synthetic private wholesale distributor in the upload template's shape (statements/upload-rules.test.js)
const LINES = {
  'income.revenue': 48000, 'income.costOfRevenue': 38400, 'income.operatingIncome': 3100, 'income.netIncome': 2050, 'income.interestExpense': 420,
  'income.incomeTaxExpense': 630, 'income.incomeBeforeTax': 2680,
  'balance.cashAndCashEquivalents': 2200, 'balance.shortTermInvestments': 0, 'balance.netReceivables': 7400, 'balance.inventory': 6100,
  'balance.totalCurrentAssets': 16300, 'balance.totalAssets': 24500, 'balance.accountPayables': 4300, 'balance.totalCurrentLiabilities': 8200,
  'balance.longTermDebt': 5200, 'balance.totalLiabilities': 13900, 'balance.totalStockholdersEquity': 10600, 'balance.totalEquity': 10600,
  'balance.retainedEarnings': 8300,
  'cashFlow.operatingCashFlow': 2900, 'cashFlow.capitalExpenditure': 750, 'cashFlow.depreciationAndAmortization': 610, 'cashFlow.netDividendsPaid': 400,
  'balance.shortTermBorrowings': 1500, 'balance.currentPortionOfLongTermDebt': 600, 'balance.currentFinanceLeaseLiabilities': 0,
  'balance.totalLiabilitiesAndEquity': 24500,
  'fixedAssets.propertyPlantEquipmentNet': 5400, 'fixedAssets.depreciation': 560
};
const PRIOR = {
  'balance.cashAndCashEquivalents': 1900, 'balance.netReceivables': 6900, 'balance.inventory': 5800, 'balance.totalCurrentAssets': 15100,
  'balance.totalAssets': 23000, 'balance.totalLiabilities': 13600, 'balance.totalStockholdersEquity': 9400, 'balance.totalEquity': 9400,
  'fixedAssets.propertyPlantEquipmentNet': 5260,
  'income.revenue': 45500, 'income.operatingIncome': 2800, 'cashFlow.operatingCashFlow': 2500
};
const template = (answers = {}, lines = {}) => ({
  version: TEMPLATE_VERSION,
  answers: {
    companyName: 'Example Supply Co.', industry: { choice: 'industrial-distribution' }, framework: 'US GAAP', currency: 'USD', units: 'thousands', basis: 'reviewed',
    fiscalYearStart: '2025-01-01', fiscalYearEnd: '2025-12-31', priorYearEnd: '2024-12-31', hasCashFlowStatement: true, yearsOfAccounts: 2,
    takesDeposits: false, bankruptcy: { filed: false }, goingConcern: { stated: false }, ...answers
  },
  current: Object.fromEntries(TEMPLATE_LINES.map((l) => {
    const v = l.key in lines ? lines[l.key] : LINES[l.key];
    return [l.key, v === undefined ? { value: null, status: STATUS.none } : v && typeof v === 'object' ? v : { value: v, status: STATUS.value }];
  })),
  prior: Object.fromEntries(Object.entries(PRIOR).map(([k, v]) => [k, { value: v, status: STATUS.value }])),
  earlierYears: []
});

await test('off without keys (404); short keys are ignored', async () => {
  assert.equal((await call({}, { e: {} })).status, 404);
  assert.equal((await call({}, { e: { KEEN_API_KEYS: 'short' } })).status, 404);
  assert.deepEqual(apiKeys({ KEEN_API_KEYS: ` ${KEY} ,,tooshort` }), [KEY]);
});

await test('wrong, missing or malformed key: 401', async () => {
  assert.equal((await call({}, { auth: '' })).status, 401);
  assert.equal((await call({}, { auth: `Bearer ${'z'.repeat(64)}` })).status, 401);
  assert.equal((await call({}, { auth: KEY })).status, 401);
  assert.equal(keyMatches(KEY, [KEY]), KEY);
  assert.equal(keyMatches('', [KEY]), null);
});

await test('POST only; JSON body required', async () => {
  assert.equal((await call({}, { method: 'GET' })).status, 405);
  assert.equal((await call(undefined)).status, 400);
});

await test('rate limit per key per hour', async () => {
  let t = 0;
  const lim = createRateLimiter({ perHour: 2, now: () => t });
  assert.equal(lim(KEY), true); assert.equal(lim(KEY), true); assert.equal(lim(KEY), false);
  assert.equal(lim('other-key'), true);
  t += 3600_000; assert.equal(lim(KEY), true);
  assert.equal((await call({ company: { ticker: 'AAPL' } }, { limiter: () => false })).status, 429);
  assert.equal(API_LIMITS.perKeyPerHour, 600);
});

await test('no ticker, a private id or an unknown ticker: 422 insufficient_data (the caller falls back)', async () => {
  for (const company of [{ legal_name: 'Lakeshore Fabrication LLC' }, { ticker: 'PRIVATE:abc' }, { ticker: 'ZZZZ' }]) {
    const r = await call({ request_id: 'r1', company });
    assert.equal(r.status, 422, JSON.stringify(company));
    assert.equal(r.body.error, 'insufficient_data');
    assert.equal(r.body.request_id, 'r1');
  }
  assert.equal((await call({ company: { ticker: 'ZZZZ' } })).body.reason, 'unknown-ticker');
  assert.equal((await call({ company: { ticker: 'bad ticker!' } })).status, 400);
});

await test('SEC busy: 503 with Retry-After', async () => {
  const r = await call({ company: { ticker: 'BUSY' } });
  assert.equal(r.status, 503);
  assert.equal(r.headers['Retry-After'], '120');
});

await test('a scored company: the Filed score, its label, the filing and the reasons', async () => {
  const r = await call({ request_id: 'app-1', company: { ticker: 'aapl' } });
  assert.equal(r.status, 200);
  const expected = calculateFullScore(structuredClone(AAPL), industryOf(AAPL.profile)).total;
  assert.equal(r.body.score, expected);
  assert.equal(r.body.request_id, 'app-1');
  assert.equal(r.body.company.ticker, 'AAPL');
  assert.equal(r.body.as_of, AAPL.period.end);
  assert.match(r.body.model_version, /^keen-r\d+$/);
  assert.ok(r.body.label && r.body.band === r.body.label);
  assert.ok(Array.isArray(r.body.reason_codes) && r.body.reason_codes.length > 0 && r.body.reason_codes.length <= API_LIMITS.maxReasons);
  for (const c of r.body.reason_codes) {
    assert.match(c.code, /^[A-Z0-9_]+$/);
    assert.ok(['positive', 'negative'].includes(c.direction));
    assert.ok(c.text);
  }
  assert.deepEqual(r.body.data_used, ['sec_10k']);
  assert.equal(r.headers['Cache-Control'], 'no-store');
});

await test('a private company: scored from its statements by the upload path, the same score as an upload', async () => {
  const { scoreUpload } = await import('../statements/upload-rules.js');
  const r = await call({ request_id: 'p-1', company: { legal_name: 'Example Supply Co.' }, statements: template() });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const direct = scoreUpload(template(), { uploadedAt: '2026-03-31T00:00:00.000Z' });
  assert.equal(r.body.score, direct.score.total);
  assert.equal(r.body.as_of, '2025-12-31');
  assert.equal(r.body.company.name, 'Example Supply Co.');
  assert.equal(r.body.company.ticker, null);
  assert.deepEqual(r.body.data_used, ['statements']);
  assert.equal(r.body.filing.basis, 'reviewed');
  assert.ok(r.body.label);
});

await test('a ticker wins over statements; no ticker and no statements: 422 no-ticker', async () => {
  const r = await call({ company: { ticker: 'AAPL' }, statements: template() });
  assert.deepEqual(r.body.data_used, ['sec_10k']);
  assert.equal((await call({ company: {} })).body.reason, 'no-ticker');
});

await test('private statements Keen does not score: 422 with the reason (refused, blocked, not enough data)', async () => {
  const ifrs = await call({ statements: template({ framework: 'IFRS' }) });
  assert.equal(ifrs.status, 422); assert.equal(ifrs.body.reason, 'framework');
  const eur = await call({ statements: template({ currency: 'EUR' }) });
  assert.equal(eur.status, 422); assert.equal(eur.body.reason, 'currency');
  const noCf = await call({ statements: template({ hasCashFlowStatement: false }) });
  assert.equal(noCf.status, 422); assert.equal(noCf.body.reason, 'not-enough-data');
  const old = await call({ statements: { ...template(), version: 'KEEN-UPLOAD-1' } });
  assert.equal(old.status, 422); assert.equal(old.body.reason, 'blocked');
  const bad = await call({ statements: 'nope' });
  assert.equal(bad.body.reason, 'no-ticker');
});

await test('GET template: the lines, answers and sub-sectors, behind the key', async () => {
  assert.equal(templateResponse({ method: 'GET', authorization: '' }, env).status, 401);
  assert.equal(templateResponse({ method: 'GET', authorization: `Bearer ${KEY}` }, {}).status, 404);
  assert.equal(templateResponse({ method: 'POST', authorization: `Bearer ${KEY}` }, env).status, 405);
  const t = templateResponse({ method: 'GET', authorization: `Bearer ${KEY}` }, env).body;
  assert.equal(t.version, TEMPLATE_VERSION);
  assert.equal(t.lines.length, TEMPLATE_LINES.length);
  assert.ok(t.lines.find((l) => l.key === 'income.revenue').required);
  assert.ok(t.prior_keys.includes('balance.totalAssets') && t.prior_keys.includes('income.revenue'));
  assert.ok(t.subsectors.length > 30 && t.subsectors.every((x) => x.id && x.name));
  assert.deepEqual(t.currencies, ['USD']);
});

await test('reasons: caps and binding ceilings first, then weak, then strong', async () => {
  const fake = {
    ruleEffects: { distressCap: { cap: 25 }, ceilings: { applied: [{ id: 'profit70', cap: 69, binding: true, detail: 'x' }, { id: 'profit85', cap: 84, binding: false }] } },
    scores: {
      currentRatio: { value: 0.5, score: 0.5, maxPoints: 5 },
      quickRatio: { value: null, score: 0, maxPoints: 5, missing: true, state: 'missing' },
      roa: { value: 0.3, score: 4.8, maxPoints: 4.8 },
      grossMargin: { value: null, score: 0, maxPoints: 3, state: 'not applicable' }
    }
  };
  const codes = reasonsOf(fake).map((c) => c.code);
  assert.deepEqual(codes, ['DISTRESS_CAP', 'CEILING_PROFIT70', 'MISSING_QUICK_RATIO', 'WEAK_CURRENT_RATIO', 'STRONG_ROA']);
});

await test('the handler answers over HTTP (local mode, injected SEC)', async () => {
  const res = await new Promise((resolve) => {
    const r = { headers: {}, statusCode: 0, setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, end(b) { resolve({ status: this.statusCode, body: JSON.parse(b) }); } };
    handleKeenScore({ method: 'POST', headers: { authorization: `Bearer ${KEY}` }, body: { company: { ticker: 'AAPL' } } }, r, env, { secStatements: sec, limiter: () => true });
  });
  assert.equal(res.status, 200);
  assert.equal(typeof res.body.score, 'number');
});

out(`\n${passed} passed, ${failed} failed\n`);
if (failed) process.exit(1);
