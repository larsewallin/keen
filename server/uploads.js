// The upload path's settings (brief Workstream 3, release 1; docs/ws3-upload-step0-2026-10.md): server only, off unless set
// to 'on'. FILE_UPLOADS switches the upload path on (the owner's organisation first; outside users after beta terms
// version 5 and the Pro upgrades); FILE_PDF_READ the PDF reader (owner, 2026-10-21, question 10: off until beta terms
// version 5 and the API's data terms are checked). The upload route (server/fileService.js uploadOps: a signed upload URL,
// the read and checks, the file opened from the upload) is behind uploadsEnabled.
export const uploadsEnabled = (env = process.env) => env.FILE_UPLOADS === 'on';
// FILE_UPLOADS_ORGS: the organisations the upload path is on for (owner, 2026-10-21), their ids separated by commas or
// spaces; anything not shaped like an organisation id is ignored. Unset or empty: no organisation, even with
// FILE_UPLOADS=on (fails closed). Everyone else sees "not switched on".
const ORG_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const uploadOrgs = (env = process.env) => [...new Set(String(env.FILE_UPLOADS_ORGS ?? '').split(/[\s,]+/).map((s) => s.trim().toLowerCase()).filter((s) => ORG_ID_RE.test(s)))];
export const pdfReadEnabled = (env = process.env) => uploadsEnabled(env) && env.FILE_PDF_READ === 'on';
// FILE_EVIDENCE switches evidence documents on (Workstream 4 step 3): attaching documents to entries, the private
// bucket, the signed upload and download URLs. Off unless 'on': the owner's organisation first; outside users after beta
// terms version 5 (owner, 2026-10-20, question 6; renumbered from 4 on 2026-10-27) and the Supabase Pro upgrade.
export const evidenceEnabled = (env = process.env) => env.FILE_EVIDENCE === 'on';
// FILE_CONFIRM_ALL_ORGS: the organisations whose reviewers may confirm the verified, unflagged lines of a reading together
// ("Confirm all"; owner, 2026-10-22, question 4: the owner's organisation from the start; outside users only once
// wrong-but-verified lines are under 1% out of sample). Ids as for FILE_UPLOADS_ORGS; unset: none.
export const confirmAllOrgs = (env = process.env) => uploadOrgs({ FILE_UPLOADS_ORGS: env.FILE_CONFIRM_ALL_ORGS });
