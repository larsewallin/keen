// Vercel serverless function: GET /api/v1/template, the statement lines and answers a caller of Keen API v1 sends for a
// company without a ticker (server/keenApi.js, docs/keen-api-2026-11.md). Off unless KEEN_API_KEYS is set.
import { handleKeenTemplate } from '../../server/http.js';

export default function handler(req, res) {
    return handleKeenTemplate(req, res, process.env);
}
