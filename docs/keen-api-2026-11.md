# Keen API v1 (owner, 2026-11-13)

Server-to-server scoring for other applications (first caller: CreditPilot). Code: `server/keenApi.js`, route `api/v1/score.js`, tests `server/keenApi.test.js`. No score change: the answer is the Filed score, computed exactly as opening a file does (`industryOf(profile)` then `calculateFullScore`). Nothing is saved.

## Switch and keys

- `KEEN_API_KEYS` (Vercel, Production, server only): one or more keys, comma-separated, each at least 32 characters (make one with `openssl rand -hex 32`). Unset: the route answers 404.
- Each caller sends `Authorization: Bearer <key>`. Keys are compared in constant time on their hashes.
- Revoke a key: remove it from `KEEN_API_KEYS` and redeploy.
- Limits: 600 requests an hour per key on each server instance; SEC reads go through the shared cache (24 hours per ticker) and the shared 4-per-second limiter, like signed-in users.

## POST /api/v1/score

Request (JSON):
```json
{ "request_id": "optional, echoed back", "company": { "ticker": "AAPL", "legal_name": "optional", "country_code": "optional" } }
```
Other fields (financials, requested_limit, currency) are accepted and ignored in v1.

200:
```json
{
  "request_id": "…",
  "score": 69,
  "band": "Adequate",
  "label": "Adequate",
  "model_version": "keen-r120",
  "as_of": "2025-09-27",
  "company": { "ticker": "AAPL", "name": "Apple Inc.", "cik": "0000320193" },
  "filing": { "form": "10-K", "fiscal_year": 2025, "accession": "…", "filed": "2025-10-31" },
  "industry": "Technology",
  "subsector": "T3",
  "reason_codes": [{ "code": "WEAK_CURRENT_RATIO", "text": "Current ratio 0.89", "direction": "negative" }],
  "data_used": ["sec_10k"],
  "read_at": "…",
  "warnings": [],
  "notice": "Not a credit rating. For corporates' internal analysis use only."
}
```
- `score`: 0–100, higher is stronger; the label is the score label shown in Keen (`src/content/scoreLabels.js`). `band` repeats the label for callers written against the draft contract.
- `reason_codes` (at most 5): caps and binding ceilings first (`GOING_CONCERN`, `DISTRESS_CAP`, `NEGATIVE_EQUITY`, `CEILING_<ID>`), then the weakest scored ratios (`MISSING_<RATIO>`, `WEAK_<RATIO>`: missing or at most 35% of their points), then the strongest (`STRONG_<RATIO>`: at least 90%). Text from the Score page's labels and formats.
- `warnings`: failed runtime data checks ("Data check failed: …").

Errors:
- 401 `unauthorized`, 405 `method_not_allowed`, 400 `invalid_input`, 429 `rate_limited` (Retry-After 3600).
- 422 `insufficient_data` with `reason`: no ticker or a private id (`no-ticker`), or Keen's refusals (`unknown-ticker`, `no-10k`, `foreign-filer`, `non-usd`, `missing-required`, `bank`, `not-covered`, `classification-needed`). The caller falls back to its next source.
- 503 `unavailable` with `reason: sec-busy` (Retry-After 120); 502 `unavailable` otherwise.

## Companies without a ticker: statements (owner, 2026-11-13)

A private company (or any company without a ticker) is scored from its statements, sent in the upload template's shape (the same object the Excel template and the app's upload route produce): `statements: { version, answers, current, prior, earlierYears }`. Keen runs the app's upload path (`statements/upload-rules.js` `scoreUpload`: the adapter, its checks, the upload rules, the engine and the 70-point minimum coverage), with the request time as the read date, so the staleness ceiling counts from it. No score change: the score is the one the same statements get when uploaded in the app. A ticker wins when both are sent. Nothing is saved.

- `GET /api/v1/template` (same key): the template version, every line (key, label, statement, sign, scored, required, parts), the prior-year keys, statuses (value, derived, approximate, none, notProvided), units, bases, the accepted framework and currency, the scored sub-sectors (id, name, industry) and the required answers. A caller builds its form from it, so the form cannot drift from what Keen reads.
- 200: the same body as for a ticker, with `company.ticker` null, `company.name` from `company.legal_name`, `as_of` the fiscal year end, `filing: { form: "statements", basis, fiscal_year }`, `data_used: ["statements"]`, `warnings` the flagged checks.
- 422 `insufficient_data` reasons: the refusals (`framework`: US GAAP only, `currency`: USD only, `bank`, `not-covered`, `classification-needed`), `blocked` (with `checks`: the balance, period, sign, answer and status checks to correct), `needs-confirmation` (the units), `not-enough-data` (no cash-flow statement, a required line missing, or under 70 points with an input; `points_with_input`).

## For agents (owner, 2026-12-13)

Built for a credit-analyst agent that calls Keen over HTTP (`server/keenAgentApi.js`, tests `server/keenAgentApi.test.js`). Same keys (`KEEN_API_KEYS`), limits and scoring path as `POST /api/v1/score`; no score change. Each endpoint gives the same answer as the matching MCP tool (`docs/keen-mcp-2026-11.md`), tested.

| Endpoint | Body | Answer |
|---|---|---|
| `POST /api/v1/explain` | `{ request_id?, company: { ticker } }` or `{ request_id?, company: { legal_name }, statements }` | The score with its full breakdown: categories, sum, industry-risk level and multiplier, limits; every scored ratio with value, benchmarks, position, points, inputs; score limits; coverage; information ratios; what could raise the score |
| `POST /api/v1/what-if` | the subject as above, plus `adjustments` | The Filed and Adjusted scores, each category before and after, the entries applied; never saved. `adjustments`: `ebitda_restatement { amount or value, cash }`, `corrections [{ field, value }]`, `additional_debt [{ type, amount, due_within_12_months? }]`, `obligations_12m [{ type, amount }]`, `committed_credit_lines`, `confirm_no_borrowings` (types and fields: `GET /api/v1/template` and the MCP tool get_statement_template) |
| `POST /api/v1/read` | `{ request_id?, document: { name, content_base64 } }` with the header `X-Keen-AI-Key` | A document (PDF, JPEG or PNG photo, Excel, CSV, Word) read into proposed statements in the template's shape, every line with its printed sources (page, printed figure, label, period, verified), the checks, the lines to review, the reader's model and pages, and the tokens used. Never a score: check the lines, then send the statements to `POST /api/v1/score` |

Errors as for `/score` (401, 405, 400 `invalid_input`, 422 `insufficient_data` with `reason`, 429, 502 / 503). `/read` adds 400 `ai_key_required` / `invalid_ai_key`, 413 `too_large` (about 3 MB hosted: Vercel's 4.5 MB body limit less base64), 415 `unsupported_document`, 422 `unreadable` (with the reader's reason), 429 `ai_rate_limited`, 502 `ai_unavailable`.

### Bring your own AI key (`/api/v1/read`)

- Send your own Anthropic API key in the `X-Keen-AI-Key` header with each read. Keen uses it for that request only: it builds an AI client for the request and drops it at the end. The key is never stored (no database row, no file), never logged (the server takes the header out of the request before anything else reads it, and `server/ai.js` reports a provider error by its class name and HTTP status only), never returned in an answer or an error, and never sent anywhere but Anthropic's API, over HTTPS.
- Keen's own key (`FILE_ANTHROPIC_API_KEY`) is never used for API callers: you pay your provider for your reading, and nothing of yours is held by Keen.
- Off unless `KEEN_API_READ=on`; 30 reads an hour per Keen key. The model is Keen's reading model (`FILE_AI_MODEL`).
- An agent that reads documents itself does not need `/read`: send the figures to `/score` as statements, and Keen makes no AI call at all.
- Self-hosted Keen (open source): set `FILE_ANTHROPIC_API_KEY` in your own environment for the app's reader; `/read` works the same with a per-request key.

### Fields for the credit-analyst agent (draft, owner to provide)

The answers above are complete for scoring and explaining. Fields the agent needs beyond them will be added here when the owner provides them; a proposed starting list, for review:
- Request: `requested_limit` and `currency` (accepted and ignored today), `terms_days`, the customer's own `payment_experience` (days beyond terms, defaults: the Adjustments tab's payment entry), `as_of` for a re-score on a past read.
- Answer: `score_change` against the caller's last score for the company, `next_filing_expected`, the red flags with their measured frequencies (the app's high flags), and a short plain-language `summary` built from the reasons (deterministic, no AI).

## Not in v1
- Webhooks and a re-score feed: the caller re-scores on its own schedule (CreditPilot: monthly and after a new 10-K).
