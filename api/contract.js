// Vercel serverless function: POST /api/contract { op, args } (the server-side file contract; requires sign-in).
// The dev server mounts the same handler (vite.config.js).
import { handleContract } from '../server/http.js';

export default function handler(req, res) {
    return handleContract(req, res, process.env);
}
