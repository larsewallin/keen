// Vercel serverless function: GET /api/statements?ticker=XXX (SEC EDGAR statements, server side). Requires a signed-in
// user once File's Supabase project is configured (server/http.js); served through the shared cache and limiter.
// The dev server mounts this same module (vite.config.js). Needs SEC_USER_AGENT in the environment.
import { handleStatements } from '../server/http.js';

export default function handler(req, res) {
    return handleStatements(req, res, process.env);
}
