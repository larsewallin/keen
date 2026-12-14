// Keen API v1 cases and adjustments (owner's draft contract, 2026-12-13; server/keenCases.js): the case's records, the
// deltas and the totals they move, decisions and who may make them, preview and rescore, and that an adjusted score is
// the score of the adjusted statements on the upload path. In-memory database; nothing is fetched.
// Run: node server/keenCases.test.js
import assert from 'node:assert/strict';
import { casesResponse, spread, applyDeltas, balanceGaps, partsOf, tenantOf, DELTA_TREE, TOTALS_ONLY } from './keenCases.js';
import { scoreResponse } from './keenApi.js';
import { handleKeenCases } from './http.js';
import { createMemoryDb } from './memoryDb.js';
import { TEMPLATE_VERSION, TEMPLATE_LINES, STATUS } from '../statements/upload-template.js';

console.log = console.warn = () => {};
const out = process.stdout.write.bind(process.stdout);
let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); passed++; out(`  ✓ ${name}\n`); }
  catch (e) { failed++; out(`  ✗ ${name}\n      ${String(e.stack || e.message).split('\n').slice(0, 5).join('\n      ')}\n`); }
}

const KEY = 'k'.repeat(64), OTHER = 'o'.repeat(64);
const env = { KEEN_API_KEYS: `${KEY},${OTHER}`, KEEN_API_CASES: 'on' };
const NOW = '2026-03-31T00:00:00.000Z';

// the synthetic private distributor of server/keenApi.test.js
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
const template = (lines = {}) => ({
  version: TEMPLATE_VERSION,
  answers: {
    companyName: 'Example Supply Co.', industry: { choice: 'industrial-distribution' }, framework: 'US GAAP', currency: 'USD', units: 'thousands', basis: 'reviewed',
    fiscalYearStart: '2025-01-01', fiscalYearEnd: '2025-12-31', priorYearEnd: '2024-12-31', hasCashFlowStatement: true, yearsOfAccounts: 2,
    takesDeposits: false, bankruptcy: { filed: false }, goingConcern: { stated: false }
  },
  current: Object.fromEntries(TEMPLATE_LINES.map((l) => {
    const v = l.key in lines ? lines[l.key] : LINES[l.key];
    return [l.key, v === undefined ? { value: null, status: STATUS.none } : v && typeof v === 'object' ? v : { value: v, status: STATUS.value }];
  })),
  prior: Object.fromEntries(Object.entries(PRIOR).map(([k, v]) => [k, { value: v, status: STATUS.value }])),
  earlierYears: []
});

const SUPPLIER_AGENT = { party: 'supplier', actor: 'agent', name: 'Credit analyst' };
const BUYER_PERSON = { party: 'buyer', actor: 'person', name: 'A. Buyer' };
const EVIDENCE = [{ doc: 'FY2025 annual report.pdf', page: 14, quote: 'One-time restructuring charge of $1.2 million' }];

let db = createMemoryDb();
const call = (method, path, body, { key = KEY, e = env, d = db } = {}) =>
  casesResponse({ method, authorization: `Bearer ${key}`, url: `/api/v1/cases${path}`, body }, e, { db: d, now: () => NOW, rateLimit: () => true });
const open = (extra = {}) => call('POST', '', { company: { legal_name: 'Example Supply Co.' }, statements: template(), opened_by: SUPPLIER_AGENT, ...extra });
// a restructuring charge added back: operating costs 1,200 lower (statement units, thousands)
const addBack = (extra = {}) => ({ type: 'one_off_restructuring', deltas: [{ line: 'income.operatingIncome', period: 'current', delta: 1200 }], reason: 'A one-time restructuring charge, not recurring', evidence: EVIDENCE, proposed_by: SUPPLIER_AGENT, ...extra });

await test('off unless KEEN_API_CASES=on and keys are set (404); a wrong key: 401', async () => {
  assert.equal((await call('POST', '', {}, { e: { KEEN_API_KEYS: KEY } })).status, 404);
  assert.equal((await call('POST', '', {}, { e: { KEEN_API_CASES: 'on' } })).status, 404);
  assert.equal((await call('POST', '', {}, { key: 'z'.repeat(64) })).status, 401);
  assert.equal((await call('GET', '')).status, 405);
  assert.equal((await call('POST', '/x/y/z')).status, 404);
});

await test('opening a case: 201, scored, original = current, the filed statements kept as sent', async () => {
  const r = await open();
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const c = r.body;
  assert.match(c.case_id, /^[0-9a-f-]{36}$/);
  assert.equal(r.headers.Location, `/api/v1/cases/${c.case_id}`);
  assert.deepEqual(c.opened_by, SUPPLIER_AGENT);
  assert.deepEqual(c.original_score, c.current_score);
  for (const f of ['score', 'band', 'model_version', 'as_of', 'reason_codes', 'warnings']) assert.ok(f in c.original_score, f);
  assert.deepEqual(c.statements, template());
  assert.deepEqual(c.adjustments, []);
  // the same score as POST /api/v1/score on the same statements and date
  const s = await scoreResponse({ method: 'POST', authorization: `Bearer ${KEY}`, body: { statements: template() } }, env, { limiter: () => true, now: () => NOW });
  assert.equal(c.original_score.score, s.body.score);
  assert.equal(c.original_score.band, s.body.band);
});

await test('opening refuses a missing or wrong actor, company or statements, and a malformed debt figure (400)', async () => {
  assert.equal((await open({ opened_by: undefined })).status, 400);
  assert.equal((await open({ opened_by: { party: 'bank', actor: 'agent' } })).status, 400);
  assert.equal((await open({ opened_by: { party: 'buyer', actor: 'robot' } })).status, 400);
  assert.equal((await open({ company: 'X' })).status, 400);
  assert.equal((await open({ statements: undefined })).status, 400);
  assert.equal((await open({ debt: { dueWithin12m: { value: -5, source: 'x' } } })).status, 400);
  assert.equal((await open({ debt: { covenantBreach: { value: 'no' } } })).status, 400);
  const before = db._caseEvents.length;
  assert.equal((await open({ statements: { ...template(), answers: { ...template().answers, framework: 'IFRS' } } })).status, 422);
  assert.equal(db._caseEvents.length, before, 'no case is recorded when the statements cannot be scored');
});

await test('debt and facilities are recorded as sent (null = not disclosed) and not scored', async () => {
  const debt = { dueWithin12m: { value: 2100, source: 'debt note, p. 31' }, dueWithin24m: { value: null, source: null },
    undrawnCommittedFacilities: { value: 5000, source: 'credit agreement', expires: '2028-06-30' }, covenantBreach: { value: false, source: 'note 9' } };
  const r = await open({ debt });
  assert.equal(r.status, 201);
  assert.deepEqual(r.body.debt, debt);
  assert.equal(r.body.original_score.score, (await open()).body.original_score.score);
});

await test('a case is read only with the key that opened it; an unknown id: 404', async () => {
  const c = (await open()).body;
  const g = await call('GET', `/${c.case_id}`);
  assert.equal(g.status, 200);
  assert.deepEqual(g.body.original_score, c.original_score);
  assert.equal((await call('GET', `/${c.case_id}`, null, { key: OTHER })).status, 404);
  assert.equal((await call('GET', '/not-a-uuid')).status, 404);
  assert.equal((await call('GET', '/11111111-1111-4111-8111-111111111111')).status, 404);
  assert.ok(db._caseEvents.every((e) => /^[0-9a-f]{64}$/.test(e.tenant) && !JSON.stringify(e).includes(KEY)), 'the key is never stored');
  assert.equal(db._caseEvents.find((e) => e.case_id === c.case_id).tenant, tenantOf(KEY));
});

await test('a delta moves the totals that contain its line, each once', async () => {
  assert.deepEqual(spread('balance.shortTermBorrowings', 1000), {
    'balance.shortTermBorrowings': 1000, 'balance.shortTermDebt': 1000, 'balance.totalDebt': 1000, 'balance.totalCurrentLiabilities': 1000,
    'balance.totalLiabilities': 1000, 'balance.totalLiabilitiesAndEquity': 1000 });
  assert.deepEqual(spread('income.costOfRevenue', 100), {
    'income.costOfRevenue': 100, 'income.grossProfit': -100, 'income.operatingIncome': -100, 'income.incomeBeforeTax': -100, 'income.netIncome': -100 });
  assert.deepEqual(spread('balance.operatingLeaseLiabilitiesCurrent', 50), {
    'balance.operatingLeaseLiabilitiesCurrent': 50, 'balance.operatingLeaseLiabilities': 50, 'balance.totalCurrentLiabilities': 50,
    'balance.totalLiabilities': 50, 'balance.totalLiabilitiesAndEquity': 50 });
  assert.deepEqual(spread('cashFlow.capitalExpenditure', 10), { 'cashFlow.capitalExpenditure': 10, 'cashFlow.freeCashFlow': -10 });
  // every line of the tree is a template line, and every adjustable line has a path to its root
  const keys = new Set(TEMPLATE_LINES.map((l) => l.key));
  for (const [k, v] of Object.entries(DELTA_TREE)) for (const [p] of [...(v.into ?? []), ...(v.also ?? [])]) assert.ok(keys.has(k) && keys.has(p), `${k} -> ${p}`);
  for (const k of Object.keys(TOTALS_ONLY)) assert.ok(keys.has(k) && !(k in DELTA_TREE), k);
});

await test('adjusted statements still add up, and the filed statements are not touched', async () => {
  const filed = template();
  const deltas = [{ line: 'balance.shortTermBorrowings', period: 'current', delta: 1000 }, { line: 'balance.cashAndCashEquivalents', period: 'current', delta: 1000 }];
  assert.deepEqual(balanceGaps(deltas), { current: 0, prior: 0 });
  const { statements: st } = applyDeltas(filed, deltas);
  const v = (k) => st.current[k].value;
  assert.equal(v('balance.totalAssets'), 25500);
  assert.equal(v('balance.totalLiabilities') + v('balance.totalEquity'), v('balance.totalAssets'));
  assert.equal(v('balance.totalLiabilitiesAndEquity'), 25500);
  assert.equal(v('balance.totalCurrentLiabilities'), 9200);
  assert.equal(v('balance.totalCurrentAssets'), 17300);
  assert.deepEqual(filed, template());
  // a line the company has none of starts from 0 and is marked derived; a line left out cannot be adjusted
  const lease = applyDeltas(filed, [{ line: 'balance.operatingLeaseLiabilities', period: 'current', delta: 300 }]).statements;
  assert.deepEqual(lease.current['balance.operatingLeaseLiabilities'], { value: 300, status: STATUS.derived });
  const missing = template({ 'balance.inventory': { value: null, status: STATUS.notProvided } });
  assert.match(applyDeltas(missing, [{ line: 'balance.inventory', period: 'current', delta: 10 }]).error, /not provided/);
});

await test('proposing: 201 proposed, the score does not change; reason, evidence and the actor are required', async () => {
  const c = (await open()).body;
  const p = `/${c.case_id}/adjustments`;
  assert.equal((await call('POST', p, addBack({ reason: '' }))).status, 400);
  assert.equal((await call('POST', p, addBack({ evidence: [] }))).status, 400);
  assert.equal((await call('POST', p, addBack({ evidence: [{ doc: 'a.pdf', page: 0, quote: 'x' }] }))).status, 400);
  assert.equal((await call('POST', p, addBack({ evidence: [{ doc: 'a.pdf', page: 3, quote: '' }] }))).status, 400);
  assert.equal((await call('POST', p, addBack({ proposed_by: { party: 'supplier' } }))).status, 400);
  assert.equal((await call('POST', p, addBack({ type: '' }))).status, 400);
  const r = await call('POST', p, addBack());
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.id, 'adj_1');
  assert.equal(r.body.status, 'proposed');
  assert.deepEqual(r.body.evidence, EVIDENCE);
  assert.deepEqual(r.body.proposed_by, SUPPLIER_AGENT);
  const g = (await call('GET', `/${c.case_id}`)).body;
  assert.deepEqual(g.current_score, c.original_score);
  assert.equal(g.adjustments.length, 1);
  assert.deepEqual(g.statements, template(), 'the filed statements never change');
});

await test('proposing refuses a total, an unknown line, a zero delta, a prior line with no prior value, and an unbalanced balance sheet', async () => {
  const c = (await open()).body;
  const p = `/${c.case_id}/adjustments`;
  const with_ = (deltas) => call('POST', p, addBack({ deltas }));
  const total = await with_([{ line: 'balance.shortTermDebt', period: 'current', delta: 5 }]);
  assert.equal(total.status, 400); assert.match(total.body.message, /shortTermBorrowings/);
  assert.equal((await with_([{ line: 'balance.madeUp', period: 'current', delta: 5 }])).status, 400);
  assert.equal((await with_([{ line: 'income.revenue', period: 'current', delta: 0 }])).status, 400);
  assert.equal((await with_([{ line: 'income.interestExpense', period: 'prior', delta: 5 }])).status, 400);
  assert.equal((await with_([{ line: 'income.revenue', period: 'next', delta: 5 }])).status, 400);
  const gap = await with_([{ line: 'balance.shortTermBorrowings', period: 'current', delta: 1000 }]);
  assert.equal(gap.status, 400);
  assert.deepEqual(gap.body.balance_gap, { current: -1000, prior: 0 });
  // a cash figure pushed below zero fails Keen's sign check
  const neg = await with_([{ line: 'balance.cashAndCashEquivalents', period: 'current', delta: -3000 }, { line: 'balance.retainedEarnings', period: 'current', delta: -3000 }]);
  assert.equal(neg.status, 400, JSON.stringify(neg.body));
  assert.equal((await call('GET', `/${c.case_id}`)).body.adjustments.length, 0);
});

await test('decisions: who decided is recorded; only the proposing party withdraws (403); rejected or withdrawn is final (409)', async () => {
  const c = (await open()).body;
  const p = `/${c.case_id}/adjustments`;
  await call('POST', p, addBack());
  await call('POST', p, addBack({ type: 'second' }));
  await call('POST', p, addBack({ type: 'third' }));
  const decide = (id, decision, by, reason = 'checked against the annual report') => call('POST', `${p}/${id}/decision`, { decision, by, reason });
  assert.equal((await decide('adj_9', 'accept', BUYER_PERSON)).status, 404);
  assert.equal((await decide('adj_1', 'approve', BUYER_PERSON)).status, 400);
  assert.equal((await decide('adj_1', 'accept', { party: 'buyer' })).status, 400);
  const a = await decide('adj_1', 'accept', BUYER_PERSON);
  assert.equal(a.status, 200);
  assert.equal(a.body.status, 'accepted');
  assert.deepEqual(a.body.decisions.map((d) => [d.decision, d.by.party, d.by.actor]), [['accept', 'buyer', 'person']]);
  assert.equal((await decide('adj_1', 'accept', BUYER_PERSON)).status, 409);
  assert.equal((await decide('adj_2', 'withdraw', BUYER_PERSON)).status, 403);
  assert.equal((await decide('adj_2', 'reject', BUYER_PERSON)).body.status, 'rejected');
  assert.equal((await decide('adj_2', 'accept', BUYER_PERSON)).status, 409);
  assert.equal((await decide('adj_3', 'withdraw', { party: 'supplier', actor: 'person' })).body.status, 'withdrawn');
  assert.equal((await decide('adj_3', 'accept', BUYER_PERSON)).status, 409);
  // an accepted adjustment can still be withdrawn by its proposer
  assert.equal((await decide('adj_1', 'withdraw', SUPPLIER_AGENT)).body.status, 'withdrawn');
  const g = (await call('GET', `/${c.case_id}`)).body;
  assert.deepEqual(g.adjustments.map((x) => x.status), ['withdrawn', 'rejected', 'withdrawn']);
  assert.equal(g.adjustments[0].decisions.length, 2);
});

await test('preview: filed + the chosen adjustments, nothing saved; the score of the adjusted statements on the upload path', async () => {
  const c = (await open()).body;
  const p = `/${c.case_id}`;
  await call('POST', `${p}/adjustments`, addBack());
  const n = db._caseEvents.length;
  const none = await call('POST', `${p}/preview`, { adjustment_ids: [] });
  assert.equal(none.status, 200);
  assert.deepEqual(none.body, c.original_score);
  const one = await call('POST', `${p}/preview`, { adjustment_ids: ['adj_1'] });
  assert.equal(one.status, 200);
  assert.equal(db._caseEvents.length, n, 'nothing saved');
  // the same as scoring statements with the add-back made by hand (operating income, income before tax, net income)
  const byHand = template({ 'income.operatingIncome': 4300, 'income.incomeBeforeTax': 3880, 'income.netIncome': 3250 });
  const s = await scoreResponse({ method: 'POST', authorization: `Bearer ${KEY}`, body: { statements: byHand } }, env, { limiter: () => true, now: () => NOW });
  assert.equal(one.body.score, s.body.score);
  assert.ok(one.body.score >= c.original_score.score);
  assert.equal((await call('POST', `${p}/preview`, { adjustment_ids: ['adj_7'] })).status, 404);
  assert.equal((await call('POST', `${p}/preview`, { adjustment_ids: 'adj_1' })).status, 400);
  await call('POST', `${p}/adjustments/adj_1/decision`, { decision: 'reject', by: BUYER_PERSON, reason: 'recurring' });
  assert.equal((await call('POST', `${p}/preview`, { adjustment_ids: ['adj_1'] })).status, 409);
});

await test('rescore: filed + accepted only, saved as current; the original never changes', async () => {
  const c = (await open()).body;
  const p = `/${c.case_id}`;
  await call('POST', `${p}/adjustments`, addBack());
  await call('POST', `${p}/adjustments`, addBack({ type: 'not_accepted', deltas: [{ line: 'income.revenue', period: 'current', delta: 20000 }] }));
  await call('POST', `${p}/adjustments/adj_1/decision`, { decision: 'accept', by: BUYER_PERSON, reason: 'agreed' });
  const r = await call('POST', `${p}/rescore`, {});
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.applied, ['adj_1']);
  assert.deepEqual(r.body.original, c.original_score);
  const preview = (await call('POST', `${p}/preview`, { adjustment_ids: ['adj_1'] })).body;
  assert.deepEqual(r.body.adjusted, preview);
  const g = (await call('GET', p)).body;
  assert.deepEqual(g.current_score, r.body.adjusted);
  assert.deepEqual(g.original_score, c.original_score);
  assert.deepEqual(g.applied, ['adj_1']);
  // a rescore with nothing accepted returns to the filed score
  await call('POST', `${p}/adjustments/adj_1/decision`, { decision: 'withdraw', by: SUPPLIER_AGENT, reason: 'superseded' });
  const back = await call('POST', `${p}/rescore`, {});
  assert.deepEqual(back.body.adjusted, c.original_score);
  assert.deepEqual((await call('GET', p)).body.current_score, c.original_score);
});

await test('a write that loses a race re-reads the case and decides again', async () => {
  const base = createMemoryDb();
  let lose = 1;
  const racy = { ...base, async addCaseEvent(row) { if (row.seq > 0 && lose-- > 0) { await base.addCaseEvent({ ...row, kind: 'proposed', body: { id: 'adj_1', type: 'other', deltas: [], reason: 'r', evidence: [], proposed_by: BUYER_PERSON, created_at: NOW } }); throw Object.assign(new Error('taken'), { code: 'conflict' }); } return base.addCaseEvent(row); } };
  const c = (await call('POST', '', { company: { legal_name: 'X' }, statements: template(), opened_by: SUPPLIER_AGENT }, { d: racy })).body;
  const r = await call('POST', `/${c.case_id}/adjustments`, addBack(), { d: racy });
  assert.equal(r.status, 201);
  assert.equal(r.body.id, 'adj_2', 'numbered after the record that won');
});

await test('the HTTP route: the path from the rewrite (?p=) or the URL', async () => {
  assert.deepEqual(partsOf('/api/v1/cases'), []);
  assert.deepEqual(partsOf('/api/v1/cases/abc/adjustments/adj_1/decision'), ['abc', 'adjustments', 'adj_1', 'decision']);
  assert.deepEqual(partsOf('/api/v1/cases?p=abc%2Frescore'), ['abc', 'rescore']);
  const send = async (method, url, body) => {
    const chunks = body === undefined ? [] : [Buffer.from(JSON.stringify(body))];
    const req = Object.assign((async function* () { yield* chunks; })(), { method, url, headers: { authorization: `Bearer ${KEY}` } });
    const res = { status: 0, headers: {}, body: '', setHeader(k, v) { this.headers[k] = v; }, writeHead(s, h) { this.status = s; Object.assign(this.headers, h || {}); }, end(b) { this.body = b ?? ''; } };
    Object.defineProperty(res, 'statusCode', { set(v) { res.status = v; }, get() { return res.status; } });
    await handleKeenCases(req, res, env, { db, now: () => NOW, rateLimit: () => true });
    return { status: res.status, body: res.body ? JSON.parse(res.body) : null };
  };
  const c = await send('POST', '/api/v1/cases', { company: { legal_name: 'X' }, statements: template(), opened_by: SUPPLIER_AGENT });
  assert.equal(c.status, 201);
  assert.equal((await send('GET', `/api/v1/cases?p=${c.body.case_id}`)).status, 200);
  assert.equal((await send('POST', `/api/v1/cases/${c.body.case_id}/rescore`)).status, 200);
});

out(`\n${passed} passed, ${failed} failed\n`);
if (failed) process.exit(1);
