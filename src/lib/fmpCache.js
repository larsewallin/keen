import { store } from './storage.js';
// Browser-side cache of raw FMP responses, one localStorage entry per ticker.
// Entry: { fetchedAt: ISO string, raw: { profile, ratios, keyMetrics, income, balance, cashFlow } }
// Raw (not normalized) responses are stored so an adapter change never needs a re-fetch.
const PREFIX = 'pulse.fmpCache.v1:';
const ERRORS_KEY = 'pulse.fmpErrors.v1';

export const STALE_AFTER_MS = 7 * 24 * 60 * 60 * 1000;   // 7 days
export const BLOCKED_RETRY_MS = 24 * 60 * 60 * 1000;      // don't retry plan-blocked (402) tickers for 24h

const read = (key) => { try { return JSON.parse(store().getItem(key)); } catch { return null; } };

export function loadAllCached(tickers) {
  const out = {};
  for (const t of tickers) { const e = read(PREFIX + t); if (e && e.raw) out[t] = e; }
  return out;
}

export function saveCached(ticker, raw) {
  const entry = { fetchedAt: new Date().toISOString(), raw };
  try { store().setItem(PREFIX + ticker, JSON.stringify(entry)); }
  catch (e) { throw new Error(`Could not save ${ticker} to browser storage (${e.name}); storage may be full`); }
  return entry;
}

export const isStale = (entry, now = Date.now()) => !entry || now - Date.parse(entry.fetchedAt) > STALE_AFTER_MS;

// Last failure per ticker: { at, status, message }
export const loadErrors = () => read(ERRORS_KEY) || {};
export function saveErrors(errors) { try { store().setItem(ERRORS_KEY, JSON.stringify(errors)); } catch { /* non-fatal */ } }

// Removes every cached company (and error record).
export function clearAllCached(tickers) {
  for (const t of tickers) store().removeItem(PREFIX + t);
  store().removeItem(ERRORS_KEY);
}
