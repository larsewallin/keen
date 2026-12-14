// Private companies on the upload path (brief Workstream 3, release 1; owner, 2026-10-21): a company id inside each
// organisation, created at the first upload and chosen from the organisation's list on later uploads. A file's ticker
// field holds PRIVATE:<id>; the page shows the company's name. Companies are private to their organisation: never
// shared or merged across organisations (the id is random and the list is read from the organisation's own files).
// No SEC path (fetch, refresh, older-revision lookup, signals) ever runs on a PRIVATE: id: every SEC entry point calls
// refusePrivate first (statements/sec-fetch.js, statements/handler.js, server/secShared.js, src/lib/statementsSource.js,
// src/lib/fileContract.js openFile, server/fileService.js openFile). Pure: no clock, no network.
export const PRIVATE_PREFIX = 'PRIVATE:';
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export const isPrivateTicker = (t) => typeof t === 'string' && t.trim().toUpperCase().startsWith(PRIVATE_PREFIX);
export const privateTicker = (id) => {
  if (!ID.test(String(id))) throw new Error('a private company id is a random UUID');
  return `${PRIVATE_PREFIX}${id}`;
};
export const privateIdOf = (t) => (isPrivateTicker(t) ? t.trim().slice(PRIVATE_PREFIX.length).toLowerCase() : null);
export class PrivateCompanyError extends Error {
  constructor(where) {
    super(`A private company's statements come from its uploads, never from SEC (${where})`);
    this.code = 'private-company';
  }
}
// Every SEC entry point: refuse a PRIVATE: id before anything is fetched or looked up.
export function refusePrivate(ticker, where) {
  if (isPrivateTicker(ticker)) throw new PrivateCompanyError(where);
}

// The duplicate check (owner, 2026-10-21): creating a company whose name closely matches one the organisation already
// has asks "Is this the same company?". Names are compared after removing case, punctuation, "the" and the legal forms
// below; close means equal, one containing the other, or at most 2 edits apart (judgment, in the source register).
export const NAME_MATCH = Object.freeze({
  maxEdits: 2,
  legalForms: Object.freeze(['inc', 'incorporated', 'llc', 'l l c', 'ltd', 'limited', 'corp', 'corporation', 'co', 'company', 'lp', 'llp', 'plc', 'pllc', 'pc', 'holdings'])
});
export function nameKey(name) {
  let s = String(name ?? '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim();
  s = s.replace(/^the /, '');
  for (let changed = true; changed;) {
    changed = false;
    for (const f of NAME_MATCH.legalForms) if (s.endsWith(` ${f}`)) { s = s.slice(0, -f.length - 1).trim(); changed = true; }
  }
  return s.replace(/ /g, '');
}
function edits(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}
// The organisation's companies ([{ id, name }]) whose names closely match `name`.
export function similarCompanies(name, companies) {
  const k = nameKey(name);
  if (!k) return [];
  return companies.filter((c) => {
    const o = nameKey(c.name);
    if (!o) return false;
    if (o === k) return true;
    if (Math.min(o.length, k.length) >= 4 && (o.includes(k) || k.includes(o))) return true;
    return edits(o, k, NAME_MATCH.maxEdits) <= NAME_MATCH.maxEdits;
  });
}
