// The public score in the browser (owner, 2026-11-08; docs/public-launch-step0-2026-11.md, part 1):
//   publicStatus(): the server's status answer, { on, siteKey } (GET /api/public-score), once per page load; off on any error
//   openPublic(ticker, token): the statements from GET /api/public-score (the Turnstile token in X-Keen-Turnstile), opened
//     by the browser's file contract into its in-memory store (with accounts configured the store is the mirror, never
//     localStorage), so the Filed score is computed by the same engine and rules as a signed-in score. Nothing is saved
//     on the server. A ticker opened once in this page load is not fetched again.
import { openFile } from './fileContract.js';
import './backend.js';   // the in-memory store (backend.js installs it when accounts are configured)

let status = null;
export function publicStatus(fetchImpl = globalThis.fetch) {
  status ??= fetchImpl('/api/public-score').then((r) => (r.ok ? r.json() : { on: false })).then((b) => (b?.on === true && b.siteKey ? { on: true, siteKey: String(b.siteKey) } : { on: false }), () => ({ on: false }));
  return status;
}

const opened = new Map();   // ticker -> file_id, this page load only
export const publicFileOf = (ticker) => opened.get(String(ticker || '').toUpperCase()) ?? null;

export async function openPublic(ticker, token, fetchImpl = globalThis.fetch) {
  const t = String(ticker || '').trim().toUpperCase();
  if (opened.has(t)) return opened.get(t);
  // the contract's own SEC path, pointed at the public route with the token (its errors and messages unchanged)
  const viaPublic = (url, init = {}) => fetchImpl(url.replace('/api/statements', '/api/public-score'), { ...init, headers: { ...(init.headers || {}), 'X-Keen-Turnstile': token } });
  const file = await openFile(t, { source: 'sec', fetchImpl: viaPublic });
  opened.set(t, file.file_id);
  return file.file_id;
}
