// Vercel serverless function: POST /api/v1/read, Keen API v1 for agents (owner, 2026-12-13; server/keenAgentApi.js):
// a document read into proposed statements with the caller's own AI key (X-Keen-AI-Key, never stored). On API v1's keys (KEEN_API_KEYS).
import { handleKeenRead } from '../../server/http.js';

export default function handler(req, res) {
    return handleKeenRead(req, res, process.env);
}
