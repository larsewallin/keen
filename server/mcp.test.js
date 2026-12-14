// Keen for agents (owner, 2026-11-22; server/mcp.js): the MCP server. The protocol (keys, methods, notifications, version
// negotiation), each tool against API v1's answer on the same input (no second scoring path), explain_score against the
// engine, what_if against the file contract and its monotonicity, the resources against the Documentation draft, the
// disclaimer and the source words, and a real MCP client (the official SDK, a devDependency) over HTTP.
// Recorded SEC fixtures only; nothing is fetched. Run: node server/mcp.test.js
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { mcpResponse, mcpKeys, TOOLS, NOTICE, MCP_PROTOCOL_VERSIONS, whatIf } from './mcp.js';
import { scoreResponse } from './keenApi.js';
import { handleMcp } from './http.js';
import { docSections } from './mcpDocs.js';
import { fromCompanyFacts } from '../statements/sec-adapter.js';
import { NoStatementsError } from '../statements/canonical.js';
import { TEMPLATE_VERSION, TEMPLATE_LINES, STATUS } from '../statements/upload-template.js';
import { bandsFor } from '../scoring-engine/index.js';
import { SOURCE_WORDS } from '../scripts/bundle-scan.mjs';
import { store } from '../src/lib/storage.js';

console.log = console.warn = () => {};
const out = process.stdout.write.bind(process.stdout);
let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); passed++; out(`  ✓ ${name}\n`); }
  catch (e) { failed++; out(`  ✗ ${name}\n      ${String(e.stack ?? e.message).split('\n').slice(0, 5).join('\n      ')}\n`); }
}

const KEY = 'm'.repeat(48);
const env = { KEEN_MCP_KEYS: `${'y'.repeat(40)}, ${KEY}` };
const READ_AT = '2026-10-12T00:00:00.000Z';
const NOW = () => '2026-03-31T00:00:00.000Z';
const FX = {};
for (const t of ['AAPL', 'MCD', 'CAT']) {
  const g = JSON.parse(fs.readFileSync(new URL(`../statements/fixtures/${t}.json`, import.meta.url), 'utf8'));
  FX[t] = fromCompanyFacts(g.companyfacts, { submissions: g.submissions, ticker: t, fetchedAt: READ_AT });
}
const sec = async (t) => {
  if (FX[t]) return { statements: structuredClone(FX[t]), fetchedAt: READ_AT };
  if (t === 'BUSY') throw Object.assign(new Error('busy'), { code: 'sec-busy' });
  throw new NoStatementsError('unknown-ticker', `No SEC filer has the ticker ${t}`);
};
const deps = { secStatements: sec, limiter: () => true, now: NOW };
let n = 0;
const rpc = async (method, params, { auth = `Bearer ${KEY}`, e = env, httpMethod = 'POST', id = ++n } = {}) =>
  mcpResponse({ method: httpMethod, headers: { authorization: auth }, body: { jsonrpc: '2.0', id, method, ...(params ? { params } : {}) } }, e, deps);
const tool = async (name, args) => (await rpc('tools/call', { name, arguments: args })).body.result;

// the synthetic private wholesale distributor of server/keenApi.test.js, in the template's shape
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
const STATEMENTS = {
  version: TEMPLATE_VERSION,
  answers: {
    companyName: 'Example Supply Co.', industry: { choice: 'industrial-distribution' }, framework: 'US GAAP', currency: 'USD', units: 'thousands', basis: 'reviewed',
    fiscalYearStart: '2025-01-01', fiscalYearEnd: '2025-12-31', priorYearEnd: '2024-12-31', hasCashFlowStatement: true, yearsOfAccounts: 2,
    takesDeposits: false, bankruptcy: { filed: false }, goingConcern: { stated: false }
  },
  current: Object.fromEntries(TEMPLATE_LINES.map((l) => [l.key, LINES[l.key] === undefined ? { value: null, status: STATUS.none } : { value: LINES[l.key], status: STATUS.value }])),
  prior: Object.fromEntries(Object.entries(PRIOR).map(([k, v]) => [k, { value: v, status: STATUS.value }])),
  earlierYears: []
};

const withoutNotice = ({ notice, ...rest }) => rest;
const sourceWordsIn = (text) => SOURCE_WORDS.filter(([, re]) => new RegExp(re.source, re.flags.replace('g', '')).test(text)).map(([w]) => w);

// ---------- protocol ----------
await test('off without keys (404); short keys ignored; wrong or missing key 401 with WWW-Authenticate', async () => {
  assert.equal((await rpc('ping', null, { e: {} })).status, 404);
  assert.equal((await rpc('ping', null, { e: { KEEN_MCP_KEYS: 'short' } })).status, 404);
  assert.deepEqual(mcpKeys({ KEEN_MCP_KEYS: ` ${KEY} ,,tooshort` }), [KEY]);
  const r = await rpc('ping', null, { auth: '' });
  assert.equal(r.status, 401);
  assert.match(r.headers['WWW-Authenticate'], /^Bearer/);
  assert.equal((await rpc('ping', null, { auth: `Bearer ${'z'.repeat(48)}` })).status, 401);
  assert.equal((await rpc('ping', null, { auth: KEY })).status, 401);
});

await test('the key does not open API v1, and API v1 keys do not open MCP', async () => {
  const api = await scoreResponse({ method: 'POST', authorization: `Bearer ${KEY}`, body: { company: { ticker: 'AAPL' } } }, env, { secStatements: sec, limiter: () => true });
  assert.equal(api.status, 404);   // no KEEN_API_KEYS in this env
  assert.equal((await rpc('ping', null, { e: { KEEN_API_KEYS: KEY } })).status, 404);
});

await test('POST only (GET and DELETE 405: stateless, no event stream); rate limit 429', async () => {
  assert.equal((await rpc('ping', null, { httpMethod: 'GET' })).status, 405);
  assert.equal((await rpc('ping', null, { httpMethod: 'DELETE' })).status, 405);
  const r = await mcpResponse({ method: 'POST', headers: { authorization: `Bearer ${KEY}` }, body: { jsonrpc: '2.0', id: 1, method: 'ping' } }, env, { ...deps, limiter: () => false });
  assert.equal(r.status, 429);
  assert.equal(r.headers['Retry-After'], '3600');
});

await test('initialize: negotiates the version, names the server, says what Keen is and the disclaimer', async () => {
  for (const v of MCP_PROTOCOL_VERSIONS) assert.equal((await rpc('initialize', { protocolVersion: v, capabilities: {}, clientInfo: { name: 't', version: '1' } })).body.result.protocolVersion, v);
  const r = (await rpc('initialize', { protocolVersion: '2099-01-01', capabilities: {}, clientInfo: { name: 't', version: '1' } })).body.result;
  assert.equal(r.protocolVersion, MCP_PROTOCOL_VERSIONS[0]);
  assert.equal(r.serverInfo.name, 'keen');
  assert.ok(r.capabilities.tools && r.capabilities.resources);
  assert.ok(r.instructions.includes(NOTICE));
  assert.match(r.instructions, /not for decisions about individuals|must not be used for decisions about individuals/);
});

await test('notifications and responses answer 202 with no body; unknown method -32601; invalid request -32600; batch', async () => {
  const note = await mcpResponse({ method: 'POST', headers: { authorization: `Bearer ${KEY}` }, body: { jsonrpc: '2.0', method: 'notifications/initialized' } }, env, deps);
  assert.equal(note.status, 202);
  assert.equal(note.body, null);
  assert.equal((await rpc('nope')).body.error.code, -32601);
  const bad = await mcpResponse({ method: 'POST', headers: { authorization: `Bearer ${KEY}` }, body: { hello: 1 } }, env, deps);
  assert.equal(bad.body.error.code, -32600);
  const parse = await mcpResponse({ method: 'POST', headers: { authorization: `Bearer ${KEY}` }, body: undefined }, env, deps);
  assert.equal(parse.body.error.code, -32700);
  const batch = await mcpResponse({ method: 'POST', headers: { authorization: `Bearer ${KEY}` }, body: [{ jsonrpc: '2.0', id: 1, method: 'ping' }, { jsonrpc: '2.0', method: 'notifications/initialized' }, { jsonrpc: '2.0', id: 2, method: 'tools/list' }] }, env, deps);
  assert.equal(batch.body.length, 2);
  assert.deepEqual(batch.body.map((x) => x.id), [1, 2]);
});

await test('tools/list: the five tools, each read-only, with an object input schema and the disclaimer\'s point in the score tools', async () => {
  const tools = (await rpc('tools/list')).body.result.tools;
  assert.deepEqual(tools.map((t) => t.name), ['score_company', 'score_statements', 'get_statement_template', 'explain_score', 'what_if']);
  for (const t of tools) {
    assert.equal(t.inputSchema.type, 'object', t.name);
    assert.equal(t.annotations.readOnlyHint, true, t.name);
    assert.equal(t.annotations.destructiveHint, false, t.name);
    assert.ok(t.description.length > 40, t.name);
  }
  assert.match(tools[0].description, /not a credit rating/);
  assert.equal(JSON.stringify(TOOLS), JSON.stringify(tools));
});

// ---------- each tool ----------
await test('score_company: exactly API v1\'s answer on the same 10-K, with the disclaimer', async () => {
  for (const t of ['AAPL', 'MCD', 'CAT']) {
    const r = await tool('score_company', { ticker: t.toLowerCase() });
    assert.equal(r.isError, false, t);
    const api = await scoreResponse({ method: 'POST', authorization: `Bearer ${KEY}`, body: { company: { ticker: t } } }, { KEEN_API_KEYS: KEY }, { secStatements: sec, limiter: () => true });
    assert.equal(api.status, 200);
    assert.deepEqual(withoutNotice(r.structuredContent), withoutNotice(api.body), t);
    assert.equal(r.structuredContent.notice, NOTICE);
    assert.deepEqual(JSON.parse(r.content[0].text), r.structuredContent);
  }
});

await test('score_company refusals and SEC busy: a tool error (isError) with the reason, not a protocol error', async () => {
  const r = await tool('score_company', { ticker: 'ZZZZ' });
  assert.equal(r.isError, true);
  assert.equal(r.structuredContent.reason, 'unknown-ticker');
  const b = await tool('score_company', { ticker: 'BUSY' });
  assert.equal(b.isError, true);
  assert.equal(b.structuredContent.reason, 'sec-busy');
  assert.equal(b.structuredContent.retry_after_seconds, 120);
  const bad = await tool('score_company', { ticker: '$$$' });
  assert.equal(bad.isError, true);
  assert.equal((await tool('score_company', {})).isError, true);
  assert.equal((await rpc('tools/call', { name: 'nope', arguments: {} })).body.error.code, -32602);
});

await test('score_statements: exactly API v1\'s answer on the same statements; blocked statements say what to correct', async () => {
  const r = await tool('score_statements', { company_name: 'Example Supply Co.', statements: STATEMENTS });
  assert.equal(r.isError, false, JSON.stringify(r.structuredContent));
  const api = await scoreResponse({ method: 'POST', authorization: `Bearer ${KEY}`, body: { company: { legal_name: 'Example Supply Co.' }, statements: STATEMENTS } }, { KEEN_API_KEYS: KEY }, { secStatements: sec, limiter: () => true, now: NOW });
  assert.equal(api.status, 200);
  assert.deepEqual(withoutNotice(r.structuredContent), withoutNotice(api.body));
  const broken = structuredClone(STATEMENTS);
  broken.current['balance.totalAssets'] = { value: 99999, status: STATUS.value };
  const b = await tool('score_statements', { statements: broken });
  assert.equal(b.isError, true);
  assert.equal(b.structuredContent.reason, 'blocked');
  assert.ok(b.structuredContent.checks.length > 0);
});

await test('get_statement_template: API v1\'s template, plus the correctable fields and the entry types', async () => {
  const r = (await tool('get_statement_template', {})).structuredContent;
  assert.equal(r.version, TEMPLATE_VERSION);
  assert.equal(r.lines.length, TEMPLATE_LINES.length);
  assert.ok(r.correctable_fields.some((f) => f.field === 'income.operatingIncome'));
  assert.ok(r.additional_debt_types.supplierFinance && r.obligation_types.committedCapex);
});

await test('explain_score: adds up (categories -> sum -> industry risk -> limits -> score), benchmarks are the engine\'s rows', async () => {
  for (const t of ['AAPL', 'MCD', 'CAT']) {
    const r = await tool('explain_score', { ticker: t });
    assert.equal(r.isError, false, t);
    const x = r.structuredContent;
    const s = (await tool('score_company', { ticker: t })).structuredContent;
    assert.equal(x.score, s.score, t);
    assert.equal(x.arithmetic.score, x.score, t);
    assert.equal(Math.round(x.arithmetic.categories.reduce((a, c) => a + c.points, 0) * 100) / 100, x.arithmetic.sum, t);
    assert.ok(x.ratios.length >= 10, t);
    for (const q of x.ratios.filter((y) => y.benchmarks)) {
      assert.ok(['higher', 'lower'].includes(q.better), `${t} ${q.key}`);
      if (q.points != null) assert.ok(q.points <= q.max_points + 0.011, `${t} ${q.key}: ${q.points} of ${q.max_points}`);   // cents, as shown
    }
    // the benchmark rows are the engine's for the score's industry, size and sub-sector
    const st = FX[t];
    const { calculateFullScore, industryOf } = await import('../scoring-engine/index.js');
    const res = calculateFullScore(structuredClone(st), industryOf(st.profile));
    const rows = bandsFor(res.detectedIndustry, res.sizeBand, res.bandSubsector, res.bandScope);
    for (const q of x.ratios.filter((y) => y.benchmarks)) assert.deepEqual(q.benchmarks, { excellent: rows[q.key].excellent, good: rows[q.key].good, fair: rows[q.key].fair, poor: rows[q.key].poor }, `${t} ${q.key}`);
    assert.ok(x.main_drivers.every((d) => typeof d === 'string' && !/\{[a-zA-Z]+\}/.test(d)), `${t}: unfilled placeholder`);
    assert.ok(x.could_raise_the_score.every((d) => !/\{[a-zA-Z]+\}/.test(d.text)), `${t}: unfilled placeholder`);
    assert.equal(x.notice, NOTICE);
  }
});

await test('explain_score on statements, and either ticker or statements (not both, not neither)', async () => {
  const r = await tool('explain_score', { company_name: 'Example Supply Co.', statements: STATEMENTS });
  assert.equal(r.isError, false, JSON.stringify(r.structuredContent).slice(0, 300));
  assert.equal(r.structuredContent.company.name, 'Example Supply Co.');
  assert.equal((await tool('explain_score', {})).isError, true);
  assert.equal((await tool('explain_score', { ticker: 'AAPL', statements: STATEMENTS })).isError, true);
});

await test('what_if: credit lines and a one-time item can raise the Adjusted score; added debt and obligations never do; the Filed score is the API\'s', async () => {
  for (const t of ['AAPL', 'MCD', 'CAT']) {
    const filed = (await tool('score_company', { ticker: t })).structuredContent.score;
    const lines = (await tool('what_if', { ticker: t, adjustments: { committed_credit_lines: 5e9 } })).structuredContent;
    assert.equal(lines.filed_score, filed, t);
    assert.ok(lines.adjusted_score >= filed, `${t}: credit lines lowered the score`);
    const debt = (await tool('what_if', { ticker: t, adjustments: { additional_debt: [{ type: 'other', amount: 2e9 }], obligations_12m: [{ type: 'settlement', amount: 1e9 }] } })).structuredContent;
    assert.ok(debt.adjusted_score <= filed, `${t}: added debt raised the score`);
    assert.deepEqual(debt.applied, ['Additional data']);
  }
  const re = (await tool('what_if', { ticker: 'MCD', adjustments: { ebitda_restatement: { amount: 5e8, cash: false } } })).structuredContent;
  assert.ok(re.adjusted_score >= re.filed_score);
  assert.equal(re.notice, NOTICE);
});

await test('what_if: refusals are tool errors; nothing is left behind in the store', async () => {
  const bad = await tool('what_if', { ticker: 'AAPL', adjustments: { corrections: [{ field: 'ratios.currentRatio', value: 2 }] } });
  assert.equal(bad.isError, true);
  assert.match(bad.structuredContent.error, /ratio/);
  assert.equal((await tool('what_if', { ticker: 'AAPL', adjustments: {} })).isError, true);
  assert.equal((await tool('what_if', { ticker: 'AAPL', adjustments: { obligations_12m: [{ type: 'operatingLease', amount: 1 }] } })).isError, true);
  assert.equal(store(), globalThis.localStorage);   // the throwaway store is gone
  // concurrent what-ifs keep apart
  const [a, b] = await Promise.all([
    tool('what_if', { ticker: 'AAPL', adjustments: { committed_credit_lines: 1e9 } }),
    tool('what_if', { ticker: 'MCD', adjustments: { committed_credit_lines: 1e9 } })]);
  assert.equal(a.structuredContent.company.ticker, 'AAPL');
  assert.equal(b.structuredContent.company.ticker, 'MCD');
  assert.equal(typeof whatIf, 'function');
});

await test('what_if on statements: a correction moves the Adjusted score, the Filed score is score_statements\'', async () => {
  const filed = (await tool('score_statements', { company_name: 'Example Supply Co.', statements: STATEMENTS })).structuredContent.score;
  const r = (await tool('what_if', { company_name: 'Example Supply Co.', statements: STATEMENTS, adjustments: { corrections: [{ field: 'balance.cashAndCashEquivalents', value: 6200000 }] } })).structuredContent;
  assert.equal(r.filed_score, filed, JSON.stringify(r).slice(0, 300));
  assert.ok(r.adjusted_score >= filed);
});

// ---------- resources ----------
await test('resources: Documentation per section, word for word the draft; score labels; industries', async () => {
  const list = (await rpc('resources/list')).body.result.resources;
  const draft = fs.readFileSync(new URL('../docs/documentation.md', import.meta.url), 'utf8');
  assert.equal(list[0].uri, 'keen://documentation');
  for (const s of docSections()) {
    assert.ok(list.some((r) => r.uri === s.uri), s.uri);
    const c = (await rpc('resources/read', { uri: s.uri })).body.result.contents[0];
    assert.ok(draft.includes(c.text), `section ${s.n} differs from docs/documentation.md`);
  }
  const contents = (await rpc('resources/read', { uri: 'keen://documentation' })).body.result.contents[0].text;
  assert.ok(docSections().every((s) => contents.includes(s.uri)));
  const labels = JSON.parse((await rpc('resources/read', { uri: 'keen://score-labels' })).body.result.contents[0].text);
  assert.equal(labels.bands.length, 6);
  assert.ok(labels.bands.every((b) => typeof b.hard_event_rate_12m === 'number'));
  const ind = JSON.parse((await rpc('resources/read', { uri: 'keen://industries' })).body.result.contents[0].text);
  assert.ok(ind.subsectors.some((s) => s.id === 'F1' && s.scored));
  assert.equal((await rpc('resources/read', { uri: 'keen://nope' })).body.error.code, -32002);
});

await test('no benchmark source word anywhere an agent can read (tools, results, resources)', async () => {
  const texts = [JSON.stringify(TOOLS), JSON.stringify((await rpc('initialize', { protocolVersion: MCP_PROTOCOL_VERSIONS[0], capabilities: {}, clientInfo: { name: 't', version: '1' } })).body)];
  for (const t of ['AAPL', 'MCD', 'CAT']) {
    texts.push(JSON.stringify(await tool('explain_score', { ticker: t })));
    texts.push(JSON.stringify(await tool('what_if', { ticker: t, adjustments: { committed_credit_lines: 1e9 } })));
  }
  texts.push(JSON.stringify(await tool('get_statement_template', {})));
  for (const r of (await rpc('resources/list')).body.result.resources) texts.push((await rpc('resources/read', { uri: r.uri })).body.result.contents[0].text);
  for (const x of texts) assert.deepEqual(sourceWordsIn(x), []);
});

// ---------- a real client over HTTP ----------
await test('the official MCP client connects over HTTP, lists and calls every tool, reads a resource', async () => {
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
  const { StreamableHTTPClientTransport } = await import('@modelcontextprotocol/sdk/client/streamableHttp.js');
  const server = http.createServer((req, res) => handleMcp(req, res, env, { secStatements: sec, limiter: () => true }));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = new URL(`http://127.0.0.1:${server.address().port}/api/mcp`);
  const client = new Client({ name: 'keen-test', version: '1.0.0' });
  try {
    await client.connect(new StreamableHTTPClientTransport(url, { requestInit: { headers: { Authorization: `Bearer ${KEY}` } } }));
    assert.equal(client.getServerVersion().name, 'keen');
    const { tools } = await client.listTools();
    assert.equal(tools.length, 5);
    const s = await client.callTool({ name: 'score_company', arguments: { ticker: 'MCD' } });
    assert.equal(s.isError, false);
    assert.equal(typeof s.structuredContent.score, 'number');
    for (const [name, args] of [['explain_score', { ticker: 'AAPL' }], ['what_if', { ticker: 'CAT', adjustments: { committed_credit_lines: 1e9 } }],
      ['get_statement_template', {}], ['score_statements', { company_name: 'Example Supply Co.', statements: STATEMENTS }]]) {
      const r = await client.callTool({ name, arguments: args });
      assert.equal(r.isError, false, name);
    }
    const res = await client.readResource({ uri: 'keen://score-labels' });
    assert.ok(res.contents[0].text.includes('bands'));
    assert.ok((await client.listResources()).resources.length > 15);
    // a wrong key is refused before anything is read
    const other = new Client({ name: 'keen-test', version: '1.0.0' });
    await assert.rejects(other.connect(new StreamableHTTPClientTransport(url, { requestInit: { headers: { Authorization: `Bearer ${'q'.repeat(48)}` } } })));
  } finally {
    await client.close().catch(() => {});
    await new Promise((r) => server.close(r));
  }
});

out(`\n${passed} passed, ${failed} failed\n`);
if (failed) process.exit(1);
