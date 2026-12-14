// Vercel serverless function: POST /api/access-request, a request for beta access from the signed-out sign-in page
// (server/accessRequests.js). The dev server mounts the same handler.
import { handleAccessRequest } from '../server/http.js';

export default function handler(req, res) {
    return handleAccessRequest(req, res, process.env);
}
