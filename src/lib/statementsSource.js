import { store } from './storage.js';
import { refusePrivate } from '../../statements/privateCompany.js';
// Statements from SEC EDGAR for the Score page and the file contract: GET /api/statements (statements/handler.js,
// server side; the browser never calls SEC). Canonical statements (statements/canonical.js) are cached per ticker
// in localStorage, so a file can find the exact statements it was scored on again (fingerprint-checked in
// fileContract.js). The server caches too (per CIK + 10-K accession, and the CDN).
const PREFIX = 'pulse.statements.v1:';
export const STATEMENTS_STALE_MS = 24 * 3600 * 1000;

export function loadCachedStatements(ticker) {
  try {
    const text = store().getItem(PREFIX + ticker);
    return text ? JSON.parse(text) : null;   // { fetchedAt, statements }
  } catch { return null; }
}

export function saveCachedStatements(ticker, statements) {
  const entry = { fetchedAt: statements?.fetchedAt ?? new Date().toISOString(), statements };
  try { store().setItem(PREFIX + ticker, JSON.stringify(entry)); } catch { /* full storage: the file keeps its own copy */ }
  return entry;
}

export const isStatementsStale = (entry, now = Date.now()) => !entry || now - Date.parse(entry.fetchedAt) > STATEMENTS_STALE_MS;

// GET /api/statements?ticker=X. Throws an Error with .code (unknown-ticker, no-10k, foreign-filer, non-usd,
// missing-required, sec-busy, not-configured, fetch-failed) and the server's message.
export async function fetchStatements(ticker, { fetchImpl = globalThis.fetch } = {}) {
  refusePrivate(ticker, 'the statements service');
  let res, body = null;
  try { res = await fetchImpl(`/api/statements?ticker=${encodeURIComponent(ticker)}`); }
  catch (e) { throw Object.assign(new Error(`Could not reach the statements service: ${e.message.replace(/\.?$/, '.')}`), { code: 'fetch-failed' }); }
  try { body = await res.json(); } catch { /* not JSON */ }
  if (!res.ok || !body?.statements) {
    const err = body?.error;
    throw Object.assign(new Error(err?.message || `Statements service returned HTTP ${res.status}.`), { code: err?.code || 'fetch-failed', status: res.status });
  }
  return body.statements;
}

// The ticker's statements: a fresh cache entry, else fetched (and cached). A stale entry is used only when the
// fetch fails with "SEC is busy" or a network error, and is reported as such.
export async function loadStatements(ticker, { fetchImpl } = {}) {
  refusePrivate(ticker, 'the statements cache');
  const entry = loadCachedStatements(ticker);
  if (entry && !isStatementsStale(entry)) return { statements: entry.statements, fetchedAt: entry.fetchedAt, origin: 'cache' };
  try {
    const statements = await fetchStatements(ticker, { fetchImpl });
    const saved = saveCachedStatements(ticker, statements);
    return { statements, fetchedAt: saved.fetchedAt, origin: 'sec' };
  } catch (e) {
    if (entry && (e.code === 'sec-busy' || e.code === 'fetch-failed')) return { statements: entry.statements, fetchedAt: entry.fetchedAt, origin: 'cache (stale)' };
    throw e;
  }
}
