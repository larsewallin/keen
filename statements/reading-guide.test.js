// The reading guide (statements/reading-guide.js, docs/reading-guide-2026-10.md): one definition per upload line, and the
// SEC differences' measured effects kept current.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { LINES, GUIDE, SEC_DIFFERENCES, AS_SEC } from './reading-guide.js';
import { TEMPLATE_LINES, LINE } from './upload-template.js';

const out = process.stdout.write.bind(process.stdout);
let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; out(`  ✓ ${name}\n`); }
  catch (e) { failed++; out(`  ✗ ${name}\n      ${String(e.message).split('\n').slice(0, 8).join('\n      ')}\n`); }
}
out('reading guide\n');
test('one definition per upload line, and none for a line the template does not have', () => {
  assert.deepEqual(TEMPLATE_LINES.map((l) => l.key).filter((k) => !GUIDE[k]), [], 'a template line without a definition');
  assert.deepEqual(LINES.map((d) => d.line).filter((k) => !LINE[k]), [], 'a definition for no template line');
  assert.equal(LINES.length, new Set(LINES.map((d) => d.line)).size, 'a line defined twice');
});
test('every scored line names the words its citation must carry (the reader\'s "cited by name" check)', () => {
  assert.deepEqual(TEMPLATE_LINES.filter((l) => l.scored && !GUIDE[l.key].citeAs?.length).map((l) => l.key), []);
});
test('every SEC difference and as-SEC case names a template line, and a difference\'s cases name gold companies', () => {
  const gold = new Set(fs.readdirSync(new URL('./fixtures/gold/', import.meta.url)).map((f) => JSON.parse(fs.readFileSync(new URL(`./fixtures/gold/${f}`, import.meta.url), 'utf8')).ticker));
  for (const d of SEC_DIFFERENCES) {
    assert.ok(LINE[d.line], d.id);
    for (const c of d.cases) { assert.ok(gold.has(c.ticker), `${d.id} ${c.ticker}`); for (const p of Object.keys(c.guide)) assert.ok(LINE[p], `${d.id} ${p}`); }
  }
  for (const a of AS_SEC) assert.ok(LINE[a.line] && gold.has(a.ticker), `${a.line} ${a.ticker}`);
});
test('the recorded effects (scripts/reading-guide/sec-differences.json) are current', () => {
  const tmp = new URL('../.cache/reading-guide-check.json', import.meta.url);
  fs.mkdirSync(new URL('../.cache/', import.meta.url), { recursive: true });
  execFileSync(process.execPath, [new URL('../scripts/reading-guide/sec-differences.mjs', import.meta.url).pathname, '--json', tmp.pathname], { stdio: 'ignore' });
  assert.deepEqual(JSON.parse(fs.readFileSync(tmp, 'utf8')), JSON.parse(fs.readFileSync(new URL('../scripts/reading-guide/sec-differences.json', import.meta.url), 'utf8')),
    'stale: run node scripts/reading-guide/sec-differences.mjs --json scripts/reading-guide/sec-differences.json');
});
test('the document lists every SEC difference with its measured effect', () => {
  const doc = fs.readFileSync(new URL('../docs/reading-guide-2026-10.md', import.meta.url), 'utf8');
  const { rows } = JSON.parse(fs.readFileSync(new URL('../scripts/reading-guide/sec-differences.json', import.meta.url), 'utf8'));
  for (const r of rows) assert.ok(doc.includes(`| \`${r.id}\` | ${r.ticker} | ${r.scoreSec} → ${r.scoreGuide} |`) || doc.includes(`| \`${r.id}\` (proposal) | ${r.ticker} | ${r.scoreSec} → ${r.scoreGuide} |`),
    `${r.id} ${r.ticker} ${r.scoreSec} → ${r.scoreGuide} not in the document`);
});
out(`\n${passed} passed, ${failed} failed\n`);
if (failed) process.exit(1);
