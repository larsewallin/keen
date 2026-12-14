# Security

Please report a vulnerability privately, not in a public issue: use GitHub's "Report a vulnerability" (Security tab) on this repository. You will get an answer within a few working days.

## How Keen handles secrets

- Server keys (`FILE_SUPABASE_SERVICE_ROLE_KEY`, `FILE_ANTHROPIC_API_KEY`, `KEEN_API_KEYS`, `KEEN_MCP_KEYS`, `CRON_SECRET`) are server only: never bundled for the browser (no `VITE_` prefix anywhere), never logged. `scripts/bundle.test.js` scans every build.
- API and MCP keys are compared in constant time on their hashes.
- A caller's own AI key (`X-Keen-AI-Key` on `POST /api/v1/read`) is used for that request only: taken out of the request before anything else reads it, never stored, logged or returned, and a provider error is reported by its class and HTTP status only (`server/keenAgentApi.js`, tested in `server/keenAgentApi.test.js`).
- Every database table has row-level security: a signed-in user reads only their own organisation's rows; nobody writes with the anon key or a user token (`scripts/rls-live-test.mjs`).
- Uploaded documents are parsed by built-in, limited readers (size, entries, decompression, no DTD or entities); a PDF is opened with scripting off.
