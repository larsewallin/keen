// The public bundle holds no rating-agency name and no rating-scale token (owner, 2026-10-18), and no benchmark source word
// (owner, 2026-10-28: every source shown to users is "Industry data"): builds the app into a
// temporary folder with the same `vite build` the deploy runs, then applies the production check's bundle scan
// (scripts/bundle-scan.mjs) to the page and every script chunk, the Admin page chunk only where the check allows it.
// Runs in npm test, so it holds before every merge; prod:check repeats it on the live site after the merge.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { scanBundle, isAdminChunk } from './bundle-scan.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const out = fs.mkdtempSync(path.join(os.tmpdir(), 'keen-bundle-'));
try {
  execFileSync(process.execPath, [path.join(ROOT, 'node_modules/vite/bin/vite.js'), 'build', '--outDir', out, '--emptyOutDir', '--logLevel', 'error'], { cwd: ROOT, stdio: ['ignore', 'ignore', 'inherit'] });
  const html = fs.readFileSync(path.join(out, 'index.html'), 'utf8');
  const files = fs.readdirSync(path.join(out, 'assets')).filter((f) => f.endsWith('.js')).map((f) => [f, fs.readFileSync(path.join(out, 'assets', f), 'utf8')]);
  assert.ok(files.some(([f]) => isAdminChunk(f)), 'the Admin page chunk is built separately');
  const everything = html + files.map(([, t]) => t).join('\n');
  const publicCode = html + files.filter(([f]) => !isAdminChunk(f)).map(([, t]) => t).join('\n');
  const failed = scanBundle({ everything, publicCode }).filter(([, n]) => n !== 0).map(([name, n]) => `${name}: ${n}`);
  assert.deepEqual(failed, [], `bundle: ${failed.join('; ')}`);
  console.log(`bundle.test: ${files.length} chunks scanned, no agency name, rating-scale token or benchmark source word`);
} finally {
  fs.rmSync(out, { recursive: true, force: true });
}
