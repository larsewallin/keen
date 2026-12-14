// Where the file contract's writes go. Local mode (no accounts configured): the contract in this browser, as before.
// Account mode: File's server (/api/contract) runs every write (open, request, decide, sign, recompute, delete, import)
// and returns the records it changed; the browser keeps them in an in-memory mirror, so the pages read and preview
// with the same contract functions they always used (getFile, adjustedScore, ifAccepted, ...). The server is the
// authority; nothing the browser computes is stored.
import * as C from './fileContract.js';
import { MemoryStore, useStore } from './storage.js';
import { accountsEnabled, accessToken, demoKey, signOut, supabase } from './supabaseClient.js';
import { PRODUCT_NAME } from '../content/product.js';
import { noteServerVersion, VERSION_HEADER } from './appVersion.js';

const FILE_PREFIX = 'pulse.file.v1:';
const STATEMENTS_PREFIX = 'pulse.statements.v1:';
export const remote = accountsEnabled;
const mirror = remote ? new MemoryStore() : null;
if (remote) useStore(mirror);

// the shared demo's key goes with every request of a demo tab (server/demo.js); a missing or old key signs the tab out
const demoHeaders = () => { const k = demoKey(); return k ? { 'X-Keen-Demo': k } : {}; };
async function call(op, args = {}) {
  const token = await accessToken();
  const res = await fetch('/api/contract', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...demoHeaders() }, body: JSON.stringify({ op, args }) });
  noteServerVersion(res.headers?.get?.(VERSION_HEADER));   // a newer deploy than this page: the reload prompt (appVersion.js)
  let body = null;
  try { body = await res.json(); } catch { /* not JSON */ }
  if (res.status === 401 && body?.error?.code === 'demo-signed-out') signOut().catch(() => {});   // back to the sign-in page
  if (!res.ok) throw Object.assign(new Error(body?.error?.message || `Server returned HTTP ${res.status}`), { code: body?.error?.code, status: res.status, ...(body?.error?.detail ? { detail: body.error.detail } : {}) });
  if (body?.records) for (const r of body.records) mirror.setItem(FILE_PREFIX + r.file_id, JSON.stringify(r));
  if (body?.payments) mirror.setItem(C.PAYMENTS_PREFIX + body.payments.key, JSON.stringify(body.payments));   // the company's payment entries
  return body;
}

// The internal calibration data (Test results): from File's server, admins only; in local mode the dev server serves it.
export async function adminData() {
  const token = remote ? await accessToken() : null;
  const res = await fetch('/api/admin', { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  let body = null;
  try { body = await res.json(); } catch { /* not JSON */ }
  if (!res.ok) throw Object.assign(new Error(body?.error?.message || `Server returned HTTP ${res.status}`), { code: body?.error?.code, status: res.status });
  return body;
}

// The server's switches, from whoami (AI summaries: on only with File's server, its key and FILE_AI_SUMMARY=on).
let features = { aiSummary: false, evidence: null, account: null, uploads: false, documents: false };
export const aiSummaryEnabled = () => features.aiSummary;
// Evidence documents (Workstream 4 step 3): on only with File's server and FILE_EVIDENCE=on; the server sends its rules.
export const evidenceRules = () => features.evidence;
export async function whoami() {
  if (!remote) return { role: 'local' };
  const who = await call('whoami');
  // the server's governance settings (owner, 2026-10-22: both off in the beta), so the browser's contract shows the same scores
  C.configureGovernance(who?.governance ?? {});
  features = { aiSummary: !!who?.aiSummary?.enabled, evidence: who?.evidence?.enabled ? who.evidence.rules : null, uploads: !!who?.uploads?.enabled, documents: !!who?.documents?.enabled,
    account: { email: who?.user?.email ?? null, userId: who?.user?.id ?? null, role: who?.role ?? null, demo: !!who?.demo, canApprove: !!who?.canApprove, orgName: who?.org?.name ?? null, betaTerms: who?.betaTerms ?? null } };
  return who;
}
// The AI-written summary of a file's Filed score: written once after scoring (again: false returns the existing one),
// or again on the user's click (again: true; logged, limited per day). The updated record comes back into the mirror.
export async function writeSummary(fileId, { again = false } = {}) {
  if (!remote) throw new Error(`Review notes need ${PRODUCT_NAME}'s server`);
  await call('writeSummary', { fileId, again });
  return C.getFile(fileId);
}
// V1 beta: the terms the user accepts once (recorded per user and version on File's server).
export async function acceptBetaTerms(version) { return (await call('acceptBetaTerms', { version })).betaTerms; }

// All the organisation's files (without their statements) into the mirror.
export async function hydrate() {
  if (!remote) return;
  const { records } = await call('state');
  for (const k of [...mirror.map.keys()]) if (k.startsWith(FILE_PREFIX)) mirror.removeItem(k);
  for (const r of records) mirror.setItem(FILE_PREFIX + r.file_id, JSON.stringify(r));
}
// One file with its statements (for the file page).
export async function loadFile(fileId) {
  if (!remote) return C.getFile(fileId);
  const { record } = await call('file', { fileId });   // its company's payment entries come with it (mirrored in call)
  mirror.setItem(FILE_PREFIX + record.file_id, JSON.stringify(record));
  return C.getFile(fileId);
}

export async function openFile(ticker, options = {}) {
  if (!remote) return C.openFile(ticker, options);
  const { file_id } = await call('openFile', { ticker, ...(options.statements ? { statements: options.statements, fetchedAt: options.fetchedAt ?? null } : {}) });
  return { file_id };
}
export async function request(fileId, args) {
  if (!remote) return C.request(fileId, args);
  return (await call('request', { fileId, args })).request;
}
// V1 single-user entry: requested and accepted by the signed-in user in one step (fileContract.js enter).
export async function enter(fileId, args) {
  if (!remote) return C.enter(fileId, args);
  await call('enter', { fileId, args });
  return C.getFile(fileId);
}
// Payment experience per company (V1 build step 4): the user's own records, one step. On the server the account is the
// author (`by` is ignored there).
export async function enterPayment(fileId, entry, { by, reason, documents } = {}) {
  if (!remote) return C.enterPayment(fileId, entry, { by, reason });
  if (documents?.length) return (await call('enterPayment', { fileId, entry, reason, documents })).entry;
  return (await call('enterPayment', { fileId, entry, reason })).entry;
}
export async function editPayment(fileId, entryId, entry, { by, reason, documents } = {}) {
  if (remote && documents?.length) return (await call('editPayment', { fileId, entryId, entry, reason, documents })).entry;
  if (!remote) return C.editPayment(fileId, entryId, entry, { by, reason });
  return (await call('editPayment', { fileId, entryId, entry, reason })).entry;
}
export async function removePayment(fileId, entryId, { by, reason, documents } = {}) {
  if (!remote) return C.removePayment(fileId, entryId, { by, reason, documents });
  if (documents?.length) return (await call('removePayment', { fileId, entryId, reason, documents })).entry;
  return (await call('removePayment', { fileId, entryId, reason })).entry;
}
// Feedback on a file (beta readiness, 2026-10-19): kind 'score_wrong' or 'unclear', free text. With accounts it goes to
// the server (stored with the organisation, file, ticker and scoring revision; no user id or email); in local mode it is
// kept in this browser (file.feedback.v1), for development only.
// ---------- evidence documents (Workstream 4 step 3) ----------
// An upload in three steps: the server issues a signed URL for one new path, the browser puts the file there itself
// (straight to Storage: Keen's functions take at most about 4.5 MB per request), the server checks it and records it.
// Returns the document { evidence_id, name, mediaType, bytes, sha256, ... }.
const mediaTypeOf = (name, rules) => {
  const ext = (/\.([A-Za-z0-9]+)$/.exec(name) || [])[1]?.toLowerCase();
  return Object.values(rules?.types || {}).find((t) => t.extensions.includes(ext))?.mediaType ?? '';
};
export async function uploadEvidence(fileId, file, { description = null } = {}) {
  const rules = evidenceRules();
  if (!remote || !rules) throw new Error('Attaching documents is not switched on');
  const mediaType = mediaTypeOf(file.name, rules);
  const up = await call('evidenceUploadUrl', { fileId, name: file.name, mediaType, bytes: file.size });
  const { error } = await supabase.storage.from('evidence').uploadToSignedUrl(up.path, up.token, file, { contentType: up.mediaType });
  if (error) throw new Error(`The upload did not go through: ${error.message}`);
  return (await call('evidenceFinalise', { fileId, evidenceId: up.evidenceId, name: file.name, description })).document;
}
// Uploaded statements (Workstream 3 release 1): on only with File's server and FILE_UPLOADS=on. The workbook goes
// straight to the private bucket on a signed URL; the server reads it back, checks it and scores it as a preview; opening
// creates the file (a private company: chosen from the organisation's list, or new, with the duplicate check).
export const uploadsEnabled = () => features.uploads;
const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
export async function uploadStatements(file) {
  if (!remote || !features.uploads) throw new Error('Uploading statements is not switched on');
  const up = await call('statementUploadUrl', { name: file.name, bytes: file.size });
  const { error } = await supabase.storage.from('evidence').uploadToSignedUrl(up.path, up.token, file, { contentType: XLSX_TYPE });
  if (error) throw new Error(`The upload did not go through: ${error.message}`);
  return call('readStatementUpload', { uploadId: up.uploadId, name: file.name });
}
export const rereadStatements = (uploadId, { confirmUnits = false } = {}) => call('readStatementUpload', { uploadId, confirmUnits });
// Documents in any format (the any-format reader, build PR 5): on only with uploads for the organisation, FILE_PDF_READ
// and AI on. The PDF goes straight to the private bucket on a signed URL; the server reads it (about a minute) and returns
// every line with its sources for review; the score is computed from the lines the user confirms.
export const documentsEnabled = () => features.documents;
export const UPLOADER_CHOICES = Object.freeze({ company: 'The company itself', accountant: 'Its accountant', supplier: 'A supplier', insurer: 'An insurer or MGA', lender: 'A lender', other: 'Other' });
export const SOURCE_CHOICES = Object.freeze({ company: 'From the company', 'public-filing': 'A public filing', other: 'Other' });
export async function uploadDocument(file, uploader) {
  if (!remote || !features.documents) throw new Error('Reading documents is not switched on');
  const up = await call('documentUploadUrl', { name: file.name, bytes: file.size });
  const { error } = await supabase.storage.from('evidence').uploadToSignedUrl(up.path, up.token, file, { contentType: up.mediaType });
  if (error) throw new Error(`The upload did not go through: ${error.message}`);
  return call('readDocumentUpload', { uploadId: up.uploadId, name: file.name, uploader });
}
export const readDocumentAgain = (uploadId) => call('readDocumentUpload', { uploadId, again: true });
export const previewDocument = (extractionId, { decisions, answers, confirmAll }) => call('previewDocument', { extractionId, decisions, answers, confirmAll });
export const openDocument = (extractionId, { decisions, answers, confirmAll, company }) => call('openDocument', { extractionId, decisions, answers, confirmAll, company });
// company: { id } or { name, sameAsNone }; a close name match throws with code 'same-company' and detail.similar
export const openStatementUpload = (uploadId, { confirmUnits = false, company }) => call('openStatementUpload', { uploadId, confirmUnits, company });
export async function listEvidence(fileId) { return (await call('evidenceList', { fileId })).documents; }
// Opens a document through a short-lived signed URL (downloaded as an attachment, never shown inline).
export async function openEvidence(fileId, evidenceId) {
  const { url } = await call('evidenceDownloadUrl', { fileId, evidenceId });
  window.location.assign(url);
}
export async function attachEvidence(fileId, { requestId = null, entryId = null }, documents) {
  await call('attachEvidence', { fileId, requestId, entryId, documents });
  return C.getFile(fileId);
}

export const FEEDBACK_KINDS = Object.freeze({ score_wrong: 'Score looks wrong', unclear: 'Something is unclear' });
export async function sendFeedback(fileId, kind, message) {
  if (!remote) {
    const file = C.getFile(fileId), key = 'file.feedback.v1';
    let list = []; try { list = JSON.parse(localStorage.getItem(key) || '[]'); } catch { list = []; }
    const sent = { file_id: fileId, ticker: file?.ticker ?? null, scoring_revision: file?.scoringRevision ?? null, kind, message: String(message).trim(), created_at: new Date().toISOString() };
    try { localStorage.setItem(key, JSON.stringify([...list, sent])); } catch { /* storage full or blocked: dropped */ }
    return { kind, ticker: sent.ticker, scoring_revision: sent.scoring_revision };
  }
  return (await call('sendFeedback', { fileId, kind, message })).sent;
}
export async function decide(fileId, requestId, options) {
  if (!remote) return C.decide(fileId, requestId, options);
  await call('decide', { fileId, requestId, options });
  return C.getFile(fileId);
}
export async function signScore(fileId, by) {
  if (!remote) return C.signScore(fileId, by);
  await call('signScore', { fileId, by });
  return C.getFile(fileId);
}
// Second-person approval (Workstream 4 step 5): the signed-in account (null in local mode) and its decision on a
// Signed score. In local mode (no accounts) the typed name decides, for development only.
export const account = () => features.account;
export async function decideApproval(fileId, { decision, reason, by } = {}) {
  if (!remote) return C.decideApproval(fileId, { decision, reason, by });
  await call('decideApproval', { fileId, decision, reason });
  return C.getFile(fileId);
}
export async function recomputeSignedScore(fileId) {
  if (!remote) return C.recomputeSignedScore(fileId);
  await call('recomputeSignedScore', { fileId });
  return C.getFile(fileId);
}
export async function deleteFile(fileId) {
  if (!remote) return C.deleteFile(fileId);
  await call('deleteFile', { fileId });
  mirror.removeItem(FILE_PREFIX + fileId);
  return true;
}

// ---------- the one-time import of this browser's files (kept in its localStorage before accounts) ----------
const browserStorage = () => { try { return globalThis.localStorage; } catch { return null; } };
export function browserFiles() {
  const ls = browserStorage();
  if (!ls) return { records: [], statements: {} };
  const records = [], statements = {};
  for (let i = 0; i < ls.length; i++) {
    const k = ls.key(i);
    try {
      if (k?.startsWith(FILE_PREFIX)) records.push(JSON.parse(ls.getItem(k)));
      else if (k?.startsWith(STATEMENTS_PREFIX)) statements[k.slice(STATEMENTS_PREFIX.length)] = JSON.parse(ls.getItem(k));
    } catch { /* an unreadable entry is skipped */ }
  }
  return { records, statements };
}
// Sends the browser's records and statements cache (never its FMP data or key); the server verifies and stores them.
export async function importBrowserFiles() {
  const { records, statements } = browserFiles();
  const out = await call('import', { records, caches: { statements } });
  await hydrate();
  return out.results;
}
// After the user confirms: remove the browser copies of files the server now holds.
export function removeImportedBrowserCopies(fileIds) {
  const ls = browserStorage();
  for (const id of fileIds) ls?.removeItem(FILE_PREFIX + id);
}

// A request for beta access from the signed-out sign-in page (POST /api/access-request; no account needed).
// `website` is the honeypot field (empty for people).
export async function requestAccess({ email, company, note, website = '' }) {
  const res = await fetch('/api/access-request', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, company, note, website }) });
  let body = null;
  try { body = await res.json(); } catch { /* not JSON */ }
  if (!res.ok) throw Object.assign(new Error(body?.error?.message || `Server returned HTTP ${res.status}`), { code: body?.error?.code, status: res.status });
  return body;
}
export async function accessRequests() {
  const token = remote ? await accessToken() : null;
  const res = await fetch('/api/admin?view=access-requests', { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  let body = null;
  try { body = await res.json(); } catch { /* not JSON */ }
  if (!res.ok) throw Object.assign(new Error(body?.error?.message || `Server returned HTTP ${res.status}`), { status: res.status });
  return body.requests;
}
