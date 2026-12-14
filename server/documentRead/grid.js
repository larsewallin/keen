// Workbooks in any layout, CSV and Word (any-format build PR 7): the document as text pages in the shape of pdfPages()
// (text, lines, and words on synthetic positions, as a scan's transcription), so page selection, the reading, the
// verification and the checks run unchanged. A workbook's page is a sheet and each row a line, every cell with its
// address ("B12 Revenue | C12 416161"); a CSV is one page; a Word document's pages are its explicit page breaks, else
// every 80 lines, a table row a line. Cell values as saved (a formula's saved value), never evaluated. Pure; the zip and
// XML limits of server/xlsxRead.js (no DTD, no external reference). The citation names the sheet's page number and the
// printed value; the review shows the line with the cell addresses.
import { readWorkbook, zipPart, decode, XlsxError } from '../xlsxRead.js';
import { pagesFromTranscription } from './scan.js';

export const GRID_LIMITS = Object.freeze({ fileBytes: 25 * 1024 * 1024, pages: 80, chars: 400_000, wordPageLines: 80 });
export class GridError extends Error { constructor(code, message) { super(message); this.code = code; } }
const num = (v) => (Number.isInteger(v) ? String(v) : String(Number(v.toFixed(6))));
const cellText = (c) => (c.t === 'n' ? num(c.v) : c.t === 'b' ? (c.v ? 'TRUE' : 'FALSE') : String(c.v)).replace(/\s+/g, ' ').trim();
const shape = (pages) => {
    if (!pages.length) throw new GridError('grid-empty', 'The document has no text to read.');
    if (pages.length > GRID_LIMITS.pages) throw new GridError('grid-too-long', `The document has more than ${GRID_LIMITS.pages} sheets or pages: upload only the statements.`);
    if (pages.reduce((a, p) => a + p.lines.join('\n').length, 0) > GRID_LIMITS.chars) throw new GridError('grid-too-long', 'The document is too long to read: upload only the statements.');
    const out = pagesFromTranscription({ pages: pages.map((p, i) => ({ page: i + 1, lines: p.lines })) }, pages.length);
    out.titles = pages.map((p) => p.title ?? null);
    delete out.transcribed;
    return out;
};
const rc = (ref) => { const m = /^([A-Z]+)(\d+)$/.exec(ref); return m ? [Number(m[2]), [...m[1]].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0)] : [0, 0]; };

// an .xlsx in any layout -> pages (a sheet each, with its name as the first line)
export function workbookPages(buf) {
    let wb;
    try { wb = readWorkbook(buf, { fileBytes: GRID_LIMITS.fileBytes }); } catch (e) { if (e instanceof XlsxError) throw new GridError(`xlsx-${e.code}`, e.message); throw e; }
    const pages = [];
    for (const [name, cells] of Object.entries(wb.sheets)) {
        const rows = new Map();
        for (const [ref, c] of Object.entries(cells)) {
            const t = cellText(c); if (!t) continue;
            const [r, col] = rc(ref);
            if (!rows.has(r)) rows.set(r, []);
            rows.get(r).push([col, `${ref} ${t}`]);
        }
        const lines = [...rows.entries()].sort((a, b) => a[0] - b[0]).map(([, cs]) => cs.sort((a, b) => a[0] - b[0]).map((x) => x[1]).join(' | '));
        if (lines.length) pages.push({ title: `Sheet "${name}"`, lines: [`Sheet: ${name}`, ...lines] });
    }
    return shape(pages);
}

// a CSV (RFC 4180: quotes, doubled quotes, commas and line breaks inside quotes) -> one page, a row a line
export function csvRows(text) {
    const rows = []; let row = [], cell = '', q = false;
    for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        if (q) { if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') q = false; else cell += ch; }
        else if (ch === '"') q = true;
        else if (ch === ',' || ch === ';' || ch === '\t') { row.push(cell); cell = ''; }
        else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
        else cell += ch;
    }
    if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
    return rows;
}
export function csvPages(buf) {
    if (buf.length > GRID_LIMITS.fileBytes) throw new GridError('grid-too-large', 'The file is larger than 25 MB.');
    const text = Buffer.from(buf).toString('utf8').replace(/^﻿/, '');
    if (/[\u0000-\u0008\u000e-\u001f]/.test(text.slice(0, 4096))) throw new GridError('csv-binary', 'This is not a CSV text file.');
    const col = (n) => { let s = ''; for (n += 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s; return s; };
    const lines = csvRows(text).map((r, i) => r.map((c, j) => [c.replace(/\s+/g, ' ').trim(), `${col(j)}${i + 1}`]).filter(([c]) => c).map(([c, ref]) => `${ref} ${c}`).join(' | ')).filter(Boolean);
    return shape([{ title: 'CSV', lines }]);
}

// a Word .docx -> pages of paragraphs and table rows (cells joined by " | ")
export function docxPages(buf) {
    let xml;
    try { xml = zipPart(buf, 'word/document.xml', { fileBytes: GRID_LIMITS.fileBytes }); } catch (e) { if (e instanceof XlsxError) throw new GridError(`docx-${e.code}`, e.code === 'not-zip' ? 'This is not a Word document (.docx).' : e.message); throw e; }
    if (xml == null) throw new GridError('docx-not-docx', 'This is not a Word document (.docx).');
    const body = xml.replace(/<w:instrText\b[\s\S]*?<\/w:instrText>/g, '');
    const textOf = (x) => [...x.matchAll(/<w:t\b[^>]*?(?:\/>|>([\s\S]*?)<\/w:t>)|<w:tab\/>/g)].map((m) => (m[0].startsWith('<w:tab') ? ' ' : decode(m[1] ?? ''))).join('').replace(/\s+/g, ' ').trim();
    const pages = []; let cur = [];
    const flush = () => { if (cur.length) pages.push({ title: `Page ${pages.length + 1}`, lines: cur }); cur = []; };
    // tables and paragraphs in document order
    for (const m of body.matchAll(/<w:tbl\b[\s\S]*?<\/w:tbl>|<w:p\b[\s\S]*?<\/w:p>/g)) {
        const part = m[0];
        if (part.startsWith('<w:tbl')) {
            for (const tr of part.matchAll(/<w:tr\b[\s\S]*?<\/w:tr>/g)) {
                const cells = [...tr[0].matchAll(/<w:tc\b[\s\S]*?<\/w:tc>/g)].map((tc) => textOf(tc[0])).filter(Boolean);
                if (cells.length) cur.push(cells.join(' | '));
            }
        } else {
            if (/<w:br\b[^>]*w:type="page"/.test(part) || /<w:pageBreakBefore\b/.test(part)) flush();
            const t = textOf(part); if (t) cur.push(t);
        }
        if (cur.length >= GRID_LIMITS.wordPageLines) flush();
    }
    flush();
    return shape(pages);
}

// The document's kind by its bytes and name: 'xlsx' | 'docx' | 'csv' | null
export function gridKind(buf, name = '') {
    const zip = buf.length > 4 && buf.readUInt32LE(0) === 0x04034b50;
    if (zip && /\.xlsx$/i.test(name)) return 'xlsx';
    if (zip && /\.docx$/i.test(name)) return 'docx';
    if (!zip && /\.csv$/i.test(name)) return 'csv';
    return null;
}
export const gridPages = (buf, kind) => (kind === 'xlsx' ? workbookPages(buf) : kind === 'docx' ? docxPages(buf) : csvPages(buf));
