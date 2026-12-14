// The review of a reading (any-format build PR 5; owner's decisions 2026-10-22): the stored proposal (statement_extractions),
// the user's decision on each line and their answers -> the template values the upload adapter scores. Pure.
//  - Every line with a figure or a None needs a decision: confirmed as read, or corrected (a value in dollars, or None /
//    Not provided). Lines the reader could not verify, or flagged by a check, need their own decision; the others can be
//    confirmed together with "Confirm all", where the organisation has it (question 4: the owner's organisation from the
//    start; outside users once wrong-but-verified lines are under 1% out of sample).
//  - The answers: the industry, the statement basis, the years of accounts, deposits, and bankruptcy and going concern,
//    each yes / no / unknown (owner, 2026-10-22). Bankruptcy unknown counts as no filing, with a medium flag (question 7);
//    going concern is prefilled from the auditor's report, unknown when the document has none.
//  - The score comes from the confirmed figures only: nothing here reads the model again.
import { STATUS, LINE } from '../../statements/upload-template.js';

export const UPLOADER_RELATIONSHIPS = Object.freeze({
    company: 'The company itself', accountant: 'Its accountant', supplier: 'A supplier', insurer: 'An insurer or MGA', lender: 'A lender', other: 'Other'
});
export const DOCUMENT_SOURCES = Object.freeze({ company: 'From the company', 'public-filing': 'A public filing', other: 'Other' });
export const TRI = Object.freeze(['yes', 'no', 'unknown']);
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
const dayAfter = (iso) => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); };

export class ReviewError extends Error {
    constructor(code, message, detail = null) { super(message); this.code = code; this.detail = detail; }
}

// who is uploading: { relationship, other?, source } -> the columns of statement_uploads, or a ReviewError
export function uploaderOf(u) {
    const relationship = u?.relationship, source = u?.source;
    if (!Object.hasOwn(UPLOADER_RELATIONSHIPS, relationship ?? '')) throw new ReviewError('uploader', 'Say who is uploading: the company itself, its accountant, a supplier, an insurer or MGA, a lender, or other.');
    const other = relationship === 'other' ? String(u.other ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 200) : null;
    if (relationship === 'other' && !other) throw new ReviewError('uploader', 'Say how you are related to the company.');
    if (!Object.hasOwn(DOCUMENT_SOURCES, source ?? '')) throw new ReviewError('uploader', 'Say where the document came from: the company, a public filing, or other.');
    return { uploader_relationship: relationship, uploader_relationship_other: other, document_source: source };
}

// the lines the user must decide one by one, and the ones "Confirm all" may cover
export function linesToDecide(lines) {
    const all = Object.entries(lines).filter(([, l]) => l.status === 'value' || l.status === 'none');
    return { own: all.filter(([, l]) => l.confirm !== 'bulk').map(([id]) => id), bulk: all.filter(([, l]) => l.confirm === 'bulk').map(([id]) => id) };
}

// extraction: { template, lines } (statement_extractions); decisions: { [lineId]: { confirm: true } | { value, status } };
// answers: the user's; confirmAll: the user chose "Confirm all"; canConfirmAll: the organisation may.
// -> { template, corrections: [{ line, from, to }], confirmed: { own, bulk }, answersRecord }
export function templateFromReview(extraction, { decisions = {}, answers = {}, confirmAll = false, canConfirmAll = false } = {}) {
    const lines = extraction.lines || {};
    const { own, bulk } = linesToDecide(lines);
    if (confirmAll && !canConfirmAll) throw new ReviewError('confirm-all', '"Confirm all" is not available for your organisation yet: confirm each line.');
    const undecided = [...own, ...(confirmAll ? [] : bulk)].filter((id) => !decisions[id]);
    if (undecided.length) throw new ReviewError('unconfirmed', `Confirm or correct ${undecided.length} line${undecided.length === 1 ? '' : 's'} before scoring.`, { lines: undecided });
    const t = structuredClone(extraction.template);
    const corrections = [];
    for (const [id, d] of Object.entries(decisions)) {
        const [column, ...k] = id.split('.'); const key = k.join('.');
        if (!['current', 'prior'].includes(column) || !LINE[key]) throw new ReviewError('line', `Unknown line ${id}.`);
        if (d?.confirm === true) continue;
        const status = d?.status ?? (isNum(d?.value) ? STATUS.value : null);
        if (![STATUS.value, STATUS.none, STATUS.notProvided].includes(status) || (status === STATUS.value && !isNum(d.value))) throw new ReviewError('line', `${LINE[key].label}: enter a figure, or choose None or Not provided.`);
        if (status === STATUS.value && LINE[key].sign !== 'any' && d.value < 0) throw new ReviewError('line', `${LINE[key].label}: enter it as a positive figure.`);
        t[column] ||= {};
        const from = t[column][key] ?? null;
        t[column][key] = { value: status === STATUS.value ? d.value : null, status };
        corrections.push({ line: id, from: from ? { value: from.value, status: from.status } : null, to: { value: t[column][key].value, status } });
    }
    // the answers
    const a = answers || {};
    const tri = (x, what) => { if (!TRI.includes(x)) throw new ReviewError('answer', `Answer ${what} with yes, no or unknown.`); return x; };
    const bankruptcy = tri(a.bankruptcy?.answer, '"Has the company filed for bankruptcy, receivership or an assignment for the benefit of creditors in the last 12 months?"');
    if (bankruptcy === 'yes' && !isDate(a.bankruptcy.date)) throw new ReviewError('answer', 'Give the date of the bankruptcy filing.');
    const gcRead = extraction.template?.answers?.goingConcern;
    const goingConcern = tri(a.goingConcern?.answer ?? (gcRead?.unknown ? 'unknown' : gcRead?.stated ? 'yes' : gcRead ? 'no' : undefined), '"Does the auditor\'s report state substantial doubt about the company\'s ability to continue as a going concern?"');
    const fye = t.answers?.fiscalYearEnd, pye = t.answers?.priorYearEnd;
    t.answers = {
        ...t.answers,
        industry: a.industry, basis: a.basis, takesDeposits: a.takesDeposits,
        ...(Number.isInteger(a.yearsOfAccounts) ? { yearsOfAccounts: a.yearsOfAccounts } : {}), ...(Number.isInteger(a.yearFounded) ? { yearFounded: a.yearFounded } : {}),
        ...(a.companyName ? { companyName: String(a.companyName).trim().slice(0, 200) } : {}),
        ...(a.unitsConfirmed === true ? { unitsConfirmed: true } : {}),
        fiscalYearStart: t.answers?.fiscalYearStart ?? (isDate(pye) ? dayAfter(pye) : null),
        // the document has no cash-flow question (step 0, section 3): a missing statement leaves its lines not provided
        hasCashFlowStatement: true,
        // question 7: unknown counts as no filing (a medium flag on the score)
        bankruptcy: bankruptcy === 'yes' ? { filed: true, date: a.bankruptcy.date } : { filed: false, ...(bankruptcy === 'unknown' ? { unknown: true } : {}) },
        goingConcern: { stated: goingConcern === 'yes', ...(goingConcern === 'unknown' ? { unknown: true } : {}) }
    };
    if (!isDate(fye)) throw new ReviewError('answer', 'The fiscal year-end was not read: enter it.');
    const answersRecord = {
        bankruptcy: { answer: bankruptcy, source: 'user', ...(bankruptcy === 'yes' ? { date: a.bankruptcy.date } : {}) },
        goingConcern: { answer: goingConcern, source: a.goingConcern?.answer ? 'user' : 'auditor-report' }
    };
    return { template: t, corrections, confirmed: { own: own.length, bulk: confirmAll ? bulk.filter((id) => !decisions[id]).length : 0 }, answersRecord };
}
