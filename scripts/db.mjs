// The only way to change File's database: npm run db:dry-run / npm run db:push. Never run `supabase db push` directly.
// First checks, with `supabase projects list`, that the linked project is file-credit (yourprojectref000000) and that
// the CLI's link file agrees; stops otherwise. Then runs `supabase db push --linked` (with --dry-run for db:dry-run);
// the CLI asks for confirmation before a real push. Prints project names and refs only, never keys.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { FILE_PROJECT_REF, FILE_PROJECT_NAME } from '../src/lib/fileProject.js';

const mode = process.argv[2];
if (!['dry-run', 'push'].includes(mode)) { console.error('usage: node scripts/db.mjs dry-run|push'); process.exit(2); }
const stop = (msg) => { console.error(`STOPPED: ${msg}\nNothing was run against any database.`); process.exit(1); };

const list = spawnSync('supabase', ['projects', 'list', '-o', 'json'], { encoding: 'utf8' });
if (list.status !== 0) stop(`supabase projects list failed: ${(list.stderr || list.stdout || '').trim().split('\n').pop()}`);
let projects;
try {
  const text = list.stdout.slice(list.stdout.search(/[[{]/));
  const parsed = JSON.parse(text);
  projects = Array.isArray(parsed) ? parsed : parsed.projects;
} catch { stop('could not read the output of supabase projects list'); }
const linked = (projects || []).filter((p) => p.linked);
if (linked.length !== 1) stop(`expected exactly one linked project, found ${linked.length}`);
const [p] = linked;
if (p.ref !== FILE_PROJECT_REF || p.name !== FILE_PROJECT_NAME) {
  stop(`the linked project is ${p.name} (${p.ref}), not ${FILE_PROJECT_NAME} (${FILE_PROJECT_REF}). Run: supabase link --project-ref ${FILE_PROJECT_REF}`);
}
let fileRef = null;
try { fileRef = fs.readFileSync('supabase/.temp/project-ref', 'utf8').trim(); } catch { /* checked below */ }
if (fileRef !== FILE_PROJECT_REF) stop(`supabase/.temp/project-ref is ${fileRef ?? 'missing'}, not ${FILE_PROJECT_REF}`);
console.log(`Linked project: ${p.name} (${p.ref}), checked.`);

const args = ['db', 'push', '--linked', ...(mode === 'dry-run' ? ['--dry-run'] : [])];
console.log(`Running: supabase ${args.join(' ')}`);
const run = spawnSync('supabase', args, { stdio: 'inherit' });
process.exit(run.status ?? 1);
