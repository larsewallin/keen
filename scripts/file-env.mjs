// File's keys for scripts, from .env.local only (FILE_SUPABASE_*; the shell's variables are never read). Refuses any
// project other than File's (src/lib/fileProject.js). Never print these values.
import fs from 'node:fs';
import { fileEnv } from '../server/env.js';

export function readEnvFile(path = '.env.local') {
  const out = {};
  for (const line of fs.readFileSync(path, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*)\s*$/);
    if (m) out[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
  return out;
}

export function fileEnvFromFile(path = '.env.local') {
  const e = fileEnv(readEnvFile(path));
  if (!e.configured) throw new Error(`${path} needs FILE_SUPABASE_URL, FILE_SUPABASE_ANON_KEY and FILE_SUPABASE_SERVICE_ROLE_KEY`);
  return { url: e.url, anonKey: e.anonKey, serviceKey: e.serviceKey, secUserAgent: e.secUserAgent };
}
