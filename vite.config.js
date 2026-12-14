import fs from 'node:fs';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { handleAccessRequest, handleAdmin, handleContract, handlePublicScore, handleSignIn, handleStatements, handleDemoReset, handleKeenScore, handleKeenTemplate, handleMcp, handleKeenExplain, handleKeenWhatIf, handleKeenRead, handleKeenCases } from './server/http.js';
import { fileEnv } from './server/env.js';

// File's settings: FILE_SUPABASE_URL, FILE_SUPABASE_ANON_KEY, FILE_SUPABASE_SERVICE_ROLE_KEY (names no other project
// uses; CreditPilot's SUPABASE_* are never read) and SEC_USER_AGENT. From the .env files first, else the process
// environment (Vercel). Values are passed explicitly and never logged. Only the URL and the public anon key reach the
// browser, through `define` below; the service-role key never does (no envPrefix for FILE_).
const SERVER_KEYS = ['SEC_USER_AGENT', 'FILE_SUPABASE_URL', 'FILE_SUPABASE_ANON_KEY', 'FILE_SUPABASE_SERVICE_ROLE_KEY', 'FILE_ANTHROPIC_API_KEY', 'FILE_AI', 'FILE_AI_MODEL', 'FILE_AI_MONTHLY_DOCUMENTS', 'FILE_AI_UNCAPPED_ORGS', 'FILE_AI_PRICE', 'FILE_AI_SUMMARY', 'FILE_UPLOADS', 'FILE_UPLOADS_ORGS', 'FILE_PDF_READ', 'FILE_CONFIRM_ALL_ORGS', 'FILE_UNDOCUMENTED_LIMIT', 'FILE_SECOND_APPROVAL', 'FILE_DEMO_EMAIL', 'FILE_DEMO_DAILY_CAP', 'FILE_PUBLIC_SCORING', 'FILE_TURNSTILE_SITE_KEY', 'FILE_TURNSTILE_SECRET', 'CRON_SECRET', 'KEEN_API_KEYS'];   // server only: never reach the browser
function serverEnvFromFile(mode) {
  const fromFile = {};
  for (const name of ['.env', '.env.local', `.env.${mode}`, `.env.${mode}.local`]) {
    if (!fs.existsSync(name)) continue;
    for (const line of fs.readFileSync(name, 'utf8').split('\n')) {
      const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*)\s*$/);
      if (m && SERVER_KEYS.includes(m[1])) fromFile[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
    }
  }
  return fromFile;
}

// Dev only: serve /api/statements, /api/contract and /api/admin from the same handlers Vercel deploys (api/*.js -> server/http.js).
function fileApiDev(env) {
  return {
    name: 'file-api',
    configureServer(server) {
      const run = (handler) => (req, res) => {
        handler(req, res, env).catch((e) => { res.statusCode = 500; res.end(JSON.stringify({ error: { code: 'server-error', message: String(e?.message || e) } })); });
      };
      server.middlewares.use('/api/statements', run(handleStatements));
      server.middlewares.use('/api/contract', run(handleContract));
      server.middlewares.use('/api/access-request', run(handleAccessRequest));
      server.middlewares.use('/api/signin', run(handleSignIn));
      server.middlewares.use('/api/public-score', run(handlePublicScore));
      server.middlewares.use('/api/v1/score', run(handleKeenScore));
      server.middlewares.use('/api/v1/template', run(handleKeenTemplate));
      server.middlewares.use('/api/mcp', run(handleMcp));
      server.middlewares.use('/api/v1/explain', run(handleKeenExplain));
      server.middlewares.use('/api/v1/what-if', run(handleKeenWhatIf));
      server.middlewares.use('/api/v1/read', run(handleKeenRead));
      server.middlewares.use('/api/v1/cases', run((req, res, e) => handleKeenCases(Object.assign(req, { url: `/api/v1/cases${req.url === '/' ? '' : req.url}` }), res, e)));
      server.middlewares.use('/api/cron/demo-reset', run(handleDemoReset));
      server.middlewares.use('/api/admin', run((req, res, e) => handleAdmin(req, res, e, { local: true })));
    }
  };
}

export default defineConfig(({ mode }) => {
  const loaded = loadEnv(mode, process.cwd(), '');
  const fromProcess = Object.fromEntries(SERVER_KEYS.filter((k) => process.env[k]).map((k) => [k, process.env[k]]));
  const env = { ...process.env, SEC_USER_AGENT: loaded.SEC_USER_AGENT, ...fromProcess, ...serverEnvFromFile(mode) };
  // Refuse to start or build against any project but File's (throws with the wrong ref named; src/lib/fileProject.js).
  const file = fileEnv(env);
  return {
    plugins: [react(), fileApiDev(env)],
    define: {
      __FILE_SUPABASE_URL__: JSON.stringify(file.configured ? file.url : ''),
      __FILE_SUPABASE_ANON_KEY__: JSON.stringify(file.configured ? file.anonKey : ''),
      // the deploy's commit (Vercel sets it at build time; absent locally), for the reload prompt (src/lib/appVersion.js)
      __KEEN_BUILD__: JSON.stringify(String(process.env.VERCEL_GIT_COMMIT_SHA || '').slice(0, 12))
    }
  };
});
