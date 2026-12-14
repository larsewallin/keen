// Vercel serverless function: POST /api/mcp, Keen for agents (owner, 2026-11-22; server/mcp.js, docs/keen-mcp-2026-11.md):
// the MCP server over stateless Streamable HTTP. Off unless KEEN_MCP_KEYS is set; each agent sends its key as the bearer.
import { handleMcp } from '../server/http.js';

export default function handler(req, res) {
    return handleMcp(req, res, process.env);
}
