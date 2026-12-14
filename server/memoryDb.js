// An in-memory database with the same interface as server/supabaseDb.js, for tests (server/fileService.test.js).
// It applies the same rules the server relies on: version checks on update, soft deletes, append-only versions.
export function createMemoryDb() {
  const statementUploads = [], aiCalls = [], extractions = [], uploadRemovals = [];
  const orgs = new Map(), members = [], admins = new Set(), files = new Map(), versions = [], shares = [], audit = [], sec = new Map(), betaTerms = [], payments = [], accessRequests = [], feedback = [];
  // evidence (Workstream 4 step 3): the bucket's objects by path, the signed upload tokens, the metadata rows (append-only)
  const objects = new Map(), uploadTokens = new Map(), evidence = [], removals = [];
  // the shared demo: terms acceptances per session, sign-in attempts, the sessions made on the server, users' emails
  const caseEvents = [];
  const demoTerms = [], signinAttempts = [], publicRequests = [], sessions = [], signedOut = [], users = new Map();
  return {
    // test helpers
    _addOrg(id, name, { demo = false } = {}) { orgs.set(id, { id, name, ...(demo ? { is_demo: true } : {}) }); },
    _orgs: orgs, _members: members,
    _addMember(org_id, user_id, { role = 'user', canApprove = false } = {}) { members.push({ org_id, user_id, role, can_approve: canApprove }); },
    _addAdmin(user_id) { admins.add(user_id); },
    _share(file_id, user, role, extra = {}) { shares.push({ id: `s${shares.length + 1}`, file_id, user_id: user.id, email: user.email, role, expires_at: new Date(Date.now() + 864e5).toISOString(), revoked_at: null, ...extra }); },
    _files: files, _versions: versions, _audit: audit, _betaTerms: betaTerms, _payments: payments, _feedback: feedback, _accessRequests: accessRequests,
    _objects: objects, _evidence: evidence, _removals: removals, _demoTerms: demoTerms, _signinAttempts: signinAttempts, _publicRequests: publicRequests, _sessions: sessions, _signedOut: signedOut,
    _addUser(id, email) { users.set(id, { id, email }); },
    // what the browser does with a signed upload URL: put the bytes at its one path (never over an existing object)
    _upload(token, bytes) {
      const path = uploadTokens.get(token);
      if (!path) throw new Error('unknown upload token');
      if (objects.has(path)) throw new Error('The resource already exists');
      objects.set(path, Buffer.from(bytes));
    },

    // the demo reset (owner, 2026-10-28; demo_new_organisation() in 20261029120000_demo_access.sql): a fresh demo
    // organisation, the demo user's membership moved to it in one step; the old organisation's rows stay, unreachable.
    // Refuses an admin, and a user who belongs to any organisation that is not a demo one.
    async demoNewOrganisation(userId, name, { test = false } = {}) {
      if (admins.has(userId)) throw Object.assign(new Error('demo_new_organisation: the demo user is never an admin'), { status: 409 });
      if (members.some((m) => m.user_id === userId && !orgs.get(m.org_id)?.is_demo)) throw Object.assign(new Error('demo_new_organisation: the user belongs to an organisation that is not a demo one'), { status: 409 });
      const id = `demo-org-${orgs.size + 1}`;
      orgs.set(id, { id, name, is_demo: true, ...(test ? { is_test: true } : {}) });
      for (let i = members.length - 1; i >= 0; i--) if (members[i].user_id === userId) members.splice(i, 1);
      members.push({ org_id: id, user_id: userId, role: 'user', can_approve: false });
      return id;
    },
    // the demo user: the one member of the demo organisation that is not a test one
    async demoUser() {
      const m = members.filter((x) => orgs.get(x.org_id)?.is_demo && !orgs.get(x.org_id)?.is_test);
      if (m.length !== 1) return null;
      const u = users.get(m[0].user_id);
      return u ? { id: u.id, email: u.email, orgId: m[0].org_id } : null;
    },
    // a session made on the server (no email): a JWT-shaped token whose payload carries the session id
    async sessionFor(email) {
      const u = [...users.values()].find((x) => x.email === email);
      if (!u) throw Object.assign(new Error('no such user'), { status: 500 });
      const sessionId = `00000000-0000-4000-8000-${String(sessions.length + 1).padStart(12, '0')}`;
      const access_token = `h.${Buffer.from(JSON.stringify({ sub: u.id, session_id: sessionId })).toString('base64url')}.s`;
      sessions.push({ user_id: u.id, session_id: sessionId, access_token });
      return { access_token, refresh_token: `r-${sessionId}`, user: { id: u.id } };
    },
    async demoSession() {
      const u = await this.demoUser();
      if (!u) throw Object.assign(new Error('The demo is not available right now.'), { status: 503, code: 'demo-off' });
      return this.sessionFor(u.email);
    },
    async signOutUser(email) { signedOut.push(email); },
    async demoTermsOf(sessionId) { return demoTerms.filter((t) => t.session_id === sessionId).map((t) => ({ ...t })); },
    async acceptDemoTerms(row) {
      if (!demoTerms.some((t) => t.session_id === row.session_id && t.terms_version === row.terms_version)) demoTerms.push({ ...row, accepted_at: new Date().toISOString() });
    },
    async countActionSince({ action, since }) { return audit.filter((a) => a.action === action && (a.at ?? '') >= since).length; },
    async countUserAudit(userId, prefix, since) { return audit.filter((a) => a.user_id === userId && String(a.action).startsWith(prefix) && (a.at ?? '') >= since).length; },
    async countSigninAttempts({ sourceHash = null, since }) { return signinAttempts.filter((a) => a.at >= since && (!sourceHash || a.source_hash === sourceHash)).length; },
    async addSigninAttempt(row) { signinAttempts.push({ ...row, at: row.at ?? new Date().toISOString() }); },
    async pruneSigninAttempts() {
      const cut = new Date(Date.now() - 2 * 864e5).toISOString();
      for (let i = signinAttempts.length - 1; i >= 0; i--) if (signinAttempts[i].at < cut) signinAttempts.splice(i, 1);
    },
    async countPublicRequests({ sourceHash = null, since, secRead = null }) { return publicRequests.filter((a) => a.at >= since && (!sourceHash || a.source_hash === sourceHash) && (secRead == null || a.sec_read === secRead)).length; },
    // API v1 cases (server/keenCases.js): an append-only event log per case, scoped to the API key's hash; seq unique per case
    _caseEvents: caseEvents,
    async caseEvents({ tenant, caseId }) { return caseEvents.filter((e) => e.tenant === tenant && e.case_id === caseId).sort((a, b) => a.seq - b.seq).map((e) => ({ seq: e.seq, kind: e.kind, body: structuredClone(e.body) })); },
    async addCaseEvent(row) {
      if (caseEvents.some((e) => e.case_id === row.case_id && e.seq === row.seq)) throw Object.assign(new Error('api_case_events: seq taken'), { code: 'conflict' });
      caseEvents.push({ ...structuredClone(row), at: new Date().toISOString() });
    },
    async addPublicRequest(row) { publicRequests.push({ ...row, at: row.at ?? new Date().toISOString() }); },
    async prunePublicRequests() {
      const cut = new Date(Date.now() - 2 * 864e5).toISOString();
      for (let i = publicRequests.length - 1; i >= 0; i--) if (publicRequests[i].at < cut) publicRequests.splice(i, 1);
    },
    async whoami(user) {
      const orgRows = members.filter((m) => m.user_id === user.id).map((m) => ({ org_id: m.org_id, role: m.role, can_approve: m.can_approve === true, name: orgs.get(m.org_id)?.name, ...(orgs.get(m.org_id)?.is_demo ? { is_demo: true } : {}) }));
      return { orgs: orgRows, admin: admins.has(user.id), shares: shares.filter((s) => s.user_id === user.id || (!s.user_id && s.email === user.email)) };
    },
    async listFiles(orgId, { ticker } = {}) {
      return [...files.values()].filter((f) => f.org_id === orgId && !f.deleted_at && (!ticker || f.ticker === ticker)).map((f) => structuredClone(f));
    },
    async getFile(id) { const f = files.get(id); return f ? structuredClone(f) : null; },
    // One save, everything or nothing, as file_commit() in the database: every check runs before anything is written.
    async commit(orgId, userId, { changes = [], action, payments: pay = [], audits = [] }) {
      const conflict = (m) => Object.assign(new Error(m), { status: 409, code: 'conflict' });
      const seen = new Set();
      for (const c of changes) {
        const cur = files.get(c.file_id);
        if (c.kind === 'insert') { if (cur || seen.has(c.file_id)) throw conflict(`The file ${c.file_id} already exists`); }
        else if (!cur || cur.org_id !== orgId || cur.deleted_at || cur.version !== c.version || seen.has(c.file_id)) throw conflict(`The file ${c.file_id} changed meanwhile; reload and try again`);
        seen.add(c.file_id);
      }
      const ids = new Set();
      for (const p of pay) for (const v of p.versions) {
        const id = `${v.entry_id}#${v.version}`;
        if (ids.has(id) || payments.some((x) => x.org_id === orgId && x.entry_id === v.entry_id && x.version === v.version)) throw conflict(`Payment entry ${v.entry_id} version ${v.version} already exists; reload and try again`);
        ids.add(id);
      }
      for (const c of changes) {
        if (c.kind === 'insert') {
          files.set(c.file_id, { file_id: c.file_id, org_id: orgId, ticker: c.record.ticker, period_end: c.record.display?.periodEnd ?? null, record: c.record, version: 1, deleted_at: null });
          versions.push({ file_id: c.file_id, version: 1, record: c.record, action, saved_by: userId });
          continue;
        }
        const cur = files.get(c.file_id);
        cur.version += 1;
        if (c.kind === 'delete') cur.deleted_at = new Date().toISOString();
        else cur.record = c.record;
        versions.push({ file_id: c.file_id, version: cur.version, record: cur.record, action: c.kind === 'delete' ? 'delete' : action, saved_by: userId });
      }
      for (const p of pay) for (const v of p.versions) payments.push({ org_id: orgId, counterparty: p.key, entry_id: v.entry_id, version: v.version, entry: structuredClone(v), entered_by: userId });
      for (const x of audits) audit.push({ at: new Date().toISOString(), user_id: userId, org_id: orgId, file_id: x.file_id ?? null, action: x.action, detail: x.detail ?? {} });
    },
    async audit(entry) { audit.push({ at: new Date().toISOString(), ...entry }); },
    // entries of one action in an organisation since a time (the AI summary's daily limit)
    async countAudit(orgId, action, since) { return audit.filter((a) => a.org_id === orgId && a.action === action && (a.at ?? '') >= since).length; },
    // beta_terms_acceptances (V1 beta): append-only, one row per user and terms version
    async betaTermsOf(userId) { return betaTerms.filter((b) => b.user_id === userId).map((b) => ({ ...b })); },
    async acceptBetaTerms(userId, version) {
      if (!betaTerms.some((b) => b.user_id === userId && b.terms_version === version)) betaTerms.push({ user_id: userId, terms_version: version, accepted_at: new Date().toISOString() });
    },
    // payment_entries: append-only versions per organisation and counterparty; (org, entry, version) is unique; written by commit()
    async listPayments(orgId, key) { return payments.filter((p) => p.org_id === orgId && p.counterparty === key).map((p) => structuredClone(p.entry)); },
    async addFeedback(row) { feedback.push({ id: feedback.length + 1, created_at: new Date().toISOString(), ...row }); },
    async listFeedback() { return [...feedback].reverse().map((f) => ({ ...f })); },
    async addAccessRequest(row) { accessRequests.push({ id: accessRequests.length + 1, created_at: new Date().toISOString(), ...row }); },
    async countAccessRequests({ sourceHash = null, since }) { return accessRequests.filter((r) => r.created_at >= since && (!sourceHash || r.source_hash === sourceHash)).length; },
    async listAccessRequests() { return [...accessRequests].reverse().map(({ source_hash, ...r }) => ({ ...r })); },
    // evidence_documents / evidence_removals: append-only; evidence_id unique; one removal per document
    // removals of uploaded documents: one per upload, of the upload's organisation
    async uploadRemovalAdd(row) {
      const u = statementUploads.find((x) => x.upload_id === row.upload_id);
      if (!u || u.org_id !== row.org_id) throw new Error('statement_upload_removals: the removal must name an upload of the same organisation');
      if (!uploadRemovals.some((r) => r.upload_id === row.upload_id)) uploadRemovals.push({ ...row, removed_at: new Date().toISOString() });
    },
    async removalClearText(orgId, uploadId) {
      if (!uploadRemovals.some((r) => r.org_id === orgId && r.upload_id === uploadId)) throw new Error('document_removal_clear_text: the upload has no recorded removal');
      let n = 0;
      for (const e of extractions) if (e.org_id === orgId && e.upload_id === uploadId && e.page_text != null) { e.page_text = null; n++; }
      return n;
    },
    async uploadRemovalGet(orgId, uploadId) { const r = uploadRemovals.find((x) => x.org_id === orgId && x.upload_id === uploadId); return r ? { ...r } : null; },
    // readings of uploaded documents: append-only; a reading names a document upload of the same organisation and hash
    async extractionAdd(row) {
      const u = statementUploads.find((x) => x.upload_id === row.upload_id);
      if (!u || u.org_id !== row.org_id || u.sha256 !== row.sha256 || u.kind !== 'document') throw Object.assign(new Error('statement_extractions: the reading must name a document upload of the same organisation and SHA-256'), { status: 500 });
      if (extractions.some((e) => e.extraction_id === row.extraction_id)) throw Object.assign(new Error('This reading is already recorded'), { status: 409, code: 'conflict' });
      const saved = { ...structuredClone(row), created_at: new Date().toISOString() };
      extractions.push(saved);
      return { extraction_id: saved.extraction_id, upload_id: saved.upload_id, created_at: saved.created_at };
    },
    async extractionGet(orgId, extractionId) { const e = extractions.find((x) => x.org_id === orgId && x.extraction_id === extractionId); return e ? structuredClone(e) : null; },
    async extractionsForUpload(orgId, uploadId) { return extractions.filter((x) => x.org_id === orgId && x.upload_id === uploadId).map(({ extraction_id, model, prompt_version, calls, created_at }) => ({ extraction_id, model, prompt_version, calls, created_at })); },
    get _extractions() { return extractions; },
    // AI calls (server/ai.js): append-only; _failAi makes the log unwritable / unreadable (the fail-closed tests)
    _failAi: null,
    async aiCallAdd(row) { if (this._failAi === 'write' || this._failAi === 'all') throw new Error('ai_calls unavailable'); aiCalls.push({ ...row, created_at: new Date().toISOString() }); },
    async aiUsageSince(orgId, since) {
      if (this._failAi === 'all') throw new Error('ai_calls unavailable');
      const rows = aiCalls.filter((r) => r.org_id === orgId && r.created_at >= since);
      return { calls: rows.length, documents: rows.filter((r) => r.counts_document).length, costUsd: +rows.reduce((a, r) => a + (r.cost_usd ?? 0), 0).toFixed(6) };
    },
    get _aiCalls() { return aiCalls; },
    // statement uploads (Workstream 3 release 1): one row per workbook, append-only
    async statementUploadAdd(row) {
      if (statementUploads.some((u) => u.upload_id === row.upload_id)) throw Object.assign(new Error('This upload is already recorded'), { status: 409, code: 'conflict' });
      const saved = { ...row, uploaded_at: new Date().toISOString() };
      statementUploads.push(saved);
      return { ...saved };
    },
    async statementUploadGet(orgId, uploadId) {
      const u = statementUploads.find((x) => x.org_id === orgId && x.upload_id === uploadId);
      return u ? { ...u } : null;
    },
    get _statementUploads() { return statementUploads; },
    async evidenceAdd(row) {
      if (evidence.some((e) => e.evidence_id === row.evidence_id)) throw Object.assign(new Error('This document is already recorded'), { status: 409, code: 'conflict' });
      evidence.push({ ...row, uploaded_at: new Date().toISOString() });
    },
    async evidenceGet(orgId, evidenceId) {
      const e = evidence.find((x) => x.org_id === orgId && x.evidence_id === evidenceId);
      return e ? { ...e, removal: removals.find((r) => r.evidence_id === evidenceId) ?? null } : null;
    },
    async evidenceList(orgId, fileId) {
      return evidence.filter((x) => x.org_id === orgId && x.file_id === fileId).map((e) => ({ ...e, removal: removals.find((r) => r.evidence_id === e.evidence_id) ?? null }));
    },
    async evidenceRemove(row) {
      if (removals.some((r) => r.evidence_id === row.evidence_id)) return;
      removals.push({ ...row, removed_at: new Date().toISOString() });
    },
    // Storage (the private bucket), as the service role sees it
    async storageUploadUrl(path) {
      const token = `tok-${uploadTokens.size + 1}`;
      uploadTokens.set(token, path);
      return { path, token, signedUrl: `memory://upload/${token}` };
    },
    async storageRead(path) { return objects.has(path) ? Buffer.from(objects.get(path)) : null; },
    async storageDownloadUrl(path, seconds, name) { return objects.has(path) ? `memory://download/${encodeURIComponent(path)}?expires=${seconds}&name=${encodeURIComponent(name)}` : null; },
    async storageRemove(path) { objects.delete(path); },
    async secCacheGet(key) { return sec.get(key) ?? null; },
    async secCacheSet(key, value) { sec.set(key, { value, fetched_at: new Date().toISOString() }); },
    async takeSecToken() { return 0; }
  };
}
