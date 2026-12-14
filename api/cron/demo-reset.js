// Vercel cron (vercel.json, hourly): the demo's nightly reset at New York midnight (owner, 2026-11-09; server/demoReset.js).
// Protected by CRON_SECRET; without it set, the route does nothing. The dev server mounts the same handler.
import { handleDemoReset } from '../../server/http.js';

export default function handler(req, res) {
    return handleDemoReset(req, res, process.env);
}
