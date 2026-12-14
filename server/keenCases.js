// Keen API v1: cases and adjustments (owner's draft contract, 2026-12-13; docs/keen-api-2026-11.md, "Cases and
// adjustments"). A credit-analyst agent opens a case on a company's statements, proposes adjustments with a reason and
// evidence, records who accepted or rejected each, and rescores.
//   POST /api/v1/cases                                       open a case: { company, statements, opened_by, debt? } -> 201 Case
//   GET  /api/v1/cases/{id}                                  the case
//   POST /api/v1/cases/{id}/adjustments                      propose: { type, deltas, reason, evidence, proposed_by } -> 201
//   POST /api/v1/cases/{id}/adjustments/{adj}/decision       { decision: accept | reject | withdraw, by, reason }
//   POST /api/v1/cases/{id}/preview                          { adjustment_ids } -> ScoreResult, nothing saved
//   POST /api/v1/cases/{id}/rescore                          filed + accepted -> { original, adjusted, applied }, saved
//
// Principles (the contract's): the filed statements never change (a case keeps them as sent; adjustments are separate
// records); two scores, always (the original, as filed, and the current, after the last rescore); every adjustment has a
// reason and evidence (document, page, quote) or is refused; every decision records who made it (party and actor).
//
// How an adjustment is scored: its deltas are added to the filed statement lines, each delta also moves the totals that
// contain its line (DELTA_TREE: cash moves total current assets and total assets; short-term borrowings move short-term
// debt, total debt, total current liabilities and total liabilities; an operating cost moves operating income, income
// before tax and net income), and the result is scored on the upload path (server/keenApi.js evaluateStatements), as
// POST /api/v1/score scores statements. No score rule changes: the engine sees ordinary statements. A balance-sheet
// adjustment must balance on its own (assets move as liabilities and equity do), or it is refused with the gap.
// Every score of a case is read on the date the case was opened, so time passing never moves a case's scores.
//
// Storage: an append-only event log per case (api_case_events, migration 20261214120000_api_cases.sql), scoped to the
// API key that opened the case (a hash of the key, never the key); the case is the replay of its events.
// Off unless KEEN_API_CASES=on.
import { createHash, randomUUID } from 'node:crypto';
import { apiKeys, keyMatches, createRateLimiter, evaluateStatements, uploadBody } from './keenApi.js';
import { TEMPLATE_LINES, STATUS, VALUE_STATUSES, PRIOR_BALANCE_KEYS, HISTORY_KEYS } from '../statements/upload-template.js';

export const CASE_LIMITS = Object.freeze({
  maxStatementsBytes: 300_000, maxDeltas: 50, maxEvidence: 20, maxText: 2000, maxQuote: 2000,
  maxAdjustments: 200, maxEvents: 1000, balanceTolerance: 0.5   // statement units: half a printed unit
});
const JSON_HEADERS = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
const PARTIES = ['supplier', 'buyer', 'carrier'];
const ACTORS = ['agent', 'person'];
const DECISIONS = { accept: 'accepted', reject: 'rejected', withdraw: 'withdrawn' };
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const str = (v, max = CASE_LIMITS.maxText) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export const casesOn = (env = process.env) => String(env.KEEN_API_CASES ?? '').trim().toLowerCase() === 'on';
export const tenantOf = (key) => createHash('sha256').update(`keen-cases:${key}`).digest('hex');

// The totals each line sits in. `into`: the line's parent in the statement's sum tree (followed upward, sign applied at
// each step); `also`: totals that hold the line without being its parent (moved once, not followed further), so a total
// is never moved twice. A delta on a line in TOTALS_ONLY is refused: change a component instead.
export const DELTA_TREE = Object.freeze({
  'income.revenue': { into: [['income.operatingIncome', 1]], also: [['income.grossProfit', 1]] },
  'income.costOfRevenue': { into: [['income.operatingIncome', -1]], also: [['income.grossProfit', -1]] },
  'income.operatingIncome': { into: [['income.incomeBeforeTax', 1]] },
  'income.interestExpense': { into: [['income.incomeBeforeTax', -1]] },
  'income.incomeBeforeTax': { into: [['income.netIncome', 1]] },
  'income.incomeTaxExpense': { into: [['income.netIncome', -1]] },
  'income.equityMethodIncome': { into: [['income.netIncome', 1]] },
  'income.discontinuedOperations': { into: [['income.netIncome', 1]] },
  'income.netIncome': {},
  'income.netIncomeToNoncontrolling': {},
  'balance.cashAndCashEquivalents': { into: [['balance.totalCurrentAssets', 1]], also: [['balance.cashAndShortTermInvestments', 1]] },
  'balance.shortTermInvestments': { into: [['balance.totalCurrentAssets', 1]], also: [['balance.cashAndShortTermInvestments', 1]] },
  'balance.netReceivables': { into: [['balance.totalCurrentAssets', 1]] },
  'balance.inventory': { into: [['balance.totalCurrentAssets', 1]] },
  'balance.totalCurrentAssets': { into: [['balance.totalAssets', 1]] },
  'fixedAssets.propertyPlantEquipmentNet': { into: [['balance.totalAssets', 1]] },
  'balance.totalAssets': {},
  'balance.accountPayables': { into: [['balance.totalCurrentLiabilities', 1]] },
  'balance.shortTermBorrowings': { into: [['balance.totalCurrentLiabilities', 1]], also: [['balance.shortTermDebt', 1], ['balance.totalDebt', 1]] },
  'balance.currentPortionOfLongTermDebt': { into: [['balance.totalCurrentLiabilities', 1]], also: [['balance.shortTermDebt', 1], ['balance.totalDebt', 1]] },
  'balance.currentFinanceLeaseLiabilities': { into: [['balance.totalCurrentLiabilities', 1]], also: [['balance.shortTermDebt', 1], ['balance.totalDebt', 1]] },
  'balance.operatingLeaseLiabilitiesCurrent': { into: [['balance.totalCurrentLiabilities', 1]], also: [['balance.operatingLeaseLiabilities', 1]] },
  'balance.totalCurrentLiabilities': { into: [['balance.totalLiabilities', 1]] },
  'balance.longTermDebt': { into: [['balance.totalLiabilities', 1]], also: [['balance.totalDebt', 1]] },
  'balance.operatingLeaseLiabilities': { into: [['balance.totalLiabilities', 1]] },   // a delta here is the non-current part
  'balance.totalLiabilities': { into: [['balance.totalLiabilitiesAndEquity', 1]] },
  'balance.retainedEarnings': { into: [['balance.totalStockholdersEquity', 1]] },
  'balance.totalStockholdersEquity': { into: [['balance.totalEquity', 1]] },
  'balance.noncontrollingInterest': { into: [['balance.totalEquity', 1]] },
  'balance.totalEquity': { into: [['balance.totalLiabilitiesAndEquity', 1]] },
  'balance.temporaryEquity': { into: [['balance.totalLiabilitiesAndEquity', 1]] },
  'cashFlow.operatingCashFlow': { also: [['cashFlow.freeCashFlow', 1]] },
  'cashFlow.capitalExpenditure': { also: [['cashFlow.freeCashFlow', -1]] },   // entered as a positive outflow
  'cashFlow.depreciationAndAmortization': {},
  'cashFlow.netDividendsPaid': {}
});
// Totals Keen computes or only checks: adjust a component instead (e.g. short-term debt -> short-term borrowings).
export const TOTALS_ONLY = Object.freeze({
  'income.grossProfit': 'income.revenue or income.costOfRevenue',
  'balance.cashAndShortTermInvestments': 'balance.cashAndCashEquivalents or balance.shortTermInvestments',
  'balance.shortTermDebt': 'balance.shortTermBorrowings, balance.currentPortionOfLongTermDebt or balance.currentFinanceLeaseLiabilities',
  'balance.totalDebt': 'a short-term debt line or balance.longTermDebt',
  'balance.totalLiabilitiesAndEquity': 'a liability or equity line',
  'cashFlow.freeCashFlow': 'cashFlow.operatingCashFlow or cashFlow.capitalExpenditure'
});
const PRIOR_LINES = new Set([...PRIOR_BALANCE_KEYS, ...Object.values(HISTORY_KEYS)]);
const ASSETS = 'balance.totalAssets', CLAIMS = 'balance.totalLiabilitiesAndEquity';

// A delta on a line -> every line it moves, { line: amount } (the line itself, its parents up the tree, the `also` totals).
export function spread(line, delta) {
  const out = {};
  const add = (k, v) => { out[k] = (out[k] ?? 0) + v; };
  add(line, delta);
  for (const [k, s] of DELTA_TREE[line]?.also ?? []) add(k, s * delta);
  let level = [[line, delta]];
  while (level.length) {
    const next = [];
    for (const [k, d] of level) for (const [p, s] of DELTA_TREE[k]?.into ?? []) {
      add(p, s * d);
      for (const [a, t] of DELTA_TREE[p]?.also ?? []) add(a, t * s * d);
      next.push([p, s * d]);
    }
    level = next;
  }
  return out;
}

// The deltas of one or more adjustments -> { current: { line: amount }, prior: {...} }, every moved line summed.
export function movesOf(deltas) {
  const out = { current: {}, prior: {} };
  for (const d of deltas) for (const [k, v] of Object.entries(spread(d.line, d.delta))) out[d.period][k] = (out[d.period][k] ?? 0) + v;
  return out;
}

// The balance sheet's gap a set of deltas leaves, per period: the move in total assets less the move in total liabilities
// and equity (0 when the adjustment balances).
export function balanceGaps(deltas) {
  const m = movesOf(deltas);
  return { current: (m.current[ASSETS] ?? 0) - (m.current[CLAIMS] ?? 0), prior: (m.prior[ASSETS] ?? 0) - (m.prior[CLAIMS] ?? 0) };
}

// The filed statements with the deltas applied (a copy; the filed statements never change). A moved line that holds a
// value takes the moved value; a line the company has none of (status none) starts from 0 and is marked derived; a blank
// total Keen computes stays blank (it is computed from the moved lines). -> { statements } | { error }
export function applyDeltas(statements, deltas) {
  const st = structuredClone(statements);
  const m = movesOf(deltas);
  for (const d of deltas) {
    const cell = st[d.period]?.[d.line];
    if (!cell) return { error: `${d.line} is not in the ${d.period} column of the statements` };
    if (!VALUE_STATUSES.includes(cell.status) && cell.status !== STATUS.none) return { error: `${d.line} (${d.period}) is not provided in the filed statements, so it cannot be adjusted; add the line to the statements or adjust another line` };
  }
  for (const period of ['current', 'prior']) for (const [line, amount] of Object.entries(m[period])) {
    const cell = st[period]?.[line];
    if (!cell || Math.abs(amount) < 1e-12) continue;
    if (VALUE_STATUSES.includes(cell.status) && isNum(cell.value)) st[period][line] = { ...cell, value: cell.value + amount };
    else if (cell.status === STATUS.none && deltas.some((d) => d.period === period && d.line === line)) st[period][line] = { value: amount, status: STATUS.derived };
  }
  return { statements: st };
}

// ---- validation ----
const fail = (status, error, message, extra = {}) => ({ status, headers: JSON_HEADERS, body: { error, ...(message ? { message } : {}), ...extra } });
const bad = (message, extra) => fail(400, 'invalid_input', message, extra);

function actorOf(v, what) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return { error: `${what}: { party, actor, name? } required` };
  if (!PARTIES.includes(v.party)) return { error: `${what}.party: one of ${PARTIES.join(', ')}` };
  if (!ACTORS.includes(v.actor)) return { error: `${what}.actor: one of ${ACTORS.join(', ')}` };
  return { actor: { party: v.party, actor: v.actor, ...(str(v.name, 200) ? { name: str(v.name, 200) } : {}) } };
}

function evidenceOf(list) {
  if (!Array.isArray(list) || !list.length) return { error: 'evidence: at least one { doc, page, quote } required' };
  if (list.length > CASE_LIMITS.maxEvidence) return { error: `evidence: at most ${CASE_LIMITS.maxEvidence} items` };
  const out = [];
  for (const [i, e] of list.entries()) {
    const doc = str(e?.doc, 500), quote = str(e?.quote, CASE_LIMITS.maxQuote);
    if (!doc || !quote || !Number.isInteger(e?.page) || e.page < 1) return { error: `evidence[${i}]: doc, a page number of 1 or more and a quote are required` };
    out.push({ doc, page: e.page, quote });
  }
  return { evidence: out };
}

function deltasOf(list) {
  if (!Array.isArray(list) || !list.length) return { error: 'deltas: at least one { line, period, delta } required' };
  if (list.length > CASE_LIMITS.maxDeltas) return { error: `deltas: at most ${CASE_LIMITS.maxDeltas}` };
  const out = [];
  for (const [i, d] of list.entries()) {
    const line = d?.line, period = d?.period ?? 'current';
    if (TOTALS_ONLY[line]) return { error: `deltas[${i}]: ${line} is a total; adjust ${TOTALS_ONLY[line]}` };
    if (!(line in DELTA_TREE)) return { error: `deltas[${i}]: ${line} is not an adjustable statement line (see GET /api/v1/template)` };
    if (period !== 'current' && period !== 'prior') return { error: `deltas[${i}].period: current or prior` };
    if (period === 'prior' && !PRIOR_LINES.has(line)) return { error: `deltas[${i}]: ${line} has no prior-year value in the statements` };
    if (!isNum(d.delta) || d.delta === 0) return { error: `deltas[${i}].delta: a number other than 0, in the statements' units` };
    out.push({ line, period, delta: d.delta });
  }
  return { deltas: out };
}

// debt: { dueWithin12m?, dueWithin24m?, undrawnCommittedFacilities?, covenantBreach? }, each { value, source, expires? };
// value null means not disclosed. Recorded on the case and returned; not scored (counting a facility in the score is the
// Adjustments tab's committed-lines entry, an owner's decision for the API).
function debtOf(v) {
  if (v == null) return { debt: null };
  if (typeof v !== 'object' || Array.isArray(v)) return { error: 'debt: an object' };
  const out = {};
  for (const k of ['dueWithin12m', 'dueWithin24m', 'undrawnCommittedFacilities', 'covenantBreach']) {
    const f = v[k];
    if (f == null) continue;
    if (typeof f !== 'object' || !('value' in f)) return { error: `debt.${k}: { value, source }` };
    const ok = k === 'covenantBreach' ? (f.value === null || typeof f.value === 'boolean') : (f.value === null || (isNum(f.value) && f.value >= 0));
    if (!ok) return { error: `debt.${k}.value: ${k === 'covenantBreach' ? 'true, false or null' : 'a number of 0 or more, or null'}` };
    out[k] = { value: f.value, source: str(f.source, 500), ...(k === 'undrawnCommittedFacilities' && str(f.expires, 40) ? { expires: str(f.expires, 40) } : {}) };
  }
  return { debt: out };
}

// ---- scoring ----
// A score of statements as ScoreResult { score, band, model_version, as_of, reason_codes, warnings }, read on `readAt`.
export function scoreResultOf(statements, readAt) {
  const ev = evaluateStatements(statements, () => readAt);
  if (!ev.ok) return { error: ev.invalid ? { status: 400, error: 'invalid_input', message: ev.message } : { status: 422, error: 'insufficient_data', reason: ev.reason, message: ev.message, ...ev.extra } };
  const b = uploadBody({ body: { statements }, r: ev.r, result: ev.result });
  return { result: { score: b.score, band: b.band, model_version: b.model_version, as_of: b.as_of, reason_codes: b.reason_codes, warnings: b.warnings } };
}

// ---- the case: a replay of its events ----
export function caseOf(caseId, events) {
  if (!events.length || events[0].kind !== 'opened') return null;
  const o = events[0].body;
  const c = { case_id: caseId, company: o.company, opened_by: o.opened_by, opened_at: o.opened_at, statements: o.statements, debt: o.debt ?? null,
    original_score: o.original_score, current_score: o.original_score, applied: [], adjustments: [] };
  for (const e of events.slice(1)) {
    if (e.kind === 'proposed') c.adjustments.push({ ...e.body, status: 'proposed', decisions: [] });
    else if (e.kind === 'decided') {
      const a = c.adjustments.find((x) => x.id === e.body.adjustment_id);
      if (a) { a.status = DECISIONS[e.body.decision]; a.decisions.push({ decision: e.body.decision, by: e.body.by, reason: e.body.reason ?? null, at: e.body.at }); }
    } else if (e.kind === 'rescored') { c.current_score = e.body.adjusted; c.applied = e.body.applied; }
  }
  return c;
}

const caseBody = (c) => ({ ...c, notice: 'Not a credit rating. For corporates\' internal analysis use only.' });

// ---- the route ----
const limiter = createRateLimiter();

// The path after /api/v1/cases -> its parts (from the rewrite's ?p= or the URL itself)
export function partsOf(url) {
  const u = new URL(url || '/', 'http://localhost');
  const p = u.searchParams.get('p') ?? u.pathname.replace(/^.*?\/api\/v1\/cases\/?/, '');
  return String(p).split('/').filter(Boolean);
}

// db: { caseEvents({ tenant, caseId }) -> [{ seq, kind, body }], addCaseEvent({ tenant, case_id, seq, kind, body }) },
// addCaseEvent throws { code: 'conflict' } when the seq is taken (another request wrote first): the request is retried.
export async function casesResponse({ method, authorization, url, body }, env, { db, now = () => new Date().toISOString(), rateLimit = limiter }) {
  const keys = apiKeys(env);
  if (!keys.length || !casesOn(env)) return fail(404, 'not_found');
  const given = /^Bearer\s+(.+)$/i.exec(String(authorization ?? ''))?.[1]?.trim();
  const key = keyMatches(given, keys);
  if (!key) return fail(401, 'unauthorized');
  if (!rateLimit(key)) return { ...fail(429, 'rate_limited'), headers: { ...JSON_HEADERS, 'Retry-After': '3600' } };
  const parts = partsOf(url);
  const tenant = tenantOf(key);
  const route = parts.length === 0 ? 'create' : parts.length === 1 ? 'get' : parts.length === 2 && parts[1] === 'adjustments' ? 'propose'
    : parts.length === 4 && parts[1] === 'adjustments' && parts[3] === 'decision' ? 'decide' : parts.length === 2 && parts[1] === 'preview' ? 'preview'
    : parts.length === 2 && parts[1] === 'rescore' ? 'rescore' : null;
  if (!route) return fail(404, 'not_found');
  const want = route === 'get' ? 'GET' : 'POST';
  if (method !== want) return { ...fail(405, 'method_not_allowed'), headers: { ...JSON_HEADERS, Allow: want } };
  if (want === 'POST' && body === undefined) return bad('JSON body required');
  const b = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
  if (route === 'create') return create(b, { db, tenant, now });
  const caseId = parts[0];
  if (!UUID_RE.test(caseId)) return fail(404, 'not_found', 'No such case');
  // read, decide, append; a write that loses a race re-reads and decides again
  for (let attempt = 0; attempt < 3; attempt++) {
    const events = await db.caseEvents({ tenant, caseId });
    const c = caseOf(caseId, events);
    if (!c) return fail(404, 'not_found', 'No such case');
    const out = step(route, c, b, parts, now);
    if (!out.event) return out.response;
    if (events.length >= CASE_LIMITS.maxEvents) return fail(409, 'case_full', `A case holds at most ${CASE_LIMITS.maxEvents} records`);
    try {
      await db.addCaseEvent({ tenant, case_id: caseId, seq: events.length, kind: out.event.kind, body: out.event.body });
      return out.response;
    } catch (e) {
      if (e?.code !== 'conflict') throw e;
    }
  }
  return fail(409, 'conflict', 'The case changed while this request ran; try again');
}

async function create(b, { db, tenant, now }) {
  const by = actorOf(b.opened_by, 'opened_by');
  if (by.error) return bad(by.error);
  if (!b.company || typeof b.company !== 'object' || Array.isArray(b.company)) return bad('company: an object, e.g. { legal_name }');
  if (!b.statements || typeof b.statements !== 'object') return bad('statements: the upload template\'s shape (GET /api/v1/template)');
  if (JSON.stringify(b.statements).length > CASE_LIMITS.maxStatementsBytes) return fail(413, 'too_large', 'statements too large');
  if (JSON.stringify(b.company).length > 2000) return bad('company: too large');
  const debt = debtOf(b.debt);
  if (debt.error) return bad(debt.error);
  const openedAt = now();
  const s = scoreResultOf(b.statements, openedAt);
  if (s.error) { const { status, ...rest } = s.error; return { status, headers: JSON_HEADERS, body: rest }; }
  const caseId = randomUUID();
  const opened = { company: b.company, opened_by: by.actor, opened_at: openedAt, statements: structuredClone(b.statements), debt: debt.debt, original_score: s.result };
  await db.addCaseEvent({ tenant, case_id: caseId, seq: 0, kind: 'opened', body: opened });
  return { status: 201, headers: { ...JSON_HEADERS, Location: `/api/v1/cases/${caseId}` }, body: caseBody(caseOf(caseId, [{ kind: 'opened', body: opened }])) };
}

// One request on a case -> { response } or { response, event } (the record to append before answering)
function step(route, c, b, parts, now) {
  const ok = (status, body, event) => ({ response: { status, headers: JSON_HEADERS, body }, event });
  if (route === 'get') return ok(200, caseBody(c));

  if (route === 'propose') {
    if (c.adjustments.length >= CASE_LIMITS.maxAdjustments) return { response: fail(409, 'case_full', `A case holds at most ${CASE_LIMITS.maxAdjustments} adjustments`) };
    const type = str(b.type, 200), reason = str(b.reason);
    if (!type) return { response: bad('type: the adjustment\'s catalogue id or label') };
    if (!reason) return { response: bad('reason: required') };
    const ev = evidenceOf(b.evidence);
    if (ev.error) return { response: bad(ev.error) };
    const by = actorOf(b.proposed_by, 'proposed_by');
    if (by.error) return { response: bad(by.error) };
    const d = deltasOf(b.deltas);
    if (d.error) return { response: bad(d.error) };
    const gaps = balanceGaps(d.deltas);
    for (const p of ['current', 'prior']) if (Math.abs(gaps[p]) > CASE_LIMITS.balanceTolerance) {
      return { response: bad(`The adjustment leaves the ${p} balance sheet out of balance by ${gaps[p]} (assets less liabilities and equity); add the offsetting delta`, { balance_gap: gaps }) };
    }
    const applied = applyDeltas(c.statements, d.deltas);
    if (applied.error) return { response: bad(applied.error) };
    const s = scoreResultOf(applied.statements, c.opened_at);
    if (s.error && s.error.status === 422 && ['blocked', 'needs-confirmation'].includes(s.error.reason)) return { response: bad('The adjusted statements fail Keen\'s checks', { reason: s.error.reason, checks: s.error.checks ?? [] }) };
    const adj = { id: `adj_${c.adjustments.length + 1}`, type, deltas: d.deltas, reason, evidence: ev.evidence, proposed_by: by.actor, created_at: now() };
    return ok(201, { ...adj, status: 'proposed', decisions: [] }, { kind: 'proposed', body: adj });
  }

  if (route === 'decide') {
    const a = c.adjustments.find((x) => x.id === parts[2]);
    if (!a) return { response: fail(404, 'not_found', 'No such adjustment') };
    if (!(b.decision in DECISIONS)) return { response: bad('decision: accept, reject or withdraw') };
    const by = actorOf(b.by, 'by');
    if (by.error) return { response: bad(by.error) };
    if (a.status === 'rejected' || a.status === 'withdrawn') return { response: fail(409, 'final', `The adjustment is ${a.status}; that is final`) };
    if (b.decision === 'accept' && a.status === 'accepted') return { response: fail(409, 'already_accepted', 'The adjustment is already accepted') };
    if (b.decision === 'withdraw' && by.actor.party !== a.proposed_by.party) return { response: fail(403, 'forbidden', 'Only the proposing party may withdraw an adjustment') };
    const rec = { adjustment_id: a.id, decision: b.decision, by: by.actor, reason: str(b.reason), at: now() };
    const after = { ...a, status: DECISIONS[b.decision], decisions: [...a.decisions, { decision: rec.decision, by: rec.by, reason: rec.reason, at: rec.at }] };
    return ok(200, after, { kind: 'decided', body: rec });
  }

  if (route === 'preview' || route === 'rescore') {
    let chosen;
    if (route === 'preview') {
      const ids = b.adjustment_ids ?? [];
      if (!Array.isArray(ids) || ids.some((x) => typeof x !== 'string')) return { response: bad('adjustment_ids: an array of adjustment ids') };
      chosen = [];
      for (const id of new Set(ids)) {
        const a = c.adjustments.find((x) => x.id === id);
        if (!a) return { response: fail(404, 'not_found', `No such adjustment: ${id}`) };
        if (a.status === 'rejected' || a.status === 'withdrawn') return { response: fail(409, 'final', `${id} is ${a.status}`) };
        chosen.push(a);
      }
    } else chosen = c.adjustments.filter((a) => a.status === 'accepted');
    const applied = applyDeltas(c.statements, chosen.flatMap((a) => a.deltas));
    if (applied.error) return { response: bad(applied.error) };
    const s = scoreResultOf(applied.statements, c.opened_at);
    if (s.error) { const { status, ...rest } = s.error; return { response: { status, headers: JSON_HEADERS, body: rest } }; }
    if (route === 'preview') return ok(200, s.result);
    const ids = chosen.map((a) => a.id);
    return ok(200, { original: c.original_score, adjusted: s.result, applied: ids }, { kind: 'rescored', body: { adjusted: s.result, applied: ids, at: now() } });
  }
  return { response: fail(404, 'not_found') };
}
