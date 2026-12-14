// Keen API v1 for agents (owner, 2026-12-13; docs/keen-api-2026-11.md, "For agents"): the endpoints a credit-analyst
// agent needs beside POST /api/v1/score, on the same keys (KEEN_API_KEYS), limits and scoring path.
//   POST /api/v1/explain   the full breakdown of a score (server/mcp.js explainOf: every ratio, benchmark, point, limit)
//   POST /api/v1/what-if   the Adjusted score after adjustments, never saved (server/mcp.js whatIf: the file contract on a
//                          throwaway store)
//   POST /api/v1/read      a document (PDF, photo, Excel, CSV, Word) -> proposed statements in the template's shape, with
//                          every line's printed source and checks; never a score. Bring your own AI key (below).
// No score change: these call the code API v1, the MCP server and the app already use.
//
// Bring your own AI key (owner, 2026-12-13): /api/v1/read reads with the caller's own Anthropic key, sent per request in
// the X-Keen-AI-Key header. The key is used for that request only: it is never stored, never logged, never returned, never
// put in an error message (server/ai.js reports a provider error by its class name and HTTP status only), and the client
// made with it is dropped when the request ends. Keen's own key (FILE_ANTHROPIC_API_KEY) is never used for API callers, so
// a caller pays for their own reading and Keen holds nothing of theirs. Off unless KEEN_API_READ=on.
import { apiKeys, keyMatches, createRateLimiter } from './keenApi.js';
import { evaluateSubject, explainOf, whatIf, ToolError, NOTICE } from './mcp.js';
import { createAi, AiError } from './ai.js';
import { readPdf, readGrid, ReaderError } from './documentRead/reader.js';
import { imageToPdf, PdfError } from './documentRead/pdf.js';
import { gridKind, gridPages, GridError } from './documentRead/grid.js';
import { LINE as TEMPLATE_LINE } from '../statements/upload-template.js';

export const READ_LIMITS = Object.freeze({
  // Vercel accepts request bodies up to 4.5 MB; base64 adds a third, so a hosted document is at most about 3 MB
  // (self-hosted Keen can raise it: KEEN_API_READ_MAX_BYTES)
  maxBytes: 3 * 1024 * 1024,
  perKeyPerHour: 30
});
// Anthropic keys: "sk-ant-" then letters, digits, "-" and "_"; anything else is refused before any call
export const AI_KEY_RE = /^sk-ant-[A-Za-z0-9_-]{20,300}$/;

const JSON_HEADERS = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
const apiLimiter = createRateLimiter();
const readLimiter = createRateLimiter({ perHour: READ_LIMITS.perKeyPerHour });

// The shared gate: keys, method, rate limit, JSON body. -> { fail: response } | { key, requestId, body }
function gate({ method, authorization, body }, env, limiter) {
  const keys = apiKeys(env);
  if (!keys.length) return { fail: { status: 404, headers: JSON_HEADERS, body: { error: 'not_found' } } };
  if (method !== 'POST') return { fail: { status: 405, headers: { ...JSON_HEADERS, Allow: 'POST' }, body: { error: 'method_not_allowed' } } };
  const given = /^Bearer\s+(.+)$/i.exec(String(authorization ?? ''))?.[1]?.trim();
  const key = keyMatches(given, keys);
  if (!key) return { fail: { status: 401, headers: JSON_HEADERS, body: { error: 'unauthorized' } } };
  if (!limiter(key)) return { fail: { status: 429, headers: { ...JSON_HEADERS, 'Retry-After': '3600' }, body: { error: 'rate_limited' } } };
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { fail: { status: 400, headers: JSON_HEADERS, body: { error: 'invalid_input', message: 'JSON body required' } } };
  return { key, requestId: typeof body.request_id === 'string' ? body.request_id.slice(0, 100) : null, body };
}

// A ToolError from the shared evaluation -> API v1's error shapes (422 insufficient_data, 503 sec-busy, 400 invalid_input)
function toolFailure(e, requestId) {
  const d = e.data ?? {};
  if (d.reason === 'sec-busy') return { status: 503, headers: { ...JSON_HEADERS, 'Retry-After': '120' }, body: { request_id: requestId, error: 'unavailable', reason: 'sec-busy' } };
  if (d.reason === 'unavailable') return { status: 502, headers: JSON_HEADERS, body: { request_id: requestId, error: 'unavailable' } };
  if (d.reason === 'invalid' || d.reason === 'invalid_input' || !d.reason) return { status: 400, headers: JSON_HEADERS, body: { request_id: requestId, error: 'invalid_input', message: e.message } };
  const { reason, ...extra } = d;
  return { status: 422, headers: JSON_HEADERS, body: { request_id: requestId, error: 'insufficient_data', reason, message: e.message, ...extra } };
}

// The subject of a request: { company: { ticker | legal_name }, statements } -> the shared evaluation's arguments
function subjectOf(body) {
  const ticker = typeof body.company?.ticker === 'string' && body.company.ticker.trim() ? body.company.ticker : undefined;
  const statements = body.statements && typeof body.statements === 'object' ? body.statements : undefined;
  return { ticker, statements, company_name: typeof body.company?.legal_name === 'string' ? body.company.legal_name.slice(0, 200) : undefined };
}

// POST /api/v1/explain
export async function explainResponse(req, env, { secStatements, limiter = apiLimiter, now }) {
  const g = gate(req, env, limiter);
  if (g.fail) return g.fail;
  try {
    const ev = await evaluateSubject(subjectOf(g.body), { secStatements, now: now ?? (() => new Date().toISOString()) });
    return { status: 200, headers: JSON_HEADERS, body: { ...explainOf(ev), request_id: g.requestId } };
  } catch (e) {
    if (e instanceof ToolError) return toolFailure(e, g.requestId);
    throw e;
  }
}

// POST /api/v1/what-if: body.adjustments as the MCP tool's (ebitda_restatement, corrections, additional_debt,
// obligations_12m, committed_credit_lines, confirm_no_borrowings)
export async function whatIfResponse(req, env, { secStatements, limiter = apiLimiter, now }) {
  const g = gate(req, env, limiter);
  if (g.fail) return g.fail;
  if (!g.body.adjustments || typeof g.body.adjustments !== 'object') return { status: 400, headers: JSON_HEADERS, body: { request_id: g.requestId, error: 'invalid_input', message: 'adjustments required' } };
  try {
    const ev = await evaluateSubject(subjectOf(g.body), { secStatements, now: now ?? (() => new Date().toISOString()) });
    return { status: 200, headers: JSON_HEADERS, body: { request_id: g.requestId, ...(await whatIf(ev, g.body.adjustments)) } };
  } catch (e) {
    if (e instanceof ToolError) {
      const f = toolFailure(e, g.requestId);
      // an adjustment the file contract refuses is the caller's input, not missing data
      return /^(Corrections|Additional data|EBITDA restatement|No borrowings confirmed|No adjustments|At most)/.test(e.message)
        ? { status: 400, headers: JSON_HEADERS, body: { request_id: g.requestId, error: 'invalid_input', message: e.message } } : f;
    }
    throw e;
  }
}

// A log for one request's AI calls (the caller's own key: no organisation, no cap, nothing kept after the request)
function requestLog() {
  const rows = [];
  return { rows, db: { async aiCallAdd(row) { rows.push(row); }, async aiUsageSince() { return { documents: 0, calls: rows.length, costUsd: 0 }; } } };
}

const kindOf = (buf, name) => {
  if (buf.subarray(0, 5).toString('latin1') === '%PDF-') return 'pdf';
  if (buf[0] === 0x89 && buf.subarray(1, 4).toString('latin1') === 'PNG') return 'image';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image';
  const g = gridKind(buf, name || '');
  return g || null;
};

// POST /api/v1/read. Headers: Authorization (the Keen key) and X-Keen-AI-Key (the caller's Anthropic key).
// Body: { request_id?, document: { name, content_base64 } }.
// deps.aiClientFor(key): tests pass a fake client; otherwise server/ai.js makes the Anthropic client from the key.
export async function readResponse(req, env, { limiter = readLimiter, aiClientFor = null } = {}) {
  if (env.KEEN_API_READ !== 'on') return { status: 404, headers: JSON_HEADERS, body: { error: 'not_found' } };
  const g = gate(req, env, limiter);
  if (g.fail) return g.fail;
  const fail = (status, error, message, extra = {}) => ({ status, headers: JSON_HEADERS, body: { request_id: g.requestId, error, message, ...extra } });

  let aiKey = String(req.aiKey ?? '').trim();
  if (!aiKey) return fail(400, 'ai_key_required', 'Send your own Anthropic API key in the X-Keen-AI-Key header. It is used for this request only and never stored.');
  if (!AI_KEY_RE.test(aiKey)) return fail(400, 'invalid_ai_key', 'The X-Keen-AI-Key header is not an Anthropic API key (sk-ant-...).');

  const doc = g.body.document;
  if (!doc || typeof doc.content_base64 !== 'string' || !doc.content_base64) return fail(400, 'invalid_input', 'document.content_base64 required');
  const maxBytes = Number(env.KEEN_API_READ_MAX_BYTES) > 0 ? Number(env.KEEN_API_READ_MAX_BYTES) : READ_LIMITS.maxBytes;
  if (doc.content_base64.length > Math.ceil(maxBytes / 3) * 4 + 4) return fail(413, 'too_large', `The document is larger than ${Math.round(maxBytes / 1024 / 1024)} MB. Send only the statement pages and the auditor's report.`);
  const buf = Buffer.from(doc.content_base64, 'base64');
  if (!buf.length || buf.length > maxBytes) return fail(400, 'invalid_input', 'document.content_base64 is not a readable document');
  const name = typeof doc.name === 'string' ? doc.name.slice(0, 200) : '';
  const kind = kindOf(buf, name);
  if (!kind) return fail(415, 'unsupported_document', 'Send a PDF, a JPEG or PNG photo, an Excel workbook (.xlsx), a CSV or a Word document (.docx).');

  const log = requestLog();
  // the caller's key goes into this request's own client only; Keen's key is not in this environment
  const ai = createAi({ FILE_AI: 'on', FILE_ANTHROPIC_API_KEY: aiKey, FILE_AI_MODEL: env.FILE_AI_MODEL, FILE_AI_PRICE: env.FILE_AI_PRICE },
    { db: log.db, client: aiClientFor ? aiClientFor(aiKey) : null });
  aiKey = null;
  const ctx = { org: { org_id: 'api-own-key' }, user: null };
  try {
    let r;
    if (kind === 'pdf' || kind === 'image') {
      let bytes = buf;
      if (kind === 'image') { try { bytes = await imageToPdf(buf); } catch (e) { if (e instanceof PdfError) throw new ReaderError(e.code, e.message); throw e; } }
      r = await readPdf({ bytes, ai, ctx, documentId: null, counts: true });
    } else {
      let pages;
      try { pages = gridPages(buf, kind); } catch (e) { if (e instanceof GridError) throw new ReaderError(e.code, e.message); throw e; }
      r = await readGrid({ doc: pages, kind, ai, ctx, documentId: null, counts: true });
    }
    const lines = Object.entries(r.proposal.lines ?? {}).map(([id, l]) => ({
      id, key: l.key, column: l.column ?? id.split('.')[0], label: TEMPLATE_LINE[l.key]?.label ?? l.key, value: l.value ?? null, status: l.status,
      verified: l.verified ?? null, flags: l.flags ?? [], sources: (l.parts ?? []).map((p) => ({ page: p.page ?? null, printed: p.printed ?? null, label: p.label ?? null, period_end: p.periodEnd ?? null, verified: p.ok ?? null }))
    }));
    const review = lines.filter((l) => l.flags.length || l.verified === false).map((l) => l.id);
    return { status: 200, headers: JSON_HEADERS, body: {
      request_id: g.requestId,
      statements: r.template,
      lines,
      checks: r.proposal.totals ?? [],
      needs_review: review,
      going_concern: r.proposal.goingConcern ?? null,
      reader: { model: r.proposal.model, prompt_version: r.proposal.promptVersion, pages: r.selection?.pages ?? null, pages_read: r.selection?.selected ?? null, calls: log.rows.length },
      usage: { input_tokens: log.rows.reduce((a, x) => a + (x.input_tokens ?? 0), 0), output_tokens: log.rows.reduce((a, x) => a + (x.output_tokens ?? 0), 0) },
      next: 'Check every line (at least needs_review), correct any, then POST /api/v1/score with these statements. Keen scores only figures you send.',
      notice: NOTICE
    } };
  } catch (e) {
    if (e instanceof ReaderError) return fail(422, 'unreadable', e.message, { reason: e.code });
    if (e instanceof AiError) {
      const http = /HTTP (\d{3})/.exec(e.message)?.[1];
      if (http === '401' || http === '403') return fail(400, 'invalid_ai_key', 'The AI provider refused your key.');
      if (http === '429') return fail(429, 'ai_rate_limited', 'Your AI provider account is rate limited or out of credit.');
      return fail(502, 'ai_unavailable', 'The AI provider could not read the document just now.');
    }
    throw e;
  }
}
