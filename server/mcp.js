// Keen for agents: a remote MCP server (owner, 2026-11-22; docs/keen-mcp-2026-11.md). POST /api/mcp, Streamable HTTP
// in its stateless form: each POST carries one JSON-RPC message (or a batch) and is answered with JSON; no session, no
// server-sent stream (GET answers 405). A thin layer over Keen API v1 (server/keenApi.js): the same SEC path, the same
// engine, the same answers. Read-only: nothing is saved, no file, no organisation, no database row. what_if runs the
// file contract (src/lib/fileContract.js) on a throwaway in-memory store, as the server does per request, and drops it.
// No runtime dependency: the protocol is small enough to answer directly; the official SDK's client is a devDependency
// used by mcp.test.js to check that a real MCP client can list and call every tool.
// Keys: KEEN_MCP_KEYS (comma-separated, each at least 32 characters; server only). Unset: the endpoint answers 404.
import { calculateFullScore, bandsFor, CORRECTABLE_FIELDS, SUBSECTORS } from '../scoring-engine/index.js';
import { DEBT_TYPES, OBLIGATION_TYPES } from '../scoring-engine/additionalDebt.js';
import { keyMatches, createRateLimiter, evaluateTicker, evaluateStatements, tickerBody, uploadBody, templateBody } from './keenApi.js';
import { MemoryStore, useStore } from '../src/lib/storage.js';
import * as C from '../src/lib/fileContract.js';
import { labelFor, SCORE_LABELS } from '../src/content/scoreLabels.js';
import { LABEL_RATES } from '../src/content/labelRates.js';
import { ratioLabel, ratioValueText } from '../src/lib/ratioFormat.js';
import { bandPlace, bandSourceTag, STATE_LABEL, CATEGORIES } from '../src/lib/scoreView.js';
import { randomUUID } from 'node:crypto';
import { scoreArithmetic, scoreDrivers, scoreLimits, pointsLost } from '../src/lib/scoreDrivers.js';
import { positiveImpactsOf } from '../src/lib/positiveImpact.js';
import { fill, ABOUT_VALUES } from '../src/content/aboutValues.js';
import { DISCLAIMER } from '../src/content/about.js';
import { PRODUCT_NAME, SITE_URL } from '../src/content/product.js';
import { SCORING_REVISION } from '../src/lib/fileContract.js';
import { docSections, docContents } from './mcpDocs.js';

export const MCP_PROTOCOL_VERSIONS = Object.freeze(['2025-11-25', '2025-06-18', '2025-03-26']);   // newest first
export const MCP_LIMITS = Object.freeze({ perKeyPerHour: 600, maxBatch: 20, maxCorrections: 40 });
export const MCP_SERVER = Object.freeze({ name: 'keen', title: PRODUCT_NAME, version: `r${SCORING_REVISION}` });
export const NOTICE = DISCLAIMER;   // "Not a credit rating. For corporates' internal analysis use only. Not for banks or financial institutions."

export function mcpKeys(env = process.env) {
  return String(env.KEEN_MCP_KEYS ?? '').split(',').map((k) => k.trim()).filter((k) => k.length >= 32);
}

const INSTRUCTIONS = `${PRODUCT_NAME} scores companies 0-100 for short-term trade-credit risk (up to one year) from their annual financial statements. Every point follows a published rule.
- score_company: a US-listed company by ticker, from its latest SEC 10-K.
- score_statements: a company without a ticker (for example a private company), from its statements in the template's shape (get_statement_template). Read the figures from the statements yourself and send them; ${PRODUCT_NAME} does not read documents here.
- explain_score: every scored ratio with its value, benchmarks and points, each rule that limited the score, and what could raise it.
- what_if: the same score with adjustments (an EBITDA restatement, corrected figures, added debt, 12-month obligations, committed credit lines). Nothing is saved.
Documentation is available as resources (keen://documentation). ${NOTICE} A score is not a credit rating and must not be used for decisions about individuals.`;

const TICKER = { type: 'string', description: 'US stock ticker of an SEC 10-K filer, e.g. "MCD"', minLength: 1, maxLength: 12 };
const STATEMENTS = { type: 'object', description: 'The company\'s statements in the template\'s shape: { version, answers, current, prior, earlierYears } (get_statement_template lists every line and answer). Amounts in the units given in answers.units.' };
const NAME = { type: 'string', description: 'The company\'s legal name (for a company scored from its statements)', maxLength: 200 };
const subject = { ticker: TICKER, statements: STATEMENTS, company_name: NAME };
const subjectNote = 'Send either ticker (a US 10-K filer) or statements (any other company, with company_name).';
const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true };

export const TOOLS = Object.freeze([
  { name: 'score_company', title: 'Score a listed company',
    description: `${PRODUCT_NAME}'s Filed score (0-100) for a US-listed company from its latest SEC 10-K: the score, its label, the main reasons, the filing it rests on and any data warnings. A score from published rules, not a credit rating; not for decisions about individuals.`,
    inputSchema: { type: 'object', properties: { ticker: TICKER }, required: ['ticker'], additionalProperties: false }, annotations: { title: 'Score a listed company', ...READ_ONLY } },
  { name: 'score_statements', title: 'Score a company from its statements',
    description: `${PRODUCT_NAME}'s score for a company without a ticker (for example a private company) from its annual statements, sent in the template's shape (see get_statement_template). The figures are checked (balance, periods, signs) before scoring; a refusal says what to correct. US GAAP and USD only. Nothing is saved.`,
    inputSchema: { type: 'object', properties: { company_name: NAME, statements: STATEMENTS }, required: ['statements'], additionalProperties: false }, annotations: { title: 'Score a company from its statements', ...READ_ONLY, openWorldHint: false } },
  { name: 'get_statement_template', title: 'Statement template',
    description: 'The statement lines, answers, statuses and units score_statements expects, the sub-sectors a company can be placed in, and the figures what_if can correct.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false }, annotations: { title: 'Statement template', ...READ_ONLY, openWorldHint: false } },
  { name: 'explain_score', title: 'Explain a score',
    description: `The full breakdown of a score: each category's points, every scored ratio with its value, its industry benchmarks (excellent, good, fair, poor), where the value sits and the points it earned, the industry-risk multiplier, every rule or ceiling that limited the score, how many points had an input, the information ratios and what could raise the score. ${subjectNote}`,
    inputSchema: { type: 'object', properties: subject, additionalProperties: false }, annotations: { title: 'Explain a score', ...READ_ONLY } },
  { name: 'what_if', title: 'Score with adjustments',
    description: `The Adjusted score after adjustments, beside the Filed score, computed as the Adjustments tab computes it, and never saved: an EBITDA restatement for a one-time item, corrected figures, additional debt, 12-month obligations, undrawn committed credit lines, or a confirmation that there are no borrowings. More debt or obligations never raise the score. ${subjectNote}`,
    inputSchema: { type: 'object', additionalProperties: false, required: ['adjustments'], properties: { ...subject,
      adjustments: { type: 'object', additionalProperties: false, properties: {
        ebitda_restatement: { type: 'object', additionalProperties: false, required: ['cash'], description: 'A one-time item added back to (positive) or taken from (negative) operating income, in dollars; or the restated EBITDA as value.',
          properties: { amount: { type: 'number', description: 'The one-time item, in dollars (e.g. 250000000 for a $250M impairment added back)' }, value: { type: 'number', description: 'The restated EBITDA, in dollars (instead of amount)' },
            cash: { type: 'boolean', description: 'true if the item was a cash cost (operating cash flow moves too), false if non-cash' } } },
        corrections: { type: 'array', maxItems: MCP_LIMITS.maxCorrections, description: 'Filed figures replaced, in dollars: [{ field, value }] (fields: get_statement_template, correctable_fields)',
          items: { type: 'object', additionalProperties: false, required: ['field', 'value'], properties: { field: { type: 'string' }, value: { type: 'number' } } } },
        additional_debt: { type: 'array', maxItems: 20, description: 'Debt not on the balance sheet, in dollars', items: { type: 'object', required: ['type', 'amount'], properties: {
          type: { type: 'string', enum: Object.keys(DEBT_TYPES) }, amount: { type: 'number', exclusiveMinimum: 0 }, due_within_12_months: { type: 'number', minimum: 0, description: 'The part due within 12 months (default: all of it)' } } } },
        obligations_12m: { type: 'array', maxItems: 20, description: 'Cash due within 12 months that is not debt and not in operating cash flow, in dollars', items: { type: 'object', required: ['type', 'amount'], properties: {
          type: { type: 'string', enum: Object.keys(OBLIGATION_TYPES) }, amount: { type: 'number', exclusiveMinimum: 0 } } } },
        committed_credit_lines: { type: 'number', exclusiveMinimum: 0, description: 'Undrawn committed credit lines available beyond 12 months, in dollars' },
        confirm_no_borrowings: { type: 'boolean', description: 'Confirm the company has no borrowings, where debt reads as 0 while it pays interest' }
      } } } },
    annotations: { title: 'Score with adjustments', ...READ_ONLY } }
]);

// ---------- resources ----------
function resourceList() {
  return [
    { uri: 'keen://documentation', name: 'documentation', title: 'Documentation: contents', mimeType: 'text/markdown', description: `How ${PRODUCT_NAME} computes a score, from which data, and how it is validated: the contents, with one resource per section` },
    ...docSections().map((s) => ({ uri: s.uri, name: `documentation-${s.slug}`, title: `Documentation ${s.n}. ${s.title}`, mimeType: 'text/markdown' })),
    { uri: 'keen://score-labels', name: 'score-labels', title: 'Score labels and measured event rates', mimeType: 'application/json', description: 'The six score ranges, their labels and the measured 12- and 24-month hard-event rates of each' },
    { uri: 'keen://industries', name: 'industries', title: 'Industries and sub-sectors', mimeType: 'application/json', description: `The sub-sectors ${PRODUCT_NAME} scores, by industry, and those it does not` }
  ];
}
function readResource(uri) {
  if (uri === 'keen://documentation') return { uri, mimeType: 'text/markdown', text: docContents() };
  const sec = docSections().find((s) => s.uri === uri);
  if (sec) return { uri, mimeType: 'text/markdown', text: sec.text };
  if (uri === 'keen://score-labels') {
    const bands = SCORE_LABELS.bands.map((b) => { const m = LABEL_RATES.bands.find((x) => x.min === b.min && x.max === b.max);
      return { min: b.min, max: b.max, label: b.label, hard_event_rate_12m: m?.hardEvent?.rate ?? null, hard_event_rate_24m: m?.hardEvent24?.rate ?? null, company_years: m?.companyYears ?? null }; });
    return { uri, mimeType: 'application/json', text: JSON.stringify({ status: SCORE_LABELS.tag, hard_event: LABEL_RATES.hardEvent, window: LABEL_RATES.window, population: LABEL_RATES.population, scoring_revision: LABEL_RATES.scoringRevision, bands, notice: NOTICE }, null, 2) };
  }
  if (uri === 'keen://industries') {
    const all = Object.values(SUBSECTORS).map((s) => ({ id: s.id, name: s.name, industry: s.industry, scored: s.status === 'scored' }));
    return { uri, mimeType: 'application/json', text: JSON.stringify({ subsectors: all }, null, 2) };
  }
  return null;
}

// ---------- the tools ----------
const CATEGORY_LABELS = Object.fromEntries(CATEGORIES.map((c) => [c.key, c.label]));
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const r2 = (n) => (isNum(n) ? Math.round(n * 100) / 100 : n);
export class ToolError extends Error { constructor(message, data = {}) { super(message); this.data = data; } }

// The company to score: a ticker through the SEC path, or statements through the upload path. Same code as API v1.
export async function evaluateSubject(args, deps) {
  const hasTicker = typeof args?.ticker === 'string' && args.ticker.trim();
  if (hasTicker && args.statements) throw new ToolError('Send either ticker or statements, not both');
  if (hasTicker) {
    const ev = await evaluateTicker(args.ticker, deps.secStatements);
    if (ev.ok) return { kind: 'ticker', ...ev, body: tickerBody(ev) };
    if (ev.kind === 'busy') throw new ToolError('SEC is busy: try again in a couple of minutes', { reason: 'sec-busy', retry_after_seconds: 120 });
    if (ev.kind === 'unavailable') throw new ToolError('The SEC filings could not be read just now: try again later', { reason: 'unavailable' });
    throw new ToolError(ev.message ?? 'Keen has no score for this company', { reason: ev.reason ?? 'invalid' });
  }
  if (args?.statements && typeof args.statements === 'object') {
    const ev = evaluateStatements(args.statements, deps.now);
    if (!ev.ok) throw new ToolError(ev.message ?? 'The statements could not be scored', { reason: ev.invalid ? 'invalid_input' : ev.reason, ...ev.extra });
    const body = { company: { legal_name: args.company_name }, statements: args.statements };
    return { kind: 'statements', r: ev.r, result: ev.result, statements: ev.r.statements, industry: ev.result.detectedIndustry, body: uploadBody({ body, r: ev.r, result: ev.result }) };
  }
  throw new ToolError(subjectNote);
}

const categoryOfRatio = (result) => Object.fromEntries(Object.entries(result.categoryRatios ?? {}).flatMap(([cat, ks]) => ks.map((k) => [k, cat])));
const SKIP_SCORES = new Set(['scale']);

export function explainOf(ev) {
  const { result, statements } = ev;
  const fin = structuredClone(statements);
  const bands = bandsFor(result.detectedIndustry, result.sizeBand, result.bandSubsector, result.bandScope) ?? {};
  const cat = categoryOfRatio(result);
  const sub = statements.profile?.subsector ?? null;
  // points as the Score tab shows them (reweighted within the category; src/lib/scoreDrivers.js pointsLost)
  const shown = new Map(pointsLost(result).map((d) => [d.key, d]));
  const ratios = Object.entries(result.scores ?? {}).filter(([k, r]) => !SKIP_SCORES.has(k) && r && typeof r === 'object' && isNum(r.maxPoints)).map(([k, r]) => {
    const b = bands[k] ?? null;
    const lower = b && isNum(b.excellent) && isNum(b.poor) ? b.excellent < b.poor : null;
    const d = shown.get(k);
    const na = r.state === 'not applicable';
    return { key: k, name: ratioLabel(k) ?? k, category: CATEGORY_LABELS[cat[k]] ?? cat[k] ?? null,
      value: isNum(r.value) ? r.value : null, value_text: ratioValueText(k, r) ?? null,
      points: na ? null : d ? d.earned : r2(r.score), max_points: na ? null : d ? d.max : r2(r.maxPoints), state: STATE_LABEL[r.state] ?? r.state,
      ...(na ? { points_note: 'not applicable: its points count toward the rest of its category' } : {}),
      position: bandPlace(k, r), benchmarks: b ? { excellent: b.excellent, good: b.good, fair: b.fair, poor: b.poor } : null,
      better: lower == null ? null : lower ? 'lower' : 'higher',
      benchmark_source: bandSourceTag(result.bandSource, k, result.detectedIndustry, result.bandSubsector, result.bandScope, result.sizeBand) ?? null,
      ...(r.movedTo ? { moved_to: CATEGORY_LABELS[r.movedTo] ?? r.movedTo } : {}), ...(r.note ? { note: r.note } : {}),
      inputs: (r.inputs ?? []).map((x) => ({ line: x.field, source: x.source })) };
  });
  const a = scoreArithmetic(result);
  const ir = result.ruleEffects?.industryRisk;
  const information = Object.entries(result.information ?? {}).map(([k, r]) => ({ key: k, name: ratioLabel(k) ?? k, value: isNum(r?.value) ? r.value : null, value_text: ratioValueText(k, r) ?? null, state: STATE_LABEL[r?.state] ?? r?.state ?? null }));
  return {
    ...ev.body,
    max_score: result.maxTotal,
    subsector: sub ? { id: sub.id, name: sub.name, industry: sub.industry } : (result.bandSubsector ? { id: result.bandSubsector } : null),
    arithmetic: { categories: a.categories.map((c) => ({ category: CATEGORY_LABELS[c.key] ?? c.key, points: c.points, max_points: c.max })), sum: a.sum,
      industry_risk: ir ? { level: ir.risk, multiplier: ir.multiplier } : null, before_limits: a.beforeLimits,
      limits: a.limits.map((l) => ({ id: l.id, from: l.before, to: l.after, ...(l.detail ? { detail: l.detail } : {}) })), score: a.total },
    main_drivers: scoreDrivers(result, fin).map((d) => fill(d.text, ABOUT_VALUES)),
    ratios,
    scale: result.scale ? { revenue: result.scale.value ?? null, points: result.scale.score, max_points: result.scale.maxPoints } : null,
    score_limits: scoreLimits(result).map((l) => ({ id: l.id, name: l.name, condition: l.condition, max: l.max, applied: l.applied })),
    coverage: { points_with_input: result.coverage?.pointsWithInput ?? null, of: result.coverage?.outOf ?? null, missing: result.coverage?.missing ?? 0, derived: result.coverage?.derived ?? 0, approximate: result.coverage?.approximate ?? 0 },
    information,
    could_raise_the_score: positiveImpactsOf(result, fin, ev.industry ?? result.detectedIndustry).map((x) => ({ id: x.id, text: fill(x.text, ABOUT_VALUES), ...(isNum(x.after) ? { score_after: x.after } : {}) })),
    documentation: 'keen://documentation',
    notice: NOTICE
  };
}

// what_if: the file contract on a throwaway store. One at a time (the store is process-wide while it runs).
let chain = Promise.resolve();
const exclusive = (fn) => { const run = chain.then(fn, fn); chain = run.catch(() => {}); return run; };
const WHO = 'Keen MCP (what-if)';
const REASON = 'what-if from an agent; not saved';

export async function whatIf(ev, adjustments = {}) {
  const adj = adjustments && typeof adjustments === 'object' ? adjustments : {};
  return exclusive(async () => {
    const store = new MemoryStore();
    useStore(store);
    try {
      let fileId;
      if (ev.kind === 'ticker') ({ file_id: fileId } = await C.openFile(ev.ticker, { source: 'sec', statements: ev.statements, fetchedAt: ev.fetchedAt ?? null }));
      else ({ file_id: fileId } = C.openUploadFile({ company: { id: randomUUID(), name: ev.body.company?.name || 'Company' }, statements: ev.statements, upload: { by: WHO } }));
      const filed = C.currentScore(fileId);
      const applied = [];
      const step = (label, args) => {
        try { C.enter(fileId, { by: WHO, reason: REASON, ...args }); applied.push(label); }
        catch (e) { throw new ToolError(`${label}: ${String(e.message).replace(/^Correction refused: /, '')}`); }
      };
      if (Array.isArray(adj.corrections) && adj.corrections.length) {
        if (adj.corrections.length > MCP_LIMITS.maxCorrections) throw new ToolError(`At most ${MCP_LIMITS.maxCorrections} corrections`);
        step('Corrections', { input: 'correction', corrections: adj.corrections.map((c) => ({ field: c?.field, value: c?.value })) });
      }
      const items = [];
      if (isNum(adj.committed_credit_lines)) items.push({ field: 'balance.undrawnCommittedFacilities', value: adj.committed_credit_lines, committedBeyond12Months: true, evidence: 'entered through what_if (not documented)' });
      for (const d of adj.additional_debt ?? []) items.push({ field: 'balance.additionalDebt', type: d?.type, amount: d?.amount, ...(isNum(d?.due_within_12_months) ? { dueWithin12Months: d.due_within_12_months } : {}) });
      for (const o of adj.obligations_12m ?? []) items.push({ field: 'obligations.next12Months', type: o?.type, amount: o?.amount });
      if (items.length) step('Additional data', { input: 'additional', items });
      const re = adj.ebitda_restatement;
      if (re && typeof re === 'object') step('EBITDA restatement', { input: 'ebitda', cash: re.cash, ...(isNum(re.amount) ? { amount: re.amount } : { value: re.value }) });
      if (adj.confirm_no_borrowings === true) step('No borrowings confirmed', { input: 'confirmation', confirm: 'noBorrowings' });
      if (!applied.length) throw new ToolError('No adjustments given');
      const adjusted = C.adjustedScore(fileId);
      const score = adjusted?.score ?? null;
      const cats = (s) => Object.fromEntries(Object.entries(s?.categories ?? {}).map(([k, c]) => [CATEGORY_LABELS[k] ?? k, r2(c.cappedPoints)]));
      const filedFull = calculateFullScore(structuredClone(ev.statements), ev.industry ?? ev.result.detectedIndustry);
      return {
        company: ev.body.company, filing: ev.body.filing,
        filed_score: filed, filed_label: labelFor(filed)?.label ?? null,
        adjusted_score: adjusted?.total ?? null, adjusted_label: labelFor(adjusted?.total)?.label ?? null,
        change: isNum(adjusted?.total) && isNum(filed) ? adjusted.total - filed : null,
        categories: { filed: cats(filedFull), adjusted: cats(score) },
        applied,
        entries: C.entriesOnScore(fileId).map((e) => e.kind),
        main_drivers_after: score ? scoreDrivers(score, null).map((d) => fill(d.text, ABOUT_VALUES)) : [],
        note: 'Computed as the Adjustments tab computes it, and not saved. The Filed score never changes; in Keen an adjusted score is recorded with who entered each item and why.',
        notice: NOTICE
      };
    } finally {
      useStore(null);
      store.clear();
    }
  });
}

export async function callTool(name, args, deps) {
  if (name === 'get_statement_template') {
    return { ...templateBody(), correctable_fields: Object.entries(CORRECTABLE_FIELDS).map(([field, s]) => ({ field, label: s.label, group: s.group })),
      additional_debt_types: Object.fromEntries(Object.entries(DEBT_TYPES).map(([k, v]) => [k, v.label])),
      obligation_types: Object.fromEntries(Object.entries(OBLIGATION_TYPES).map(([k, v]) => [k, v.label])), notice: NOTICE };
  }
  if (name === 'score_company') {
    if (typeof args?.ticker !== 'string' || !args.ticker.trim()) throw new ToolError('ticker is required');
    return { ...(await evaluateSubject({ ticker: args.ticker }, deps)).body, notice: NOTICE };
  }
  if (name === 'score_statements') {
    if (!args?.statements || typeof args.statements !== 'object') throw new ToolError('statements are required (see get_statement_template)');
    return { ...(await evaluateSubject({ statements: args.statements, company_name: args.company_name }, deps)).body, notice: NOTICE };
  }
  if (name === 'explain_score') return explainOf(await evaluateSubject(args, deps));
  if (name === 'what_if') return whatIf(await evaluateSubject(args, deps), args?.adjustments);
  return undefined;
}

// ---------- the protocol ----------
const rpcError = (id, code, message, data) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message, ...(data ? { data } : {}) } });
const rpcResult = (id, result) => ({ jsonrpc: '2.0', id, result });

async function handleMessage(msg, deps) {
  if (!msg || typeof msg !== 'object' || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
    // a response or something else: nothing to answer for responses; an error for the rest
    if (msg && typeof msg === 'object' && msg.jsonrpc === '2.0' && ('result' in msg || 'error' in msg)) return null;
    return rpcError(msg?.id, -32600, 'Invalid Request');
  }
  const isNotification = !('id' in msg) || msg.id === null;
  const { id, method, params = {} } = msg;
  if (isNotification) return null;   // notifications/initialized, cancelled, ...: accepted, no answer
  try {
    if (method === 'initialize') {
      const asked = params?.protocolVersion;
      return rpcResult(id, { protocolVersion: MCP_PROTOCOL_VERSIONS.includes(asked) ? asked : MCP_PROTOCOL_VERSIONS[0],
        capabilities: { tools: { listChanged: false }, resources: { listChanged: false, subscribe: false } },
        serverInfo: { ...MCP_SERVER, websiteUrl: SITE_URL }, instructions: INSTRUCTIONS });
    }
    if (method === 'ping') return rpcResult(id, {});
    if (method === 'tools/list') return rpcResult(id, { tools: TOOLS });
    if (method === 'resources/list') return rpcResult(id, { resources: resourceList() });
    if (method === 'resources/templates/list') return rpcResult(id, { resourceTemplates: [] });
    if (method === 'prompts/list') return rpcResult(id, { prompts: [] });
    if (method === 'resources/read') {
      const c = typeof params?.uri === 'string' ? readResource(params.uri) : null;
      if (!c) return rpcError(id, -32002, 'Resource not found', { uri: params?.uri ?? null });
      return rpcResult(id, { contents: [c] });
    }
    if (method === 'tools/call') {
      const name = params?.name;
      if (!TOOLS.some((t) => t.name === name)) return rpcError(id, -32602, `Unknown tool: ${name}`);
      try {
        const out = await callTool(name, params?.arguments ?? {}, deps);
        return rpcResult(id, { content: [{ type: 'text', text: JSON.stringify(out, null, 2) }], structuredContent: out, isError: false });
      } catch (e) {
        if (!(e instanceof ToolError)) throw e;
        const out = { error: e.message, ...e.data, notice: NOTICE };
        return rpcResult(id, { content: [{ type: 'text', text: JSON.stringify(out, null, 2) }], structuredContent: out, isError: true });
      }
    }
    return rpcError(id, -32601, `Method not found: ${method}`);
  } catch {
    return rpcError(id, -32603, 'Internal error');
  }
}

const mcpLimiter = createRateLimiter({ perHour: MCP_LIMITS.perKeyPerHour });

// ({ method, headers, body }, env, deps) -> { status, headers, body (object | null) }.
// deps: { secStatements, limiter?, now? }
export async function mcpResponse({ method, headers = {}, body }, env, deps) {
  const json = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
  const keys = mcpKeys(env);
  if (!keys.length) return { status: 404, headers: json, body: { error: 'not_found' } };
  if (method === 'OPTIONS') return { status: 204, headers: { Allow: 'POST, OPTIONS' }, body: null };
  if (method !== 'POST') return { status: 405, headers: { ...json, Allow: 'POST' }, body: rpcError(null, -32000, 'Method not allowed: this server answers POST only (stateless, no event stream)') };
  const given = /^Bearer\s+(.+)$/i.exec(String(headers.authorization ?? ''))?.[1]?.trim();
  const key = keyMatches(given, keys);
  if (!key) return { status: 401, headers: { ...json, 'WWW-Authenticate': 'Bearer realm="keen"' }, body: rpcError(null, -32001, 'Unauthorized: send your Keen key as Authorization: Bearer <key>') };
  if (!(deps.limiter ?? mcpLimiter)(key)) return { status: 429, headers: { ...json, 'Retry-After': '3600' }, body: rpcError(null, -32000, 'Rate limited: try again in an hour') };
  if (body === undefined) return { status: 400, headers: json, body: rpcError(null, -32700, 'Parse error') };
  const d = { ...deps, now: deps.now ?? (() => new Date().toISOString()) };
  if (Array.isArray(body)) {
    if (!body.length || body.length > MCP_LIMITS.maxBatch) return { status: 400, headers: json, body: rpcError(null, -32600, 'Invalid Request') };
    const out = [];
    for (const m of body) { const r = await handleMessage(m, d); if (r) out.push(r); }   // one at a time: SEC reads are paced anyway
    return out.length ? { status: 200, headers: json, body: out } : { status: 202, headers: {}, body: null };
  }
  const r = await handleMessage(body, d);
  return r ? { status: 200, headers: json, body: r } : { status: 202, headers: {}, body: null };
}
