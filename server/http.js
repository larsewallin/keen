// HTTP entry points (Node req/res), shared by the Vercel functions (api/*.js) and the Vite dev server:
//   POST /api/contract  { op, args }   the server-side file contract; requires a signed-in user (Bearer token)
//   GET  /api/contract?version         the server's version only (scoring revision and deploy commit), signed out too;
//                                       every /api/contract answer carries it in X-Keen-Version (server/version.js)
//   GET  /api/statements?ticker=X      SEC statements; requires a signed-in user once File's Supabase is configured,
//                                       served through the shared cache and the 4/s limiter
// (source: industry data; the citation is in Keen's private source register)
//                                       (app_admins). Without File's Supabase it answers only in the dev server.
//                                       ?view=access-requests: the beta access requests (admins only)
//   POST /api/access-request           signed out: a request for beta access (email, company, note); honeypot and rate
//                                       limit (server/accessRequests.js); answers { received: true } and nothing else
//   POST /api/signin { email }         signed out: the shared demo's entry (server/demo.js); every attempt rate-limited;
//                                       the demo address gets a session and the demo key, any other { method: 'email' }
//   GET  /api/public-score[?ticker=X]  signed out (owner, 2026-11-08; server/publicScore.js): off unless
//                                       FILE_PUBLIC_SCORING=on; no ticker: the status ({ on }, the Turnstile site key when
//                                       on); a ticker: the Turnstile check and the limits, then the statements as
//                                       /api/statements gives them (X-Keen-Turnstile: the token)
//   GET  /api/v1/template              server to server: the statement lines for a company without a ticker (keenApi.js)
//   POST /api/v1/score                 server to server (owner, 2026-11-13; server/keenApi.js): a company's ticker -> its
//                                       Filed score from the latest 10-K; KEEN_API_KEYS as the bearer; off without keys
//   POST /api/mcp                      Keen for agents (owner, 2026-11-22; server/mcp.js): the MCP server, stateless
//                                       Streamable HTTP (JSON answers, no event stream); KEEN_MCP_KEYS as the bearer; off
//                                       without keys; read-only, the same scoring path as /api/v1/score
//   GET  /api/cron/demo-reset          the Vercel cron (hourly; owner, 2026-11-09; server/demoReset.js): the demo's nightly
//                                       reset in the first hour after New York midnight; CRON_SECRET as the bearer
// A demo session's requests carry its demo key (X-Keen-Demo); fileService.js checks it.
import { fileEnv } from './env.js';
import { createSupabaseDb } from './supabaseDb.js';
import { createSharedSec, createFilingCheck } from './secShared.js';
import { evidenceEnabled, uploadsEnabled, uploadOrgs, pdfReadEnabled, confirmAllOrgs } from './uploads.js';
import { createFileService, ServiceError } from './fileService.js';
import { createSummarizer } from './aiSummary.js';
import { createAi } from './ai.js';
import { configureGovernance, governanceFromEnv } from '../src/lib/governance.js';
import { statementsResponse } from '../statements/handler.js';
import { secUserAgent } from '../statements/sec-fetch.js';
import { calibrationData } from './calibration/index.js';
import { submitAccessRequest, sourceHashOf } from './accessRequests.js';
import { demoSettings, signIn, DEMO_HEADER } from './demo.js';
import { serverVersion, versionHeaders } from './version.js';
import { publicSettings, publicGate, PUBLIC_MAX_WAIT_S, TURNSTILE_HEADER } from './publicScore.js';
import { cronAuthorized, nightlyDemoReset } from './demoReset.js';
import { normalizeTicker } from '../statements/sec-fetch.js';
import { isPrivateTicker } from '../statements/privateCompany.js';
import { scoreResponse, templateResponse, createRateLimiter, apiKeys } from './keenApi.js';
import { mcpResponse } from './mcp.js';
import { explainResponse, whatIfResponse, readResponse } from './keenAgentApi.js';
import { casesResponse, casesOn } from './keenCases.js';
import { createSecClient } from '../statements/sec-fetch.js';

const JSON_HEADERS = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
const send = (res, status, body, headers = {}) => {
  res.statusCode = status;
  for (const [k, v] of Object.entries({ ...JSON_HEADERS, ...headers })) res.setHeader(k, v);
  res.end(JSON.stringify(body));
};
const bearer = (req) => (/^Bearer\s+(.+)$/i.exec(req.headers?.authorization || '') || [])[1] || null;
const addressOf = (req) => String(req.headers?.['x-forwarded-for'] || '').split(',')[0].trim() || req.socket?.remoteAddress || '';
// what the service needs from a request beyond the user: the demo key, and the sender's keyed hash (never the address)
const metaOf = (req, key) => ({ demoKey: req.headers?.[DEMO_HEADER] || null, sourceHash: sourceHashOf(addressOf(req), key) });
async function readJson(req) {
  if (req.body && typeof req.body === 'object') return req.body;   // Vercel parses JSON bodies
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const text = Buffer.concat(chunks).toString('utf8');
  if (text.length > 8e6) throw new ServiceError(413, 'too-large', 'Request body too large');
  return text ? JSON.parse(text) : {};
}

// One service per process (warm invocations keep the SEC client and its per-instance caches).
let cached = null;
function services(env) {
  const e = fileEnv(env);
  if (!e.configured) throw new ServiceError(500, 'not-configured', 'Keen\'s Supabase project is not configured on the server (FILE_SUPABASE_URL, FILE_SUPABASE_ANON_KEY, FILE_SUPABASE_SERVICE_ROLE_KEY)');
  const url = e.url;   // checked by fileEnv: File's project only
  const key = `${url}|${e.serviceKey.length}`;
  if (cached?.key === key) return cached;
  // the beta's governance settings (owner, 2026-10-22): the undocumented-entry limit and second-person approval, off unless 'on'
  configureGovernance(governanceFromEnv(env));
  const db = createSupabaseDb({ url, serviceKey: e.serviceKey, anonKey: e.anonKey });
  const secStatements = createSharedSec({ db, userAgent: secUserAgent(env) });
  const publicSec = createSharedSec({ db, userAgent: secUserAgent(env), maxWaitS: PUBLIC_MAX_WAIT_S });   // signed-out visitors give way first
  const filingExists = createFilingCheck({ db, userAgent: secUserAgent(env) });
  const ai = createAi(env, { db });
  const demo = demoSettings(env);
  cached = { key, db, secStatements, publicSec, demo, serviceKey: e.serviceKey, service: createFileService({ db, secStatements, ai, demo, summarizer: createSummarizer(env, { ai }), evidence: { enabled: evidenceEnabled(env) }, filingExists, uploads: { enabled: uploadsEnabled(env), orgs: uploadOrgs(env) },
    documents: { enabled: pdfReadEnabled(env), confirmAllOrgs: confirmAllOrgs(env) } }) };
  return cached;
}

export async function handleContract(req, res, env = process.env) {
  const sendC = (status, body, headers = {}) => send(res, status, body, { ...versionHeaders(env), ...headers });
  try {
    if (req.method === 'GET' && /[?&]version\b/.test(req.url || '')) return sendC(200, { version: serverVersion(env) });
    if (req.method !== 'POST') return sendC(405, { error: { code: 'method-not-allowed', message: 'POST only' } }, { Allow: 'POST' });
    const { db, service, serviceKey } = services(env);
    const token = bearer(req);
    const user = token ? await db.verifyUser(token) : null;
    if (!user) return sendC(401, { error: { code: 'signed-out', message: 'Sign in first' } });
    const { op, args } = await readJson(req);
    const result = await service.handle({ user, op, args, meta: metaOf(req, serviceKey) });
    sendC(200, result);
  } catch (e) {
    const status = e?.status ?? 500;
    sendC(status, { error: { code: e?.code ?? 'error', message: status === 500 && !(e instanceof ServiceError) && e?.code !== 'not-configured' ? 'Server error' : e.message,
      ...(e instanceof ServiceError && e.detail ? { detail: e.detail } : {}) } });   // e.g. the upload route's "Is this the same company?" list
  }
}

export async function handleStatements(req, res, env = process.env) {
  const url = new URL(req.url || '/', 'http://localhost');
  if (req.method && req.method !== 'GET') return send(res, 405, { error: { code: 'method-not-allowed', message: 'GET only' } }, { Allow: 'GET' });
  let e;
  try { e = fileEnv(env); } catch (err) { return send(res, 500, { error: { code: err.code ?? 'not-configured', message: err.message } }); }
  if (!e.configured) {   // local mode (no accounts configured): the open endpoint, as before
    const out = await statementsResponse(Object.fromEntries(url.searchParams), env);
    return send(res, out.status, out.body, out.headers);
  }
  try {
    const { db, secStatements, service, serviceKey } = services(env);
    const token = bearer(req);
    const user = token ? await db.verifyUser(token) : null;
    if (!user) return send(res, 401, { error: { code: 'signed-out', message: 'Sign in first' } });
    await service.checkRequest({ user, meta: metaOf(req, serviceKey) });   // the demo key, terms and daily cap
    const client = { statements: async (ticker) => (await secStatements(ticker)).statements };
    const out = await statementsResponse(Object.fromEntries(url.searchParams), env, { client });
    send(res, out.status, out.body, { ...out.headers, 'Cache-Control': out.status === 200 ? 'private, no-store' : out.headers['Cache-Control'] });
  } catch (err) {
    send(res, err?.status ?? 500, { error: { code: err?.code ?? 'error', message: err?.message ?? 'Server error' } });
  }
}

// Admins only. local: the dev server in local mode (no accounts configured) may serve it without sign-in; a deployed
// function never does.
export async function handleAdmin(req, res, env = process.env, { local = false } = {}) {
  try {
    if (req.method && req.method !== 'GET') return send(res, 405, { error: { code: 'method-not-allowed', message: 'GET only' } }, { Allow: 'GET' });
    if (!fileEnv(env).configured) {
      if (!local) return send(res, 404, { error: { code: 'not-found', message: 'Not found' } });
      return send(res, 200, calibrationData(), { 'Cache-Control': 'private, no-store' });
    }
    const { db } = services(env);
    const token = bearer(req);
    const user = token ? await db.verifyUser(token) : null;
    if (!user) return send(res, 401, { error: { code: 'signed-out', message: 'Sign in first' } });
    const who = await db.whoami(user);
    if (!who.admin || who.orgs.some((o) => o.is_demo)) return send(res, 404, { error: { code: 'not-found', message: 'Not found' } });
    if (/[?&]view=access-requests\b/.test(req.url || '')) return send(res, 200, { requests: await db.listAccessRequests() }, { 'Cache-Control': 'private, no-store' });
    send(res, 200, calibrationData(), { 'Cache-Control': 'private, no-store' });
  } catch (e) {
    send(res, e?.status ?? 500, { error: { code: e?.code ?? 'error', message: e instanceof ServiceError || e?.code === 'not-configured' ? e.message : 'Server error' } });
  }
}

// POST /api/access-request (signed out). The sender's address only as a keyed hash, for the rate limit.
export async function handleAccessRequest(req, res, env = process.env) {
  try {
    if (req.method !== 'POST') return send(res, 405, { error: { code: 'method-not-allowed', message: 'POST only' } }, { Allow: 'POST' });
    const e = fileEnv(env);
    const { db } = services(env);
    const body = await readJson(req);
    send(res, 200, await submitAccessRequest(db, { body, address: addressOf(req), key: e.serviceKey }));
  } catch (err) {
    const status = err?.status ?? 500;
    send(res, status, { error: { code: err?.code ?? 'error', message: err instanceof ServiceError || err?.code === 'not-configured' ? err.message : 'Server error' } });
  }
}

// POST /api/signin (signed out): the shared demo's entry (server/demo.js). Answers { method: 'email' } for every address
// but the demo one, which gets { method: 'demo', session, key }.
export async function handleSignIn(req, res, env = process.env) {
  try {
    if (req.method !== 'POST') return send(res, 405, { error: { code: 'method-not-allowed', message: 'POST only' } }, { Allow: 'POST' });
    const { db, demo, serviceKey } = services(env);
    const body = await readJson(req);
    send(res, 200, await signIn(db, { body, address: addressOf(req), key: serviceKey, demoEmail: demo.email, createSession: () => db.demoSession() }));
  } catch (err) {
    const status = err?.status ?? 500;
    send(res, status, { error: { code: err?.code ?? 'error', message: err instanceof ServiceError || err?.code === 'not-configured' || err?.code === 'demo-off' ? err.message : 'Server error' } });
  }
}

// GET /api/public-score (signed out; owner, 2026-11-08): the status, or one public score's statements (server/publicScore.js).
export async function handlePublicScore(req, res, env = process.env) {
  try {
    if (req.method && req.method !== 'GET') return send(res, 405, { error: { code: 'method-not-allowed', message: 'GET only' } }, { Allow: 'GET' });
    const url = new URL(req.url || '/', 'http://localhost');
    const settings = publicSettings(env);
    const on = settings.on && fileEnv(env).configured;
    if (!url.searchParams.has('ticker')) return send(res, 200, on ? { on: true, siteKey: settings.siteKey } : { on: false });
    if (!on) return send(res, 404, { error: { code: 'not-found', message: 'Not found' } });
    const query = Object.fromEntries(url.searchParams);
    const ticker = normalizeTicker(query.ticker);
    // a malformed or private ticker is answered by the statements handler (400) before any check, SEC request or row
    if (!isPrivateTicker(query.ticker) && /^[A-Z0-9-]{1,10}$/.test(ticker)) {
      const { db, publicSec, serviceKey } = services(env);
      await publicGate(db, { ticker, token: req.headers?.[TURNSTILE_HEADER] ?? null, address: addressOf(req), key: serviceKey, secret: settings.secret, isFresh: publicSec.isFresh });
      const client = { statements: async (t) => (await publicSec(t)).statements };
      const out = await statementsResponse(query, env, { client });
      return send(res, out.status, out.body, { ...out.headers, 'Cache-Control': 'private, no-store' });
    }
    const out = await statementsResponse(query, env, { client: { statements: async () => { throw new Error('not reached'); } } });
    send(res, out.status, out.body, { ...out.headers, 'Cache-Control': 'private, no-store' });
  } catch (err) {
    const status = err?.status ?? 500;
    send(res, status, { error: { code: err?.code ?? 'error', message: err instanceof ServiceError || err?.code === 'not-configured' ? err.message : 'Server error' } }, status === 503 ? { 'Retry-After': '60' } : {});
  }
}

// GET /api/cron/demo-reset (the Vercel cron; owner, 2026-11-09): the demo's nightly reset (server/demoReset.js).
export async function handleDemoReset(req, res, env = process.env) {
  try {
    if (req.method && req.method !== 'GET') return send(res, 405, { error: { code: 'method-not-allowed', message: 'GET only' } }, { Allow: 'GET' });
    if (!env.CRON_SECRET || !fileEnv(env).configured) return send(res, 503, { error: { code: 'not-configured', message: 'The nightly reset is not configured' } });
    if (!cronAuthorized(req.headers?.authorization, env.CRON_SECRET)) return send(res, 401, { error: { code: 'unauthorized', message: 'Not allowed' } });
    const { db } = services(env);
    send(res, 200, await nightlyDemoReset(db));
  } catch (err) {
    send(res, 500, { error: { code: err?.code ?? 'error', message: 'Server error' } });
  }
}

// GET /api/v1/template (server/keenApi.js): the statement lines a caller sends for a company without a ticker.
export async function handleKeenTemplate(req, res, env = process.env) {
  try {
    const out = templateResponse({ method: req.method, authorization: req.headers?.authorization }, env);
    send(res, out.status, out.body, out.headers);
  } catch {
    send(res, 500, { error: 'unavailable' });
  }
}

// POST /api/v1/score (server/keenApi.js). With Keen's Supabase configured the statements come through the shared SEC
// cache and limiter; in local mode (no accounts) through a plain SEC client, as /api/statements does.
const apiLimiter = createRateLimiter();
let localSec = null;
// The SEC statements for the server-to-server routes (API v1 and MCP): the shared cache and limiter with Keen's
// Supabase configured, else a plain SEC client, as /api/statements does in local mode.
function serverSec(env) {
  let e = null;
  try { e = fileEnv(env); } catch { e = null; }
  if (e?.configured) return services(env).secStatements;
  localSec ??= createSecClient({ userAgent: secUserAgent(env), readFace: true, readDocument: true });
  return async (t) => ({ statements: await localSec.statements(t), fetchedAt: null });
}
export async function handleKeenScore(req, res, env = process.env, deps = {}) {
  let body = null;
  try { body = req.method === 'POST' ? await readJson(req) : null; } catch { body = undefined; }
  const secStatements = deps.secStatements ?? serverSec(env);
  try {
    const out = await scoreResponse({ method: req.method, authorization: req.headers?.authorization, body }, env, { secStatements, limiter: deps.limiter ?? apiLimiter });
    send(res, out.status, out.body, out.headers);
  } catch (err) {
    send(res, 500, { error: 'unavailable' });
  }
}

// POST /api/mcp (server/mcp.js): Keen for agents. A notification or response only answers 202 with no body.
export async function handleMcp(req, res, env = process.env, deps = {}) {
  let body = null;
  try { body = req.method === 'POST' ? await readJson(req) : null; } catch { body = undefined; }
  try {
    const out = await mcpResponse({ method: req.method, headers: { authorization: req.headers?.authorization }, body }, env,
      { secStatements: deps.secStatements ?? serverSec(env), ...(deps.limiter ? { limiter: deps.limiter } : {}) });
    if (out.body === null) {
      res.statusCode = out.status;
      for (const [k, v] of Object.entries(out.headers ?? {})) res.setHeader(k, v);
      return res.end();
    }
    send(res, out.status, out.body, out.headers);
  } catch {
    send(res, 500, { jsonrpc: '2.0', id: null, error: { code: -32603, message: 'Internal error' } });
  }
}

// POST /api/v1/explain, /api/v1/what-if, /api/v1/read (server/keenAgentApi.js): Keen API v1 for agents, on API v1's keys.
async function agentRoute(fn, req, res, env, deps) {
  let body = null;
  try { body = req.method === 'POST' ? await readJson(req) : null; } catch { body = undefined; }
  try {
    const out = await fn({ method: req.method, authorization: req.headers?.authorization, body }, env, { secStatements: deps.secStatements ?? serverSec(env), ...(deps.limiter ? { limiter: deps.limiter } : {}) });
    send(res, out.status, out.body, out.headers);
  } catch {
    send(res, 500, { error: 'unavailable' });
  }
}
export const handleKeenExplain = (req, res, env = process.env, deps = {}) => agentRoute(explainResponse, req, res, env, deps);
export const handleKeenWhatIf = (req, res, env = process.env, deps = {}) => agentRoute(whatIfResponse, req, res, env, deps);
// POST/GET /api/v1/cases... (server/keenCases.js): cases and adjustments, stored in Keen's database
export async function handleKeenCases(req, res, env = process.env, deps = {}) {
  let body = null;
  try { body = req.method === 'POST' ? await readJson(req) : null; } catch { body = undefined; }
  try {
    const db = deps.db ?? (casesOn(env) && apiKeys(env).length ? services(env).db : null);
    const out = await casesResponse({ method: req.method, authorization: req.headers?.authorization, url: req.url, body }, env, { db, ...(deps.now ? { now: deps.now } : {}), ...(deps.rateLimit ? { rateLimit: deps.rateLimit } : {}) });
    send(res, out.status, out.body, out.headers);
  } catch {
    send(res, 500, { error: 'unavailable' });
  }
}
// The caller's own AI key is taken out of the request here and handed to readResponse alone; it is never logged or kept.
export async function handleKeenRead(req, res, env = process.env, deps = {}) {
  const aiKey = req.headers?.['x-keen-ai-key'];
  if (req.headers) delete req.headers['x-keen-ai-key'];
  let body = null;
  try { body = req.method === 'POST' ? await readJson(req) : null; } catch { body = undefined; }
  try {
    const out = await readResponse({ method: req.method, authorization: req.headers?.authorization, body, aiKey }, env, { ...(deps.limiter ? { limiter: deps.limiter } : {}), ...(deps.aiClientFor ? { aiClientFor: deps.aiClientFor } : {}) });
    send(res, out.status, out.body, out.headers);
  } catch {
    send(res, 500, { error: 'unavailable' });
  }
}
