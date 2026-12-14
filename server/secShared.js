// SEC statements for all of File's users: one shared cache (sec_cache, 24 hours per ticker) and one shared limiter
// (take_sec_token: 4 requests per second across every user and instance). Wraps the existing SEC client
// (statements/sec-fetch.js) through its fetchImpl, so its parsing, refusals and back-off are unchanged.
import { createSecClient } from '../statements/sec-fetch.js';
import { refusePrivate } from '../statements/privateCompany.js';

export const STATEMENTS_TTL_MS = 24 * 3600 * 1000;
// The parsed statements' shape version, in the cache key: a change to what the reader puts in the statements (revision 44:
// the operating lease line; revision 110: the history's working-capital lines) starts a fresh cache, so no ticker is scored from statements read before it
export const STATEMENTS_CACHE_VERSION = 3;
export const MAX_WAIT_S = 5;   // longer than this in the queue: "SEC is busy, try again" rather than hold the request

// maxWaitS: the longest wait in the shared queue before "SEC is busy". Signed-in users wait up to MAX_WAIT_S; the public
// score's client (server/publicScore.js) passes PUBLIC_MAX_WAIT_S, so signed-out visitors give way first.
export function createSharedSec({ db, userAgent, fetchImpl = globalThis.fetch, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), now = () => Date.now(), maxWaitS = MAX_WAIT_S }) {
  const limited = async (url, opts) => {
    const wait = await db.takeSecToken();
    if (wait > maxWaitS) throw Object.assign(new Error('SEC is busy (Keen\'s shared limit); try again in a moment'), { code: 'sec-busy' });
    if (wait > 0) await sleep(wait * 1000);
    return fetchImpl(url, opts);
  };
  const client = createSecClient({ userAgent, fetchImpl: limited, readFace: true, readDocument: true });   // face tags: up to 4 more SEC requests per new filing, through the limiter
  const keyOf = (ticker) => `statements:v${STATEMENTS_CACHE_VERSION}:${ticker}`;
  async function secStatements(ticker) {
    refusePrivate(ticker, 'the shared SEC cache');
    const key = keyOf(ticker);
    const cached = await db.secCacheGet(key);
    if (cached && now() - Date.parse(cached.fetched_at) < STATEMENTS_TTL_MS) return { statements: cached.value, fetchedAt: cached.fetched_at, origin: 'cache' };
    try {
      const statements = await client.statements(ticker);
      await db.secCacheSet(key, statements);
      return { statements, fetchedAt: statements.fetchedAt ?? new Date(now()).toISOString(), origin: 'sec' };
    } catch (e) {
      if (cached && (e.code === 'sec-busy' || e.code === 'fetch-failed')) return { statements: cached.value, fetchedAt: cached.fetched_at, origin: 'cache (stale)' };
      throw e;
    }
  }
  // whether the ticker's statements are fresh in the shared cache, so a lookup needs no SEC request (the public limits)
  secStatements.isFresh = async (ticker) => {
    const cached = await db.secCacheGet(keyOf(ticker));
    return !!cached && now() - Date.parse(cached.fetched_at) < STATEMENTS_TTL_MS;
  };
  return secStatements;
}

// Whether SEC has a filing under a company's CIK (Workstream 4 step 3: a filing cited as evidence, decided 2026-10-20:
// "the citation carries the accession number and page and Keen checks that the filing exists"). One request to the
// filing's EDGAR folder through the same shared limiter; a filing found is remembered in sec_cache (filings never go
// away), a miss is asked again next time. SEC busy or unreachable is an error, never a "no".
export function createFilingCheck({ db, userAgent, fetchImpl = globalThis.fetch, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  return async function filingExists(cik, accession) {
    const key = `filing:${String(cik).padStart(10, '0')}:${accession}`;
    if ((await db.secCacheGet(key))?.value === true) return true;
    const wait = await db.takeSecToken();
    if (wait > MAX_WAIT_S) throw Object.assign(new Error('SEC is busy (Keen\'s shared limit); try again in a moment'), { code: 'sec-busy', status: 503 });
    if (wait > 0) await sleep(wait * 1000);
    const url = `https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${accession.replace(/-/g, '')}/index.json`;
    const res = await fetchImpl(url, { headers: { 'User-Agent': userAgent, Accept: 'application/json' } });
    if (res.status === 404) return false;
    if (!res.ok) throw Object.assign(new Error(`SEC could not be asked about the filing right now (HTTP ${res.status}); try again`), { code: 'sec-busy', status: 503 });
    await db.secCacheSet(key, true);
    return true;
  };
}
