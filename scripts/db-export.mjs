// The daily data export (owner, 2026-11-09): one command, `npm run db:export`, run by the owner in their own terminal.
// Writes the schema and the data of the public, auth and storage schemas to ~/file-credit-backups/<YYYYMMDD-HHMM>-schema.sql
// and -data.sql (outside the repo), with the local pg_dump (Homebrew libpq, version 17 or later), as supabase/README.md
// describes. Checks first that the CLI's link is file-credit (supabase/.temp/project-ref and the pooler URL), and stops
// otherwise without connecting anywhere. The database password is asked for without echo (or read from PGPASSWORD if it
// is already set), passed to pg_dump only through its environment, never in a command line, a file or the output.
// Prints file names and sizes only. FILE_BACKUP_DIR overrides the folder.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { FILE_PROJECT_REF } from '../src/lib/fileProject.js';

const stop = (msg) => { console.error(`STOPPED: ${msg}\nNothing was exported.`); process.exit(1); };
const read = (p) => { try { return fs.readFileSync(p, 'utf8').trim(); } catch { return null; } };

const ref = read('supabase/.temp/project-ref');
if (ref !== FILE_PROJECT_REF) stop(`supabase/.temp/project-ref is ${ref ?? 'missing'}, not ${FILE_PROJECT_REF}. Run: supabase link --project-ref ${FILE_PROJECT_REF}`);
const pooler = read('supabase/.temp/pooler-url');
if (!pooler || !pooler.includes(FILE_PROJECT_REF)) stop('supabase/.temp/pooler-url is missing or is not file-credit\'s (run supabase link again)');
const version = spawnSync('pg_dump', ['--version'], { encoding: 'utf8' });
if (version.status !== 0) stop('pg_dump was not found (brew install libpq, then add its bin folder to PATH)');
const major = Number((/(\d+)\./.exec(version.stdout) || [])[1]);
if (!(major >= 17)) stop(`pg_dump ${major || '?'} is older than 17 (the database is newer)`);

// the password without echo: the terminal in raw mode, one character at a time, nothing written back
function askHidden(prompt) {
  return new Promise((resolve, reject) => {
    if (!process.stdin.isTTY) return reject(new Error('no terminal to ask for the password (set PGPASSWORD, or run it in a terminal)'));
    process.stderr.write(prompt);
    const stdin = process.stdin;
    let value = '';
    stdin.setRawMode(true); stdin.resume(); stdin.setEncoding('utf8');
    const done = (err) => { stdin.setRawMode(false); stdin.pause(); stdin.removeListener('data', onData); process.stderr.write('\n'); err ? reject(err) : resolve(value); };
    function onData(chunk) {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n') return done();
        if (ch === '\u0003') return done(new Error('cancelled'));
        if (ch === '\u007f' || ch === '\b') value = value.slice(0, -1);
        else value += ch;
      }
    }
    stdin.on('data', onData);
  });
}

const dir = process.env.FILE_BACKUP_DIR || path.join(os.homedir(), 'file-credit-backups');
fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
const d = new Date(), pad = (n) => String(n).padStart(2, '0');
const ts = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`;
let password = process.env.PGPASSWORD || null;
if (!password) {
  try { password = await askHidden('Database password (from the dashboard; not shown): '); }
  catch (e) { stop(e.message); }
  if (!password) stop('no password given');
}
const env = { ...process.env, PGPASSWORD: password };
const runs = [['schema', '--schema-only'], ['data', '--data-only']];
for (const [kind, flag] of runs) {
  const file = path.join(dir, `${ts}-${kind}.sql`);
  const r = spawnSync('pg_dump', [pooler, '-n', 'public', '-n', 'auth', '-n', 'storage', flag, '-f', file], { env, stdio: ['ignore', 'ignore', 'pipe'], encoding: 'utf8' });
  if (r.status !== 0) {
    // pg_dump's own message, which never contains the password; the connection string's user and host are shown by it
    stop(`pg_dump (${kind}) failed: ${(r.stderr || '').trim().split('\n').pop()}`);
  }
  fs.chmodSync(file, 0o600);
  console.log(`${path.basename(file)}  ${(fs.statSync(file).size / 1024).toFixed(0)} KB`);
}
console.log(`Export ${ts} written to ${dir} (outside the repo). Keep it there; never commit or share it.`);
