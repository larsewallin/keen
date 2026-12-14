// Keen API v1 (owner, 2026-11-13; docs/keen-api-2026-11.md): POST /api/v1/score, server to server. Since 2026-11-13
// (owner: Keen scores private companies too) a company without a ticker is scored from its statements in the upload
// template's shape (GET /api/v1/template), by the same path as an upload in the app.
// CreditPilot (and any other caller with a key) sends a company's ticker; Keen reads its latest 10-K through the shared
// SEC cache and limiter (server/secShared.js), scores it with the engine exactly as the Filed score is computed
// (src/lib/fileContract.js openSecFile: industryOf(profile) -> calculateFullScore), and answers the score, its label and
// the main reasons. Nothing is saved: no file, no organisation, no database row. The score is the Filed score; adjusted
// and signed scores never leave an account.
// Keys: KEEN_API_KEYS (comma-separated; server only). No key configured -> the API is off (404). Each key is limited to
// API_LIMITS.perKeyPerHour requests an hour on each server instance (the SEC limiter is shared across instances).
// A company without a ticker, or one Keen does not score (unknown ticker, no 10-K, foreign or non-USD filer, a bank, an
// excluded sub-sector), answers 422 insufficient_data with the reason, so the caller falls back to its next source.
import { timingSafeEqual, createHash } from 'node:crypto';
import { calculateFullScore, industryOf } from '../scoring-engine/index.js';
import { normalizeTicker } from '../statements/sec-fetch.js';
import { NoStatementsError } from '../statements/canonical.js';
import { isPrivateTicker } from '../statements/privateCompany.js';
import { labelFor } from '../src/content/scoreLabels.js';
import { ratioLabel, ratioValueText } from '../src/lib/ratioFormat.js';
import { SCORING_REVISION } from '../src/lib/fileContract.js';
import { scoreUpload } from '../statements/upload-rules.js';
import { TEMPLATE_VERSION, TEMPLATE_LINES, PRIOR_BALANCE_KEYS, HISTORY_KEYS, STATUS, UNITS, BASES, FRAMEWORKS, UPLOAD_RULES } from '../statements/upload-template.js';
import { SUBSECTORS } from '../scoring-engine/industryCodes.js';

export const API_LIMITS = Object.freeze({ perKeyPerHour: 600, maxReasons: 5, strongShare: 0.9, weakShare: 0.35 });
// Refusals the caller should treat as "Keen has no score for this company": fall back to the next source.
export const NO_SCORE = new Set(['unknown-ticker', 'no-10k', 'foreign-filer', 'non-usd', 'missing-required', 'bank', 'not-covered', 'classification-needed']);

export function apiKeys(env = process.env) {
  return String(env.KEEN_API_KEYS ?? '').split(',').map((k) => k.trim()).filter((k) => k.length >= 32);
}

// Constant-time comparison on hashes, so a key's length is not leaked either.
export function keyMatches(given, keys) {
  if (typeof given !== 'string' || !given) return null;
  const g = createHash('sha256').update(given).digest();
  let found = null;
  for (const k of keys) {
    if (timingSafeEqual(g, createHash('sha256').update(k).digest())) found = k;
  }
  return found;
}

// Per-key hourly window, per server instance.
export function createRateLimiter({ perHour = API_LIMITS.perKeyPerHour, now = () => Date.now() } = {}) {
  const windows = new Map();
  return (key) => {
    const id = createHash('sha256').update(key).digest('hex').slice(0, 16);
    const t = now();
    const w = windows.get(id);
    if (!w || t - w.start >= 3600_000) { windows.set(id, { start: t, n: 1 }); return true; }
    if (w.n >= perHour) return false;
    w.n += 1;
    return true;
  };
}

// The main reasons, deterministic: what lowered the total (caps, binding ceilings), then the weakest scored ratios
// (missing, or under weakShare of their points), then the strongest (at least strongShare). Text from the same labels
// and formats the Score page uses.
export function reasonsOf(result) {
  const out = [];
  const fx = result.ruleEffects ?? {};
  if (fx.goingConcernCap) out.push({ code: 'GOING_CONCERN', text: 'Substantial doubt about the going concern stated in the 10-K', direction: 'negative' });
  if (fx.distressCap) out.push({ code: 'DISTRESS_CAP', text: 'Losses with weak 12-month liquidity coverage cap the score', direction: 'negative' });
  if (fx.negativeEquityCap) out.push({ code: 'NEGATIVE_EQUITY', text: 'Losses with negative equity cap the score', direction: 'negative' });
  for (const c of fx.ceilings?.applied ?? []) {
    if (c.binding) out.push({ code: `CEILING_${String(c.id).toUpperCase()}`, text: `Score held at ${c.cap}${c.detail ? `: ${c.detail}` : ''}`, direction: 'negative' });
  }
  const ratios = Object.entries(result.scores ?? {})
    .filter(([, r]) => r && typeof r === 'object' && typeof r.maxPoints === 'number' && r.maxPoints > 0 && r.state !== 'not applicable')
    .map(([key, r]) => ({ key, r, share: (r.score ?? 0) / r.maxPoints }));
  const text = (key, r) => {
    const name = ratioLabel(key) ?? key;
    if (r.missing) return `${name}: not in the filing`;
    const v = ratioValueText(key, r);
    return v ? `${name} ${v}` : name;
  };
  const weak = ratios.filter((x) => x.r.missing || x.share <= API_LIMITS.weakShare).sort((a, b) => a.share - b.share || b.r.maxPoints - a.r.maxPoints);
  const strong = ratios.filter((x) => !x.r.missing && x.share >= API_LIMITS.strongShare).sort((a, b) => b.r.maxPoints - a.r.maxPoints);
  for (const x of weak) out.push({ code: `${x.r.missing ? 'MISSING' : 'WEAK'}_${snake(x.key)}`, text: text(x.key, x.r), direction: 'negative' });
  for (const x of strong) out.push({ code: `STRONG_${snake(x.key)}`, text: text(x.key, x.r), direction: 'positive' });
  return out.slice(0, API_LIMITS.maxReasons);
}

// The statements of a company without a ticker, scored as an upload is in the app. Nothing is saved.
// (statements, now) -> { ok: true, r, result } | { ok: false, invalid?: true, reason, message, extra }. Shared with the
// MCP server (server/mcp.js), so both answer from the same path.
export function evaluateStatements(statements, now = () => new Date().toISOString()) {
  let r;
  // read now, as an upload in the app is: the staleness ceiling counts from this date
  try { r = scoreUpload(structuredClone(statements), { uploadedAt: now(), by: 'Keen API' }); }
  catch { return { ok: false, invalid: true, message: 'statements could not be read; see GET /api/v1/template' }; }
  const checks = (list) => (list ?? []).map((c) => ({ id: c.id, message: c.message })).filter((c) => c.message);
  const no = (reason, message, extra = {}) => ({ ok: false, reason, message, extra });
  if (r.outcome === 'refused') return no(r.adapter?.refusal?.code ?? 'refused', r.message);
  if (r.outcome === 'blocked') return no('blocked', r.message, { checks: checks(r.adapter?.blocked) });
  if (r.outcome === 'needsConfirmation') return no('needs-confirmation', r.message, { checks: checks(r.adapter?.confirm) });
  if (r.outcome !== 'scored') return no('not-enough-data', r.message ?? 'Not enough data to score', r.points != null ? { points_with_input: r.points } : {});
  const result = r.score;
  if (typeof result?.total !== 'number') return no('not-scored', 'The statements could not be scored');
  return { ok: true, r, result };
}

function uploadScore(body, requestId, json, noScore, now) {
  const ev = evaluateStatements(body.statements, now);
  if (!ev.ok && ev.invalid) return { status: 400, headers: json, body: { request_id: requestId, error: 'invalid_input', message: ev.message } };
  if (!ev.ok) return noScore(ev.reason, ev.message, ev.extra);
  return { status: 200, headers: json, body: uploadBody({ requestId, body, r: ev.r, result: ev.result }) };
}

// The 200 answer for statements (API v1 and the MCP server's score_statements).
export function uploadBody({ requestId = null, body, r, result }) {
  const a = body.statements?.answers ?? {};
  const label = labelFor(result.total)?.label ?? null;
  const fye = typeof a.fiscalYearEnd === 'string' ? a.fiscalYearEnd.slice(0, 10) : null;
  return {
      request_id: requestId,
      score: result.total,
      band: label,
      label,
      model_version: `keen-r${SCORING_REVISION}`,
      as_of: fye,
      company: { ticker: null, name: typeof body.company?.legal_name === 'string' ? body.company.legal_name.slice(0, 200) : null, cik: null },
      filing: { form: 'statements', basis: a.basis ?? null, fiscal_year: fye ? Number(fye.slice(0, 4)) : null, accession: null, filed: null },
      industry: result.detectedIndustry ?? null,
      subsector: result.bandSubsector ?? null,
      reason_codes: reasonsOf(result),
      data_used: ['statements'],
      read_at: r.statements?.fetchedAt ?? null,
      warnings: (r.adapter?.flagged ?? []).map((c) => c.message).filter(Boolean),
      notice: 'Not a credit rating. For corporates\' internal analysis use only.'
  };
}

// GET /api/v1/template: the statement lines and answers a caller sends for a company without a ticker, from the upload
// template itself, so a caller's form cannot drift from what Keen reads.
export function templateResponse({ method, authorization }, env) {
  const json = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
  const keys = apiKeys(env);
  if (!keys.length) return { status: 404, headers: json, body: { error: 'not_found' } };
  if (method !== 'GET') return { status: 405, headers: { ...json, Allow: 'GET' }, body: { error: 'method_not_allowed' } };
  const given = /^Bearer\s+(.+)$/i.exec(String(authorization ?? ''))?.[1]?.trim();
  if (!keyMatches(given, keys)) return { status: 401, headers: json, body: { error: 'unauthorized' } };
  return { status: 200, headers: json, body: templateBody() };
}

// The template's lines and answers (API v1's GET /api/v1/template and the MCP server's get_statement_template).
export function templateBody() {
  return {
      version: TEMPLATE_VERSION,
      lines: TEMPLATE_LINES.map((l) => ({ key: l.key, label: l.label, sheet: l.sheet, sign: l.sign, scored: !!l.scored,
        required: !!l.required, ...(l.computed ? { computed: true } : {}), ...(l.part ? { part_of: l.part } : {}),
        ...(l.check ? { check: true } : {}), ...(l.bank ? { bank: true } : {}), ...(l.lease ? { lease: true } : {}) })),
      prior_keys: [...new Set([...PRIOR_BALANCE_KEYS, ...Object.values(HISTORY_KEYS)])],
      statuses: Object.values(STATUS),
      units: Object.keys(UNITS),
      bases: [...BASES],
      frameworks: { accepted: [...FRAMEWORKS.accepted] },
      currencies: ['USD'],
      subsectors: Object.values(SUBSECTORS).filter((x) => x.status === 'scored').map((x) => ({ id: x.id, name: x.name, industry: x.industry })),
      answers: ['industry', 'framework', 'currency', 'units', 'basis', 'fiscalYearStart', 'fiscalYearEnd', 'priorYearEnd',
        'hasCashFlowStatement', 'yearsOfAccounts', 'takesDeposits', 'bankruptcy', 'goingConcern'],
      rules: { minimum_points_with_input: UPLOAD_RULES.minimumCoverage, period_days: UPLOAD_RULES.periodDays, stale_months: UPLOAD_RULES.staleMonths }
  };
}

const snake = (k) => k.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toUpperCase();

// (request, env, deps) -> { status, headers, body }. deps.secStatements(ticker) -> { statements, fetchedAt }.
export async function scoreResponse({ method, authorization, body }, env, { secStatements, limiter, now = () => new Date().toISOString() }) {
  const json = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
  const keys = apiKeys(env);
  if (!keys.length) return { status: 404, headers: json, body: { error: 'not_found' } };
  if (method !== 'POST') return { status: 405, headers: { ...json, Allow: 'POST' }, body: { error: 'method_not_allowed' } };
  const given = /^Bearer\s+(.+)$/i.exec(String(authorization ?? ''))?.[1]?.trim();
  const key = keyMatches(given, keys);
  if (!key) return { status: 401, headers: json, body: { error: 'unauthorized' } };
  if (!limiter(key)) return { status: 429, headers: { ...json, 'Retry-After': '3600' }, body: { error: 'rate_limited' } };
  if (!body || typeof body !== 'object') return { status: 400, headers: json, body: { error: 'invalid_input', message: 'JSON body required' } };

  const requestId = typeof body.request_id === 'string' ? body.request_id.slice(0, 100) : null;
  const raw = body.company?.ticker;
  const noScore = (reason, message, extra = {}) => ({ status: 422, headers: json, body: { request_id: requestId, error: 'insufficient_data', reason, message, ...extra } });
  const hasTicker = typeof raw === 'string' && raw.trim() && !isPrivateTicker(raw);
  // A private company (or any company without a ticker): its statements in the upload template's shape, scored by the
  // same path as an upload in the app (statements/upload-rules.js scoreUpload). A ticker wins when both are sent.
  if (!hasTicker && body.statements && typeof body.statements === 'object') return uploadScore(body, requestId, json, noScore, now);
  if (!hasTicker) return noScore('no-ticker', 'Keen scores companies from their SEC 10-K (send company.ticker) or from their statements (send statements in the template shape, GET /api/v1/template).');
  const ev = await evaluateTicker(raw, secStatements);
  if (ev.ok) return { status: 200, headers: json, body: tickerBody({ requestId, ...ev }) };
  if (ev.kind === 'invalid') return { status: 400, headers: json, body: { request_id: requestId, error: 'invalid_input', message: ev.message } };
  if (ev.kind === 'no-score') return noScore(ev.reason, ev.message);
  if (ev.kind === 'busy') return { status: 503, headers: { ...json, 'Retry-After': '120' }, body: { request_id: requestId, error: 'unavailable', reason: 'sec-busy' } };
  return { status: 502, headers: json, body: { request_id: requestId, error: 'unavailable' } };
}

// A ticker's latest 10-K, scored as the Filed score is: (raw ticker, secStatements) -> { ok: true, ticker, statements,
// fetchedAt, industry, result } | { ok: false, kind: 'invalid' | 'no-score' | 'busy' | 'unavailable', reason?, message? }.
// Shared with the MCP server (server/mcp.js).
export async function evaluateTicker(raw, secStatements) {
  const ticker = normalizeTicker(raw);
  if (!/^[A-Z0-9-]{1,10}$/.test(ticker)) return { ok: false, kind: 'invalid', message: 'company.ticker: letters, digits, "." or "-", up to 10 characters' };
  let statements, fetchedAt;
  try {
    ({ statements, fetchedAt } = await secStatements(ticker));
  } catch (e) {
    if (e?.code && NO_SCORE.has(e.code)) return { ok: false, kind: 'no-score', reason: e.code, message: e instanceof NoStatementsError ? e.message : 'Keen has no score for this company' };
    if (e?.code === 'sec-busy') return { ok: false, kind: 'busy', reason: 'sec-busy' };
    return { ok: false, kind: 'unavailable' };
  }
  const fin = structuredClone(statements);
  const industry = industryOf(fin.profile);
  const result = calculateFullScore(fin, industry);
  if (typeof result?.total !== 'number') return { ok: false, kind: 'no-score', reason: 'not-scored', message: 'The statements could not be scored' };
  return { ok: true, ticker, statements, fetchedAt, industry, result };
}

// The 200 answer for a ticker (API v1 and the MCP server's score_company).
export function tickerBody({ requestId = null, ticker, statements, fetchedAt, industry, result }) {
  const label = labelFor(result.total)?.label ?? null;
  const failedChecks = (statements.dataChecks?.failed ?? []).map((c) => c?.name).filter(Boolean);
  return {
      request_id: requestId,
      score: result.total,
      band: label,
      label,
      model_version: `keen-r${SCORING_REVISION}`,
      as_of: statements.period?.end ?? null,
      company: { ticker, name: statements.profile?.companyName ?? null, cik: statements.profile?.cik ?? null },
      filing: { form: statements.period?.form ?? null, fiscal_year: statements.period?.fiscalYear ?? null, accession: statements.period?.accession ?? null, filed: statements.period?.filed ?? null },
      industry: result.detectedIndustry ?? industry ?? null,
      subsector: result.bandSubsector ?? null,
      reason_codes: reasonsOf(result),
      data_used: ['sec_10k'],
      read_at: fetchedAt ?? statements.fetchedAt ?? null,
      warnings: failedChecks.map((m) => `Data check failed: ${m}`),
      notice: 'Not a credit rating. For corporates\' internal analysis use only.'
  };
}
