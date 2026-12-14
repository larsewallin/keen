// GET /api/statements?ticker=XXX -> { statements } or { error: { code, message } }.
// One handler for both runtimes: api/statements.js (the Vercel function) exports it, and vite.config.js
// mounts that same module in the dev server, so dev and deploy run identical code.
import { createSecClient, secUserAgent, normalizeTicker } from './sec-fetch.js';
import { NoStatementsError } from './canonical.js';
import { isPrivateTicker, PrivateCompanyError } from './privateCompany.js';

// every NoStatementsError code (canonical.js); a refusal by kind (bank, not covered, classification needed) is a 422 with its
// own code, never relabelled 'fetch-failed' (owner's page review, 2026-10-23: the page then said the service was unreachable)
export const STATUS = { 'unknown-ticker': 404, 'no-10k': 422, 'foreign-filer': 422, 'non-usd': 422, 'missing-required': 422, bank: 422, 'not-covered': 422, 'classification-needed': 422, 'fetch-failed': 502, 'sec-busy': 503, 'not-configured': 500 };

// One client per User-Agent per process, so the cache and the pacing queue survive warm invocations.
const clients = new Map();
function clientFor(userAgent) {
    if (!clients.has(userAgent)) clients.set(userAgent, createSecClient({ userAgent, readFace: true, readDocument: true }));
    return clients.get(userAgent);
}

// Pure-ish core: (query, env, deps) -> { status, headers, body }. deps.client lets tests inject a fake.
export async function statementsResponse(query, env, deps = {}) {
    const json = { 'Content-Type': 'application/json; charset=utf-8' };
    if (isPrivateTicker(query?.ticker)) {
        return { status: 400, headers: json, body: { error: { code: 'private-company', message: new PrivateCompanyError('/api/statements').message } } };
    }
    const ticker = normalizeTicker(query?.ticker);
    if (!/^[A-Z0-9-]{1,10}$/.test(ticker)) {
        return { status: 400, headers: json, body: { error: { code: 'bad-request', message: 'ticker is required (letters, digits, "." or "-", up to 10 characters)' } } };
    }
    try {
        const client = deps.client || clientFor(secUserAgent(env));
        const statements = await client.statements(ticker);
        // CDN cache: filings change rarely; a new 10-K shows up within the day.
        return { status: 200, headers: { ...json, 'Cache-Control': 'public, s-maxage=21600, stale-while-revalidate=86400' }, body: { statements } };
    } catch (e) {
        const code = e?.code && STATUS[e.code] ? e.code : 'fetch-failed';
        const message = e instanceof NoStatementsError || e?.code === 'not-configured' ? e.message : `Could not load statements: ${e?.message || e}`;
        return { status: STATUS[code], headers: { ...json, 'Cache-Control': 'no-store', ...(code === 'sec-busy' ? { 'Retry-After': '120' } : {}) }, body: { error: { code, message, detail: e?.detail ?? {} } } };
    }
}

// Node (req, res) adapter shared by Vercel and the Vite dev middleware.
export async function handleNodeRequest(req, res, env = process.env) {
    const url = new URL(req.url || '/', 'http://localhost');
    let out;
    if (req.method && req.method !== 'GET') out = { status: 405, headers: { 'Content-Type': 'application/json; charset=utf-8', Allow: 'GET' }, body: { error: { code: 'method-not-allowed', message: 'GET only' } } };
    else out = await statementsResponse(Object.fromEntries(url.searchParams), env);
    res.statusCode = out.status;
    for (const [k, v] of Object.entries(out.headers)) res.setHeader(k, v);
    res.end(JSON.stringify(out.body));
}
