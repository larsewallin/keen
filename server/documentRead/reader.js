// The any-format reader, text PDFs (build PR 3; docs/ws3-any-format-step0-2026-10.md section 1; owner, 2026-10-22):
// a PDF -> its pages' text with positions -> the statement, auditor and note pages -> one AI call through Keen's AI
// usage module (server/ai.js) -> every line with its cited printed figures -> amounts rebuilt from the printed strings ->
// each part verified on its page -> the reading guide's checks -> a second reading of the lines a failed total names
// (question 3), and a pass over the note pages a reading asks for -> a proposal: template values for the upload adapter
// (statements/upload-adapter.js) and, per line, its sources, verification and flags for the review screen.
// The AI only proposes: nothing here scores, and the score is computed from the figures the user confirms. Behind
// FILE_PDF_READ (server/uploads.js); no database here (the readings are stored by the migration's PR).
import { pdfPages, pdfSubset, PdfError, isScanned, SCAN } from './pdf.js';
import { TRANSCRIBE, TRANSCRIBE_PROMPT, TRANSCRIBE_SCHEMA, pagesFromTranscription } from './scan.js';
import { selectPages, notePagesFor } from './select.js';
import { READER, SYSTEM_PROMPT, OUTPUT_SCHEMA, ASKED_CURRENT, ASKED_PRIOR, userContent, userTextContent, guideOf } from './prompt.js';
import { lineDollars, slackOf } from './amounts.js';
import { verifyPart } from './verify.js';
import { TEMPLATE_VERSION, TEMPLATE_LINES, LINE, STATUS } from '../../statements/upload-template.js';

export class ReaderError extends Error {
    constructor(code, message) { super(message); this.code = code; }
}
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const days = (a, b) => Math.abs((Date.parse(a) - Date.parse(b)) / 864e5);
const STD_PARTS = ['balance.shortTermBorrowings', 'balance.currentPortionOfLongTermDebt', 'balance.currentFinanceLeaseLiabilities'];
// "if printed" lines and the check lines: not returned means None (Keen computes the line, or the check has nothing to add)
const NONE_IF_ABSENT = new Set([...TEMPLATE_LINES.filter((l) => l.computed || !l.scored).map((l) => l.key), 'balance.shortTermDebt', 'balance.totalDebt']);
// Question 2 (owner, 2026-10-22): a debt part the document does not show is None, with a flag
const NOT_SHOWN_IS_NONE = new Set(STD_PARTS);

function parseAnswer(res) {
    if (res.stop_reason === 'refusal') throw new ReaderError('refusal', 'The reader declined this document');
    if (res.stop_reason === 'max_tokens') throw new ReaderError('cut-off', 'The reading was cut off');
    const text = (res.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('');
    try { return JSON.parse(text); } catch { throw new ReaderError('unreadable', 'The reading was not the JSON asked for'); }
}

// the printed line a cited amount sits on (shown beside the figure in the review), or null
function contextOf(part, pdf) {
    const t = String(part.printed ?? '').replace(/[()$\s]/g, '');
    if (!t) return null;
    const line = (pdf.lines?.[part.page] || []).find((l) => l.replace(/[()$\s]/g, '').includes(t));
    return line ? line.slice(0, 240) : null;
}
// one reading -> lines keyed `${column}.${key}`: { key, column, status, parts, value, verified, flags }
function linesOf(output, pdf, dates) {
    const out = {};
    for (const l of output.lines || []) {
        if (!LINE[l.key] || !['current', 'prior'].includes(l.column)) continue;
        if (l.column === 'prior' && !ASKED_PRIOR.includes(l.key)) continue;
        const id = `${l.column}.${l.key}`;
        const flags = [];
        let status = l.status, value = null;
        const parts = (l.parts || []).map((p) => ({ ...p, ...verifyPart(p, pdf), context: contextOf(p, pdf) }));
        if (status === 'value') {
            value = parts.length ? lineDollars(parts, LINE[l.key].sign) : NaN;
            if (!isNum(value)) { status = 'notProvided'; value = null; flags.push('unreadable-amount'); }
        }
        if (status === 'value') {
            if (!parts.every((p) => p.ok)) flags.push('unverified');
            const cite = guideOf(l.key)?.citeAs;
            if (cite?.length && !parts.some((p) => cite.some((w) => String(p.label).toLowerCase().includes(w)))) flags.push('not-cited-by-name');
            const want = dates[l.column];
            if (want && parts.some((p) => !/^\d{4}-\d{2}-\d{2}$/.test(String(p.periodEnd)) || days(p.periodEnd, want) > 7)) flags.push('other-period');
            if (new Set(parts.map((p) => p.units)).size > 1) flags.push('mixed-units');
        }
        if (status === 'notProvided' && NOT_SHOWN_IS_NONE.has(l.key)) { status = 'none'; flags.push('not-shown'); }
        out[id] = { key: l.key, column: l.column, status, parts, value, verified: status === 'value' && parts.every((p) => p.ok), flags };
    }
    return out;
}

// The totals the cited lines must fit (the reading guide's checks, section 1.6): each failure names its lines
export function totalChecks(lines) {
    const v = (col, k) => (lines[`${col}.${k}`]?.status === 'value' ? lines[`${col}.${k}`].value : lines[`${col}.${k}`]?.status === 'none' ? 0 : null);
    const sl = (col, ks) => ks.reduce((a, k) => a + (lines[`${col}.${k}`]?.parts?.length ? slackOf(lines[`${col}.${k}`].parts) : 0), 0) + 1;
    const fails = [];
    for (const col of ['current', 'prior']) {
        const ca = v(col, 'balance.totalCurrentAssets'), ta = v(col, 'balance.totalAssets'), cl = v(col, 'balance.totalCurrentLiabilities'), tle = v(col, 'balance.totalLiabilitiesAndEquity');
        const cash = v(col, 'balance.cashAndShortTermInvestments') ?? ((v(col, 'balance.cashAndCashEquivalents') ?? 0) + (v(col, 'balance.shortTermInvestments') ?? 0));
        const caParts = ['balance.netReceivables', 'balance.inventory'].map((k) => v(col, k) ?? 0).reduce((a, b) => a + b, cash);
        const caKeys = ['balance.cashAndCashEquivalents', 'balance.shortTermInvestments', 'balance.cashAndShortTermInvestments', 'balance.netReceivables', 'balance.inventory'];
        if (isNum(ca) && caParts > ca + sl(col, [...caKeys, 'balance.totalCurrentAssets'])) fails.push({ id: `${col}.current-assets`, column: col, lines: [...caKeys, 'balance.totalCurrentAssets'], message: 'Cash, short-term investments, receivables and inventory add up to more than total current assets.' });
        if (isNum(ca) && isNum(ta) && ca > ta + sl(col, ['balance.totalCurrentAssets', 'balance.totalAssets'])) fails.push({ id: `${col}.total-assets`, column: col, lines: ['balance.totalCurrentAssets', 'balance.totalAssets'], message: 'Total current assets are more than total assets.' });
        const std = v(col, 'balance.shortTermDebt') ?? STD_PARTS.reduce((a, k) => a + (v(col, k) ?? 0), 0);
        const clKeys = ['balance.accountPayables', 'balance.shortTermDebt', ...STD_PARTS, 'balance.operatingLeaseLiabilitiesCurrent'];
        const clParts = (v(col, 'balance.accountPayables') ?? 0) + std + (v(col, 'balance.operatingLeaseLiabilitiesCurrent') ?? 0);
        if (isNum(cl) && clParts > cl + sl(col, [...clKeys, 'balance.totalCurrentLiabilities'])) fails.push({ id: `${col}.current-liabilities`, column: col, lines: [...clKeys, 'balance.totalCurrentLiabilities'], message: 'Trade payables, short-term debt and current operating leases add up to more than total current liabilities.' });
        if (isNum(tle) && isNum(ta) && Math.abs(tle - ta) > sl(col, ['balance.totalLiabilitiesAndEquity', 'balance.totalAssets'])) fails.push({ id: `${col}.liabilities-and-equity`, column: col, lines: ['balance.totalLiabilitiesAndEquity', 'balance.totalAssets'], message: 'Total liabilities and equity differ from total assets.' });
    }
    return fails;
}

// lines -> template values (statements/upload-template.js), in dollars; the answers the document gives
export function templateOf(output, lines) {
    const current = {}, prior = {};
    for (const key of ASKED_CURRENT) {
        const l = lines[`current.${key}`];
        current[key] = l ? { value: l.status === 'value' ? l.value : null, status: l.status === 'value' ? STATUS.value : l.status === 'none' ? STATUS.none : STATUS.notProvided }
            : { value: null, status: NONE_IF_ABSENT.has(key) ? STATUS.none : STATUS.notProvided };
    }
    for (const key of ASKED_PRIOR) {
        const l = lines[`prior.${key}`];
        if (l && !STD_PARTS.includes(key)) prior[key] = { value: l.status === 'value' ? l.value : null, status: l.status === 'value' ? STATUS.value : l.status === 'none' ? STATUS.none : STATUS.notProvided };
    }
    // the prior column takes short-term debt as one line: its parts added as the current column's rule adds them (a part
    // not provided leaves it not provided; parts all None leave it None)
    const pp = STD_PARTS.map((k) => lines[`prior.${k}`]);
    if (prior['balance.shortTermDebt']?.status !== STATUS.value && pp.some((x) => x?.status === 'value')) {
        prior['balance.shortTermDebt'] = pp.some((x) => x?.status === 'notProvided') ? { value: null, status: STATUS.notProvided }
            : { value: pp.reduce((a, x) => a + (x?.status === 'value' ? x.value : 0), 0), status: STATUS.value };
    }
    const iso = (d) => (/^\d{4}-\d{2}-\d{2}$/.test(String(d)) ? d : null);
    return {
        version: TEMPLATE_VERSION,
        answers: {
            companyName: output.companyName || null, fiscalYearEnd: iso(output.fiscalYearEnd), priorYearEnd: iso(output.priorYearEnd),
            framework: /\bu\.?\s?s\.?\s?gaap\b|generally accepted accounting principles in the united states/i.test(output.framework || '') ? 'US GAAP' : output.framework || null,
            currency: /^(usd|us\$|\$|u\.?s\.? dollars?)$/i.test(String(output.currency || '').trim()) ? 'USD' : output.currency || null, units: 'dollars',
            // going concern from the auditor's report (owner, 2026-10-22): unknown when no report was read
            goingConcern: output.goingConcernDoubt === 'unknown' ? { stated: null, unknown: true } : { stated: output.goingConcernDoubt === 'yes', source: 'auditor-report' }
        },
        current, prior: Object.keys(prior).length ? prior : {}, earlierYears: []
    };
}

const confirmOf = (l) => ((l.status === 'value' && l.verified && !l.flags.length) || (l.status === 'none' && !l.flags.length) ? 'bulk' : 'line');

// readPdf({ bytes, ai, ctx, documentId, counts }) -> { proposal, template, selection, calls, usage }
//   ai: server/ai.js createAi(); ctx: the signed-in user's; documentId: the upload's id (the monthly cap)
export async function readPdf({ bytes, ai, ctx, documentId, counts = true }) {
    if (!ai?.on) throw new ReaderError('ai-off', 'AI is switched off');
    let pdf;
    try { pdf = await pdfPages(bytes); } catch (e) { throw e instanceof PdfError ? new ReaderError(e.code, e.message) : e; }
    const scanned = isScanned(pdf);
    if (scanned && pdf.pages > SCAN.maxPages) throw new ReaderError('scan-too-long', `This looks like a scan of ${pdf.pages} pages. Upload only the statement pages and the auditor's report (at most ${SCAN.maxPages} pages).`);
    // a scan has no text to select pages by: every page is sent
    const selection = scanned ? { selected: [...Array(pdf.pages).keys()].map((i) => i + 1), statements: [...Array(pdf.pages).keys()].map((i) => i + 1), notes: [], auditor: [], scanned: true } : selectPages(pdf);
    if (!selection.statements.length) throw new ReaderError('no-statements', 'No financial statements were found in this PDF.');
    const calls = [];
    const ask = async (pages, { counts, only = null, why = null }) => {
        const sub = await pdfSubset(bytes, pages);
        const res = await ai.call(ctx, { purpose: 'document-read', stream: true, document: { id: documentId, counts }, params: {
            max_tokens: READER.maxTokens, system: SYSTEM_PROMPT,
            output_config: { effort: READER.effort, format: { type: 'json_schema', schema: OUTPUT_SCHEMA } },
            messages: [{ role: 'user', content: userContent({ pdfBase64: sub.toString('base64'), pages, totalPages: pdf.pages, only, why }) }]
        } });
        calls.push({ pages, only: only?.length ?? null, model: res.model, usage: res.usage, stop: res.stop_reason });
        return parseAnswer(res);
    };
    if (scanned) return readScan({ bytes, ai, ctx, documentId, counts, pdf, selection, ask, calls });
    return readText({ pdf, selection, ask, calls, ai, counts });
}

// A workbook in any layout, a CSV or a Word document (build PR 7): doc is server/documentRead/grid.js gridPages(); every
// page is sent when there are at most SELECTION.maxPages, else the selection; then as a text PDF
export async function readGrid({ doc, kind, ai, ctx, documentId, counts = true }) {
    if (!ai?.on) throw new ReaderError('ai-off', 'AI is switched off');
    const all = [...Array(doc.pages).keys()].map((i) => i + 1);
    const selection = doc.pages <= 40 ? { selected: all, statements: all, notes: [], auditor: [], kind } : { ...selectPages(doc), kind };
    if (!selection.selected.length) throw new ReaderError('no-statements', 'No financial statements were found in this document.');
    const calls = [];
    const ask = async (pages, { counts, only = null, why = null }) => {
        const res = await ai.call(ctx, { purpose: 'document-read', stream: true, document: { id: documentId, counts }, params: {
            max_tokens: READER.maxTokens, system: SYSTEM_PROMPT,
            output_config: { effort: READER.effort, format: { type: 'json_schema', schema: OUTPUT_SCHEMA } },
            messages: [{ role: 'user', content: userTextContent({ doc, pages, kind, only, why }) }]
        } });
        calls.push({ pages, only: only?.length ?? null, model: res.model, usage: res.usage, stop: res.stop_reason });
        return parseAnswer(res);
    };
    const r = await readText({ pdf: doc, selection, ask, calls, ai, counts });
    return { ...r, pageText: doc.lines };
}

// A document with a text layer (a text PDF, a workbook, a CSV, a Word document): the selected pages read once, the notes
// pass, the second reading on a failed total. ask(pages, { counts, only, why }) sends the pages in the document's own form.
async function readText({ pdf, selection, ask, calls, ai, counts }) {
    const first = await ask(selection.selected, { counts });   // a reading again of the same document does not count
    const dates = { current: first.fiscalYearEnd, prior: first.priorYearEnd };
    const lines = linesOf(first, pdf, dates);

    // the note pages the reading asks for (lines it marked not provided, naming a note it was not given)
    const wanted = (first.notesWanted || []).filter((w) => lines[`${w.column}.${w.key}`]?.status !== 'value');
    const notePages = wanted.length ? notePagesFor(pdf, wanted.map((w) => w.note), selection.selected, { after: selection.statements[0] ?? 0 }) : [];
    let notesPass = null;
    if (notePages.length) {
        const second = await ask(notePages, { counts: false, only: wanted.map(({ key, column }) => ({ key, column })), why: 'These pages are the notes the first reading asked for.' });
        const got = linesOf(second, pdf, dates);
        const filled = [];
        for (const w of wanted) { const id = `${w.column}.${w.key}`; if (got[id]?.status === 'value') { lines[id] = { ...got[id], flags: [...got[id].flags, 'from-notes'] }; filled.push(id); } }
        notesPass = { pages: notePages, asked: wanted.length, filled };
    }

    // a total that fails: one second reading of its lines (question 3); lines where the readings disagree need confirmation
    let fails = totalChecks(lines), secondReading = null;
    if (fails.length) {
        const only = [...new Map(fails.flatMap((f) => f.lines.map((k) => [`${f.column}.${k}`, { key: k, column: f.column }]))).values()];
        const again = await ask(selection.selected, { counts: false, only, why: `A check failed: ${fails.map((f) => f.message).join(' ')} Read these lines again from the primary statements.` });
        const got = linesOf(again, pdf, dates);
        const disagree = [];
        for (const { key, column } of only) {
            const id = `${column}.${key}`, a = lines[id], b = got[id];
            if (!b) continue;
            const same = a && a.status === b.status && (a.status !== 'value' || Math.abs(a.value - b.value) <= slackOf([...a.parts, ...b.parts]));
            if (!same) { disagree.push(id); lines[id] = { ...(b.status === 'value' && b.verified ? b : a ?? b), flags: [...new Set([...(a?.flags || []), ...(b.flags || []), 'readings-disagree'])] }; }
        }
        fails = totalChecks(lines);
        secondReading = { lines: only.length, disagree };
    }
    for (const f of fails) for (const k of f.lines) { const l = lines[`${f.column}.${k}`]; if (l && !l.flags.includes('total-fails')) l.flags.push('total-fails'); }
    for (const l of Object.values(lines)) l.confirm = confirmOf(l);

    const template = templateOf(first, lines);
    const usage = calls.reduce((a, c) => ({ input_tokens: a.input_tokens + (c.usage?.input_tokens ?? 0), output_tokens: a.output_tokens + (c.usage?.output_tokens ?? 0) }), { input_tokens: 0, output_tokens: 0 });
    return {
        proposal: { promptVersion: READER.promptVersion, model: calls[0]?.model ?? ai.model, lines, totals: fails, notesPass, secondReading, goingConcern: first.goingConcernDoubt },
        template, selection: { pages: pdf.pages, ...selection }, calls: calls.length, usage
    };
}


// A scan (questions 3 and 6): two readings of every page (in parallel), the cited pages transcribed by a lighter call,
// each part verified on the transcription; a line where the two readings differ is flagged for its own confirmation
async function readScan({ bytes, ai, ctx, documentId, counts, pdf, selection, ask, calls }) {
    const [first, second] = await Promise.all([ask(selection.selected, { counts }), ask(selection.selected, { counts: false })]);
    const cited = [...new Set([first, second].flatMap((o) => (o.lines || []).flatMap((l) => (l.parts || []).map((p) => p.page))))].filter((n) => Number.isInteger(n) && n >= 1 && n <= pdf.pages).sort((a, b) => a - b);
    let text = { pages: pdf.pages, text: {}, lines: {}, words: {}, transcribed: true };
    if (cited.length) {
        const sub = await pdfSubset(bytes, cited);
        const res = await ai.call(ctx, { purpose: 'document-read', stream: true, document: { id: documentId, counts: false }, params: {
            max_tokens: TRANSCRIBE.maxTokens, system: TRANSCRIBE_PROMPT,
            output_config: { effort: TRANSCRIBE.effort, format: { type: 'json_schema', schema: TRANSCRIBE_SCHEMA } },
            messages: [{ role: 'user', content: [
                { type: 'text', text: `The attached PDF holds report pages ${cited.join(', ')}: its page 1 is report page ${cited[0]}${cited.slice(1).map((p, i) => `, page ${i + 2} is report page ${p}`).join('')}. Transcribe each, numbered by report page.` },
                { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: sub.toString('base64') } }] }]
        } });
        calls.push({ pages: cited, transcription: true, model: res.model, usage: res.usage, stop: res.stop_reason });
        text = pagesFromTranscription(parseAnswer(res), pdf.pages);
    }
    const dates = { current: first.fiscalYearEnd, prior: first.priorYearEnd };
    const a = linesOf(first, text, dates), b = linesOf(second, text, dates);
    const lines = {}, disagree = [];
    for (const id of new Set([...Object.keys(a), ...Object.keys(b)])) {
        const x = a[id], y = b[id];
        const same = x && y && x.status === y.status && (x.status !== 'value' || Math.abs(x.value - y.value) <= slackOf([...x.parts, ...y.parts]));
        if (same) { lines[id] = x; continue; }
        disagree.push(id);
        const keep = x?.status === 'value' && x.verified ? x : y?.status === 'value' && y.verified ? y : x ?? y;
        lines[id] = { ...keep, flags: [...new Set([...(x?.flags || []), ...(y?.flags || []), 'readings-disagree'])] };
    }
    const fails = totalChecks(lines);
    for (const f of fails) for (const k of f.lines) { const l = lines[`${f.column}.${k}`]; if (l && !l.flags.includes('total-fails')) l.flags.push('total-fails'); }
    for (const l of Object.values(lines)) l.confirm = confirmOf(l);
    const usage = calls.reduce((u, c) => ({ input_tokens: u.input_tokens + (c.usage?.input_tokens ?? 0), output_tokens: u.output_tokens + (c.usage?.output_tokens ?? 0) }), { input_tokens: 0, output_tokens: 0 });
    return {
        proposal: { promptVersion: READER.promptVersion, transcribeVersion: TRANSCRIBE.promptVersion, model: calls[0]?.model ?? ai.model, lines, totals: fails, notesPass: null, secondReading: { lines: Object.keys(lines).length, disagree, scan: true }, goingConcern: first.goingConcernDoubt },
        template: templateOf(first, lines), selection: { pages: pdf.pages, ...selection }, calls: calls.length, usage, pageText: text.lines
    };
}
