// Keen API v1 for agents (owner, 2026-12-13; server/keenAgentApi.js): /api/v1/explain and /api/v1/what-if give the MCP
// server's answers on the same input (one scoring path); /api/v1/read reads a document with the caller's own AI key, which
// is used for that request only and never appears in an answer, an error or a log row. Recorded fixtures and a fake AI
// client only: nothing is fetched. Run: node server/keenAgentApi.test.js
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { explainResponse, whatIfResponse, readResponse, AI_KEY_RE, READ_LIMITS } from './keenAgentApi.js';
import { mcpResponse } from './mcp.js';
import { scoreResponse } from './keenApi.js';
import { handleKeenRead } from './http.js';
import { fromCompanyFacts } from '../statements/sec-adapter.js';
import { NoStatementsError } from '../statements/canonical.js';

globalThis.fetch = () => { throw new Error('live network call in a test'); };
console.log = console.warn = console.info = () => {};
const out = process.stdout.write.bind(process.stdout);
let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); passed++; out(`  ✓ ${name}\n`); }
  catch (e) { failed++; out(`  ✗ ${name}\n      ${String(e.stack ?? e.message).split('\n').slice(0, 6).join('\n      ')}\n`); }
}

const KEY = 'k'.repeat(48);
const env = { KEEN_API_KEYS: KEY, KEEN_MCP_KEYS: KEY };
const READ_AT = '2026-10-12T00:00:00.000Z';
const FX = {};
for (const t of ['AAPL', 'MCD']) {
  const g = JSON.parse(fs.readFileSync(new URL(`../statements/fixtures/${t}.json`, import.meta.url), 'utf8'));
  FX[t] = fromCompanyFacts(g.companyfacts, { submissions: g.submissions, ticker: t, fetchedAt: READ_AT });
}
const sec = async (t) => {
  if (FX[t]) return { statements: structuredClone(FX[t]), fetchedAt: READ_AT };
  if (t === 'BUSY') throw Object.assign(new Error('busy'), { code: 'sec-busy' });
  throw new NoStatementsError('unknown-ticker', `No SEC filer has the ticker ${t}`);
};
const deps = { secStatements: sec, limiter: () => true, now: () => '2026-03-31T00:00:00.000Z' };
const post = (fn, body, { auth = `Bearer ${KEY}`, method = 'POST', e = env, extra = {} } = {}) => fn({ method, authorization: auth, body, ...extra }, e, deps);
const mcpTool = async (name, args) => (await mcpResponse({ method: 'POST', headers: { authorization: `Bearer ${KEY}` }, body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } } }, env, deps)).body.result.structuredContent;

// ---------- explain and what-if ----------
await test('explain and what-if: off without keys (404), POST only (405), the key (401), a JSON body (400)', async () => {
  for (const fn of [explainResponse, whatIfResponse]) {
    assert.equal((await post(fn, {}, { e: {} })).status, 404);
    assert.equal((await post(fn, {}, { method: 'GET' })).status, 405);
    assert.equal((await post(fn, {}, { auth: `Bearer ${'z'.repeat(48)}` })).status, 401);
    assert.equal((await post(fn, null)).status, 400);
  }
});

await test('explain: the MCP server\'s explain_score on the same 10-K, with request_id; its score is POST /score\'s', async () => {
  for (const t of ['AAPL', 'MCD']) {
    const r = await post(explainResponse, { request_id: 'r-1', company: { ticker: t } });
    assert.equal(r.status, 200, JSON.stringify(r.body).slice(0, 200));
    assert.equal(r.body.request_id, 'r-1');
    const { request_id, ...rest } = r.body;
    const { request_id: none, ...viaMcp } = await mcpTool('explain_score', { ticker: t });
    assert.equal(none, null);
    assert.deepEqual(rest, viaMcp);
    const s = await scoreResponse({ method: 'POST', authorization: `Bearer ${KEY}`, body: { company: { ticker: t } } }, env, deps);
    assert.equal(r.body.score, s.body.score);
    assert.ok(r.body.ratios.length >= 10 && r.body.arithmetic && r.body.notice);
  }
});

await test('explain: refusals as API v1 answers them (422 with the reason, 503 SEC busy, 400 neither subject)', async () => {
  const u = await post(explainResponse, { company: { ticker: 'ZZZZ' } });
  assert.equal(u.status, 422);
  assert.equal(u.body.error, 'insufficient_data');
  assert.equal(u.body.reason, 'unknown-ticker');
  const b = await post(explainResponse, { company: { ticker: 'BUSY' } });
  assert.equal(b.status, 503);
  assert.equal(b.headers['Retry-After'], '120');
  assert.equal((await post(explainResponse, { company: {} })).status, 400);
});

await test('what-if: the MCP server\'s what_if; refused adjustments are 400 invalid_input; adjustments required', async () => {
  const adj = { committed_credit_lines: 2e9, additional_debt: [{ type: 'other', amount: 5e8 }] };
  const r = await post(whatIfResponse, { request_id: 'w-1', company: { ticker: 'MCD' }, adjustments: adj });
  assert.equal(r.status, 200, JSON.stringify(r.body).slice(0, 300));
  const { request_id, ...rest } = r.body;
  assert.equal(request_id, 'w-1');
  assert.deepEqual(rest, await mcpTool('what_if', { ticker: 'MCD', adjustments: adj }));
  assert.equal((await post(whatIfResponse, { company: { ticker: 'MCD' } })).status, 400);
  const bad = await post(whatIfResponse, { company: { ticker: 'MCD' }, adjustments: { corrections: [{ field: 'ratios.currentRatio', value: 2 }] } });
  assert.equal(bad.status, 400);
  assert.equal(bad.body.error, 'invalid_input');
  assert.equal((await post(whatIfResponse, { company: { ticker: 'MCD' }, adjustments: {} })).status, 400);
});

// ---------- read, with the caller's own AI key ----------
const PDF = fs.readFileSync(new URL('../statements/fixtures/documents/aapl-20250927.pdf', import.meta.url));
const REC = JSON.parse(fs.readFileSync(new URL('./documentRead/fixtures/aapl-reading-step0-r2.json', import.meta.url), 'utf8'));
const AI_KEY = `sk-ant-api03-${'Q'.repeat(60)}_test`;
const readEnv = { ...env, KEEN_API_READ: 'on' };
// a fake Anthropic client: answers the first reading with the recorded output, a later pass with nothing new
function fakeClientFor(seen, { status = null } = {}) {
  return (key) => {
    seen.push(key);
    const answer = (params) => {
      if (status) { const e = new (class AuthenticationError extends Error {})(`bad key ${key}`); e.status = status; throw e; }
      const ask = params.messages[0].content.at(-1).text;
      const output = /notes the first reading asked for|A check failed/.test(ask) ? { ...structuredClone(REC.output), notesWanted: [] } : { ...structuredClone(REC.output), notesWanted: [] };
      return { model: 'claude-opus-5-5', stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(output) }], usage: REC.usage };
    };
    return { messages: { create: async (p) => answer(p), stream: (p) => ({ finalMessage: async () => answer(p) }) } };
  };
}
const read = (body, { aiKey = AI_KEY, e = readEnv, auth = `Bearer ${KEY}`, client } = {}) =>
  readResponse({ method: 'POST', authorization: auth, body, aiKey }, e, { limiter: () => true, aiClientFor: client });
const DOC = { name: 'aapl-10k.pdf', content_base64: PDF.toString('base64') };

await test('read: off unless KEEN_API_READ=on (404); the Keen key is checked before anything else', async () => {
  const seen = [];
  assert.equal((await read({ document: DOC }, { e: env, client: fakeClientFor(seen) })).status, 404);
  assert.equal((await read({ document: DOC }, { auth: '', client: fakeClientFor(seen) })).status, 401);
  assert.equal(seen.length, 0, 'no AI client made without a valid Keen key');
});

await test('read: the caller\'s own AI key is required and must look like one; Keen\'s own key is never used', async () => {
  const seen = [];
  const none = await read({ document: DOC }, { aiKey: '', e: { ...readEnv, FILE_ANTHROPIC_API_KEY: `sk-ant-keens-own-${'x'.repeat(30)}` }, client: fakeClientFor(seen) });
  assert.equal(none.status, 400);
  assert.equal(none.body.error, 'ai_key_required');
  const bad = await read({ document: DOC }, { aiKey: 'not-a-key', client: fakeClientFor(seen) });
  assert.equal(bad.body.error, 'invalid_ai_key');
  assert.equal(seen.length, 0);
  assert.ok(AI_KEY_RE.test(AI_KEY) && !AI_KEY_RE.test('sk-ant-short') && !AI_KEY_RE.test(`sk-ant-${'a'.repeat(30)} x`));
});

await test('read: a PDF -> proposed statements, every line with its printed sources, usage; the statements score through POST /score', async () => {
  const seen = [];
  const r = await read({ request_id: 'd-1', document: DOC }, { client: fakeClientFor(seen) });
  assert.equal(r.status, 200, JSON.stringify(r.body).slice(0, 400));
  assert.deepEqual(seen, [AI_KEY], 'the caller\'s key, once, for this request\'s client');
  assert.equal(r.body.request_id, 'd-1');
  assert.ok(r.body.lines.length > 20);
  assert.ok(r.body.lines.some((l) => l.status === 'value' && l.sources.length && l.sources[0].page));
  assert.ok(r.body.usage.input_tokens > 0);
  assert.match(r.body.next, /POST \/api\/v1\/score/);
  assert.ok(r.body.notice);
  // the proposed statements, with the caller's answers filled in, score on the upload path
  const st = structuredClone(r.body.statements);
  Object.assign(st.answers, { industry: { choice: 'technology-hardware' }, basis: 'audited', hasCashFlowStatement: true, yearsOfAccounts: 3, takesDeposits: false, bankruptcy: { filed: false }, fiscalYearStart: '2024-09-29' });
  const s = await scoreResponse({ method: 'POST', authorization: `Bearer ${KEY}`, body: { company: { legal_name: 'Apple Inc.' }, statements: st } }, env, deps);
  assert.ok([200, 422].includes(s.status), JSON.stringify(s.body).slice(0, 300));
});

await test('read: the AI key never appears in an answer, success or failure', async () => {
  const ok = await read({ document: DOC }, { client: fakeClientFor([]) });
  assert.ok(!JSON.stringify(ok).includes(AI_KEY));
  const refused = await read({ document: DOC }, { client: fakeClientFor([], { status: 401 }) });
  assert.equal(refused.status, 400);
  assert.equal(refused.body.error, 'invalid_ai_key');
  assert.ok(!JSON.stringify(refused).includes(AI_KEY), 'the provider\'s error text (which names the key here) is not passed on');
  const limited = await read({ document: DOC }, { client: fakeClientFor([], { status: 429 }) });
  assert.equal(limited.body.error, 'ai_rate_limited');
  assert.ok(!JSON.stringify(limited).includes(AI_KEY));
});

await test('read: not a document (415), too large (413), missing (400)', async () => {
  const seen = [];
  assert.equal((await read({ document: { name: 'x.txt', content_base64: Buffer.from('hello world').toString('base64') } }, { client: fakeClientFor(seen) })).status, 415);
  const big = 'A'.repeat(Math.ceil(READ_LIMITS.maxBytes / 3) * 4 + 100);
  assert.equal((await read({ document: { name: 'big.pdf', content_base64: big } }, { client: fakeClientFor(seen) })).status, 413);
  assert.equal((await read({}, { client: fakeClientFor(seen) })).status, 400);
  assert.equal(seen.length, 0);
});

await test('over HTTP: the X-Keen-AI-Key header is taken out of the request and never echoed', async () => {
  const seen = [];
  let headersAfter = null;
  const server = http.createServer(async (req, res) => { await handleKeenRead(req, res, readEnv, { limiter: () => true, aiClientFor: fakeClientFor(seen) }); headersAfter = { ...req.headers }; });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const body = JSON.stringify({ document: DOC });
    const text = await new Promise((resolve, reject) => {
      const rq = http.request({ host: '127.0.0.1', port: server.address().port, path: '/api/v1/read', method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body), Authorization: `Bearer ${KEY}`, 'X-Keen-AI-Key': AI_KEY } }, (rs) => {
        const c = []; rs.on('data', (d) => c.push(d)); rs.on('end', () => resolve({ status: rs.statusCode, headers: rs.headers, text: Buffer.concat(c).toString('utf8') }));
      });
      rq.on('error', reject); rq.end(body);
    });
    assert.equal(text.status, 200, text.text.slice(0, 300));
    assert.ok(!text.text.includes(AI_KEY));
    assert.ok(!JSON.stringify(text.headers).includes(AI_KEY));
    assert.equal(headersAfter['x-keen-ai-key'], undefined);
    assert.deepEqual(seen, [AI_KEY]);
  } finally { await new Promise((r) => server.close(r)); }
});

out(`\n${passed} passed, ${failed} failed\n`);
if (failed) process.exit(1);
