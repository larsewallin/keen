// Revision 28: key lines read from the printed statements by role and label (statements/faceRoles.js). Synthetic
// statements and printed rows; never calls SEC. Run: node statements/faceRoles.test.js
import assert from 'node:assert/strict';
import { applyFaceRoles } from './faceRoles.js';

const out = process.stdout.write.bind(process.stdout);
let passed = 0, failed = 0;
function test(name, fn) {
    try { fn(); passed++; out(`  ✓ ${name}\n`); }
    catch (e) { failed++; out(`  ✗ ${name}\n      ${String(e.message).split('\n').slice(0, 6).join('\n      ')}\n`); }
}
const M = 1e6;
const row = (element, label, value, prefix = 'us-gaap') => ({ prefix, element, label, value, dimensional: false });
// TLRY FY2026 in miniature: D&A printed as "Amortization", capex as "Investment in capital and intangible assets" under a
// company tag; the rendering holds no income-statement lines
function statements() {
    return {
        income: { revenue: 821 * M, costOfRevenue: 580 * M, grossProfit: 241 * M, operatingIncome: -50 * M, netIncome: -121 * M, interestExpense: 30 * M },
        balance: { cashAndCashEquivalents: 222 * M, netReceivables: 121 * M, totalCurrentAssets: 689 * M, totalAssets: 2074 * M, accountPayables: 200 * M,
            totalCurrentLiabilities: 280 * M, shortTermDebt: 14 * M, longTermDebt: 199 * M, totalDebt: 213 * M, totalLiabilities: 585 * M, totalStockholdersEquity: 1489 * M, retainedEarnings: -4847 * M },
        cashFlow: { operatingCashFlow: -69 * M, netDividendsPaid: 0 },
        sources: { fields: {}, origin: {} }
    };
}
const cash = [row('ProfitLoss', 'Net loss', -121 * M), row('AdjustmentForAmortization', 'Amortization', 67.6 * M),
    row('AmortizationOfFinancingCosts', 'Amortization of debt issuance costs', 2 * M), row('NetCashProvidedByUsedInOperatingActivities', 'Net cash used in operating activities', -69 * M),
    row('PaymentsToAcquireCapitalAndIntangibleAssets', 'Investment in capital and intangible assets', -33 * M, 'tlry'),
    row('PaymentsToAcquireBusinessesNetOfCashAcquired', 'Business acquisitions, net of cash acquired', -54 * M),
    row('NetCashProvidedByUsedInInvestingActivities', 'Net cash used in investing activities', -83 * M)];
const balance = [row('CashAndCashEquivalentsAtCarryingValue', 'Cash and cash equivalents', 222 * M), row('AccountsReceivableNetCurrent', 'Accounts receivable, net', 121 * M),
    row('AssetsCurrent', 'Total current assets', 689 * M), row('Assets', 'Total assets', 2074 * M), row('ShortTermBorrowings', 'Bank indebtedness', 14 * M),
    row('LiabilitiesCurrent', 'Total current liabilities', 280 * M), row('Liabilities', 'Total liabilities', 585 * M)];

out('\nrevision 28: printed-statement reading\n');
test('TLRY: D&A and capex read from the printed cash-flow statement by label; financing-cost amortization and acquisitions never', () => {
    const st = statements();
    const { filled } = applyFaceRoles(st, { rows: { balance, income: [], cash } });
    assert.equal(st.cashFlow.depreciationAndAmortization, 67.6 * M);
    assert.equal(st.cashFlow.capitalExpenditure, -33 * M);
    assert.equal(st.cashFlow.freeCashFlow, -102 * M, 'free cash flow follows');
    assert.match(st.sources.fields['cashFlow.depreciationAndAmortization'], /^from the printed statement \(by label\): "Amortization" \(us-gaap:AdjustmentForAmortization\)$/);
    assert.deepEqual(filled.map((f) => f.path).sort(), ['cashFlow.capitalExpenditure', 'cashFlow.depreciationAndAmortization']);
});
test('the rendering missing or empty: nothing is read, the statements stay as the tag rules left them (never a guess)', () => {
    for (const face of [null, undefined, {}, { rows: null }, { rows: { balance: [], income: [], cash: [] } }]) {
        const st = statements(), before = structuredClone(st);
        const { filled } = applyFaceRoles(st, face);
        assert.deepEqual(filled, []); assert.deepEqual(st, before);
    }
});
test('a statement the rendering does not hold is not read: no income statement, so operating income stays blank', () => {
    const st = statements(); delete st.income.operatingIncome;
    applyFaceRoles(st, { rows: { balance, income: [], cash } });
    assert.equal(st.income.operatingIncome, undefined);
});
test('receivables: a complete balance sheet with no receivable line reads 0, stamped; a balance sheet cut short never does', () => {
    const noRec = balance.filter((r) => !/Receivable/.test(r.element));
    const a = statements(); delete a.balance.netReceivables;
    applyFaceRoles(a, { rows: { balance: noRec, income: [], cash } });
    assert.equal(a.balance.netReceivables, 0); assert.equal(a.sources.fields['balance.netReceivables'], 'not on the printed statement (read as 0)');
    const b = statements(); delete b.balance.netReceivables;
    applyFaceRoles(b, { rows: { balance: noRec.filter((r) => r.element !== 'LiabilitiesCurrent'), income: [], cash } });
    assert.equal(b.balance.netReceivables, undefined, 'no current liabilities on the rendering: not read');
});
test('debt and capex are never read as 0 when not printed (they failed the guard)', () => {
    const st = statements(); delete st.cashFlow.capitalExpenditure; delete st.balance.shortTermDebt; delete st.balance.longTermDebt; delete st.balance.totalDebt;
    const bal = balance.filter((r) => r.element !== 'ShortTermBorrowings');
    applyFaceRoles(st, { rows: { balance: bal, income: [], cash: cash.filter((r) => !/Capital/.test(r.element)) } });
    assert.equal(st.cashFlow.capitalExpenditure, undefined); assert.equal(st.balance.shortTermDebt, undefined); assert.equal(st.balance.totalDebt, undefined);
});
test('a reviewed data exception is never read over (UNH: a partial cost line read as absent on purpose)', () => {
    const st = statements(); delete st.income.costOfRevenue;
    st.sources.fields['income.costOfRevenue'] = 'exception: cost line not comparable (reviewed)';
    applyFaceRoles(st, { rows: { balance, income: [row('CostOfRevenue', 'Cost of revenue', 500 * M)], cash } });
    assert.equal(st.income.costOfRevenue, undefined);
});
test('rows printed per member under an axis are parts, never the line (KRUS: food costs alone are not cost of revenue)', () => {
    const st = statements(); delete st.income.costOfRevenue;
    const income = [row('Revenues', 'Sales', 821 * M), row('ProductOrServiceAxis', 'Food and Beverage Costs', null, 'srt'),
        row('CostOfGoodsAndServicesSold', 'Cost of goods and services sold', 80 * M), row('OperatingCostsAndExpenses', 'Total restaurant operating costs', 600 * M)];
    applyFaceRoles(st, { rows: { balance, income, cash } });
    assert.equal(st.income.costOfRevenue, undefined);
});
test('a tag that names another concept is never read, whatever the label (an after-tax result labelled "income from operations")', () => {
    const st = statements(); delete st.income.operatingIncome;
    applyFaceRoles(st, { rows: { balance, income: [row('IncomeLossFromContinuingOperations', 'Income (loss) from operations', -90 * M)], cash } });
    assert.equal(st.income.operatingIncome, undefined);
});
test('plausibility: a D&A larger than half of revenue and assets is not read', () => {
    const st = statements(); delete st.cashFlow.depreciationAndAmortization;
    applyFaceRoles(st, { rows: { balance, income: [], cash: [row('DepreciationDepletionAndAmortization', 'Depreciation and amortization', 5000 * M), ...cash.slice(3)] } });
    assert.equal(st.cashFlow.depreciationAndAmortization, undefined);
});


out('\nrevision 30: borrowings the tags missed\n');
// a balance sheet with current and noncurrent sections; borrowing rows passed in
const sheet = (cur, non) => ({ rows: { balance: [row('AssetsCurrent', 'Total current assets', 689 * M), row('Assets', 'Total assets', 2074 * M),
    row('AccountsPayableCurrent', 'Accounts payable', 200 * M), ...cur, row('LiabilitiesCurrent', 'Total current liabilities', 280 * M), ...non,
    row('Liabilities', 'Total liabilities', 900 * M)], income: [], cash: [] } });
const withDebt = (short, long, origin = {}) => { const st = statements(); Object.assign(st.balance, { shortTermDebt: short, longTermDebt: long, totalDebt: short + long, totalLiabilities: 900 * M, totalStockholdersEquity: 1174 * M }); st.sources.origin = origin; return st; };
test('a company read as "no borrowings" that prints convertible notes: the printed notes are read, stamped (MIRM)', () => {
    const st = withDebt(0, 0, { 'balance.totalDebt': 'defined zero: no borrowings filed (read as zero) (no ConvertibleNotesPayable tag)' });
    applyFaceRoles(st, sheet([], [row('ConvertibleLongTermNotesPayable', 'Convertible notes payable, net, noncurrent', 309.8 * M)]));
    assert.equal(st.balance.totalDebt, 309.8 * M); assert.equal(st.balance.longTermDebt, 309.8 * M);
    assert.match(st.sources.fields['balance.totalDebt'], /^from the printed statement \(borrowings the tags missed\): "Convertible notes payable, net, noncurrent"/);
});
test('a revolver under a tag the rules did not read is added; rows under the tags read count once (BFAM, JBSS)', () => {
    const st = withDebt(6 * M, 44 * M, { 'balance.shortTermDebt': 'SEC 10-K FY2025, sum of LongTermDebtCurrent', 'balance.longTermDebt': 'SEC 10-K FY2025, tag LongTermDebtNoncurrent' });
    applyFaceRoles(st, sheet([row('LinesOfCreditCurrent', 'Revolving credit facility borrowings', 33.6 * M), row('LongTermDebtCurrent', 'Current maturities of long-term debt', 6 * M), row('BankOverdrafts', 'Bank overdraft', 0.2 * M)],
        [row('LongTermDebtNoncurrent', 'Long-term debt, less current maturities', 44 * M)]));
    assert.equal(st.balance.shortTermDebt, 39.8 * M); assert.equal(st.balance.longTermDebt, 44 * M); assert.equal(st.balance.totalDebt, 83.8 * M);
});
test('the same borrowings printed under other tags add nothing (FLYE: total unchanged, split as printed)', () => {
    const st = withDebt(0.094 * M, 5.882 * M, { 'balance.shortTermDebt': 'SEC 10-K FY2026, sum of LongTermDebtCurrent', 'balance.longTermDebt': 'SEC 10-K FY2026, LongTermDebt - LongTermDebtCurrent' });
    applyFaceRoles(st, sheet([row('ShortTermBankLoansAndNotesPayable', 'Short-term loan payables', 3.936 * M), row('LongTermDebtCurrent', 'Current portion of long-term loan payables', 0.094 * M)],
        [row('LongTermLoansPayable', 'Long-term loan payables', 1.946 * M)]));
    assert.equal(Math.round(st.balance.totalDebt), Math.round(5.976 * M)); assert.equal(Math.round(st.balance.shortTermDebt), Math.round(4.03 * M));
});
test('a convertible note under a wrong tag is read by its label; "net of deferred financing costs" does not make it deferred (CRMD)', () => {
    const st = withDebt(0.596 * M, 0.881 * M, { 'balance.shortTermDebt': 'SEC 10-K FY2025, sum of FinanceLeaseLiabilityCurrent', 'balance.longTermDebt': 'SEC 10-K FY2025, sum of ConvertibleNotesPayable + FinanceLeaseLiabilityNoncurrent' });
    applyFaceRoles(st, sheet([row('FinanceLeaseLiabilityCurrent', 'Financing lease liability, short-term', 0.596 * M)],
        [row('DeferredTaxLiabilitiesOther', 'Convertible senior notes, net of deferred financing costs', 144.626 * M), row('FinanceLeaseLiabilityNoncurrent', 'Finance lease liabilities, net of current', 0.586 * M)]));
    assert.ok(st.balance.totalDebt > 145 * M, `total ${st.balance.totalDebt}`);
});
test('finance leases read from a note stay on top of the printed borrowings the tags missed (TLRY)', () => {
    const st = withDebt(13.88 * M, 199.211 * M, { 'balance.shortTermDebt': 'SEC 10-K FY2026, sum of ShortTermBorrowings + FinanceLeaseLiabilityCurrent', 'balance.longTermDebt': 'SEC 10-K FY2026, sum of ConvertibleDebtNoncurrent + FinanceLeaseLiabilityNoncurrent' });
    applyFaceRoles(st, sheet([row('ShortTermBorrowings', 'Bank indebtedness', 8.775 * M), row('SecuredDebtCurrent', 'Current portion of long-term debt', 18.16 * M)],
        [row('SecuredLongTermDebt', 'Long-term debt', 120.425 * M), row('ConvertibleDebtNoncurrent', 'Convertible debentures payable', 79.529 * M)]));
    assert.equal(Math.round(st.balance.shortTermDebt / 1e3), 32040); assert.equal(Math.round(st.balance.totalDebt / 1e3), 351676);
});
test('not borrowings: other liabilities net of current, earnouts, severance, operating and finance lease totals, deferred items, preferred stock', () => {
    const st = withDebt(0, 0, { 'balance.totalDebt': 'defined zero: no borrowings filed (read as zero)' });
    applyFaceRoles(st, sheet([row('BusinessCombinationContingentConsiderationLiabilityCurrent', 'Current portion of earnout liability', 5 * M), row('SeverancePayableCurrent', 'Severance payable, current portion', 0.4 * M, 'bgsf'), row('OperatingAndFinanceLeaseLiabilityCurrent', 'Operating and finance lease liability, current', 9 * M, 'co')],
        [row('OtherLiabilitiesNoncurrent', 'Other liabilities, net of current portion', 40 * M), row('DeferredRevenueNoncurrent', 'Deferred revenue', 12 * M), row('PreferredStockValue', 'Preferred stock', 30 * M)]));
    assert.equal(st.balance.totalDebt, 0);
});
test('a noncurrent line under a tag that includes the current maturities is the total (HE: no double count)', () => {
    const st = withDebt(125 * M, 160 * M, { 'balance.shortTermDebt': 'SEC 10-K FY2025, sum of LongTermDebtCurrent', 'balance.longTermDebt': 'SEC 10-K FY2025, LongTermDebt - LongTermDebtCurrent' });
    applyFaceRoles(st, sheet([row('LongTermDebtCurrent', 'Current portion of long-term debt, net', 125 * M)], [row('LongTermDebt', 'Long-term debt, net', 285 * M)]));
    assert.equal(st.balance.totalDebt, 285 * M);
});
test('a subtotal printed below its parts counts once (RGCO: "Notes payable" then "Long-term debt, net")', () => {
    const st = withDebt(0.8 * M, 0, { 'balance.shortTermDebt': 'SEC 10-K, sum of LongTermDebtCurrent' });
    applyFaceRoles(st, sheet([row('LongTermDebtCurrent', 'Current maturities of long-term debt', 0.8 * M)],
        [row('UnsecuredLongTermDebt', 'Notes payable', 136.955 * M), row('LongTermDebtNoncurrent', 'Long-term debt, net', 136.673 * M)]));
    assert.equal(Math.round(st.balance.totalDebt / 1e3), 137755);
});
test('a reviewed exception on a debt line is never read over; below 5% and $0.1M nothing changes', () => {
    const a = withDebt(10 * M, 100 * M); a.sources.fields['balance.longTermDebt'] = 'exception: reviewed';
    applyFaceRoles(a, sheet([], [row('NotesPayable', 'Notes payable', 300 * M)]));
    assert.equal(a.balance.totalDebt, 110 * M);
    const b = withDebt(10 * M, 100 * M, { 'balance.longTermDebt': 'SEC 10-K, tag LongTermDebtNoncurrent' });
    applyFaceRoles(b, sheet([], [row('LongTermDebtNoncurrent', 'Long-term debt', 100 * M), row('NotesPayableRelatedPartiesNoncurrent', 'Notes payable, related party', 4 * M)]));
    assert.equal(b.balance.totalDebt, 110 * M);
});

out('\nrevision 46: reading fixes (owner, 2026-10-22; debt counted consolidated)\n');
// an unclassified balance sheet: no current-liabilities subtotal, the liabilities between total assets and total liabilities
const unclassified = (rows) => ({ rows: { balance: [row('Assets', 'Total assets', 2074 * M), row('AccountsPayableCurrentAndNoncurrent', 'Accounts payable, including book overdrafts of $78,613', 300 * M), ...rows,
    row('Liabilities', 'Total liabilities', 900 * M)], income: [], cash: [] } });
const big = (st) => { Object.assign(st.balance, { totalAssets: 100000 * M, totalLiabilities: 90000 * M, totalStockholdersEquity: 10000 * M }); delete st.balance.totalCurrentAssets; return st; };
const uncl = (short, long, origin) => { const st = big(withDebt(short || 0, long || 0, origin)); delete st.balance.totalCurrentLiabilities; return st; };
test('an unclassified balance sheet: the printed borrowings are read, the mortgage arm\'s line with them (PHM: notes payable; MHO: senior notes)', () => {
    const st = uncl(0, 43.9 * M, { 'balance.longTermDebt': 'SEC 10-K FY2025, LongTermDebt - LongTermDebtCurrent' });
    applyFaceRoles(st, unclassified([row('FinancialServicesDebt', 'Financial Services debt', 532.338 * M, 'phm'), row('NotesPayable', 'Notes payable', 1631.098 * M)]));
    assert.equal(Math.round(st.balance.totalDebt / 1e3), 2163436, 'consolidated: notes payable + the mortgage arm\'s debt');
    assert.doesNotMatch(st.sources.fields['balance.totalDebt'], /Accounts payable/, '"including book overdrafts" does not make accounts payable a borrowing');
    const m = uncl(276.856 * M, 0, { 'balance.shortTermDebt': 'SEC 10-K FY2025, sum of LongTermDebtMaturitiesRepaymentsOfPrincipalInNextTwelveMonths (current maturities: ...)', 'balance.longTermDebt': 'SEC 10-K FY2025, sum of LineOfCredit' });
    applyFaceRoles(m, unclassified([row('LineOfCredit', 'Notes payable bank - homebuilding operations', 0), row('WarehouseAgreementBorrowings', 'Notes payable bank - financial services operations', 276.856 * M),
        row('SeniorNotesDue2028', 'Senior Notes due 2028 - net', 398.427 * M, 'mho'), row('SeniorNotesDue2030', 'Senior Notes due 2030 - net', 297.873 * M, 'mho')]));
    assert.equal(Math.round(m.balance.totalDebt / 1e3), 973156); assert.equal(Math.round(m.balance.shortTermDebt / 1e3), 276856, 'the current maturities as the tags read them');
});
test('an unclassified balance sheet: a row labelled short-term is current (DE: $63.9B consolidated, not the short-term borrowings alone)', () => {
    const st = uncl(13796 * M, 73 * M, { 'balance.shortTermDebt': 'SEC 10-K FY2025, tag DebtCurrent', 'balance.longTermDebt': 'SEC 10-K FY2025, sum of FinanceLeaseLiabilityNoncurrent' });
    applyFaceRoles(st, unclassified([row('DebtCurrent', 'Short-term borrowings', 13796 * M), row('SecuredDebt', 'Short-term securitization borrowings', 6596 * M), row('LongTermDebtAndFinanceLeasesNoncurrent', 'Long-term borrowings', 43544 * M, 'de')]));
    assert.equal(st.balance.totalDebt, 63936 * M); assert.equal(st.balance.shortTermDebt, 20392 * M); assert.equal(st.balance.longTermDebt, 43544 * M);
});
test('an unclassified balance sheet never reads over a reviewed captive-finance read (revision 45\'s rows stay as they are; LEN FY2020)', () => {
    const st = uncl(0, 4085 * M, {}); st.sources.fields['balance.totalDebt'] = 'derived: industrial debt only (captive finance, reviewed: LEN): Homebuilding $4.1B'; st.sources.fields['balance.longTermDebt'] = st.sources.fields['balance.totalDebt'];
    applyFaceRoles(st, unclassified([row('SeniorNotes', 'Senior notes and other debts payable', 4085 * M), row('WarehouseAgreementBorrowings', 'Notes and other debts payable - Financial Services', 1790 * M)]));
    assert.equal(st.balance.totalDebt, 4085 * M);
});
test('an unclassified balance sheet with debt missing: the printed total is read (CNH: "Debt")', () => {
    const st = uncl(undefined, undefined, {}); delete st.balance.shortTermDebt; delete st.balance.longTermDebt; delete st.balance.totalDebt;
    applyFaceRoles(st, unclassified([row('DebtAndCapitalLeaseObligations', 'Debt', 26762 * M)]));
    assert.equal(st.balance.totalDebt, 26762 * M);
});
test('an unclassified balance sheet with a borrowing tag under a heading\'s label is not read (TRN: "Partially-owned subsidiaries"; missing stays)', () => {
    const st = uncl(0, 0, {}); delete st.balance.totalDebt; delete st.balance.shortTermDebt; delete st.balance.longTermDebt;
    applyFaceRoles(st, unclassified([row('NotesPayable', 'Notes payable', 5965.5 * M), row('OtherBorrowings', 'Partially-owned subsidiaries', 1515.9 * M)]));
    assert.equal(st.balance.totalDebt, undefined);
});
test('an unclassified balance sheet with a borrowing printed only elsewhere (under an axis) is not read (AMP: long-term debt under its members; missing stays)', () => {
    const st = uncl(0, 0, {}); delete st.balance.totalDebt; delete st.balance.shortTermDebt; delete st.balance.longTermDebt;
    const face = unclassified([row('AdvancesFromFederalHomeLoanBanks', 'Short-term borrowings', 200 * M)]);
    face.rows.balance.push(row('LiabilitiesAndStockholdersEquity', 'Total liabilities and equity', 190904 * M), row('ConsolidatedEntitiesAxis', 'Ameriprise Financial', null), row('LongTermDebt', 'Long-term debt', 3077 * M));
    applyFaceRoles(st, face);
    assert.equal(st.balance.totalDebt, undefined);
    // the same debt line printed again under an axis (CNH's variable-interest entities) does not stop the read
    const c = uncl(0, 0, {}); delete c.balance.totalDebt; delete c.balance.shortTermDebt; delete c.balance.longTermDebt;
    const f2 = unclassified([row('DebtAndCapitalLeaseObligations', 'Debt', 26762 * M)]);
    f2.rows.balance.push(row('ConsolidatedEntitiesAxis', 'Variable Interest Entity, Primary Beneficiary', null), row('DebtAndCapitalLeaseObligations', 'Debt', 10025 * M));
    applyFaceRoles(c, f2);
    assert.equal(c.balance.totalDebt, 26762 * M);
});
test('a clearing house\'s performance bonds and guaranty fund contributions are not borrowings (CME)', () => {
    const st = withDebt(0, 0, { 'balance.shortTermDebt': 'SEC 10-K FY2025, sum of ShortTermBorrowings' }); st.balance.totalCurrentLiabilities = 170000 * M; st.balance.totalLiabilities = 180000 * M;
    applyFaceRoles(st, sheet([row('MarginDepositsAndGuarantyFundsLiabilitiesCurrent', 'Performance bonds and guaranty fund contributions', 159656.1 * M, 'cme'), row('ShortTermBorrowings', 'Short-term debt', 0)],
        [row('UnsecuredLongTermDebt', 'Long-term debt', 3422.3 * M)]));
    assert.equal(st.balance.totalDebt, 3422.3 * M); assert.equal(st.balance.shortTermDebt, 0);
});
test('a line printed only as its related-party parts is their sum; a line also printed without the axis is that line (APD)', () => {
    const st = big(withDebt(751 * M, 0, { 'balance.shortTermDebt': 'SEC 10-K FY2025, sum of LongTermDebtAndCapitalLeaseObligationsCurrent + ShortTermBorrowings' })); st.balance.totalCurrentLiabilities = 4218.6 * M;
    const face = sheet([row('ShortTermBorrowings', 'Short-term borrowings', 34.7 * M), row('LongTermDebtAndCapitalLeaseObligationsCurrent', 'Current portion of long-term debt', 716.3 * M)], [row('OtherLiabilitiesNoncurrent', 'Other noncurrent liabilities', 1348.1 * M)]);
    face.rows.balance.push(row('LiabilitiesAndStockholdersEquity', 'Total liabilities and equity', 41059.5 * M), row('RelatedPartyTransactionsByRelatedPartyAxis', 'Nonrelated Party', null), row('LongTermDebtAndCapitalLeaseObligations', 'Long-term debt', 16769.9 * M),
        row('RelatedPartyTransactionsByRelatedPartyAxis', 'Related Party', null), row('LongTermDebtAndCapitalLeaseObligationsCurrent', 'Current portion of long-term debt', 59 * M), row('LongTermDebtAndCapitalLeaseObligations', 'Long-term debt', 177.5 * M));
    applyFaceRoles(st, face);
    assert.equal(Math.round(st.balance.totalDebt / 1e5), 176984, 'short-term $751M + long-term $16,947.4M (the parts summed; the current part\'s related row is inside the printed $716.3M)');
    assert.equal(st.balance.shortTermDebt, 751 * M);
});

out(`\n${passed} passed, ${failed} failed\n`);
if (failed) process.exit(1);
