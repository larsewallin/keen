// The project guard: File runs only against its own Supabase project (src/lib/fileProject.js, server/env.js), and
// never reads another project's variables. Run: node src/lib/fileProject.test.js
import assert from 'node:assert/strict';
import { FILE_PROJECT_REF, projectRefOf, fileProjectProblem } from './fileProject.js';
import { fileEnv, checkSupabaseUrl } from '../../server/env.js';

const out = process.stdout.write.bind(process.stdout);
let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; out(`  ✓ ${name}\n`); }
  catch (e) { failed++; out(`  ✗ ${name}\n      ${String(e.message).split('\n').slice(0, 4).join('\n      ')}\n`); }
}
const FILE_URL = `https://${FILE_PROJECT_REF}.supabase.co`;
const OTHER_REFS = ['yxqudytimmxufypothis', 'mwyezrnolctipbcwqubg', 'abcdefghijklmnopqrst'];   // CreditPilot prod, staging, any other
const full = (url) => ({ FILE_SUPABASE_URL: url, FILE_SUPABASE_ANON_KEY: 'anon-test', FILE_SUPABASE_SERVICE_ROLE_KEY: 'service-test' });

out('File project guard\n');
test("File's project is yourprojectref000000", () => assert.equal(FILE_PROJECT_REF, 'yourprojectref000000'));
test("File's URL passes (with or without a trailing slash)", () => {
  assert.equal(fileProjectProblem(FILE_URL), null);
  assert.equal(fileProjectProblem(FILE_URL + '/'), null);
  assert.equal(checkSupabaseUrl(FILE_URL + '/'), FILE_URL);
});
for (const ref of OTHER_REFS) {
  test(`project ${ref} is refused, naming the wrong ref (browser check and server)`, () => {
    const url = `https://${ref}.supabase.co`;
    assert.equal(projectRefOf(url), ref);
    assert.match(fileProjectProblem(url), new RegExp(`points to project ${ref}, not Keen's project file-credit \\(${FILE_PROJECT_REF}\\)`));
    assert.throws(() => checkSupabaseUrl(url), new RegExp(ref));
    assert.throws(() => fileEnv(full(url)), (e) => e.code === 'not-configured' && e.message.includes(ref));
  });
}
test('the dashboard address, a non-URL and a non-Supabase host are refused', () => {
  assert.match(fileProjectProblem(`https://supabase.com/dashboard/project/${FILE_PROJECT_REF}`), /not the dashboard address/);
  assert.match(fileProjectProblem('not a url'), /not a URL/);
  assert.match(fileProjectProblem(`https://${FILE_PROJECT_REF}.example.com`), /not a Supabase project API URL/);
  assert.match(fileProjectProblem(`http://${FILE_PROJECT_REF}.supabase.co`), /not a Supabase project API URL/);
  assert.match(fileProjectProblem(''), /not set/);
});
test('server: all three FILE_SUPABASE_* set on File\'s project -> configured', () => {
  const e = fileEnv(full(FILE_URL));
  assert.equal(e.configured, true);
  assert.equal(e.url, FILE_URL);
});
test('server: none set -> local mode', () => assert.equal(fileEnv({}).configured, false));
test('server: some but not all set -> refused (never falls back to the open local mode)', () => {
  assert.throws(() => fileEnv({ FILE_SUPABASE_URL: FILE_URL }), /FILE_SUPABASE_ANON_KEY, FILE_SUPABASE_SERVICE_ROLE_KEY not set/);
  assert.throws(() => fileEnv({ FILE_SUPABASE_ANON_KEY: 'x', FILE_SUPABASE_SERVICE_ROLE_KEY: 'y' }), /FILE_SUPABASE_URL not set/);
});
test("another project's variables (SUPABASE_*, VITE_SUPABASE_*) are never read", () => {
  const shell = {
    SUPABASE_URL: `https://${OTHER_REFS[1]}.supabase.co`, SUPABASE_ANON_KEY: 'cp', SUPABASE_SERVICE_ROLE_KEY: 'cp',
    VITE_SUPABASE_URL: `https://${OTHER_REFS[0]}.supabase.co`, VITE_SUPABASE_ANON_KEY: 'cp'
  };
  assert.equal(fileEnv(shell).configured, false);
  const e = fileEnv({ ...shell, ...full(FILE_URL) });
  assert.equal(e.url, FILE_URL);
  assert.equal(e.anonKey, 'anon-test');
  assert.equal(e.serviceKey, 'service-test');
});

out(`\n${passed} passed, ${failed} failed\n`);
if (failed) process.exit(1);
