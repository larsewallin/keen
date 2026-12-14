// Vercel serverless function: POST /api/signin, the sign-in page's first step (server/demo.js): the shared demo's address
// gets a demo session, every other address { method: 'email' } (the page then sends the normal sign-in email). The dev
// server mounts the same handler.
import { handleSignIn } from '../server/http.js';

export default function handler(req, res) {
    return handleSignIn(req, res, process.env);
}
