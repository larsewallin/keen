// The AI summary's server call (docs/ai-summary-plan-2026-10.md): Keen's server only, through Keen's AI usage module
// (server/ai.js: the key, the FILE_AI switch, the model setting, the per-organisation log). The feature is on only when
// AI is on AND FILE_AI_SUMMARY=on.
import { SYSTEM_PROMPT, OUTPUT_SCHEMA, AI_SUMMARY } from '../src/lib/aiSummary/prompt.js';
import { rowsForModel } from '../src/lib/aiSummary/rows.js';
import { findingsForModel } from '../src/lib/reviewNotes/findings.js';

export class SummaryError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

// env: process.env (or the dev server's values). ai: server/ai.js createAi(env, { db }). Returns null without AI.
export function createSummarizer(env = process.env, { ai = null } = {}) {
  if (!ai) return null;
  return {
    enabled: ai.on && env.FILE_AI_SUMMARY === 'on',
    model: ai.model,
    // One call; the parsed JSON, the model that answered, and usage. Throws SummaryError on a refusal, a cut-off or an
    // unreadable answer, and on any API error (its class name only: the message can carry request details).
    // input: { rows, findings } (src/lib/reviewNotes/findings.js buildReview); ctx: the signed-in user's (the log's organisation)
    async write({ rows, findings }, ctx) {
      let response;
      try {
        response = await ai.call(ctx, { purpose: 'review-notes', beta: true, params: {
          max_tokens: AI_SUMMARY.maxTokens,
          betas: ['server-side-fallback-2026-07-01'],
          fallbacks: 'default',
          system: SYSTEM_PROMPT,
          output_config: { effort: AI_SUMMARY.effort, format: { type: 'json_schema', schema: OUTPUT_SCHEMA } },
          messages: [{ role: 'user', content: JSON.stringify({ findings: findingsForModel(findings), rows: rowsForModel(rows) }) }]
        } });
      } catch (e) {
        throw new SummaryError(e?.code === 'ai-cap' || e?.code === 'ai-off' || e?.code === 'ai-log' ? e.code : 'api-error', e?.message ?? 'Error');
      }
      if (response.stop_reason === 'refusal') throw new SummaryError('refusal', `declined${response.stop_details?.category ? ` (${response.stop_details.category})` : ''}`);
      if (response.stop_reason === 'max_tokens') throw new SummaryError('cut-off', 'the answer was cut off');
      const text = (response.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('');
      let output;
      try { output = JSON.parse(text); } catch { throw new SummaryError('unreadable', 'the answer was not the JSON asked for'); }
      const fallbackUsed = (response.usage?.iterations ?? []).some((x) => x.type === 'fallback_message');
      return { output, model: response.model ?? ai.model, fallbackUsed,
        usage: { input: response.usage?.input_tokens ?? null, output: response.usage?.output_tokens ?? null } };
    }
  };
}
