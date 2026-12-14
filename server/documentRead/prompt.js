// The reader's instructions and answer shape (build PR 3): built from the reading guide (statements/reading-guide.js),
// so a definition changes in one place. A change to the instructions is a new promptVersion; a reading keeps its own.
import { GENERAL, LINES, GUIDE } from '../../statements/reading-guide.js';
import { TEMPLATE_LINES, PRIOR_BALANCE_KEYS, CHECK_KEYS, HISTORY_KEYS } from '../../statements/upload-template.js';

export const READER = Object.freeze({
    promptVersion: 'reader-1',
    effort: 'high',
    maxTokens: 32000
});
// the lines asked for: every template line; the prior column: the prior year-end's balance-sheet lines, the check lines,
// the history lines, and income before tax and interest expense (the prior year's operating income approximation)
export const ASKED_CURRENT = Object.freeze(TEMPLATE_LINES.map((l) => l.key));
export const ASKED_PRIOR = Object.freeze([...new Set([...PRIOR_BALANCE_KEYS, ...CHECK_KEYS, ...Object.values(HISTORY_KEYS), 'income.incomeBeforeTax', 'income.interestExpense',
    'balance.shortTermBorrowings', 'balance.currentPortionOfLongTermDebt', 'balance.currentFinanceLeaseLiabilities', 'balance.operatingLeaseLiabilities', 'balance.operatingLeaseLiabilitiesCurrent'])]);

const lineText = (d) => `${d.line}: ${d.definition}${d.includes.length ? ` Includes: ${d.includes.join('; ')}.` : ''}${d.excludes.length ? ` Excludes: ${d.excludes.join('; ')}.` : ''}${d.where !== 'face' ? ` Where: ${d.where}.` : ''}`;
export const SYSTEM_PROMPT = `You read a company's annual financial statements and fill Keen's standard lines, following Keen's reading guide.

Rules:
${GENERAL.map((g) => `- ${g}`).join('\n')}
- Also report: the company's name, the fiscal year-end and prior year-end dates (YYYY-MM-DD), the framework (US GAAP or other), the currency, and whether the auditor's report states substantial doubt about the company's ability to continue as a going concern ("yes", "no", or "unknown" if no auditor's report is in the pages).
- When a line's figure is in a note you were not given (the statements refer to it), mark the line "notProvided" and name the note's title in notesWanted.
Answer with the JSON object only.

Keen's lines (current column: the latest fiscal year, balance-sheet lines at its year-end):
${LINES.map(lineText).join('\n')}

Prior column: ${ASKED_PRIOR.join(', ')}, at the prior year-end or for the prior fiscal year, whenever the statements print them.`;

const PART = { type: 'object', additionalProperties: false, properties: {
    page: { type: 'integer' }, label: { type: 'string' }, printed: { type: 'string' },
    units: { type: 'string', enum: ['dollars', 'thousands', 'millions', 'billions'] }, periodEnd: { type: 'string' }, sign: { type: 'integer', enum: [1, -1] } },
    required: ['page', 'label', 'printed', 'units', 'periodEnd', 'sign'] };
export const OUTPUT_SCHEMA = { type: 'object', additionalProperties: false, properties: {
    companyName: { type: 'string' }, fiscalYearEnd: { type: 'string' }, priorYearEnd: { type: 'string' }, framework: { type: 'string' }, currency: { type: 'string' },
    goingConcernDoubt: { type: 'string', enum: ['yes', 'no', 'unknown'] },
    lines: { type: 'array', items: { type: 'object', additionalProperties: false, properties: {
        key: { type: 'string' }, column: { type: 'string', enum: ['current', 'prior'] }, status: { type: 'string', enum: ['value', 'none', 'notProvided'] }, parts: { type: 'array', items: PART } },
        required: ['key', 'column', 'status', 'parts'] } },
    notesWanted: { type: 'array', items: { type: 'object', additionalProperties: false, properties: { key: { type: 'string' }, column: { type: 'string', enum: ['current', 'prior'] }, note: { type: 'string' } }, required: ['key', 'column', 'note'] } }
}, required: ['companyName', 'fiscalYearEnd', 'priorYearEnd', 'framework', 'currency', 'goingConcernDoubt', 'lines', 'notesWanted'] };

// the user message: which report pages the attached PDF holds; a second pass names its lines
export function userContent({ pdfBase64, pages, totalPages, only = null, why = null }) {
    return [
        { type: 'text', text: `The attached PDF holds pages ${pages.join(', ')} of the company's annual report (${totalPages} pages): its page 1 is report page ${pages[0]}${pages.slice(1).map((p, i) => `, page ${i + 2} is report page ${p}`).join('')}. Cite the report page numbers.` },
        { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: pdfBase64 } },
        { type: 'text', text: only ? `Fill only these lines: ${only.map((x) => `${x.key} (${x.column})`).join(', ')}.${why ? ` ${why}` : ''}` : 'Fill every line for both columns.' }
    ];
}
export const guideOf = (key) => GUIDE[key] ?? null;

// a workbook, CSV or Word document sent as text (build PR 7): each page as its lines, cells with their addresses
const KIND_TEXT = { xlsx: 'an Excel workbook (each page is one sheet; each line one row, every cell with its address)', csv: 'a CSV file (each line one row, every cell with its address)', docx: 'a Word document (paragraphs, and table rows with their cells separated by " | ")' };
export function userTextContent({ doc, pages, kind, only = null, why = null }) {
    return [
        { type: 'text', text: `The document is ${KIND_TEXT[kind] ?? 'a text document'}, given as pages ${pages.join(', ')} of ${doc.pages}. Cite these page numbers, and the printed value exactly as it appears in the cell or text (a cell's value may be unformatted: cite it as given, with the units the sheet or document states; dollars when none is stated).` },
        ...pages.map((n) => ({ type: 'text', text: `=== Page ${n}${doc.titles?.[n - 1] ? ` (${doc.titles[n - 1]})` : ''} ===\n${(doc.lines[n] || []).join('\n')}` })),
        { type: 'text', text: only ? `Fill only these lines: ${only.map((x) => `${x.key} (${x.column})`).join(', ')}.${why ? ` ${why}` : ''}` : 'Fill every line for both columns.' }
    ];
}
