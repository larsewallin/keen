// SEC EDGAR fetcher (server side only: data.sec.gov sends no CORS headers, so a browser cannot call it).
// Ticker -> CIK (company_tickers.json) -> submissions (latest 10-K) -> companyfacts -> statements
// (sec-adapter.js).
//
// SEC fair-access rules (https://www.sec.gov/os/accessing-edgar-data), and how they are kept:
//   - Every request declares a User-Agent with a name and contact e-mail, read from the SEC_USER_AGENT
//     environment variable and never hardcoded. Without it the fetcher refuses to run.
//   - At most 10 requests per second. Requests start MIN_INTERVAL_MS apart (about 5 per second) in call
//     order, through one queue per client; a batch runs one ticker after another through that queue.
//   - Parsed statements are cached per CIK + 10-K accession number. A lookup reads the (cached) submissions
//     list first and fetches companyfacts only when it names a 10-K that has not been parsed yet.
//   - A 429 or 403 stops the queue (every client request waits), backs off and retries a limited number of
//     times, then fails with code 'sec-busy' ("SEC is busy, try again"). Nothing from a failed lookup is
//     cached, so there is never partial state.
// The pacing and caches are per process. On serverless they do not hold across instances: a shared
// cache / limiter is needed before multi-user use (Known gaps).
import { fromCompanyFacts, annualPeriodOf } from './sec-adapter.js';
import { detectGoingConcern } from './goingConcern.js';
import { detectMaterialWeakness } from './materialWeakness.js';
import { secSignalsOf, SIGNAL_WINDOW_DAYS } from './signals.js';
import { item502Text, classify502 } from './executiveChange.js';
import { classify204 } from './defaultWording.js';
import { classify301 } from './listingTransfer.js';
const MAX_502_READS = 6;   // 5.02 8-Ks read per company for the Signals panel (newest first, within the 12-month window)
const MAX_204_READS = 6;   // 2.04 8-Ks read per company for the triggering-event flag (newest first, within the 12-month window)
const MAX_301_READS = 6;   // 3.01 8-Ks read per company for the delisting-notice flag (owner, 2026-10-22: a listing transfer is not a notice)
import { parseFilingSummary, parseReport, columnFor } from './verify/rpages.js';
import { NoStatementsError } from './canonical.js';
import { earlierTenKs, yearFromEarlierTenK, historyFrom, bankruptcyFiledOf, HISTORY_YEARS, workingCapitalHistoryOf } from './history.js';
import { latestAnnualFiling, predecessorFor, stampPredecessor } from './successors.js';
import { refusePrivate } from './privateCompany.js';
import { undrawnFromInstance, instanceFileOf } from './creditLines.js';

export { latestAnnualFiling };

export const TICKERS_URL = 'https://www.sec.gov/files/company_tickers.json';
export const companyFactsUrl = (cik) => `https://data.sec.gov/api/xbrl/companyfacts/CIK${cik}.json`;
export const submissionsUrl = (cik) => `https://data.sec.gov/submissions/CIK${cik}.json`;

export const LIMITS = Object.freeze({
    MIN_INTERVAL_MS: 200,               // ~5 requests per second
    RETRIES: 2,                         // after a 429 / 403: up to 2 more tries
    BACKOFF_MS: [2000, 8000],           // wait before retry 1, 2 (Retry-After is honoured up to MAX_BACKOFF_MS)
    MAX_BACKOFF_MS: 30000,
    TICKERS_TTL_MS: 24 * 3600 * 1000,   // ticker -> CIK list
    SUBMISSIONS_TTL_MS: 3600 * 1000     // how often to look for a newer 10-K
});


export class SecConfigError extends Error {
    constructor(message) { super(message); this.name = 'SecConfigError'; this.code = 'not-configured'; }
}

// The declared User-Agent, or a clear error. Never a default: SEC asks for the operator's own contact.
export function secUserAgent(env = {}) {
    const ua = String(env.SEC_USER_AGENT ?? '').trim();
    if (!ua) {
        throw new SecConfigError('SEC_USER_AGENT is not set. SEC EDGAR requires every request to declare who is calling, '
            + 'e.g. SEC_USER_AGENT="Your Company Name you@example.com". Set it in .env.local for local dev and in the '
            + 'Vercel project settings for deploys (it is a server-side variable: no VITE_ prefix).');
    }
    if (!/@/.test(ua)) throw new SecConfigError('SEC_USER_AGENT must include a contact e-mail address (SEC fair-access rule), e.g. "Your Company Name you@example.com".');
    return ua;
}

// "BRK.B" and "brk-b" both look up "BRK-B", EDGAR's spelling.
export const normalizeTicker = (t) => String(t ?? '').trim().toUpperCase().replace(/\./g, '-');

// cik_str 320193 -> "0000320193"
export const padCik = (n) => String(n).padStart(10, '0');

const busyError = (url, status) => new NoStatementsError('sec-busy',
    'SEC is busy, try again in a few minutes (EDGAR is limiting requests; nothing was saved).', { status, url });

// A client holds the request queue and the caches. fetchImpl / now / sleep are injectable so tests run
// against a mocked SEC with a fake clock, never the live API.
// readFace (revision 15, D9): also read the filing's face statements (FilingSummary + the balance sheet, income and
// cash-flow pages: up to 4 more requests per filing, through the same queue) so the adapter can prefer the tag the
// face shows. A failure there never stops a lookup: the statements are built without the preference.
// readDocument (revision 18 candidate): also read the 10-K's main document (one more request per filing) and record
// whether it states going-concern doubt (statements/goingConcern.js) as statements.goingConcern: a flag, never a score
// input. A failure there is recorded as not checked and never stops a lookup.
export function createSecClient({ userAgent, fetchImpl = globalThis.fetch, now = () => Date.now(), sleep = (ms) => new Promise((r) => setTimeout(r, ms)), limits = LIMITS, readFace = false, readDocument = false } = {}) {
    if (!userAgent) throw new SecConfigError('createSecClient needs a userAgent (see secUserAgent)');
    const raw = new Map();          // url -> { at, value }      (ticker list, submissions)
    const parsed = new Map();       // `${cik}:${accession}` -> statements
    let nextSlot = 0;
    let queue = Promise.resolve();

    // One request through the queue: starts no earlier than the pacing slot (or the end of a back-off).
    function enqueue(fn) {
        const run = queue.then(async () => {
            const wait = nextSlot - now();
            if (wait > 0) await sleep(wait);
            nextSlot = Math.max(now(), nextSlot) + limits.MIN_INTERVAL_MS;
            return fn();
        });
        queue = run.catch(() => {});
        return run;
    }

    // GET url as JSON (null on 404). 429 / 403: pause the whole queue, retry a limited number of times,
    // then throw sec-busy. Each attempt goes through the queue, so other requests wait too.
    async function request(url, { asText = false } = {}) {
        for (let attempt = 0; ; attempt++) {
            const res = await enqueue(() => fetchImpl(url, { headers: { 'User-Agent': userAgent, 'Accept-Encoding': 'gzip, deflate', Accept: 'application/json' } }));
            if (res.status === 404) return null;
            if (res.status === 429 || res.status === 403) {
                if (attempt >= limits.RETRIES) throw busyError(url, res.status);
                const after = Number(res.headers?.get?.('retry-after'));
                const backoff = Math.min(limits.MAX_BACKOFF_MS, Number.isFinite(after) && after > 0 ? after * 1000 : limits.BACKOFF_MS[Math.min(attempt, limits.BACKOFF_MS.length - 1)]);
                nextSlot = Math.max(nextSlot, now() + backoff);
                continue;
            }
            if (!res.ok) throw new NoStatementsError('fetch-failed', `SEC returned HTTP ${res.status} (${url}).`, { status: res.status, url });
            return asText ? res.text() : res.json();
        }
    }

    async function cached(url, ttl) {
        const hit = raw.get(url);
        if (hit && now() - hit.at < ttl) return { value: hit.value, fresh: false };
        return { value: await request(url), fresh: true };
    }

    async function cikFor(ticker) {
        refusePrivate(ticker, 'SEC ticker lookup');
        const t = normalizeTicker(ticker);
        const { value: all, fresh } = await cached(TICKERS_URL, limits.TICKERS_TTL_MS);
        if (!all) throw new NoStatementsError('fetch-failed', `SEC ticker list not available (${TICKERS_URL}).`);
        if (fresh) raw.set(TICKERS_URL, { at: now(), value: all });
        const row = Object.values(all).find((r) => normalizeTicker(r.ticker) === t);
        if (!row) throw new NoStatementsError('unknown-ticker', `${t}: not in SEC's ticker list (not an SEC registrant, or not a current ticker).`, { ticker: t });
        return { cik: padCik(row.cik_str), title: row.title };
    }

    // Canonical statements for a ticker, or a NoStatementsError saying why there are none. Caches are
    // written only after the whole lookup succeeded.
    async function statements(ticker) {
        refusePrivate(ticker, 'SEC statements');
        const t = normalizeTicker(ticker);
        const { cik: tickerCik, title } = await cikFor(t);
        const fresh = [];   // caches written only after the whole lookup succeeded
        const subsOf = async (cik) => {
            const url = submissionsUrl(cik);
            const r = await cached(url, limits.SUBMISSIONS_TTL_MS);
            if (r.fresh && r.value) fresh.push([url, r.value]);
            return r.value;
        };
        let cik = tickerCik, submissions = await subsOf(cik);
        // a successor without a 10-K yet: the predecessor's statements (successors.js), stamped
        const row = predecessorFor(tickerCik, submissions);
        if (row) { cik = row.predecessorCik; submissions = await subsOf(cik); }
        const filing = latestAnnualFiling(submissions);
        const key = filing ? `${cik}:${filing.accession}:${t}` : null;
        const commit = () => { for (const [url, value] of fresh) raw.set(url, { at: now(), value }); };
        if (key && parsed.has(key)) { commit(); return parsed.get(key); }
        const facts = await request(companyFactsUrl(cik));

        if (!facts) throw new NoStatementsError('no-10k', `${t} (${title}, CIK ${cik}): no XBRL financial data in EDGAR.`, { ticker: t, cik });
        let st;
        try {
            try { st = fromCompanyFacts(facts, { submissions, ticker: t, fetchedAt: new Date(now()).toISOString() }); }
            catch (e) {
                // a required line only on the printed statement (company tag): read the face first, then build once
                const p = readFace && e instanceof NoStatementsError && e.code === 'missing-required' ? annualPeriodOf(facts) : null;
                const face = p ? await facePresentation(cik, p.accn).catch(() => null) : null;
                if (!face) throw e;
                return await finish(fromCompanyFacts(facts, { submissions, ticker: t, fetchedAt: new Date(now()).toISOString(), faceTags: face }));
            }
            // the face statements of the filing the statements come from (st.period.accession: the latest 10-K with a
            // balance sheet; the latest annual filing in the list can be a 10-K/A without statements, RCMT)
            const faceTags = readFace ? await facePresentation(cik, st.period.accession).catch(() => null) : null;
            if (faceTags) st = fromCompanyFacts(facts, { submissions, ticker: t, fetchedAt: st.fetchedAt, faceTags });
        } catch (e) {
            if (e instanceof NoStatementsError) e.detail = { ...e.detail, ticker: t, cik };
            throw e;
        }
        return await finish(st);
        async function finish(st) {
            // revision 36: the two previous fiscal years (each earlier 10-K read as filed, with its face statements) and a
            // bankruptcy 8-K in the last 12 months, for the earned-score ceilings (history.js); at most 4 earlier 10-Ks read
            const years = [], wcYears = [];
            for (const f of earlierTenKs(submissions, { before: st.period.filed ?? '9999-12-31' }).slice(0, HISTORY_YEARS + 2)) {
                if (historyFrom(years, st.period.end).length >= HISTORY_YEARS) break;
                const faceTags = readFace ? await facePresentation(cik, f.accession).catch(() => null) : null;
                years.push(yearFromEarlierTenK(facts, submissions, f, { ticker: t, faceTags, workingCapital: wcYears }));
            }
            st.history = historyFrom(years, st.period.end);
            // the working-capital panel's earlier years (owner, 2026-10-26; display only, outside the fingerprint)
            st.workingCapitalHistory = workingCapitalHistoryOf(st.history, wcYears);
            st.bankruptcyFiled = bankruptcyFiledOf(submissions, st.fetchedAt || new Date(now()).toISOString());
            if (readDocument) { Object.assign(st, await documentReadingsOf(cik, submissions, st.period.accession)); if (st.materialWeakness) st.materialWeakness.filed = st.period.filed ?? null; }
            // the undrawn credit lines the 10-K tags (owner, 2026-10-26; statements/creditLines.js): a prompt on the Adjustments
            // tab, never scored; two more requests (the filing's index and its XBRL instance); a failure never stops a lookup
            if (readDocument) st.creditLines = await creditLinesOf(cik, st).catch(() => null);
            // SEC signals for the Signals panel, from the submissions already fetched; with the documents read, also the text of
            // the 5.02 8-Ks in the 12-month window (a CEO or CFO departure is a low signal): at most MAX_502_READS requests,
            // through the limiter. Never scored.
            const asOf = String(st.fetchedAt || new Date(now()).toISOString()).slice(0, 10);
            const executiveChanges = readDocument ? await executiveChangesOf(cik, submissions, asOf) : {};
            // and the 2.04 8-Ks in the window (outcome correction, owner 2026-10-21): one whose only default wording is a debt
            // agreement's own terms is not a trigger (statements/defaultWording.js classify204); at most MAX_204_READS requests
            const triggeringEvents = readDocument ? await itemTextsOf(cik, submissions, asOf, '2.04', MAX_204_READS, classify204) : {};
            // and the 3.01 8-Ks (owner, 2026-10-22): a listing transfer to another exchange is not a delisting notice
            // (statements/listingTransfer.js classify301); at most MAX_301_READS requests
            const listingNotices = readDocument ? await itemTextsOf(cik, submissions, asOf, '3.01', MAX_301_READS, classify301) : {};
            st.signals = secSignalsOf(submissions, { asOf, cik, executiveChanges, triggeringEvents, listingNotices });
            if (row) stampPredecessor(st, row, tickerCik);
            commit();
            if (key) parsed.set(key, st);
            return st;
        }
    }

    // Queued batch: one ticker after another. A sec-busy stops the batch (the rest are reported as not
    // run) instead of pressing on against SEC's limit.
    async function batch(tickers, onEach = () => {}) {
        const out = [];
        let stopped = null;
        for (const ticker of tickers) {
            if (stopped) { out.push({ ticker, error: { code: 'not-run', message: `not run: ${stopped}` } }); continue; }
            try { out.push({ ticker, statements: await statements(ticker) }); }
            catch (e) {
                out.push({ ticker, error: { code: e.code || 'fetch-failed', message: e.message, detail: e.detail } });
                if (e.code === 'sec-busy') stopped = 'SEC is busy';
            }
            onEach(out[out.length - 1]);
        }
        return out;
    }

    // The 5.02 8-Ks filed in the 12 months to asOf, newest first, at most MAX_502_READS: { accession: classify502 result }
    async function executiveChangesOf(cik, submissions, asOf) {
        return itemTextsOf(cik, submissions, asOf, '5.02', MAX_502_READS, (html) => classify502(item502Text(html)));
    }
    // The 8-Ks with `item` filed in the 12 months to asOf, newest first, at most `max`: { accession: classify(html) };
    // a document that cannot be read is { read: false } (counted as the item alone)
    async function itemTextsOf(cik, submissions, asOf, item, max, classify) {
        const r = submissions?.filings?.recent || {};
        const from = new Date(Date.parse(`${asOf}T00:00:00Z`) - SIGNAL_WINDOW_DAYS * 864e5).toISOString().slice(0, 10);
        const picks = (r.accessionNumber || []).map((a, k) => ({ a, k })).filter(({ k }) => r.form[k] === '8-K' && String(r.items?.[k] || '').split(',').map((x) => x.trim()).includes(item)
            && r.filingDate[k] > from && r.filingDate[k] <= asOf).sort((x, y) => (r.filingDate[x.k] < r.filingDate[y.k] ? 1 : -1)).slice(0, max);
        const out = {};
        for (const { a, k } of picks) {
            try { out[a] = classify(await request(filingBaseUrl(cik, a) + r.primaryDocument[k], { asText: true })); }
            catch (e) { if (e instanceof NoStatementsError && e.code === 'sec-busy') throw e; out[a] = { read: false }; }
        }
        return out;
    }
    // the 10-K's main document (its name from the filer's submissions list), read once: the going-concern finding and
    // (Signals panel, 2026-10-15) a reported material weakness. { goingConcern, materialWeakness }
    async function documentReadingsOf(cik, submissions, accession) {
        const r = submissions?.filings?.recent;
        const k = Array.isArray(r?.accessionNumber) ? r.accessionNumber.indexOf(accession) : -1;
        const document = k >= 0 ? r.primaryDocument?.[k] : null;
        if (!document) {
            const reason = 'the 10-K document is not in the recent filings list';
            return { goingConcern: { checked: false, stated: false, reason, accession }, materialWeakness: { checked: false, reported: false, reason, accession } };
        }
        try {
            const html = await request(filingBaseUrl(cik, accession) + document, { asText: true });
            // revision 103: the fiscal year (the 10-K's report date) for the earlier-period test
            const fiscalYear = Number(String(r.reportDate?.[k] ?? '').slice(0, 4)) || null;
            return { goingConcern: detectGoingConcern(html, { accession, document, fiscalYear }), materialWeakness: detectMaterialWeakness(html, { accession, document }) };
        } catch (e) {
            if (e instanceof NoStatementsError && e.code === 'sec-busy') throw e;
            const reason = 'the 10-K document could not be read';
            return { goingConcern: { checked: false, stated: false, reason, accession, document }, materialWeakness: { checked: false, reported: false, reason, accession, document } };
        }
    }

    // The undrawn credit lines the filing's XBRL instance tags at the fiscal year-end (creditLines.js), with where they came from
    async function creditLinesOf(cik, st) {
        const base = filingBaseUrl(cik, st.period.accession);
        const file = instanceFileOf(await request(base + 'index.json'));
        if (!file) return null;
        const r = undrawnFromInstance(await request(base + file, { asText: true }), { end: st.period.end, totalAssets: st.balance?.totalAssets, revenue: st.income?.revenue });
        return r.value > 0 ? { ...r, accession: st.period.accession, file, tag: 'LineOfCreditFacilityRemainingBorrowingCapacity' } : null;
    }

    // The us-gaap elements on the filing's face statements: { I: [...balance sheet], D: [...income and cash flows] }.
    async function facePresentation(cik, accession) {
        const base = filingBaseUrl(cik, accession);
        const xml = await request(base + 'FilingSummary.xml', { asText: true });
        if (!xml) return null;
        return faceTagsOf(parseFilingSummary(xml), async (file) => request(base + file, { asText: true }));
    }

    return { statements, batch, cikFor, getJson: request, facePresentation };
}

export const filingBaseUrl = (cik, accession) => `https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${String(accession).replace(/-/g, '')}/`;
const FACE = [['I', /balance sheets?|financial position|financial condition|statements? of condition/i], ['D', /operations|income|earnings|cash flows?/i]];
// From a parsed FilingSummary and a page reader: the face statements' us-gaap elements by period type. The first
// balance sheet, income statement and cash-flow statement only (a combined 10-K repeats them per registrant; the
// parent's come first); comprehensive income, equity and parenthetical pages are skipped.
export async function faceTagsOf(reports, readPage) {
    const out = { I: new Set(), D: new Set() };
    const rows = { balance: [], income: [], cash: [] };
    // the balance sheet's every row, the members' copies included (the cut at a repeated first line below is for a
    // combined 10-K), and the income statement's (the interest lines by member): read only by the captive-finance rule
    // (statements/captiveFinance.js), owner 2026-10-22
    const balanceAll = [], incomeAll = [];
    const seen = new Set();
    // revision 120 (owner, 2026-10-27; outside review round 2): a filing whose only income statement is titled "comprehensive
    // income" (Atmos Energy: "Consolidated Statements of Comprehensive Income", revenue to net income and then other comprehensive
    // income on one page) reads that page as the income statement; where another income statement exists it stays skipped
    const isStatementPage = (r) => r.category === 'Statements' && !/parenthetical|equity|stockholders|shareholders|partners|members/i.test(r.longName || r.shortName || '');
    const incomeOnlyComprehensive = !reports.some((r) => { const n = r.longName || r.shortName || ''; return isStatementPage(r) && /operations|income|earnings/i.test(n) && !/cash flow/i.test(n) && !(/comprehensive/i.test(n) && !/(operations|earnings|income) and comprehensive/i.test(n)); });
    for (const r of reports) {
        const name = r.longName || r.shortName || '';
        // skip parentheticals, equity statements and STANDALONE comprehensive-income statements; an income statement
        // titled "... of Earnings and Comprehensive Income" (UFPI) is the income statement
        const comprehensiveOnly = /comprehensive/i.test(name) && !/(operations|earnings|income) and comprehensive/i.test(name) && !incomeOnlyComprehensive;
        if (r.category !== 'Statements' || comprehensiveOnly || /parenthetical|equity|stockholders|shareholders|partners|members/i.test(name)) continue;
        const kind = FACE.find(([, re]) => re.test(name))?.[0];
        const which = kind === 'I' ? 'balance' : /cash flow/i.test(name) ? 'cash' : 'income';
        if (!kind || seen.has(which)) continue;
        seen.add(which);
        const html = await readPage(r.file);
        if (!html) continue;
        const rep = parseReport(html);
        // the current period's column: the latest date (a full-year column for income and cash flows)
        const latest = rep.columns.map((c) => c.date).filter(Boolean).sort().pop();
        const col = latest ? columnFor(rep, latest, { duration: kind === 'D' }) : 0;
        // a combined 10-K (NEE and FPL) prints the next registrant's lines on the same page: the page's first element
        // repeated starts that copy, and the rows stop there (the parent's come first). Other repeats stay: a line split
        // by member under one element (HFFG: receivables from third and related parties), and (revision 37) a segment's
        // copy of the statement printed right below its member row (KBH: "Homebuilding", then Revenues, costs, operating
        // income and pre-tax income again): the repeat follows an axis row that is not a legal entity's
        // The rows of a segment's copy are per member: marked dimensional, so only the rules written for per-member rows
        // read them (the operating income per segment), never the line rules (AR: a segment's "Cost of goods and services
        // sold" is not the company's cost of revenue).
        if (which === 'balance' || which === 'income') for (const row of rep.rows) if (row.element && !/Abstract$/.test(row.element)) { const v = col >= 0 ? row.values[col] : null; (which === 'balance' ? balanceAll : incomeAll).push({ prefix: row.prefix, element: row.element, label: row.label, value: typeof v === 'number' ? v : null }); }
        let first = null, prev = null, inSegmentCopy = false;
        for (const row of rep.rows) {
            if (!row.element || /Abstract$/.test(row.element)) continue;
            const key = `${row.prefix}:${row.element}`;
            const segmentCopy = prev && /Axis$/.test(prev) && !/LegalEntityAxis$/.test(prev);
            prev = row.element;
            if (key === first && !segmentCopy) break;
            if (key === first && segmentCopy) inSegmentCopy = true;
            first = first || key;
            if (row.prefix === 'us-gaap') out[kind].add(row.element);
            // every line with its label and current value, company-specific tags included (revision 16: the
            // no-borrowings check, the cost check's confirmation and the face-line fallbacks read them)
            const v = col >= 0 ? row.values[col] : null;
            rows[which].push({ prefix: row.prefix, element: row.element, label: row.label, value: typeof v === 'number' ? v : null, dimensional: row.dimensional || (inSegmentCopy && !/Axis$/.test(row.element)) });
        }
        if (seen.size === 3) break;
    }
    return { I: [...out.I].sort(), D: [...out.D].sort(), rows, balanceAll, incomeAll };
}
