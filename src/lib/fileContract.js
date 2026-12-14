// File contract: openFile / request / decide / signScore (requests and signing, 2026-10-13).
//
// Model: a requester (the customer, the customer's agent, or the user) requests an adjustment with evidence and never
// signs. The user (the creditor) accepts, accepts with a changed value, or rejects (with a reason) each request, and
// signs the score: one signature over the accepted set. Scores: Filed (the statements as filed, never touched),
// Adjusted (every accepted adjustment, not signed), Signed (the Adjusted score when the user signed; a decision made
// after that leaves it as it was and shows "changed since signed"). Records from the earlier two-party model are read
// as they are (requestState, signatureOf), never rewritten.
//
// Storage (store() in storage.js). With accounts (production since step 5) this same contract runs on Keen's server
// per request, on an in-memory store loaded from Supabase: files (the record with its requests, decisions and
// signatures), file_versions (every save, append-only), audit_log, payment_entries; the signed-in browser holds only an
// in-memory mirror, gone on reload. Without accounts (local development only) the store is this browser's localStorage.
// Every function takes and returns plain JSON.
//
// Data source (revision 14): statements first. By default a file is scored on SEC EDGAR annual statements
// (GET /api/statements, statementsSource.js); FMP is an optional connector (source: 'fmp', needs an API key).
// The record says which (statementSource 'SEC' | 'FMP'), and every signed score carries a data-source stamp
// (source, 10-K form, accession, period end, fetch time; or FMP's statement date and fetch time).
//
// Storage footprint: a file record does NOT hold the financials when they are in this browser's cache
// (SEC: statementsSource.js; FMP: fmpCache.js, per ticker); the record keeps a fingerprint of the exact data
// it was scored on, and anything that needs them later (decide(), signScore(), getFinancials) reads them
// back and checks that fingerprint. Data provided directly (an Admin snapshot handoff) is kept on the record.
// File records are capped at MAX_FILES, evicting oldest first (see evictForNewFile).
//
// Units: EBITDA values are raw units of the reporting currency (same as the engine), not millions.
import {
  calculateFullScore, industryOf, scoreWithEbitdaOverride, effectiveTaxRate, scoreWithCorrections, listCorrectableFields,
  applyCorrections, diffBreakdowns, ebitdaOf, applyAdditionalData, validatePaymentObservation, PAYMENT_FIELD, ADDITIONAL_DATA_RULES, DEFAULT_NATURES,
  DEBT_FIELD, OBLIGATION_FIELD, ADDITIONAL_DEBT_RULES, normalizeDebtItem, normalizeObligationItem, applyAdditionalDebt, addsDebt, leaseEntryIgnored, LEASE_ENTRY_IGNORED, SUBSECTORS
} from '../../scoring-engine/index.js';
import { fetchRawCompanyData, normalizeRaw, cleanKey } from './fmp.js';
// Which ratios each correctable input reaches (static map from the engine; used to say why a ratio moved).
export { RATIOS_REACHED } from '../../scoring-engine/index.js';
// Display only: the 12-month coverage's sources and uses, recomputed from a file's financials (records hold no figures).
export { liquidityCoverageParts } from '../../scoring-engine/index.js';
import { loadAllCached, saveCached, isStale } from './fmpCache.js';
import { loadStatements, loadCachedStatements } from './statementsSource.js';
import { CATEGORIES, categoriesOf, bandFor, scaleBandLabel } from './scoreView.js';
import { monthsSince } from './period.js';
import { store } from './storage.js';
import { GOVERNANCE_RULES, capUndocumented, approvalNeed } from './governance.js';
import { privateTicker, refusePrivate, isPrivateTicker } from '../../statements/privateCompany.js';
export { GOVERNANCE_RULES, configureGovernance, governanceSettings, governanceFromEnv } from './governance.js';
import { dataChecks } from '../../statements/verify/runtime.js';

const FILE_PREFIX = 'pulse.file.v1:';
export const PROPOSABLE_INPUTS = ['ebitda', 'correction', 'additional', 'confirmation'];
// Confirmations (revision 45, owner 2026-10-22): a fact the user confirms in one click, counted in full, with no document
// and no reason; recorded under the signed-in account and shown on the score as "confirmed by {user}, {date}, not
// documented"; never subject to the undocumented-entry cap. The beta requires no documents anywhere.
//   noBorrowings: debt read as 0 while the company pays interest (brief 2.12, DEFINED_ZERO_DEBT_LIMIT): confirmed, the
//   leverage ratios keep their top band (statements.confirmations.noBorrowings, read by the engine).
export const CONFIRMATIONS = Object.freeze(['noBorrowings']);
// Additional data (step 3): figures the statements do not contain, proposed with evidence. Only undrawn committed
// credit lines (P7) so far; same validation as before (corrections.js), moved out of the corrections list.
// Scored with the corrections, in lock order (same numbers as the earlier fill-in path). Step 4 builds the framework.
// V1 build step 3 (2026-10-15): additional debt (balance.additionalDebt) and 12-month obligations (obligations.next12Months),
// lists of typed entries applied to the statements before the corrections (scoring-engine/additionalDebt.js).
export const ADDITIONAL_DATA_FIELDS = ['balance.undrawnCommittedFacilities', 'trade.payment', DEBT_FIELD, OBLIGATION_FIELD];
export const STRUCTURED_DATA_FIELDS = [DEBT_FIELD, OBLIGATION_FIELD];
// Rule-type additional data (step 4): not a statement line; scored by rules outside the categories (additionalData.js).
export const RULE_DATA_FIELDS = ['trade.payment'];
export { DEFAULT_NATURES };
export { DEBT_FIELD, OBLIGATION_FIELD };
// Today's date (YYYY-MM-DD): the as-of date of the Adjusted score and of a new signature. The engine never reads the
// clock; the contract passes the date explicitly and a Signed score stores it.
const today = () => new Date().toISOString().slice(0, 10);

// At most this many file records are kept in this browser (~8 KB each without raw financials).
export const MAX_FILES = 100;
// A locked proposal younger than this keeps its file out of the first eviction pass.
export const RECENT_LOCK_MS = 7 * 24 * 60 * 60 * 1000;

// Version of the scoring logic a signed score was computed with, stamped on every lock.
//   1 (or missing): before 2026-10-04. The override re-derived the classification gates from the
//      proposed EBITDA, so a higher EBITDA could LOWER the score (Boeing: 50 -> 49).
//   2: the filing's gates are held fixed; the total is non-decreasing in EBITDA. Only income.ebitda
//      changed (Debt/EBITDA, EBITDA/Interest, Net Debt/EBITDA).
//   3: the proposal restates the period as if the one-time item were removed: operating income,
//      after-tax net income (net margin, ROE, ROA) and, for a cash item, operating CF and FCF move
//      too (see scoring-engine/ebitdaOverride.js). Proposals carry a required `cash` flag.
//   4: the 6x high-yield leverage gate is replaced by the gate-free leverage tail (calculateScore.js),
//      which changes scores for companies with leverage ratios past their "fair" point.
//   5: data corrections (input: 'correction'): agreed fixes to primary inputs that flow through every
//      dependent ratio, with classification re-derived (scoring-engine/corrections.js).
//   6: corrections can fill in fields FMP left blank, and a working-capital TTM field FMP reported as
//      0 / blank now takes the value computed from the corrected statements instead of 0 + delta, so
//      a revision-5 correction touching such a field (e.g. receivables where FMP's DSO is 0) changes.
//   7: missing-input handling (2026-10-10): category sums after the working-capital fallback;
//      missing Debt/Equity, receivables or current liabilities no longer earn full marks; input
//      states (derivable / defined zero / not applicable / missing) replace the old zero overrides.
//   8: EBITDA = operating income + D&A everywhere (scoring, utility type, cyclicality, distress cap,
//      restatement and corrections base); FMP's own EBITDA is kept as income.ebitdaReported, never scored.
//   9: utility type from FMP's industry name (no longer the 4x Debt/EBITDA rule, no longer a gate);
//      Utilities_Merchant riskMultiplier 1.05 -> 0.95, Healthcare_ManagedCare 1.02 -> 1.00.
//  10: cyclicality low-leverage signals (Debt/EBITDA < 2.5x / < 1.0x) removed; start rule
//      max(adj x m, min(adj, 65 x m)) replaces "adjusted > 60".
//  11: liquidity: 12-month coverage (10), cash/assets (5) and liabilities/assets (4, replaces Debt/Equity)
//      scored; cash ratio, DSO, DIO, DPO and Debt/Equity leave the score (docs/liquidity-step0-2026-10.md).
//      Still 11 after P7 (2026-10-10): undrawn committed credit lines are an evidenced, signed fill-in only.
//      Blank counts as 0, so no filed or signed score changes; a revision bump would only mark valid scores stale.
//  12: no cliff past "poor": a ratio past poor fades from 35% to 0 over 1.4 band widths (scoreRatio.js;
//      docs/monotonicity-step0-2026-10.md, variant B1).
//  13 = risk multipliers retired (all 1.00), Technology working capital/assets row ordered
//  14: statements first (step 1, 2026-10-12; docs/statements-b2-, -b2b-, -b3-, -b4-2026-10.md):
//      - every ratio is computed from the latest annual statements (end-of-period balances); FMP's TTM ratio
//        fields are never read; the distress cap uses net income / revenue from the statements
//      - adjustments, the EBITDA restatement and corrections move statement lines only (no TTM delta rule)
//      - SEC EDGAR 10-K statements are the default source (FMP an optional connector); signed scores carry a
//        dataSource stamp (SEC form, accession, period end, filed, fetch time; or FMP statement date)
//      - debt includes finance leases and excludes operating leases (statements/sec-tags.js DEBT)
//      - no cost of revenue: gross margin, inventory turnover, DIO, DPO and the CCC are not applicable
//        (reweighted); partial cost lines under a reviewed data exception read as absent
//      - no inventory line: no inventory (CCC = DSO - DPO), unless an earlier 10-K tagged inventory (missing,
//        stamped) or a reviewed exception says it is under a company tag (missing)
//      - blank capex: the 12-month coverage is missing (was min(0, D&A) = 0)
//      - operating income when the 10-K has none: revenue - total costs and expenses when that differs from
//        pre-tax income (derivable), else pre-tax income + interest expense (derivable (approximate))
//      Signed scores from revision 13 or earlier were all on FMP data; they are stale and recompute on that same
//      FMP data (their records have no statementSource, so they stay on the FMP path).
//   15 = SEC data verification fixes (2026-10-14, docs/data-verification-2026-10.md): current maturities from the
//      maturity table when no consolidated current-debt tag exists (CAT); OtherShortTermInvestments and current
//      held-to-maturity securities as short-term investments; AccountsNotesAndLoansReceivableNetCurrent as a
//      receivables total, contract / unbilled receivables only when larger than the trade line; reviewed separate
//      face lines (data-exceptions ADDED_LINES: IDA, IBP, VIAV); finance-lease interest beside InterestExpenseDebt;
//      cost of revenue = revenue - filed gross profit when the cost tag falls short; quick ratio cash term = cash +
//      short-term investments (engine)
//   16 = small/mid-cap review fixes (2026-10-14, docs/smallcap-review-2026-10.md): debt read as a filed zero when no
//      borrowing signal exists (no debt-like tag, face line or material interest); line-of-credit balances in the debt
//      rules; net interest expense when no gross interest is tagged; "other" receivables only when their own face line;
//      a blank D&A no longer zeroes the maintenance-capex term of the coverage (engine); the cost check confirmed by the
//      face statement's revenue and cost lines
//   17 = the distress cap's ceiling rises with 12-month liquidity coverage (2026-10-15, docs/lookback-baseline-2026-10.md):
//      15 at 1.0x or less, linear to no cap at 2.0x; coverage missing keeps 15 (engine)
//   18 = receivables turnover and receivables / sales left the score (no signal on the look-back); the Receivables
//      category's 10 points went pro rata to the other five (44 / 33 / 11 / 6 / 6); receivable days are shown as
//      information, no points (2026-10-15, docs/receivables-revision-18-2026-10.md; engine)
//   19 = industry bands from data for the business-model ratios (asset and inventory turnover, the cash conversion
//      cycle, gross margin, working capital / assets; receivable days for display) in two new buckets, Wholesale /
//      Distribution (on Industrials) and Business services (on Manufacturing), with SIC and reviewed classification
//      (2026-10-15, docs/industry-bands-2026-10.md; engine, statements/sic.js, data-exceptions.js)
//   20 = the cash conversion cycle left the score (no signal on the look-back; a company that stops paying its
//      suppliers shortens its cycle); its 8.8 points went to Liquidity's other five ratios pro rata (coverage 13.75,
//      OCF ratio 11, cash/assets 6.875, current ratio 6.875, quick ratio 5.5); the CCC is shown as information with its
//      DSO / DIO / DPO components (2026-10-15, docs/ccc-revision-20-2026-10.md; engine)
//   21 = the category-weights review (option R2): category maxes unchanged; asset turnover, inventory turnover and net
//      debt / EBITDA are information; gross margin 3, net margin 4, ROA 4; liabilities / assets 7.7; the leverage tail
//      and the EBITDA <= 0 rule on debt / EBITDA only (2026-10-15, docs/weights-revision-21-2026-10.md; engine)
//   22 = FCF / debt with debt: free cash flow <= 0 scores 0 with no leverage-tail points, whatever the debt (more debt
//      no longer lifts it); between 0 and the bucket's lowest band point above 0 the points run in a straight line to 0
//      at 0; no debt keeps the top band (2026-10-15, docs/fcf-debt-revision-22-2026-10.md; engine)
//   23 = no debt keeps Debt/EBITDA's top band when EBITDA <= 0 (option K); with debt it still scores 0 (2026-10-16,
//      docs/nodebt-ebitda-revision-23-2026-10.md; engine)
//   24 = not used: the cyclicality sign fix (QA Q1) was held (it failed the guard); its branch was closed for 25
//   25 = score review step 2 (S2): distress cap ceiling 25 at coverage <= 1.0x; liabilities / assets 11 of Financial
//      strength's 33, the other five ratios x 22 / 25.3; negative equity with a net loss or OCF <= 0: ROE 0 and liabilities /
//      assets 0 once liabilities reach assets; cyclicality without the FCF signals (industry baseline only); the
//      incomplete-data flag under 80 of 100 points (display only) (2026-10-17, docs/score-review-step2-2026-10.md; engine)
//   26 = negative equity with a net margin of -10% or worse caps the score at 40, after the distress cap (option A2;
//      2026-10-17, docs/extremes-step0-2026-10.md; engine)
//   27 = data rules (2026-10-17, docs/data-check-review-notes-2026-10-16.md; statements, sec-tags.js): operating income =
//      gross profit - the operating expenses printed before pre-tax income when that set reconciles (derived; BBW); the
//      oil-and-gas pre-tax tag when it is the face's pre-tax line (RRC); cash interest paid when no interest expense is
//      filed (approximate; KFRC)
//   28 = key lines read from the printed statements by role and label when the tags leave them blank (D&A, capex,
//      borrowings, receivables, retained earnings, operating income, interest, cost of revenue), with plausibility and
//      identity checks; a balance sheet that prints no receivables line reads 0; a statement the rendering does not hold
//      is not read (2026-10-17, docs/data-quality-step0-2026-10.md; statements/faceRoles.js)
//   29 = debt / EBITDA +4.4 points from Liquidity (12.05 of Financial strength's 37.4; Liquidity 39.6, its ratios x 0.9);
//      the leverage tail unchanged (2026-10-17, docs/leverage-step0-2026-10.md section 7; engine)
//   30 = borrowings the tags missed read from the printed balance sheet (related-party notes, lines of credit, convertible
//      notes, overdrafts, notes payable under company, partial or wrong tags), reconciled by amount; never over a
//      reviewed exception (statements/faceRoles.js applyMissedBorrowings; docs/missed-debt-revision-30-2026-10.md).
// (source: industry data; the citation is in Keen's private source register)
// (source: industry data; the citation is in Keen's private source register)
//      docs/agency-cells-revision-31-2026-10.md)
//   32 = the ratios no verified grid grades on the bands of profitable, established companies (positive operating income
//      in 2 of the last 3 fiscal years; p75 / p50 / p25 / p10 by group and revenue size band); managed care's margin and
// (source: industry data; the citation is in Keen's private source register)
//   33 = one industry adjustment: the industry-risk multiplier on the whole score (risk 1-5 -> 1.05 / 1.03 / 0.985 / 0.94 /
//      0.865), the cyclicality rule removed (scoring-engine/industryRisk.js; docs/industry-risk-revision-33-2026-10.md)
//   34-41: docs/claude-history.md and Building Keen
//   42 = the 12-month coverage counts half of operating cash flow and reaches excellent only from cash, short-term
//      investments and committed lines; small companies' cash / assets bands x 0.5594 and Manufacturing's liabilities /
//      assets bands + 0.032 (revenue under $500M); the leverage tail scaled with Financial strength's reweight; D&A and capex
//      tags above total assets not read; the scale-mismatch data check; missing history holds the profit ceilings
//      (docs/scoring-revision-42-step0-2026-10.md)
//   43 = actual capex in the 12-month coverage; interest cover <= 0 scores 0 in every input state
//   44 = the leverage tail starts at the industry's poor point at 35% (not fair at 60%); operating lease liabilities count
//      as debt for the lease-heavy groups (retail, restaurants, airlines, transport; scoring-engine/leases.js), EBITDA as
//      filed (docs/scoring-revision-44-2026-10.md)
//   45 = the small-revenue ceiling removed; the profit-record ceilings (each year's own margin), the distress cap and the
//      negative-equity cap on a -2% to +2% margin ramp; an approximate operating income never triggers a ceiling or cap;
//      debt read as 0 with interest above 0.5% of revenue keeps at most 60% of the leverage ratios' points until no
//      borrowings are confirmed (briefs 2.10-2.12; docs/scoring-revision-45-2026-10.md)
//   46 reading fixes, debt counted consolidated (owner, 2026-10-22, on #201 and #202): the printed borrowings of an
//      unclassified balance sheet, a line printed only as its related-party parts, a clearing house's margin not a
//      borrowing; the bank test reads loans before the allowance and the printed loans line; insurers, securities brokers
//      and dealers, and REITs refused; CASY's pre-tax line (docs/scoring-revision-46-2026-10.md)
//   47 Keen's own industry codes (owner, 2026-10-22; the Keen Consolidated Master v1.0, work-order step 1): every company's
//      sub-sector from its SIC (SEC) or NAICS 2022 code (uploads), read directly from scoring-engine/industryCodes.js;
//      band groups unchanged; refused by code: financial institutions, insurers, real estate, holding companies and blank
//      checks, public administration, private households, not-for-profits, and managed care (not scored for now); a code
//      Keen does not list needs a classification (docs/scoring-revision-47-2026-10.md)
//   48 the industry-risk multiplier by sub-sector (owner, 2026-10-22 and 2026-10-23; work-order step 4): the 26 decided sub-sectors take
//      their own industry risk, from each one's line of the published industry-risk assessment, whatever band group they
//      are scored on; bands and volatility tables unchanged (scoring-engine/industryRisk.js SUBSECTOR_INDUSTRY_RISK;
//      docs/scoring-revision-48-2026-10.md); reviewed placements by code for the cruise lines, online travel companies and UPS
// A signed score below the current revision is flagged stale and is NOT shown as the file's score
// until someone runs recomputeSignedScore (logged on the record). It is not recomputed silently on
// load: a signed figure changing must be a visible event, and the recompute can legitimately fail
// (cached financials cleared or refreshed), which a load path would have to hide.
export const SCORING_REVISION = 120;

// Ratios that a proposal on each input moves (the engine's EBITDA-based ratios).
const INPUT_RATIOS = { ebitda: ['debtToEBITDA', 'ebitdaToInterest'] };   // revision 21: net debt / EBITDA is information

// ---------- storage (the only part that changes when this moves to a shared backend) ----------

// JSON drops Infinity/NaN (EBITDA/Interest is Infinity when there is no interest expense), so
// encode them explicitly; a stored score must read back identical to the one computed.
const NONFINITE = '__nonfinite__';
const replacer = (_k, v) => (typeof v === 'number' && !Number.isFinite(v) ? { [NONFINITE]: String(v) } : v);
const reviver = (_k, v) => (v && typeof v === 'object' && NONFINITE in v ? Number(v[NONFINITE]) : v);

function loadFile(fileId) {
  const text = store().getItem(FILE_PREFIX + fileId);
  if (text == null) throw new Error(`Unknown file_id "${fileId}"`);
  return JSON.parse(text, reviver);
}
function saveFile(file) {
  try { store().setItem(FILE_PREFIX + file.file_id, JSON.stringify(file, replacer)); }
  catch (e) { throw new Error(`Could not save the score ${file.file_id} to browser storage (${e.name})`); }
  return file;
}

// Read-only access to a stored file record (deep copy).
export const getFile = (fileId) => loadFile(fileId);
// The server (step 5) stamps a record it just opened (its data source) and saves it back in the contract's format.
export const saveFileRecord = (file) => saveFile(file);

function allFiles() {
  const out = [];
  for (let i = 0; i < store().length; i++) {
    const k = store().key(i);
    if (k && k.startsWith(FILE_PREFIX)) {
      try { out.push(JSON.parse(store().getItem(k), reviver)); }
      catch { out.push({ file_id: k.slice(FILE_PREFIX.length), createdAt: '', proposals: [] }); }   // unreadable: evict first
    }
  }
  return out;
}

// A file is worth keeping through the first eviction pass if a proposal on it is still open
// (unsigned or one signature short) or was locked within RECENT_LOCK_MS.
function isProtected(file, now) {
  return (file.proposals || []).some((p) =>
    requestState(p) === 'requested' || (requestState(p) === 'accepted' && (p.status?.at ?? p.lockedAt) && now - Date.parse(p.status?.at ?? p.lockedAt) < RECENT_LOCK_MS));
}

// Makes room for one new file so the total stays <= MAX_FILES. Oldest (by createdAt) unprotected
// files go first; only if protected files alone exceed the cap are the oldest of those evicted too,
// so the cap is a hard ceiling. Returns the evicted file_ids.
function evictForNewFile(now = Date.now()) {
  const files = allFiles();
  const excess = files.length - (MAX_FILES - 1);
  if (excess <= 0) return [];
  const byAge = (a, b) => (a.createdAt || '').localeCompare(b.createdAt || '') || a.file_id.localeCompare(b.file_id);
  const unprotected = files.filter((f) => !isProtected(f, now)).sort(byAge);
  const protectedFiles = files.filter((f) => isProtected(f, now)).sort(byAge);
  const victims = [...unprotected, ...protectedFiles].slice(0, excess);
  for (const f of victims) store().removeItem(FILE_PREFIX + f.file_id);
  return victims.map((f) => f.file_id);
}

// ---------- ids ----------
// file_id:     "file_<TICKER>_<uuid v4>"     e.g. file_AAPL_3b1f...  (random, unique per openFile call)
// proposal_id: "<file_id>/p<n>"              e.g. file_AAPL_3b1f.../p2 (sequential per file, never reused)
// a private company's ticker (PRIVATE:<uuid>) gives file_PRIVATE-<first 8 of the id>_<uuid>: no colon in an id or a storage path
const newFileId = (ticker) => `file_${isPrivateTicker(ticker) ? `PRIVATE-${ticker.slice(8, 16)}` : ticker}_${crypto.randomUUID()}`;

// ---------- helpers ----------

// ---------- request states (requests and signing, 2026-10-13) ----------
// requested -> accepted (the user accepts, possibly with a changed value) | rejected (the user, reason required; a
// requester's withdrawal is a rejection with that reason) | lapsed (the file's period was superseded). Only a requested
// adjustment changes. "withdrawn" exists only on older records. Records from the two-party model are read as they are, never rewritten: locked / "agreed" ->
// accepted (and part of the Signed score), "declined" -> rejected, "open" or no status -> requested.
export const REQUEST_STATES = ['requested', 'accepted', 'rejected', 'withdrawn', 'lapsed'];
const LEGACY_STATE = { agreed: 'accepted', declined: 'rejected', open: 'requested' };
export const requestState = (p) => {
  const s = p.status?.state;
  if (s) return LEGACY_STATE[s] ?? s;
  return p.locked ? 'accepted' : 'requested';
};
// Who asked, in which role; records from the two-party model: the proposer, role not recorded.
export const requestedBy = (p) => p.requester ?? { name: p.party ?? null, role: null };

// ---------- period binding (step 3) ----------
// A file is about one filed period. It is superseded when this browser holds a file for the same ticker with a later
// period end (browser-local: a newer 10-K nobody opened here is not seen). Its requests lapse; its decisions and Signed score
// stay, but are always shown with their period, never as the company's current score.
const periodEndOf = (f) => f.display?.periodEnd ?? null;
const fiscalYearOf = (f) => f.display?.fiscalYear ?? null;
function newestLaterPeriod(file, files = allFiles()) {
  const end = periodEndOf(file);
  if (!end) return null;
  const later = files.filter((g) => g.ticker === file.ticker && g.baseScore && (periodEndOf(g) ?? '') > end)
    .sort((a, b) => periodEndOf(b).localeCompare(periodEndOf(a)) || (b.createdAt || '').localeCompare(a.createdAt || ''));
  const g = later[0];
  return g ? { file_id: g.file_id, periodEnd: periodEndOf(g), fiscalYear: fiscalYearOf(g), filedTotal: g.baseScore.total, createdAt: g.createdAt || null } : null;
}
const lapseReason = (newer) => `newer filed period${newer.fiscalYear ? ` FY${newer.fiscalYear}` : ''} (period ended ${newer.periodEnd})`;
// Marks the open proposals of `file` lapsed if a later period exists. Returns true if anything changed.
function lapseIfSuperseded(file, files) {
  const newer = newestLaterPeriod(file, files);
  if (!newer) return false;
  let changed = false;
  for (const p of file.proposals || []) {
    if (requestState(p) !== 'requested') continue;
    p.status = { state: 'lapsed', by: 'system', at: new Date().toISOString(), reason: lapseReason(newer) };
    changed = true;
  }
  return changed;
}
// After a new file is opened: lapse open proposals on earlier periods of the same ticker.
function lapseEarlierPeriods(ticker) {
  const files = allFiles();
  for (const f of files.filter((g) => g.ticker === ticker && g.baseScore)) if (lapseIfSuperseded(f, files)) saveFile(f);
}
// { periodEnd, fiscalYear, ageMonths, supersededBy: { file_id, periodEnd, fiscalYear, filedTotal } | null }.
export function periodStatus(fileId, now = new Date()) {
  const file = loadFile(fileId);
  const periodEnd = periodEndOf(file);
  return { periodEnd, fiscalYear: fiscalYearOf(file), ageMonths: monthsSince(periodEnd, now), supersededBy: newestLaterPeriod(file) };
}
const refuseIfSuperseded = (file, what) => {
  const newer = newestLaterPeriod(file);
  if (newer) throw new Error(`This score is about an older period; a ${lapseReason(newer)} is open in this browser. ${what} on that score instead.`);
};

const nonEmpty = (v, name) => {
  if (typeof v !== 'string' || v.trim() === '') throw new Error(`${name} must be a non-empty string`);
  return v.trim();
};

// Uses the Admin page's per-ticker cache when it is fresh; otherwise fetches from FMP and
// refreshes that cache. A stale cache entry is used only when no API key is available.
async function loadRaw(ticker, apiKey) {
  const entry = loadAllCached([ticker])[ticker];
  if (entry && !isStale(entry)) return { raw: entry.raw, fetchedAt: entry.fetchedAt, source: 'cache' };
  const key = cleanKey(apiKey);
  if (key) {
    const saved = saveCached(ticker, await fetchRawCompanyData(ticker, key));
    return { raw: saved.raw, fetchedAt: saved.fetchedAt, source: 'fmp' };
  }
  if (entry) return { raw: entry.raw, fetchedAt: entry.fetchedAt, source: 'cache (stale)' };
  throw new Error(`No cached data for ${ticker} and no FMP API key to fetch it`);
}

const isSec = (file) => file.statementSource === 'SEC';
// Uploaded statements (Workstream 3 release 1): canonical statements like SEC's, always kept on the record.
export const isUpload = (file) => file?.statementSource === 'upload';
const isCanonical = (file) => isSec(file) || isUpload(file);
// The file's financials: canonical statements (SEC as fetched, or an upload as confirmed), or FMP raw data normalized,
// with the fetch time recorded in their sources.
const finOf = (file) => (isCanonical(file) ? structuredClone(resolveStatements(file)) : normalizeRaw(resolveRaw(file), { fetchedAt: file.dataFetchedAt ?? null }));

// Deterministic 53-bit hash (cyrb53) of the raw data, so a file can tell whether the cache still
// holds exactly the financials it was scored on.
// Exported for the one-time browser import (step 5): an imported record's data must match its fingerprint.
export { fingerprint as dataFingerprint };
// The data checks attached to statements (dataChecks, statements/verify/runtime.js) and the going-concern finding
// (goingConcern, statements/goingConcern.js) are readings of the filing, not the data: left out, so statements with or
// without them fingerprint the same (files from before them still verify). The non-scoring standard lines (extraLines: net
// PP&E, depreciation; prior: the prior year-end balance sheet; owner, 2026-10-20, brief 2.4) likewise, and the working-capital
// panel's earlier years (workingCapitalHistory; owner, 2026-10-26) and the tagged undrawn credit lines (creditLines; owner,
// 2026-10-26: a prompt, never scored).
function fingerprint(raw) {
  const str = JSON.stringify(raw, (k, v) => (k === 'dataChecks' || k === 'goingConcern' || k === 'airTraffic' || k === 'materialWeakness' || k === 'signals' || k === 'readingHints' || k === 'debtMaturities' || k === 'leases' || k === 'extraLines' || k === 'prior' || k === 'workingCapitalHistory' || k === 'creditLines' ? undefined : v));
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761); h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, '0');
}

// The raw financials this file was scored on: the FMP cache entry for its ticker, verified by
// fingerprint. Throws (never guesses) if the entry is gone or now holds different data.
// `file.raw` exists only on records whose data was provided directly and isn't in the cache,
// and on records written before this change.
function resolveRaw(file) {
  if (file.raw) return file.raw;
  const entry = loadAllCached([file.ticker])[file.ticker];
  if (!entry || !entry.raw) {
    throw new Error(`The financials for ${file.ticker} that score ${file.file_id} was computed on are no longer cached in ` +
      'this browser (the cache was cleared). Nothing was changed; score the company again.');
  }
  if (fingerprint(entry.raw) !== file.dataFingerprint) {
    throw new Error(`The cached financials for ${file.ticker} changed since score ${file.file_id} was opened ` +
      `(cache refreshed ${entry.fetchedAt}), so a score now would not be on the same data as this one. ` +
      'Nothing was changed; score the company again.');
  }
  return entry.raw;
}

// The SEC statements this file was scored on: the record's own copy, else the statements cache entry for its
// ticker, verified by fingerprint. Throws (never guesses) if the entry is gone or now holds different data.
function resolveStatements(file) {
  if (file.statements) return file.statements;
  const entry = loadCachedStatements(file.ticker);
  if (!entry?.statements) {
    throw new Error(`The statements for ${file.ticker} that score ${file.file_id} was computed on are no longer cached in ` +
      'this browser (the cache was cleared). Nothing was changed; score the company again.');
  }
  if (fingerprint(entry.statements) !== file.dataFingerprint) {
    throw new Error(`The cached statements for ${file.ticker} changed since score ${file.file_id} was opened ` +
      `(fetched again ${entry.fetchedAt}), so a score now would not be on the same data as this one. ` +
      'Nothing was changed; score the company again.');
  }
  return entry.statements;
}

// The data-source stamp a signed score carries (revision 14).
function dataSourceStamp(file, fin) {
  if (isUpload(file)) {
    return { source: 'upload', uploadId: file.upload?.uploadId ?? null, sha256: file.upload?.sha256 ?? null, templateVersion: file.upload?.templateVersion ?? null,
      periodEnd: fin.period?.end ?? null, basis: fin.upload?.basis ?? null, uploadedAt: file.upload?.uploadedAt ?? null };
  }
  if (isSec(file)) {
    return { source: 'SEC', form: fin.period?.form ?? null, accession: fin.period?.accession ?? null, periodEnd: fin.period?.end ?? null,
      filed: fin.period?.filed ?? null, fetchedAt: file.dataFetchedAt ?? null, ...(fin.sources?.identity ? { identity: fin.sources.identity.note } : {}) };
  }
  return { source: 'FMP', statementDate: fin.sources?.statements?.date ?? null, fetchedAt: file.dataFetchedAt ?? null };
}

// The financials this file was scored on (same lookup and checks as resolveRaw / resolveStatements).
export const getFinancials = (fileId) => finOf(loadFile(fileId));

function summarize(score) {
  const category = Object.fromEntries(CATEGORIES.flatMap((c) => c.ratios.map((k) => [k, c])));
  const tagFor = (k) => Object.keys(INPUT_RATIOS).find((input) => INPUT_RATIOS[input].includes(k)) ?? null;
  const drivers = categoriesOf(score).filter((c) => c.driver).map((c) => ({
    key: c.key, label: c.label, engineLabel: c.engineLabel, ...score.categories[c.key]
  }));
  const ratios = Object.entries(score.scores).map(([k, r]) => ({
    key: k,
    category: category[k]?.key ?? null,
    value: r.value,
    band: bandFor(k, r),
    points: r.score,
    maxPoints: r.maxPoints,
    tag: tagFor(k),
    state: r.state,                 // ok | derivable | defined zero | not applicable | missing
    ...(r.note ? { note: r.note } : {}),
    inputs: r.inputs                // [{ field, source }]
  }));
  ratios.push({
    key: 'scale', category: 'scale', value: score.scale.value, band: scaleBandLabel(score.scale),
    points: score.scale.score, maxPoints: score.scale.maxPoints, tag: null, missing: score.scale.missing,
    state: score.scale.missing ? 'missing' : 'ok', inputs: score.scale.inputs
  });
  return { drivers, ratios, coverage: score.coverage };
}

// What the "Your files" list shows without reading the financials again (records from revision 14 on; older
// records fall back to the ticker).
function displayOf(fin, sec) {
  const p = fin.profile || {};
  return sec
    ? { companyName: p.companyName ?? null, form: fin.period?.form ?? null, fiscalYear: fin.period?.fiscalYear ?? null,
        accession: fin.period?.accession ?? null, periodEnd: fin.period?.end ?? null, industry: p.industry ?? null, cik: p.cik ?? null,
        ...(p.subsector?.name ? { subsector: p.subsector.name } : {}) }   // Keen's sub-sector by name (owner, 2026-10-23)
    : { companyName: p.companyName ?? null, form: null, fiscalYear: fin.income?.fiscalYear ?? null,
        accession: null, periodEnd: fin.income?.date ?? null, industry: p.industry ?? null, ...(p.subsector?.name ? { subsector: p.subsector.name } : {}) };
}

// ---------- contract ----------

// open_file: score a company and start a file.
//   source 'sec' (default): SEC EDGAR statements through /api/statements (cached per ticker), or options.statements
//     (canonical statements already loaded, e.g. the Admin page's snapshot handoff; used as-is, kept on the record).
//   source 'fmp' (optional connector): FMP data from the per-ticker cache, else fetched with options.apiKey (scripts
//     and tests only: the app keeps no FMP key since 2026-10-20); options.raw is already-loaded FMP
//     data, used as-is with no cache lookup and no network call.
export async function openFile(ticker, { source = 'sec', apiKey = '', raw: provided = null, statements: givenStatements = null,
  fetchedAt: providedAt = null, fetchImpl } = {}) {
  const t = nonEmpty(ticker, 'ticker').toUpperCase();
  refusePrivate(t, 'scoring by ticker');   // a private company is opened from an upload (openUploadFile)
  if (!['sec', 'fmp'].includes(source)) throw new Error(`source must be 'sec' or 'fmp', got ${JSON.stringify(source)}`);
  evictForNewFile();   // first, so a full storage can't also block a cache write below
  if (source === 'sec') return openSecFile(t, { givenStatements, providedAt, fetchImpl });
  const { raw, fetchedAt, source: origin } = provided
    ? { raw: provided, fetchedAt: providedAt, source: 'provided' }
    : await loadRaw(t, apiKey);
  const normalized = normalizeRaw(raw, { fetchedAt: fetchedAt ?? null });
  const industry = industryOf(normalized.profile);
  const baseScore = calculateFullScore(normalized, industry);

  // Provided data (e.g. an Admin handoff) is normally the ticker's cache entry; only when it isn't
  // is a copy kept on the record, since sign() could not find it again otherwise.
  const dataFingerprint = fingerprint(raw);
  const cached = loadAllCached([t])[t];
  const inCache = !!cached && fingerprint(cached.raw) === dataFingerprint;

  const file = saveFile({
    file_id: newFileId(t),
    ticker: t,
    industry,
    statementSource: 'FMP',
    scoringRevision: SCORING_REVISION,
    display: displayOf(normalized, false),
    dataChecks: dataChecks(normalized),
    dataFingerprint,
    ...(inCache ? {} : { raw }),
    dataFetchedAt: fetchedAt ?? (inCache ? cached.fetchedAt : null),
    dataSource: origin,
    baseScore,
    createdAt: new Date().toISOString(),
    proposals: [],
    signedScore: null
  });
  lapseEarlierPeriods(t);
  return { file_id: file.file_id, score: baseScore, ...summarize(baseScore) };
}

async function openSecFile(t, { givenStatements, providedAt, fetchImpl }) {
  const { statements, fetchedAt, origin } = givenStatements
    ? { statements: givenStatements, fetchedAt: providedAt ?? givenStatements.fetchedAt ?? null, origin: 'provided' }
    : await loadStatements(t, { fetchImpl });
  const fin = structuredClone(statements);
  const industry = industryOf(fin.profile);
  const baseScore = calculateFullScore(fin, industry);
  const dataFingerprint = fingerprint(statements);
  const cached = loadCachedStatements(t);
  const inCache = !!cached && fingerprint(cached.statements) === dataFingerprint;
  const file = saveFile({
    file_id: newFileId(t),
    ticker: t,
    industry,
    statementSource: 'SEC',
    scoringRevision: SCORING_REVISION,
    display: displayOf(fin, true),
    dataChecks: statements.dataChecks ?? dataChecks(statements),
    goingConcern: statements.goingConcern ?? null,
    materialWeakness: statements.materialWeakness ?? null,
    signals: statements.signals ?? null,   // the Signals panel (SEC filings, never scored)
    dataFingerprint,
    ...(inCache ? {} : { statements }),
    dataFetchedAt: fetchedAt ?? null,
    dataSource: origin,
    baseScore,
    createdAt: new Date().toISOString(),
    proposals: [],
    signedScore: null
  });
  lapseEarlierPeriods(t);
  return { file_id: file.file_id, score: baseScore, ...summarize(baseScore) };
}

// open_upload_file: a private company's file from its confirmed upload (Workstream 3 release 1). company: { id, name },
// the organisation's own (the server picks or creates it); statements: the upload's canonical statements as scored by
// statements/upload-rules.js scoreUpload; upload: { uploadId, sha256, name, templateVersion, uploadedAt, by }.
// The file's ticker is PRIVATE:<id>; no SEC path ever runs on it. The statements stay on the record.
export function openUploadFile({ company, statements, upload } = {}) {
  const t = privateTicker(company?.id);
  const name = nonEmpty(company?.name, 'company name');
  if (statements?.source !== 'upload') throw new Error('openUploadFile takes statements from an upload');
  evictForNewFile();
  const st = structuredClone(statements);
  st.profile = { ...(st.profile || {}), companyName: name };
  const fin = structuredClone(st);
  const industry = industryOf(fin.profile);
  const baseScore = calculateFullScore(fin, industry);
  const file = saveFile({
    file_id: newFileId(t),
    ticker: t,
    privateCompany: { id: company.id, name },
    industry,
    statementSource: 'upload',
    scoringRevision: SCORING_REVISION,
    display: { ...displayOf(st, true), companyName: name, form: 'upload', cik: null, accession: null },
    dataChecks: st.dataChecks ?? dataChecks(st),
    goingConcern: null,
    materialWeakness: null,
    signals: null,
    dataFingerprint: fingerprint(st),
    statements: st,
    upload: { uploadId: upload?.uploadId ?? null, sha256: upload?.sha256 ?? null, name: upload?.name ?? null, templateVersion: upload?.templateVersion ?? null,
      uploadedAt: upload?.uploadedAt ?? null, by: upload?.by ?? null,
      // a document read by the any-format reader (build PR 5): the reading it was confirmed from, who uploaded it and
      // how they relate to the company, the answers, who confirmed it and every correction
      ...(upload?.kind === 'document' ? { kind: 'document', extractionId: upload.extractionId ?? null, reader: upload.reader ?? null, uploader: upload.uploader ?? null,
        documentSource: upload.documentSource ?? null, answers: upload.answers ?? null, confirmedBy: upload.confirmedBy ?? null, confirmedAt: upload.confirmedAt ?? null,
        corrections: upload.corrections ?? [], bulkConfirmed: upload.bulkConfirmed ?? 0 } : {}) },
    dataFetchedAt: upload?.uploadedAt ?? null,
    dataSource: 'upload',
    baseScore,
    createdAt: new Date().toISOString(),
    proposals: [],
    signedScore: null
  });
  lapseEarlierPeriods(t);
  return { file_id: file.file_id, score: baseScore, ...summarize(baseScore) };
}
// The organisation's private companies, from its files: [{ id, name, files, latestPeriodEnd }] (the newest name wins).
export function privateCompanies(records = allFiles()) {
  const by = new Map();
  for (const f of records) {
    const c = f.privateCompany;
    if (!c?.id) continue;
    const cur = by.get(c.id) ?? { id: c.id, name: c.name, files: 0, latestPeriodEnd: null, createdAt: '' };
    cur.files++;
    const pe = f.display?.periodEnd ?? null;
    if (pe && (!cur.latestPeriodEnd || pe > cur.latestPeriodEnd)) cur.latestPeriodEnd = pe;
    if ((f.createdAt || '') >= cur.createdAt) { cur.createdAt = f.createdAt || ''; cur.name = c.name; }
    by.set(c.id, cur);
  }
  return [...by.values()].map(({ createdAt: _c, ...c }) => c).sort((a, b) => a.name.localeCompare(b.name));
}

const restate = (file, proposal) =>
  scoreWithEbitdaOverride(finOf(file), proposal.value, file.industry, { cash: proposal.cash });

// ---------- data corrections ----------
// Accepted figure changes stack in decision order (`lockSeq`); the latest accepted value wins per field.
// `until`: only decisions up to that sequence number (the Signed score's set). Accepted with a changed value: the
// accepted figures (`decision.changed`) count, not the requested ones.
// The decision's nature of a payment default (credit-related or commercial dispute) goes onto the default it decides.
const withNature = (p, nature) => (!nature ? p : { ...p, items: (p.items || []).map((c) => (c.field === PAYMENT_FIELD && c.default ? { ...c, default: { ...c.default, nature } } : c)) });
const effective = (p) => withNature(p.decision?.changed ? { ...p, ...p.decision.changed } : p, p.decision?.defaultNature);
const hasPaymentDefault = (p) => (p.items || []).some((c) => c.field === PAYMENT_FIELD && c.default);
const acceptedOf = (file, inputs, until = Infinity) => file.proposals
  .filter((p) => requestState(p) === 'accepted' && inputs.includes(p.input ?? 'ebitda') && (p.lockSeq ?? 0) <= until)
  .sort((a, b) => (a.lockSeq ?? 0) - (b.lockSeq ?? 0))
  .map(effective);
const acceptedDataOf = (file, until) => acceptedOf(file, ['correction', 'additional'], until);
// revision 45: the accepted confirmations up to `until` (plus one being dry-run), as the engine reads them:
// { noBorrowings: { by, date } } (the person who confirmed and the date), or null
function confirmationsOf(file, until = Infinity, extra = null) {
  const out = {};
  for (const p of [...acceptedOf(file, ['confirmation'], until), ...(extra ? [extra] : [])]) {
    out[p.confirm] = { by: p.decision?.by ?? p.recordedBy?.name ?? p.requester?.name ?? null, date: String(p.decision?.at ?? p.proposedAt ?? today()).slice(0, 10) };
  }
  return Object.keys(out).length ? out : null;
}
const withConfirmations = (fin, conf) => (conf ? { ...fin, confirmations: conf } : fin);
const entriesOf = (p) => p.corrections ?? p.items ?? [];
// P7: an undrawn-credit-line fill-in carries its evidence and the 12-month commitment confirmation.
const evidenceOf = (c) => ('evidence' in c || 'committedBeyond12Months' in c
  ? { evidence: c.evidence, committedBeyond12Months: c.committedBeyond12Months } : {});
function correctionStack(file, extra = null, until = Infinity) {
  const byField = new Map();
  for (const p of [...acceptedDataOf(file, until), ...(extra ? [extra] : [])]) {
    for (const c of entriesOf(p)) if (!RULE_DATA_FIELDS.includes(c.field) && !STRUCTURED_DATA_FIELDS.includes(c.field)) byField.set(c.field, { field: c.field, value: c.corrected, ...evidenceOf(c) });
  }
  return [...byField.values()];
}
const correctWith = (file, corrections) =>
  scoreWithCorrections(finOf(file), corrections, file.industry);
// Accepted additional debt and 12-month obligations (up to `until`), plus those of an extra request being dry-run, in
// acceptance order; applied to the filed statements before the corrections (additionalDebt.js).
const debtEntries = (file, until = Infinity, extra = null) =>
  [...acceptedDataOf(file, until), ...(extra ? [extra] : [])].flatMap((p) => entriesOf(p).filter((c) => STRUCTURED_DATA_FIELDS.includes(c.field)));
// Accepted payment observations (up to `until`), plus those of an extra request being dry-run.
const paymentObservations = (file, until = Infinity, extra = null) =>
  [...acceptedDataOf(file, until), ...(extra ? [extra] : [])].flatMap((p) => entriesOf(p).filter((c) => c.field === PAYMENT_FIELD))
    .map(({ observedAt, dbt, tradeLines, source, level, default: d }) => ({ observedAt, dbt, tradeLines, source, level, default: d ?? null }));

// ---------- payment experience per company (V1 build step 4, 2026-10-15; docs/payment-experience-plan-2026-10.md) ----------
// The user's own payment experience with the company, kept per counterparty (the company's CIK; FMP files without one:
// the ticker), across files and periods, under `file.payments.v1:<key>`. Append-only versions: an edit or a removal
// adds a version, nothing is overwritten. One-step entry by the user (no request, no decision, no documents; an
// optional note). Rules 3 (additionalData.js): days beyond terms is a fact with no points; a credit-related default
// (90 or more days past due, or a default notice) caps the Adjusted and Signed scores as before, fading by age.
export const PAYMENTS_PREFIX = 'file.payments.v1:';
const keyOfCik = (cik, ticker) => (cik && /^\d+$/.test(String(cik)) && Number(cik) > 0 ? String(cik).padStart(10, '0') : `ticker:${ticker}`);
// From the record alone (the server picks the records to load with it): display.cik, else statements kept on the record.
export const counterpartyKeyOfRecord = (rec) => keyOfCik(rec.display?.cik ?? rec.statements?.profile?.cik ?? null, rec.ticker);
export function counterpartyKey(file) {
  let cik = file.display?.cik ?? file.statements?.profile?.cik ?? null;
  if (!cik && file.statementSource === 'SEC') { try { cik = finOf(file)?.profile?.cik ?? null; } catch { cik = null; } }
  return keyOfCik(cik, file.ticker);
}
export function loadPayments(key) {
  const text = store().getItem(PAYMENTS_PREFIX + key);
  return text ? JSON.parse(text) : { key, versions: [] };
}
function savePayments(rec) { store().setItem(PAYMENTS_PREFIX + rec.key, JSON.stringify(rec)); return rec; }
// The latest version of every entry (removed ones included, with state 'removed').
const latestVersions = (rec) => {
  const by = new Map();
  for (const v of rec.versions) if (!by.has(v.entry_id) || by.get(v.entry_id).version < v.version) by.set(v.entry_id, v);
  return [...by.values()];
};
const activePayments = (rec) => latestVersions(rec).filter((v) => v.state === 'active');
export const isPaymentDefault = (v) => v.creditorNotice === true || (typeof v.daysPastDue === 'number' && v.daysPastDue >= ADDITIONAL_DATA_RULES.paymentDefault.minDaysPastDue);
// A version as the engine's observation (own records).
const observationOf = (v) => ({ observedAt: v.observedAt, dbt: v.daysBeyondTerms ?? null, source: 'Your records', level: 'own-records',
  entry_id: v.entry_id, version: v.version,
  default: isPaymentDefault(v) || v.daysPastDue != null ? { daysPastDue: v.daysPastDue ?? null, amount: v.amountOverdue ?? null, creditorNotice: v.creditorNotice === true, nature: v.nature ?? null } : null });
const optNum = (v, what, { min = -Infinity, max = Infinity, int = false } = {}) => {
  if (v === undefined || v === null || v === '') return null;
  if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max || (int && !Number.isInteger(v))) throw new Error(`${what} must be a number${int ? ' of whole days' : ''} from ${min} to ${max}`);
  return v;
};
const isIsoDate = (d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`));
// One entry's fields, checked: refuses what could not count.
export function normalizePaymentEntry(e = {}) {
  if (!isIsoDate(e.observedAt)) throw new Error('date observed must be a date (YYYY-MM-DD)');
  if (e.observedAt > today()) throw new Error('date observed cannot be in the future');
  const v = {
    observedAt: e.observedAt,
    termsDays: optNum(e.termsDays, 'payment terms', { min: 0, max: 365, int: true }),
    daysBeyondTerms: optNum(e.daysBeyondTerms, 'days beyond terms', { min: -365, max: 3650, int: true }),
    daysPastDue: optNum(e.daysPastDue, 'days past due', { min: 0, max: 3650, int: true }),
    amountOverdue: optNum(e.amountOverdue, 'amount overdue', { min: 0 }),
    creditorNotice: e.creditorNotice === true,
    nature: null,
    curedAt: null,
    note: optionalText(e.note) ?? null
  };
  if (v.daysBeyondTerms == null && v.daysPastDue == null && !v.creditorNotice) throw new Error('enter days beyond terms, days past due, or a default notice');
  if (isPaymentDefault(v)) {
    if (!DEFAULT_NATURES.includes(e.nature)) throw new Error('a default (90 or more days past due, or a default notice) needs its nature: credit-related (unable or unwilling to pay) or a commercial dispute');
    v.nature = e.nature;
  } else if (e.nature != null && e.nature !== '') throw new Error('nature applies only to a default (90 or more days past due, or a default notice)');
  if (e.curedAt != null && e.curedAt !== '') {
    if (!isIsoDate(e.curedAt)) throw new Error('paid-in-full date must be a date (YYYY-MM-DD)');
    if (e.curedAt < v.observedAt) throw new Error('paid-in-full date cannot be before the date observed');
    if (e.curedAt > today()) throw new Error('paid-in-full date cannot be in the future');
    v.curedAt = e.curedAt;
  }
  return v;
}
const newEntryId = () => `pay_${globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : Math.random().toString(36).slice(2)}`;
function addPaymentVersion(file, version) {
  const rec = loadPayments(counterpartyKey(file));
  rec.versions.push(version);
  savePayments(rec);
  return version;
}
const companyOf = (file) => ({ ticker: file.ticker, companyName: file.display?.companyName ?? null });
// Every entry for the file's company, newest first, each with its versions (oldest first): { key, entries: [{ entry_id,
// current, versions }] }.
export function paymentHistory(fileId) {
  const file = loadFile(fileId);
  const rec = loadPayments(counterpartyKey(file));
  const entries = latestVersions(rec).map((cur) => ({ entry_id: cur.entry_id, current: cur,
    versions: rec.versions.filter((v) => v.entry_id === cur.entry_id).sort((a, b) => a.version - b.version) }))
    .sort((a, b) => b.current.observedAt.localeCompare(a.current.observedAt) || b.current.enteredAt.localeCompare(a.current.enteredAt));
  return { key: rec.key, entries };
}
// enterPayment / editPayment / removePayment: the signed-in user's own records (server: the account, never a typed name).
export function enterPayment(fileId, entry, { by, reason, documents } = {}) {
  const who = nonEmpty(by, 'by (your name)');
  const why = nonEmpty(reason, 'reason (a short text, required for every entry)');
  const file = loadFile(fileId);
  const v = normalizePaymentEntry(entry);
  const at = new Date().toISOString();
  return addPaymentVersion(file, { entry_id: newEntryId(), version: 1, state: 'active', ...v, ...companyOf(file), entryReason: why, enteredBy: who, enteredAt: at, documents: withDocuments([], documents, who, at) });
}
function currentVersion(file, entryId) {
  const cur = latestVersions(loadPayments(counterpartyKey(file))).find((v) => v.entry_id === entryId);
  if (!cur) throw new Error(`Unknown payment entry "${entryId}" for this company`);
  if (cur.state !== 'active') throw new Error(`Payment entry "${entryId}" was removed; enter it again instead`);
  return cur;
}
// An edit that raises the file's Adjusted score needs a one-line reason, as every other entry does (QA Q4).
// The edit keeps the documents of the version it replaces and adds any new ones.
export function editPayment(fileId, entryId, entry, { by, reason, documents } = {}) {
  const who = nonEmpty(by, 'by (your name)');
  const file = loadFile(fileId);
  const cur = currentVersion(file, entryId);
  const v = normalizePaymentEntry(entry);
  const { before, after } = previewPayment(fileId, entry, { entryId });
  const why = reasonFor(reason, before, after);
  const at = new Date().toISOString();
  return addPaymentVersion(file, { entry_id: entryId, version: cur.version + 1, state: 'active', ...v, ...companyOf(file), ...(why ? { editReason: why } : {}), enteredBy: who, enteredAt: at, documents: withDocuments(cur.documents, documents, who, at) });
}
// A removal can cite documents too (Workstream 4 step 4): removing a default raises the score, so without one it counts
// only up to the cap on undocumented uplift.
export function removePayment(fileId, entryId, { by, reason, documents } = {}) {
  const who = nonEmpty(by, 'by (your name)');
  const why = nonEmpty(reason, 'reason (one line, required to remove an entry)');
  const file = loadFile(fileId);
  const cur = currentVersion(file, entryId);
  const at = new Date().toISOString();
  return addPaymentVersion(file, { ...cur, version: cur.version + 1, state: 'removed', removedReason: why, enteredBy: who, enteredAt: at, documents: withDocuments(cur.documents, documents, who, at) });
}
// The counted versions: today's active entries, or (a signed score's recompute) the stored { entry_id, version } pairs.
function counterpartyVersions(file, set) {
  const rec = loadPayments(counterpartyKey(file));
  if (!set) return activePayments(rec);
  return set.map(({ entry_id, version }) => {
    const v = rec.versions.find((x) => x.entry_id === entry_id && x.version === version);
    if (!v) throw new Error(`The signed score's payment entry ${entry_id} (version ${version}) is missing from the company's records. Nothing was changed.`);
    return v;
  });
}
const versionSet = (versions) => versions.map((v) => ({ entry_id: v.entry_id, version: v.version }))
  .sort((a, b) => a.entry_id.localeCompare(b.entry_id) || a.version - b.version);
// What an entry (new, or an edit of entryId) would do to the Adjusted score: { before, after, isDefault, defaultCap }.
export function previewPayment(fileId, entry, { entryId = null } = {}) {
  const file = loadFile(fileId);
  const v = normalizePaymentEntry(entry);
  const cur = counterpartyVersions(file).filter((x) => x.entry_id !== entryId);
  const draft = { entry_id: entryId ?? 'preview', version: 0, state: 'active', ...v };
  const before = currentTotal(file);
  const dry = layered(file, { paymentVersions: [...cur, draft] });
  const prior = entryId ? loadPayments(counterpartyKey(file)).versions.filter((x) => x.entry_id === entryId).reduce((m, x) => Math.max(m, x.version), 0) : 0;
  const cap = capPreview(file, { kind: 'payment', version: { ...draft, version: prior + 1, enteredAt: new Date().toISOString() } });
  return { before, after: dry ? dry.after.total : before, isDefault: isPaymentDefault(v), defaultCap: dry?.additional?.defaultCap ?? null, cap };
}

// ---------- the layered Adjusted / Signed score ----------
// 1. Base: the filed statements with the accepted corrections and additional data applied (latest value per field, one
//    pass; classification gates re-derived from the corrected data), as scoreWithCorrections.
// 2. The latest accepted restatement on that base, as a one-time amount (gates frozen to the base's).
// A restatement accepted before a later correction carries over by its amount. Records before step 3 store only the
// absolute EBITDA (`value`); on a file with no corrections they are restated exactly as before, by value; with
// corrections their amount is value - filed EBITDA (the size of the item).
const acceptedRestatement = (file, until) => acceptedOf(file, ['ebitda'], until).at(-1) ?? null;
const restatementAmount = (file, p) => (typeof p.amount === 'number' ? p.amount : p.value - ebitdaOf(finOf(file)));
const correctedFinancials = (file, stack) => applyCorrections(finOf(file), stack).financials;

// opts.correction: an extra correction / additional-data request on top of the accepted ones (a dry run);
// opts.restatement: the restatement to use instead of the accepted one (undefined = the accepted one);
// opts.until: only decisions up to this sequence number.
// Returns { after, diff (vs the filed score), corrections: scoreWithCorrections record | null,
//           restatement: scoreWithEbitdaOverride record | null } or null when nothing applies.
function layered(file, opts = {}) {
  const core = layeredCore(file, opts);
  const own = opts.paymentVersions ?? counterpartyVersions(file, opts.paymentSet);
  const obs = [...paymentObservations(file, opts.until ?? Infinity, opts.correction), ...own.map(observationOf)];
  if (!obs.length) return core;
  // Step 4: rule-type additional data on top of the layers (or on the filed statements when nothing else is accepted).
  const filed = calculateFullScore(finOf(file), file.industry);
  const after = applyAdditionalData(core ? core.after : filed, obs, { asOf: opts.asOf ?? today() });
  return { corrections: null, restatement: null, ...core, after, diff: diffBreakdowns(filed, after), additional: after.ruleEffects.additionalData,
    ...(own.length ? { paymentEntries: versionSet(own) } : {}) };
}
// The floor for entries that add debt (2026-10-15): they can never raise the score. Adding debt together with an asset
// (factoring with recourse, other debt funding an asset) keeps the balance sheet in balance but can lift ratios by
// arithmetic: a current ratio below 1 rises when both sides grow, liabilities / assets above 1 falls. So the score is the
// lower of the score with those entries and the score without them (12-month obligations and a guarantee's maximum
// exposure stay in both). When the floor applies the result is the score without them, and the additional-debt record
// carries floor: { withDebt, withoutDebt }; the trace still lists the lines the entries change.
function layeredCore(file, opts = {}) {
  const debt = debtEntries(file, opts.until ?? Infinity, opts.correction);
  const full = layeredWith(file, opts, debt);
  if (!full || !debt.some(addsDebt)) return full;
  const rest = debt.filter((e) => !addsDebt(e));
  const without = layeredWith(file, opts, rest);
  const withoutAfter = without ? without.after : calculateFullScore(finOf(file), file.industry);
  if (withoutAfter.total >= full.after.total) return full;
  const filed = calculateFullScore(finOf(file), file.industry);
  return { corrections: null, restatement: null, ...(without || {}), after: withoutAfter, diff: diffBreakdowns(filed, withoutAfter),
    additionalDebt: { ...full.additionalDebt, floor: { withDebt: full.after.total, withoutDebt: withoutAfter.total } } };
}
function layeredWith(file, { correction = null, restatement, until = Infinity, confirmation = null } = {}, debt) {
  const stack = correctionStack(file, correction, until);
  const r = restatement === undefined ? acceptedRestatement(file, until) : restatement;
  // revision 45: accepted confirmations ride on the statements the engine reads (never on the Filed score)
  const conf = confirmationsOf(file, until, confirmation);
  // step 0 (V1 build step 3): additional debt and 12-month obligations change the statements first
  const D = debt.length ? applyAdditionalDebt(withConfirmations(finOf(file), conf), debt, { industry: file.industry }) : null;
  const base = D ? D.financials : withConfirmations(finOf(file), conf);
  const debtRec = D ? { entries: debt, lines: D.lines, guaranteeExposure: D.guaranteeExposure, obligations: D.obligations, rules: ADDITIONAL_DEBT_RULES.version,
    ...(D.ignored.length ? { ignored: D.ignored } : {}) } : null;
  const filedScore = () => calculateFullScore(finOf(file), file.industry);
  const withConf = (rec) => (conf ? { ...rec, diff: diffBreakdowns(filedScore(), rec.after), confirmations: conf } : rec);
  const withDebt = (rec) => withConf(D ? { ...rec, diff: diffBreakdowns(filedScore(), rec.after), additionalDebt: debtRec } : rec);
  const cRec = stack.length ? scoreWithCorrections(base, stack, file.industry) : null;
  if (!r) {
    if (cRec) return withDebt({ after: cRec.after, diff: cRec.diff, corrections: cRec, restatement: null });
    return D || conf ? withDebt({ after: calculateFullScore(structuredClone(base), file.industry), corrections: null, restatement: null }) : null;
  }
  let rRec;
  if (!cRec) {
    rRec = typeof r.amount === 'number'
      ? scoreWithEbitdaOverride(base, null, file.industry, { cash: r.cash, amount: r.amount })
      : (D || conf ? scoreWithEbitdaOverride(base, r.value, file.industry, { cash: r.cash }) : restate(file, r));
    return withDebt({ after: rRec.after, diff: rRec.diff, corrections: null, restatement: rRec });
  }
  rRec = scoreWithEbitdaOverride(applyCorrections(base, stack).financials, null, file.industry, { cash: r.cash, amount: restatementAmount(file, r) });
  return withDebt({ after: rRec.after, diff: diffBreakdowns(cRec.before, rRec.after), corrections: cRec, restatement: rRec });
}

// The score record over the accepted set (up to `until`): the shape a signed score has had since step 3.
function scoreRecord(file, until = Infinity, asOf = undefined, paymentSet = undefined, versionsAt = undefined) {
  let L = layered(file, { until, asOf, paymentSet });
  // Workstream 4 step 4: undocumented raising entries lift the score at most to the cap; shown, never silent
  const cap = undocumentedCapOf(file, { until, asOf, paymentSet, versionsAt });
  if (!L) {
    if (!cap.applied) return null;
    // nothing counts but an undocumented removal (a payment default removed): the Filed score, capped
    const filed = calculateFullScore(finOf(file), file.industry);
    L = { after: filed, diff: diffBreakdowns(filed, filed), corrections: null, restatement: null };
  }
  const after = cappedScore(L.after, cap);
  const data = acceptedDataOf(file, until);
  const r = acceptedRestatement(file, until);
  const changes = !!L.corrections || !!L.additional || !!L.additionalDebt;
  const onlyConfirmed = !changes && !L.restatement && !!L.confirmations;
  const kind = changes && L.restatement ? 'layered' : L.restatement ? 'restatement' : L.corrections ? 'correction' : onlyConfirmed ? 'confirmation' : 'additional';
  const conf = acceptedOf(file, ['confirmation'], until);
  return {
    scoringRevision: SCORING_REVISION,
    dataSource: dataSourceStamp(file, finOf(file)),
    kind,
    ...(L.additional ? { asOf: L.additional.asOf, additionalData: L.additional } : {}),
    ...(L.paymentEntries ? { paymentEntries: L.paymentEntries } : {}),   // the payment entry versions counted (step 4)
    ...(L.additionalDebt ? { additionalDebt: L.additionalDebt } : {}),
    ...(L.confirmations ? { confirmations: L.confirmations } : {}),   // revision 45: { noBorrowings: { by, date } }
    ...(L.corrections ? {
      proposal_ids: data.map((p) => p.proposal_id),
      corrections: L.corrections.corrections   // effective stack: { field, label, filing, corrected, delta }
    } : {}),
    ...(L.restatement ? {
      restatement_id: r.proposal_id,
      value: L.restatement.override.after,
      amount: L.restatement.restatement.delta,
      cash: r.cash,
      override: L.restatement.override,
      restatement: L.restatement.restatement,
      // a correction accepted after the restatement: the restatement carried over by its amount
      ...(L.corrections && data.some((c) => (c.lockSeq ?? 0) > (r.lockSeq ?? 0)) ? { carriedOver: true } : {})
    } : {}),
    layers: [...data, ...conf, ...(r ? [r] : [])].sort((a, b) => (a.lockSeq ?? 0) - (b.lockSeq ?? 0))
      .map((p) => ({ proposal_id: p.proposal_id, input: p.input ?? 'ebitda' })),
    governance: { rules: GOVERNANCE_RULES.version, undocumentedCap: cap },
    score: after,
    diff: cap.applied ? diffBreakdowns(calculateFullScore(finOf(file), file.industry), after) : L.diff
  };
}

// A Signed score with no accepted adjustments: the Filed score, reviewed and signed. `score` is recomputed from the
// statements (equal to the stored Filed score at the same revision), so a revision recompute can use it too.
function noAdjustmentsRecord(file) {
  const score = calculateFullScore(finOf(file), file.industry);
  return { scoringRevision: SCORING_REVISION, dataSource: dataSourceStamp(file, finOf(file)), kind: 'none', layers: [],
    score, diff: diffBreakdowns(score, score) };
}

// The Signed score's set: decisions up to `signedScore.seq`; records before this model: every locked proposal
// (the last lock re-signed them all), so the highest lockSeq among them.
function signedSeqOf(file) {
  const s = file.signedScore;
  if (!s) return null;
  if (typeof s.seq === 'number') return s.seq;
  return Math.max(0, ...file.proposals.filter((p) => p.locked).map((p) => p.lockSeq ?? 0));
}
// Who signed and when. Records before this model: the second signature on the proposal that locked last.
export function signatureOf(file) {
  const s = file.signedScore;
  if (!s) return null;
  if (s.signedBy) return { by: s.signedBy, at: s.signedAt, ...(s.signedByUserId ? { userId: s.signedByUserId } : {}), ...(s.kind === 'none' ? { none: true } : {}) };
  const p = file.proposals.find((q) => q.proposal_id === s.proposal_id);
  const last = p?.signatures?.at(-1);
  return { by: last?.party ?? null, at: s.lockedAt ?? last?.signedAt ?? null };
}
// "Changed since signed": the accepted set changed after the signature (an accept, or an accept with a change), which
// leaves the Signed score as it was until the user signs again. A rejection does not change the accepted set.
export function changedSinceSigned(file) {
  const seq = signedSeqOf(file);
  if (seq == null) return false;
  if (file.proposals.some((p) => requestState(p) === 'accepted' && (p.lockSeq ?? 0) > seq)) return true;
  // documents attached to or removed from the signed requests since (signatures from Workstream 4 step 4 on)
  if (file.signedScore.documentedRequests && JSON.stringify(documentedRequests(file, seq)) !== JSON.stringify(file.signedScore.documentedRequests)) return true;
  // payment entries for the company entered, edited or removed since the signature
  let now = [];
  try { now = versionSet(counterpartyVersions(file)); } catch { now = []; }
  return JSON.stringify(now) !== JSON.stringify(file.signedScore.paymentEntries ?? []);
}
// Requests recorded after the signature and still waiting: "N new requests since signed".
export function newRequestsSinceSigned(file) {
  const seq = signedSeqOf(file);
  if (seq == null) return 0;
  const at = signatureOf(file)?.at ?? '';
  return file.proposals.filter((p) => requestState(p) === 'requested'
    && (typeof p.status?.seq === 'number' ? p.status.seq > seq : (p.proposedAt ?? '') > at)).length;
}

// Every correctable input with its filing value and, if a correction is accepted, the corrected value.
export function correctableInputs(fileId) {
  const file = loadFile(fileId);
  const current = new Map(correctionStack(file).map((c) => [c.field, c.value]));
  return listCorrectableFields(finOf(file))
    .map((f) => ({ ...f, corrected: current.has(f.field) ? current.get(f.field) : null }));
}

// What a correction request would do on top of the accepted figure changes, without storing anything:
// the scoreWithCorrections record { before, after, diff, corrections, trace }.
export function previewCorrections(fileId, corrections) {
  const file = loadFile(fileId);
  const extra = { corrections: (corrections || []).map((c) => ({ field: c.field, corrected: c.value, ...evidenceOf(c) })) };
  const rec = correctWith(file, correctionStack(file, extra));
  const cap = capPreview(file, { kind: 'data', request: { input: 'correction', ...extra } });
  if (!acceptedRestatement(file)) return { ...rec, cap };
  const L = layered(file, { correction: extra });   // the accepted restatement carried over onto the corrected figures
  return { ...rec, after: L.after, diff: L.diff, restatementCarriedOver: true, cap };
}

// The full record (with the field-by-field trace) behind the accepted figure changes; recomputed on demand,
// fingerprint-checked, never stored. `signed`: the Signed score's set instead of everything accepted.
export function correctionDetail(fileId, { signed = true } = {}) {
  const file = loadFile(fileId);
  const until = signed ? signedSeqOf(file) : Infinity;
  if (signed && until == null) return null;
  const stack = correctionStack(file, null, until ?? Infinity);
  return stack.length ? correctWith(file, stack) : null;
}

// ---------- evidence documents (Workstream 4 step 3; docs/ws4-governance-step0-2026-10.md section 2) ----------
// A document cited by an entry: an uploaded document ({ kind: 'upload', evidence_id, sha256, name, mediaType, bytes,
// pageRef }) or a filing cited by its SEC accession number ({ kind: 'filing', accession, cik, pageRef, checkedAt }).
// The server builds them from its own records (evidence_documents; the filing checked with SEC) and never passes on
// what a browser sends; the contract checks their shape and keeps them with the entry. "Documented" means a document
// is attached and cited, not that Keen checked what it says. Nothing here changes a score (the cap on undocumented
// uplift is step 4). A removal on the organisation's request marks the document removed; the entry stays, visibly
// undocumented again when it has no other document.
export const MAX_DOCUMENTS_PER_ENTRY = 5;   // = EVIDENCE_RULES.maxPerEntry (server/evidence.js)
const HEX64 = /^[0-9a-f]{64}$/, ACCESSION = /^\d{10}-\d{2}-\d{6}$/;
const docKey = (d) => (d.kind === 'upload' ? `upload:${d.evidence_id}` : `filing:${d.accession}:${d.pageRef}`);
export function normalizeDocuments(list) {
  if (list == null) return [];
  if (!Array.isArray(list)) throw new Error('documents must be a list');
  return list.map((d) => {
    const pageRef = nonEmpty(d?.pageRef, 'the page (or sheet and cell) where the figure is');
    if (d?.kind === 'upload') {
      if (typeof d.evidence_id !== 'string' || !d.evidence_id || !HEX64.test(d.sha256 ?? '')) throw new Error('an uploaded document needs its id and SHA-256');
      return { kind: 'upload', evidence_id: d.evidence_id, sha256: d.sha256, name: nonEmpty(d.name, 'document name'), mediaType: nonEmpty(d.mediaType, 'media type'), bytes: d.bytes, pageRef };
    }
    if (d?.kind === 'filing') {
      if (!ACCESSION.test(d.accession ?? '')) throw new Error('a cited filing needs its SEC accession number');
      return { kind: 'filing', accession: d.accession, cik: d.cik ?? null, pageRef, checkedAt: d.checkedAt ?? null };
    }
    throw new Error(`a document is an upload or a cited filing, got ${JSON.stringify(d?.kind)}`);
  });
}
// The entry's documents with the new ones added (each once), stamped with who attached them and when.
function withDocuments(current, added, by, at) {
  const out = [...(current || [])];
  const have = new Set(out.map(docKey));
  for (const d of normalizeDocuments(added)) {
    if (have.has(docKey(d))) continue;
    have.add(docKey(d));
    out.push({ ...d, attachedBy: by, attachedAt: at });
  }
  if (out.filter((d) => !d.removed).length > MAX_DOCUMENTS_PER_ENTRY) throw new Error(`An entry can cite at most ${MAX_DOCUMENTS_PER_ENTRY} documents`);
  return out;
}
// An entry (a request or a payment version) is documented when it cites at least one document not removed.
export const isDocumented = (entry) => (entry?.documents || []).some((d) => !d.removed);
// Attach documents to an existing entry: a request on the file (requested or accepted), or the user's payment entry for
// the file's company (a new version with the same figures, as every payment change is).
export function attachDocuments(fileId, { requestId = null, entryId = null } = {}, documents, { by } = {}) {
  const who = nonEmpty(by, 'by (your name)');
  if (!documents?.length) throw new Error('attach at least one document');
  const file = loadFile(fileId);
  const at = new Date().toISOString();
  if (requestId) {
    const req = file.proposals.find((p) => p.proposal_id === requestId);
    if (!req) throw new Error(`Unknown request "${requestId}" on score ${fileId}`);
    const state = requestState(req);
    if (state !== 'requested' && state !== 'accepted') throw new Error(`Request ${requestId} is ${state}; documents are attached to a requested or accepted entry`);
    req.documents = withDocuments(req.documents, documents, who, at);
    saveFile(file);
    return req;
  }
  if (entryId) {
    const cur = currentVersion(file, entryId);
    return addPaymentVersion(file, { ...cur, version: cur.version + 1, documents: withDocuments(cur.documents, documents, who, at), documentsAdded: true, enteredBy: who, enteredAt: at });
  }
  throw new Error('say which entry: requestId or entryId');
}
// A removal on the organisation's request (the owner's script): every citation of the document on this file's requests,
// and on the current versions of the company's payment entries (a new version each), is marked removed. Returns the count.
export function markDocumentRemoved(fileId, evidenceId, { by, at = new Date().toISOString() } = {}) {
  const who = nonEmpty(by, 'by');
  const file = loadFile(fileId);
  let n = 0;
  const mark = (docs) => (docs || []).map((d) => (d.kind === 'upload' && d.evidence_id === evidenceId && !d.removed ? (n++, { ...d, removed: { at, by: who } }) : d));
  for (const p of file.proposals) if ((p.documents || []).some((d) => d.evidence_id === evidenceId && !d.removed)) p.documents = mark(p.documents);
  if (n) saveFile(file);
  for (const v of activePayments(loadPayments(counterpartyKey(file)))) {
    if (!(v.documents || []).some((d) => d.evidence_id === evidenceId && !d.removed)) continue;
    addPaymentVersion(file, { ...v, version: v.version + 1, documents: mark(v.documents), documentRemoved: true, enteredBy: who, enteredAt: at });
  }
  return n;
}

// ---------- the cap on undocumented uplift (Workstream 4 step 4; docs/ws4-cap-step4-2026-10.md) ----------
// Adjusted = min(S_all, cap(S_doc)) (src/lib/governance.js). Each entry is a slot with the states it could fall back to:
//   - an accepted correction / additional-data request: left out; a payment default decided as a dispute: decided as
//     credit-related instead (the dispute is what lifts the default's cap);
//   - the accepted restatement (the latest): the latest earlier accepted restatement that is documented, else none;
//   - a payment entry of the user's own records: its earlier figures since the last documented change (an edit or a
//     removal is a change; a version that only attaches or removes a document is not), or left out when no change of
//     it is documented. A change is documented when the entry cites a document attached at or after that change.
// A slot raises the score when one of its fallback states, alone on the full set, lowers the score (leave-one-out, so
// the order of entry does not matter and splitting an entry gains nothing). S_doc puts every undocumented raising slot
// in its lowest fallback state together. Lowering entries stay in both, so entering one never makes room.
const PAYMENT_FIGURES = ['state', 'observedAt', 'termsDays', 'daysBeyondTerms', 'daysPastDue', 'amountOverdue', 'creditorNotice', 'nature', 'curedAt'];
const sameFigures = (a, b) => PAYMENT_FIGURES.every((k) => (a[k] ?? null) === (b[k] ?? null));
const docsSince = (docs, at) => (docs || []).some((d) => !d.removed && (d.attachedAt ?? '') >= at);
// The figure changes of one payment entry up to its counted version, oldest first; documents from the counted version.
function paymentSlot(versions, current) {
  const own = versions.filter((v) => v.entry_id === current.entry_id && v.version <= current.version).sort((a, b) => a.version - b.version);
  const changes = [];
  for (const v of own) if (!changes.length || !sameFigures(changes.at(-1), v)) changes.push(v);
  const documented = changes.map((c) => docsSince(current.documents, c.enteredAt ?? ''));
  const last = documented.lastIndexOf(true);   // -1: no change documented
  if (last === changes.length - 1) return null;   // its latest change is documented: counted in full
  const states = changes.slice(Math.max(last, 0), -1).map((c) => (c.state === 'active' ? c : null));
  if (last < 0 && changes[0].state === 'active') states.unshift(null);   // never documented: also as if never entered
  return { kind: 'payment', id: current.entry_id, current: current.state === 'active' ? current : null, states: [...new Set(states)] };
}
// The payment entries counted: today's (active and removed), or for a signed set the stored versions plus the entries
// removed before the signature.
function paymentSlotsOf(file, paymentSet, versionsAt, nodocs = false) {
  const rec = loadPayments(counterpartyKey(file));
  const upTo = versionsAt ? rec.versions.filter((v) => (v.enteredAt ?? '') <= versionsAt) : rec.versions;
  const latest = latestVersions({ versions: upTo });
  const counted = paymentSet
    ? [...counterpartyVersions(file, paymentSet), ...latest.filter((v) => v.state === 'removed' && !paymentSet.some((p) => p.entry_id === v.entry_id))]
    : latest;
  return counted.map((v) => ({ v, slot: paymentSlot(rec.versions, nodocs ? { ...v, documents: [] } : v) }));
}
// opts: { until, asOf, paymentSet, versionsAt, draft: { kind: 'data' | 'restatement' | 'payment', request | version, documented },
//         ignoreDocuments (step 5: every raising entry, documented or not, for who may approve) }
function undocumentedCapOf(file, opts = {}) {
  const nodocs = !!opts.ignoreDocuments;
  const until = opts.until ?? Infinity, draft = opts.draft ?? null;
  const filedTotal = () => calculateFullScore(finOf(file), file.industry).total;
  const slots = [];
  // revision 45: a confirmation counts in full, never limited (owner, 2026-10-22)
  for (const p of file.proposals.filter((q) => requestState(q) === 'accepted' && !['ebitda', 'confirmation'].includes(q.input ?? 'ebitda') && (q.lockSeq ?? 0) <= until)) {
    if (!nodocs && isDocumented(p)) continue;
    const states = ['out', ...(effective(p).decision?.defaultNature === 'dispute' && hasPaymentDefault(effective(p)) ? ['credit'] : [])];
    slots.push({ kind: 'request', id: p.proposal_id, states });
  }
  const restatements = acceptedOf(file, ['ebitda'], until);
  let rCurrent = restatements.at(-1);
  if (draft?.kind === 'restatement') rCurrent = draft.request;
  const rDocumented = !nodocs && (draft?.kind === 'restatement' ? draft.documented : isDocumented(rCurrent));
  if (rCurrent && !rDocumented) {
    const earlier = nodocs ? null : (draft?.kind === 'restatement' ? restatements : restatements.slice(0, -1)).filter(isDocumented).at(-1) ?? null;
    slots.push({ kind: 'restatement', id: rCurrent.proposal_id ?? 'draft', states: [earlier] });   // the documented one counts in S_doc
  }
  const draftDispute = (draft?.request?.items || []).some((c) => c.field === PAYMENT_FIELD && c.default?.nature === 'dispute');
  if (draft?.kind === 'data' && !draft.documented) slots.push({ kind: 'draft', id: 'draft', states: ['out', ...(draftDispute ? ['credit'] : [])] });
  let pays = paymentSlotsOf(file, opts.paymentSet, opts.versionsAt, nodocs);
  if (draft?.kind === 'payment') {
    const d = draft.version;
    const rec = loadPayments(counterpartyKey(file));
    pays = pays.filter((x) => x.v.entry_id !== d.entry_id);
    const history = [...rec.versions.filter((v) => v.entry_id === d.entry_id), d];
    const slot = paymentSlot(history, draft.documented ? { ...d, documents: [{ attachedAt: d.enteredAt }] } : d);
    pays.push({ v: d, slot });
  }
  for (const { slot } of pays) if (slot) slots.push(slot);
  // the score with each slot in a chosen state (others as they are)
  const basePays = Object.fromEntries(pays.map(({ v }) => [v.entry_id, v.state === 'active' ? v : null]));
  const totalWith = (choice) => {
    const out = new Set(), credit = new Set();
    let restatement = draft?.kind === 'restatement' ? draft.request : undefined, withDraft = draft?.kind === 'data' ? draft.request : null;
    const payNow = { ...basePays };
    for (const [slot, state] of choice) {
      if (slot.kind === 'request') (state === 'credit' ? credit : out).add(slot.id);
      else if (slot.kind === 'restatement') restatement = state;
      else if (slot.kind === 'draft') withDraft = state === 'credit' ? withNature(draft.request, 'credit') : null;
      else payNow[slot.id] = state;
    }
    const view = out.size || credit.size ? { ...file, proposals: file.proposals.filter((p) => !out.has(p.proposal_id))
      .map((p) => (credit.has(p.proposal_id) ? { ...p, decision: { ...p.decision, defaultNature: 'credit' } } : p)) } : file;
    const L = layered(view, { until, asOf: opts.asOf, restatement, paymentVersions: Object.values(payNow).filter(Boolean),
      ...(withDraft ? { correction: withDraft } : {}) });
    return L ? L.after.total : filedTotal();
  };
  const sAll = totalWith([]);
  const raising = [];
  for (const slot of slots) {
    let best = null;
    for (const state of slot.states) {
      const t = totalWith([[slot, state]]);
      if (t < sAll && (best === null || t < best.total)) best = { state, total: t };
    }
    if (best) raising.push([slot, best.state]);
  }
  const sDoc = raising.length ? totalWith(raising) : sAll;
  const { adjusted, ceiling, applied } = capUndocumented(sAll, sDoc);
  return { rules: GOVERNANCE_RULES.version, withEntries: sAll, withoutUndocumented: sDoc, ceiling, adjusted, applied,
    undocumented: raising.map(([s]) => ({ kind: s.kind === 'draft' ? 'request' : s.kind, id: s.id })) };
}
// The capped score object: the full set's breakdown with the total limited, the cap in ruleEffects.
const cappedScore = (after, cap) => (!cap.applied ? after
  : { ...after, total: cap.adjusted, ruleEffects: { ...after.ruleEffects, undocumentedCap: { before: cap.withEntries, after: cap.adjusted, ceiling: cap.ceiling, withoutUndocumented: cap.withoutUndocumented } } });
// What the shown Adjusted score would be with a draft entry, undocumented and documented: { before, undocumented, documented }.
function capPreview(file, draft) {
  const now = undocumentedCapOf(file).adjusted;
  return { before: now, undocumented: undocumentedCapOf(file, { draft: { ...draft, documented: false } }).adjusted,
    documented: undocumentedCapOf(file, { draft: { ...draft, documented: true } }).adjusted };
}
// The Adjusted score as shown (capped), or the Filed score when nothing is accepted.
const shownTotal = (file) => undocumentedCapOf(file).adjusted;
export const shownScore = (fileId) => shownTotal(loadFile(fileId));
// The accepted requests that cite a document, at a point in time: kept with a Signed score, so attaching or removing
// a document after signing shows as "changed since signed".
const documentedRequests = (file, until = Infinity) => file.proposals
  .filter((p) => requestState(p) === 'accepted' && (p.lockSeq ?? 0) <= until && isDocumented(p)).map((p) => p.proposal_id).sort();

// ---------- requests ----------
// request: a requester (the customer, the customer's agent, or the user) asks for an adjustment. Never changes a score.
//   requester: { name, role: 'customer' | 'customer-agent' | 'user' }; evidence: { text, level } (EVIDENCE_LEVELS).
//   input 'ebitda':     { value | amount, cash, reason } - EBITDA restatement (one-time item removed), stored as a
//                       one-time `amount` on top of the accepted figure changes (with `value` and `baseEbitda`).
//   input 'correction': { corrections: [{ field, value }], reason } - the filing figures were wrong.
//   input 'additional': { items: [{ field, value, evidence, committedBeyond12Months: true }], reason } - figures the
//                       statements do not contain (undrawn committed credit lines).
// Dry-run here (on top of what is accepted) so a request that could never count is refused now.
//   recordedBy: { name, userId } - with accounts, the signed-in account that recorded the request (set by the server).
export function request(fileId, { input, value, amount, reason, note, requester, evidence, cash, corrections, items, recordedBy, documents, confirm } = {}) {
  if (!PROPOSABLE_INPUTS.includes(input)) {
    throw new Error(`Unsupported input ${JSON.stringify(input)}: only ${PROPOSABLE_INPUTS.map((i) => `"${i}"`).join(', ')} can be requested`);
  }
  refuseIfSuperseded(loadFile(fileId), 'Request changes');
  const who = requesterOf(requester);
  const ev = evidenceRecord(evidence);
  const rec = accountRecord(recordedBy);
  const before = currentTotal(loadFile(fileId));
  // revision 45: a confirmation (one click, no reason, no document); refused when there is nothing to confirm
  if (input === 'confirmation') {
    if (!CONFIRMATIONS.includes(confirm)) throw new Error(`confirm must be one of ${CONFIRMATIONS.join(', ')}`);
    const file = loadFile(fileId);
    if (confirmationsOf(file)?.[confirm]) throw new Error('Already confirmed');
    const now = layered(file)?.after ?? calculateFullScore(finOf(file), file.industry);
    if (confirm === 'noBorrowings' && !now.ruleEffects?.definedZeroDebt?.limited) throw new Error('Nothing to confirm: debt is not read as 0 while the company pays interest');
    const dry = layered(file, { confirmation: { confirm, decision: { by: who.name, at: new Date().toISOString() } } });
    return saveRequest(file, { input, confirm, effect: effectOf(before, dry.after.total, dry), ...rec }, who, ev, null, note, documents);
  }
  if (input === 'correction' || input === 'additional') {
    const list = input === 'correction' ? corrections : items;
    if (!Array.isArray(list) || list.length === 0) {
      throw new Error(input === 'correction' ? 'corrections must be a non-empty array of { field, value } (values in dollars)'
        : 'items must be a non-empty array of { field, value, evidence, committedBeyond12Months }');
    }
    if (input === 'correction') {
      const extra = list.find((c) => ADDITIONAL_DATA_FIELDS.includes(c?.field));
      if (extra) throw new Error(`${extra.field} is not in the statements: request it as additional data (input 'additional'), not as a correction`);
    } else {
      const other = list.find((c) => !ADDITIONAL_DATA_FIELDS.includes(c?.field));
      if (other) throw new Error(`${other?.field} is not additional data (allowed: ${ADDITIONAL_DATA_FIELDS.join(', ')}); a figure in the statements is corrected instead`);
    }
    const file = loadFile(fileId);
    const entries = dataEntries(file, list, ev.level);
    const dry = layered(file, { correction: { input, [input === 'additional' ? 'items' : 'corrections']: entries } });   // dry run with the rules too
    const after = dry ? dry.after.total : before;
    return saveRequest(file, { input, [input === 'additional' ? 'items' : 'corrections']: entries, effect: effectOf(before, after, dry, entryLines(file, entries)), ...rec }, who, ev, reasonFor(reason, before, after), note, documents);
  }
  const file = loadFile(fileId);
  const r = restatementFields(file, { value, amount, cash });
  const dry = layered(file, { restatement: r });   // dry run: throws, storing nothing, if this request could never count
  return saveRequest(file, { input, ...r, effect: effectOf(before, dry.after.total, dry), ...rec }, who, ev, reasonFor(reason, before, dry.after.total), note, documents);
}

export const REQUESTER_ROLES = ['customer', 'customer-agent', 'user'];
export const EVIDENCE_LEVELS = ['sec-filing', 'signed-document', 'third-party', 'customer-word'];
function requesterOf(r) {
  const name = nonEmpty(r?.name, 'requester name');
  if (!REQUESTER_ROLES.includes(r?.role)) throw new Error(`requester role must be one of ${REQUESTER_ROLES.join(', ')}`);
  return { name, role: r.role, ...(typeof r.userId === 'string' && r.userId ? { userId: r.userId } : {}) };
}
// The account behind a request, a decision or a signature (Workstream 4 step 1): with accounts the server sets it from
// the signed-in user; without accounts (local mode) there is none and the typed name stands alone.
function accountRecord(a) {
  if (!a) return {};
  const name = nonEmpty(a.name, 'recordedBy name');
  return { recordedBy: { name, ...(typeof a.userId === 'string' && a.userId ? { userId: a.userId } : {}) } };
}
const userIdOf = (id) => (typeof id === 'string' && id ? { byUserId: id } : {});
// Evidence is optional in V1 (2026-10-15): no document or evidence is required for any entry; a level and text are
// kept when given. Documents (Workstream 4 step 3) are in `documents` (normalizeDocuments below).
function evidenceRecord(e) {
  const level = e?.level ?? null;
  if (level !== null && level !== '' && !EVIDENCE_LEVELS.includes(level)) throw new Error(`evidence level must be one of ${EVIDENCE_LEVELS.join(', ')}`);
  const text = typeof e?.text === 'string' && e.text.trim() ? e.text.trim() : null;
  return { level: level || null, text };
}
const optionalText = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);
// Every entry needs a short typed reason (owner, 2026-10-22: users are responsible for what they enter; until then only
// an entry that raised the score needed one). Text, not a document; listed with the entry on the score.
function reasonFor(reason, before, after) {
  const why = optionalText(reason);
  if (!why) throw new Error(after > before ? `This entry raises the score from ${before} to ${after}: type a one-line reason` : 'Type a one-line reason for this entry');
  return why;
}
// The score this file shows now (the Adjusted score over the accepted set, else the Filed score): the "before" of a new entry.
const currentTotal = (file) => layered(file)?.after.total ?? file.baseScore.total;
// The score the file shows now (the Adjusted score, or the Filed score when nothing is accepted): the one baseline every
// entry preview compares against (QA Q7).
export const currentScore = (fileId) => currentTotal(loadFile(fileId));
// What a restatement would make the score, before it is entered (QA Q8): the same dry run as request(); stores nothing.
export function previewRestatement(fileId, { value, amount, cash } = {}) {
  const file = loadFile(fileId);
  const r = restatementFields(file, { value, amount, cash });
  const dry = layered(file, { restatement: r });
  return { before: currentTotal(file), after: dry.after.total, cap: capPreview(file, { kind: 'restatement', request: r }) };
}
// A restatement as stored: { amount, value (the resulting EBITDA on the current base), baseEbitda, cash }.
function restatementFields(file, { value, amount, cash }) {
  const byAmount = amount !== undefined && amount !== null;
  if (byAmount && (typeof amount !== 'number' || !Number.isFinite(amount))) throw new Error(`amount must be a finite number, got ${JSON.stringify(amount)}`);
  if (!byAmount && (typeof value !== 'number' || !Number.isFinite(value))) throw new Error(`value must be a finite number, got ${JSON.stringify(value)}`);
  if (typeof cash !== 'boolean') throw new Error('cash is required: true if the adjusted item was a cash cost, false if it was non-cash');
  const stack = correctionStack(file);
  const baseEbitda = ebitdaOf(stack.length ? correctedFinancials(file, stack) : finOf(file));
  if (baseEbitda === null) throw new Error('EBITDA restatement: EBITDA is missing (operating income or D&A is blank in the filing)');
  const delta = byAmount ? amount : value - baseEbitda;
  return { value: byAmount ? baseEbitda + amount : value, amount: delta, baseEbitda, cash };
}
// Correction / additional-data entries as stored (only the changed fields, never the financials): dry-run on top of
// what is accepted, and under the accepted restatement.
function dataEntries(file, list, level) {
  const rules = list.filter((c) => RULE_DATA_FIELDS.includes(c?.field));
  const structured = list.filter((c) => STRUCTURED_DATA_FIELDS.includes(c?.field)).map((c) => ({
    ...(c.field === DEBT_FIELD ? normalizeDebtItem(c) : normalizeObligationItem(c)), ...(optionalText(c.note) ? { note: optionalText(c.note) } : {}) }));
  const inputs = list.filter((c) => !RULE_DATA_FIELDS.includes(c?.field) && !STRUCTURED_DATA_FIELDS.includes(c?.field));
  const ruleEntries = rules.map((c) => paymentEntry(c, level));
  if (!inputs.length) return [...structured, ...ruleEntries];
  return [...inputEntries(file, inputs), ...structured, ...ruleEntries];
}
// A payment observation as stored: the evidence level of its request is the observation's level (the waterfall).
function paymentEntry(c, level) {
  const d = c.default ? { daysPastDue: c.default.daysPastDue ?? null, amount: c.default.amount ?? null, creditorNotice: !!c.default.creditorNotice } : null;
  const o = { observedAt: c.observedAt, dbt: c.dbt, tradeLines: c.tradeLines, source: typeof c.source === 'string' ? c.source.trim() : c.source, level, default: d };
  validatePaymentObservation(o);
  if (o.observedAt > today()) throw new Error('payment experience: observedAt is in the future');
  return { field: PAYMENT_FIELD, label: 'Trade payment experience', ...o };
}
function inputEntries(file, list) {
  const draft = { corrections: list.map((c) => ({ field: c?.field, corrected: c?.value, ...evidenceOf(c || {}) })) };
  const dry = correctWith(file, correctionStack(file, draft));   // throws, storing nothing, if it can't count
  if (acceptedRestatement(file)) layered(file, { correction: draft });
  return draft.corrections.map(({ field, corrected }) => {
    const c = dry.corrections.find((x) => x.field === field);
    return { field, label: c.label, filing: c.filing, corrected, ...(c.filledIn ? { filledIn: true } : {}),
      ...(c.evidence ? { evidence: c.evidence, committedBeyond12Months: c.committedBeyond12Months } : {}) };
  });
}
// What an entry does, recorded with it: the score before and after (the Adjusted score over the accepted set as it stood),
// and for additional debt the statement lines before and after.
const effectOf = (before, after, dry, lines = null) => ({ scoreBefore: before, scoreAfter: after, ...(lines?.length ? { lines } : {}) });
// The statement lines this entry alone changes: its debt entries applied on top of the accepted ones.
function entryLines(file, entries) {
  const mine = entries.filter((c) => STRUCTURED_DATA_FIELDS.includes(c.field));
  if (!mine.length) return [];
  const accepted = debtEntries(file);
  const base = accepted.length ? applyAdditionalDebt(finOf(file), accepted, { industry: file.industry }).financials : finOf(file);
  return applyAdditionalDebt(base, mine, { industry: file.industry }).lines;
}
// Revision 44 (owner, 2026-10-21): is an entry made from the leases flag left out on this file, because the lease line
// already counts as debt? The note shown on the entry (additionalDebt.js LEASE_ENTRY_IGNORED).
export function leaseEntryIgnoredOn(fileId, entry) {
  const file = loadFile(fileId);
  return leaseEntryIgnored(finOf(file), file.industry, entry) ? LEASE_ENTRY_IGNORED : null;
}
function saveRequest(file, body, requester, evidence, reason, note = null, documents = null) {
  const at = new Date().toISOString();
  const req = {
    proposal_id: `${file.file_id}/p${file.proposals.length + 1}`,
    ...body,
    reason,
    note: optionalText(note),
    documents: withDocuments([], documents, body.recordedBy?.name ?? requester.name, at),   // Workstream 4 step 3
    requester,
    party: requester.name,   // the name, as older records hold it
    evidence,
    proposedAt: new Date().toISOString(),
    status: { state: 'requested', seq: (file.lockSeq = (file.lockSeq ?? 0) + 1) }
  };
  file.proposals.push(req);
  saveFile(file);
  return req;
}

// previewEntry: what an additional-data entry would do, as a dry run (never stored): { before, after, lines, score }.
// Throws with the reason an entry can't count (the same checks as request).
export function previewEntry(fileId, { items } = {}) {
  const file = loadFile(fileId);
  if (!Array.isArray(items) || !items.length) throw new Error('items must be a non-empty array');
  const before = currentTotal(file);
  const entries = dataEntries(file, items, null);
  const draft = { input: 'additional', items: entries };
  const dry = layered(file, { correction: draft });
  return { before, after: dry ? dry.after.total : before, lines: entryLines(file, entries), score: dry?.after ?? null, ...(dry?.additionalDebt?.floor ? { floor: dry.additionalDebt.floor } : {}),
    cap: capPreview(file, { kind: 'data', request: draft }) };
}

// enter: the V1 single-user flow (2026-10-15). The signed-in user enters an item on their own file: it is recorded as
// requested and accepted by that user in one step (request + decide underneath, unchanged in the data model, for the
// customer and agent requests of later). The user then signs the score as before.
//   enter(fileId, { by, input, ...the request's fields, defaultNature? })
export function enter(fileId, { by, byUserId, defaultNature, ...args } = {}) {
  const who = nonEmpty(by, 'by (your name)');
  const req = request(fileId, { ...args, requester: { name: who, role: 'user', ...(byUserId ? { userId: byUserId } : {}) } });
  return decide(fileId, req.proposal_id, { decision: 'accept', by: who, byUserId, ...(defaultNature ? { defaultNature } : {}) });
}

// decide: the user accepts (optionally with a changed amount / value / figures) or rejects (reason required) a
// requested adjustment. Never signs; the Signed score stays as it was until the user signs again.
//   { decision: 'accept' | 'reject', by, reason, change }: change for a restatement { amount | value, cash? },
//   for a correction { corrections: [{ field, value }] }, for additional data { items: [...] }.
// A payment request with a default needs `defaultNature` on acceptance: 'credit' (unable or unwilling to pay: the
// default can cap the score) or 'dispute' (a commercial dispute: never caps; days beyond terms still count).
//   byUserId: with accounts, the signed-in account's id (set by the server), recorded with the decision.
export function decide(fileId, requestId, { decision, by, byUserId, reason, change, defaultNature, documents } = {}) {
  const who = nonEmpty(by, 'by (your name)');
  const file = loadFile(fileId);
  const req = file.proposals.find((p) => p.proposal_id === requestId);
  if (!req) throw new Error(`Unknown request "${requestId}" on score ${fileId}`);
  if (requestState(req) === 'requested' && lapseIfSuperseded(file)) saveFile(file);   // a newer period opened meanwhile
  const state = requestState(req);
  if (state !== 'requested') throw new Error(`Request ${requestId} is ${state}${req.status?.reason ? ` (${req.status.reason})` : ''}; only a requested adjustment can be decided`);
  refuseIfSuperseded(file, 'Decide requests');
  const at = new Date().toISOString();
  if (decision === 'reject') {
    const why = nonEmpty(reason, 'reason (required to reject)');
    file.lockSeq = (file.lockSeq ?? 0) + 1;
    req.status = { state: 'rejected', by: who, ...userIdOf(byUserId), at, reason: why, seq: file.lockSeq };
    return saveFile(file);
  }
  if (decision !== 'accept') throw new Error(`decision must be 'accept' or 'reject', got ${JSON.stringify(decision)}`);
  const input = req.input ?? 'ebitda';
  let changed = null;
  if (change) {
    if (input === 'ebitda') changed = restatementFields(file, { value: change.value, amount: change.amount, cash: change.cash ?? req.cash });
    else {
      const list = input === 'correction' ? change.corrections : change.items;
      if (!Array.isArray(list) || list.length === 0) throw new Error(`change.${input === 'correction' ? 'corrections' : 'items'} must be a non-empty array`);
      if (input === 'correction' && list.some((c) => ADDITIONAL_DATA_FIELDS.includes(c?.field))) throw new Error('a correction cannot include additional data');
      if (input === 'additional' && list.some((c) => !ADDITIONAL_DATA_FIELDS.includes(c?.field))) throw new Error('additional data can only change additional-data fields');
      changed = { [input === 'additional' ? 'items' : 'corrections']: dataEntries(file, list, req.evidence?.level ?? 'customer-word') };
    }
  }
  const base = changed ? { ...req, ...changed } : req;
  if (hasPaymentDefault(base) && !DEFAULT_NATURES.includes(defaultNature)) {
    throw new Error('This payment data reports a default: decide whether the non-payment is credit-related (unable or unwilling to pay) or a commercial dispute (defaultNature: \'credit\' or \'dispute\')');
  }
  const counted = withNature(base, hasPaymentDefault(base) ? defaultNature : null);
  // Everything that could stop it counting is checked before the decision is recorded (fingerprint included).
  if (input === 'confirmation') { if (change) throw new Error('a confirmation is accepted as it is'); }
  else layered(file, input === 'ebitda' ? { restatement: counted } : { correction: counted });
  if (documents?.length) req.documents = withDocuments(req.documents, documents, who, at);   // attached on acceptance
  file.lockSeq = (file.lockSeq ?? 0) + 1;
  req.lockSeq = file.lockSeq;
  req.status = { state: 'accepted', by: who, ...userIdOf(byUserId), at };
  req.decision = { by: who, ...userIdOf(byUserId), at, ...(changed ? { changed } : {}), ...(hasPaymentDefault(base) ? { defaultNature } : {}) };
  return saveFile(file);
}

// signScore: the user signs the Adjusted score (every accepted adjustment) with a name and date. One signature over
// the accepted set; it replaces any earlier Signed score. The financials are re-read and fingerprint-checked.
// With accounts the server passes the signed-in account's email as `by` and its id as `byUserId`.
export function signScore(fileId, by, { byUserId } = {}) {
  const who = nonEmpty(by, 'by (your name)');
  const file = loadFile(fileId);
  refuseIfSuperseded(file, 'Sign');
  // With nothing accepted, the signature is a recorded review: the Signed score equals the Filed score (kind 'none').
  const asOf = today();
  const record = scoreRecord(file, Infinity, asOf) ?? noAdjustmentsRecord(file);
  const at = new Date().toISOString();
  file.lockSeq = (file.lockSeq ?? 0) + 1;
  const last = acceptedOf(file, ['ebitda', 'correction', 'additional', 'confirmation']).at(-1);
  file.signedScore = {
    ...record,
    proposal_id: last?.proposal_id ?? null,
    input: last ? (last.input ?? 'ebitda') : null,
    signedBy: who,
    ...(typeof byUserId === 'string' && byUserId ? { signedByUserId: byUserId } : {}),
    signedAt: at,
    seq: file.lockSeq,
    lockedAt: at,
    asOf,                                              // the date the Signed score speaks for (fading by age)
    additionalDataRules: ADDITIONAL_DATA_RULES.version, // the additional-data rules it was signed under
    additionalDebtRules: ADDITIONAL_DEBT_RULES.version, // the additional-debt rules (V1 build step 3)
    governanceRules: GOVERNANCE_RULES.version,         // the cap on undocumented uplift (Workstream 4 step 4)
    documentedRequests: documentedRequests(file),      // which accepted requests cited a document when signed
    // the AI summary shown when it was signed (docs/ai-summary-plan-2026-10.md); never rewritten by a recompute
    ...(file.aiSummary?.state === 'shown' ? { aiSummaryRef: { generatedAt: file.aiSummary.generatedAt, inputHash: file.aiSummary.inputHash, model: file.aiSummary.model, promptVersion: file.aiSummary.promptVersion } } : {})
  };
  return saveFile(file);
}

// The Adjusted score: every accepted adjustment, layered; not signed. null when nothing is accepted.
// { total, score, diff (vs the filed score), record } (record: the signed-score shape, for the page).
// The entries behind the Adjusted score, as listed on the score (owner, 2026-10-22: users are responsible for what they
// enter): [{ kind, by, at, reason, documented, text }], the accepted entries and the company's active payment entries.
// text: "entered by {user}, {date}: {reason}; not documented" (or "documented" when a document is attached).
const ENTRY_KIND = { ebitda: 'EBITDA restatement', correction: 'Correction', additional: 'Additional data', confirmation: 'No borrowings' };
export function entriesOnScore(fileId) {
  const file = loadFile(fileId);
  const line = (kind, by, at, reason, documented) => ({ kind, by: by ?? null, at: at ?? null, reason: reason ?? null, documented,
    text: `${kind}: entered by ${by ?? 'unknown'}, ${String(at ?? '').slice(0, 10) || 'date unknown'}: ${reason ?? 'no reason recorded'}; ${documented ? 'documented' : 'not documented'}` });
  // revision 45: a confirmation reads "No borrowings: confirmed by {user}, {date}, not documented" (one click, no reason)
  const confirmed = (p) => { const by = p.decision?.by ?? p.recordedBy?.name ?? p.requester?.name ?? null, at = p.decision?.at ?? p.proposedAt ?? null;
    return { kind: ENTRY_KIND.confirmation, by, at, reason: null, documented: false, text: `${ENTRY_KIND.confirmation}: confirmed by ${by ?? 'unknown'}, ${String(at ?? '').slice(0, 10) || 'date unknown'}, not documented` }; };
  const out = file.proposals.filter((p) => requestState(p) === 'accepted')
    .map((p) => ((p.input ?? 'ebitda') === 'confirmation' ? confirmed(p) : line(ENTRY_KIND[p.input ?? 'ebitda'] ?? 'Entry', p.requester?.name, p.proposedAt, p.reason, isDocumented(p))));
  for (const v of latestVersions(loadPayments(counterpartyKey(file))).filter((x) => x.state === 'active')) {
    out.push(line('Payment experience', v.enteredBy, v.enteredAt, v.editReason ?? v.entryReason ?? null, isDocumented(v)));
  }
  return out;
}
export function adjustedScore(fileId, { asOf = today() } = {}) {
  const file = loadFile(fileId);
  const record = scoreRecord(file, Infinity, asOf);
  return record ? { total: record.score.total, score: record.score, diff: record.diff, record, signed: false, asOf } : null;
}

// What a requested adjustment would make the Adjusted score if it were accepted as requested (a dry run; never
// stored): { total, score, diff, restatementCarriedOver }.
// For payment data with a default, `defaultNature` says how it would be decided ('credit' by default: the stricter case).
export function ifAccepted(fileId, requestId, { defaultNature = 'credit' } = {}) {
  const file = loadFile(fileId);
  const found = file.proposals.find((q) => q.proposal_id === requestId);
  if (!found) throw new Error(`Unknown request "${requestId}" on score ${fileId}`);
  const p = hasPaymentDefault(found) ? withNature(found, defaultNature) : found;
  const isRestatement = (p.input ?? 'ebitda') === 'ebitda';
  const L = layered(file, isRestatement ? { restatement: p } : { correction: p });
  // the shown score if accepted as it stands (with its documents, or without): Workstream 4 step 4
  const capped = undocumentedCapOf(file, { draft: { kind: isRestatement ? 'restatement' : 'data', request: p, documented: isDocumented(found) } });
  return { total: L.after.total, score: L.after, diff: L.diff, restatementCarriedOver: !isRestatement && !!acceptedRestatement(file),
    cap: { before: shownTotal(file), after: capped.adjusted, applied: capped.applied, documented: isDocumented(found) } };
}

// null when nothing is signed; otherwise whether the signed score predates SCORING_REVISION.
// Stale: signed under an older scoring revision, or (rules 3, 2026-10-15) carrying a days-beyond-terms penalty from
// payment rules 1-2, which no longer take points. Either is recomputed only by one click (logged), never silently.
export function signedScoreStatus(file) {
  if (!file.signedScore) return null;
  const s = file.signedScore;
  const revision = s.scoringRevision ?? 1;
  const paymentRules = (s.additionalDataRules ?? 0) < ADDITIONAL_DATA_RULES.version && (s.additionalData?.payment?.points ?? 0) < 0;
  // Signed before the evidence rules (Workstream 4 step 4, decision 3): kept as signed, marked, the capped figure beside it
  const beforeEvidenceRules = s.kind !== 'none' && s.governanceRules == null;
  return { revision, current: SCORING_REVISION, stale: revision < SCORING_REVISION || paymentRules, ...(beforeEvidenceRules ? { beforeEvidenceRules: true } : {}),
    ...(paymentRules ? { paymentRules: { from: s.additionalDataRules ?? 1, to: ADDITIONAL_DATA_RULES.version, penalty: s.additionalData.payment.points } } : {}) };
}

// A Signed score from before the evidence rules (decision 3): the figure the cap would give over its signed set, shown
// beside it; null when the cap would not change it or the score is under the rules already.
export function signedCapView(fileId) {
  const file = loadFile(fileId);
  const s = file.signedScore;
  if (!s || !signedScoreStatus(file)?.beforeEvidenceRules) return null;
  const until = signedSeqOf(file);
  const cap = undocumentedCapOf(file, { until, asOf: s.asOf ?? undefined, paymentSet: s.paymentEntries ?? [], versionsAt: s.signedAt ?? s.lockedAt ?? undefined });
  return cap.adjusted < s.score.total ? { signed: s.score.total, capped: cap.adjusted, cap } : null;
}

// ---------- second-person approval (Workstream 4 step 5; docs/ws4-approval-step5-2026-10.md) ----------
// A Signed score raising the Filed score by GOVERNANCE_RULES.approval.upliftPoints or more, or into a higher label, needs
// a second person's approval (decision 4). Until approved its headline is the highest score that needs none, with the
// full figure beside it marked "not approved" (decision 5). Approvals are kept on the record (`approvals`, append-only
// through file_versions; each saved with its audit row in one file_commit()), each for one signature: a new signature or
// a recompute needs a new one. Who may approve: a member with approval rights (the server checks the account), never
// the signer and never anyone who entered or decided an entry that raises the signed score (leave-one-out over the
// signed set, documented or not). Requesters and Keen's admins have no approval right as such.
export const signatureKey = (s) => (s ? `${s.seq ?? 0}|${s.signedAt ?? s.lockedAt ?? ''}|${s.score?.total}|${(s.recomputations || []).length}` : null);
const sameAccount = (who, { userId, email }) => !!who && ((userId && who.userId === userId) || (email && typeof who.name === 'string' && who.name.toLowerCase() === email.toLowerCase()));
// The people behind the raising entries of the signed set: [{ name, userId }].
function raisingEntrants(file) {
  const s = file.signedScore;
  const until = signedSeqOf(file);
  const cap = undocumentedCapOf(file, { until, asOf: s.asOf ?? undefined, paymentSet: s.paymentEntries ?? [], versionsAt: s.signedAt ?? s.lockedAt ?? undefined, ignoreDocuments: true });
  const people = [];
  const versions = loadPayments(counterpartyKey(file)).versions;
  for (const { kind, id } of cap.undocumented) {
    if (kind === 'payment') { for (const v of versions.filter((x) => x.entry_id === id)) people.push({ name: v.enteredBy }); continue; }
    const p = file.proposals.find((q) => q.proposal_id === id);
    if (!p) continue;
    people.push({ name: p.requester?.name, userId: p.requester?.userId }, { name: p.recordedBy?.name, userId: p.recordedBy?.userId },
      { name: p.decision?.by, userId: p.decision?.byUserId }, { name: p.status?.by, userId: p.status?.byUserId });
  }
  return people.filter((x) => x.name || x.userId);
}
// null when the Signed score needs no approval; else { needed, state: 'awaiting' | 'approved' | 'rejected', headline,
// signed, filed, uplift, fromLabel, toLabel, decision (the approval or rejection of this signature) }.
export function approvalStatus(file) {
  const s = file?.signedScore;
  if (!s) return null;
  const signed = s.score.total, filed = file.baseScore.total;
  const need = approvalNeed(signed, filed);
  if (!need) return null;
  const decision = (file.approvals || []).filter((a) => a.signatureKey === signatureKey(s)).at(-1) ?? null;
  const state = decision?.decision === 'approve' ? 'approved' : decision?.decision === 'reject' ? 'rejected' : 'awaiting';
  return { needed: true, state, signed, filed, ...need, headline: state === 'approved' ? signed : need.headline, decision };
}
// Why this account may not approve the file's Signed score: [] when it may (the server checks approval rights).
export function approvalRefusals(file, account) {
  const s = file?.signedScore;
  if (!s) return ['there is no Signed score'];
  const out = [];
  if (sameAccount({ name: s.signedBy, userId: s.signedByUserId }, account)) out.push('you signed it');
  if (raisingEntrants(file).some((p) => sameAccount(p, account))) out.push('you entered or decided an entry that raises it');
  return out;
}
// Records an approval or a rejection (reason required) of the current Signed score by `by` ({ name, userId }).
export function decideApproval(fileId, { decision, reason, by, byUserId } = {}) {
  const who = nonEmpty(by, 'by');
  const file = loadFile(fileId);
  const st = approvalStatus(file);
  if (!st) throw new Error('This Signed score needs no approval');
  if (st.state !== 'awaiting') throw new Error(`This Signed score was already ${st.state === 'approved' ? 'approved' : 'not approved'}; a new signature needs a new approval`);
  if (decision !== 'approve' && decision !== 'reject') throw new Error(`decision must be 'approve' or 'reject', got ${JSON.stringify(decision)}`);
  const why = decision === 'reject' ? nonEmpty(reason, 'reason (required to not approve)') : optionalText(reason);
  const refusals = approvalRefusals(file, { userId: byUserId, email: who });
  if (refusals.length) throw new Error(`You cannot approve this Signed score: ${refusals.join('; ')}`);
  const s = file.signedScore;
  file.approvals = [...(file.approvals || []), { signatureKey: signatureKey(s), signed: s.score.total, decision, ...(why ? { reason: why } : {}), by: who, ...userIdOf(byUserId), at: new Date().toISOString() }];
  return saveFile(file);
}

// Recomputes a stale signed score with the current scoring logic: same financials (fingerprint
// checked), same signed EBITDA value, no re-signing needed (the parties signed the value, not the
// score). Logs { at, fromRevision, toRevision, previousTotal, newTotal } on the signed score.
// A no-op when the signed score is already current. Throws, changing nothing, if the financials
// can't be recovered unchanged.
export function recomputeSignedScore(fileId) {
  const file = loadFile(fileId);
  const status = signedScoreStatus(file);
  if (!status) throw new Error(`The score ${fileId} has no signed score to recompute`);
  if (!status.stale) return file;
  const signed = file.signedScore;
  const log = (newTotal) => [...(signed.recomputations || []), {
    at: new Date().toISOString(), fromRevision: status.revision, toRevision: SCORING_REVISION,
    previousTotal: signed.score.total, newTotal
  }];
  const missing = [...(signed.proposal_ids || []), ...(signed.restatement_id ? [signed.restatement_id] : []),
    ...(signed.kind === 'restatement' && !signed.restatement_id ? [signed.proposal_id] : [])]
    .filter((id) => !file.proposals.some((p) => p.proposal_id === id && requestState(p) === 'accepted'));
  if (missing.length) {
    throw new Error(`The signed score can't be recomputed: proposal(s) ${missing.join(', ')} are missing from the score\'s record. Nothing was changed.`);
  }
  const until = signedSeqOf(file);   // the signed set, not decisions made after the signature
  const r = acceptedRestatement(file, until);
  if (r && typeof r.cash !== 'boolean') {
    throw new Error(`Signed proposal ${r.proposal_id} predates the cash / non-cash field, so it can't be restated ` +
      'under the current logic without guessing. Nothing was changed; propose and sign it again, choosing cash or non-cash.');
  }
  // The as-of date the score was signed for (older signed scores: the signing date; they hold no payment data anyway).
  const asOf = signed.asOf ?? ((signed.signedAt ?? signed.lockedAt ?? '').slice(0, 10) || undefined);
  // the payment entry versions the signature counted (none before step 4)
  const fresh = scoreRecord(file, until, asOf, signed.paymentEntries ?? [], signed.signedAt ?? signed.lockedAt ?? undefined) ?? noAdjustmentsRecord(file);
  const keep = Object.fromEntries(['proposal_id', 'input', 'lockedAt', 'signedBy', 'signedByUserId', 'signedAt', 'seq', 'asOf', 'additionalDebtRules', 'aiSummaryRef'].filter((k) => k in signed).map((k) => [k, signed[k]]));
  // recomputed under the current payment rules (a rules-2 penalty is the reason a recompute can be needed)
  // the cap applies from the recompute on (decision 3, 2026-10-20)
  file.signedScore = { ...fresh, input: signed.input ?? 'ebitda', ...keep, additionalDataRules: ADDITIONAL_DATA_RULES.version,
    governanceRules: GOVERNANCE_RULES.version, documentedRequests: documentedRequests(file, until),
    recomputations: log(fresh.score.total).map((x, i, a) => (i === a.length - 1 && status.paymentRules ? { ...x, paymentRules: status.paymentRules } : x)) };
  return saveFile(file);
}

// The EBITDA a new restatement is requested on: the filed one, or the one after the accepted figure changes. { ebitda, corrected }.
export function restatementBase(fileId) {
  const file = loadFile(fileId);
  const stack = correctionStack(file);
  return { ebitda: ebitdaOf(stack.length ? correctedFinancials(file, stack) : finOf(file)), corrected: stack.length > 0 };
}

// The tax rate an EBITDA proposal on this file would use: { rate, source: 'filing' | 'filing (clamped)' | 'fallback' }.
export const restatementTaxRate = (fileId) => effectiveTaxRate(finOf(loadFile(fileId)).income);

// Exposed for tests / future UI: the base score recomputed from the stored raw financials.
export const rescoreBase = (fileId) => { const f = loadFile(fileId); return calculateFullScore(finOf(f), f.industry); };

// ---------- the "Your files" list (browser-local, like everything above) ----------

// Every file record in this browser, newest first, as a summary: { file_id, ticker, createdAt, statementSource,
// display (null on records before revision 14), scoringRevision (the filed score's; null before 14), industry,
// filedTotal, pointsWithInput, signed: { total, kind, revision, stale } | null, lockedProposals, openProposals }.
export function listFiles() {
  const files = allFiles();
  return files
    .filter((f) => f.baseScore)
    .map((f) => {
      const status = signedScoreStatus(f);
      return {
        file_id: f.file_id,
        ticker: f.ticker,
        createdAt: f.createdAt || null,
        statementSource: f.statementSource || 'FMP',
        ...(f.privateCompany ? { privateCompany: f.privateCompany } : {}),
        display: f.display || null,
        // Keen's sub-sector by name (owner, 2026-10-23): kept in the display summary (statements are not kept when cached)
        // (a record from before it: the sub-sector its score recorded, where it did; else the stored industry label)
        subsector: f.display?.subsector ?? f.statements?.profile?.subsector?.name
          ?? SUBSECTORS[f.baseScore.bandSubsector ?? f.baseScore.pointsSubsector ?? f.baseScore.ruleEffects?.industryRisk?.subsector]?.name ?? null,
        scoringRevision: f.scoringRevision ?? null,
        industry: f.baseScore.detectedIndustry ?? f.industry ?? null,
        filedTotal: f.baseScore.total,
        pointsWithInput: f.baseScore.coverage?.pointsWithInput ?? null,
        signed: f.signedScore ? { total: f.signedScore.score.total, kind: f.signedScore.kind, revision: status.revision, stale: status.stale, ...(() => { const g = signatureOf(f); return { by: g?.by ?? null, at: g?.at ?? null }; })(),
          ...(() => { const a = approvalStatus(f); return a ? { approval: { state: a.state, headline: a.headline } } : {}; })() } : null,
        lockedProposals: (f.proposals || []).filter((p) => requestState(p) === 'accepted').length,
        openProposals: (f.proposals || []).filter((p) => requestState(p) === 'requested').length,
        changedSinceSigned: changedSinceSigned(f),
        newRequestsSinceSigned: newRequestsSinceSigned(f),
        periodEnd: periodEndOf(f),
        supersededBy: newestLaterPeriod(f, files)?.file_id ?? null
      };
    })
    .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || '') || b.file_id.localeCompare(a.file_id));
}

// Removes one file record from this browser. Returns true if it existed. (The page confirms first.)
export function deleteFile(fileId) {
  const key = FILE_PREFIX + fileId;
  const existed = store().getItem(key) != null;
  store().removeItem(key);
  return existed;
}
