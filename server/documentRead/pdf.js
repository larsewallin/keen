// The any-format reader's PDF layer (build PR 3, docs/ws3-any-format-step0-2026-10.md section 1.1): the only file that
// parses a PDF. Text with positions per page (pdf.js, Mozilla, Apache-2.0: the parser Firefox uses) and a PDF of the
// selected pages (pdf-lib, MIT). Customer documents are untrusted (owner, 2026-10-22: both libraries accepted, locked
// down): no script execution or eval (pdf.js's isEvalSupported off, no XFA, no scripting sandbox: a PDF's JavaScript and
// actions are never run; pdf-lib has no script engine), no font loading, no network, a size and page limit, and one time
// limit per document for each step (opening and reading every page together; copying the pages). Versions pinned exactly
// in package.json (docs/backlog.md: keep them updated). Never renders.
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { PDFDocument } from 'pdf-lib';

export const PDF_LIMITS = Object.freeze({ maxBytes: 25 * 1024 * 1024, maxPages: 800, timeoutMs: 60_000 });
export class PdfError extends Error {
    constructor(code, message) { super(message); this.code = code; }
}
// pdf.js's options for an untrusted document (tested in reader.test.js)
export const PDF_OPEN_OPTIONS = Object.freeze({ isEvalSupported: false, enableXfa: false, disableFontFace: true, useSystemFonts: false,
    disableAutoFetch: true, disableStream: true, stopAtErrors: false, verbosity: 0, isOffscreenCanvasSupported: false, isImageDecoderSupported: false });
const withTimeout = (p, ms, what) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new PdfError('pdf-timeout', `${what} took longer than ${ms / 1000} s`)), ms).unref?.())]);

// bytes (Buffer | Uint8Array) -> { pages, text: { [page]: string }, lines: { [page]: string[] }, words: { [page]: [x0, y0, x1, y1, str][] } }
// Page numbers from 1. Coordinates in points from the page's top-left (as the step 0's PyMuPDF words). A word is a
// whitespace-free run of a text item, its x-extent shared out by characters.
export async function pdfPages(bytes, { pages: only = null } = {}) {
    if (!bytes?.length) throw new PdfError('pdf-empty', 'The file is empty');
    if (bytes.length > PDF_LIMITS.maxBytes) throw new PdfError('pdf-too-large', `The file is larger than ${PDF_LIMITS.maxBytes / 1024 / 1024} MB`);
    if (String.fromCharCode(...bytes.subarray(0, 5)) !== '%PDF-') throw new PdfError('pdf-not-pdf', 'The file is not a PDF');
    const t0 = Date.now();
    const task = getDocument({ data: new Uint8Array(bytes), ...PDF_OPEN_OPTIONS });
    let doc;
    try { doc = await withTimeout(task.promise, PDF_LIMITS.timeoutMs, 'Opening the PDF'); }
    catch (e) {
        await task.destroy().catch(() => {});
        if (e instanceof PdfError) throw e;
        throw new PdfError(e?.name === 'PasswordException' ? 'pdf-password' : 'pdf-unreadable', e?.name === 'PasswordException' ? 'The PDF is password-protected' : 'The PDF cannot be read');
    }
    try {
        if (doc.numPages > PDF_LIMITS.maxPages) throw new PdfError('pdf-too-many-pages', `The PDF has more than ${PDF_LIMITS.maxPages} pages`);
        const out = { pages: doc.numPages, text: {}, lines: {}, words: {} };
        for (let n = 1; n <= doc.numPages; n++) {
            if (only && !only.includes(n)) continue;
            if (Date.now() - t0 > PDF_LIMITS.timeoutMs) throw new PdfError('pdf-timeout', `Reading the PDF took longer than ${PDF_LIMITS.timeoutMs / 1000} s`);
            const page = await doc.getPage(n);
            const [, , , height] = page.view;
            const tc = await page.getTextContent({ includeMarkedContent: false, disableNormalization: false });
            const words = [];
            const items = [];
            for (const it of tc.items) {
                if (!it.str?.trim()) continue;
                const x = it.transform[4], yb = it.transform[5], h = Math.abs(it.height || it.transform[3]) || 8;
                const y1 = height - yb, y0 = y1 - h;
                items.push({ x, y0, y1, str: it.str, w: it.width });
                const len = it.str.length || 1;
                for (const m of it.str.matchAll(/\S+/g)) {
                    const a = x + (it.width * m.index) / len, b = x + (it.width * (m.index + m[0].length)) / len;
                    words.push([+a.toFixed(1), +y0.toFixed(1), +b.toFixed(1), +y1.toFixed(1), m[0]]);
                }
            }
            // lines: items on the same baseline (within 2 points), top to bottom, left to right
            items.sort((p, q) => (Math.abs(p.y1 - q.y1) > 2 ? p.y1 - q.y1 : p.x - q.x));
            const lines = [];
            let cur = null;
            for (const it of items) {
                if (cur && Math.abs(it.y1 - cur.y1) <= 2) cur.parts.push(it.str);
                else { cur = { y1: it.y1, parts: [it.str] }; lines.push(cur); }
            }
            out.lines[n] = lines.map((l) => l.parts.join(' ').replace(/\s+/g, ' ').trim());
            out.text[n] = out.lines[n].join('\n');
            out.words[n] = words;
            page.cleanup();
        }
        return out;
    } finally { await task.destroy().catch(() => {}); }
}

// A PDF of the given pages (1-based, in order): what is sent to the model
export async function pdfSubset(bytes, pages) {
    if (!bytes?.length) throw new PdfError('pdf-empty', 'The file is empty');
    if (bytes.length > PDF_LIMITS.maxBytes) throw new PdfError('pdf-too-large', `The file is larger than ${PDF_LIMITS.maxBytes / 1024 / 1024} MB`);
    if (!pages?.length || pages.length > PDF_LIMITS.maxPages) throw new PdfError('pdf-too-many-pages', `Between 1 and ${PDF_LIMITS.maxPages} pages can be copied`);
    const copy = async () => {
        const src = await PDFDocument.load(bytes, { ignoreEncryption: false, updateMetadata: false });
        if (src.getPageCount() > PDF_LIMITS.maxPages) throw new PdfError('pdf-too-many-pages', `The PDF has more than ${PDF_LIMITS.maxPages} pages`);
        const out = await PDFDocument.create({ updateMetadata: false });
        const copied = await out.copyPages(src, pages.map((p) => p - 1));
        for (const p of copied) out.addPage(p);
        return Buffer.from(await out.save({ useObjectStreams: true }));
    };
    return withTimeout(copy(), PDF_LIMITS.timeoutMs, 'Copying the pages');
}

// A scan: most pages carry no text layer (fewer than 40 characters). Its text comes from the transcription call instead
// (server/documentRead/scan.js; owner, 2026-10-22, question 6: the API's own reading, no separate OCR service).
export const SCAN = Object.freeze({ minChars: 40, share: 0.5, maxPages: 40 });
export function isScanned(pdf) {
    const n = pdf.pages || 0;
    if (!n) return false;
    let empty = 0;
    for (let p = 1; p <= n; p++) if (String(pdf.text?.[p] ?? '').replace(/\s/g, '').length < SCAN.minChars) empty++;
    return empty / n >= SCAN.share;
}

// A photo or scanned image (PNG or JPEG) as a one-page PDF, the page the image's size; then read as a scan. HEIC is not
// converted (it needs a native decoder): the user is asked for a JPEG.
export async function imageToPdf(bytes) {
    const png = bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
    const jpg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
    if (!png && !jpg) throw new PdfError('image-type', 'Upload the photo as a JPEG or PNG');
    if (bytes.length > PDF_LIMITS.maxBytes) throw new PdfError('pdf-too-large', `The file is larger than ${PDF_LIMITS.maxBytes / 1024 / 1024} MB`);
    const build = async () => {
        const doc = await PDFDocument.create({ updateMetadata: false });
        let img;
        try { img = png ? await doc.embedPng(bytes) : await doc.embedJpg(bytes); } catch { throw new PdfError('image-unreadable', 'The image cannot be read'); }
        // at most 1,600 points on the longer side (a page the model reads comfortably)
        const k = Math.min(1, 1600 / Math.max(img.width, img.height));
        const page = doc.addPage([img.width * k, img.height * k]);
        page.drawImage(img, { x: 0, y: 0, width: img.width * k, height: img.height * k });
        return Buffer.from(await doc.save());
    };
    return withTimeout(build(), PDF_LIMITS.timeoutMs, 'Converting the photo');
}
