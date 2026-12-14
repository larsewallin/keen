// The Excel template's layout (Workstream 3 release 1, PR 2; owner 2026-10-21: values are read by fixed cell addresses):
// which sheet and cell holds each question and each line, the dropdown labels, and the reading of cells (as the server's
// workbook reader returns them, server/xlsxRead.js) into template values (statements/upload-template.js). Used by the
// generator (scripts/upload-template-build.mjs, ExcelJS, devDependency only) and by the server's reader; the drift test
// (scripts/upload-template.test.mjs) holds the committed file to this layout. Pure: no network, no clock, no file access.
import { TEMPLATE_VERSION, TEMPLATE_LINES, STATUS, PRIOR_BALANCE_KEYS, HISTORY_KEYS, CHECK_KEYS, LINE, LEASE_KEYS } from './upload-template.js';
import { INDUSTRY_CHOICES } from './sic.js';

export const TEMPLATE_FILE = 'templates/keen-upload-template-2.xlsx';
export const SHEETS = Object.freeze({ start: 'Start here', company: 'Company', income: 'Income statement', balance: 'Balance sheet', cashFlow: 'Cash-flow statement', fixedAssets: 'Fixed assets', earlier: 'Earlier years', checks: 'Checks', lists: 'Lists' });
// the version marker: a template is recognised by this cell, never by its file name
export const VERSION_CELL = Object.freeze({ sheet: SHEETS.start, cell: 'B2', value: TEMPLATE_VERSION });

// dropdown labels -> values
export const STATUS_LABELS = Object.freeze({ [STATUS.value]: 'As printed', [STATUS.derived]: 'Derived', [STATUS.approximate]: 'Approximate', [STATUS.none]: 'None', [STATUS.notProvided]: 'Not provided' });
export const UNIT_LABELS = Object.freeze({ dollars: 'Dollars', thousands: 'Thousands', millions: 'Millions' });
export const BASIS_LABELS = Object.freeze({ audited: 'Audited', reviewed: 'Reviewed', compiled: 'Compiled', management: 'Management accounts' });
export const FRAMEWORK_LABELS = Object.freeze({ 'US GAAP': 'US GAAP', 'tax basis': 'Tax basis', 'cash basis': 'Cash basis', IFRS: 'IFRS', other: 'Other' });
export const CURRENCY_LABELS = Object.freeze({ USD: 'USD', other: 'Other' });
export const YES_NO = Object.freeze({ yes: 'Yes', no: 'No' });

// The Company sheet: one question per row, the answer in column C (column A holds the key, hidden)
export const ANSWER_COL = 'C';
export const QUESTIONS = Object.freeze([
    { key: 'companyName', label: 'Company name', kind: 'text' },
    { key: 'industry', label: 'Industry (choose from the list)', kind: 'list', list: 'industry' },
    { key: 'sic', label: 'Or the 4-digit SIC code, if you know it (used instead of the list)', kind: 'text' },
    { key: 'framework', label: 'Accounting framework', kind: 'list', options: FRAMEWORK_LABELS },
    { key: 'currency', label: 'Currency of the statements', kind: 'list', options: CURRENCY_LABELS },
    { key: 'units', label: 'Units of every figure in this workbook', kind: 'list', options: UNIT_LABELS },
    { key: 'basis', label: 'Statement basis', kind: 'list', options: BASIS_LABELS },
    { key: 'fiscalYearStart', label: 'First day of the fiscal year', kind: 'date' },
    { key: 'fiscalYearEnd', label: 'Last day of the fiscal year (the balance-sheet date)', kind: 'date' },
    { key: 'fiscalYear', label: 'Fiscal year, as the statements label it (optional)', kind: 'integer' },
    { key: 'priorYearEnd', label: 'Prior year-end (the date of the prior-year column)', kind: 'date' },
    { key: 'hasCashFlowStatement', label: 'Does the company have a cash-flow statement?', kind: 'yesno' },
    { key: 'yearsOfAccounts', label: 'How many years of annual accounts does the company have?', kind: 'integer' },
    { key: 'yearFounded', label: 'Or the year the company was founded', kind: 'integer' },
    { key: 'takesDeposits', label: 'Does the company take deposits (a bank, savings institution or credit union)?', kind: 'yesno' },
    { key: 'bankruptcyFiled', label: 'Has the company filed for bankruptcy, receivership or an assignment for the benefit of creditors in the last 12 months?', kind: 'yesno' },
    { key: 'bankruptcyDate', label: 'If yes, the date of the filing', kind: 'date' },
    { key: 'goingConcern', label: "Do the statements or the auditor's report state substantial doubt about the company's ability to continue as a going concern?", kind: 'yesno' }
].map((q, k) => Object.freeze({ ...q, row: 5 + k, cell: `${ANSWER_COL}${5 + k}` })));

// The statement sheets: column A the line key (hidden), B the line, C the current year, D its status, E the prior year,
// F its status. A line has prior cells only where the prior year is read (the prior year-end's balance sheet and net
// fixed assets, the balance check's lines, and the profit ceilings' history lines).
export const COLS = Object.freeze({ key: 'A', label: 'B', value: 'C', status: 'D', priorValue: 'E', priorStatus: 'F' });
export const FIRST_ROW = 5;
const SHEET_OF = { income: SHEETS.income, balance: SHEETS.balance, cashFlow: SHEETS.cashFlow, fixedAssets: SHEETS.fixedAssets, bank: SHEETS.balance };
// the operating lease lines have prior cells from version 2 on (optional), whether or not canonical.js lists them yet
const PRIOR_KEYS = new Set([...PRIOR_BALANCE_KEYS, ...CHECK_KEYS, ...Object.values(HISTORY_KEYS), ...LEASE_KEYS]);
export const LINE_ROWS = Object.freeze((() => {
    const next = {};
    return TEMPLATE_LINES.map((l) => {
        const sheet = SHEET_OF[l.key.split('.')[0]];
        const row = (next[sheet] ??= FIRST_ROW);
        next[sheet] = row + 1;
        return Object.freeze({ key: l.key, label: l.label, sheet, row, prior: PRIOR_KEYS.has(l.key) });
    });
})());
// Earlier years: rows for the date and the three history lines, a column per year (year -2, -3)
export const EARLIER = Object.freeze({ cols: ['C', 'D'], rows: Object.freeze({ periodEnd: 5, revenue: 6, operatingIncome: 7, operatingCashFlow: 8 }) });
export const INDUSTRY_LABELS = Object.freeze(INDUSTRY_CHOICES.map((c) => c.label));

// ---- reading cells into template values ----
// A cell as the reader returns it: { t: 'n' | 's' | 'b' | 'e' | 'd', v } or undefined (blank)
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const blankText = (s) => typeof s === 'string' && s.trim() === '';
// Numbers stored as text: thousand separators, a currency sign, a negative in parentheses or with a minus sign, a
// percentage; a dash alone is nil as printed (0). Anything else is not a number.
export function numberOf(cell) {
    if (!cell || cell.v == null || blankText(cell.v)) return { value: null };
    if (cell.t === 'e') return { error: `the cell shows an error (${cell.v})` };
    if (cell.t === 'n') return isNum(cell.v) ? { value: cell.v } : { error: 'not a number' };
    if (cell.t === 'b') return { error: 'a yes / no value, not a number' };
    let s = String(cell.v).replace(/[  \s]/g, '').replace(/−/g, '-');   // spaces out; the minus sign as '-'
    if (/^[-‒–—]$/.test(s)) return { value: 0 };   // a dash alone: nil, as printed
    let neg = false, pct = false, minus = 0;
    if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1); }   // (1,234)
    if (s.startsWith('-')) { minus++; s = s.slice(1); }            // -1,234 or -$1,234
    if (s.startsWith('$')) { s = s.slice(1); if (s.startsWith('-')) { minus++; s = s.slice(1); } }   // $1,234 or $-1,234
    if (minus > 1 || (minus && neg)) return { error: `"${String(cell.v).trim()}" is not a number` };   // one negative sign only
    neg = neg || minus === 1;
    if (s.endsWith('%')) { pct = true; s = s.slice(0, -1); }
    if (!/^(\d+|\d{1,3}(,\d{3})+)(\.\d+)?$/.test(s)) return { error: `"${String(cell.v).trim()}" is not a number` };
    let v = Number(s.replace(/,/g, ''));
    if (pct) v /= 100;
    return { value: neg ? -v : v };
}
const textOf = (cell) => (cell && cell.v != null && !blankText(String(cell.v)) ? String(cell.v).trim() : null);
// A date: a date serial (1900 or 1904 system), an ISO date, or month/day/year
export function dateOf(cell, { date1904 = false } = {}) {
    if (!cell || cell.v == null || blankText(String(cell.v))) return { value: null };
    if (cell.t === 'n' && isNum(cell.v)) {
        const days = Math.floor(cell.v) + (date1904 ? 1462 : 0);
        const d = new Date(Date.UTC(1899, 11, 30) + days * 864e5);   // the 1900 system's day 0, past its leap-year bug
        return { value: d.toISOString().slice(0, 10) };
    }
    const s = String(cell.v).trim();
    let m;
    if ((m = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:T.*)?$/))) return valid(m[1], m[2], m[3], s);
    if ((m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/))) return valid(m[3], m[1].padStart(2, '0'), m[2].padStart(2, '0'), s);
    return { error: `"${s}" is not a date (use YYYY-MM-DD)` };
}
function valid(y, mo, d, s) {
    const iso = `${y}-${mo}-${d}`, t = Date.parse(`${iso}T00:00:00Z`);
    return Number.isNaN(t) || new Date(t).toISOString().slice(0, 10) !== iso ? { error: `"${s}" is not a date (use YYYY-MM-DD)` } : { value: iso };
}
const optionOf = (labels, cell) => {
    const t = textOf(cell);
    if (t == null) return { value: null };
    const hit = Object.entries(labels).find(([, l]) => l.toLowerCase() === t.toLowerCase());
    return hit ? { value: hit[0] } : { error: `"${t}" is not one of: ${Object.values(labels).join(', ')}` };
};
const statusOf = (cell) => {
    const t = textOf(cell);
    if (t == null) return { value: null };
    const hit = Object.entries(STATUS_LABELS).find(([, l]) => l.toLowerCase() === t.toLowerCase());
    return hit ? { value: hit[0] } : { error: `"${t}" is not a status (${Object.values(STATUS_LABELS).join(', ')})` };
};

export const NOT_THE_TEMPLATE = "This is not Keen's upload template, or an out-of-date one: download the current template.";
export const MOVED = "This file's rows or sheets were changed: download the current template and enter the figures there.";

// workbook: { sheets: { name: { A1: cell } }, date1904 } -> { template (template values), errors: [message] }. errors hold
// what cannot be read (a cell that is not a number or a date, a dropdown value that is not offered); an empty cell is
// left to the adapter's checks (statements/upload-checks.js), which ask for it by name.
export function templateFromWorkbook(workbook) {
    const S = workbook?.sheets || {};
    const cell = (sheet, addr) => S[sheet]?.[addr];
    if (textOf(cell(VERSION_CELL.sheet, VERSION_CELL.cell)) !== VERSION_CELL.value) return { template: null, errors: [NOT_THE_TEMPLATE] };
    // the structure: every key cell where the layout puts it (a moved row would put a figure on the wrong line)
    for (const r of LINE_ROWS) if (textOf(cell(r.sheet, `${COLS.key}${r.row}`)) !== r.key) return { template: null, errors: [MOVED] };
    for (const q of QUESTIONS) if (textOf(cell(SHEETS.company, `A${q.row}`)) !== `answer.${q.key}`) return { template: null, errors: [MOVED] };
    const errors = [];
    const opts = { date1904: !!workbook.date1904 };
    const take = (r, where) => { if (r.error) errors.push(`${where}: ${r.error}.`); return r.value ?? null; };
    // the answers
    const raw = {};
    for (const q of QUESTIONS) {
        const c = cell(SHEETS.company, q.cell), where = q.label;
        raw[q.key] = q.kind === 'text' ? textOf(c)
            : q.kind === 'date' ? take(dateOf(c, opts), where)
                : q.kind === 'integer' ? (() => { const n = take(numberOf(c), where); if (n != null && !Number.isInteger(n)) { errors.push(`${where}: enter a whole number.`); return null; } return n; })()
                    : q.kind === 'yesno' ? (() => { const v = take(optionOf(YES_NO, c), where); return v == null ? null : v === 'yes'; })()
                        : q.list === 'industry' ? (() => { const t = textOf(c); if (t == null) return null; const ch = INDUSTRY_CHOICES.find((x) => x.label.toLowerCase() === t.toLowerCase()); if (!ch) errors.push(`${where}: "${t}" is not in the list.`); return ch?.id ?? null; })()
                            : take(optionOf(q.options, c), where);
    }
    const answers = {
        companyName: raw.companyName, industry: raw.sic ? { sic: raw.sic } : raw.industry ? { choice: raw.industry } : null,
        framework: raw.framework, currency: raw.currency, units: raw.units, basis: raw.basis,
        fiscalYearStart: raw.fiscalYearStart, fiscalYearEnd: raw.fiscalYearEnd, ...(raw.fiscalYear != null ? { fiscalYear: raw.fiscalYear } : {}),
        priorYearEnd: raw.priorYearEnd, hasCashFlowStatement: raw.hasCashFlowStatement,
        ...(raw.yearsOfAccounts != null ? { yearsOfAccounts: raw.yearsOfAccounts } : {}), ...(raw.yearFounded != null ? { yearFounded: raw.yearFounded } : {}),
        takesDeposits: raw.takesDeposits,
        bankruptcy: raw.bankruptcyFiled == null ? null : raw.bankruptcyFiled ? { filed: true, date: raw.bankruptcyDate } : { filed: false },
        goingConcern: raw.goingConcern == null ? null : { stated: raw.goingConcern }
    };
    // the lines: a figure with no status is "as printed"; a blank figure keeps its status (or none chosen: the checks ask)
    const lineCell = (sheet, row, vCol, sCol, where) => {
        const v = take(numberOf(cell(sheet, `${vCol}${row}`)), where), st = take(statusOf(cell(sheet, `${sCol}${row}`)), `${where} (status)`);
        return { value: v, status: st ?? (v != null ? STATUS.value : null) };
    };
    const current = {}, prior = {};
    for (const r of LINE_ROWS) {
        current[r.key] = lineCell(r.sheet, r.row, COLS.value, COLS.status, LINE[r.key].label);
        if (r.prior) {
            const p = lineCell(r.sheet, r.row, COLS.priorValue, COLS.priorStatus, `${LINE[r.key].label} (prior year)`);
            if (p.value != null || p.status != null) prior[r.key] = p;   // the prior column is optional: blank cells are left out
        }
    }
    const earlierYears = [];
    for (const col of EARLIER.cols) {
        const y = {};
        for (const [k, row] of Object.entries(EARLIER.rows)) y[k] = k === 'periodEnd' ? take(dateOf(cell(SHEETS.earlier, `${col}${row}`), opts), `Earlier years, ${col}${row}`) : take(numberOf(cell(SHEETS.earlier, `${col}${row}`)), `Earlier years, ${col}${row}`);
        if (Object.values(y).some((v) => v != null)) earlierYears.push(y);
    }
    return { template: { version: TEMPLATE_VERSION, answers, current, prior, earlierYears }, errors };
}
