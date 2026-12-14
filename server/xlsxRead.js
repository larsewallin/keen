// The server's reader of uploaded workbooks (Workstream 3 release 1, PR 2; owner 2026-10-21: a small built-in reader, no
// new runtime dependency). Customer files are untrusted, so it reads only what the template needs, with hard limits:
// - the zip: file size, entry count, each entry's and the total decompressed size (a zip bomb stops at the limit, never
//   inflating further), stored or deflated entries only, no encryption, no ZIP64, no multi-disk archive;
// - the XML: no DTD and no entity declarations (refused outright); only the five predefined entities and numeric
//   character references are decoded; no external reference is ever followed.
// It returns cell values (shared strings, inline strings, cached formula values, numbers, booleans, errors) by sheet name
// and address; statements/upload-layout.js maps them to template values. It never evaluates a formula: a formula's saved
// value is what was printed on screen when the file was saved.
import zlib from 'node:zlib';

export const XLSX_LIMITS = Object.freeze({
    fileBytes: 5 * 1024 * 1024,          // the uploaded file
    entries: 400,                        // zip entries
    entryBytes: 20 * 1024 * 1024,        // one decompressed entry
    totalBytes: 60 * 1024 * 1024,        // every entry read, decompressed
    sheets: 30
});
export class XlsxError extends Error {
    constructor(code, message) { super(message); this.name = 'XlsxError'; this.code = code; }
}
const NOT_XLSX = 'This file is not an Excel workbook (.xlsx): save it as .xlsx and upload it again.';
const refuse = (code, message = NOT_XLSX) => { throw new XlsxError(code, message); };

// ---- zip ----
function centralDirectory(buf) {
    if (buf.length < 22) refuse('not-zip');
    const from = Math.max(0, buf.length - 22 - 0xffff);
    let eocd = -1;
    for (let i = buf.length - 22; i >= from; i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
    if (eocd < 0) refuse('not-zip');
    const disk = buf.readUInt16LE(eocd + 4), cdDisk = buf.readUInt16LE(eocd + 6);
    const count = buf.readUInt16LE(eocd + 10), size = buf.readUInt32LE(eocd + 12), offset = buf.readUInt32LE(eocd + 16);
    if (disk !== 0 || cdDisk !== 0) refuse('multi-disk');
    if (count === 0xffff || size === 0xffffffff || offset === 0xffffffff) refuse('zip64', 'This workbook is too large to read.');
    if (count > XLSX_LIMITS.entries) refuse('entries', 'This workbook has too many parts to be the upload template.');
    if (offset + size > eocd) refuse('not-zip');
    const entries = new Map();
    let p = offset;
    for (let k = 0; k < count; k++) {
        if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) refuse('not-zip');
        const flags = buf.readUInt16LE(p + 8), method = buf.readUInt16LE(p + 10);
        const compSize = buf.readUInt32LE(p + 20), size2 = buf.readUInt32LE(p + 24);
        const nameLen = buf.readUInt16LE(p + 28), extraLen = buf.readUInt16LE(p + 30), commentLen = buf.readUInt16LE(p + 32);
        const local = buf.readUInt32LE(p + 42);
        const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
        if (flags & 1) refuse('encrypted', 'This workbook is password-protected: remove the password and upload it again.');
        entries.set(name.replace(/^\//, ''), { method, compSize, size: size2, local });
        p += 46 + nameLen + extraLen + commentLen;
    }
    return entries;
}
function readEntry(buf, entries, name, budget) {
    const e = entries.get(name);
    if (!e) return null;
    if (e.local + 30 > buf.length || buf.readUInt32LE(e.local) !== 0x04034b50) refuse('not-zip');
    const start = e.local + 30 + buf.readUInt16LE(e.local + 26) + buf.readUInt16LE(e.local + 28);
    if (start + e.compSize > buf.length) refuse('not-zip');
    const data = buf.subarray(start, start + e.compSize);
    const max = Math.min(XLSX_LIMITS.entryBytes, budget.left);
    let out;
    if (e.method === 0) out = data;
    else if (e.method === 8) {
        try { out = zlib.inflateRawSync(data, { maxOutputLength: max + 1 }); } catch (err) {
            if (err?.code === 'ERR_BUFFER_TOO_LARGE' || err instanceof RangeError) refuse('too-large', 'This workbook is too large to read.');
            refuse('not-zip');
        }
    } else refuse('method');
    if (out.length > max) refuse('too-large', 'This workbook is too large to read.');
    budget.left -= out.length;
    return out.toString('utf8');
}

// ---- XML (only what the template needs) ----
function safeXml(s) {
    if (s == null) return null;
    if (/<!DOCTYPE|<!ENTITY/i.test(s)) refuse('dtd', 'This workbook contains a document type declaration, which Keen does not read: save it again from Excel as .xlsx.');
    return s;
}
const ENT = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
export function decode(s) {
    return String(s)
        .replace(/&(#x[0-9a-fA-F]+|#\d+|lt|gt|amp|quot|apos);/g, (_, e) => (e[0] === '#' ? String.fromCodePoint(e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : ENT[e]))
        .replace(/_x([0-9A-Fa-f]{4})_/g, (_, h) => String.fromCharCode(parseInt(h, 16)));   // OOXML's escaped characters
}
function attrs(tag) {
    const out = {};
    for (const m of tag.matchAll(/([\w:.-]+)\s*=\s*("([^"]*)"|'([^']*)')/g)) {
        const name = m[1], v = decode(m[3] ?? m[4]);
        out[name] = v;
        out[name.includes(':') ? name.split(':').pop() : name] ??= v;   // the local name too (r:id, x:r)
    }
    return out;
}
// the text of an <si> or <is>: every <t>, rich runs included, phonetic runs (<rPh>) left out
const textOfRun = (xml) => [...xml.replace(/<(?:\w+:)?rPh\b[\s\S]*?<\/(?:\w+:)?rPh>/g, '').matchAll(/<(?:\w+:)?t\b[^>]*?(?:\/>|>([\s\S]*?)<\/(?:\w+:)?t>)/g)].map((m) => decode(m[1] ?? '')).join('');
const colNumber = (letters) => [...letters].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
const colLetters = (n) => { let s = ''; for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s; return s; };

function parseSheet(xml, shared) {
    const cells = {};
    let rowNo = 0;
    for (const rm of xml.matchAll(/<(?:\w+:)?row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?row>)/g)) {
        const ra = attrs(rm[1]);
        rowNo = ra.r ? Number(ra.r) : rowNo + 1;
        let colNo = 0;
        for (const cm of (rm[2] || '').matchAll(/<(?:\w+:)?c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g)) {
            const ca = attrs(cm[1]), body = cm[2] || '';
            let ref = ca.r;
            if (ref) { const m = ref.match(/^([A-Z]+)(\d+)$/); if (!m) continue; colNo = colNumber(m[1]); } else { colNo += 1; ref = `${colLetters(colNo)}${rowNo}`; }
            const vm = body.match(/<(?:\w+:)?v\b[^>]*>([\s\S]*?)<\/(?:\w+:)?v>/), v = vm ? decode(vm[1]) : null;
            const t = ca.t || 'n';
            let cell = null;
            if (t === 's') { if (v != null) { const s = shared[Number(v)]; if (s != null) cell = { t: 's', v: s }; } }
            else if (t === 'inlineStr') { const im = body.match(/<(?:\w+:)?is\b[^>]*>([\s\S]*?)<\/(?:\w+:)?is>/); if (im) cell = { t: 's', v: textOfRun(im[1]) }; }
            else if (t === 'str') { if (v != null) cell = { t: 's', v }; }   // a formula's saved text
            else if (t === 'b') { if (v != null) cell = { t: 'b', v: v === '1' || v === 'true' }; }
            else if (t === 'e') { if (v != null) cell = { t: 'e', v }; }
            else if (t === 'd') { if (v != null) cell = { t: 'd', v }; }    // an ISO date (strict OOXML)
            else if (v != null && v.trim() !== '') { const n = Number(v); cell = Number.isFinite(n) ? { t: 'n', v: n } : { t: 's', v }; }
            if (cell) cells[ref] = cell;
        }
    }
    return cells;
}

// buffer (an uploaded .xlsx) -> { sheets: { name: { A1: { t, v } } }, date1904 }. Throws XlsxError with a user-facing message.
// fileBytes: the size limit (the template's 5 MB; the any-format reader's 25 MB for a workbook in any layout)
export function readWorkbook(buf, { fileBytes = XLSX_LIMITS.fileBytes } = {}) {
    if (!Buffer.isBuffer(buf)) buf = Buffer.from(buf);
    if (buf.length > fileBytes) refuse('file-size', `This file is larger than ${fileBytes / 1024 / 1024} MB${fileBytes === XLSX_LIMITS.fileBytes ? ': the upload template is far smaller' : ''}.`);
    const entries = centralDirectory(buf);
    const budget = { left: XLSX_LIMITS.totalBytes };
    const read = (name) => safeXml(readEntry(buf, entries, name, budget));
    const wb = read('xl/workbook.xml');
    if (wb == null) refuse('not-xlsx');
    const rels = read('xl/_rels/workbook.xml.rels') || '';
    const target = {};
    for (const m of rels.matchAll(/<(?:\w+:)?Relationship\b([^>]*?)\/?>/g)) { const a = attrs(m[1]); if (a.Id && a.Target) target[a.Id] = a.Target; }
    const sharedXml = read('xl/sharedStrings.xml');
    // an empty string item (<si/>) first, so it never swallows the next item
    const shared = sharedXml ? [...sharedXml.matchAll(/<(?:\w+:)?si\s*\/>|<(?:\w+:)?si\b[^>]*>([\s\S]*?)<\/(?:\w+:)?si>/g)].map((m) => textOfRun(m[1] || '')) : [];
    const pr = wb.match(/<(?:\w+:)?workbookPr\b([^>]*?)\/?>/);
    const date1904 = pr ? ['1', 'true'].includes(attrs(pr[1]).date1904) : false;
    const sheets = {};
    const list = [...wb.matchAll(/<(?:\w+:)?sheet\b([^>]*?)\/?>/g)].map((m) => attrs(m[1]));
    if (list.length > XLSX_LIMITS.sheets) refuse('sheets', 'This workbook has too many sheets to be the upload template.');
    for (const a of list) {
        const t = target[a.id];
        if (!a.name || !t || /^[a-z]+:/i.test(t)) continue;   // an external target is never followed
        const path = t.startsWith('/') ? t.slice(1) : `xl/${t}`.replace(/\/\.\//g, '/');
        const xml = read(path.replace(/^xl\/\.\.\//, ''));
        if (xml != null) sheets[a.name] = parseSheet(xml, shared);
    }
    return { sheets, date1904 };
}

// Every part of a workbook as text, under the same limits (the template's drift test compares the committed file with a
// fresh build part by part; the zip's own timestamps differ between builds)
export function workbookParts(buf) {
    if (!Buffer.isBuffer(buf)) buf = Buffer.from(buf);
    if (buf.length > XLSX_LIMITS.fileBytes) refuse('file-size');
    const entries = centralDirectory(buf), budget = { left: XLSX_LIMITS.totalBytes };
    return Object.fromEntries([...entries.keys()].sort().map((name) => [name, readEntry(buf, entries, name, budget)]));
}

// One named part of any zip (a Word document's word/document.xml), under the same limits, DTDs refused; null when absent.
// Throws XlsxError('not-zip') for something that is not a zip.
export function zipPart(buf, name, { fileBytes = XLSX_LIMITS.fileBytes } = {}) {
    if (!Buffer.isBuffer(buf)) buf = Buffer.from(buf);
    if (buf.length > fileBytes) refuse('file-size', `This file is larger than ${fileBytes / 1024 / 1024} MB.`);
    const entries = centralDirectory(buf), budget = { left: XLSX_LIMITS.totalBytes };
    return safeXml(readEntry(buf, entries, name, budget));
}
