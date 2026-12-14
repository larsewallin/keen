// Vercel serverless function: GET /api/admin, the internal calibration data for the Test results page. Admins only
// (app_admins, server/http.js); without File's Supabase configured it answers 404. The dev server mounts the same handler.
import { handleAdmin } from '../server/http.js';

export default function handler(req, res) {
    return handleAdmin(req, res, process.env);
}
