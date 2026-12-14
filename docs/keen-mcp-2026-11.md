# Keen for agents: the MCP server (owner, 2026-11-22)

Keen is usable by AI agents (Claude, ChatGPT, Cursor and any other MCP client) through a remote MCP server: a thin layer over Keen API v1 (`docs/keen-api-2026-11.md`). No score change: every tool runs the same code as API v1 and the app. Read-only: nothing is saved (no file, no organisation, no database row), so no database change.

Code: `server/mcp.js` (the protocol and the tools), `server/mcpDocs.js` (Documentation as resources), route `api/mcp.js`, tests `server/mcp.test.js`. API v1's scoring is shared through `evaluateTicker`, `evaluateStatements`, `tickerBody`, `uploadBody` and `templateBody` in `server/keenApi.js` (a refactor with no change to API v1's answers; `server/keenApi.test.js` unchanged and passing).

## Endpoint and keys

- `POST https://keencredit.co/api/mcp`: the Streamable HTTP transport in its stateless form. Each POST carries one JSON-RPC message (or a batch of up to 20) and is answered with `application/json`; notifications are answered 202 with no body. No session id and no server-sent stream: GET and DELETE answer 405. Protocol versions 2025-11-25, 2025-06-18 and 2025-03-26 (the client's if it asks for one of them, else the newest).
- `KEEN_MCP_KEYS` (Vercel, Production, server only): one or more keys, comma-separated, each at least 32 characters (`openssl rand -hex 32`). Unset: the endpoint answers 404. Separate from API v1's `KEEN_API_KEYS`, so an agent's key and an application's key are revoked separately. Revoke a key: remove it and redeploy.
- Each client sends `Authorization: Bearer <key>`; keys are compared in constant time on their hashes. A wrong key: 401 with `WWW-Authenticate: Bearer`.
- Limits: 600 requests an hour per key on each server instance; SEC reads through the shared cache (24 hours per ticker) and the shared 4-per-second limiter, like API v1.
- No runtime dependency: the protocol is answered directly. The official MCP SDK (`@modelcontextprotocol/sdk`, pinned) is a devDependency, used only by the test that connects a real client over HTTP.

## Tools

| Tool | Input | Answer |
|---|---|---|
| `score_company` | `ticker` | API v1's answer for the ticker, word for word (tested), and the disclaimer |
| `score_statements` | `statements` in the template's shape, `company_name` | API v1's answer for the statements (tested); blocked statements list the checks to correct |
| `get_statement_template` | none | API v1's template, plus the correctable fields and the additional-debt and obligation types |
| `explain_score` | `ticker` or `statements` | The score; each category's points; the sum, the industry-risk level and multiplier, each binding limit; every scored ratio with its value, its benchmarks (the engine's rows for the score's industry, size band and sub-sector; tested), where the value sits, its points as the Score tab shows them, its inputs and their sources; Scale; every score limit and whether it applies; points with an input; the information ratios; what could raise the score |
| `what_if` | `ticker` or `statements`, `adjustments` | The Filed and Adjusted scores, each category before and after, the entries applied. Adjustments: an EBITDA restatement (amount or value, cash or not), corrections, additional debt, 12-month obligations, undrawn committed credit lines, a no-borrowings confirmation |

`what_if` runs the file contract (`src/lib/fileContract.js`: `openFile` / `openUploadFile`, `enter`, `adjustedScore`) on a throwaway in-memory store, one call at a time, and drops it: the same computation as the Adjustments tab, never saved. Its monotonicity holds as in the app (tested: credit lines and a one-time item never lower the score, added debt and obligations never raise it). Refusals (a ratio corrected directly, an operating lease as a 12-month obligation, an unknown field) come back as tool errors with the contract's reason.

Every tool result carries the disclaimer ("Not a credit rating. For corporates' internal analysis use only. Not for banks or financial institutions."). The tool descriptions say the score is from published rules, not a credit rating, and not for decisions about individuals. Refusals and SEC busy are tool errors (`isError: true`, with the reason and, for SEC busy, `retry_after_seconds: 120`), so the agent can say why.

## Resources

- `keen://documentation`: the contents, one line per section with its URI; `keen://documentation/<n>-<title>`: each of the 15 sections of Documentation, rendered as `docs/documentation.md` renders it (tested word for word).
- `keen://score-labels`: the six ranges, their labels and the measured 12- and 24-month hard-event rates.
- `keen://industries`: every sub-sector, its industry and whether Keen scores it.

No benchmark source word appears in any tool, result or resource (tested against `SOURCE_WORDS`, `scripts/bundle-scan.mjs`).

## Discovery

- `https://keencredit.co/llms.txt`: what Keen is, the disclaimer, the MCP endpoint and tools, the API.
- `https://keencredit.co/openapi.json`: API v1 described in OpenAPI 3.1.

## Connecting a client

Claude Code: `claude mcp add --transport http keen https://keencredit.co/api/mcp --header "Authorization: Bearer <key>"`.

Claude Desktop and other clients that take a JSON config: a remote server with the URL and the header, for example through `mcp-remote`:

```json
{ "mcpServers": { "keen": { "command": "npx", "args": ["-y", "mcp-remote", "https://keencredit.co/api/mcp", "--header", "Authorization: Bearer ${KEEN_KEY}"], "env": { "KEEN_KEY": "<key>" } } } }
```

## Later (not built)

- OAuth sign-in tied to Keen accounts, for adding Keen as a connector in the Claude app without a key, and so an agent can act on a user's saved scores (entries, signatures) under their account.
- Payment experience in `what_if` (a default's cap), and an upload's document reading through MCP (the agent reads the document itself today).
