// File's server-side contract (build order step 5): the same file contract (src/lib/fileContract.js), run per request
// on an in-memory store loaded from the database, with accounts and roles around it.
//
//   user       (members.role 'user')  opens files, records requests, decides, signs, recomputes, deletes, imports
//   requester  (file_shares)          on a file shared with them: reads the Filed score and the outcomes of their own
//                                      requests, and submits requests with evidence. Never decides or signs; never sees
//                                      the Adjusted or Signed score or other requesters' requests
//   admin      (app_admins)           may also hand Admin's snapshot statements to openFile (Test results page)
//
// The contract's records are stored as the contract writes them (JSON text with its own markers for Infinity), so a
// record round-trips exactly. Every save writes a version row (append-only) and an audit entry; a concurrent change
// to the same file is refused (version check), never merged silently. The engine is not touched here.
import { MemoryStore, useStore } from '../src/lib/storage.js';
import * as C from '../src/lib/fileContract.js';
import { calculateFullScore } from '../scoring-engine/index.js';
import crypto from 'node:crypto';
import { rowsForModel } from '../src/lib/aiSummary/rows.js';
import { buildReview, findingsForModel } from '../src/lib/reviewNotes/findings.js';
import { factCheck } from '../src/lib/aiSummary/factCheck.js';
import { AI_SUMMARY } from '../src/lib/aiSummary/prompt.js';
import { EVIDENCE_RULES, EvidenceError, UUID_RE, checkDeclared, checkArrived, cleanName, cleanPageRef, cleanDescription, cleanAccession, storagePath, sniffType } from './evidence.js';
import { readWorkbook, XlsxError, XLSX_LIMITS } from './xlsxRead.js';
import { templateFromWorkbook } from '../statements/upload-layout.js';
import { TEMPLATE_VERSION, LINE as TEMPLATE_LINE } from '../statements/upload-template.js';
import { SUBSECTOR_CHOICES } from '../statements/sic.js';
import { scoreUpload } from '../statements/upload-rules.js';
import { similarCompanies, refusePrivate } from '../statements/privateCompany.js';
import { labelFor } from '../src/content/scoreLabels.js';
import { readPdf, readGrid, ReaderError } from './documentRead/reader.js';
import { gridKind, gridPages, GridError } from './documentRead/grid.js';
import { PDF_LIMITS, imageToPdf, PdfError } from './documentRead/pdf.js';
import { templateFromReview, uploaderOf, ReviewError, UPLOADER_RELATIONSHIPS, DOCUMENT_SOURCES } from './documentRead/review.js';
import { AiError } from './ai.js';
import { DEMO_USER_NAME, DEMO_MESSAGES, DEMO_DAILY_CAP_DEFAULT, demoKeyValid, nyDayStart } from './demo.js';

const FILE_PREFIX = 'pulse.file.v1:';
const PAYMENTS_PREFIX = C.PAYMENTS_PREFIX;   // payment experience per company (V1 build step 4), append-only versions
export class ServiceError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}
const forbidden = (m) => new ServiceError(403, 'forbidden', m);
// feedback on a file (beta readiness, 2026-10-19)
export const FEEDBACK_KINDS = Object.freeze(['score_wrong', 'unclear']);
export const FEEDBACK_MAX = 2000;
// The V1 beta terms a user accepts once, at first sign-in (testing only, not a credit rating, confidential). A new
// version asks again. The text is in src/content/about.js (BETA.terms).
export const BETA_TERMS_VERSION = 4;   // 2 (2026-10-16): the AI summary line; 3 (2026-10-16): the name Keen, review notes; 4 (owner, 2026-10-27): "within your account", review notes on a score, the rename note removed; the evidence and upload terms become 5
const notFound = (m = 'No such file in your organisation') => new ServiceError(404, 'not-found', m);

// One contract run at a time per process: the contract reads one global store.
let chain = Promise.resolve();
function exclusive(fn) {
  const run = chain.then(fn, fn);
  chain = run.catch(() => {});
  return run;
}

// Records without the statements / raw data they carry (for listings: the browser mirror needs the rest only).
export function stripData(record) {
  const { statements, raw, ...rest } = record;
  return { ...rest, ...(statements ? { statementsOnRecord: true } : {}), ...(raw ? { rawOnRecord: true } : {}) };
}

// What a requester may see of a file: the Filed score, and their own requests with the outcome (accepted or rejected,
// the reason). Never the Adjusted or Signed score, the user's changed figures, or other requesters' requests.
export function requesterView(record, requesterName) {
  const own = (record.proposals || []).filter((p) => (p.requester?.name ?? p.party) === requesterName);
  return {
    file_id: record.file_id, ticker: record.ticker, display: record.display ?? null, statementSource: record.statementSource,
    baseScore: record.baseScore,
    requests: own.map((p) => ({
      proposal_id: p.proposal_id, input: p.input ?? 'ebitda', reason: p.reason, proposedAt: p.proposedAt,
      requester: p.requester ?? null, evidence: p.evidence ?? null,
      ...(p.corrections ? { corrections: p.corrections } : {}), ...(p.items ? { items: p.items } : {}),
      ...(typeof p.value === 'number' ? { value: p.value, amount: p.amount, cash: p.cash } : {}),
      outcome: { state: C.requestState(p), at: p.status?.at ?? null, reason: C.requestState(p) === 'rejected' ? (p.status?.reason ?? null) : null }
    }))
  };
}

// summarizer: server/aiSummary.js createSummarizer(env, { ai }) (null without the AI module); used only when enabled.
// ai: server/ai.js createAi(env, { db }), Keen's AI usage (whoami reports this month's use; the reader uses it later).
// evidence: { enabled } (FILE_EVIDENCE=on, server/uploads.js: off until beta terms version 4 for outside users);
// filingExists(cik, accession): whether SEC has that filing under the company's CIK (server/secShared.js).
// uploads: { enabled, orgs } (FILE_UPLOADS=on and FILE_UPLOADS_ORGS, server/uploads.js): the upload route (Workstream 3
// release 1), on only for the organisations in `orgs` (none when it is missing).
export function createFileService({ db, secStatements, now = () => new Date(), summarizer = null, ai = null, documents = { enabled: false, confirmAllOrgs: [] }, evidence = { enabled: false }, filingExists = null, uploads = { enabled: false }, demo = { email: null, dailyCap: DEMO_DAILY_CAP_DEFAULT } }) {
  // Run `fn` against a store holding `rows` and the organisation's payment records `payments` ([{ key, versions }]);
  // returns { result, changes, paymentChanges: [{ key, versions (new ones only) }] }. A payment version written before
  // may never change or disappear (append-only, as the table's trigger enforces): refused.
  function runContract(rows, fn, payments = []) {
    return exclusive(async () => {
      const memory = new MemoryStore();
      const before = new Map();
      for (const r of rows) {
        const text = JSON.stringify(r.record);
        memory.setItem(FILE_PREFIX + r.file_id, text);
        before.set(r.file_id, { text, row: r });
      }
      const paymentsBefore = new Map(payments.map((p) => [p.key, p.versions]));
      for (const p of payments) memory.setItem(PAYMENTS_PREFIX + p.key, JSON.stringify({ key: p.key, versions: p.versions }));
      useStore(memory);
      try {
        const result = await fn(memory);
        const after = new Map();
        for (let i = 0; i < memory.length; i++) {
          const k = memory.key(i);
          if (k?.startsWith(FILE_PREFIX)) after.set(k.slice(FILE_PREFIX.length), memory.getItem(k));
        }
        const changes = [];
        for (const [id, text] of after) {
          const b = before.get(id);
          if (!b) changes.push({ kind: 'insert', file_id: id, record: JSON.parse(text) });
          else if (b.text !== text) changes.push({ kind: 'update', file_id: id, record: JSON.parse(text), version: b.row.version });
        }
        for (const [id, b] of before) if (!after.has(id)) changes.push({ kind: 'delete', file_id: id, version: b.row.version });
        const paymentChanges = [];
        for (let i = 0; i < memory.length; i++) {
          const k = memory.key(i);
          if (!k?.startsWith(PAYMENTS_PREFIX)) continue;
          const key = k.slice(PAYMENTS_PREFIX.length);
          const now = JSON.parse(memory.getItem(k)).versions;
          const old = paymentsBefore.get(key) ?? [];
          const id = (v) => `${v.entry_id}#${v.version}`;
          const nowById = new Map(now.map((v) => [id(v), v]));
          for (const v of old) if (JSON.stringify(nowById.get(id(v))) !== JSON.stringify(v)) throw new ServiceError(409, 'append-only', 'Payment entries are append-only: an earlier version cannot change');
          const oldIds = new Set(old.map(id));
          const added = now.filter((v) => !oldIds.has(id(v)));
          if (added.length) paymentChanges.push({ key, versions: added });
        }
        return { result, changes, paymentChanges };
      } finally {
        useStore(null);
      }
    });
  }

  // meta: { demoKey, sourceHash } from the request (server/http.js).
  async function context(user, meta = {}) {
    if (!user?.id) throw new ServiceError(401, 'signed-out', 'Sign in first');
    const who = await db.whoami(user);
    const org = who.orgs[0] ?? null;   // organisations from the start; one per user in this slice
    // the shared demo (owner, 2026-10-28): a member of a demo organisation. Every request carries the demo key of its session
    // (a missing or old key, or the demo switched off: "Please sign in again"); recorded and shown as "Demo user", never
    // an admin, no shares, no AI, uploads or evidence documents, whatever the settings say.
    if (org?.is_demo) {
      if (!demoKeyValid(demo.email, user.sessionId, meta.demoKey)) throw new ServiceError(401, 'demo-signed-out', DEMO_MESSAGES.signInAgain);
      return { user: { ...user, email: DEMO_USER_NAME }, org, admin: false, shares: [], demo: true, sessionId: user.sessionId, sourceHash: meta.sourceHash ?? null };
    }
    return { user, org, admin: who.admin, shares: who.shares, demo: false };
  }
  const demoOff = (what) => new ServiceError(409, 'demo-off', `${what} is not part of the shared demo`);
  // the beta terms: once per user and version; in the demo, once per session (every visit)
  const termsAccepted = async (ctx) => (ctx.demo ? (await db.demoTermsOf(ctx.sessionId)) : (await db.betaTermsOf(ctx.user.id))).find((b) => b.terms_version === BETA_TERMS_VERSION) ?? null;
  // the demo's daily cap: scores opened by the demo user since the start of the New York day (every organisation it had)
  async function demoCapReached(ctx) {
    return (await db.countUserAudit(ctx.user.id, 'open file', nyDayStart(now()))) >= (demo.dailyCap ?? DEMO_DAILY_CAP_DEFAULT);
  }
  // Roles (Workstream 4 step 5): 'user' enters, decides and signs; 'approver' (an approver-only seat) reads the
  // organisation's files and approves; a user with can_approve does both. An approver-only seat writes nothing else.
  const requireUser = (ctx) => { if (!ctx.org || ctx.org.role !== 'user') throw forbidden(ctx.org ? 'An approver-only seat can read and approve, not change files' : 'Only a member of an organisation (a user) can do this'); };
  const requireMember = (ctx) => { if (!ctx.org) throw forbidden('Only a member of an organisation can do this'); };
  const canApprove = (ctx) => !!ctx.org && (ctx.org.role === 'approver' || ctx.org.can_approve === true);
  async function orgFile(ctx, fileId) {
    const row = await db.getFile(fileId);
    if (!row || row.deleted_at || row.org_id !== ctx.org?.org_id) throw notFound();
    return row;
  }
  const shareFor = (ctx, fileId) => ctx.shares.find((s) => s.file_id === fileId && !s.revoked_at && Date.parse(s.expires_at) > now().getTime());
  const sameTicker = async (ctx, ticker) => db.listFiles(ctx.org.org_id, { ticker });
  const refuseReadOnly = (row) => { if (row.record?.imported?.readOnly) throw new ServiceError(409, 'read-only', `This file was imported read-only: ${row.record.imported.note}`); };

  // One save in one transaction (Workstream 4 step 1): the files rows, their version rows, the payment entry versions
  // and the audit rows are written together or not at all (db.commit; file_commit() in the database).
  async function persist(ctx, changes, action, paymentChanges = []) {
    const audits = [
      ...changes.map((c) => ({ file_id: c.file_id, action: `${action}${c.kind === 'insert' ? ' (new file)' : c.kind === 'delete' ? ' (deleted)' : ''}`, detail: {} })),
      ...paymentChanges.flatMap((p) => p.versions.map((v) => ({ file_id: null, action: `payment entry ${v.version === 1 ? 'entered' : v.state === 'removed' ? 'removed' : 'edited'}`, detail: { counterparty: p.key, entry_id: v.entry_id, version: v.version } })))
    ];
    if (!changes.length && !paymentChanges.length) return;
    await db.commit(ctx.org.org_id, ctx.user.id, { changes, action, payments: paymentChanges, audits });
  }
  // The organisation's payment records for a file's company (the key from the record: display.cik or its statements).
  async function paymentsFor(ctx, record) {
    const key = C.counterpartyKeyOfRecord(record);
    return [{ key, versions: await db.listPayments(ctx.org.org_id, key) }];
  }
  const accountOf = (ctx) => ({ name: ctx.user.email, userId: ctx.user.id });   // the demo: "Demo user" (context())
  const changedRecords = (changes) => changes.filter((c) => c.kind !== 'delete').map((c) => c.record);

  // A write on one file of the user's organisation: loads the file and the other files of its ticker (period binding).
  async function userWrite(ctx, fileId, action, fn) {
    requireUser(ctx);
    const row = await orgFile(ctx, fileId);
    refuseReadOnly(row);
    const rows = await sameTicker(ctx, row.ticker);
    const payments = await paymentsFor(ctx, row.record);
    const { result, changes, paymentChanges } = await runContract(rows, () => fn(), payments);
    await persist(ctx, changes, action, paymentChanges);
    const pay = payments[0];
    const added = paymentChanges.find((p) => p.key === pay.key)?.versions ?? [];
    return { result, records: changedRecords(changes), payments: { key: pay.key, versions: [...pay.versions, ...added] } };
  }

  // ---------- evidence documents (Workstream 4 step 3) ----------
  const evidenceOff = () => new ServiceError(409, 'evidence-off', 'Attaching documents is not switched on');
  const badEvidence = (m) => new ServiceError(400, 'evidence-refused', m);
  // Who may handle documents on a file: a member of its organisation (every document of the file), or a requester on a
  // live share (their own uploads only). Returns { row, orgId, own } (own: the requester's user id, else null).
  async function evidenceAccess(ctx, fileId) {
    if (!evidence.enabled || ctx.demo) throw evidenceOff();
    if (ctx.org) {
      const row = await db.getFile(fileId);
      if (row && !row.deleted_at && row.org_id === ctx.org.org_id) return { row, orgId: row.org_id, own: null };
    }
    if (!shareFor(ctx, fileId)) throw notFound();
    const row = await db.getFile(fileId);
    if (!row || row.deleted_at) throw notFound();
    return { row, orgId: row.org_id, own: ctx.user.id };
  }
  const evidenceIdOf = (v) => { if (typeof v !== 'string' || !UUID_RE.test(v)) throw badEvidence('Unknown document'); return v; };
  const asEvidence = (fn) => async (...a) => { try { return await fn(...a); } catch (e) { if (e instanceof EvidenceError) throw badEvidence(e.message); throw e; } };
  const documentView = (r) => ({ evidence_id: r.evidence_id, name: r.original_name, mediaType: r.media_type, bytes: r.bytes, sha256: r.sha256,
    description: r.description ?? null, uploadedAt: r.uploaded_at ?? null, uploadedByYou: null, removed: r.removal ? { at: r.removal.removed_at, reason: r.removal.reason } : null });
  // The documents an entry cites, built from Keen's own records: an upload of this file (by this requester, for a
  // requester) not removed, or a filing SEC has under the company's CIK. Whatever else the browser sent is dropped.
  async function resolveDocuments(ctx, access, list) {
    if (list == null || (Array.isArray(list) && list.length === 0)) return [];
    if (!evidence.enabled || ctx.demo) throw evidenceOff();
    if (!Array.isArray(list)) throw badEvidence('documents must be a list');
    if (list.length > EVIDENCE_RULES.maxPerEntry) throw badEvidence(`An entry can cite at most ${EVIDENCE_RULES.maxPerEntry} documents`);
    const out = [];
    for (const d of list) {
      const pageRef = (() => { try { return cleanPageRef(d?.pageRef); } catch (e) { throw badEvidence(e.message); } })();
      if (d?.kind === 'upload') {
        const r = await db.evidenceGet(access.orgId, evidenceIdOf(d.evidence_id));
        if (!r || r.file_id !== access.row.file_id || (access.own && r.uploaded_by !== access.own)) throw badEvidence('Unknown document');
        if (r.removal) throw new ServiceError(409, 'evidence-removed', `${r.original_name} was removed at the organisation's request`);
        out.push({ kind: 'upload', evidence_id: r.evidence_id, sha256: r.sha256, name: r.original_name, mediaType: r.media_type, bytes: r.bytes, pageRef });
      } else if (d?.kind === 'filing') {
        let accession;
        try { accession = cleanAccession(d.accession); } catch (e) { throw badEvidence(e.message); }
        const cik = access.row.record?.display?.cik ?? access.row.record?.statements?.profile?.cik ?? null;
        if (access.row.record?.statementSource !== 'SEC' || !cik) throw badEvidence('A filing can be cited on a file scored from SEC filings');
        if (!filingExists) throw new ServiceError(503, 'sec-unavailable', 'Filings cannot be checked with SEC right now');
        if (!(await filingExists(cik, accession))) throw badEvidence(`SEC has no filing ${accession} for this company`);
        out.push({ kind: 'filing', accession, cik: String(cik).padStart(10, '0'), pageRef, checkedAt: now().toISOString() });
      } else throw badEvidence('A document is an uploaded document or a cited filing');
    }
    return out;
  }
  // The documents of a write by a member of the file's organisation (the entry, decide and payment operations).
  async function memberDocuments(ctx, fileId, list) {
    if (list == null || (Array.isArray(list) && list.length === 0)) return [];
    requireUser(ctx);
    return resolveDocuments(ctx, { row: await orgFile(ctx, fileId), orgId: ctx.org.org_id, own: null }, list);
  }

  const evidenceOps = {
    // 1. A signed upload URL for one new path (the browser puts the bytes there itself: Vercel functions take at most
    //    about 4.5 MB per request). Nothing is recorded until the upload is finalised.
    evidenceUploadUrl: asEvidence(async (ctx, { fileId, name, mediaType, bytes }) => {
      const access = await evidenceAccess(ctx, fileId);
      if (!access.own) requireUser(ctx);   // an approver-only seat reads documents, never adds them
      refuseReadOnly(access.row);
      const declared = checkDeclared({ name, mediaType, bytes });
      const evidenceId = crypto.randomUUID();
      const up = await db.storageUploadUrl(storagePath(access.orgId, fileId, evidenceId));
      return { evidenceId, path: up.path, token: up.token, signedUrl: up.signedUrl, name: declared.name, mediaType: declared.mediaType, maxBytes: EVIDENCE_RULES.maxBytes };
    }),
    // 2. Finalise: the object is read back and checked (size, type by its first bytes, the name's type), its SHA-256
    //    computed and the metadata row written. A document that fails is deleted and refused.
    evidenceFinalise: asEvidence(async (ctx, { fileId, evidenceId, name, description = null }) => {
      const access = await evidenceAccess(ctx, fileId);
      if (!access.own) requireUser(ctx);   // an approver-only seat reads documents, never adds them
      const id = evidenceIdOf(evidenceId);
      const path = storagePath(access.orgId, fileId, id);
      const declared = cleanName(name);
      const desc = cleanDescription(description);
      if (await db.evidenceGet(access.orgId, id)) throw new ServiceError(409, 'conflict', 'This document is already recorded');
      const buf = await db.storageRead(path);
      if (!buf) throw new ServiceError(404, 'not-found', 'The document has not arrived; upload it again');
      let arrived;
      try { arrived = checkArrived(buf, declared); } catch (e) { await db.storageRemove(path); throw e; }
      const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
      const row = { evidence_id: id, org_id: access.orgId, file_id: fileId, storage_path: path, sha256, bytes: arrived.bytes, media_type: arrived.mediaType,
        original_name: declared.name, description: desc, uploaded_by: ctx.user.id };
      await db.evidenceAdd(row);
      await db.audit({ user_id: ctx.user.id, org_id: access.orgId, file_id: fileId, action: 'evidence uploaded', detail: { evidence_id: id, bytes: arrived.bytes, media_type: arrived.mediaType } });
      return { document: { ...documentView(row), uploadedByYou: true } };
    }),
    // The file's documents (a requester: their own uploads only), with removals.
    async evidenceList(ctx, { fileId }) {
      const access = await evidenceAccess(ctx, fileId);
      const rows = (await db.evidenceList(access.orgId, fileId)).filter((r) => !access.own || r.uploaded_by === access.own);
      return { documents: rows.map((r) => ({ ...documentView(r), uploadedByYou: r.uploaded_by === ctx.user.id })) };
    },
    // A signed download URL, valid for EVIDENCE_RULES.downloadSeconds, served as an attachment; every opening audited.
    async evidenceDownloadUrl(ctx, { fileId, evidenceId }) {
      const access = await evidenceAccess(ctx, fileId);
      const r = await db.evidenceGet(access.orgId, evidenceIdOf(evidenceId));
      if (!r || r.file_id !== fileId || (access.own && r.uploaded_by !== access.own)) throw notFound('No such document on this file');
      if (r.removal) throw new ServiceError(410, 'evidence-removed', `${r.original_name} was removed at the organisation's request`);
      const url = await db.storageDownloadUrl(r.storage_path, EVIDENCE_RULES.downloadSeconds, r.original_name);
      await db.audit({ user_id: ctx.user.id, org_id: access.orgId, file_id: fileId, action: 'evidence viewed', detail: { evidence_id: r.evidence_id } });
      return { url, expiresIn: EVIDENCE_RULES.downloadSeconds, name: r.original_name };
    },
    // Attach documents to an existing entry: a request on the file, or a payment entry of its company.
    async attachEvidence(ctx, { fileId, requestId = null, entryId = null, documents }) {
      if (!documents?.length) throw badEvidence('Attach at least one document');
      const docs = await memberDocuments(ctx, fileId, documents);
      return userWrite(ctx, fileId, 'attach evidence', () => C.attachDocuments(fileId, { requestId, entryId }, docs, { by: ctx.user.email }))
        .then(({ records, payments }) => ({ records, payments }));
    }
  };

  // ---------- the upload route (Workstream 3 release 1; docs/ws3-upload-route-2026-10.md) ----------
  // 1. a signed upload URL for one workbook ({org_id}/uploads/{upload_id} in the private bucket); 2. read: the object read
  // back and checked (an xlsx workbook, the size), recorded once in statement_uploads (append-only, the SHA-256), then
  // the template read, the checks and the score as a preview; nothing else is stored; 3. open: the same read again (the
  // stored object, never what the browser sends), the company chosen from the organisation's list or created (the
  // duplicate check asks "Is this the same company?"), and the file opened through file_commit(). Users only; off unless
  // FILE_UPLOADS=on. Companies are the organisation's own: read from its files, never another organisation's.
  const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  const uploadsOff = () => new ServiceError(409, 'uploads-off', 'Uploading statements is not switched on');
  const badUpload = (m) => new ServiceError(400, 'upload-refused', m);
  const uploadPath = (orgId, uploadId) => `${orgId}/uploads/${uploadId}`;
  const uploadOrgSet = new Set((uploads.orgs ?? []).map((id) => String(id).toLowerCase()));
  const uploadsOn = (ctx) => !!uploads.enabled && !ctx.demo && !!ctx.org && uploadOrgSet.has(String(ctx.org.org_id).toLowerCase());
  const requireUploads = (ctx) => { if (!uploadsOn(ctx)) throw uploadsOff(); requireUser(ctx); };
  const uploadIdOf = (id) => { if (typeof id !== 'string' || !UUID_RE.test(id)) throw badUpload('Unknown upload'); return id.toLowerCase(); };
  async function orgCompanies(ctx) {
    return C.privateCompanies((await db.listFiles(ctx.org.org_id)).map((r) => r.record));
  }
  // The stored workbook, checked and recorded once; then read and scored (deterministic: the same object, the same result).
  async function readUpload(ctx, uploadId, { confirmUnits = false, name = null } = {}) {
    const orgId = ctx.org.org_id, path = uploadPath(orgId, uploadId);
    let row = await db.statementUploadGet(orgId, uploadId);
    const buf = await db.storageRead(path);
    if (!buf) throw new ServiceError(404, 'not-found', 'The workbook has not arrived; upload it again');
    const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
    if (!row) {
      const fail = async (m) => { await db.storageRemove(path); throw badUpload(m); };
      if (buf.length > XLSX_LIMITS.fileBytes) await fail(`The workbook is larger than ${XLSX_LIMITS.fileBytes / 1024 / 1024} MB`);
      if (sniffType(buf) !== 'xlsx') await fail("This is not an Excel workbook (.xlsx without macros): download Keen's template and fill it in");
      row = await db.statementUploadAdd({ upload_id: uploadId, org_id: orgId, storage_path: path, sha256, bytes: buf.length, media_type: XLSX_TYPE,
        original_name: cleanName(name || 'statements.xlsx').name, kind: 'template', template_version: TEMPLATE_VERSION, uploaded_by: ctx.user.id });
      await db.audit({ user_id: ctx.user.id, org_id: orgId, file_id: null, action: 'statements uploaded', detail: { upload_id: uploadId, bytes: buf.length } });
    } else if (row.sha256 !== sha256) {
      throw new ServiceError(409, 'upload-changed', 'The stored workbook does not match its recorded hash; upload it again');
    }
    let workbook;
    try { workbook = readWorkbook(buf); } catch (e) { if (e instanceof XlsxError) throw badUpload(e.message); throw e; }
    const { template, errors } = templateFromWorkbook(workbook);
    if (!template) throw badUpload(errors[0]);
    if (errors.length) return { row, template, result: { outcome: 'blocked', message: errors[0], adapter: { blocked: errors.map((m) => ({ message: m })), flagged: [], refused: [] } } };
    if (confirmUnits) template.answers = { ...template.answers, unitsConfirmed: true };
    const result = scoreUpload(template, { uploadedAt: row.uploaded_at, by: ctx.user.email });
    return { row, template, result };
  }
  const checkList = (a) => (a ? { blocked: (a.blocked || []).map((c) => c.message), refused: (a.refused || []).map((c) => c.message),
    flagged: (a.flagged || []).map((c) => c.message), confirm: a.confirm || [] } : { blocked: [], refused: [], flagged: [], confirm: [] });
  const uploadOps = {
    async statementUploadUrl(ctx, { name, bytes }) {
      requireUploads(ctx);
      const n = cleanName(name);
      if (n.type !== 'xlsx') throw badUpload("Upload Keen's Excel template (.xlsx)");
      if (!Number.isInteger(bytes) || bytes <= 0 || bytes > XLSX_LIMITS.fileBytes) throw badUpload(`The workbook must be at most ${XLSX_LIMITS.fileBytes / 1024 / 1024} MB`);
      const uploadId = crypto.randomUUID();
      const up = await db.storageUploadUrl(uploadPath(ctx.org.org_id, uploadId));
      return { uploadId, path: up.path, token: up.token, signedUrl: up.signedUrl, maxBytes: XLSX_LIMITS.fileBytes };
    },
    // the checks and the score as a preview; the organisation's companies and the ones whose names match the workbook's
    async readStatementUpload(ctx, { uploadId, confirmUnits = false, name = null }) {
      requireUploads(ctx);
      const { template, result } = await readUpload(ctx, uploadIdOf(uploadId), { confirmUnits, name });
      const companies = await orgCompanies(ctx);
      const companyName = template.answers?.companyName ?? null;
      const score = result.outcome === 'scored' ? { total: result.score.total, label: labelFor(result.score.total)?.label ?? null, pointsWithInput: result.score.coverage?.pointsWithInput ?? null } : null;
      return { uploadId, outcome: result.outcome, message: result.message ?? null, checks: checkList(result.adapter), companyName,
        periodEnd: result.statements?.period?.end ?? null, companies, similar: companyName ? similarCompanies(companyName, companies) : [], score };
    },
    // company: { id } (one of the organisation's) or { name, sameAsNone: true } (a new one; asked again when a name matches)
    async openStatementUpload(ctx, { uploadId, confirmUnits = false, company }) {
      requireUploads(ctx);
      const id = uploadIdOf(uploadId);
      const { row, result } = await readUpload(ctx, id, { confirmUnits });
      if (result.outcome !== 'scored') throw new ServiceError(409, 'not-scorable', result.message || 'These statements cannot be scored');
      const companies = await orgCompanies(ctx);
      let chosen;
      if (company?.id) {
        chosen = companies.find((c) => c.id === String(company.id).toLowerCase());
        if (!chosen) throw notFound('No such company in your organisation');
      } else {
        const name = String(company?.name ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 200);
        if (!name) throw badUpload('Give the company\'s name');
        const similar = similarCompanies(name, companies);
        if (similar.length && company?.sameAsNone !== true) {
          throw Object.assign(new ServiceError(409, 'same-company', `Is this the same company as ${similar.map((c) => c.name).join(' or ')}?`), { detail: { similar } });
        }
        chosen = { id: crypto.randomUUID(), name };
      }
      const t = `PRIVATE:${chosen.id}`;
      const rows = await sameTicker(ctx, t);
      const { result: opened, changes } = await runContract(rows, () => C.openUploadFile({ company: { id: chosen.id, name: chosen.name }, statements: result.statements,
        upload: { uploadId: id, sha256: row.sha256, name: row.original_name, templateVersion: row.template_version, uploadedAt: row.uploaded_at, by: ctx.user.email } }));
      await persist(ctx, changes, 'open file (upload)');
      return { file_id: opened.file_id, company: { id: chosen.id, name: chosen.name }, records: changedRecords(changes) };
    }
  };

  // ---------- documents in any format (the any-format reader, build PR 5; docs/ws3-reader-2026-10.md) ----------
  // 1. a signed upload URL for one PDF; 2. read: the object read back (a PDF, 25 MB), recorded once in statement_uploads
  // with who is uploading, then read by the reader (one reading per document unless the user asks again; each reading a
  // statement_extractions row) and shown for review; 3. preview: the user's decisions and answers on the stored reading,
  // checked and scored; 4. open: the same, and the file opened through file_commit() with the reading it was confirmed
  // from. On only with uploads for the organisation, FILE_PDF_READ and AI on. The score comes from the confirmed figures
  // only; re-scoring never reads the document again.
  const PDF_TYPE = 'application/pdf';
  const confirmAllSet = new Set((documents.confirmAllOrgs ?? []).map((id) => String(id).toLowerCase()));
  const documentsOn = (ctx) => uploadsOn(ctx) && !!documents.enabled && !!ai?.on;
  const canConfirmAll = (ctx) => !!ctx.org && confirmAllSet.has(String(ctx.org.org_id).toLowerCase());
  const requireDocuments = (ctx) => { if (!documentsOn(ctx)) throw new ServiceError(409, 'documents-off', 'Reading documents is not switched on'); requireUser(ctx); };
  const serviceErrorOf = (e) => {
    if (e instanceof ReviewError) return Object.assign(new ServiceError(e.code === 'unconfirmed' ? 409 : 400, e.code, e.message), e.detail ? { detail: e.detail } : {});
    if (e instanceof AiError) return new ServiceError(e.status, e.code, e.message);
    if (e instanceof ReaderError) return new ServiceError(422, e.code, e.message);
    return e;
  };
  const guard = async (fn) => { try { return await fn(); } catch (e) { throw serviceErrorOf(e); } };
  const reviewView = (ext, row) => ({
    uploadId: row.upload_id, extractionId: ext.extraction_id, name: row.original_name, pagesTotal: ext.pages_total, pagesSent: ext.pages_sent,
    model: ext.model, promptVersion: ext.prompt_version, readAt: ext.created_at ?? null,
    answers: ext.template?.answers ?? {}, lines: Object.fromEntries(Object.entries(ext.lines || {}).map(([id, l]) => [id, { ...l, label: TEMPLATE_LINE[l.key]?.label ?? l.key }])), totals: ext.checks?.totals ?? [], notesPass: ext.checks?.notesPass ?? null, secondReading: ext.checks?.secondReading ?? null
  });
  // the stored document's type by its first bytes; a photo is read as a one-page scan
  const DOC_TYPES = { pdf: PDF_TYPE, png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', xlsx: XLSX_TYPE, csv: 'text/csv', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' };
  const GRID_OF = { [XLSX_TYPE]: 'xlsx', 'text/csv': 'csv', [DOC_TYPES.docx]: 'docx' };
  // the stored document's type by its first bytes (and, for a zip or a CSV, its name); a photo is read as a one-page scan
  const documentType = (b, name) => { const g = gridKind(b, name || ''); return b.subarray(0, 5).toString('latin1') === '%PDF-' ? PDF_TYPE : b[0] === 0x89 && b.subarray(1, 4).toString('latin1') === 'PNG' ? 'image/png' : b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff ? 'image/jpeg' : g === 'xlsx' ? XLSX_TYPE : g === 'csv' ? 'text/csv' : g === 'docx' ? DOC_TYPES.docx : null; };
  const asPdf = async (row, buf) => (row.media_type === PDF_TYPE ? buf : guard(async () => { try { return await imageToPdf(buf); } catch (e) { throw e instanceof PdfError ? new ReaderError(e.code, e.message) : e; } }));
  // the stored name: the user's (cleaned, at most 200 characters), with its type's extension
  const documentName = (name, type) => { const ext = Object.entries(DOC_TYPES).find(([, t]) => t === type)?.[0] ?? 'pdf'; const base = String(name || 'statements').replace(/[\u0000-\u001f\u007f/\\]/g, '').trim().slice(0, 180).replace(/\.[A-Za-z0-9]+$/, '') || 'statements'; return `${base}.${ext}`; };
  const removedError = () => new ServiceError(410, 'removed', 'This document was removed at your organisation\'s request: upload it again to read it.');
  async function documentRow(ctx, uploadId, { name = null, uploader = null } = {}) {
    const orgId = ctx.org.org_id, path = uploadPath(orgId, uploadId);
    let row = await db.statementUploadGet(orgId, uploadId);
    if (row && await db.uploadRemovalGet(orgId, uploadId)) throw removedError();
    const buf = await db.storageRead(path);
    if (!buf) throw new ServiceError(404, 'not-found', 'The document has not arrived; upload it again');
    const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
    if (!row) {
      const who = await guard(async () => uploaderOf(uploader));
      const fail = async (m) => { await db.storageRemove(path); throw badUpload(m); };
      if (buf.length > PDF_LIMITS.maxBytes) await fail(`The document is larger than ${PDF_LIMITS.maxBytes / 1024 / 1024} MB`);
      const type = documentType(buf, name);
      if (!type) await fail('This is not a PDF, a JPEG or PNG photo, an Excel workbook (.xlsx), a CSV or a Word document (.docx).');
      row = await db.statementUploadAdd({ upload_id: uploadId, org_id: orgId, storage_path: path, sha256, bytes: buf.length, media_type: type,
        original_name: documentName(name, type), kind: 'document', template_version: null, uploaded_by: ctx.user.id, ...who });
      await db.audit({ user_id: ctx.user.id, org_id: orgId, file_id: null, action: 'document uploaded', detail: { upload_id: uploadId, bytes: buf.length, uploader: who.uploader_relationship, source: who.document_source } });
    } else if (row.kind !== 'document') throw badUpload('This upload is a template workbook, not a document');
    else if (row.sha256 !== sha256) throw new ServiceError(409, 'upload-changed', 'The stored document does not match its recorded hash; upload it again');
    return { row, buf };
  }
  async function reviewed(ctx, { extractionId, decisions, answers, confirmAll }) {
    if (typeof extractionId !== 'string' || !UUID_RE.test(extractionId)) throw badUpload('Unknown reading');
    const ext = await db.extractionGet(ctx.org.org_id, extractionId.toLowerCase());
    if (!ext) throw notFound('No such reading in your organisation');
    const row = await db.statementUploadGet(ctx.org.org_id, ext.upload_id);
    if (await db.uploadRemovalGet(ctx.org.org_id, ext.upload_id)) throw removedError();
    const rv = await guard(async () => templateFromReview(ext, { decisions, answers, confirmAll: confirmAll === true, canConfirmAll: canConfirmAll(ctx) }));
    const result = scoreUpload(rv.template, { uploadedAt: row.uploaded_at, by: ctx.user.email });
    return { ext, row, rv, result };
  }
  const documentOps = {
    async documentUploadUrl(ctx, { name, bytes }) {
      requireDocuments(ctx);
      if (!/\.(pdf|png|jpe?g|xlsx|csv|docx)$/i.test(String(name ?? ''))) throw badUpload(/\.hei[cf]$/i.test(String(name ?? '')) ? 'Save the photo as a JPEG and upload that (HEIC photos are not read yet).' : /\.(xls|doc)$/i.test(String(name ?? '')) ? 'Save it in the current format (.xlsx or .docx) and upload that.' : 'Upload the statements as a PDF, a photo (JPEG or PNG), an Excel workbook (.xlsx), a CSV or a Word document (.docx).');
      if (!Number.isInteger(bytes) || bytes <= 0 || bytes > PDF_LIMITS.maxBytes) throw badUpload(`The document must be at most ${PDF_LIMITS.maxBytes / 1024 / 1024} MB`);
      const uploadId = crypto.randomUUID();
      const up = await db.storageUploadUrl(uploadPath(ctx.org.org_id, uploadId));
      const mediaType = DOC_TYPES[String(name).toLowerCase().split('.').pop()] ?? PDF_TYPE;
      return { uploadId, path: up.path, token: up.token, signedUrl: up.signedUrl, maxBytes: PDF_LIMITS.maxBytes, mediaType };
    },
    // uploader: { relationship, other?, source } (recorded with the first read); again: read the document once more (a new reading)
    async readDocumentUpload(ctx, { uploadId, name = null, uploader = null, again = false }) {
      requireDocuments(ctx);
      const id = uploadIdOf(uploadId);
      const { row, buf } = await documentRow(ctx, id, { name, uploader });
      const earlier = await db.extractionsForUpload(ctx.org.org_id, id);
      let ext;
      if (earlier.length && again !== true) ext = await db.extractionGet(ctx.org.org_id, earlier.at(-1).extraction_id);
      else {
        const grid = GRID_OF[row.media_type];
        const r = grid
          ? await guard(async () => { let doc; try { doc = gridPages(buf, grid); } catch (e) { throw e instanceof GridError ? new ReaderError(e.code, e.message) : e; } return readGrid({ doc, kind: grid, ai, ctx, documentId: id, counts: !earlier.length }); })
          : await guard(async () => readPdf({ bytes: await asPdf(row, buf), ai, ctx, documentId: id, counts: !earlier.length }));
        ext = { extraction_id: crypto.randomUUID(), upload_id: id, org_id: ctx.org.org_id, model: r.proposal.model, prompt_version: r.proposal.promptVersion,
          pages_total: r.selection.pages, pages_sent: r.selection.selected, selection: r.selection, template: r.template, lines: r.proposal.lines,
          checks: { totals: r.proposal.totals, notesPass: r.proposal.notesPass, secondReading: r.proposal.secondReading, goingConcern: r.proposal.goingConcern },
          page_text: r.pageText ?? null, sha256: row.sha256, calls: r.calls, usage: r.usage, created_by: ctx.user.id };
        const saved = await db.extractionAdd(ext);
        ext.created_at = saved?.created_at ?? null;
        await db.audit({ user_id: ctx.user.id, org_id: ctx.org.org_id, file_id: null, action: 'document read', detail: { upload_id: id, extraction_id: ext.extraction_id, calls: r.calls, model: ext.model, again: earlier.length > 0 } });
      }
      const companies = await orgCompanies(ctx);
      const companyName = ext.template?.answers?.companyName ?? null;
      return { ...reviewView(ext, row), canConfirmAll: canConfirmAll(ctx), companies, similar: companyName ? similarCompanies(companyName, companies) : [],
        choices: { uploader: UPLOADER_RELATIONSHIPS, source: DOCUMENT_SOURCES, industries: SUBSECTOR_CHOICES.map((c) => ({ id: c.id, label: c.label, refused: !!c.refused })) } };   // revision 47: the code file's sub-sectors
    },
    // the checks and the score from the user's decisions and answers (nothing is stored)
    async previewDocument(ctx, { extractionId, decisions = {}, answers = {}, confirmAll = false }) {
      requireDocuments(ctx);
      const { rv, result } = await reviewed(ctx, { extractionId, decisions, answers, confirmAll });
      const score = result.outcome === 'scored' ? { total: result.score.total, label: labelFor(result.score.total)?.label ?? null, pointsWithInput: result.score.coverage?.pointsWithInput ?? null } : null;
      return { outcome: result.outcome, message: result.message ?? null, checks: checkList(result.adapter), score, corrections: rv.corrections.length, periodEnd: result.statements?.period?.end ?? null };
    },
    // company: { id } or { name, sameAsNone } as for a template upload
    async openDocument(ctx, { extractionId, decisions = {}, answers = {}, confirmAll = false, company }) {
      requireDocuments(ctx);
      const { ext, row, rv, result } = await reviewed(ctx, { extractionId, decisions, answers, confirmAll });
      if (result.outcome !== 'scored') throw new ServiceError(409, 'not-scorable', result.message || 'These statements cannot be scored');
      const companies = await orgCompanies(ctx);
      let chosen;
      if (company?.id) {
        chosen = companies.find((c) => c.id === String(company.id).toLowerCase());
        if (!chosen) throw notFound('No such company in your organisation');
      } else {
        const name = String(company?.name ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 200);
        if (!name) throw badUpload('Give the company\'s name');
        const similar = similarCompanies(name, companies);
        if (similar.length && company?.sameAsNone !== true) throw Object.assign(new ServiceError(409, 'same-company', `Is this the same company as ${similar.map((c) => c.name).join(' or ')}?`), { detail: { similar } });
        chosen = { id: crypto.randomUUID(), name };
      }
      const rows = await sameTicker(ctx, `PRIVATE:${chosen.id}`);
      const at = now().toISOString();
      const { result: opened, changes } = await runContract(rows, () => C.openUploadFile({ company: { id: chosen.id, name: chosen.name }, statements: result.statements,
        upload: { kind: 'document', uploadId: row.upload_id, sha256: row.sha256, name: row.original_name, templateVersion: null, uploadedAt: row.uploaded_at, by: ctx.user.email,
          extractionId: ext.extraction_id, reader: { model: ext.model, promptVersion: ext.prompt_version },
          uploader: { relationship: row.uploader_relationship, other: row.uploader_relationship_other ?? null, organisation: ctx.org.name ?? null }, documentSource: row.document_source,
          answers: rv.answersRecord, confirmedBy: ctx.user.email, confirmedAt: at, corrections: rv.corrections, bulkConfirmed: rv.confirmed.bulk } }));
      await persist(ctx, changes, 'open file (document)');
      return { file_id: opened.file_id, company: { id: chosen.id, name: chosen.name }, records: changedRecords(changes) };
    }
  };

  const ops = {
    ...evidenceOps,
    ...uploadOps,
    ...documentOps,
    async whoami(ctx) {
      const accepted = await termsAccepted(ctx);
      return { user: { id: ctx.user.id, email: ctx.user.email }, org: ctx.org, role: ctx.org ? ctx.org.role : ctx.shares.length ? 'requester' : null, canApprove: canApprove(ctx), admin: !!ctx.admin,
        betaTerms: { version: BETA_TERMS_VERSION, acceptedAt: accepted?.accepted_at ?? null },
        aiSummary: { enabled: !!summarizer?.enabled && !ctx.demo },
        ai: { enabled: !!ai?.on && !ctx.demo },
        demo: ctx.demo,
        uploads: { enabled: uploadsOn(ctx) },
        documents: { enabled: documentsOn(ctx), confirmAll: documentsOn(ctx) && canConfirmAll(ctx) },
        governance: C.governanceSettings(),
        evidence: { enabled: !!evidence.enabled && !ctx.demo, ...(evidence.enabled && !ctx.demo ? { rules: { maxBytes: EVIDENCE_RULES.maxBytes, maxPerEntry: EVIDENCE_RULES.maxPerEntry, types: EVIDENCE_RULES.types } } : {}) },
        shares: ctx.shares.map((s) => ({ file_id: s.file_id, role: s.role, expires_at: s.expires_at, revoked_at: s.revoked_at })) };
    },
    // The V1 beta terms, accepted once per user and version (recorded, audited); in the demo once per session, with the
    // sender's keyed hash (demo_terms_acceptances).
    async acceptBetaTerms(ctx, { version }) {
      if (version !== BETA_TERMS_VERSION) throw new ServiceError(409, 'terms-changed', 'The beta terms have changed; reload the page and read them again');
      if (ctx.demo) await db.acceptDemoTerms({ user_id: ctx.user.id, session_id: ctx.sessionId, terms_version: BETA_TERMS_VERSION, source_hash: ctx.sourceHash });
      else await db.acceptBetaTerms(ctx.user.id, BETA_TERMS_VERSION);
      await db.audit({ user_id: ctx.user.id, org_id: ctx.org?.org_id ?? null, file_id: null, action: 'beta terms accepted', detail: { version: BETA_TERMS_VERSION, ...(ctx.demo ? { demo: true } : {}) } });
      return { betaTerms: { version: BETA_TERMS_VERSION, acceptedAt: (await termsAccepted(ctx))?.accepted_at ?? null } };
    },
    // The organisation's files without their statements (the browser mirror; Rated companies).
    async state(ctx) {
      requireMember(ctx);
      return { records: (await db.listFiles(ctx.org.org_id)).map((r) => stripData(r.record)) };
    },
    // One file. A user gets the full record (with its statements); a requester gets the requester view.
    async file(ctx, { fileId }) {
      if (ctx.org) {
        const row = await db.getFile(fileId);
        if (row && !row.deleted_at && row.org_id === ctx.org.org_id) return { record: row.record, payments: (await paymentsFor(ctx, row.record))[0] };
      }
      const share = shareFor(ctx, fileId);
      if (!share) throw notFound();
      const row = await db.getFile(fileId);
      if (!row || row.deleted_at) throw notFound();
      return { view: requesterView(row.record, ctx.user.email) };
    },
    async openFile(ctx, { ticker, statements = null, fetchedAt = null }) {
      requireUser(ctx);
      // a private company is opened from its upload, never by ticker (no SEC path runs on a PRIVATE: id)
      try { refusePrivate(ticker, 'opening a file by ticker'); } catch (e) { throw new ServiceError(400, 'private-company', e.message); }
      if (statements && !ctx.admin) throw forbidden('Only an admin may open a file on provided statements (the Test results snapshot)');
      const t = String(ticker || '').trim().toUpperCase();
      if (ctx.demo && (await demoCapReached(ctx))) throw new ServiceError(429, 'demo-limit', DEMO_MESSAGES.limit);
      const loaded = statements ? { statements, fetchedAt, origin: 'snapshot' } : await secStatements(t);
      const rows = await sameTicker(ctx, t);
      const { result, changes } = await runContract(rows, async () => {
        const opened = await C.openFile(t, { source: 'sec', statements: loaded.statements, fetchedAt: loaded.fetchedAt });
        const rec = C.getFile(opened.file_id);
        rec.dataSource = loaded.origin;   // 'sec', 'cache', 'cache (stale)' or 'snapshot' (the contract wrote 'provided')
        rec.createdBy = ctx.user.id;
        C.saveFileRecord(rec);
        return opened;
      });
      await persist(ctx, changes, 'open file');
      return { file_id: result.file_id, records: changedRecords(changes) };
    },
    async request(ctx, { fileId, args }) {
      if (ctx.org) {
        const row = await db.getFile(fileId);
        if (row && !row.deleted_at && row.org_id === ctx.org.org_id) {
          // A request the user records for themselves is under the account; one recorded for a customer keeps the typed
          // customer's name, and says which account recorded it.
          const own = args?.requester?.role === 'user';
          const documents = await memberDocuments(ctx, fileId, args?.documents);
          const forced = { ...args, documents, ...(own ? { requester: { ...args.requester, name: ctx.user.email } } : {}), recordedBy: accountOf(ctx) };
          return userWrite(ctx, fileId, 'request', () => C.request(fileId, forced)).then(({ result, records }) => ({ request: result, records }));
        }
      }
      // A requester: only on a file shared with them, and always under their own name and share role.
      const share = shareFor(ctx, fileId);
      if (!share) throw notFound();
      const row = await db.getFile(fileId);
      if (!row || row.deleted_at) throw notFound();
      refuseReadOnly(row);
      const rows = await db.listFiles(row.org_id, { ticker: row.ticker });
      // a requester cites only documents they uploaded to this file themselves
      const documents = args?.documents?.length ? await resolveDocuments(ctx, { row, orgId: row.org_id, own: ctx.user.id }, args.documents) : [];
      const forced = { ...args, documents, requester: { name: ctx.user.email, role: share.role, userId: ctx.user.id } };
      const { result, changes } = await runContract(rows, () => C.request(fileId, forced));
      await db.commit(row.org_id, ctx.user.id, { changes, action: 'request (requester)', audits: changes.map((c) => ({ file_id: c.file_id, action: 'request (requester)', detail: { role: share.role } })) });
      const after = changes.find((c) => c.file_id === fileId)?.record ?? row.record;
      return { request: { proposal_id: result.proposal_id }, view: requesterView(after, ctx.user.email) };
    },
    // V1 single-user entry (2026-10-15): the signed-in user enters an item on their own organisation's file; recorded as
    // requested and accepted by that user in one step. The account is the requester and the decider (never a typed name).
    async enter(ctx, { fileId, args }) {
      const documents = await memberDocuments(ctx, fileId, args?.documents);
      return userWrite(ctx, fileId, 'enter', () => C.enter(fileId, { ...args, documents, by: ctx.user.email, byUserId: ctx.user.id })).then(({ records }) => ({ records }));
    },
    // Payment experience per company (V1 build step 4): the user's own records, one step, by the account (never a typed
    // name). Requesters never see or write them.
    async enterPayment(ctx, { fileId, entry, reason, documents }) {
      const docs = await memberDocuments(ctx, fileId, documents);
      return userWrite(ctx, fileId, 'payment entry', () => C.enterPayment(fileId, entry, { by: ctx.user.email, reason, documents: docs })).then(({ result, payments }) => ({ entry: result, payments }));
    },
    async editPayment(ctx, { fileId, entryId, entry, reason, documents }) {
      const docs = await memberDocuments(ctx, fileId, documents);
      return userWrite(ctx, fileId, 'payment entry', () => C.editPayment(fileId, entryId, entry, { by: ctx.user.email, reason, documents: docs })).then(({ result, payments }) => ({ entry: result, payments }));
    },
    async removePayment(ctx, { fileId, entryId, reason, documents }) {
      const docs = await memberDocuments(ctx, fileId, documents);
      return userWrite(ctx, fileId, 'payment entry', () => C.removePayment(fileId, entryId, { by: ctx.user.email, reason, documents: docs })).then(({ result, payments }) => ({ entry: result, payments }));
    },
    // Decide and sign under the signed-in account (Workstream 4 step 1): a name sent by the browser is ignored.
    async decide(ctx, { fileId, requestId, options }) {
      const { by: _typed, byUserId: _id, documents: sent, ...rest } = options ?? {};
      const documents = await memberDocuments(ctx, fileId, sent);
      return userWrite(ctx, fileId, 'decide', () => C.decide(fileId, requestId, { ...rest, documents, by: ctx.user.email, byUserId: ctx.user.id })).then(({ records }) => ({ records }));
    },
    // Second-person approval (Workstream 4 step 5): a member with approval rights approves or does not approve (reason
    // required) the file's current Signed score; never the signer or anyone behind a raising entry (the contract checks).
    // The approval, its file version and its audit row are one file_commit().
    async decideApproval(ctx, { fileId, decision, reason }) {
      requireMember(ctx);
      if (!canApprove(ctx)) throw forbidden('Only a member with approval rights can approve a Signed score');
      const row = await orgFile(ctx, fileId);
      refuseReadOnly(row);
      const rows = await sameTicker(ctx, row.ticker);
      const payments = await paymentsFor(ctx, row.record);
      const { changes } = await runContract(rows, () => C.decideApproval(fileId, { decision, reason, by: ctx.user.email, byUserId: ctx.user.id }), payments);
      await persist(ctx, changes, decision === 'approve' ? 'approved' : 'approval rejected');
      return { records: changedRecords(changes) };
    },
    async signScore(ctx, { fileId }) {
      return userWrite(ctx, fileId, 'sign', () => C.signScore(fileId, ctx.user.email, { byUserId: ctx.user.id })).then(({ records }) => ({ records }));
    },
    async recomputeSignedScore(ctx, { fileId }) {
      return userWrite(ctx, fileId, 'recompute', () => C.recomputeSignedScore(fileId)).then(({ records }) => ({ records }));
    },
    // Feedback on a file (beta readiness, 2026-10-19): "Score looks wrong" / "Something is unclear" with free text. Stored
    // with the organisation, the file, its ticker and the scoring revision of its score; no user id or email. Users only.
    async sendFeedback(ctx, { fileId, kind, message }) {
      requireUser(ctx);
      const row = await orgFile(ctx, fileId);
      if (!FEEDBACK_KINDS.includes(kind)) throw new ServiceError(400, 'bad-request', `Feedback kind must be one of ${FEEDBACK_KINDS.join(', ')}`);
      const text = String(message ?? '').trim();
      if (!text || text.length > FEEDBACK_MAX) throw new ServiceError(400, 'bad-request', `Write between 1 and ${FEEDBACK_MAX} characters`);
      const sent = { org_id: row.org_id, file_id: row.file_id, ticker: row.ticker, scoring_revision: row.record?.baseScore?.scoringRevision ?? row.record?.scoringRevision ?? null, kind, message: text };
      await db.addFeedback(sent);
      await db.audit({ user_id: ctx.user.id, org_id: row.org_id, file_id: row.file_id, action: 'feedback', detail: { kind } });
      return { sent: { kind, ticker: sent.ticker, scoring_revision: sent.scoring_revision } };
    },
    async deleteFile(ctx, { fileId }) {
      requireUser(ctx);
      const row = await orgFile(ctx, fileId);
      const { changes } = await runContract([row], () => C.deleteFile(fileId));
      await persist(ctx, changes, 'delete');
      return { deleted: fileId };
    },
    // The AI-written summary of a file's Filed score (docs/ai-summary-plan-2026-10.md). Written once when a file is scored
    // (the Score tab asks right after opening: `again` false returns the existing one, never a silent rewrite); "Write
    // again" on the user's click (`again` true), within the daily limits. Shown only when the fact check passes.
    async writeSummary(ctx, { fileId, again = false }) {
      return writeSummary(ctx, fileId, again === true);
    },
    // One-time import of a browser's files: see importRecords below.
    async import(ctx, { records, caches }) {
      requireUser(ctx);
      if (ctx.demo) throw demoOff('Importing files from this browser');
      return importRecords(ctx, records || [], caches || {});
    }
  };

  const AI_ACTIONS = ['ai summary written', 'ai summary check failed', 'ai summary error'];
  // the cited rows as the page shows them next to each sentence ("label: value"), kept with the summary
  const sourceLabelsOf = (output, rows) => {
    const used = new Set((output.notes || []).flatMap((x) => x.sources || []));
    return Object.fromEntries(rows.filter((r) => used.has(r.key)).map((r) => [r.key, `${r.label}: ${r.value}`]));
  };
  async function writeSummary(ctx, fileId, again) {
    requireUser(ctx);
    if (ctx.demo) throw demoOff('Review notes');
    if (!summarizer?.enabled) throw new ServiceError(409, 'ai-summary-off', 'AI summaries are not switched on');
    const row = await orgFile(ctx, fileId);
    refuseReadOnly(row);
    const stored = row.record;
    if (stored.statementSource !== 'SEC') throw new ServiceError(409, 'ai-summary-source', 'AI summaries are written for files scored from SEC filings');
    if (!again && stored.aiSummary) return { records: [] };   // already written: never rewritten without the user's click
    const dayStart = `${now().toISOString().slice(0, 10)}T00:00:00.000Z`;
    if (again) {
      const today = [stored.aiSummary, ...(stored.aiSummaries || [])].filter((x) => x && x.mode === 'again' && x.generatedAt >= dayStart).length;
      if (today >= AI_SUMMARY.perFilePerDay) throw new ServiceError(429, 'ai-summary-limit', `"Write again" is limited to ${AI_SUMMARY.perFilePerDay} per file per day`);
    }
    let orgToday = 0;
    for (const a of AI_ACTIONS) orgToday += await db.countAudit(ctx.org.org_id, a, dayStart);
    if (orgToday >= AI_SUMMARY.perOrgPerDay) throw new ServiceError(429, 'ai-summary-limit', `AI summaries are limited to ${AI_SUMMARY.perOrgPerDay} per organisation per day`);
    // the rows, from the decoded record and its company's payment entries (inside the contract run)
    const payments = await paymentsFor(ctx, stored);
    const asOf = now().toISOString().slice(0, 10);
    const { result: review } = await runContract([row], () => {
      const file = C.getFile(fileId), fin = C.getFinancials(fileId);
      return buildReview(file, fin, { payments: C.paymentHistory(fileId).entries, asOf });
    }, payments);
    const { rows, findings } = review;
    const inputHash = crypto.createHash('sha256').update(JSON.stringify({ findings: findingsForModel(findings), rows: rowsForModel(rows) })).digest('hex');
    let entry = { generatedAt: now().toISOString(), mode: again ? 'again' : 'auto', score: 'filed', scoreTotal: stored.baseScore?.total ?? null,
      scoringRevision: stored.scoringRevision ?? null, model: summarizer.model, promptVersion: AI_SUMMARY.promptVersion, inputHash };
    let action, detail;
    try {
      const out = await summarizer.write({ rows, findings }, ctx);
      const check = factCheck(out.output, rows, findings);
      entry = { ...entry, asOf, model: out.model, fallbackUsed: out.fallbackUsed, usage: out.usage, check, state: check.pass ? 'shown' : 'failed',
        findings: findings.map(({ id, rule, section, title, effect }) => ({ id, rule, section, title, ...(effect != null ? { effect } : {}) })),
        ...(check.pass ? { notes: out.output.notes, sourceLabels: sourceLabelsOf(out.output, rows) } : { rejected: out.output }) };
      action = check.pass ? AI_ACTIONS[0] : AI_ACTIONS[1];
      detail = { model: out.model, promptVersion: AI_SUMMARY.promptVersion, ...(check.pass ? {} : { problems: check.problems.map((p) => p.split(' (')[0]).slice(0, 20) }) };
    } catch (e) {
      entry = { ...entry, state: 'error', error: e?.code ?? 'error' };
      action = AI_ACTIONS[2];
      detail = { model: summarizer.model, error: e?.code ?? 'error', message: String(e?.message ?? '').slice(0, 200) };
    }
    const record = { ...stored, aiSummary: entry, aiSummaries: [...(stored.aiSummaries || []), ...(stored.aiSummary ? [stored.aiSummary] : [])] };
    await db.commit(ctx.org.org_id, ctx.user.id, { changes: [{ kind: 'update', file_id: fileId, record, version: row.version }], action: 'ai summary', audits: [{ file_id: fileId, action, detail }] });
    return { records: [record] };
  }

  // Import: each record keeps its stored numbers. A SEC file is verified when the statements it was scored on (on the
  // record, or in the browser's statements cache) match its data fingerprint: they are attached to the record, and its
  // Filed score is recomputed and compared. Files whose statements are missing or changed, and FMP-connector files (FMP's
  // raw data is not uploaded: licence question), are imported read-only with their stored scores. Existing file ids are
  // skipped. Signatures and decisions made in a browser keep their typed names and are labelled as such.
  async function importRecords(ctx, records, caches) {
    const results = [];
    for (const input of records) {
      const rec = structuredClone(input);
      const id = rec?.file_id;
      if (!id || !rec.baseScore || !rec.ticker) { results.push({ file_id: id ?? null, status: 'skipped', note: 'not a file record' }); continue; }
      if (await db.getFile(id)) { results.push({ file_id: id, status: 'skipped', note: 'already imported' }); continue; }
      const sec = rec.statementSource === 'SEC';
      let statements = sec ? (rec.statements ?? caches.statements?.[rec.ticker]?.statements ?? null) : null;
      const verified = !!statements && C.dataFingerprint(statements) === rec.dataFingerprint;
      if (!verified) statements = null;
      delete rec.raw;   // FMP raw data is never uploaded
      const readOnly = !verified;
      const note = verified ? 'statements verified by fingerprint'
        : sec ? 'the statements this file was scored on are no longer in the browser (or changed)'
          : 'FMP-connector file: scores only (FMP data is not uploaded)';
      const check = verified ? recomputeCheck(rec, statements) : { filed: 'not checked', signed: 'not checked' };
      if (statements) rec.statements = statements;
      rec.imported = { from: 'browser', at: now().toISOString(), verified, readOnly, note,
        names: 'requester, decision and signer names were typed in a browser before accounts; not verified', check };
      await db.commit(ctx.org.org_id, ctx.user.id, { changes: [{ kind: 'insert', file_id: id, record: JSON.parse(JSON.stringify(rec, nonfiniteReplacer)) }], action: 'import', audits: [{ file_id: id, action: 'import', detail: { verified, readOnly } }] });
      results.push({ file_id: id, ticker: rec.ticker, status: readOnly ? 'imported read-only' : 'imported', note, check });
    }
    return { results };
  }

  // The imported numbers, recomputed from the attached statements: the Filed score, and (when current) the Signed one.
  function recomputeCheck(rec, statements) {
    const fin = structuredClone(statements);
    const filed = calculateFullScore(fin, rec.industry);
    const filedSame = JSON.stringify(filed, nonfiniteReplacer) === JSON.stringify(rec.baseScore, nonfiniteReplacer);
    return { filed: filedSame ? 'identical' : `differs (stored ${rec.baseScore.total}, recomputed ${filed.total})` };
  }

  // A removal on the organisation's request (the owner's script, scripts/file-admin.mjs evidence-remove; never an API
  // operation): the removal row (who, when, why; the hash stays in evidence_documents), the object deleted from the
  // bucket, and every citation on the organisation's files of that company marked removed (one save). Re-running after a
  // failure finishes the steps not yet done.
  async function removeEvidence({ orgId, evidenceId, reason, by }) {
    const why = String(reason ?? '').trim();
    if (!why) throw new ServiceError(400, 'bad-request', 'A removal needs its reason');
    const r = await db.evidenceGet(orgId, evidenceIdOf(evidenceId));
    if (!r) throw notFound('No such document in that organisation');
    await db.evidenceRemove({ evidence_id: r.evidence_id, org_id: orgId, reason: why, removed_by: by });
    await db.storageRemove(r.storage_path);
    const row = await db.getFile(r.file_id);
    let marked = 0;
    if (row && !row.deleted_at) {
      const rows = await db.listFiles(orgId, { ticker: row.ticker });
      const payments = [{ key: C.counterpartyKeyOfRecord(row.record), versions: await db.listPayments(orgId, C.counterpartyKeyOfRecord(row.record)) }];
      const { result, changes, paymentChanges } = await runContract(rows, () => rows.reduce((n, f) => n + C.markDocumentRemoved(f.file_id, r.evidence_id, { by, at: now().toISOString() }), 0), payments);
      marked = result;
      if (changes.length || paymentChanges.length) {
        await db.commit(orgId, null, { changes, action: 'evidence removed', payments: paymentChanges,
          audits: [{ file_id: r.file_id, action: 'evidence removed', detail: { evidence_id: r.evidence_id } }] });
      }
    }
    return { evidence_id: r.evidence_id, marked };
  }

  // A document (or workbook) removed on the organisation's request (build PR 8; the owner's script, scripts/file-admin.mjs
  // document-remove; never an API operation): the removal row (who, when, why; the upload row and its SHA-256 stay), the
  // object deleted from the bucket, the readings' copied text cleared (page text and a scan's transcription; owner,
  // 2026-10-22), and every file opened from it marked "removed at the organisation's request" (one save). The readings'
  // confirmed figures and page citations stay: a Signed score rests on them (the legal review may revisit this). The
  // document can no longer be read, reviewed or opened. Re-running finishes the steps not yet done.
  async function removeDocumentUpload({ orgId, uploadId, reason, by }) {
    const why = String(reason ?? '').trim().slice(0, 500);
    if (!why) throw new ServiceError(400, 'bad-request', 'A removal needs its reason');
    const row = await db.statementUploadGet(orgId, uploadIdOf(uploadId));
    if (!row) throw notFound('No such upload in that organisation');
    await db.uploadRemovalAdd({ upload_id: row.upload_id, org_id: orgId, reason: why, removed_by: by });
    await db.storageRemove(row.storage_path);
    const textCleared = await db.removalClearText(orgId, row.upload_id);
    const at = now().toISOString();
    const changes = (await db.listFiles(orgId)).filter((f) => !f.deleted_at && f.record?.upload?.uploadId === row.upload_id && !f.record.upload.removed)
      .map((f) => ({ kind: 'update', file_id: f.file_id, record: { ...f.record, upload: { ...f.record.upload, removed: { at, by } } }, version: f.version }));
    if (changes.length) await db.commit(orgId, null, { changes, action: 'document removed', audits: changes.map((c) => ({ file_id: c.file_id, action: 'document removed', detail: { upload_id: row.upload_id, text_cleared: textCleared } })) });
    else await db.audit({ user_id: null, org_id: orgId, file_id: null, action: 'document removed', detail: { upload_id: row.upload_id, text_cleared: textCleared } });
    return { upload_id: row.upload_id, marked: changes.length, textCleared };
  }

  return {
    removeEvidence,
    removeDocumentUpload,
    // /api/statements: the same checks as a contract request (the demo key; in the demo, the terms of this session and the daily cap)
    async checkRequest({ user, meta = {} }) {
      const ctx = await context(user, meta);
      if (ctx.demo && !(await termsAccepted(ctx))) throw new ServiceError(403, 'beta-terms', 'Accept the beta terms first');
      if (ctx.demo && (await demoCapReached(ctx))) throw new ServiceError(429, 'demo-limit', DEMO_MESSAGES.limit);
      return { demo: ctx.demo };
    },
    async handle({ user, op, args = {}, meta = {} }) {
      const fn = ops[op];
      if (!fn) throw new ServiceError(400, 'bad-op', `Unknown operation ${JSON.stringify(op)}`);
      const ctx = await context(user, meta);
      // V1 beta: nothing but whoami and accepting the terms until the user has accepted the current beta terms (in the demo: this session)
      if (!['whoami', 'acceptBetaTerms'].includes(op) && !(await termsAccepted(ctx))) {
        throw new ServiceError(403, 'beta-terms', 'Accept the beta terms first');
      }
      try { return await fn(ctx, args); }
      catch (e) {
        if (e instanceof ServiceError) throw e;
        throw new ServiceError(e?.status ?? 422, e?.code ?? 'refused', e?.message ?? String(e));   // the contract's own refusal text
      }
    }
  };
}

// The contract's encoding of Infinity / NaN (fileContract.js), for records built here.
const NONFINITE = '__nonfinite__';
export const nonfiniteReplacer = (_k, v) => (typeof v === 'number' && !Number.isFinite(v) ? { [NONFINITE]: String(v) } : v);
