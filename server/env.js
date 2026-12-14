// Server environment for File's functions: FILE_SUPABASE_URL, FILE_SUPABASE_ANON_KEY, FILE_SUPABASE_SERVICE_ROLE_KEY
// (names no other project uses) and SEC_USER_AGENT. On Vercel: process.env. In dev the Vite server passes the values
// from .env.local (vite.config.js). Any other SUPABASE_* variable is ignored. Never log these values.
import { fileProjectProblem } from '../src/lib/fileProject.js';

const NAMES = ['FILE_SUPABASE_URL', 'FILE_SUPABASE_ANON_KEY', 'FILE_SUPABASE_SERVICE_ROLE_KEY'];

// configured: all three set (and the URL is File's project, else this throws). None set: local mode (configured
// false). Some but not all set: throws, so a half-configured server never falls back to the open local mode.
export function fileEnv(env = process.env) {
  const out = { url: env.FILE_SUPABASE_URL || '', anonKey: env.FILE_SUPABASE_ANON_KEY || '', serviceKey: env.FILE_SUPABASE_SERVICE_ROLE_KEY || '', secUserAgent: env.SEC_USER_AGENT || '' };
  const set = NAMES.filter((n) => env[n]);
  if (set.length === 0) return { ...out, configured: false };
  if (set.length < NAMES.length) throw configError(`Keen's Supabase settings are incomplete: ${NAMES.filter((n) => !env[n]).join(', ')} not set`);
  out.url = checkSupabaseUrl(out.url);
  return { ...out, configured: true };
}

// File's project API URL (https://yourprojectref000000.supabase.co) or a clear error naming what is wrong.
export function checkSupabaseUrl(url) {
  const problem = fileProjectProblem(url);
  if (problem) throw configError(problem);
  return new URL(url).origin;
}
const configError = (m) => Object.assign(new Error(m), { status: 500, code: 'not-configured' });
