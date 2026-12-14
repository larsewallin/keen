// "Your files": grouping and wording for the Rated companies list (presentation only).
import { SCORING_REVISION } from './fileContract.js';
import { displayName } from './companyName.js';
import { PRODUCT_NAME } from '../content/product.js';

// A file that must never be folded away: it has an accepted adjustment or a Signed score.
export const isKept = (f) => f.lockedProposals > 0 || !!f.signed;

// listFiles() rows -> [{ ticker, main, earlier, olderPeriod }] in newest-first order. Per ticker the current file
// (the latest filed period, then the newest opened) is `main`; older files are `earlier` (folded), except kept files
// (a Signed score or an accepted request), which become rows of their own right after it. A kept file about an older
// filed period is marked `olderPeriod`: its Signed score is about that period, not the company's current score.
export function groupFiles(rows) {
  const byTicker = new Map();
  for (const r of rows) {
    if (!byTicker.has(r.ticker)) byTicker.set(r.ticker, []);
    byTicker.get(r.ticker).push(r);
  }
  const groups = [];
  for (const [ticker, files] of byTicker) {
    const current = files.find((f) => !f.supersededBy) ?? files[0];   // rows arrive newest first
    const older = files.filter((f) => f !== current);
    const main = { ticker, main: current, earlier: older.filter((f) => !isKept(f)), olderPeriod: false };
    const kept = older.filter(isKept).map((f) => ({ ticker, main: f, earlier: [], olderPeriod: !!f.supersededBy }));
    groups.push({ head: main, rows: [main, ...kept] });
  }
  return groups.sort((a, b) => (b.head.main.createdAt || '').localeCompare(a.head.main.createdAt || '')).flatMap((g) => g.rows);
}

// Every file as its own row, newest opened first (owner, 2026-10-19: the list always shows every file). Each row says
// whether a newer file of the same company exists (`earlierVersion`), and whether it is on the same 10-K as that
// newer one (`sameFiling`); a file about an older filed period is `olderPeriod`.
export function everyFile(rows) {
  const sorted = [...rows].sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  const newest = new Map();
  for (const f of sorted) if (!newest.has(f.ticker)) newest.set(f.ticker, f);
  return sorted.map((f) => {
    const top = newest.get(f.ticker);
    const earlierVersion = top !== f;
    return { file: f, earlierVersion, sameFiling: earlierVersion && !!f.display?.accession && f.display.accession === top.display?.accession, olderPeriod: !!f.supersededBy };
  });
}

// "Signed for FY2025" (or the period end when the fiscal year is unknown).
export const signedForLabel = (f) => (f.display?.fiscalYear ? `Signed for FY${f.display.fiscalYear}`
  : f.display?.periodEnd || f.periodEnd ? `Signed for the period ended ${f.display?.periodEnd || f.periodEnd}` : 'Signed');
// "Signed by Jane on 13 Oct 2026; your view, not Keen's filed score".
// With no accepted adjustments (a recorded review): "Signed by Jane on 13 Oct 2026, no adjustments".
export const signedLabel = (sig) => `Signed by ${sig?.by || 'name not recorded'}${sig?.at ? ` on ${new Date(sig.at).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })}` : ''}${sig?.none ? ', no adjustments' : `; your view, not ${PRODUCT_NAME}'s filed score`}`;

// The score a row shows: the user's Signed score (current revision) wins over the Filed score.
export const scoreTypeOf = (f) => (f.signed && !f.signed.stale ? 'Signed' : 'Filed');
// A Signed score awaiting a second approval shows its headline, the highest score that needs none (Workstream 4 step 5).
export const shownScore = (f) => (scoreTypeOf(f) !== 'Signed' ? f.filedTotal : f.signed.approval && f.signed.approval.state !== 'approved' ? f.signed.approval.headline : f.signed.total);
// A record from before step 2 has no scoringRevision: its revision is unknown, not counted as older (a signed
// score still says when it is stale).
export const isOlderRevision = (f) => (f.scoringRevision != null && f.scoringRevision < SCORING_REVISION) || !!f.signed?.stale;
export const sourceLabel = (f) => (f.statementSource === 'SEC' ? 'SEC EDGAR' : f.statementSource === 'upload' ? 'Uploaded statements' : 'FMP connector');
export const periodLabel = (f) => (f.display?.fiscalYear ? `FY${f.display.fiscalYear} annual` : f.display?.periodEnd ? `to ${f.display.periodEnd}` : '—');
export { monthsSince, periodAgeLabel } from './period.js';
export const nameOf = (f) => displayName(f.display?.companyName) || f.ticker;
// The engine's bucket name, readable ('Utilities_Regulated' -> 'Utilities (regulated)'), for records without a display summary.
export const bucketLabel = (b) => (b ? b.replace(/^([^_]+)_(.+)$/, (_, a, c) => `${a} (${c.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase()})`) : '');
// Keen's sub-sector by name where the statements carry one (owner, 2026-10-23), else the stored industry label
export const industryOf = (f) => f.subsector || f.display?.industry || bucketLabel(f.industry);

// The page's counters count companies, not file versions (review of 2026-10-18): a company counts with adjustments or
// signed when any of its files is; on an older revision when its latest file is (re-scoring clears it).
export function fileStats(rows) {
  const companies = (pred) => new Set(rows.filter(pred).map((r) => r.ticker)).size;
  const latest = new Map();
  for (const r of rows) { const l = latest.get(r.ticker); if (!l || (r.createdAt || '') > (l.createdAt || '')) latest.set(r.ticker, r); }
  const latestRows = [...latest.values()];
  return {
    companies: latest.size,
    withAdjustments: companies((r) => r.lockedProposals + r.openProposals > 0),
    signed: companies((r) => scoreTypeOf(r) === 'Signed'),
    olderRevision: latestRows.filter(isOlderRevision).length,
    unknownRevision: latestRows.filter((r) => r.scoringRevision == null && !r.signed?.stale).length
  };
}
