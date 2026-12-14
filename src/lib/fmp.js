// FMP "stable" API client (ported from the legacy index.html).
// Field-name differences vs. the retired v3 API are handled by fmp-adapter.js.
import { normalizeFmpData } from '../../fmp-adapter.js';

const BASE = 'https://financialmodelingprep.com';

// The FMP connector is switched off for the beta (owner, 2026-10-19, after docs/fmp-compare-2026-10.md: FMP's definitions
// differ from Keen's and moved gold-set scores both ways), and the app keeps no FMP key (owner, 2026-10-20). This module
// stays for scripts, tests and files opened from FMP before; the app never calls FMP.

// Same cleaning the legacy page applied to a pasted key
export const cleanKey = (raw) => (raw || '').trim().replace(/\s+/g, '');

async function fetchAPI(endpoint, apiKey) {
  const cleanEndpoint = endpoint.startsWith('/') ? endpoint : '/' + endpoint;
  const sep = cleanEndpoint.includes('?') ? '&' : '?';
  const url = `${BASE}${cleanEndpoint}${sep}apikey=${apiKey}`;

  const response = await fetch(url);
  if (!response.ok) {
    const errorText = await response.text();
    const err = new Error(`API error ${response.status}: ${errorText}`);
    err.status = response.status;
    throw err;
  }
  const data = await response.json();
  if (data.Error || data.error || data['Error Message']) {
    throw new Error(data.Error || data.error || data['Error Message']);
  }
  return data;
}

// Raw first elements of each endpoint's response (this is what the Admin page caches).
export async function fetchRawCompanyData(ticker, apiKey) {
  const [profile, ratios, keyMetrics, income, balance, cashFlow] = await Promise.all([
    fetchAPI(`/stable/profile?symbol=${ticker}`, apiKey),
    fetchAPI(`/stable/ratios-ttm?symbol=${ticker}`, apiKey),
    fetchAPI(`/stable/key-metrics-ttm?symbol=${ticker}`, apiKey),
    fetchAPI(`/stable/income-statement?symbol=${ticker}&limit=1`, apiKey),
    fetchAPI(`/stable/balance-sheet-statement?symbol=${ticker}&limit=1`, apiKey),
    fetchAPI(`/stable/cash-flow-statement?symbol=${ticker}&limit=1`, apiKey)
  ]);

  if (!profile || !profile[0]) {
    throw new Error(`Company ${ticker} not found`);
  }

  return {
    profile: profile[0],
    ratios: ratios[0] || {},
    keyMetrics: keyMetrics[0] || {},
    income: income[0] || {},
    balance: balance[0] || {},
    cashFlow: cashFlow[0] || {}
  };
}

// Maps stable-API field names back to the shape scoring-engine expects.
// meta.fetchedAt (optional) is recorded in the result's `sources`.
export const normalizeRaw = (raw, meta) => normalizeFmpData(raw, meta);

export async function fetchCompanyData(ticker, apiKey) {
  return normalizeRaw(await fetchRawCompanyData(ticker, apiKey));
}
