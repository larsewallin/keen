// Live tests against File's Supabase project (production), with dedicated test organisations and users that are
// deleted at the end (also when a test fails). Run only after the migration is applied:
//   node scripts/rls-live-test.mjs
// What it proves, through the anon key and real user sessions (the same path a browser has), not only server code:
//   1. A signed-in user of one organisation can never read or write the other's files, versions (requests, evidence,
//      signatures live in the records), shares or audit log; nobody can write any table directly; signed-out
//      visitors see nothing; the SEC cache and limiter are closed to users.
//   2. A requester can never decide or sign (server), and cannot read the files table at all (RLS).
//   3. Server isolation through the real database: another organisation's file is "not found".
//   4. The shared SEC limiter holds 4 requests per second.
//   5. History is append-only in the database (even for the server); /api/admin answers admins only.
//   6. The demo account (2026-10-28): the reset gives a fresh demo organisation and the old rows are unreachable (and kept); the
//      database guards; the two new tables closed to users; the demo sign-in (a session made on the server, no email),
//      the demo key per session, the terms per session, "Demo user", the cap's count and the demo sign-out.
// Prints PASS / FAIL per check and ids only; never keys. Test emails use example.com (no email is sent).
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createClient } from '@supabase/supabase-js';
import { fileEnvFromFile } from './file-env.mjs';
import { createSupabaseDb } from '../server/supabaseDb.js';
import { createFileService, BETA_TERMS_VERSION } from '../server/fileService.js';
import { createAi } from '../server/ai.js';
import { EVIDENCE_BUCKET, storagePath } from '../server/evidence.js';
import { handleAdmin } from '../server/http.js';
import { fromCompanyFacts } from '../statements/sec-adapter.js';
import { approvalStatus, configureGovernance } from '../src/lib/fileContract.js';
import { readWorkbook } from '../server/xlsxRead.js';
import { templateFromWorkbook } from '../statements/upload-layout.js';
import { scoreUpload } from '../statements/upload-rules.js';
import { demoKeyOf, sessionIdOf, signIn, DEMO_USER_NAME } from '../server/demo.js';
import { sourceHashOf } from '../server/accessRequests.js';
import { publicGate, visitorOf, PUBLIC_LIMITS } from '../server/publicScore.js';
import { casesResponse, tenantOf } from '../server/keenCases.js';

// the approval and undocumented-limit checks below test the rules themselves: both switched on in this process (off in the beta)
configureGovernance({ undocumentedLimit: true, approval: true });

console.warn = () => {};
const env = fileEnvFromFile();
const admin = createClient(env.url, env.serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
const db = createSupabaseDb({ url: env.url, serviceKey: env.serviceKey, anonKey: env.anonKey });   // anonKey: the demo's server-made session verified as in production
const fx = JSON.parse(fs.readFileSync(new URL('../statements/fixtures/MCD.json', import.meta.url), 'utf8'));
const MCD = fromCompanyFacts(fx.companyfacts, { submissions: fx.submissions, ticker: 'MCD', fetchedAt: '2026-10-12T08:00:00.000Z' });
const service = createFileService({ db, secStatements: async () => ({ statements: structuredClone(MCD), fetchedAt: MCD.fetchedAt, origin: 'sec' }) });
// evidence documents switched on for the test (FILE_EVIDENCE stays as set on the deployment); the filing check is
// stubbed to the file's own 10-K so no SEC request is made
const evidenceService = createFileService({ db, evidence: { enabled: true }, filingExists: async (_cik, acc) => acc === MCD.period.accession,
  secStatements: async () => ({ statements: structuredClone(MCD), fetchedAt: MCD.fetchedAt, origin: 'sec' }) });

const run = crypto.randomBytes(4).toString('hex');
const created = { users: [], orgs: [], files: [], objects: [] };
let pass = 0, fail = 0;
// Workstream 4 step 5: MCD with two earlier profitable years on file, so a documented entry can raise the Signed score
// by 10 points or more (the profit ceilings would otherwise hold statements without a history at 69)
const withHistory = () => ({ ...structuredClone(MCD), history: [{ periodEnd: '2024-12-31', operatingIncome: 11e9, operatingCashFlow: 9e9 }, { periodEnd: '2023-12-31', operatingIncome: 11e9, operatingCashFlow: 9e9 }] });
const approvalService = createFileService({ db, evidence: { enabled: true }, filingExists: async (_cik, acc) => acc === MCD.period.accession,
  secStatements: async () => ({ statements: withHistory(), fetchedAt: MCD.fetchedAt, origin: 'sec' }) });
// the upload route (Workstream 3 release 1): FILE_UPLOADS on for this service only, for the organisations listed
// (FILE_UPLOADS_ORGS); no SEC request is ever made for it
const uploadServiceFor = (orgs) => createFileService({ db, uploads: { enabled: true, orgs }, secStatements: async () => { throw new Error('no SEC request on the upload route'); } });
const UPLOAD_XLSX = fs.readFileSync(new URL('../statements/fixtures/upload-xlsx/filled-keen.xlsx', import.meta.url));
const check = (ok, name) => { (ok ? pass++ : fail++); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`); };
const refused = async (p) => { try { const r = await p; return !!r.error || (Array.isArray(r.data) && r.data.length === 0) || r.status >= 400; } catch { return true; } };

async function makeUser(tag) {
  const email = `file-test-${run}-${tag}@example.com`, password = crypto.randomBytes(18).toString('base64url');
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw error;
  created.users.push(data.user.id);
  const client = createClient(env.url, env.anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { error: e2 } = await client.auth.signInWithPassword({ email, password });
  if (e2) throw e2;
  const token = (await client.auth.getSession()).data.session.access_token;
  return { id: data.user.id, email, client, token };
}
async function makeOrg(tag) {
  const { data, error } = await admin.from('organisations').insert({ name: `File test ${run} ${tag}`, is_test: true }).select('id').single();
  if (error) throw error;
  created.orgs.push(data.id);
  return data.id;
}

async function cleanup() {
  // Test data only, through file_test_cleanup(): the one path past the append-only triggers, and only for organisations
  // marked is_test (it refuses any other). The app itself never hard-deletes.
  // the test's evidence objects first, through the Storage API (file_test_cleanup() removes their metadata rows)
  if (created.objects.length) {
    const { error } = await admin.storage.from(EVIDENCE_BUCKET).remove(created.objects);
    console.log(error ? `evidence objects cleanup error: ${error.message}` : `cleanup: ${created.objects.length} evidence objects removed from the bucket`);
  }
  if (created.orgs.length) {
    const { data, error } = await admin.rpc('file_test_cleanup', { p_orgs: created.orgs });
    console.log(error ? `cleanup error: ${error.message}` : `cleanup: ${data.files} files and ${data.organisations} test organisations removed (with their versions, shares, audit entries and members)`);
  }
  let usersLeft = 0;
  for (const id of created.users) {
    await admin.from('app_admins').delete().eq('user_id', id);
    const { error } = await admin.auth.admin.deleteUser(id);
    if (error) usersLeft++;
  }
  const { data: orgsLeft } = await admin.from('organisations').select('id').like('name', `File test ${run}%`);
  const { data: filesLeft } = await admin.from('files').select('file_id').in('file_id', created.files.length ? created.files : ['-']);
  const users = await Promise.all(created.users.map((id) => admin.auth.admin.getUserById(id)));
  console.log(`after cleanup: test organisations left ${orgsLeft?.length ?? '?'}, test files left ${filesLeft?.length ?? '?'}, test users left ${users.filter((u) => u.data?.user).length} (delete errors ${usersLeft})`);
}

try {
  const orgA = await makeOrg('A'), orgB = await makeOrg('B');
  const A = await makeUser('a'), B = await makeUser('b'), R = await makeUser('requester');
  await admin.from('members').insert([{ org_id: orgA, user_id: A.id, role: 'user' }, { org_id: orgB, user_id: B.id, role: 'user' }]);

  // A file in each organisation, through the server, with a request carrying a unique evidence marker, accepted and signed.
  const marker = `EVIDENCE-${run}`;
  // V1 beta: every test user accepts the beta terms first (rows in beta_terms_acceptances stay: append-only, no foreign key)
  let gated = 0; try { await service.handle({ user: A, op: 'state' }); } catch (e) { gated = e.status; }
  check(gated === 403, `before accepting the beta terms the server refuses everything but whoami (${gated})`);
  // terms version 2 (2026-10-16, the AI summary line): an acceptance of an earlier version does not pass the gate
  await admin.from('beta_terms_acceptances').insert({ user_id: A.id, terms_version: BETA_TERMS_VERSION - 1 });
  let gatedOld = 0; try { await service.handle({ user: A, op: 'state' }); } catch (e) { gatedOld = e.status; }
  check(gatedOld === 403, `having accepted only version ${BETA_TERMS_VERSION - 1}, the server still refuses until version ${BETA_TERMS_VERSION} is accepted (${gatedOld})`);
  let staleAccept = 0; try { await service.handle({ user: A, op: 'acceptBetaTerms', args: { version: BETA_TERMS_VERSION - 1 } }); } catch (e) { staleAccept = e.status; }
  check(staleAccept === 409, `accepting the old version is refused as "terms changed" (${staleAccept})`);
  const w2 = await service.handle({ user: A, op: 'whoami' });
  check(w2.betaTerms.version === BETA_TERMS_VERSION && w2.betaTerms.acceptedAt === null, `whoami asks for version ${BETA_TERMS_VERSION}`);
  for (const u of [A, B, R]) await service.handle({ user: u, op: 'acceptBetaTerms', args: { version: BETA_TERMS_VERSION } });
  let passGate = true; try { await service.handle({ user: A, op: 'state' }); } catch { passGate = false; }
  check(passGate, `after accepting version ${BETA_TERMS_VERSION} the server answers`);
  const ownTerms = await A.client.from('beta_terms_acceptances').select('user_id, terms_version');
  check(!ownTerms.error && ownTerms.data.length === 2 && ownTerms.data.every((t) => t.user_id === A.id), 'A reads its own beta-terms acceptances (both versions) and only those');
  // AI summaries: switched off here (no summarizer), as on production until FILE_AI_SUMMARY=on
  check((await service.handle({ user: A, op: 'whoami' })).aiSummary?.enabled === false, 'AI summaries are switched off');
  check(await refused(B.client.from('beta_terms_acceptances').select('*').eq('user_id', A.id)), 'B cannot read A\'s acceptance');
  check(await refused(A.client.from('beta_terms_acceptances').insert({ user_id: B.id, terms_version: 1 })), 'nobody writes an acceptance directly');
  const tRow = (await admin.from('beta_terms_acceptances').select('id').eq('user_id', A.id).limit(1).single()).data;
  check(!!(await admin.from('beta_terms_acceptances').delete().eq('id', tRow.id).select('id')).error, 'the server cannot delete an acceptance');
  const openA = await service.handle({ user: A, op: 'openFile', args: { ticker: 'MCD' } }); created.files.push(openA.file_id);
  const openB = await service.handle({ user: B, op: 'openFile', args: { ticker: 'MCD' } }); created.files.push(openB.file_id);
  const req = await service.handle({ user: A, op: 'request', args: { fileId: openA.file_id, args: { input: 'ebitda', amount: 3e8, cash: false, reason: 'One-off', requester: { name: 'Acme', role: 'customer' }, evidence: { level: 'signed-document', text: marker } } } });
  await service.handle({ user: A, op: 'decide', args: { fileId: openA.file_id, requestId: req.request.proposal_id, options: { decision: 'accept', by: 'Test A' } } });
  await service.handle({ user: A, op: 'signScore', args: { fileId: openA.file_id, by: 'Test A' } });
  await admin.from('file_shares').insert({ file_id: openA.file_id, user_id: R.id, email: R.email, role: 'customer', invited_by: A.id });

  // ---- 1. RLS through the anon key and real sessions ----
  const aFiles = await A.client.from('files').select('file_id, record');
  check(!aFiles.error && aFiles.data.length === 1 && aFiles.data[0].file_id === openA.file_id && JSON.stringify(aFiles.data[0].record).includes(marker), 'A reads its own file (with its evidence) and only that');
  const bFiles = await B.client.from('files').select('file_id, record');
  check(!bFiles.error && bFiles.data.every((f) => f.file_id !== openA.file_id) && !JSON.stringify(bFiles.data).includes(marker), 'B cannot read A\'s file or its evidence');
  check(await refused(B.client.from('files').select('*').eq('file_id', openA.file_id)), 'B: a direct select of A\'s file returns nothing');
  check(await refused(B.client.from('file_versions').select('*').eq('file_id', openA.file_id)), 'B cannot read A\'s file versions (requests, decisions, signatures)');
  check(await refused(B.client.from('file_shares').select('*').eq('file_id', openA.file_id)), 'B cannot read A\'s shares');
  check(await refused(B.client.from('audit_log').select('*').eq('org_id', orgA)), 'B cannot read A\'s audit log');
  check(await refused(B.client.from('organisations').select('*').eq('id', orgA)), 'B cannot read A\'s organisation');
  check(await refused(B.client.from('members').select('*').eq('org_id', orgA)), 'B cannot read A\'s members');

  const before = (await admin.from('files').select('version, record').eq('file_id', openA.file_id).single()).data;
  await B.client.from('files').update({ record: { hacked: true } }).eq('file_id', openA.file_id);
  await A.client.from('files').update({ record: { hacked: true } }).eq('file_id', openA.file_id);
  await B.client.from('files').delete().eq('file_id', openA.file_id);
  const after = (await admin.from('files').select('version, record').eq('file_id', openA.file_id).single()).data;
  check(after && after.version === before.version && JSON.stringify(after.record) === JSON.stringify(before.record), 'nobody (not B, not even A) can update or delete a file directly');
  check(await refused(B.client.from('files').insert({ file_id: `x-${run}`, org_id: orgA, ticker: 'X', record: {} })), 'B cannot insert a file into A\'s organisation');
  check(await refused(A.client.from('file_versions').insert({ file_id: openA.file_id, version: 99, record: {}, action: 'x' })), 'A cannot write a version row directly');
  check(await refused(B.client.from('members').insert({ org_id: orgA, user_id: B.id, role: 'user' })), 'B cannot add itself to A\'s organisation');
  check(await refused(A.client.from('app_admins').insert({ user_id: A.id })), 'A cannot make itself an admin');
  check(await refused(A.client.from('audit_log').insert({ org_id: orgA, action: 'forged' })), 'A cannot write the audit log');
  check(await refused(A.client.from('sec_cache').select('*')), 'A cannot read the SEC cache');
  check(await refused(A.client.rpc('take_sec_token')), 'A cannot use the SEC limiter');
  const anon = createClient(env.url, env.anonKey, { auth: { persistSession: false } });
  check(await refused(anon.from('files').select('*')), 'signed out: nothing is readable');
  check(await refused(anon.from('organisations').select('*')), 'signed out: no organisations');

  // ---- 2. a requester ----
  check(await refused(R.client.from('files').select('*').eq('file_id', openA.file_id)), 'the requester cannot read the files table (not a member)');
  for (const [op, args] of [['decide', { fileId: openA.file_id, requestId: req.request.proposal_id, options: { decision: 'accept', by: R.email } }],
    ['signScore', { fileId: openA.file_id, by: R.email }], ['recomputeSignedScore', { fileId: openA.file_id }], ['deleteFile', { fileId: openA.file_id }], ['state', {}]]) {
    let status = 200;
    try { await service.handle({ user: R, op, args }); } catch (e) { status = e.status; }
    check(status === 403 || status === 404, `the requester cannot ${op} (${status})`);
  }
  const view = await service.handle({ user: R, op: 'file', args: { fileId: openA.file_id } });
  check(view.view && !JSON.stringify(view.view).includes('signedScore') && !JSON.stringify(view.view).includes(marker), 'the requester sees the Filed score only: no Signed score, no other requests or their evidence');
  const rReq = await service.handle({ user: R, op: 'request', args: { fileId: openA.file_id, args: { input: 'ebitda', amount: 1e8, cash: false, reason: 'From the buyer', requester: { name: 'Forged', role: 'user' }, evidence: { level: 'customer-word', text: 'email' } } } });
  const rec = (await admin.from('files').select('record').eq('file_id', openA.file_id).single()).data.record;
  check(rec.proposals.find((p) => p.proposal_id === rReq.request.proposal_id)?.requester?.name === R.email, 'a requester\'s request is recorded under their own name and share role');
  check(rec.signedScore?.signedBy === A.email && rec.signedScore?.signedByUserId === A.id, 'the Signed score is under A\'s account (the typed name "Test A" was ignored) and untouched by the requester');
  const decided = rec.proposals.find((p) => p.proposal_id === req.request.proposal_id);
  check(decided?.status?.by === A.email && decided?.status?.byUserId === A.id, 'the decision is under A\'s account, not the typed name');

  // ---- 3. server isolation through the real database ----
  let st = 200; try { await service.handle({ user: B, op: 'decide', args: { fileId: openA.file_id, requestId: req.request.proposal_id, options: { decision: 'reject', by: 'B', reason: 'x' } } }); } catch (e) { st = e.status; }
  check(st === 404, `B cannot decide on A's file through the server (${st})`);
  const versions = (await admin.from('file_versions').select('version').eq('file_id', openA.file_id)).data;
  check(versions.length >= 4 && versions.every((v, i, a) => i === 0 || v.version !== a[i - 1].version), `every save appended a version row (${versions.length})`);

  // ---- append-only in the database: not even the server (service role) can change history ----
  const v1 = (await admin.from('file_versions').select('id, record').eq('file_id', openA.file_id).order('version').limit(1).single()).data;
  const upd = await admin.from('file_versions').update({ action: 'rewritten' }).eq('id', v1.id).select('id');
  check(!!upd.error, `the server cannot update a version row (${upd.error ? 'refused' : 'NOT refused'})`);
  const del = await admin.from('file_versions').delete().eq('id', v1.id).select('id');
  check(!!del.error, `the server cannot delete a version row (${del.error ? 'refused' : 'NOT refused'})`);
  const still = (await admin.from('file_versions').select('id, record').eq('id', v1.id).single()).data;
  check(still && JSON.stringify(still.record) === JSON.stringify(v1.record), 'the version row is unchanged');
  const aud = (await admin.from('audit_log').select('id').eq('file_id', openA.file_id).limit(1).single()).data;
  check(!!(await admin.from('audit_log').update({ action: 'x' }).eq('id', aud.id).select('id')).error, 'the server cannot update the audit log');
  check(!!(await admin.from('audit_log').delete().eq('id', aud.id).select('id')).error, 'the server cannot delete from the audit log');
  check(!!(await admin.from('files').delete().eq('file_id', openA.file_id).select('file_id')).error, 'the server cannot hard-delete a file (only deleted_at)');
  const flip = await admin.from('organisations').update({ is_test: false }).eq('id', orgA).select('id, is_test');
  check(!!flip.error, `the server cannot change is_test on an organisation (${flip.error ? 'refused' : 'NOT refused'})`);
  const rename = await admin.from('organisations').update({ name: `File test ${run} A renamed` }).eq('id', orgA).select('is_test').single();
  check(!rename.error && rename.data.is_test === true, 'other organisation updates still work, is_test unchanged');
  const realOrg = (await admin.from('organisations').select('id').eq('is_test', false).limit(1).maybeSingle()).data;
  if (realOrg) check(!!(await admin.rpc('file_test_cleanup', { p_orgs: [realOrg.id] })).error, 'the cleanup function refuses a real (non-test) organisation');

  // ---- one save, one transaction (20261020120000_file_commit.sql, Workstream 4 step 1) ----
  // Refused at the function itself (EXECUTE revoked), not only by the tables' privileges further in: the error must be
  // "permission denied for function" (42501), or PostgREST not offering the function to that role at all (PGRST202).
  const executeRefused = (r) => !!r.error && ((r.error.code === '42501' && /function/i.test(r.error.message)) || r.error.code === 'PGRST202');
  const forgedArgs = { p_org: orgA, p_user: A.id, p_action: `forged ${run}`, p_changes: [], p_payments: [], p_audits: [{ file_id: null, action: `forged ${run}`, detail: {} }] };
  const userCall = await A.client.rpc('file_commit', forgedArgs);
  check(executeRefused(userCall), `a signed-in user cannot execute file_commit() (${userCall.error?.code ?? 'NOT refused'})`);
  const anonCall = await anon.rpc('file_commit', forgedArgs);
  check(executeRefused(anonCall), `signed out: file_commit() cannot be executed (${anonCall.error?.code ?? 'NOT refused'})`);
  check((await admin.from('audit_log').select('id', { count: 'exact', head: true }).eq('action', `forged ${run}`)).count === 0, 'neither refused call wrote an audit row');
  const cur = (await admin.from('files').select('version, record').eq('file_id', openA.file_id).single()).data;
  const countOf = async (table, col, val) => (await admin.from(table).select('*', { count: 'exact', head: true }).eq(col, val)).count;
  const nVersions = await countOf('file_versions', 'file_id', openA.file_id), nAudit = await countOf('audit_log', 'org_id', orgA), nPay = await countOf('payment_entries', 'org_id', orgA);
  const goodChange = { kind: 'update', file_id: openA.file_id, record: { ...cur.record, liveTestMarker: marker }, version: cur.version };
  const atomic = await admin.rpc('file_commit', { p_org: orgA, p_user: A.id, p_action: 'live test', p_changes: [goodChange, { kind: 'update', file_id: openA.file_id, record: cur.record, version: cur.version }],
    p_payments: [{ key: 'ticker:MCD', versions: [{ entry_id: `pay_live_${run}`, version: 1, state: 'active' }] }], p_audits: [{ file_id: openA.file_id, action: 'live test', detail: {} }] });
  check(atomic.error?.code === 'FC409', `a save with one stale change is refused as a conflict (${atomic.error?.code ?? 'NOT refused'})`);
  const afterRefused = (await admin.from('files').select('version, record').eq('file_id', openA.file_id).single()).data;
  check(afterRefused.version === cur.version && !afterRefused.record.liveTestMarker, 'the refused save changed no file (its first, valid change was rolled back)');
  check(await countOf('file_versions', 'file_id', openA.file_id) === nVersions && await countOf('audit_log', 'org_id', orgA) === nAudit && await countOf('payment_entries', 'org_id', orgA) === nPay,
    'the refused save wrote no version row, no audit row and no payment entry');
  // A failure after the payment insert (an audit row with no action: NOT NULL) rolls back the file change and the payment too.
  const late = await admin.rpc('file_commit', { p_org: orgA, p_user: A.id, p_action: 'live test', p_changes: [goodChange],
    p_payments: [{ key: 'ticker:MCD', versions: [{ entry_id: `pay_live_late_${run}`, version: 1, state: 'active' }] }], p_audits: [{ file_id: openA.file_id, action: 'live test', detail: {} }, { file_id: openA.file_id, detail: {} }] });
  const afterLate = (await admin.from('files').select('version, record').eq('file_id', openA.file_id).single()).data;
  check(!!late.error && afterLate.version === cur.version && !afterLate.record.liveTestMarker
    && await countOf('file_versions', 'file_id', openA.file_id) === nVersions && await countOf('audit_log', 'org_id', orgA) === nAudit && await countOf('payment_entries', 'org_id', orgA) === nPay,
    `a save failing at its last write (${late.error?.code ?? 'NOT refused'}) leaves files, file_versions, payment_entries and audit_log unchanged`);
  const crossOrg = await admin.rpc('file_commit', { p_org: orgB, p_user: B.id, p_action: 'live test', p_changes: [goodChange], p_payments: [], p_audits: [] });
  check(crossOrg.error?.code === 'FC409', 'file_commit() refuses to change a file of another organisation than the one named');
  const ok = await admin.rpc('file_commit', { p_org: orgA, p_user: A.id, p_action: 'live test', p_changes: [goodChange], p_payments: [], p_audits: [{ file_id: openA.file_id, action: 'live test', detail: {} }] });
  const v = (await admin.from('file_versions').select('version, action, saved_by').eq('file_id', openA.file_id).order('version', { ascending: false }).limit(1).single()).data;
  check(!ok.error && v.version === cur.version + 1 && v.action === 'live test' && v.saved_by === A.id && await countOf('audit_log', 'org_id', orgA) === nAudit + 1, 'a valid save writes the file, its version row (saved_by the account) and its audit row together');

  // ---- payment experience per company (V1 build step 4): append-only, organisation-only ----
  const dayIso = new Date(Date.now() - 2 * 864e5).toISOString().slice(0, 10);
  // every entry carries a short reason (owner, 2026-10-22, #193)
  let noReason = 0; try { await service.handle({ user: A, op: 'enterPayment', args: { fileId: openA.file_id, entry: { observedAt: dayIso, daysBeyondTerms: 20, note: marker } } }); } catch (e) { noReason = e.status; }
  check(noReason === 422, `a payment entry without a reason is refused (${noReason})`);
  const pe = await service.handle({ user: A, op: 'enterPayment', args: { fileId: openA.file_id, entry: { observedAt: dayIso, daysBeyondTerms: 20, note: marker }, reason: 'live test: payment seen' } });
  await service.handle({ user: A, op: 'editPayment', args: { fileId: openA.file_id, entryId: pe.entry.entry_id, entry: { observedAt: dayIso, daysBeyondTerms: 25 }, reason: 'live test: days corrected' } });
  const aPay = await A.client.from('payment_entries').select('entry_id, version, entry').eq('entry_id', pe.entry.entry_id);
  check(!aPay.error && aPay.data.length === 2, `A reads its own payment entry, both versions (${aPay.data?.length ?? aPay.error?.message})`);
  check(await refused(B.client.from('payment_entries').select('*').eq('entry_id', pe.entry.entry_id)), 'B cannot read A\'s payment entries');
  check(await refused(R.client.from('payment_entries').select('*')), 'the requester cannot read payment entries');
  check(await refused(anon.from('payment_entries').select('*')), 'signed out: no payment entries');
  check(await refused(A.client.from('payment_entries').insert({ org_id: orgA, counterparty: 'ticker:MCD', entry_id: 'forged', version: 1, entry: {} })), 'A cannot write a payment entry directly');
  const pRow = (await admin.from('payment_entries').select('id, entry').eq('entry_id', pe.entry.entry_id).order('version').limit(1).single()).data;
  check(!!(await admin.from('payment_entries').update({ entry: { rewritten: true } }).eq('id', pRow.id).select('id')).error, 'the server cannot update a payment entry version');
  check(!!(await admin.from('payment_entries').delete().eq('id', pRow.id).select('id')).error, 'the server cannot delete a payment entry version');
  const dup = await admin.from('payment_entries').insert({ org_id: orgA, counterparty: 'ticker:MCD', entry_id: pe.entry.entry_id, version: 1, entry: {} });
  check(!!dup.error, 'the same entry version cannot be written twice (a concurrent edit is refused)');

  // ---- feedback on a file (beta readiness, 2026-10-19): append-only, organisation-only, no user id or email ----
  await service.handle({ user: A, op: 'sendFeedback', args: { fileId: openA.file_id, kind: 'unclear', message: `live test ${marker}` } });
  const aFb = await A.client.from('file_feedback').select('*').eq('file_id', openA.file_id);
  check(!aFb.error && aFb.data.length === 1, `A reads its organisation's feedback (${aFb.data?.length ?? aFb.error?.message})`);
  check(!aFb.error && !JSON.stringify(aFb.data).includes('@') && !('user_id' in (aFb.data[0] || {})), 'the feedback row holds no email and no user id');
  check(await refused(B.client.from('file_feedback').select('*').eq('file_id', openA.file_id)), 'B cannot read A\'s feedback');
  check(await refused(R.client.from('file_feedback').select('*')), 'the requester cannot read feedback');
  check(await refused(anon.from('file_feedback').select('*')), 'signed out: no feedback');
  check(await refused(A.client.from('file_feedback').insert({ org_id: orgA, file_id: openA.file_id, ticker: 'MCD', kind: 'unclear', message: 'forged' })), 'A cannot write feedback directly');
  const fRow = (await admin.from('file_feedback').select('id').eq('file_id', openA.file_id).limit(1).single()).data;
  check(!!(await admin.from('file_feedback').update({ message: 'rewritten' }).eq('id', fRow.id).select('id')).error, 'the server cannot update feedback');
  check(!!(await admin.from('file_feedback').delete().eq('id', fRow.id).select('id')).error, 'the server cannot delete feedback');
  // beta access requests (20261019130000): nobody but the server reads or writes them
  check(await refused(anon.from('beta_access_requests').select('*')), 'signed out: no access requests');
  check(await refused(anon.from('beta_access_requests').insert({ email: 'x@example.com', company: 'X', source_hash: '0'.repeat(64) })), 'signed out: cannot write an access request directly');
  check(await refused(A.client.from('beta_access_requests').select('*')), 'a member cannot read access requests');
  check(await refused(A.client.from('beta_access_requests').insert({ email: 'x@example.com', company: 'X', source_hash: '0'.repeat(64) })), 'a member cannot write an access request directly');

  // ---- evidence documents (Workstream 4 step 3, 20261021120000_evidence.sql) ----
  const PDF = Buffer.from(`%PDF-1.7\n% ${marker}\n%%EOF\n`);
  const ev = (user, op, args) => evidenceService.handle({ user, op, args });
  const up = await ev(A, 'evidenceUploadUrl', { fileId: openA.file_id, name: 'facility.pdf', mediaType: 'application/pdf', bytes: PDF.length });
  created.objects.push(up.path);
  check(up.path === storagePath(orgA, openA.file_id, up.evidenceId), 'the upload URL is for one path under the organisation and file');
  const put = await A.client.storage.from(EVIDENCE_BUCKET).uploadToSignedUrl(up.path, up.token, PDF, { contentType: 'application/pdf' });
  check(!put.error, `A uploads with the signed URL, as the browser does (${put.error?.message ?? 'ok'})`);
  const again = await A.client.storage.from(EVIDENCE_BUCKET).uploadToSignedUrl(up.path, up.token, Buffer.from('%PDF-1.7 replaced'), { contentType: 'application/pdf' });
  check(!!again.error, 'the uploaded object cannot be replaced through the same URL');
  const fin = await ev(A, 'evidenceFinalise', { fileId: openA.file_id, evidenceId: up.evidenceId, name: 'facility.pdf' });
  check(fin.document.sha256 === crypto.createHash('sha256').update(PDF).digest('hex'), 'finalised: the server read the object back and recorded its SHA-256');
  const html = await ev(A, 'evidenceUploadUrl', { fileId: openA.file_id, name: 'trick.pdf', mediaType: 'application/pdf', bytes: 30 });
  created.objects.push(html.path);
  await A.client.storage.from(EVIDENCE_BUCKET).uploadToSignedUrl(html.path, html.token, Buffer.from('<html><script>x()</script></html>'), { contentType: 'application/pdf' });
  let htmlRefused = false; try { await ev(A, 'evidenceFinalise', { fileId: openA.file_id, evidenceId: html.evidenceId, name: 'trick.pdf' }); } catch (e) { htmlRefused = e.status === 400; }
  const htmlGone = (await admin.storage.from(EVIDENCE_BUCKET).download(html.path)).error;
  check(htmlRefused && !!htmlGone, 'content that is not what the name says is refused and deleted from the bucket');
  const typeRefused = await A.client.storage.from(EVIDENCE_BUCKET).uploadToSignedUrl(html.path, html.token, Buffer.from('<svg/>'), { contentType: 'image/svg+xml' });
  check(!!typeRefused.error, 'the bucket refuses a media type outside its list');
  const aDocs = await A.client.from('evidence_documents').select('evidence_id, sha256');
  check(!aDocs.error && aDocs.data.length === 1 && aDocs.data[0].evidence_id === up.evidenceId, 'A reads its organisation\'s document rows');
  check(await refused(B.client.from('evidence_documents').select('*').eq('org_id', orgA)), 'B cannot read A\'s document rows');
  check(await refused(R.client.from('evidence_documents').select('*')), 'the requester cannot read document rows directly');
  check(await refused(anon.from('evidence_documents').select('*')), 'signed out: no document rows');
  check(await refused(A.client.from('evidence_documents').insert({ evidence_id: crypto.randomUUID(), org_id: orgA, file_id: openA.file_id, storage_path: 'x', sha256: '0'.repeat(64), bytes: 1, media_type: 'application/pdf', original_name: 'x.pdf' })), 'A cannot write a document row directly');
  const dRow = (await admin.from('evidence_documents').select('id').eq('evidence_id', up.evidenceId).single()).data;
  check(!!(await admin.from('evidence_documents').update({ sha256: '1'.repeat(64) }).eq('id', dRow.id).select('id')).error, 'the server cannot rewrite a document row (append-only)');
  check(!!(await admin.from('evidence_documents').delete().eq('id', dRow.id).select('id')).error, 'the server cannot delete a document row');
  for (const [who, c] of [['A', A.client], ['B', B.client], ['the requester', R.client], ['signed out', anon]]) {
    const dl = await c.storage.from(EVIDENCE_BUCKET).download(up.path);
    const ls = await c.storage.from(EVIDENCE_BUCKET).list(`${orgA}/${openA.file_id}`);
    check(!!dl.error && (!!ls.error || (ls.data || []).length === 0), `${who}: no direct read or listing of the bucket (only signed URLs)`);
  }
  const pub = await fetch(`${env.url}/storage/v1/object/public/${EVIDENCE_BUCKET}/${up.path}`);
  check(pub.status >= 400, `no public URL (${pub.status})`);
  let bUrl = 0; try { await ev(B, 'evidenceDownloadUrl', { fileId: openA.file_id, evidenceId: up.evidenceId }); } catch (e) { bUrl = e.status; }
  check(bUrl === 404, `B gets no download URL for A's document (${bUrl})`);
  let rUrl = 0; try { await ev(R, 'evidenceDownloadUrl', { fileId: openA.file_id, evidenceId: up.evidenceId }); } catch (e) { rUrl = e.status; }
  check(rUrl === 404, `the requester gets no download URL for the organisation's document (${rUrl})`);
  const dlA = await ev(A, 'evidenceDownloadUrl', { fileId: openA.file_id, evidenceId: up.evidenceId });
  const got = await fetch(dlA.url);
  const body = Buffer.from(await got.arrayBuffer());
  check(got.ok && body.equals(PDF) && /attachment/i.test(got.headers.get('content-disposition') || ''), `A downloads through the signed URL, as an attachment (${got.status})`);
  const short = await admin.storage.from(EVIDENCE_BUCKET).createSignedUrl(up.path, 1);
  await new Promise((r) => setTimeout(r, 2500));
  check((await fetch(short.data.signedUrl)).status >= 400, 'an expired signed URL fails');
  const viewed = await admin.from('audit_log').select('action, detail').eq('org_id', orgA).eq('action', 'evidence viewed');
  check(!viewed.error && viewed.data.length === 1 && !JSON.stringify(viewed.data).includes('facility'), 'the opening is in the audit log, by ids only');
  const cited = await ev(A, 'enter', { fileId: openA.file_id, args: { input: 'additional', items: [{ field: 'balance.undrawnCommittedFacilities', value: 4e9, committedBeyond12Months: true }], reason: 'revolver',
    documents: [{ kind: 'upload', evidence_id: up.evidenceId, pageRef: 'p. 3' }, { kind: 'filing', accession: MCD.period.accession, pageRef: 'note 9' }] } });
  const citedDocs = cited.records[0].proposals.at(-1).documents;
  check(citedDocs.length === 2 && citedDocs[0].sha256 === fin.document.sha256, 'an entry cites the document and the filing, saved through file_commit()');
  let bCite = 0; try { await ev(B, 'enter', { fileId: openB.file_id, args: { input: 'ebitda', amount: 1e8, cash: false, reason: 'x', documents: [{ kind: 'upload', evidence_id: up.evidenceId, pageRef: '1' }] } }); } catch (e) { bCite = e.status; }
  check(bCite === 400, `B cannot cite A's document (${bCite})`);
  const rm = await evidenceService.removeEvidence({ orgId: orgA, evidenceId: up.evidenceId, reason: 'live test removal', by: 'live test' });
  const rmGone = (await admin.storage.from(EVIDENCE_BUCKET).download(up.path)).error;
  const rmRow = await admin.from('evidence_documents').select('sha256').eq('evidence_id', up.evidenceId).single();
  check(rm.marked === 1 && !!rmGone && rmRow.data?.sha256 === fin.document.sha256, 'a removal deletes the object, keeps the row and hash, and marks the citation removed');
  check(!!(await admin.from('evidence_removals').delete().eq('evidence_id', up.evidenceId).select('id')).error, 'the server cannot delete a removal record');
  check(await refused(B.client.from('evidence_removals').select('*')), 'B cannot read A\'s removals');

  // ---- Workstream 4 step 5: approval rights (20261022120000_approvals.sql) and second-person approval ----
  const AP = await makeUser('approver'), X = await makeUser('no-rights');
  const apRow = await admin.from('members').insert({ org_id: orgA, user_id: AP.id, role: 'approver', can_approve: true }).select('role, can_approve').single();
  check(!apRow.error && apRow.data.role === 'approver' && apRow.data.can_approve === true, 'the database takes an approver-only seat');
  check(!!(await admin.from('members').insert({ org_id: orgA, user_id: X.id, role: 'approver' })).error, 'an approver without approval rights is refused by the database');
  check(!!(await admin.from('members').insert({ org_id: orgA, user_id: X.id, role: 'owner', can_approve: true })).error, 'an unknown role is refused by the database');
  const selfGrant = await A.client.from('members').update({ can_approve: true }).eq('user_id', A.id).select('can_approve');
  const aRight = (await admin.from('members').select('can_approve').eq('user_id', A.id).single()).data;
  check((!!selfGrant.error || !selfGrant.data?.length) && aRight.can_approve === false, 'a user cannot give themselves approval rights');
  await approvalService.handle({ user: AP, op: 'acceptBetaTerms', args: { version: BETA_TERMS_VERSION } });
  const apWho = await approvalService.handle({ user: AP, op: 'whoami' });
  check(apWho.role === 'approver' && apWho.canApprove === true, 'whoami: an approver-only seat with approval rights');
  check((await approvalService.handle({ user: A, op: 'whoami' })).canApprove === false, 'whoami: A has no approval rights');
  const apState = await approvalService.handle({ user: AP, op: 'state' });
  check(apState.records.some((r) => r.file_id === openA.file_id), 'the approver reads the organisation\'s files');
  let apSign = 0; try { await approvalService.handle({ user: AP, op: 'signScore', args: { fileId: openA.file_id } }); } catch (e) { apSign = e.status; }
  check(apSign === 403, `an approver-only seat cannot sign (${apSign})`);
  const big = await approvalService.handle({ user: A, op: 'openFile', args: { ticker: 'MCD' } }); created.files.push(big.file_id);
  const cashFiled = (await admin.from('files').select('record').eq('file_id', big.file_id).single()).data.record.statements.balance.cashAndCashEquivalents;
  await approvalService.handle({ user: A, op: 'enter', args: { fileId: big.file_id, args: { input: 'correction', corrections: [{ field: 'balance.cashAndCashEquivalents', value: cashFiled * 10 }], reason: 'cash per the bank letter',
    documents: [{ kind: 'filing', accession: MCD.period.accession, pageRef: 'p. 52' }] } } });
  await approvalService.handle({ user: A, op: 'signScore', args: { fileId: big.file_id } });
  const signedRec = (await admin.from('files').select('record').eq('file_id', big.file_id).single()).data.record;
  const need = approvalStatus(signedRec);
  check(need?.state === 'awaiting' && need.headline < need.signed, `the Signed score ${signedRec.signedScore.score.total} over Filed ${signedRec.baseScore.total} awaits approval, shown as ${need?.headline}`);
  let selfApprove = 0; try { await approvalService.handle({ user: A, op: 'decideApproval', args: { fileId: big.file_id, decision: 'approve' } }); } catch (e) { selfApprove = e.status; }
  check(selfApprove === 403, `the signer cannot approve (${selfApprove})`);
  let otherOrg = 0; try { await approvalService.handle({ user: AP, op: 'decideApproval', args: { fileId: openB.file_id, decision: 'approve' } }); } catch (e) { otherOrg = e.status; }
  check(otherOrg === 404, `the approver cannot approve another organisation's file (${otherOrg})`);
  await approvalService.handle({ user: AP, op: 'decideApproval', args: { fileId: big.file_id, decision: 'approve' } });
  const approvedRec = (await admin.from('files').select('record, version').eq('file_id', big.file_id).single()).data;
  check(approvalStatus(approvedRec.record)?.state === 'approved', 'the approval is on the file\'s record');
  const apVersion = (await admin.from('file_versions').select('action, saved_by').eq('file_id', big.file_id).eq('version', approvedRec.version).single()).data;
  const apAudit = (await admin.from('audit_log').select('action, user_id').eq('file_id', big.file_id).eq('action', 'approved')).data;
  check(apVersion?.action === 'approved' && apVersion.saved_by === AP.id && apAudit?.length === 1 && apAudit[0].user_id === AP.id, 'saved with its file version and audit row, by the approver (one file_commit)');
  check(await refused(B.client.from('files').select('record').eq('file_id', big.file_id)), 'B cannot read A\'s approval');

  // ---- the upload route (Workstream 3 release 1, 20261022130000_statement_uploads.sql) ----
  const uploadService = uploadServiceFor([orgA, orgB]);
  const upl = (user, op, args) => uploadService.handle({ user, op, args });
  {
    const onlyA = uploadServiceFor([orgA]);
    const whoA = await onlyA.handle({ user: A, op: 'whoami', args: {} }), whoB = await onlyA.handle({ user: B, op: 'whoami', args: {} });
    const offB = await onlyA.handle({ user: B, op: 'statementUploadUrl', args: { name: 'keen.xlsx', bytes: UPLOAD_XLSX.length } }).then(() => null, (e) => e);
    check(whoA.uploads.enabled === true && whoB.uploads.enabled === false && offB?.code === 'uploads-off', 'uploads only for the organisations listed in FILE_UPLOADS_ORGS: another organisation sees "not switched on"');
  }
  const u1 = await upl(A, 'statementUploadUrl', { name: 'keen.xlsx', bytes: UPLOAD_XLSX.length });
  created.objects.push(u1.path);
  check(u1.path === `${orgA}/uploads/${u1.uploadId}`, 'an upload URL for one path under the organisation\'s uploads');
  const xput = await A.client.storage.from(EVIDENCE_BUCKET).uploadToSignedUrl(u1.path, u1.token, UPLOAD_XLSX, { contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  check(!xput.error, `the workbook goes to the private bucket on its signed URL${xput.error ? `: ${xput.error.message}` : ''}`);
  const readU = await upl(A, 'readStatementUpload', { uploadId: u1.uploadId, name: 'keen.xlsx' });
  const uRow = (await admin.from('statement_uploads').select('upload_id, sha256, bytes, kind, uploaded_at').eq('upload_id', u1.uploadId).single()).data;
  // the expected preview score from the engine on the same workbook and upload time (no typed score: it moves with each revision)
  const expectU = scoreUpload(templateFromWorkbook(readWorkbook(UPLOAD_XLSX)).template, { uploadedAt: uRow?.uploaded_at, by: A.email });
  check(expectU.outcome === 'scored' && readU.outcome === 'scored' && readU.score.total === expectU.score.total, `read back, checked and scored as a preview (${readU.outcome}, ${readU.score?.total}; the engine on the same workbook: ${expectU.score?.total})`);
  check(uRow?.sha256 === crypto.createHash('sha256').update(UPLOAD_XLSX).digest('hex') && uRow.bytes === UPLOAD_XLSX.length && uRow.kind === 'template', 'recorded in statement_uploads with its SHA-256');
  const openU = await upl(A, 'openStatementUpload', { uploadId: u1.uploadId, company: { name: `Example Supply ${run}` } }); created.files.push(openU.file_id);
  const uRec = (await admin.from('files').select('ticker, record').eq('file_id', openU.file_id).single()).data;
  check(uRec?.ticker === `PRIVATE:${openU.company.id}` && uRec.record.statementSource === 'upload' && uRec.record.privateCompany.name === `Example Supply ${run}`, 'the file opens under PRIVATE:<id>, shown by the company\'s name');
  let sameCo = null; const u2 = await upl(A, 'statementUploadUrl', { name: 'keen.xlsx', bytes: UPLOAD_XLSX.length }); created.objects.push(u2.path);
  await A.client.storage.from(EVIDENCE_BUCKET).uploadToSignedUrl(u2.path, u2.token, UPLOAD_XLSX, { contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  try { await upl(A, 'openStatementUpload', { uploadId: u2.uploadId, company: { name: `EXAMPLE SUPPLY ${run} INC` } }); } catch (e) { sameCo = e; }
  check(sameCo?.code === 'same-company' && sameCo.detail?.similar?.[0]?.id === openU.company.id, 'a close name asks "Is this the same company?"');
  let bUse = 0; try { await upl(B, 'readStatementUpload', { uploadId: u1.uploadId }); } catch (e) { bUse = e.status; }
  check(bUse === 404, `B cannot read A's upload through the server (${bUse})`);
  const bComp = await upl(B, 'statementUploadUrl', { name: 'keen.xlsx', bytes: UPLOAD_XLSX.length }); created.objects.push(bComp.path);
  await B.client.storage.from(EVIDENCE_BUCKET).uploadToSignedUrl(bComp.path, bComp.token, UPLOAD_XLSX, { contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const bRead = await upl(B, 'readStatementUpload', { uploadId: bComp.uploadId });
  let bOpen = 0; try { await upl(B, 'openStatementUpload', { uploadId: bComp.uploadId, company: { id: openU.company.id } }); } catch (e) { bOpen = e.status; }
  check(bRead.companies.length === 0 && bOpen === 404, `companies stay in their organisation: B lists none of A's and cannot use one (${bOpen})`);
  check(await refused(B.client.from('statement_uploads').select('*').eq('org_id', orgA)), 'B cannot read A\'s upload rows');
  check(await refused(anon.from('statement_uploads').select('*')), 'signed out: no upload rows');
  check(await refused(A.client.from('statement_uploads').insert({ upload_id: crypto.randomUUID(), org_id: orgA, storage_path: 'x', sha256: '0'.repeat(64), bytes: 1, media_type: 'x', original_name: 'x', kind: 'template' })), 'nobody writes an upload row directly');
  const uDel = await admin.from('statement_uploads').delete().eq('upload_id', u1.uploadId).select('upload_id');
  check(!!uDel.error, 'upload rows are append-only (the server cannot delete one)');
  const uDirect = await A.client.storage.from(EVIDENCE_BUCKET).download(u1.path);
  check(!!uDirect.error, 'the workbook cannot be read from the bucket directly');
  const anonList = await anon.storage.from(EVIDENCE_BUCKET).list(`${orgA}/uploads`);
  check(!!anonList.error || !anonList.data?.length, 'signed out: the uploads cannot be listed');
  let viaTicker = 0; try { await service.handle({ user: A, op: 'openFile', args: { ticker: uRec.ticker } }); } catch (e) { viaTicker = e.status; }
  check(viaTicker === 400, `no SEC path runs on a PRIVATE: id (openFile refused: ${viaTicker})`);

  // ---- AI usage (server/ai.js, 20261023120000_ai_calls.sql): a fake Claude client, so no API call is made ----
  const fakeClaude = { messages: { create: async (p) => ({ model: p.model, stop_reason: 'end_turn', content: [{ type: 'text', text: '{}' }], usage: { input_tokens: 1000, output_tokens: 100 } }) } };
  const liveAi = createAi({ FILE_AI: 'on', FILE_AI_MONTHLY_DOCUMENTS: '1' }, { db, client: fakeClaude });
  const aiCtx = { org: { org_id: orgA }, user: { id: A.id } };
  const aiDoc = crypto.randomUUID();
  await liveAi.call(aiCtx, { purpose: 'document-read', params: { max_tokens: 10, messages: [] }, document: { id: aiDoc, counts: true } });
  const aiRow = (await admin.from('ai_calls').select('purpose, model, input_tokens, output_tokens, cost_usd, counts_document').eq('org_id', orgA).eq('document_id', aiDoc).single()).data;
  check(aiRow?.purpose === 'document-read' && aiRow.input_tokens === 1000 && Number(aiRow.cost_usd) === 0.0075 && aiRow.counts_document === true, 'an AI call is logged in ai_calls with its tokens and cost');
  const aiUse = await liveAi.usage(orgA);
  check(aiUse.documents === 1 && aiUse.calls === 1 && aiUse.remaining === 0, `ai_usage_since() counts the organisation's month (${aiUse.documents} document, ${aiUse.calls} call)`);
  let aiCap = null; try { await liveAi.call(aiCtx, { purpose: 'document-read', params: { max_tokens: 10, messages: [] }, document: { id: crypto.randomUUID(), counts: true } }); } catch (e) { aiCap = e.code; }
  check(aiCap === 'ai-cap', `the monthly cap holds through the database (${aiCap})`);
  check((await A.client.from('ai_calls').select('id').eq('org_id', orgA)).data?.length === 1, 'A reads its own organisation\'s AI calls');
  check(await refused(B.client.from('ai_calls').select('*').eq('org_id', orgA)), 'B cannot read A\'s AI calls');
  check(await refused(anon.from('ai_calls').select('*')), 'signed out: no AI calls');
  check(await refused(A.client.from('ai_calls').insert({ org_id: orgA, purpose: 'review-notes', model: 'x', outcome: 'x' })), 'nobody writes an AI call row directly');
  check(await refused(A.client.rpc('ai_usage_since', { p_org: orgA, p_since: '2000-01-01T00:00:00Z' })), 'a user cannot call ai_usage_since()');
  const aiDel = await admin.from('ai_calls').delete().eq('org_id', orgA).select('id');
  check(!!aiDel.error, 'AI call rows are append-only (the server cannot delete one)');

  // ---- document readings (20261023130000_document_reading.sql): a document upload row and its reading, through the
  // server's database methods (no object, no AI call) ----
  const docId = crypto.randomUUID(), docSha = crypto.createHash('sha256').update(`doc-${run}`).digest('hex');
  const docRow = { upload_id: docId, org_id: orgA, storage_path: `${orgA}/uploads/${docId}`, sha256: docSha, bytes: 1000, media_type: 'application/pdf', original_name: 'statements.pdf',
    kind: 'document', uploaded_by: A.id, uploader_relationship: 'supplier', document_source: 'company', answers: { bankruptcy: { answer: 'unknown', source: 'user' }, goingConcern: { answer: 'no', source: 'auditor-report', page: 65 } } };
  await db.statementUploadAdd(docRow);
  const noWho = crypto.randomUUID();
  let noWhoRefused = false; try { await db.statementUploadAdd({ ...docRow, upload_id: noWho, storage_path: `${orgA}/uploads/${noWho}`, uploader_relationship: null }); } catch { noWhoRefused = true; }
  check(noWhoRefused, 'a document upload must say who is uploading');
  const pdfTpl = crypto.randomUUID();
  let pdfTplRefused = false; try { await db.statementUploadAdd({ ...docRow, upload_id: pdfTpl, storage_path: `${orgA}/uploads/${pdfTpl}`, kind: 'template' }); } catch { pdfTplRefused = true; }
  check(pdfTplRefused, 'a template upload stays a workbook of at most 5 MB');
  const ext = { extraction_id: crypto.randomUUID(), upload_id: docId, org_id: orgA, model: 'claude-opus-5-5', prompt_version: 'reader-1', pages_total: 77, pages_sent: [40, 42, 43],
    selection: { statements: [40, 42, 43] }, template: { version: 'KEEN-UPLOAD-2' }, lines: { 'current.income.revenue': { status: 'value', value: 1 } }, page_text: { 40: ['Total net sales 1'] }, sha256: docSha, calls: 1, usage: { input_tokens: 1, output_tokens: 1 }, created_by: A.id };
  await db.extractionAdd(ext);
  check((await db.extractionGet(orgA, ext.extraction_id))?.pages_sent?.length === 3, 'a reading is recorded in statement_extractions');
  let wrongSha = false; try { await db.extractionAdd({ ...ext, extraction_id: crypto.randomUUID(), sha256: '0'.repeat(64) }); } catch { wrongSha = true; }
  check(wrongSha, 'a reading must name its document upload\'s SHA-256');
  let wrongOrg = false; try { await db.extractionAdd({ ...ext, extraction_id: crypto.randomUUID(), org_id: orgB }); } catch { wrongOrg = true; }
  check(wrongOrg, 'a reading cannot be filed under another organisation');
  check((await A.client.from('statement_extractions').select('extraction_id').eq('upload_id', docId)).data?.length === 1, 'A reads its own organisation\'s readings');
  check(await refused(B.client.from('statement_extractions').select('*').eq('org_id', orgA)), 'B cannot read A\'s readings');
  check(await refused(anon.from('statement_extractions').select('*')), 'signed out: no readings');
  check(await refused(A.client.from('statement_extractions').insert({ ...ext, extraction_id: crypto.randomUUID() })), 'nobody writes a reading directly');
  const extDel = await admin.from('statement_extractions').delete().eq('extraction_id', ext.extraction_id).select('extraction_id');
  check(!!extDel.error, 'readings are append-only (the server cannot delete one)');
  const extUpd = await admin.from('statement_extractions').update({ page_text: null }).eq('extraction_id', ext.extraction_id).select('extraction_id');
  check(!!extUpd.error, 'readings are append-only (the server cannot clear the text outside a removal)');

  // ---- removal on request (20261023140000_document_removals.sql): the document upload above, removed by the server ----
  const remSvc = createFileService({ db, secStatements: async () => { throw new Error('not used'); } });
  const extBefore = (await admin.from('statement_extractions').select('*').eq('extraction_id', ext.extraction_id).single()).data;
  const rem = await remSvc.removeDocumentUpload({ orgId: orgA, uploadId: docId, reason: 'live test removal', by: 'live test' });
  check(rem.upload_id === docId, 'a document upload is removed on request');
  const extAfter = (await admin.from('statement_extractions').select('*').eq('extraction_id', ext.extraction_id).single()).data;
  // jsonb keeps no key order (shorter keys first), so rows are compared with their keys sorted
  const canon = (v) => (Array.isArray(v) ? v.map(canon) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])])) : v);
  const same = (a, b) => JSON.stringify(canon(a)) === JSON.stringify(canon(b));
  const { page_text: _ptBefore, ...keptBefore } = extBefore ?? {}, { page_text: _ptAfter, ...keptAfter } = extAfter ?? {};
  check(rem.textCleared === 1 && extAfter?.page_text === null, 'the removal clears the reading\'s copied text (page_text)');
  check(!!extBefore && same(keptAfter, keptBefore) && same(extAfter?.lines, ext.lines) && extAfter?.sha256 === docSha && same(extAfter?.pages_sent, ext.pages_sent),
    'the confirmed figures, citations and fingerprint stay (every column but page_text unchanged)');
  check(!!(await admin.rpc('document_removal_clear_text', { p_org: orgA, p_upload: crypto.randomUUID() })).error, 'the text is cleared only for a recorded removal');
  check(await refused(A.client.rpc('document_removal_clear_text', { p_org: orgA, p_upload: docId })), 'a member cannot call the clearing');
  check(!!(await admin.from('statement_extractions').update({ prompt_version: 'x' }).eq('extraction_id', ext.extraction_id).select('extraction_id')).error, 'after a removal the reading is still append-only');
  check((await A.client.from('statement_upload_removals').select('upload_id').eq('upload_id', docId)).data?.length === 1, 'A reads its own organisation\'s removals');
  check(await refused(B.client.from('statement_upload_removals').select('*').eq('org_id', orgA)), 'B cannot read A\'s removals');
  check(await refused(anon.from('statement_upload_removals').select('*')), 'signed out: no removals');
  check(await refused(A.client.from('statement_upload_removals').insert({ upload_id: docId, org_id: orgA, reason: 'x', removed_by: 'x' })), 'nobody writes a removal directly');
  let remOrg = false; try { await db.uploadRemovalAdd({ upload_id: docId, org_id: orgB, reason: 'x', removed_by: 'x' }); } catch { remOrg = true; }
  check(remOrg, 'a removal cannot be filed under another organisation');
  const remDel = await admin.from('statement_upload_removals').delete().eq('upload_id', docId).select('upload_id');
  check(!!remDel.error, 'removals are append-only (the server cannot delete one)');

  // ---- /api/admin: the calibration data (ratings) only for admins ----
  const serverEnv = { FILE_SUPABASE_URL: env.url, FILE_SUPABASE_ANON_KEY: env.anonKey, FILE_SUPABASE_SERVICE_ROLE_KEY: env.serviceKey, SEC_USER_AGENT: env.secUserAgent || 'File live test test@example.com' };
  const adminGet = async (token) => {
    const res = { statusCode: 0, body: '', setHeader() {}, end(b) { this.body = b; } };
    await handleAdmin({ method: 'GET', headers: token ? { authorization: `Bearer ${token}` } : {} }, res, serverEnv);
    return res;
  };
  const anonRes = await adminGet(null);
  check(anonRes.statusCode === 401 && !anonRes.body.includes('externalRating'), `/api/admin signed out: ${anonRes.statusCode}, no ratings`);
  const memberRes = await adminGet(A.token);
  check(memberRes.statusCode === 404 && !memberRes.body.includes('externalRating'), `/api/admin as a member who is not an admin: ${memberRes.statusCode}, no ratings`);
  const T = await makeUser('admin');
  await admin.from('app_admins').insert({ user_id: T.id });
  const adminRes = await adminGet(T.token);
  check(adminRes.statusCode === 200 && JSON.parse(adminRes.body).companies.some((c) => c.externalRating), `/api/admin as an admin (app_admins): ${adminRes.statusCode}, ratings served`);

  // ---- the demo account (owner, 2026-10-28; 20261029120000_demo_access.sql) ----
  // a test demo user in a test demo organisation (is_demo and is_test, made by demo_new_organisation()); a tester's MCD
  // score with a payment entry, a correction and a signature; the demo reset (a fresh demo organisation); MCD scored again
  const DU = await makeUser('demo');
  const demoOrg1 = await db.demoNewOrganisation(DU.id, `File test ${run} demo`, { test: true }); created.orgs.push(demoOrg1);
  // the demo's server checks (PR 2): a service with a test demo address; each request carries its session's demo key
  const DEMO_ADDR = `try-${run}@demo.example`;
  const demoService = createFileService({ db, secStatements: async () => ({ statements: structuredClone(MCD), fetchedAt: MCD.fetchedAt, origin: 'sec' }), demo: { email: DEMO_ADDR, dailyCap: 200 } });
  DU.sessionId = sessionIdOf(DU.token);
  const dmeta = { demoKey: demoKeyOf(DEMO_ADDR, DU.sessionId), sourceHash: `test-${run}` };
  const dcall = (op, args, user = DU, meta = dmeta) => demoService.handle({ user, op, args, meta });
  await dcall('acceptBetaTerms', { version: BETA_TERMS_VERSION });
  const dOpen = await dcall('openFile', { ticker: 'MCD' }); created.files.push(dOpen.file_id);
  await dcall('enterPayment', { fileId: dOpen.file_id, entry: { observedAt: '2026-10-01', daysPastDue: 120, nature: 'credit', note: 'a tester entry' }, reason: 'as observed' });
  await dcall('enter', { fileId: dOpen.file_id, args: { input: 'correction', corrections: [{ field: 'balance.cashAndCashEquivalents', value: 1e9 }], reason: 'a tester correction' } });
  await dcall('signScore', { fileId: dOpen.file_id, by: 'tester' });
  const dBefore = await dcall('file', { fileId: dOpen.file_id });
  check(dBefore.record.proposals.length > 0 && !!dBefore.record.signedScore && dBefore.payments.versions.length === 1, 'demo: the tester\'s entry, correction, signature and payment entry are recorded');
  const demoOrg2 = await db.demoNewOrganisation(DU.id, `File test ${run} demo`, { test: true }); created.orgs.push(demoOrg2);
  const dMembers = (await admin.from('members').select('org_id').eq('user_id', DU.id)).data;
  check(dMembers.length === 1 && dMembers[0].org_id === demoOrg2, 'demo reset: one membership, in the new demo organisation');
  const dAgainOpen = await dcall('openFile', { ticker: 'MCD' }); created.files.push(dAgainOpen.file_id);
  const dAgain = await dcall('file', { fileId: dAgainOpen.file_id });
  check(dAgain.record.proposals.length === 0 && !dAgain.record.signedScore && dAgain.payments.versions.length === 0, 'demo reset: MCD scored again shows none of the old entries, corrections, signatures or payment entries');
  check(await dcall('file', { fileId: dOpen.file_id }).then(() => false, (e) => e.status === 404), 'demo reset: the old score is "not found" to the demo user');
  check((await DU.client.from('files').select('file_id').eq('org_id', demoOrg1)).data?.length === 0 && (await DU.client.from('payment_entries').select('id').eq('org_id', demoOrg1)).data?.length === 0,
    'demo reset: RLS gives the demo user none of the old organisation\'s files or payment entries');
  check((await admin.from('payment_entries').select('id').eq('org_id', demoOrg1)).data?.length === 1 && (await admin.from('files').select('file_id').eq('org_id', demoOrg1)).data?.length === 1, 'demo reset: the old rows are kept (nothing deleted)');
  check((await DU.client.from('files').select('file_id').eq('org_id', orgA)).data?.length === 0, 'demo: the demo user reads nothing of another organisation');
  // guards, in the database (service role included)
  check(!!(await admin.from('members').insert({ org_id: demoOrg2, user_id: B.id, role: 'user' })).error, 'demo: a demo organisation takes no second member');
  check(!!(await admin.from('members').insert({ org_id: orgA, user_id: DU.id, role: 'user' })).error, 'demo: a demo member joins no other organisation');
  check(!!(await admin.from('app_admins').insert({ user_id: DU.id })).error, 'demo: a demo member is never made an admin');
  check(!!(await admin.rpc('demo_new_organisation', { p_user: A.id, p_name: 'x', p_test: true })).error && (await admin.from('members').select('org_id').eq('user_id', A.id)).data.length === 1, 'demo: the reset refuses a member of a normal organisation, whose membership is unchanged');
  check(!!(await admin.rpc('demo_new_organisation', { p_user: T.id, p_name: 'x', p_test: true })).error, 'demo: the reset refuses an admin');
  check(!!(await admin.from('organisations').update({ is_demo: false }).eq('id', demoOrg2).select('id')).error && !!(await admin.from('organisations').update({ is_demo: true }).eq('id', orgA).select('id')).error, 'demo: is_demo is set at creation only');
  check(await refused(DU.client.rpc('demo_new_organisation', { p_user: DU.id, p_name: 'x', p_test: true })) && await refused(A.client.rpc('signin_attempts_prune')), 'demo: users cannot run the reset or the prune (service role only)');
  // the two new tables: no user reads them; the terms acceptances are append-only
  const sess = crypto.randomUUID();
  check(!(await admin.from('demo_terms_acceptances').insert({ user_id: DU.id, session_id: sess, terms_version: BETA_TERMS_VERSION, source_hash: `test-${run}` })).error, 'demo: a terms acceptance is recorded per session');
  check(!!(await admin.from('demo_terms_acceptances').insert({ user_id: DU.id, session_id: sess, terms_version: BETA_TERMS_VERSION })).error, 'demo: once per session and version');
  check(!!(await admin.from('demo_terms_acceptances').delete().eq('session_id', sess).select('id')).error, 'demo: terms acceptances are append-only (the server cannot delete one)');
  check(!(await admin.from('signin_attempts').insert({ source_hash: `test-${run}` })).error, 'demo: a sign-in attempt is recorded');
  check((await DU.client.from('demo_terms_acceptances').select('id')).data?.length === 0 && (await DU.client.from('signin_attempts').select('id')).data?.length === 0, 'demo: no user reads the terms acceptances or the sign-in attempts');
  // the demo's sign-in, key and terms (PR 2): a session made on the server (no email), a new session id, the key per session
  const liveFrom = `live-${run}`, liveHash = sourceHashOf(liveFrom, env.serviceKey), since = new Date(Date.now() - 60e3).toISOString();
  const viaEmail = await signIn(db, { body: { email: 'someone@example.com' }, address: liveFrom, key: env.serviceKey, demoEmail: DEMO_ADDR, createSession: () => db.sessionFor(DU.email) });
  check(viaEmail.method === 'email' && Object.keys(viaEmail).length === 1, 'demo sign-in: any other address answers { method: \'email\' } and nothing else');
  const viaDemo = await signIn(db, { body: { email: `  ${DEMO_ADDR.toUpperCase()} ` }, address: liveFrom, key: env.serviceKey, demoEmail: DEMO_ADDR, createSession: () => db.sessionFor(DU.email) });
  const dUser = viaDemo.session ? await db.verifyUser(viaDemo.session.access_token) : null;
  check(viaDemo.method === 'demo' && dUser?.id === DU.id && !!dUser.sessionId && dUser.sessionId !== DU.sessionId && viaDemo.key === demoKeyOf(DEMO_ADDR, dUser.sessionId),
    'demo sign-in: the demo address (any case and spacing) gets a session for the demo user, made on the server, and the key of its session');
  check(await db.countSigninAttempts({ sourceHash: liveHash, since }) === 2, 'demo sign-in: every attempt is recorded for the rate limit, as a keyed hash');
  const meta2 = { demoKey: viaDemo.key, sourceHash: `test-${run}` };
  check((await dcall('whoami', {}, dUser, meta2)).betaTerms.acceptedAt === null && await dcall('state', {}, dUser, meta2).then(() => false, (e) => e.status === 403), 'demo: a new session accepts the beta terms again');
  check(await dcall('whoami', {}, dUser, {}).then(() => false, (e) => e.status === 401 && e.code === 'demo-signed-out'), 'demo: a request without the demo key: "Please sign in again"');
  check(await dcall('whoami', {}, dUser, { demoKey: demoKeyOf('old-address@demo.example', dUser.sessionId) }).then(() => false, (e) => e.status === 401), 'demo: a key made from an old demo address: "Please sign in again"');
  check(await dcall('whoami', {}, dUser, dmeta).then(() => false, (e) => e.status === 401), 'demo: another session\'s key is refused');
  await dcall('acceptBetaTerms', { version: BETA_TERMS_VERSION }, dUser, meta2);
  const dWho = await dcall('whoami', {}, dUser, meta2);
  check(dWho.demo === true && dWho.user.email === DEMO_USER_NAME && !dWho.admin && !dWho.aiSummary.enabled && !dWho.uploads.enabled && !dWho.evidence.enabled && !!dWho.betaTerms.acceptedAt,
    'demo: shown as "Demo user", never an admin, no AI, uploads or evidence; the terms accepted for this session');
  const dTerms = (await admin.from('demo_terms_acceptances').select('session_id, source_hash').eq('session_id', dUser.sessionId)).data;
  check(dTerms?.length === 1 && dTerms[0].source_hash === `test-${run}`, 'demo: the acceptance recorded for the session, with the sender\'s keyed hash');
  check(await db.countUserAudit(DU.id, 'open file', new Date(Date.now() - 3600e3).toISOString()) === 2, 'demo: the daily cap counts the demo user\'s opened scores across its organisations');
  await db.signOutUser(DU.email);
  const anonC = createClient(env.url, env.anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
  check(!!(await anonC.auth.refreshSession({ refresh_token: viaDemo.session.refresh_token })).error, 'demo-signout: every demo session is ended (an earlier session cannot be refreshed)');
  await admin.from('signin_attempts').delete().eq('source_hash', liveHash);
  await admin.from('signin_attempts').delete().eq('source_hash', `test-${run}`);

  // ---- 3b. public scoring (owner, 2026-11-08; migration 20261110120000_public_scoring.sql): the request rows, counted for
  // the limits, as keyed hashes; no user reads them or runs the prune. The robot check is a stand-in here (no Cloudflare
  // call); no SEC request is made.
  const pubFrom = `203.0.113.${(crypto.randomBytes(1)[0] % 200) + 20}`, pubHash = sourceHashOf(visitorOf(pubFrom), env.serviceKey);
  const pubGate = (fresh) => publicGate(db, { ticker: 'MCD', token: 't', address: pubFrom, key: env.serviceKey, secret: 's', isFresh: async () => fresh, verify: async () => true });
  await pubGate(true); await pubGate(false);
  const pubRows = (await admin.from('public_score_requests').select('source_hash, sec_read').eq('source_hash', pubHash)).data ?? [];
  check(pubRows.length === 2 && pubRows.filter((r) => r.sec_read).length === 1 && !JSON.stringify(pubRows).includes(pubFrom), 'public scoring: each request recorded once, as a keyed hash, with whether it needed SEC');
  for (let i = 2; i < PUBLIC_LIMITS.perSourcePerHour; i++) await pubGate(true);
  check(await pubGate(true).then(() => false, (e) => e.status === 429 && e.code === 'visitor-limit'), `public scoring: the ${PUBLIC_LIMITS.perSourcePerHour + 1}th score in an hour from one visitor is refused, counted across instances in the table`);
  check(!!(await admin.from('public_score_requests').insert({ source_hash: 'not-a-hash', sec_read: false })).error, 'public scoring: a row that is not a keyed hash is refused');
  // the table's grants are revoked from authenticated and anon (as well as RLS with no policy), so a user's select is refused
  // outright (permission denied, data null) rather than answered with no rows; either is "no read". The rows exist (above).
  const pubRead = await A.client.from('public_score_requests').select('id');
  check(!!pubRead.error || pubRead.data?.length === 0, `public scoring: no user reads the request rows (${pubRead.error ? `refused: ${pubRead.error.code ?? pubRead.error.message}` : `${pubRead.data?.length} rows`})`);
  const pubWrite = await A.client.from('public_score_requests').insert({ source_hash: pubHash, sec_read: false });
  check(!!pubWrite.error, `public scoring: no user writes a request row (${pubWrite.error ? `refused: ${pubWrite.error.code ?? pubWrite.error.message}` : 'written'})`);
  const anonP = createClient(env.url, env.anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
  check(!!(await anonP.from('public_score_requests').insert({ source_hash: pubHash, sec_read: false })).error && await refused(anonP.from('public_score_requests').select('id')), 'public scoring: the anon key neither writes nor reads them');
  check(await refused(A.client.rpc('public_score_requests_prune')) && !(await admin.rpc('public_score_requests_prune')).error, 'public scoring: only the server runs the prune');
  await admin.from('public_score_requests').delete().eq('source_hash', pubHash);

  // ---- 3c. API v1 cases (owner's draft contract, 2026-12-13; migration 20261214120000_api_cases.sql): a case's records
  // are appended, never changed; a case is read only with the key that opened it; no user or anon key reads or writes them;
  // the test's own cases are removed through api_case_events_test_cleanup (the company marked keen_test). No SEC request.
  const caseKey = crypto.randomBytes(32).toString('hex'), otherKey = crypto.randomBytes(32).toString('hex');
  const caseEnv = { KEEN_API_KEYS: `${caseKey},${otherKey}`, KEEN_API_CASES: 'on' };
  const caseCall = (method, path, body, key = caseKey) => casesResponse({ method, authorization: `Bearer ${key}`, url: `/api/v1/cases${path}`, body }, caseEnv, { db, rateLimit: () => true });
  const caseTemplate = templateFromWorkbook(readWorkbook(UPLOAD_XLSX)).template;
  const caseWho = { party: 'supplier', actor: 'agent', name: 'live test' };
  const caseOpened = await caseCall('POST', '', { company: { legal_name: 'Keen live test', keen_test: 'true' }, statements: caseTemplate, opened_by: caseWho });
  check(caseOpened.status === 201 && Number.isFinite(caseOpened.body?.original_score?.score), `cases: a case is opened and scored (${caseOpened.status})`);
  const caseId = caseOpened.body?.case_id;
  const caseProposed = await caseCall('POST', `/${caseId}/adjustments`, { type: 'live_test', deltas: [{ line: 'income.operatingIncome', period: 'current', delta: 1 }], reason: 'live test',
    evidence: [{ doc: 'live test', page: 1, quote: 'live test' }], proposed_by: caseWho });
  const caseDecided = await caseCall('POST', `/${caseId}/adjustments/adj_1/decision`, { decision: 'accept', by: { party: 'buyer', actor: 'person' }, reason: 'live test' });
  const caseRescored = await caseCall('POST', `/${caseId}/rescore`, {});
  check(caseProposed.status === 201 && caseDecided.status === 200 && caseRescored.status === 200 && caseRescored.body?.applied?.[0] === 'adj_1', 'cases: an adjustment is proposed, accepted and rescored');
  const caseRows = (await admin.from('api_case_events').select('seq, kind, tenant').eq('case_id', caseId).order('seq')).data ?? [];
  check(caseRows.map((r) => r.kind).join() === 'opened,proposed,decided,rescored' && caseRows.every((r) => r.tenant === tenantOf(caseKey)), 'cases: four records in order, under the key\'s hash (never the key)');
  check((await caseCall('GET', `/${caseId}`, null, otherKey)).status === 404, 'cases: another key cannot read the case (404)');
  check(!!(await admin.from('api_case_events').insert({ tenant: tenantOf(caseKey), case_id: caseId, seq: 1, kind: 'decided', body: {} })).error, 'cases: a record cannot take a position already taken');
  check(!!(await admin.from('api_case_events').update({ body: {} }).eq('case_id', caseId)).error, 'cases: records cannot be changed');
  check(!!(await admin.from('api_case_events').delete().eq('case_id', caseId)).error, 'cases: records cannot be deleted');
  const caseRead = await A.client.from('api_case_events').select('id');
  check(!!caseRead.error || caseRead.data?.length === 0, `cases: no user reads the records (${caseRead.error ? `refused: ${caseRead.error.code ?? caseRead.error.message}` : `${caseRead.data?.length} rows`})`);
  check(!!(await A.client.from('api_case_events').insert({ tenant: tenantOf(caseKey), case_id: caseId, seq: 9, kind: 'decided', body: {} })).error, 'cases: no user writes a record');
  const anonCases = createClient(env.url, env.anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
  check(await refused(anonCases.from('api_case_events').select('id')) && !!(await anonCases.from('api_case_events').insert({ tenant: tenantOf(caseKey), case_id: caseId, seq: 9, kind: 'decided', body: {} })).error, 'cases: the anon key neither reads nor writes them');
  check(await refused(A.client.rpc('api_case_events_test_cleanup', { p_tenant: tenantOf(caseKey) })), 'cases: no user runs the test cleanup');
  const caseGone = await admin.rpc('api_case_events_test_cleanup', { p_tenant: tenantOf(caseKey) });
  check(!caseGone.error && caseGone.data === 4 && !((await admin.from('api_case_events').select('id').eq('case_id', caseId)).data ?? []).length, `cases: the test's case removed by the test cleanup (${caseGone.error?.message ?? caseGone.data})`);

  // ---- 4. the shared SEC limiter (no SEC request is made) ----
  // 12 tokens requested at once (concurrently): 4 free (burst), then one per 0.25 s, so the last waits about 2 s.
  // Taken one after another instead, each round trip refills the bucket and the last wait is shorter.
  const waits = (await Promise.all(Array.from({ length: 12 }, () => db.takeSecToken()))).sort((x, y) => x - y);
  check(waits.filter((w) => w === 0).length <= 4 && waits[11] >= 1.5, `12 tokens at once: ${waits.filter((w) => w === 0).length} without waiting, the longest wait ${waits[11].toFixed(2)} s (4 per second, burst 4)`);
} catch (e) {
  fail++; console.log(`FAIL  error: ${e.message}`);
} finally {
  await cleanup();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exitCode = fail ? 1 : 0;
}
