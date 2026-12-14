// Scans (any-format build PR 6; owner, 2026-10-22, questions 3 and 6): a document without a text layer is sent whole (at
// most SCAN.maxPages pages; page selection needs text), read twice (lines where the two readings differ need their own
// confirmation), and the pages the readings cite are transcribed by a second, lighter call: the transcription is the text
// layer the server's verification checks each cited figure against. No separate OCR service. Pure except the calls,
// which go through Keen's AI usage module.
export const TRANSCRIBE = Object.freeze({ effort: 'low', maxTokens: 32000, promptVersion: 'transcribe-1' });
export const TRANSCRIBE_PROMPT = `You transcribe scanned pages of financial statements exactly as printed, for checking figures against the page.
For each page, give every printed line from top to bottom as one string: the label, then each figure in its column order, with the
figures exactly as printed (keep parentheses, commas, decimals and dashes). Include headings, column headings and the units line
(for example "(in thousands)"). Do not correct, total or interpret anything. Answer with the JSON object only.`;
export const TRANSCRIBE_SCHEMA = { type: 'object', additionalProperties: false, properties: {
    pages: { type: 'array', items: { type: 'object', additionalProperties: false, properties: { page: { type: 'integer' }, lines: { type: 'array', items: { type: 'string' } } }, required: ['page', 'lines'] } }
}, required: ['pages'] };

// a transcription -> the shape of pdfPages(): text, lines, and words on synthetic positions (one row per line, 10 points
// apart; words 10 points apart), so the verification's "on the same line" test reads the transcribed lines
export function pagesFromTranscription(transcription, totalPages) {
    const out = { pages: totalPages, text: {}, lines: {}, words: {}, transcribed: true };
    for (const p of transcription.pages || []) {
        if (!Number.isInteger(p.page) || p.page < 1 || p.page > totalPages) continue;
        const lines = (p.lines || []).map((l) => String(l).replace(/\s+/g, ' ').trim()).filter(Boolean);
        out.lines[p.page] = lines;
        out.text[p.page] = lines.join('\n');
        out.words[p.page] = lines.flatMap((l, i) => l.split(' ').map((w, j) => [j * 10, i * 10, j * 10 + 8, i * 10 + 8, w]));
    }
    return out;
}
