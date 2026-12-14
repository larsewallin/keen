// The product name Keen (owner's decision 2026-10-16): no user-visible "File" brand is left in the app; the lowercase
// noun "file" (a company's record) and internal names (repo, Supabase project, FILE_* settings) stay. The not-a-rating
// notice and the beta terms name Keen. Run: node src/content/brand.test.js
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as PRODUCT from './product.js';
import { PRODUCT_NAME, SITE_URL, LEGACY_SITE_URL } from './product.js';
import { NOTICE, BETA } from './about.js';
import { fill } from './aboutValues.js';
import { BETA_TERMS_VERSION } from '../../server/fileService.js';
import { UPLOAD_COMING_SOON, UPLOAD_COMING_SOON_TEXT } from './upload.js';
import { execFileSync } from 'node:child_process';

const out = process.stdout.write.bind(process.stdout);
let passed = 0, failed = 0;
function test(name, fn) { try { fn(); passed++; out(`  ✓ ${name}\n`); } catch (e) { failed++; out(`  ✗ ${name}\n      ${e.message.split('\n')[0]}\n`); } }

// "File" as a word that is NOT the brand: the noun at the start of a message, internal names, the name-change line
const ALLOWED = [
  /File \$\{fileId\} has no signed score/,          // the noun: a company's file (contract error)
  /<h1>File not found<\/h1>/,                         // the noun: the file page
  /not Keen's project \$\{FILE_PROJECT_NAME\}/,       // internal: the Supabase project guard (developers only)
  /'Filed', 'File', 'Keen'/,                          // the fact check's vocabulary (accepts the noun at a sentence start)
];
const root = new URL('../', import.meta.url).pathname;
const files = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(d, e.name)) : [path.join(d, e.name)]));
const sources = [...files(root).filter((f) => /\.(jsx?|html)$/.test(f) && !/\.test\.js$/.test(f)), new URL('../../index.html', import.meta.url).pathname];

out('brand: Keen\n');
test('the "Rising K" mark (owner, 2026-10-23): the favicons are drawn from brandMark.js and current; index.html links them; the wordmark is lowercase by style only, the name stays Keen', () => {
  execFileSync('node', [new URL('../../scripts/brand-icons.mjs', import.meta.url).pathname, '--check'], { stdio: 'pipe' });
  const html = fs.readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
  for (const tag of ['<link rel="icon" href="/favicon.ico" sizes="32x32" />', '<link rel="icon" href="/favicon.svg" type="image/svg+xml" />', '<link rel="apple-touch-icon" href="/apple-touch-icon.png" />']) assert.ok(html.includes(tag), tag);
  assert.equal(PRODUCT_NAME, 'Keen');
  const css = fs.readFileSync(new URL('../styles/app.css', import.meta.url), 'utf8');
  assert.match(css, /\.brand-name \{[^}]*font-weight: 700;[^}]*letter-spacing: -0\.04em;[^}]*text-transform: lowercase;/);
  const sidebar = fs.readFileSync(new URL('../components/shell/Sidebar.jsx', import.meta.url), 'utf8'), signin = fs.readFileSync(new URL('../pages/SignInPage.jsx', import.meta.url), 'utf8');
  for (const src of [sidebar, signin]) assert.match(src, /<Logo [^>]*\/?>(<span className="brand-name">\{PRODUCT_NAME\}<\/span>)?|<Logo \/><span className="brand-name">\{PRODUCT_NAME\}<\/span>/);
  assert.equal((sidebar.match(/className="brand-name">\{PRODUCT_NAME\}/g) || []).length, 2, 'the sidebar and the top bar');
});
test('the product name and site in one place; no tagline (owner, 2026-11-10)', () => {
  assert.equal(PRODUCT_NAME, 'Keen'); assert.ok(!('PRODUCT_TAGLINE' in PRODUCT));
  const html = fs.readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
  assert.ok(!/You set the limit/.test(html), 'not in the page\'s description');
  assert.equal(SITE_URL, 'https://keencredit.co'); assert.equal(LEGACY_SITE_URL, 'https://file-credit.vercel.app');
});
test('no user-visible "File" brand left (comments and the allow-listed noun / internal uses excepted)', () => {
  const left = [];
  for (const f of sources) fs.readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
    const code = line.replace(/^\s*(\/\/|\*|\/\*).*$/, '').replace(/\/\/ .*$/, '').replace(/\/\*.*?\*\//g, '');
    if (/\bFile\b/.test(code) && !ALLOWED.some((re) => re.test(code))) left.push(`${path.relative(root, f)}:${i + 1}`);
  });
  assert.deepEqual(left, []);
});
test('the not-a-rating notice names Keen', () => {
  assert.equal(fill(NOTICE.short), 'Keen scores companies from their financial statements, not individuals. Not a credit rating.');
  assert.match(fill(NOTICE.full), /Keen is not a credit rating agency\./);
  assert.equal(fill(NOTICE.footerLink), 'How Keen scores');
});
test('beta terms version 4 (owner, 2026-10-27): "within your account", review notes on a score, no rename note; accepted once more', () => {
  assert.equal(BETA.terms.version, 4); assert.equal(BETA_TERMS_VERSION, 4);
  const text = BETA.terms.points.map((p) => fill(p)).join(' ');
  assert.match(text, /within your account\./); assert.match(text, /review notes on a score/); assert.doesNotMatch(text, /\bfiles?\b|organi[sz]ation/i);
});
test('the old address redirects to Keen\'s site (vercel.json: host file-credit.vercel.app, every path, permanent)', () => {
  const v = JSON.parse(fs.readFileSync(new URL('../../vercel.json', import.meta.url), 'utf8'));
  const r = (v.redirects || []).find((x) => x.has?.some((h) => h.type === 'host' && h.value === new URL(LEGACY_SITE_URL).host));
  assert.ok(r, 'a host redirect for the old address'); assert.equal(r.source, '/(.*)', 'every path including the root (/:path* missed the root on Vercel, 2026-10-16)'); assert.equal(r.destination, `${SITE_URL}/$1`); assert.equal(r.permanent, true);
});
test('invites land on keencredit.co with the trailing slash the Redirect URLs match', () => {
  const s = fs.readFileSync(new URL('../../scripts/file-admin.mjs', import.meta.url), 'utf8');
  assert.match(s, /const SITE = `\$\{\(process\.env\.FILE_SITE_URL \|\| SITE_URL\)\.replace\(\/\\\/\+\$\/, ''\)\}\/`;/);
});
test('Upload statements shows Coming soon to every signed-in organisation (owner, 2026-10-21), in the owner\'s words, unless documents are on for it (owner, 2026-10-22: replaced when the reader is switched on); the template flow stays in the code, not shown', () => {
  assert.equal(UPLOAD_COMING_SOON, true);
  assert.equal(UPLOAD_COMING_SOON_TEXT, "Coming soon: upload a company's financial statements in any format (PDF, scan, spreadsheet) and Keen reads them for you. You confirm the figures; Keen scores them.");
  const page = fs.readFileSync(new URL('../pages/UploadPage.jsx', import.meta.url), 'utf8');
  assert.match(page, /export default function UploadRoute\(\) \{\n  if \(documentsEnabled\(\)\) return <DocumentUpload \/>;\n  return UPLOAD_COMING_SOON \? <ComingSoon \/> : <UploadPage \/>;/);
  assert.match(page, /function UploadPage\(\)/, 'the template flow is kept');
  const app = fs.readFileSync(new URL('../App.jsx', import.meta.url), 'utf8');
  assert.match(app, /uploads=\{UPLOAD_COMING_SOON \? accountsEnabled : uploadsEnabled\(\)\}/, 'the tab for every signed-in user');
});
// owner, 2026-10-27 (beta simplification): no revision number and no "organisation" in the app's own strings; the rules
// are named by their date (Documentation's "Changes to the rules" lists the revisions)
test('the beta simplification: no revision number and no "your organisation" in user-facing strings', () => {
  const ROOT = new URL('../', import.meta.url).pathname;
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? (e.name === 'data' ? [] : walk(path.join(d, e.name))) : [path.join(d, e.name)]));
  const files = walk(ROOT).filter((f) => /\.(jsx?)$/.test(f) && !/\.test\./.test(f) && !/AdminPage|BenchmarksReference|ScoreBreakdown|ruleCounts|subsectorReview|validationData/.test(f));
  const bad = [];
  for (const f of files) {
    fs.readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
      const t = line.trim();
      if (t.startsWith('//') || t.startsWith('*') || t.startsWith('{/*')) return;
      const code = line.replace(/\/\/ .*$/, '');
      // REVISION_CHANGES' notes ("What changed in revision N") are Documentation's history table
      if (/revision \d+|revision \$\{|scoring revision \{/i.test(code) && !/^\s*\d+: 'What changed in revision \d+:/.test(line)) bad.push(`${path.relative(ROOT, f)}:${i + 1}`);
      if (/your organi[sz]ation/i.test(code)) bad.push(`${path.relative(ROOT, f)}:${i + 1} (organisation)`);
    });
  }
  assert.deepEqual(bad, []);
});
out(`\n${passed} passed, ${failed} failed\n`);
if (failed) process.exit(1);
