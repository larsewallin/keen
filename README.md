# Keen

A transparent, deterministic credit score for short-term trade credit. Keen scores a company from 0 to 100 from its annual financial statements: a US-listed company from its latest SEC 10-K, any other company from its statements. Every point follows a published rule, the same inputs always give the same score, and the score is tested against what actually happened to companies afterwards.

**Not a credit rating. For corporates' internal analysis use only. Not for banks or financial institutions. Not for decisions about individuals.**

- **Documentation:** [docs/documentation.md](docs/documentation.md): how a score is computed, from which data, and how it is validated.
- **API:** [docs/keen-api-2026-11.md](docs/keen-api-2026-11.md), described in [public/openapi.json](public/openapi.json).
- **For AI agents (MCP):** [docs/keen-mcp-2026-11.md](docs/keen-mcp-2026-11.md).
- **Hosted Keen:** https://keencredit.co (invite-only).

## What is here

| Folder | What it holds |
|---|---|
| `scoring-engine/` | The scoring engine: plain ES modules, no network, no clock, no randomness. Ratios, benchmarks by industry and size, points, the rules after the categories (caps and ceilings), input states, adjustments. The single source of truth for every score |
| `statements/` | Reading statements: SEC EDGAR (XBRL facts and the printed statements) into one statement shape; the upload template and its checks for companies without a ticker; runtime data checks |
| `server/`, `api/` | The server functions (Vercel): statements, the file contract (Filed, Adjusted and Signed scores), the API (`/api/v1/*`) and the MCP server (`/api/mcp`), the document reader |
| `src/` | The web app (Vite + React, plain JavaScript) and the Documentation's content |
| `supabase/` | Database migrations, each with its rollback |
| `templates/` | The Excel statement template |

## Running it

```
npm install
npm run dev        # http://localhost:5173, local mode (no accounts; files in the browser)
npm test           # the test suites, offline (fixtures are recorded or synthetic)
npm run verify     # the engine on synthetic fixtures
```

Settings in `.env.local` (example in `.env.local.example`):
- `SEC_USER_AGENT` ("Your Company you@example.com"): SEC asks every caller to name itself.
- Accounts (optional): your own Supabase project. Set `FILE_SUPABASE_URL`, `FILE_SUPABASE_ANON_KEY` and `FILE_SUPABASE_SERVICE_ROLE_KEY`, put your project's ref in `src/lib/fileProject.js` (`FILE_PROJECT_REF`: the app refuses any other project), and apply the migrations in `supabase/migrations/` in order.
- AI (optional, for reading uploaded documents): `FILE_AI=on` and your own `FILE_ANTHROPIC_API_KEY`. API callers can instead send their own key per request (`X-Keen-AI-Key`, used for that request only and never stored). The score itself never uses AI.
- API and MCP keys: `KEEN_API_KEYS` and `KEEN_MCP_KEYS` (comma-separated, each at least 32 characters, e.g. `openssl rand -hex 32`).

## How the numbers are sourced

Every number in the engine (benchmark point, threshold, weight, multiplier, cap) has a recorded source, date and method, or is marked as Keen's judgment where no source exists. The numbers are all here, in the code. The Documentation labels each benchmark "Industry data" or "Keen's assessment"; the detailed citations are kept in Keen's private source register. External credit ratings are never inputs, never tuning targets, and are not published here.

## Validation

The score was tested against US 10-K filers from 2015 to 2025 and the hard events that followed within 12 and 24 months (bankruptcy, payment default, distressed exchange, going-concern doubt). The measured results, including the event rates for each score range, are in the Documentation. Changes to the rules are adopted only after the same test (the look-back guard); the look-back's data and scripts are not part of this repository.

## Contributing and security

See [CONTRIBUTING.md](CONTRIBUTING.md) and [SECURITY.md](SECURITY.md).

## Licence

Apache License 2.0: see [LICENSE](LICENSE) and [NOTICE](NOTICE).
