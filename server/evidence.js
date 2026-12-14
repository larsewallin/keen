// Evidence documents (Workstream 4 step 3; docs/ws4-governance-step0-2026-10.md section 2, decided 2026-10-20): the rules
// for a document attached to an entry, and the checks the server runs on what arrives. Server only; pure (no database,
// no network). The documents themselves live in the private Storage bucket `evidence` (no public URLs); the server
// issues a signed upload URL for one path, checks the object when it arrives (size, type by its first bytes, a name
// that matches), records its SHA-256 in evidence_documents (append-only), and serves it only through a short-lived
// signed URL as an attachment. A document is cited by an entry with the page where the figure is. "Documented" means a
// document is attached and cited, never that Keen checked what it says. Every value here is judgment, in the register
// (kind: governance rules). Statement uploads (Workstream 3, question 9) share the bucket with their own table later.
export const EVIDENCE_BUCKET = 'evidence';
export const EVIDENCE_RULES = Object.freeze({
  version: 1,
  maxBytes: 10 * 1024 * 1024,   // per document (the bucket's own file_size_limit is the same)
  maxPerEntry: 5,               // documents cited by one entry
  downloadSeconds: 60,          // a signed download URL's life
  types: Object.freeze({
    pdf: { mediaType: 'application/pdf', extensions: ['pdf'], label: 'PDF' },
    png: { mediaType: 'image/png', extensions: ['png'], label: 'PNG image' },
    jpeg: { mediaType: 'image/jpeg', extensions: ['jpg', 'jpeg'], label: 'JPEG image' },
    xlsx: { mediaType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', extensions: ['xlsx'], label: 'Excel workbook (.xlsx)' },
    csv: { mediaType: 'text/csv', extensions: ['csv'], label: 'CSV' }
  }),
  nameMax: 200,
  pageRefMax: 100,
  descriptionMax: 200
});
export const EVIDENCE_MEDIA_TYPES = Object.freeze(Object.values(EVIDENCE_RULES.types).map((t) => t.mediaType));
export const ACCESSION_RE = /^\d{10}-\d{2}-\d{6}$/;
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export class EvidenceError extends Error {
  constructor(message, code = 'evidence-refused') { super(message); this.code = code; this.status = 400; }
}
const refuse = (m) => { throw new EvidenceError(m); };
const allowedText = () => Object.values(EVIDENCE_RULES.types).map((t) => t.label).join(', ');

// The file name as shown and offered on download: no path, no control characters, at most nameMax characters, and an
// extension of an allowed type. Returns { name, type } (type: a key of EVIDENCE_RULES.types).
export function cleanName(name) {
  const base = String(name ?? '').split(/[\\/]/).pop().replace(/[\u0000-\u001f\u007f"]/g, '').trim();
  if (!base) refuse('The document needs a file name');
  if (base.length > EVIDENCE_RULES.nameMax) refuse(`The file name is longer than ${EVIDENCE_RULES.nameMax} characters`);
  const ext = (/\.([A-Za-z0-9]+)$/.exec(base) || [])[1]?.toLowerCase();
  const type = Object.keys(EVIDENCE_RULES.types).find((k) => EVIDENCE_RULES.types[k].extensions.includes(ext));
  if (!type) refuse(`This file type is not accepted. Accepted: ${allowedText()}`);
  return { name: base, type };
}

// Before the upload: the declared name, media type and size.
export function checkDeclared({ name, mediaType, bytes }) {
  const { name: clean, type } = cleanName(name);
  if (mediaType !== EVIDENCE_RULES.types[type].mediaType) refuse(`A .${clean.split('.').pop().toLowerCase()} file must be sent as ${EVIDENCE_RULES.types[type].mediaType}`);
  if (!Number.isInteger(bytes) || bytes <= 0) refuse('The document is empty');
  if (bytes > EVIDENCE_RULES.maxBytes) refuse(`The document is larger than ${EVIDENCE_RULES.maxBytes / 1024 / 1024} MB`);
  return { name: clean, type, mediaType };
}

const startsWith = (buf, bytes) => bytes.every((b, i) => buf[i] === b);
// The entry names of a zip archive, from its central directory (no decompression). null if it is not a readable zip.
export function zipNames(buf) {
  const min = Math.max(0, buf.length - 65557);
  let eocd = -1;
  for (let i = buf.length - 22; i >= min; i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) return null;
  const count = buf.readUInt16LE(eocd + 10), size = buf.readUInt32LE(eocd + 12), offset = buf.readUInt32LE(eocd + 16);
  if (count === 0xffff || offset === 0xffffffff || offset + size > eocd) return null;   // ZIP64 or inconsistent: refused
  const names = [];
  let p = offset;
  for (let n = 0; n < count; n++) {
    if (p + 46 > eocd || buf.readUInt32LE(p) !== 0x02014b50) return null;
    const nameLen = buf.readUInt16LE(p + 28), extraLen = buf.readUInt16LE(p + 30), commentLen = buf.readUInt16LE(p + 32);
    names.push(buf.toString('utf8', p + 46, p + 46 + nameLen));
    p += 46 + nameLen + extraLen + commentLen;
  }
  return names;
}
// The type of a document by its first bytes (and, for a workbook, its parts), or null when it is none of the accepted
// types. Macro-enabled workbooks, HTML, SVG, scripts and archives other than a plain workbook are refused.
export function sniffType(buf) {
  if (!Buffer.isBuffer(buf) || buf.length === 0) return null;
  if (startsWith(buf, [0x25, 0x50, 0x44, 0x46, 0x2d])) return 'pdf';                         // %PDF-
  if (startsWith(buf, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'png';
  if (startsWith(buf, [0xff, 0xd8, 0xff])) return 'jpeg';
  if (startsWith(buf, [0x50, 0x4b, 0x03, 0x04])) {
    const names = zipNames(buf);
    if (!names || !names.includes('[Content_Types].xml') || !names.some((n) => n === 'xl/workbook.xml')) return null;
    if (names.some((n) => /vbaProject\.bin$/i.test(n) || /\.(bin|exe|js|vbs)$/i.test(n) && !/^xl\/printerSettings\//i.test(n))) return null;
    return 'xlsx';
  }
  // CSV: UTF-8 text without NUL bytes, not markup
  if (buf.includes(0)) return null;
  let text;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { return null; }
  if (/^﻿?\s*</.test(text)) return null;
  return 'csv';
}

// After the upload: the object's bytes against what was declared. Returns { type, mediaType, bytes }.
export function checkArrived(buf, declared) {
  if (!Buffer.isBuffer(buf) || buf.length === 0) refuse('The document is empty');
  if (buf.length > EVIDENCE_RULES.maxBytes) refuse(`The document is larger than ${EVIDENCE_RULES.maxBytes / 1024 / 1024} MB`);
  const type = sniffType(buf);
  if (!type) refuse(`This document's content is not an accepted type. Accepted: ${allowedText()}`);
  if (type !== declared.type) refuse(`The document's content is a ${EVIDENCE_RULES.types[type].label}, but its name says ${EVIDENCE_RULES.types[declared.type].label}`);
  return { type, mediaType: EVIDENCE_RULES.types[type].mediaType, bytes: buf.length };
}

const oneLine = (v, max, what, { required = false } = {}) => {
  const s = String(v ?? '').replace(/\s+/g, ' ').trim();
  if (!s) { if (required) refuse(`${what} is required`); return null; }
  if (s.length > max) refuse(`${what} is longer than ${max} characters`);
  return s;
};
// Where in the document the figure is (a page, or a sheet and cell): required when an entry cites a document.
export const cleanPageRef = (v) => oneLine(v, EVIDENCE_RULES.pageRefMax, 'The page (or sheet and cell) where the figure is', { required: true });
export const cleanDescription = (v) => oneLine(v, EVIDENCE_RULES.descriptionMax, 'The description');
export const storagePath = (orgId, fileId, evidenceId) => `${orgId}/${fileId}/${evidenceId}`;
// A cited filing: the accession number as SEC prints it (0000063908-26-000035).
export function cleanAccession(v) {
  const s = String(v ?? '').trim();
  if (!ACCESSION_RE.test(s)) refuse('A filing is cited by its SEC accession number, as 0000063908-26-000035');
  return s;
}
// The SEC page of a filing's index (what "Documented: 10-K <accession>" links to).
export const filingIndexUrl = (cik, accession) => `https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${accession.replace(/-/g, '')}/${accession}-index.htm`;
