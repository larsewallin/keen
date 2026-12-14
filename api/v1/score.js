// Vercel serverless function: POST /api/v1/score, Keen's API for other applications (owner, 2026-11-13;
// server/keenApi.js, docs/keen-api-2026-11.md): a company's ticker -> its Filed score from the latest 10-K. Off unless
// KEEN_API_KEYS is set; each caller sends its key as the bearer.
import { handleKeenScore } from '../../server/http.js';

export default function handler(req, res) {
    return handleKeenScore(req, res, process.env);
}
