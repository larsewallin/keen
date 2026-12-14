// Vercel serverless function: POST /api/v1/what-if, Keen API v1 for agents (owner, 2026-12-13; server/keenAgentApi.js):
// the Adjusted score after adjustments, never saved. On API v1's keys (KEEN_API_KEYS).
import { handleKeenWhatIf } from '../../server/http.js';

export default function handler(req, res) {
    return handleKeenWhatIf(req, res, process.env);
}
