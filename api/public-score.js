// Vercel serverless function: GET /api/public-score, the public home page's score (owner, 2026-11-08; server/publicScore.js):
// off unless FILE_PUBLIC_SCORING=on; signed out; the Turnstile check and the per-visitor and global limits first. The dev
// server mounts the same handler.
import { handlePublicScore } from '../server/http.js';

export default function handler(req, res) {
    return handlePublicScore(req, res, process.env);
}
