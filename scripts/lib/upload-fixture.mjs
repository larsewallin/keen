// The filled template fixture (Workstream 3 release 1, PR 2): a synthetic company (it does not exist) entered in the upload
// template, using every cell form the reader must handle: figures in thousands, negatives, a derived and an approximate
// figure, None and Not provided lines, the prior-year column, an earlier year, dates. The fixture workbook
// (statements/fixtures/upload-xlsx/filled-keen.xlsx) is built from it with ExcelJS; the same file re-saved by Excel,
// Google Sheets and Numbers must read back to exactly these template values (scripts/upload-template.test.mjs).
import { TEMPLATE_VERSION, TEMPLATE_LINES, STATUS } from '../../statements/upload-template.js';

const v = (value, status = STATUS.value) => ({ value, status });
const none = { value: null, status: STATUS.none }, np = { value: null, status: STATUS.notProvided };
const CURRENT = {
  'income.revenue': v(48000), 'income.costOfRevenue': v(38400), 'income.grossProfit': none, 'income.operatingIncome': v(3100), 'income.netIncome': v(1960),
  'income.interestExpense': v(420), 'income.incomeTaxExpense': v(630), 'income.incomeBeforeTax': v(2680),
  'income.equityMethodIncome': v(-40), 'income.discontinuedOperations': v(-50), 'income.netIncomeToNoncontrolling': none,
  'balance.cashAndCashEquivalents': v(2200), 'balance.shortTermInvestments': none, 'balance.cashAndShortTermInvestments': none,
  'balance.netReceivables': v(7400), 'balance.inventory': v(6100), 'balance.totalCurrentAssets': v(16300), 'balance.totalAssets': v(24500),
  'balance.accountPayables': v(4300), 'balance.totalCurrentLiabilities': v(8200), 'balance.shortTermDebt': none, 'balance.longTermDebt': v(5200),
  'balance.totalDebt': none, 'balance.totalLiabilities': v(13900), 'balance.totalStockholdersEquity': v(10600), 'balance.totalEquity': v(10600),
  'balance.retainedEarnings': v(8300, STATUS.derived),
  'balance.shortTermBorrowings': v(1500), 'balance.currentPortionOfLongTermDebt': v(600), 'balance.currentFinanceLeaseLiabilities': none,
  'balance.operatingLeaseLiabilities': v(3100), 'balance.operatingLeaseLiabilitiesCurrent': v(700),
  'balance.noncontrollingInterest': none, 'balance.temporaryEquity': none, 'balance.totalLiabilitiesAndEquity': v(24500),
  'bank.deposits': none, 'bank.loans': none,
  'cashFlow.operatingCashFlow': v(2900), 'cashFlow.capitalExpenditure': v(750), 'cashFlow.freeCashFlow': none,
  'cashFlow.depreciationAndAmortization': v(610, STATUS.approximate), 'cashFlow.netDividendsPaid': np,
  'fixedAssets.propertyPlantEquipmentNet': v(5400), 'fixedAssets.depreciation': v(560), 'fixedAssets.additionsToFixedAssets': v(820)
};
const PRIOR = {
  'balance.cashAndCashEquivalents': v(1900), 'balance.netReceivables': v(6900), 'balance.inventory': v(5800), 'balance.totalCurrentAssets': v(15100),
  'balance.totalAssets': v(23000), 'balance.totalLiabilities': v(13600), 'balance.totalStockholdersEquity': v(9400), 'balance.totalEquity': v(9400),
  'balance.retainedEarnings': v(-150), 'balance.shortTermInvestments': none, 'fixedAssets.propertyPlantEquipmentNet': v(5260),
  'income.revenue': v(45500), 'income.operatingIncome': v(-280), 'cashFlow.operatingCashFlow': np
};
export const FIXTURE_TEMPLATE = Object.freeze({
  version: TEMPLATE_VERSION,
  answers: {
    companyName: 'Example Supply Co. (synthetic)', industry: { choice: 'industrial-distribution' }, framework: 'US GAAP', currency: 'USD', units: 'thousands',
    basis: 'reviewed', fiscalYearStart: '2025-01-01', fiscalYearEnd: '2025-12-31', priorYearEnd: '2024-12-31', hasCashFlowStatement: true,
    yearsOfAccounts: 9, takesDeposits: false, bankruptcy: { filed: false }, goingConcern: { stated: false }
  },
  current: Object.fromEntries(TEMPLATE_LINES.map((l) => [l.key, CURRENT[l.key]])),
  prior: PRIOR,
  earlierYears: [{ periodEnd: '2023-12-31', revenue: 43000, operatingIncome: 2500, operatingCashFlow: 2200 }]
});
