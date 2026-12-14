// Vercel serverless function: POST /api/v1/explain, Keen API v1 for agents (owner, 2026-12-13; server/keenAgentApi.js):
// the full breakdown of a score. On API v1's keys (KEEN_API_KEYS).
import { handleKeenExplain } from '../../server/http.js';

export default function handler(req, res) {
    return handleKeenExplain(req, res, process.env);
}
