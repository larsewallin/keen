// Vercel serverless function: /api/v1/cases and every path under it (vercel.json rewrites /api/v1/cases/<path> here as
// ?p=<path>), Keen API v1's cases and adjustments (owner's draft contract, 2026-12-13; server/keenCases.js). On API v1's
// keys (KEEN_API_KEYS); off unless KEEN_API_CASES=on.
import { handleKeenCases } from '../../server/http.js';

export default function handler(req, res) {
    return handleKeenCases(req, res, process.env);
}
