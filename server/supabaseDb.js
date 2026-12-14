// The database behind server/fileService.js: File's Supabase project, through the service-role key (server only; it
// bypasses row-level security, so every access rule is applied in fileService.js, and RLS stays as the second line
// for any client using the anon key). Same interface as server/memoryDb.js.
import { createClient } from '@supabase/supabase-js';
import { EVIDENCE_BUCKET } from './evidence.js';
import { sessionIdOf } from './demo.js';

const fail = (what, error) => { throw Object.assign(new Error(`${what}: ${error.message}`), { status: 500, code: 'db-error' }); };

// anonKey: only for the demo's server-side sign-in (a throwaway client verifies the link; never the service client).
export function createSupabaseDb({ url, serviceKey, anonKey = null }) {
  const sb = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  return {
    client: sb,
    async verifyUser(accessToken) {
      const { data, error } = await sb.auth.getUser(accessToken);
      if (error || !data?.user) return null;
      return { id: data.user.id, email: data.user.email, sessionId: sessionIdOf(accessToken) };
    },
    async whoami(user) {
      const [{ data: m, error: e1 }, { data: a, error: e2 }] = await Promise.all([
        sb.from('members').select('org_id, role, can_approve, organisations(name, is_demo)').eq('user_id', user.id),   // can_approve: 20261022120000_approvals.sql
        sb.from('app_admins').select('user_id').eq('user_id', user.id).maybeSingle()
      ]);
      if (e1) fail('members', e1); if (e2) fail('app_admins', e2);
      // Bind an invitation made by email to the signed-in user, then read the user's shares.
      await sb.from('file_shares').update({ user_id: user.id }).is('user_id', null).eq('email', user.email);
      const { data: s, error: e3 } = await sb.from('file_shares').select('id, file_id, user_id, email, role, expires_at, revoked_at').eq('user_id', user.id);
      if (e3) fail('file_shares', e3);
      return { orgs: (m || []).map((r) => ({ org_id: r.org_id, role: r.role, can_approve: r.can_approve === true, name: r.organisations?.name ?? null, ...(r.organisations?.is_demo ? { is_demo: true } : {}) })), admin: !!a, shares: s || [] };
    },
    async listFiles(orgId, { ticker } = {}) {
      let q = sb.from('files').select('file_id, org_id, ticker, record, version, deleted_at').eq('org_id', orgId).is('deleted_at', null);
      if (ticker) q = q.eq('ticker', ticker);
      const { data, error } = await q.order('created_at', { ascending: false });
      if (error) fail('files', error);
      return data;
    },
    async getFile(id) {
      const { data, error } = await sb.from('files').select('file_id, org_id, ticker, record, version, deleted_at').eq('file_id', id).maybeSingle();
      if (error) fail('files', error);
      return data;
    },
    // One save, in one transaction (file_commit(), Workstream 4 step 1): inserts, version-checked updates and soft
    // deletes of files, a file_versions row for each, the payment entry versions and the audit rows. Everything or
    // nothing; a stale version or an existing file / payment version is a 409 (SQLSTATE FC409, or 23505 on a race).
    //   changes [{ kind, file_id, record?, version? }], payments [{ key, versions }], audits [{ file_id, action, detail }]
    async commit(orgId, userId, { changes = [], action, payments = [], audits = [] }) {
      const { error } = await sb.rpc('file_commit', { p_org: orgId, p_user: userId, p_action: action, p_changes: changes, p_payments: payments, p_audits: audits });
      if (!error) return;
      if (error.code === 'FC409') throw Object.assign(new Error(error.message), { status: 409, code: 'conflict' });
      if (error.code === '23505') throw Object.assign(new Error('This changed meanwhile; reload and try again'), { status: 409, code: 'conflict' });
      fail('file_commit', error);
    },
    async audit(entry) {
      const { error } = await sb.from('audit_log').insert(entry);
      if (error) fail('audit_log', error);
    },
    // entries of one action in an organisation since a time (the AI summary's daily limit)
    async countAudit(orgId, action, since) {
      const { count, error } = await sb.from('audit_log').select('id', { count: 'exact', head: true }).eq('org_id', orgId).eq('action', action).gte('at', since);
      if (error) fail('audit_log', error);
      return count ?? 0;
    },
    // beta_terms_acceptances (V1 beta): append-only; accepting a version twice is a no-op
    async betaTermsOf(userId) {
      const { data, error } = await sb.from('beta_terms_acceptances').select('user_id, terms_version, accepted_at').eq('user_id', userId);
      if (error) fail('beta_terms_acceptances', error);
      return data || [];
    },
    async acceptBetaTerms(userId, version) {
      const { error } = await sb.from('beta_terms_acceptances').insert({ user_id: userId, terms_version: version });
      if (error && error.code !== '23505') fail('beta_terms_acceptances', error);
    },
    // payment_entries (V1 build step 4): append-only versions per organisation and counterparty (the trigger refuses
    // UPDATE and DELETE); (org_id, entry_id, version) is unique, so a concurrent edit is refused, never merged. New
    // versions are written by commit().
    async listPayments(orgId, key) {
      const { data, error } = await sb.from('payment_entries').select('entry').eq('org_id', orgId).eq('counterparty', key).order('id', { ascending: true });
      if (error) fail('payment_entries', error);
      return (data || []).map((r) => r.entry);
    },
    // file_feedback (beta readiness, 2026-10-19): one row per message; append-only; organisation-scoped, no user id or email
    async addFeedback(row) {
      const { error } = await sb.from('file_feedback').insert(row);
      if (error) fail('file_feedback', error);
    },
    // beta_access_requests (owner, 2026-10-19, item 5): requests from the signed-out sign-in page; server only
    async addAccessRequest(row) {
      const { error } = await sb.from('beta_access_requests').insert(row);
      if (error) fail('beta_access_requests', error);
    },
    // the demo reset (owner, 2026-10-28; 20261029120000_demo_access.sql): a fresh demo organisation, the demo user's
    // membership moved to it in one transaction; the old organisation's rows stay, unreachable. Returns its id.
    async demoNewOrganisation(userId, name, { test = false } = {}) {
      const { data, error } = await sb.rpc('demo_new_organisation', { p_user: userId, p_name: name, p_test: test });
      if (error) fail('demo_new_organisation', error);
      return data;
    },
    // ---------- the shared demo (owner, 2026-10-28; 20261029120000_demo_access.sql) ----------
    // the demo user: the one member of the demo organisation that is not a test one (null when there is none)
    async demoUser() {
      const { data, error } = await sb.from('members').select('user_id, org_id, organisations!inner(is_demo, is_test)').eq('organisations.is_demo', true).eq('organisations.is_test', false);
      if (error) fail('members', error);
      if (data?.length !== 1) return null;
      const { data: u, error: e2 } = await sb.auth.admin.getUserById(data[0].user_id);
      if (e2 || !u?.user) return null;
      return { id: u.user.id, email: u.user.email, orgId: data[0].org_id };
    },
    // a session for a user made on the server, with no email sent: the admin API's magic link (generateLink sends none),
    // verified at once by a throwaway client, so the service client never holds a user's session
    async sessionFor(email) {
      const { data: link, error } = await sb.auth.admin.generateLink({ type: 'magiclink', email });
      if (error || !link?.properties?.hashed_token) fail('generateLink', error ?? { message: 'no link' });
      const tmp = createClient(url, anonKey || serviceKey, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
      const { data, error: e2 } = await tmp.auth.verifyOtp({ type: 'email', token_hash: link.properties.hashed_token });
      if (e2 || !data?.session) fail('verifyOtp', e2 ?? { message: 'no session' });
      return data.session;
    },
    async demoSession() {
      const u = await this.demoUser();
      if (!u) throw Object.assign(new Error('The demo is not available right now.'), { status: 503, code: 'demo-off' });
      return this.sessionFor(u.email);
    },
    // ends every session of a user (refresh tokens revoked): a fresh session's global sign-out
    async signOutUser(email) {
      const s = await this.sessionFor(email);
      const { error } = await sb.auth.admin.signOut(s.access_token, 'global');
      if (error) fail('signOut', error);
    },
    async demoTermsOf(sessionId) {
      const { data, error } = await sb.from('demo_terms_acceptances').select('terms_version, accepted_at').eq('session_id', sessionId);
      if (error) fail('demo_terms_acceptances', error);
      return data || [];
    },
    async acceptDemoTerms(row) {
      const { error } = await sb.from('demo_terms_acceptances').insert(row);
      if (error && error.code !== '23505') fail('demo_terms_acceptances', error);
    },
    // a user's audit rows whose action starts with `prefix`, since a time, across organisations (the demo's daily cap)
    // audit rows with exactly this action since a time (the demo's nightly reset: once per New York day)
    async countActionSince({ action, since }) {
      const { count, error } = await sb.from('audit_log').select('id', { count: 'exact', head: true }).eq('action', action).gte('at', since);
      if (error) fail('audit_log', error);
      return count ?? 0;
    },
    async countUserAudit(userId, prefix, since) {
      const { count, error } = await sb.from('audit_log').select('id', { count: 'exact', head: true }).eq('user_id', userId).like('action', `${prefix}%`).gte('at', since);
      if (error) fail('audit_log', error);
      return count ?? 0;
    },
    async countSigninAttempts({ sourceHash = null, since }) {
      let q = sb.from('signin_attempts').select('id', { count: 'exact', head: true }).gte('at', since);
      if (sourceHash) q = q.eq('source_hash', sourceHash);
      const { count, error } = await q;
      if (error) fail('signin_attempts', error);
      return count ?? 0;
    },
    async addSigninAttempt(row) {
      const { error } = await sb.from('signin_attempts').insert(row);
      if (error) fail('signin_attempts', error);
    },
    async pruneSigninAttempts() {
      const { error } = await sb.rpc('signin_attempts_prune');
      if (error) fail('signin_attempts_prune', error);
    },
    // public scoring (server/publicScore.js): the signed-out requests, counted per sender and in total, for the limits
    // API v1 cases (server/keenCases.js; 20261214120000_api_cases.sql): the case's events in order, and one appended; a seq
    // already taken (unique case_id, seq) is a conflict the caller retries
    async caseEvents({ tenant, caseId }) {
      const { data, error } = await sb.from('api_case_events').select('seq, kind, body').eq('tenant', tenant).eq('case_id', caseId).order('seq');
      if (error) fail('api_case_events', error);
      return data || [];
    },
    async addCaseEvent(row) {
      const { error } = await sb.from('api_case_events').insert({ tenant: row.tenant, case_id: row.case_id, seq: row.seq, kind: row.kind, body: row.body });
      if (error?.code === '23505') throw Object.assign(new Error('api_case_events: seq taken'), { code: 'conflict' });
      if (error) fail('api_case_events', error);
    },
    async countPublicRequests({ sourceHash = null, since, secRead = null }) {
      let q = sb.from('public_score_requests').select('id', { count: 'exact', head: true }).gte('at', since);
      if (sourceHash) q = q.eq('source_hash', sourceHash);
      if (secRead != null) q = q.eq('sec_read', secRead);
      const { count, error } = await q;
      if (error) fail('public_score_requests', error);
      return count ?? 0;
    },
    async addPublicRequest(row) {
      const { error } = await sb.from('public_score_requests').insert(row);
      if (error) fail('public_score_requests', error);
    },
    async prunePublicRequests() {
      const { error } = await sb.rpc('public_score_requests_prune');
      if (error) fail('public_score_requests_prune', error);
    },
    async countAccessRequests({ sourceHash = null, since }) {
      let q = sb.from('beta_access_requests').select('id', { count: 'exact', head: true }).gte('created_at', since);
      if (sourceHash) q = q.eq('source_hash', sourceHash);
      const { count, error } = await q;
      if (error) fail('beta_access_requests', error);
      return count ?? 0;
    },
    async listAccessRequests({ limit = 500 } = {}) {
      const { data, error } = await sb.from('beta_access_requests').select('id, email, company, note, created_at').order('created_at', { ascending: false }).limit(limit);
      if (error) fail('beta_access_requests', error);
      return data;
    },
    // the owner's internal list (service role): every organisation's feedback, newest first
    async listFeedback({ limit = 500 } = {}) {
      const { data, error } = await sb.from('file_feedback').select('id, org_id, file_id, ticker, scoring_revision, kind, message, created_at').order('created_at', { ascending: false }).limit(limit);
      if (error) fail('file_feedback', error);
      return data || [];
    },
    // evidence_documents / evidence_removals (Workstream 4 step 3): append-only metadata; the documents themselves are in
    // the private Storage bucket, reached only with the service role (no Storage policy for users or visitors).
    // removals of uploaded documents on the organisation's request (20261023140000_document_removals.sql): one per upload
    async uploadRemovalAdd(row) {
      const { error } = await sb.from('statement_upload_removals').insert(row);
      if (error?.code === '23505') return;   // already recorded: a re-run finishes the other steps
      if (error) fail('statement_upload_removals', error);
    },
    // the readings' copied text of a removed upload (owner, 2026-10-22): refused by the database unless the removal is recorded
    async removalClearText(orgId, uploadId) {
      const { data, error } = await sb.rpc('document_removal_clear_text', { p_org: orgId, p_upload: uploadId });
      if (error) fail('document_removal_clear_text', error);
      return data ?? 0;
    },
    async uploadRemovalGet(orgId, uploadId) {
      const { data, error } = await sb.from('statement_upload_removals').select('*').eq('org_id', orgId).eq('upload_id', uploadId).maybeSingle();
      if (error) fail('statement_upload_removals', error);
      return data ?? null;
    },
    // readings of uploaded documents (20261023130000_document_reading.sql): append-only; the database checks the reading
    // names a document upload of the same organisation and SHA-256
    async extractionAdd(row) {
      const { data, error } = await sb.from('statement_extractions').insert(row).select('extraction_id, upload_id, created_at').single();
      if (error?.code === '23505') throw Object.assign(new Error('This reading is already recorded'), { status: 409, code: 'conflict' });
      if (error) fail('statement_extractions', error);
      return data;
    },
    async extractionGet(orgId, extractionId) {
      const { data, error } = await sb.from('statement_extractions').select('*').eq('org_id', orgId).eq('extraction_id', extractionId).maybeSingle();
      if (error) fail('statement_extractions', error);
      return data ?? null;
    },
    async extractionsForUpload(orgId, uploadId) {
      const { data, error } = await sb.from('statement_extractions').select('extraction_id, model, prompt_version, calls, created_at').eq('org_id', orgId).eq('upload_id', uploadId).order('id');
      if (error) fail('statement_extractions', error);
      return data || [];
    },
    // AI calls (server/ai.js; 20261023120000_ai_calls.sql): append-only; the usage check through ai_usage_since()
    async aiCallAdd(row) {
      const { error } = await sb.from('ai_calls').insert(row);
      if (error) fail('ai_calls', error);
    },
    async aiUsageSince(orgId, since) {
      const { data, error } = await sb.rpc('ai_usage_since', { p_org: orgId, p_since: since });
      if (error) fail('ai_usage_since', error);
      return { calls: Number(data?.calls ?? 0), documents: Number(data?.documents ?? 0), costUsd: Number(data?.cost_usd ?? 0) };
    },
    // statement uploads (Workstream 3 release 1; 20261022130000_statement_uploads.sql): append-only
    async statementUploadAdd(row) {
      const { data, error } = await sb.from('statement_uploads').insert(row).select('*').single();
      if (error?.code === '23505') throw Object.assign(new Error('This upload is already recorded'), { status: 409, code: 'conflict' });
      if (error) fail('statement_uploads', error);
      return data;
    },
    async statementUploadGet(orgId, uploadId) {
      const { data, error } = await sb.from('statement_uploads').select('*').eq('org_id', orgId).eq('upload_id', uploadId).maybeSingle();
      if (error) fail('statement_uploads', error);
      return data ?? null;
    },
    async evidenceAdd(row) {
      const { error } = await sb.from('evidence_documents').insert(row);
      if (error?.code === '23505') throw Object.assign(new Error('This document is already recorded'), { status: 409, code: 'conflict' });
      if (error) fail('evidence_documents', error);
    },
    async evidenceGet(orgId, evidenceId) {
      const { data, error } = await sb.from('evidence_documents').select('*').eq('org_id', orgId).eq('evidence_id', evidenceId).maybeSingle();
      if (error) fail('evidence_documents', error);
      if (!data) return null;
      const { data: r, error: e2 } = await sb.from('evidence_removals').select('evidence_id, reason, removed_by, removed_at').eq('evidence_id', evidenceId).maybeSingle();
      if (e2) fail('evidence_removals', e2);
      return { ...data, removal: r ?? null };
    },
    async evidenceList(orgId, fileId) {
      const { data, error } = await sb.from('evidence_documents').select('*').eq('org_id', orgId).eq('file_id', fileId).order('id', { ascending: true });
      if (error) fail('evidence_documents', error);
      const ids = (data || []).map((d) => d.evidence_id);
      if (!ids.length) return [];
      const { data: r, error: e2 } = await sb.from('evidence_removals').select('evidence_id, reason, removed_by, removed_at').in('evidence_id', ids);
      if (e2) fail('evidence_removals', e2);
      const by = new Map((r || []).map((x) => [x.evidence_id, x]));
      return data.map((d) => ({ ...d, removal: by.get(d.evidence_id) ?? null }));
    },
    async evidenceRemove(row) {
      const { error } = await sb.from('evidence_removals').insert(row);
      if (error && error.code !== '23505') fail('evidence_removals', error);
    },
    async storageUploadUrl(path) {
      const { data, error } = await sb.storage.from(EVIDENCE_BUCKET).createSignedUploadUrl(path);
      if (error) fail('storage upload URL', error);
      return { path: data.path, token: data.token, signedUrl: data.signedUrl };
    },
    async storageRead(path) {
      const { data, error } = await sb.storage.from(EVIDENCE_BUCKET).download(path);
      if (error) { if (/not.?found|404|Object not found/i.test(`${error.message} ${error.statusCode ?? ''}`)) return null; fail('storage read', error); }
      return Buffer.from(await data.arrayBuffer());
    },
    async storageDownloadUrl(path, seconds, name) {
      const { data, error } = await sb.storage.from(EVIDENCE_BUCKET).createSignedUrl(path, seconds, { download: name });
      if (error) fail('storage download URL', error);
      return data.signedUrl;
    },
    async storageRemove(path) {
      const { error } = await sb.storage.from(EVIDENCE_BUCKET).remove([path]);
      if (error) fail('storage remove', error);
    },
    async secCacheGet(key) {
      const { data, error } = await sb.from('sec_cache').select('value, fetched_at').eq('key', key).maybeSingle();
      if (error) fail('sec_cache', error);
      return data;
    },
    async secCacheSet(key, value) {
      const { error } = await sb.from('sec_cache').upsert({ key, value, fetched_at: new Date().toISOString() });
      if (error) fail('sec_cache', error);
    },
    async takeSecToken() {
      const { data, error } = await sb.rpc('take_sec_token', { p_rate: SEC_RATE, p_burst: SEC_RATE });
      if (error) fail('take_sec_token', error);
      return Number(data) || 0;
    }
  };
}
// SEC fair access: File's own limit across all users and instances (CreditPilot uses the same contact; SEC counts per sender).
export const SEC_RATE = 4;
