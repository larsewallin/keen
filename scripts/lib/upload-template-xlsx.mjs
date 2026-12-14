// The Excel upload template, built with ExcelJS (a devDependency only, owner 2026-10-21: it runs in this build script and
// in tests, never on the server or on customer input). The layout comes from statements/upload-layout.js, the lines from
// statements/upload-template.js (and so from canonical.js). buildWorkbook() builds the blank template; with `fill` (template
// values, statements/upload-template.js) it fills it as a user would, for the tests' round trip through a real file.
import ExcelJS from 'exceljs';
import { TEMPLATE_VERSION, STATUS, UPLOAD_RULES } from '../../statements/upload-template.js';
import {
    SHEETS, VERSION_CELL, QUESTIONS, LINE_ROWS, COLS, FIRST_ROW, EARLIER, STATUS_LABELS, UNIT_LABELS, BASIS_LABELS, FRAMEWORK_LABELS,
    CURRENCY_LABELS, YES_NO, INDUSTRY_LABELS
} from '../../statements/upload-layout.js';
import { INDUSTRY_CHOICES } from '../../statements/sic.js';

const FIXED_DATE = new Date('2026-10-21T00:00:00Z');   // the file's own dates fixed, so the build is reproducible
const INPUT_FILL = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFF8E1' } };
const HEAD = { bold: true };
const list = (values) => ({ type: 'list', allowBlank: true, showErrorMessage: true, errorStyle: 'stop', formulae: [`"${values.join(',')}"`] });
const listRange = (range) => ({ type: 'list', allowBlank: true, showErrorMessage: true, errorStyle: 'stop', formulae: [range] });
const decimal = { type: 'decimal', allowBlank: true, operator: 'between', formulae: [-1e15, 1e15], showErrorMessage: true, errorStyle: 'warning', error: 'Enter a number, as printed (a cost or an outflow as a positive figure).' };
const dateRule = { type: 'date', allowBlank: true, operator: 'between', formulae: [new Date('1950-01-01'), new Date('2100-12-31')], showErrorMessage: true, errorStyle: 'stop', error: 'Enter a date.' };
const integer = { type: 'whole', allowBlank: true, operator: 'between', formulae: [0, 3000], showErrorMessage: true, errorStyle: 'stop', error: 'Enter a whole number.' };
const input = (c, rule) => { c.fill = INPUT_FILL; c.protection = { locked: false }; if (rule) c.dataValidation = rule; };
const dateValue = (iso) => (iso ? new Date(`${iso}T00:00:00Z`) : null);

export function buildWorkbook({ fill = null } = {}) {
    const wb = new ExcelJS.Workbook();
    wb.creator = 'Keen'; wb.created = FIXED_DATE; wb.modified = FIXED_DATE; wb.lastPrinted = FIXED_DATE;
    const protect = (ws) => ws.protect('', { selectLockedCells: true, selectUnlockedCells: true, formatColumns: true });

    // Start here
    const start = wb.addWorksheet(SHEETS.start);
    start.getColumn(1).width = 22; start.getColumn(2).width = 90;
    start.getCell('A1').value = "Keen upload template"; start.getCell('A1').font = { bold: true, size: 14 };
    start.getCell('A2').value = 'Template version'; start.getCell(VERSION_CELL.cell).value = TEMPLATE_VERSION;
    const notes = [
        'Enter the annual statements as printed, in the units you choose on the Company sheet, in the shaded cells only.',
        'Costs, outflows and liabilities as positive figures; Keen applies the signs. A loss as a negative figure.',
        'For a line you leave blank, choose its status: None (the company has none, or the statements print no such line) or Not provided (it exists, but is left out: it scores 0 and is listed as a line to add).',
        'A figure the company computed or estimated: status Derived or Approximate (shown so on the score).',
        'Interest expense: a company with no borrowings chooses None. Not provided scores 0, even with no borrowings.',
        'Net income is required, and operating income as printed; if the statements print no operating income line, choose None (Keen uses income before tax + interest expense, marked approximate).',
        'The prior-year column is optional, and recommended: it feeds the profit record and the comparison of year-ends.',
        `A cash-flow statement is needed for a score. Statements older than ${UPLOAD_RULES.staleMonths} months hold the score at 69.`,
        'Do not move rows or sheets: Keen reads each figure from its cell.'
    ];
    notes.forEach((t, k) => { const c = start.getCell(`B${4 + k}`); c.value = t; c.alignment = { wrapText: true }; });
    protect(start);

    // Lists (hidden): the industry choices
    const lists = wb.addWorksheet(SHEETS.lists, { state: 'veryHidden' });
    INDUSTRY_LABELS.forEach((l, k) => { lists.getCell(`A${k + 1}`).value = l; });
    const industryRange = `'${SHEETS.lists}'!$A$1:$A$${INDUSTRY_LABELS.length}`;

    // Company: the questions
    const co = wb.addWorksheet(SHEETS.company);
    co.getColumn(1).hidden = true; co.getColumn(2).width = 92; co.getColumn(3).width = 42;
    co.getCell('B1').value = 'About the company and the statements'; co.getCell('B1').font = { bold: true, size: 13 };
    co.getCell('B4').value = 'Question'; co.getCell('C4').value = 'Answer'; co.getRow(4).font = HEAD;
    const a = fill?.answers || {};
    const answerOf = (q) => {
        switch (q.key) {
            case 'industry': return a.industry?.choice ? INDUSTRY_CHOICES.find((c) => c.id === a.industry.choice)?.label ?? null : null;
            case 'sic': return a.industry?.sic ?? null;
            case 'framework': return FRAMEWORK_LABELS[a.framework] ?? null;
            case 'currency': return a.currency == null ? null : CURRENCY_LABELS[a.currency] ?? CURRENCY_LABELS.other;
            case 'units': return UNIT_LABELS[a.units] ?? null;
            case 'basis': return BASIS_LABELS[a.basis] ?? null;
            case 'fiscalYearStart': case 'fiscalYearEnd': case 'priorYearEnd': return dateValue(a[q.key]);
            case 'bankruptcyFiled': return a.bankruptcy ? (a.bankruptcy.filed ? YES_NO.yes : YES_NO.no) : null;
            case 'bankruptcyDate': return dateValue(a.bankruptcy?.date);
            case 'goingConcern': return a.goingConcern ? (a.goingConcern.stated ? YES_NO.yes : YES_NO.no) : null;
            case 'hasCashFlowStatement': case 'takesDeposits': return typeof a[q.key] === 'boolean' ? (a[q.key] ? YES_NO.yes : YES_NO.no) : null;
            default: return a[q.key] ?? null;
        }
    };
    for (const q of QUESTIONS) {
        co.getCell(`A${q.row}`).value = `answer.${q.key}`;
        co.getCell(`B${q.row}`).value = q.label; co.getCell(`B${q.row}`).alignment = { wrapText: true };
        const c = co.getCell(q.cell);
        input(c, q.kind === 'list' ? (q.list === 'industry' ? listRange(industryRange) : list(Object.values(q.options)))
            : q.kind === 'yesno' ? list(Object.values(YES_NO)) : q.kind === 'date' ? dateRule : q.kind === 'integer' ? integer : null);
        if (q.kind === 'date') c.numFmt = 'yyyy-mm-dd';
        if (q.key === 'sic') c.numFmt = '@';
        if (fill) { const v = answerOf(q); if (v != null) c.value = q.key === 'sic' ? String(v) : v; }
    }
    protect(co);

    // The statement sheets
    const statusRule = list(Object.values(STATUS_LABELS));
    for (const name of [SHEETS.income, SHEETS.balance, SHEETS.cashFlow, SHEETS.fixedAssets]) {
        const ws = wb.addWorksheet(name);
        ws.getColumn(1).hidden = true; ws.getColumn(2).width = 78;
        for (const col of ['C', 'E']) ws.getColumn(col).width = 18;
        for (const col of ['D', 'F']) ws.getColumn(col).width = 14;
        ws.getCell('B1').value = name; ws.getCell('B1').font = { bold: true, size: 13 };
        ws.getCell('B2').value = 'Units as chosen on the Company sheet. Shaded cells only.';
        const head = ws.getRow(FIRST_ROW - 1);
        head.values = ['Key', 'Line', 'Current year', 'Status', 'Prior year', 'Status'];
        head.font = HEAD;
        for (const r of LINE_ROWS.filter((x) => x.sheet === name)) {
            ws.getCell(`${COLS.key}${r.row}`).value = r.key;
            ws.getCell(`${COLS.label}${r.row}`).value = r.label;
            const cols = [[COLS.value, COLS.status, fill?.current?.[r.key]], ...(r.prior ? [[COLS.priorValue, COLS.priorStatus, fill?.prior?.[r.key]]] : [])];
            for (const [vc, sc, cell] of cols) {
                const v = ws.getCell(`${vc}${r.row}`), s = ws.getCell(`${sc}${r.row}`);
                input(v, decimal); input(s, statusRule);
                v.numFmt = '#,##0.##;(#,##0.##)';
                if (cell) {
                    if (typeof cell.value === 'number') v.value = cell.value;
                    // a figure as printed leaves the status blank (read as As printed); every other status is chosen
                    if (cell.status && !(typeof cell.value === 'number' && cell.status === STATUS.value)) s.value = STATUS_LABELS[cell.status];
                }
            }
        }
        protect(ws);
    }

    // Earlier years
    const ey = wb.addWorksheet(SHEETS.earlier);
    ey.getColumn(2).width = 52; ey.getColumn(3).width = 18; ey.getColumn(4).width = 18;
    ey.getCell('B1').value = 'Earlier years (optional): the two years before the prior year'; ey.getCell('B1').font = { bold: true, size: 13 };
    ey.getRow(4).values = ['', '', 'Year -2', 'Year -3']; ey.getRow(4).font = HEAD;
    const labels = { periodEnd: 'Fiscal year-end', revenue: 'Revenue', operatingIncome: 'Operating income (loss)', operatingCashFlow: 'Net cash from operating activities' };
    for (const [k, row] of Object.entries(EARLIER.rows)) {
        ey.getCell(`B${row}`).value = labels[k];
        EARLIER.cols.forEach((col, i) => {
            const c = ey.getCell(`${col}${row}`);
            input(c, k === 'periodEnd' ? dateRule : decimal);
            if (k === 'periodEnd') c.numFmt = 'yyyy-mm-dd';
            const y = fill?.earlierYears?.[i];
            if (y && y[k] != null) c.value = k === 'periodEnd' ? dateValue(y[k]) : y[k];
        });
    }
    protect(ey);

    // Checks: what Keen checks, shown while typing (Keen re-runs every check on its server; these cells are never read)
    const ck = wb.addWorksheet(SHEETS.checks);
    ck.getColumn(1).width = 70; ck.getColumn(2).width = 20;
    ck.getCell('A1').value = 'Checks (Keen runs them again when you upload)'; ck.getCell('A1').font = { bold: true, size: 13 };
    const at = (key, col = COLS.value) => { const r = LINE_ROWS.find((x) => x.key === key); return `'${r.sheet}'!${col}${r.row}`; };
    const checks = [
        ['Balance sheet: total assets - (total liabilities + total equity + temporary equity); 0 when it balances',
            `${at('balance.totalAssets')}-(${at('balance.totalLiabilities')}+${at('balance.totalEquity')}+${at('balance.temporaryEquity')})`],
        ['Prior year-end: the same', `${at('balance.totalAssets', COLS.priorValue)}-(${at('balance.totalLiabilities', COLS.priorValue)}+${at('balance.totalEquity', COLS.priorValue)}+${at('balance.temporaryEquity', COLS.priorValue)})`],
        ['Net income - (income before tax - tax + equity-method income + discontinued operations - noncontrolling share); about 0',
            `${at('income.netIncome')}-(${at('income.incomeBeforeTax')}-${at('income.incomeTaxExpense')}+${at('income.equityMethodIncome')}+${at('income.discontinuedOperations')}-${at('income.netIncomeToNoncontrolling')})`],
        ['Days in the fiscal year (350-380)', `'${SHEETS.company}'!${QUESTIONS.find((q) => q.key === 'fiscalYearEnd').cell}-'${SHEETS.company}'!${QUESTIONS.find((q) => q.key === 'fiscalYearStart').cell}+1`]
    ];
    checks.forEach(([label, formula], k) => { ck.getCell(`A${3 + k}`).value = label; ck.getCell(`B${3 + k}`).value = { formula }; });
    protect(ck);
    return wb;
}
export const workbookBuffer = async (opts) => Buffer.from(await buildWorkbook(opts).xlsx.writeBuffer());
