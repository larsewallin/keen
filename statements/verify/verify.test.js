// Tests for the data-verification harness (statements/verify/, scripts/verify-sec-data.mjs): the R-page parser on
// the page layouts met in the October run (PFE's footnote cell, RBC's doubled date columns, XOM's empty column,
// HELE's share scale, CAT's per-segment debt), the as-presented, completeness, identity, context and cross-source
// checks, and the independent ratio recompute against the engine on every batch fixture. Synthetic pages and
// facts; never calls SEC. Run: node statements/verify/verify.test.js
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseReport, parseCover, parseFilingSummary, parseScale, parseDate, parseCell, columnFor, isFaceStatement } from './rpages.js';
import { parseOrigin, factsAt, asPresentedField, presentedRows, identities, context, crossSource, faceCompleteness, splitCapex } from './checks.js';
import { independentRatios, compareRatios, RATIO_KEYS } from './ratios.js';
import { dataChecks } from './runtime.js';
import { calculateFullScore, detectIndustry } from '../../scoring-engine/index.js';
import { BATCH_FIXTURES } from '../../scoring-engine/fixtures/batch-fixtures.js';

globalThis.fetch = () => { throw new Error('live network call in a test'); };
const out = process.stdout.write.bind(process.stdout);
let passed = 0, failed = 0;
function test(name, fn) {
    try { fn(); passed++; out(`  ✓ ${name}\n`); }
    catch (e) { failed++; out(`  ✗ ${name}\n      ${String(e.message).split('\n').slice(0, 4).join('\n      ')}\n`); }
}
const M = 1e6;

// ---- a synthetic R page ----
// header: [[{ text, colspan, tl }]] rows; rows: [{ el, label, cells: ['$ 1,234', '(5)', { th: true }] }]
function page({ title, header, rows }) {
    const th = (h) => `<th class="${h.tl ? 'tl' : 'th'}"${h.colspan ? ` colspan="${h.colspan}"` : ''}${h.rowspan ? ` rowspan="${h.rowspan}"` : ''}>${h.tl ? `<div><strong>${title}</strong></div>` : `<div>${h.text}</div>`}</th>`;
    const td = (c) => (c && c.th ? '<td class="th"><sup></sup></td>' : `<td class="${c === null ? 'text' : 'nump'}">${c === null ? '&#160;' : c}<span></span></td>`);
    const tr = (r) => `<tr class="re"><td class="pl"><a onclick="Show.showAR( this, 'defref_${r.el.includes('_') ? r.el : `us-gaap_${r.el}`}', window );">${r.label}</a></td>${r.cells.map(td).join('')}</tr>`;
    return `<html><body><table class="report" border="0">${header.map((h) => `<tr>${h.map(th).join('')}</tr>`).join('')}${rows.map(tr).join('')}</table></body></html>`;
}
const yearHeader = (dates, title) => [[{ tl: true, rowspan: 2 }, { text: '12 Months Ended', colspan: dates.length }], dates.map((d) => ({ text: d }))];
const report = (name, kind, html) => ({ name, where: 'face', kind, parsed: parseReport(html) });

out('R pages\n');
test('dates, cells and scale', () => {
    assert.equal(parseDate('Sep. 27, 2025'), '2025-09-27');
    assert.equal(parseDate('May 31, 2025'), '2025-05-31');
    assert.equal(parseDate('Sept. 30, 2025'), '2025-09-30');
    assert.equal(parseCell('$ (1,234)<span></span>'), -1234);
    assert.equal(parseCell('&#160;'), null);
    assert.equal(parseScale('X - USD ($) shares in Thousands, $ in Millions'), 1e6);
    assert.equal(parseScale('X - USD ($) In Millions, unless otherwise specified'), 1e6);
    assert.equal(parseScale('X - USD ($) shares in Thousands'), 1, 'a share scale is not a dollar scale (HELE shows whole dollars)');
});
test('a plain income statement: element, label, scaled values, the fiscal-year column', () => {
    const p = parseReport(page({ title: 'STATEMENTS OF OPERATIONS - USD ($) $ in Millions', header: yearHeader(['Sep. 27, 2025', 'Sep. 28, 2024']),
        rows: [{ el: 'Revenues', label: 'Net sales', cells: ['$ 416,161', '$ 391,035'] }, { el: 'NetIncomeLoss', label: 'Net loss', cells: ['(1,000)', '50'] }] }));
    assert.equal(p.scale, 1e6);
    assert.deepEqual(p.columns.map((c) => c.date), ['2025-09-27', '2024-09-28']);
    assert.equal(columnFor(p, '2025-09-27', { duration: true }), 0);
    assert.equal(p.rows[0].element, 'Revenues');
    assert.equal(p.rows[0].values[0], 416161 * M);
    assert.equal(p.rows[1].values[0], -1000 * M);
});
test('a footnote-marker cell after the label (PFE): the label header spans it, values stay aligned', () => {
    const html = page({ title: 'Balance Sheets - USD ($) $ in Millions', header: [[{ tl: true, colspan: 2 }, { text: 'Dec. 31, 2025' }, { text: 'Dec. 31, 2024' }]],
        rows: [{ el: 'CashAndCashEquivalentsAtCarryingValue', label: 'Cash', cells: [{ th: true }, '$ 1,142', '$ 1,043'] }] });
    const p = parseReport(html);
    const c = columnFor(p, '2025-12-31');
    assert.equal(p.rows[0].values[c], 1142 * M);
});
test('each date spanning two columns (RBC): the column holding the values is chosen', () => {
    const header = [[{ tl: true, rowspan: 2 }, { text: '12 Months Ended', colspan: 4 }], [{ text: 'Mar. 28, 2026', colspan: 2 }, { text: 'Mar. 29, 2025', colspan: 2 }]];
    const p = parseReport(page({ title: 'Operations - USD ($) $ in Millions', header, rows: [{ el: 'Revenues', label: 'Net sales', cells: ['$ 1,870.9', { th: true }, '$ 1,636.3', { th: true }] }] }));
    assert.equal(p.rows[0].values[columnFor(p, '2026-03-28', { duration: true })], 1870.9 * M);
});
test('an empty column under the same date (XOM): the filled one is chosen', () => {
    const p = parseReport(page({ title: 'Cash Flows - USD ($) $ in Millions', header: yearHeader(['Dec. 31, 2025', 'Dec. 31, 2025', 'Dec. 31, 2024']),
        rows: [{ el: 'NetCashProvidedByUsedInOperatingActivities', label: 'Net cash provided by operating activities', cells: [null, '51,970', '55,022'] }] }));
    assert.equal(p.rows[0].values[columnFor(p, '2025-12-31', { duration: true })], 51970 * M);
});
test('a [Member] heading marks the rows below it as a breakdown; a [Member] column is not consolidated', () => {
    const p = parseReport(page({ title: 'Debt (Details) - USD ($) $ in Millions', header: [[{ tl: true }, { text: 'Dec. 31, 2025' }, { text: 'Dec. 31, 2025 Segment A [Member]' }]],
        rows: [{ el: 'LongTermDebt', label: 'Total debt', cells: ['100', '40'] }, { el: 'dei_LegalEntityAxis', label: 'Senior notes [Member]', cells: [null, null] }, { el: 'LongTermDebt', label: 'Notes', cells: ['60', null] }] }));
    assert.equal(columnFor(p, '2025-12-31'), 0);
    assert.equal(p.rows[0].dimensional, false);
    assert.equal(p.rows[2].dimensional, true);
});
test('cover page and FilingSummary', () => {
    const cover = parseCover('<tr><td class="pl"><a onclick="x(this, \'defref_dei_DocumentType\')">Document Type</a></td><td class="text">10-K<span></span></td></tr>'
        + '<tr><td class="pl"><a onclick="x(this, \'defref_dei_DocumentFiscalYearFocus\')">FY</a></td><td class="text">2025</td></tr>');
    assert.deepEqual(cover, { DocumentType: '10-K', DocumentFiscalYearFocus: '2025' });
    const fs = parseFilingSummary('<Report><HtmlFileName>R3.htm</HtmlFileName><LongName>3 - Statement - BALANCE SHEETS</LongName><ShortName>BALANCE SHEETS</ShortName><MenuCategory>Statements</MenuCategory></Report>'
        + '<Report><HtmlFileName>R4.htm</HtmlFileName><LongName>4 - Statement - BALANCE SHEETS (Parenthetical)</LongName><ShortName>x</ShortName><MenuCategory>Statements</MenuCategory></Report>');
    assert.equal(fs.length, 2);
    assert.deepEqual(fs.filter(isFaceStatement).map((r) => r.file), ['R3.htm']);
});

out('origins and facts\n');
test('origin stamps: tag, tag + line, sum, formula, derived, none', () => {
    const L = 'SEC 10-K FY2025 (2025-12-31), ';
    assert.deepEqual(parseOrigin(`${L}tag Revenues`), { type: 'tag', tags: ['Revenues'], how: 'tag Revenues' });
    assert.deepEqual(parseOrigin(`${L}tag LongTermDebtNoncurrent + FinanceLeaseLiability (finance-lease total)`).tags, ['LongTermDebtNoncurrent', 'FinanceLeaseLiability']);
    assert.equal(parseOrigin(`${L}sum of A + B`).type, 'sum');
    assert.equal(parseOrigin(`${L}LongTermDebt - LongTermDebtCurrent`).type, 'formula');
    assert.equal(parseOrigin(`${L}short-term + long-term debt`).type, 'derived');
    assert.equal(parseOrigin(`${L}approximate: pre-tax income + interest expense`).type, 'derived');
    assert.equal(parseOrigin(`${L}exception: cost line not comparable`).type, 'none');
});
const fact = (val, end, { start = null, form = '10-K', filed = '2026-02-01', accn = 'A1' } = {}) => ({ val, end, ...(start ? { start } : {}), form, filed, accn });
test('facts: full-year duration vs instant, the cutoff, the latest filed (an amendment) wins', () => {
    const gaap = {
        Revenues: { units: { USD: [fact(100, '2025-12-31', { start: '2025-01-01' }), fact(25, '2025-12-31', { start: '2025-10-01' }), fact(105, '2025-12-31', { start: '2025-01-01', form: '10-K/A', filed: '2026-04-01', accn: 'A2' }), fact(110, '2025-12-31', { start: '2025-01-01', filed: '2027-02-01', accn: 'A3' })] } },
        Assets: { units: { USD: [fact(500, '2025-12-31'), fact(480, '2025-12-31', { start: '2025-01-01' })] } }
    };
    const r = factsAt(gaap, 'Revenues', 'D', '2025-12-31', '2026-10-12');
    assert.equal(r.winner.val, 105, 'the 10-K/A filed later wins; the later 10-K past the cutoff is not the period\'s');
    assert.equal(r.all.length, 2);
    assert.equal(r.otherKind.length, 1, 'the quarter is another period type');
    assert.equal(factsAt(gaap, 'Assets', 'I', '2025-12-31').winner.val, 500);
});

out('checks\n');
const END = '2025-12-31';
const L = 'SEC 10-K FY2025 (2025-12-31), ';
function statements(over = {}) {
    const st = {
        income: { revenue: 1000 * M, costOfRevenue: 600 * M, grossProfit: 400 * M, operatingIncome: 150 * M, netIncome: 90 * M, interestExpense: 10 * M, incomeTaxExpense: 30 * M, incomeBeforeTax: 120 * M },
        balance: { cashAndCashEquivalents: 50 * M, shortTermInvestments: 20 * M, cashAndShortTermInvestments: 70 * M, netReceivables: 80 * M, inventory: 60 * M, totalCurrentAssets: 250 * M, totalAssets: 900 * M,
            accountPayables: 70 * M, totalCurrentLiabilities: 200 * M, shortTermDebt: 30 * M, longTermDebt: 270 * M, totalDebt: 300 * M, totalLiabilities: 600 * M, totalStockholdersEquity: 300 * M, totalEquity: 300 * M, retainedEarnings: 200 * M },
        cashFlow: { operatingCashFlow: 140 * M, capitalExpenditure: -40 * M, freeCashFlow: 100 * M, depreciationAndAmortization: 35 * M, netDividendsPaid: -20 * M },
        period: { end: END, fiscalYear: 2025, form: '10-K', accession: 'A1', filed: '2026-02-01' }, currency: 'USD',
        sources: { fields: {}, origin: {
            'income.revenue': `${L}tag Revenues`, 'balance.shortTermDebt': `${L}sum of LongTermDebtCurrent + CommercialPaper`, 'balance.totalLiabilities': `${L}tag Liabilities`,
            'income.grossProfit': `${L}tag GrossProfit`, 'balance.totalDebt': `${L}short-term + long-term debt`, 'income.netIncome': `${L}tag NetIncomeLoss`,
            'balance.netReceivables': `${L}tag AccountsReceivableNetCurrent`, 'balance.longTermDebt': `${L}tag LongTermDebtNoncurrent`
        } }
    };
    for (const [k, v] of Object.entries(over)) { const [s, f] = k.split('.'); st[s][f] = v; }
    return st;
}
const BS = (rows) => report('Balance Sheets', 'I', page({ title: 'Balance Sheets - USD ($) $ in Millions', header: [[{ tl: true }, { text: 'Dec. 31, 2025' }, { text: 'Dec. 31, 2024' }]], rows }));
const IS = (rows) => report('Statements of Operations', 'D', page({ title: 'Operations - USD ($) $ in Millions', header: yearHeader(['Dec. 31, 2025', 'Dec. 31, 2024']), rows }));
const CF = (rows) => report('Statements of Cash Flows', 'D', page({ title: 'Cash Flows - USD ($) $ in Millions', header: yearHeader(['Dec. 31, 2025', 'Dec. 31, 2024']), rows }));
const gaapOf = (map, kind = {}) => Object.fromEntries(Object.entries(map).map(([t, v]) => [t, { units: { USD: [fact(v, END, kind[t] === 'D' ? { start: '2025-01-01' } : {})] } }]));

test('as presented: by tag (pass), tag on the face with another value (failed), not found (flagged)', () => {
    const st = statements();
    const face = [IS([{ el: 'Revenues', label: 'Net sales', cells: ['1,000', '900'] }])];
    const rows = presentedRows(face, END);
    assert.equal(asPresentedField('income.revenue', st, rows, {}, '9999').status, 'pass');
    const wrong = presentedRows([IS([{ el: 'Revenues', label: 'Net sales', cells: ['1,050', '900'] }])], END);
    assert.equal(asPresentedField('income.revenue', st, wrong, {}, '9999').status, 'failed');
    assert.equal(asPresentedField('income.revenue', st, [], {}, '9999').status, 'flagged');
});
test('as presented: a match by value needs a label that fits the field (RRX: 24.1 is not "Interest income")', () => {
    const st = statements({ 'balance.netReceivables': 24.1 * M });
    const rows = presentedRows([IS([{ el: 'InvestmentIncomeInterest', label: 'Interest income', cells: ['24.1', '1'] }])], END);
    assert.notEqual(asPresentedField('balance.netReceivables', st, rows, {}, '9999').status, 'pass');
    const ok = presentedRows([BS([{ el: 'ReceivablesNetCurrent', label: 'Receivables, net', cells: ['24.1', '1'] }])], END);
    const r = asPresentedField('balance.netReceivables', st, ok, {}, '9999');
    assert.equal(r.status, 'pass');
    assert.equal(r.matchedBy, 'value');
});
test('as presented: a sum passes when each part is on a line; a File-computed total is n/a', () => {
    const st = statements();
    const gaap = gaapOf({ LongTermDebtCurrent: 10 * M, CommercialPaper: 20 * M });
    const rows = presentedRows([BS([{ el: 'LongTermDebtCurrent', label: 'Current maturities', cells: ['10', '0'] }, { el: 'CommercialPaper', label: 'Commercial paper', cells: ['20', '0'] }])], END);
    assert.equal(asPresentedField('balance.shortTermDebt', st, rows, gaap, '9999').status, 'pass');
    assert.equal(asPresentedField('balance.totalDebt', st, rows, gaap, '9999').status, 'n/a');
});
test('completeness: CAT-shaped per-segment current debt is flagged; a complete face passes', () => {
    const st = statements({ 'balance.shortTermDebt': 5514 * M });
    const rows = [
        { el: 'ShortTermBorrowings', label: 'Short-term borrowings', cells: ['5,514', '4,000'] },
        { el: 'LongTermDebtCurrentAbstract', label: 'Long-term debt due within one year:', cells: [null, null] },
        { el: 'LiabilitiesCurrent', label: 'Total current liabilities', cells: ['30,000', '29,000'] },
        { el: 'LongTermDebtAndCapitalLeaseObligationsCurrent', label: 'Long-term debt due within one year', cells: ['35', '40'] },
        { el: 'LongTermDebtAndCapitalLeaseObligationsCurrent', label: 'Long-term debt due within one year', cells: ['7,085', '6,000'] }
    ];
    const r = faceCompleteness(st, [BS([{ el: 'Assets', label: 'Total assets', cells: ['90,000', '1'] }, ...rows])], END).find((x) => x.field === 'balance.shortTermDebt');
    assert.equal(r.status, 'flagged');
    assert.equal(Math.round(r.faceSum / M), 12634);
    const full = faceCompleteness(statements(), [BS([{ el: 'Assets', label: 'Total assets', cells: ['900', '1'] }, { el: 'LongTermDebtCurrent', label: 'Current maturities of long-term debt', cells: ['10', '1'] },
        { el: 'CommercialPaper', label: 'Commercial paper', cells: ['20', '1'] }, { el: 'LiabilitiesCurrent', label: 'Total current liabilities', cells: ['200', '1'] }])], END);
    assert.equal(full.find((x) => x.field === 'balance.shortTermDebt').status, 'pass');
});
test('completeness, the other way: short-term debt inside the noncurrent debt (MCD) is flagged; a current portion kept in another line (GOOGL) passes', () => {
    const face = [BS([{ el: 'Assets', label: 'Total assets', cells: ['900', '1'] }, { el: 'AccountsPayableCurrent', label: 'Accounts payable', cells: ['70', '1'] },
        { el: 'LiabilitiesCurrent', label: 'Total current liabilities', cells: ['200', '1'] }, { el: 'LongTermDebtNoncurrent', label: 'Long-term debt', cells: ['270', '1'] }])];
    const mcd = gaapOf({ LongTermDebt: 270 * M, LongTermDebtNoncurrent: 270 * M, FinanceLeaseLiabilityCurrent: 1 * M });
    const r = faceCompleteness(statements({ 'balance.shortTermDebt': 31 * M }), face, END, mcd).find((x) => x.field === 'balance.shortTermDebt');
    assert.equal(r.status, 'flagged');
    assert.match(r.detail, /30M is inside the noncurrent debt \(LongTermDebt 270M = LongTermDebtNoncurrent 270M\), counted twice/);
    const googl = gaapOf({ LongTermDebt: 300 * M, LongTermDebtNoncurrent: 270 * M });
    assert.equal(faceCompleteness(statements(), face, END, googl).find((x) => x.field === 'balance.shortTermDebt').status, 'pass');
});
test('identities: a balanced company passes; assets off by 10% fails; KO-shaped cash + STI fails', () => {
    const ok = identities(statements(), { LiabilitiesAndStockholdersEquity: 900 * M });
    assert.deepEqual(ok.filter((x) => x.status === 'failed').map((x) => x.name), []);
    const bad = identities(statements({ 'balance.totalAssets': 990 * M }), { LiabilitiesAndStockholdersEquity: 990 * M });
    assert.ok(bad.some((x) => x.name === 'assets = liabilities + equity' && x.status !== 'pass'));
    const ko = identities(statements({ 'balance.shortTermInvestments': undefined, 'balance.cashAndShortTermInvestments': 86 * M }), {});
    assert.equal(ko.find((x) => x.name === 'cash + STI = its parts').status, 'failed');
});
test('identities: cost above 1.5 x revenue passes when the filed gross loss confirms it (EOSE-shaped), noted; fails when the face disagrees', () => {
    const eose = statements({ 'income.revenue': 114 * M, 'income.costOfRevenue': 258 * M, 'income.grossProfit': -144 * M });
    const r = identities(eose).find((x) => x.name === 'cost of revenue <= revenue x 1.5');
    assert.equal(r.status, 'pass', r.detail);
    assert.equal(r.note, 'negative gross margin, as filed');
    assert.deepEqual(dataChecks(eose).notes, [{ name: 'cost of revenue <= revenue x 1.5', note: 'negative gross margin, as filed' }]);
    const wrong = statements({ 'income.revenue': 114 * M, 'income.costOfRevenue': 258 * M, 'income.grossProfit': 30 * M });
    assert.equal(identities(wrong).find((x) => x.name === 'cost of revenue <= revenue x 1.5').status, 'failed');
    const untagged = statements({ 'income.revenue': 114 * M, 'income.costOfRevenue': 258 * M });
    untagged.sources.origin['income.grossProfit'] = 'SEC 10-K FY2025 (2025-12-31), revenue - cost of revenue';
    assert.equal(identities(untagged).find((x) => x.name === 'cost of revenue <= revenue x 1.5').status, 'failed', 'no filed gross profit to confirm it');
    const confirmed = identities(untagged, { faceConfirmsCost: true }).find((x) => x.name === 'cost of revenue <= revenue x 1.5');
    assert.equal(confirmed.status, 'pass', 'the face statement shows the revenue and cost lines as read (LCID, SPCE)');
    assert.equal(confirmed.note, 'negative gross margin, as filed');
});
test('identities: net income with noncontrolling interest (NEE-shaped) and equity-method income already in pre-tax (CVX-shaped)', () => {
    const nee = statements({ 'income.netIncome': 105 * M });   // 120 - 30 = 90; a 15 loss to NCI lifts the parent's share to 105
    const r = identities(nee, { NetIncomeLossAttributableToNonredeemableNoncontrollingInterest: -15 * M }).find((x) => x.name.startsWith('net income'));
    assert.equal(r.status, 'pass', r.detail);
    const cvx = statements();
    cvx.sources.origin['income.incomeBeforeTax'] = `${L}tag IncomeLossFromContinuingOperationsBeforeIncomeTaxesMinorityInterestAndIncomeLossFromEquityMethodInvestments`;
    const c = identities(cvx, { IncomeLossFromEquityMethodInvestments: 25 * M }).find((x) => x.name.startsWith('net income'));
    assert.equal(c.status, 'pass', c.detail);
});
test('context: the filing, the cover page and each fact; a value that is not the latest filed fact fails', () => {
    const only = (st) => { st.sources.origin = { 'income.revenue': st.sources.origin['income.revenue'] }; return st; };   // one tagged field: its fact is below
    const st = only(statements());
    const subs = { filings: { recent: { accessionNumber: ['A1'], form: ['10-K'], filingDate: ['2026-02-01'], reportDate: [END] } } };
    const gaap = gaapOf({ Revenues: 1000 * M }, { Revenues: 'D' });
    const cover = { DocumentType: '10-K', DocumentPeriodEndDate: 'Dec. 31, 2025', DocumentFiscalYearFocus: '2025', DocumentFiscalPeriodFocus: 'FY' };
    const ok = context(st, { gaap, submissions: subs, cover });
    assert.deepEqual(ok.filter((x) => x.status === 'failed').map((x) => x.name), []);
    const stale = context(only(statements({ 'income.revenue': 990 * M })), { gaap, submissions: subs, cover });
    assert.ok(stale.some((x) => x.field === 'income.revenue' && x.status === 'failed'));
    const quarterOnly = { Revenues: { units: { USD: [fact(250 * M, END, { start: '2025-10-01' })] } } };
    assert.ok(context(st, { gaap: quarterOnly, submissions: subs, cover }).some((x) => x.field === 'income.revenue' && x.status === 'failed'), 'a quarter is not the year');
});
test('cross-source: operating leases, FMP on the face vs File in a note, File-computed totals, FMP 0, another period', () => {
    const st = statements({ 'balance.longTermDebt': 270 * M });
    const gaap = gaapOf({ OperatingLeaseLiabilityNoncurrent: 50 * M });
    const fmp = { income: { date: END }, balance: { date: END, longTermDebt: 320 * M, netReceivables: 100 * M, totalDebt: 400 * M, inventory: 0 }, cashFlow: {} };
    const face = presentedRows([BS([{ el: 'AccountsNotesAndLoansReceivableNetCurrent', label: 'Accounts and notes receivable', cells: ['100', '1'] }])], END);
    const presented = { 'balance.netReceivables': { status: 'pass', where: 'note', line: 'Trade receivables' }, 'balance.longTermDebt': { status: 'pass', where: 'face', line: 'Long-term debt' } };
    const r = crossSource(st, fmp, { gaap, presented, faceRows: face });
    const by = (f) => r.find((x) => x.field === f);
    assert.equal(by('balance.longTermDebt').class, 'definition');
    assert.match(by('balance.longTermDebt').detail, /operating-lease/);
    assert.equal(by('balance.netReceivables').class, 'error?', 'CVX-shaped: the face total is FMP\'s figure, File reads a note line');
    assert.equal(by('balance.totalDebt').class, 'follows parts');
    assert.equal(by('balance.inventory').class, 'coverage');
    assert.equal(crossSource(st, { ...fmp, balance: { date: '2024-12-31' }, income: { date: '2024-12-31' } }, {})[0].status, 'n/a');
});

out('runtime data checks\n');
test('runtime (revision 101): a lease liability above total assets fails "the lease liability is tagged at a different scale" and is not counted as debt', () => {
    const big = statements({ 'balance.operatingLeaseLiabilities': 2000 * M });   // above the 1,000M of total assets (BWXT-shaped)
    assert.ok(dataChecks(big).failed.some((x) => x.name === 'the lease liability is tagged at a different scale'));
    assert.equal(calculateFullScore(structuredClone(big), 'Manufacturing').ruleEffects.leasesInDebt, undefined, 'not counted as debt');
    const fine = statements({ 'balance.operatingLeaseLiabilities': 50 * M });
    assert.ok(!dataChecks(fine).failed.some((x) => x.name === 'the lease liability is tagged at a different scale'));
    assert.equal(calculateFullScore(structuredClone(fine), 'Manufacturing').ruleEffects.leasesInDebt.lease, 50 * M, 'counted');
});
test('runtime: a consistent company has no failed check; a KO-shaped cash + STI and a quarter-only fact fail', () => {
    const ok = dataChecks(statements(), { gaap: gaapOf({ LiabilitiesAndStockholdersEquity: 900 * M }) });
    assert.deepEqual(ok.failed, []);
    assert.equal(ok.scope, 'identities');
    const ko = dataChecks(statements({ 'balance.shortTermInvestments': undefined, 'balance.cashAndShortTermInvestments': 86 * M }));
    assert.deepEqual(ko.failed.map((x) => x.name), ['cash + STI = its parts']);
    const st = statements();
    st.sources.origin = { 'income.revenue': st.sources.origin['income.revenue'] };
    const subs = { filings: { recent: { accessionNumber: ['A1'], form: ['10-K'], filingDate: ['2026-02-01'], reportDate: [END] } } };
    const quarter = { Revenues: { units: { USD: [fact(250 * M, END, { start: '2025-10-01' })] } } };
    const r = dataChecks(st, { gaap: quarter, submissions: subs });
    assert.equal(r.scope, 'identities and context');
    assert.ok(r.failed.some((x) => x.field === 'income.revenue'), 'a quarter is not the year');
});
test('runtime: the data-check fixture (total assets raised 10,000M on purpose) fails the balance-sheet identity', () => {
    const fx = JSON.parse(fs.readFileSync(new URL('../fixtures/datacheck/ZZTEST.json', import.meta.url), 'utf8'));
    const r = dataChecks(fx.statements);
    assert.deepEqual(r.failed.map((x) => x.name), ['assets = liabilities + equity']);
});
test('runtime: a fault inside a check is reported, never thrown', () => {
    const st = statements();
    Object.defineProperty(st.balance, 'totalAssets', { get() { throw new Error('boom'); } });
    const r = dataChecks(st);
    assert.match(r.error, /could not run: boom/);
    assert.deepEqual(r.failed, []);
});

out('split capex (report only)\n');
test('capex blank with two or more capital-spending investing lines is flagged (NEE before its FACE_LINES row); one line or capex read is not', () => {
    const rows = [
        { label: 'Net cash provided by operating activities', value: 12485e6 },
        { label: 'Capital expenditures of FPL', value: -8719e6, prefix: 'nee', element: 'CapitalExpendituresOfFPL' },
        { label: 'Independent power and other investments of NEER', value: -15332e6, prefix: 'nee', element: 'IndependentPowerInvestments' },
        { label: 'Nuclear fuel purchases', value: -553e6, prefix: 'us-gaap', element: 'PaymentsForProceedsFromNuclearFuel' },
        { label: 'Other capital expenditures', value: -2e6, prefix: 'nee', element: 'OtherCapitalExpenditures' },
        { label: 'Sale of independent power and other investments of NEER', value: 1115e6 },
        { label: 'Net cash used in investing activities', value: -23865e6 },
        { label: 'Capital expenditures of FPL', value: -8719e6 }   // the subsidiary's copy in a combined 10-K, past the total
    ];
    const r = splitCapex({ cashFlow: {} }, rows);
    assert.equal(r.status, 'flagged');
    assert.deepEqual(r.lines.map((l) => l.label), ['Capital expenditures of FPL', 'Independent power and other investments of NEER', 'Nuclear fuel purchases', 'Other capital expenditures']);
    assert.equal(splitCapex({ cashFlow: { capitalExpenditure: -24606e6 } }, rows).status, 'pass', 'capex read');
    assert.equal(splitCapex({ cashFlow: {} }, rows.filter((x) => !/NEER|Nuclear|Other capital/.test(x.label))).status, 'pass', 'one line: the face fallback reads it');
    assert.equal(splitCapex({ cashFlow: {} }, []).status, 'n/a');
});

out('independent ratios\n');
test('16 scored ratios, the information rows and Scale, written from the definitions', () => {
    assert.equal(RATIO_KEYS.length, 22);
    const r = independentRatios(statements());
    assert.equal(r.currentRatio, 1.25);
    assert.equal(r.netDebtToEBITDA, (300 - 70) / 185);   // (total debt - cash and short-term investments) / (operating income + D&A)
    assert.equal(r.liquidityCoverage, (70 + 0.5 * 140) / (30 + 40 + 0.5 * 20));   // revision 42: operating cash flow counts at half; revision 43: actual capex (40, not D&A's 35); revision 117: dividends at half
});
test('the independent recompute equals the engine on every batch fixture', () => {
    const { log, warn } = console;
    const bad = [];
    console.log = console.warn = () => {};
    try {
        for (const [name, f] of Object.entries(BATCH_FIXTURES)) {
            const engine = calculateFullScore(structuredClone(f), detectIndustry(f.profile?.sector, f.profile?.industry));
            for (const x of compareRatios(independentRatios(f), engine)) if (x.status === 'failed' || x.status === 'flagged') bad.push(`${name} ${x.field}: ${x.detail}`);
        }
    } finally { console.log = log; console.warn = warn; }
    assert.deepEqual(bad, [], 'R1 (revision 15): the quick ratio uses cash + short-term investments, like cash/assets and the coverage');
});

out(`\n${passed} passed, ${failed} failed\n`);
if (failed) process.exit(1);
