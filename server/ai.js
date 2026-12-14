// Keen's AI usage (owner, 2026-10-22): one module for every call to Anthropic's API, shared by the any-format reader and
// the Review notes. Server only.
//  - The key: Keen's own, FILE_ANTHROPIC_API_KEY, from Vercel's settings (never VITE_, never sent to the browser, never
//    logged). A caller's own key (owner, 2026-12-13): POST /api/v1/read makes a client from the X-Keen-AI-Key header for
//    that request only (server/keenAgentApi.js), never stored or logged; Keen's key is never used for API callers.
//  - One switch: FILE_AI=on, or no AI call is made anywhere (each feature has its own switch as well, e.g. FILE_AI_SUMMARY).
//  - The model in one setting: FILE_AI_MODEL (default below).
//  - Every call logged per organisation (ai_calls, 20261023120000_ai_calls.sql): purpose, model, tokens, cost, outcome.
//    A call whose log cannot be written fails closed: the usage check runs on the same table before every call.
//  - A monthly cap per organisation on documents read (FILE_AI_MONTHLY_DOCUMENTS, 50 in the beta), none for the
//    organisations in FILE_AI_UNCAPPED_ORGS (the owner's).
// Determinism stays as designed: the AI only proposes; nothing in scoring-engine/ calls this module, and re-scoring never
// re-runs it.
import Anthropic from '@anthropic-ai/sdk';

export const AI_DEFAULTS = Object.freeze({
    model: 'claude-opus-5-5',            // measured in the any-format step 0 (owner, 2026-10-22, question 10)
    monthlyDocuments: 50,                // per organisation, the beta (owner, 2026-10-22, question 9)
    // US dollars per million tokens [input, output], for the log's cost. Opus 5.5 at the conservative $5 / $25 the step 0
    // used (third-party trackers list $4 / $20; Anthropic's own page not checked); FILE_AI_PRICE overrides ("5,25").
    // An unknown model is logged with its tokens and a null cost.
    prices: Object.freeze({ 'claude-opus-5-5': Object.freeze([5, 25]) })
});
export const AI_PURPOSES = Object.freeze(['review-notes', 'document-read']);

export class AiError extends Error {
    constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}

const ORG_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const orgList = (s) => [...new Set(String(s ?? '').split(/[\s,]+/).map((x) => x.trim().toLowerCase()).filter((x) => ORG_ID_RE.test(x)))];
const positiveInt = (s, d) => (/^\d+$/.test(String(s ?? '').trim()) ? Number(String(s).trim()) : d);
const priceOf = (env, model) => {
    const m = /^\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*$/.exec(String(env.FILE_AI_PRICE ?? ''));
    return m ? [Number(m[1]), Number(m[2])] : AI_DEFAULTS.prices[model] ?? null;
};

// The settings, from the environment (no secrets in the result)
export function aiSettings(env = process.env) {
    const model = String(env.FILE_AI_MODEL ?? '').trim() || AI_DEFAULTS.model;
    return Object.freeze({
        switchedOn: env.FILE_AI === 'on',
        hasKey: !!env.FILE_ANTHROPIC_API_KEY,
        model,
        monthlyDocuments: positiveInt(env.FILE_AI_MONTHLY_DOCUMENTS, AI_DEFAULTS.monthlyDocuments),
        uncappedOrgs: Object.freeze(orgList(env.FILE_AI_UNCAPPED_ORGS)),
        price: priceOf(env, model)
    });
}
export const costOf = (usage, price) => (price && usage ? +(((usage.input_tokens ?? 0) * price[0] + (usage.output_tokens ?? 0) * price[1]) / 1e6).toFixed(6) : null);
export const monthStart = (date) => `${date.toISOString().slice(0, 7)}-01T00:00:00.000Z`;

// createAi(env, { db, client, now }) -> { on, model, settings, usage(orgId), call(ctx, request) }
//   db: server/supabaseDb.js or memoryDb.js (aiCallAdd, aiUsageSince). client: an Anthropic client (tests pass a fake).
export function createAi(env = process.env, { db = null, client = null, now = () => new Date() } = {}) {
    const settings = aiSettings(env);
    const on = settings.switchedOn && (settings.hasKey || !!client) && !!db;
    let anthropic = client;
    const api = () => (anthropic ??= new Anthropic({ apiKey: env.FILE_ANTHROPIC_API_KEY, maxRetries: 2, timeout: 10 * 60_000 }));
    const capped = (orgId) => !settings.uncappedOrgs.includes(String(orgId).toLowerCase());

    // this calendar month's use (UTC) of one organisation
    async function usage(orgId) {
        const u = await db.aiUsageSince(orgId, monthStart(now()));
        const limit = capped(orgId) ? settings.monthlyDocuments : null;
        return { documents: u.documents, calls: u.calls, costUsd: u.costUsd, limit, remaining: limit == null ? null : Math.max(0, limit - u.documents) };
    }

    // One call. ctx: { org: { org_id }, user: { id } }. request: { purpose, params (the Messages API body without the
    // model), beta (the beta endpoint), stream (for long answers), document: { id, counts } (a document read: its upload id,
    // and whether this call counts as reading a new document; a second reading of the same document does not) }.
    // Returns the API's message. Throws AiError: ai-off (409), ai-cap (429), ai-log (500); an API error is logged and
    // rethrown as AiError ai-api (502) with its class name only.
    async function call(ctx, { purpose, params, beta = false, stream = false, document = null }) {
        if (!on) throw new AiError(409, 'ai-off', 'AI is switched off');
        if (!AI_PURPOSES.includes(purpose)) throw new AiError(400, 'ai-purpose', `Unknown AI purpose ${purpose}`);
        const orgId = ctx?.org?.org_id;
        if (!orgId) throw new AiError(400, 'ai-org', 'An AI call needs an organisation');
        let u;
        try { u = await usage(orgId); } catch { throw new AiError(500, 'ai-log', 'The AI usage log cannot be read: no call is made'); }
        if (document?.counts && u.limit != null && u.documents >= u.limit) {
            throw new AiError(429, 'ai-cap', `Your organisation has read ${u.documents} documents this month, the limit is ${u.limit}. The limit resets on the 1st.`);
        }
        const body = { ...params, model: settings.model };
        const messages = beta ? api().beta.messages : api().messages;
        const t0 = now();
        let res = null, error = null;
        try { res = stream ? await messages.stream(body).finalMessage() : await messages.create(body); }
        catch (e) { error = `${e?.constructor?.name ?? 'Error'}${e?.status ? ` (HTTP ${e.status})` : ''}`; }
        const row = {
            org_id: orgId, user_id: ctx?.user?.id ?? null, purpose, model: res?.model ?? settings.model,
            input_tokens: res?.usage?.input_tokens ?? null, output_tokens: res?.usage?.output_tokens ?? null,
            cost_usd: costOf(res?.usage, settings.price), document_id: document?.id ?? null, counts_document: !!(document?.counts && res),
            outcome: error ? 'error' : res.stop_reason ?? 'unknown', error, ms: Math.max(0, now() - t0)
        };
        try { await db.aiCallAdd(row); } catch { throw new AiError(500, 'ai-log', 'The AI call could not be logged'); }
        if (error) throw new AiError(502, 'ai-api', error);
        return res;
    }
    return { on, model: settings.model, settings, usage, call };
}

// The offline scripts' log (scripts/ai-summary-samples.mjs, ai-review-batch.mjs; the any-format measurements): the same
// rows as ai_calls, one JSON line each, in a local file (.cache/ is gitignored), under the organisation 'local-scripts'.
export const SCRIPT_CTX = Object.freeze({ org: Object.freeze({ org_id: 'local-scripts' }), user: null });
export async function scriptAi(env, { path = '.cache/ai-calls.jsonl', client = null } = {}) {
    const fs = await import('node:fs');
    const db = {
        async aiCallAdd(row) { fs.mkdirSync(path.replace(/\/[^/]*$/, '') || '.', { recursive: true }); fs.appendFileSync(path, `${JSON.stringify({ ...row, created_at: new Date().toISOString() })}\n`); },
        async aiUsageSince(orgId, since) {
            const rows = fs.existsSync(path) ? fs.readFileSync(path, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((r) => r.org_id === orgId && r.created_at >= since) : [];
            return { documents: rows.filter((r) => r.counts_document).length, calls: rows.length, costUsd: +rows.reduce((a, r) => a + (r.cost_usd ?? 0), 0).toFixed(6) };
        }
    };
    return createAi({ ...env, FILE_AI: 'on' }, { db, client });
}
