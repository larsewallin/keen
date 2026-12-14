// The upload input shape (owner, 2026-10-20, decision 5: same inputs, same score, from any source). What an upload carries
// into the engine: the 29 scored lines, the 2 non-scoring lines, the prior year-end values, earlier years, the industry, the
// statement date, events, and for each blank line whether the company has none of it or it was not provided. The upload
// path (brief Workstream 3) is not built; this module fixes the shape it must deliver and reads it into canonical
// statements, so the equivalence test (statements/upload-equivalence.test.js) can hold every source to the SEC path's
// score. Pure; the engine never reads it.
import { CANONICAL_FIELDS, CANONICAL_INFO_FIELDS } from './canonical.js';

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const PATHS = Object.entries(CANONICAL_FIELDS).flatMap(([s, ks]) => ks.map((k) => `${s}.${k}`));
export const UPLOAD_LINES = Object.freeze(PATHS);
// a blank line: 'none' (the company has none of it: no inventory, no debt) or 'notProvided' (it exists, or may, but the
// upload leaves it out). Only 'notProvided' is held against the score where the line is optional (inventory), as the SEC
// path holds an inventory line an earlier 10-K tagged; every other blank scores as the SEC path scores it.
export const BLANK = Object.freeze({ none: 'none', notProvided: 'notProvided' });

// The upload a set of canonical statements corresponds to: what the same company would enter (values only, no source tags)
export function toUploadShape(st) {
  const lines = {}, blanks = {}, basis = {};
  for (const p of PATHS) {
    const [s, k] = p.split('.'), v = st[s]?.[k];
    lines[p] = isNum(v) ? v : null;
    const stamp = String(st.sources?.fields?.[p] ?? '');
    // a line the SEC path stamps missing is "not provided"; a reviewed exception reads the line as absent ("None" on an upload)
    // unless its own words say missing (the inventory exception, scored missing) (2.2, 2026-10-21). The same rule as
    // upload-template.js notProvidedStamp in #164; to import it once #164 is merged
    if (!isNum(v)) blanks[p] = /^missing:/.test(stamp) || /^exception:[^(]*\bmissing\b/.test(stamp) ? BLANK.notProvided : BLANK.none;
    else if (/^(derived|approximate):/.test(stamp)) basis[p] = stamp.split(':')[0];   // a line the company derived, labelled as such
  }
  return {
    period: { end: st.period?.end ?? null, fiscalYear: st.period?.fiscalYear ?? null },
    statementDate: st.fetchedAt ?? null,
    industry: { sector: st.profile?.sector ?? null, industry: st.profile?.industry ?? null, ...(st.profile?.subsector ? { subsector: st.profile.subsector, classification: st.profile.classification ?? null } : {}) },   // the sub-sector and how it was set (revision 48: it sets the industry risk)
    lines, blanks, basis,
    extraLines: Object.fromEntries(CANONICAL_INFO_FIELDS.extraLines.map((k) => [k, isNum(st.extraLines?.[k]) ? st.extraLines[k] : null])),   // statements.extraLines holds the lines flat
    prior: st.prior ? { periodEnd: st.prior.periodEnd ?? null, balance: { ...(st.prior.balance || {}) } } : null,
    earlierYears: Array.isArray(st.history) ? st.history.map((y) => ({ periodEnd: y.periodEnd, operatingIncome: y.operatingIncome ?? null, operatingCashFlow: y.operatingCashFlow ?? null, revenue: y.revenue ?? null })) : null,
    events: { bankruptcyFiled: st.bankruptcyFiled === undefined ? undefined : st.bankruptcyFiled ? { date: st.bankruptcyFiled.date } : null }
  };
}

// Canonical statements from an upload (the reader an upload adapter ends in)
export function fromUploadShape(u) {
  const st = { profile: { sector: u.industry?.sector ?? null, industry: u.industry?.industry ?? null, ...(u.industry?.subsector ? { subsector: u.industry.subsector, classification: u.industry.classification ?? null } : {}) }, period: { ...u.period }, currency: 'USD', source: 'upload',
    fetchedAt: u.statementDate, income: {}, balance: {}, cashFlow: {}, sources: { fields: {} } };
  for (const p of PATHS) {
    const [s, k] = p.split('.'), v = u.lines?.[p];
    st[s][k] = isNum(v) ? v : null;
    if (!isNum(v) && u.blanks?.[p] === BLANK.notProvided) st.sources.fields[p] = 'missing: not provided in the upload';
    else if (isNum(v) && u.basis?.[p]) st.sources.fields[p] = `${u.basis[p]}: as entered in the upload`;
  }
  st.extraLines = { ...Object.fromEntries(Object.entries(u.extraLines || {}).filter(([, v]) => isNum(v))), origin: Object.fromEntries(Object.entries(u.extraLines || {}).filter(([, v]) => isNum(v)).map(([k]) => [k, 'upload: as entered'])) };
  if (u.prior) st.prior = { periodEnd: u.prior.periodEnd, balance: { ...u.prior.balance }, source: 'upload' };
  if (Array.isArray(u.earlierYears)) st.history = u.earlierYears.map((y) => ({ ...y }));
  if (u.events && u.events.bankruptcyFiled !== undefined) st.bankruptcyFiled = u.events.bankruptcyFiled;
  return st;
}
