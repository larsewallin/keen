// XBRL (us-gaap) tag map for the canonical statements: fallback chains, period type and sign.
// Pure data, used by sec-adapter.js. A chain is tried in order; the first tag with a fact for the
// fiscal year wins and is stamped on the field. Composite fields (receivables, debt, liabilities,
// pre-tax income, D&A) are assembled in sec-adapter.js from the parts listed here.
//
// kind: 'D' duration (income / cash flow: a ~365-day period ending at the fiscal-year end),
//       'I' instant (balance sheet: at the fiscal-year end).
// sign: -1 where the canonical shape stores an outflow as a negative number (capex, dividends paid);
//       XBRL reports payments as positive amounts.

export const TAGS = Object.freeze({
    // ---- income statement ----
    'income.revenue': { kind: 'D', chain: ['Revenues', 'RegulatedAndUnregulatedOperatingRevenue', 'RevenueFromContractWithCustomerExcludingAssessedTax',
        'RevenueFromContractWithCustomerIncludingAssessedTax', 'SalesRevenueNet', 'SalesRevenueGoodsNet', 'SalesRevenueServicesNet'] },
    // revision 68 (owner, 2026-10-23; the blank-line audit, docs/blank-line-audit-2026-10.md): the cost-excluding-D&A tag (Fairway)
    'income.costOfRevenue': { kind: 'D', chain: ['CostOfRevenue', 'CostOfGoodsAndServicesSold', 'CostOfGoodsSold', 'CostOfGoodsAndServiceExcludingDepreciationDepletionAndAmortization', 'CostOfServices',
        'CostOfGoodsSoldExcludingDepreciationDepletionAndAmortization'] },
    'income.grossProfit': { kind: 'D', chain: ['GrossProfit'] },
    'income.operatingIncome': { kind: 'D', chain: ['OperatingIncomeLoss'] },
    // Attributable to the parent (consistent with parent equity in ROE). ProfitLoss only as a fallback.
    'income.netIncome': { kind: 'D', chain: ['NetIncomeLoss', 'ProfitLoss'] },
    // Gross interest expense (a value filed as negative is read as the expense: abs; stamped).
    // revision 68: InterestExpenseOther is not in the chain: it is often one part of the interest (URI: "other" interest, 0
    // in FY2014, beside a net interest line); sec-adapter.js reads it only as the last resort, above 0 (374Water: its only
    // interest line)
    'income.interestExpense': { kind: 'D', abs: true, chain: ['InterestExpense', 'InterestExpenseNonoperating', 'InterestAndDebtExpense', 'InterestExpenseDebt'] },
    'income.incomeTaxExpense': { kind: 'D', chain: ['IncomeTaxExpenseBenefit'] },
    'income.incomeBeforeTax': { kind: 'D', chain: ['IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest',
        'IncomeLossFromContinuingOperationsBeforeIncomeTaxesMinorityInterestAndIncomeLossFromEquityMethodInvestments'],
        sumOf: ['IncomeLossFromContinuingOperationsBeforeIncomeTaxesDomestic', 'IncomeLossFromContinuingOperationsBeforeIncomeTaxesForeign'] },

    // ---- cash flow statement ----
    'cashFlow.operatingCashFlow': { kind: 'D', chain: ['NetCashProvidedByUsedInOperatingActivities', 'NetCashProvidedByUsedInOperatingActivitiesContinuingOperations'] },
    'cashFlow.netDividendsPaid': { kind: 'D', sign: -1, chain: ['PaymentsOfDividends', 'PaymentsOfOrdinaryDividends'],
        sumOf: ['PaymentsOfDividendsCommonStock', 'PaymentsOfDividendsPreferredStockAndPreferenceStock'] },

    // ---- balance sheet ----
    // 'Cash' last: some filers tag only the cash part of cash and equivalents with it (TGT: 250 of 5,488).
    'balance.cashAndCashEquivalents': { kind: 'I', chain: ['CashAndCashEquivalentsAtCarryingValue', 'CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents', 'Cash'] },
    // Revision 15 (D2): OtherShortTermInvestments (PFE's and KO's face line) before the available-for-sale component
    // (PFE: 12,454 on the face vs 9,183 AFS debt securities in a note); held-to-maturity current securities last
    // (OLLI's face line). Only current-investment tags: MarketableSecurities without "Current" can be noncurrent.
    'balance.shortTermInvestments': { kind: 'I', chain: ['ShortTermInvestments', 'MarketableSecuritiesCurrent', 'OtherShortTermInvestments', 'AvailableForSaleSecuritiesDebtSecuritiesCurrent',
        'DebtSecuritiesHeldToMaturityAmortizedCostAfterAllowanceForCreditLossCurrent', 'HeldToMaturitySecuritiesCurrent',
        // revision 68 (the blank-line audit): three more current-securities tags (Intuit, 3M, Nike, DexCom; ADM; older filings);
        // MarketableSecurities (no "Current") only where the face prints it among current assets (sec-adapter.js; KHC)
        'DebtSecuritiesAvailableForSaleExcludingAccruedInterestCurrent', 'DebtSecuritiesCurrent', 'AvailableForSaleSecuritiesCurrent'] },
    // inventory: this chain, else the industry component tags summed (INVENTORY_PARTS below)
    // revision 68: the homebuilders' inventory totals (D.R. Horton's "Total inventory", Pulte's "House and land inventory")
    'balance.inventory': { kind: 'I', chain: ['InventoryNet', 'InventoryNetOfAllowancesCustomerAdvancesAndProgressBillings', 'PublicUtilitiesInventory', 'InventoryGross',
        'InventoryRealEstate', 'InventoryOperativeBuilders'] },
    'balance.totalCurrentAssets': { kind: 'I', chain: ['AssetsCurrent'] },
    'balance.totalAssets': { kind: 'I', chain: ['Assets'] },
    // Payables rule (decision 2026-10-14, data verification D7): TRADE payables, for DPO. A line that also holds
    // accrued liabilities (AccountsPayableAndAccruedLiabilitiesCurrent) is read only when no trade-payables tag
    // exists; XOM's trade payables (36,049, a note line) are kept over its face line "Accounts payable and accrued
    // liabilities" (60,911). The completeness and FMP checks will keep flagging such cases as a definition difference.
    'balance.accountPayables': { kind: 'I', chain: ['AccountsPayableCurrent', 'AccountsPayableTradeCurrent', 'AccountsPayableCurrentAndNoncurrent', 'AccountsPayableAndAccruedLiabilitiesCurrent'] },
    'balance.totalCurrentLiabilities': { kind: 'I', chain: ['LiabilitiesCurrent'] },
    // revision 68 (the blank-line audit): partnerships' and LLCs' equity, after the stockholders' tags (MarkWest, Western Midstream)
    'balance.totalStockholdersEquity': { kind: 'I', chain: ['StockholdersEquity', 'StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest',
        'PartnersCapital', 'MembersEquity', 'PartnersCapitalIncludingPortionAttributableToNoncontrollingInterest'] },
    'balance.totalEquity': { kind: 'I', chain: ['StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest', 'StockholdersEquity',
        'PartnersCapitalIncludingPortionAttributableToNoncontrollingInterest', 'PartnersCapital', 'MembersEquity'] },
    'balance.retainedEarnings': { kind: 'I', chain: ['RetainedEarningsAccumulatedDeficit'] }
});

// D&A: one fixed rule aimed at the cash-flow add-back. companyfacts does not say which statement a fact
// comes from, and filers tag the narrower income-statement D&A and the cash-flow D&A with different total
// tags in no fixed order (MCD: DepreciationDepletionAndAmortization 457 on the income statement,
// DepreciationAndAmortization 2,199 on the cash-flow statement; TGT and OLLI the other way round). The
// cash-flow add-back is the most inclusive line, so the rule is: the LARGEST of the total tags below and
// of depreciation + intangibles amortisation (summed when either is tagged). The winning tag is stamped.
// Company-extension tags are not in companyfacts: a D&A tagged only that way is missing (fill-in remedy).
export const DA = Object.freeze({
    totals: ['DepreciationDepletionAndAmortization', 'DepreciationAmortizationAndAccretionNet', 'DepreciationAndAmortization'],
    parts: ['Depreciation', 'AmortizationOfIntangibleAssets']
});

// Capex: PP&E purchases only (CAT's equipment bought for leasing to others is not included: Known gaps).
// The largest total tag; with no total tag, the sum of the component PP&E purchase tags (airlines' flight
// equipment, oil and gas development / property, other PP&E: ALK 1,063 + 216 + 309).
// Revision 16: PaymentsForProceedsFromProductiveAssets (CLMB's "Purchase of equipment and leasehold improvements") is read
// only when no other capex tag exists (lastResort).
export const CAPEX = Object.freeze({
    lastResort: 'PaymentsForProceedsFromProductiveAssets',
    totals: ['PaymentsToAcquirePropertyPlantAndEquipment', 'PaymentsToAcquireProductiveAssets'],
    parts: ['PaymentsForFlightEquipment', 'PaymentsToAcquireOtherPropertyPlantAndEquipment', 'PaymentsToAcquireOtherProductiveAssets', 'PaymentsForCapitalImprovements',
        'PaymentsToExploreAndDevelopOilAndGasProperties', 'PaymentsToAcquireOilAndGasPropertyAndEquipment', 'PaymentsToAcquireOilAndGasProperty']
});

// Inventory with no total tag: the sum of the standard industry component tags (B2b, 2026-10-12): airline
// inventory (DAL, UAL), energy-related inventory (its total, else its parts) and supplies / parts (XOM 22,979
// + 3,323, POR 25 + 99, IDA 24 + 202; each equals FMP's inventory). Used only when no tag in the chain has a
// value. With none of these either, inventory is absent (VST tags none).
export const INVENTORY_PARTS = Object.freeze({
    airline: 'AirlineRelatedInventoryNet',
    energyTotal: 'EnergyRelatedInventory',
    energyParts: ['EnergyRelatedInventoryPetroleum', 'EnergyRelatedInventoryChemicals', 'EnergyRelatedInventoryNaturalGasInStorage',
        'EnergyRelatedInventoryCoal', 'EnergyRelatedInventoryOtherFossilFuel', 'EnergyRelatedInventoryGasStoredUnderground'],
    supplies: ['OtherInventorySupplies', 'InventoryPartsAndComponentsNetOfReserves']
});

// Operating income fallback (decisions 2026-10-12): when the filing has no OperatingIncomeLoss, operating
// income = revenue - total costs and expenses (CostsAndExpenses), stamped "derived: revenue - total costs
// and expenses" and scored in the "derivable" input state, ONLY when it differs from pre-tax income by more
// than pretaxTolerance (0.1%, relative). Equal to pre-tax income means the total costs include interest and
// other non-operating items (CVX, BURL, RRC), so it is not operating income: missing (fill-in remedy), as
// it is with no pre-tax income to check against or no total-costs tag. Never pre-tax income + interest.
export const OPERATING_INCOME_FALLBACK = Object.freeze({ totalCosts: 'CostsAndExpenses', pretaxTolerance: 0.001 });
// Revision 27 (2026-10-17, docs/data-check-review-notes-2026-10-16.md, owner's decisions):
//  - OPERATING_FROM_GROSS_PROFIT: with no operating-income line, operating income = gross profit - the operating-expense
//    lines printed between gross profit and pre-tax income on the face, only when that set is complete: gross profit -
//    the operating expenses +/- the non-operating lines equals the printed pre-tax income (within pretaxTolerance). Each
//    line is valued from companyfacts by its element (never by its printed sign); a line is non-operating by its element
//    name (nonOperating), income-positive when the name says income or gain (incomePositive). Stamped "derived" (BBW).
//  - PRETAX_FACE_ONLY: the oil-and-gas results-of-operations pre-tax tag, read as pre-tax income only when it is the
//    face's pre-tax line (RRC); elsewhere it is a supplementary disclosure.
//  - INTEREST_PAID: when no gross or net interest expense is tagged, cash interest paid from the cash-flow supplement,
//    stamped "approximate: interest paid (cash flow statement)" (KFRC).
export const OPERATING_FROM_GROSS_PROFIT = Object.freeze({
    grossProfit: 'GrossProfit',
    nonOperating: /Interest|Nonoperating|OtherIncome|OtherExpense|InvestmentIncome|GainLoss|EquityMethod|ForeignCurrency|ForeignExchange|DebtExtinguishment/,
    incomePositive: /IncomeExpense|^GainLoss|Income$|IncomeNet$|InvestmentIncome/,
    subtotal: /^(OperatingExpenses|CostsAndExpenses|CostOfRevenue|CostOfGoodsAndServicesSold|NonoperatingIncomeExpense)$/,
    // revision 34: an interest line printed above a total tagged OperatingExpenses makes that total "total expenses and
    // other income" (FCFS, LOW, GCP), not operating expenses
    interestAbove: /Interest|InvestmentIncome/
});
export const PRETAX_FACE_ONLY = Object.freeze(['ResultsOfOperationsIncomeBeforeIncomeTaxes']);
export const INTEREST_PAID = Object.freeze(['InterestPaidNet', 'InterestPaid']);
// Revision 37 (owner, 2026-10-19; KBH): interest incurred, capitalised and expensed, when no interest expense is filed
// (homebuilders capitalise their interest into inventory and print no interest-expense line). InterestCostsIncurred is
// the total by definition; the real-estate tag holds the capitalised interest incurred, all of it when nothing is
// expensed. Read before cash interest paid (an accrual figure, like interest expense); stamped approximate.
export const INTEREST_INCURRED = Object.freeze(['InterestCostsIncurred', 'RealEstateInventoryCapitalizedInterestCostsIncurred']);
// Approximate tier (decision 2026-10-12, B3 (v)): with no operating-income line and no valid revenue - total
// costs, operating income = pre-tax income + interest expense, stamped "approximate: pre-tax income + interest
// expense (includes non-operating items)" and scored in the "derivable (approximate)" state. Never when an
// operating-income line exists; missing when pre-tax income or interest expense is blank.

// Total current receivables (trade + other), as FMP reports them: the largest of the total tags and of
// trade receivables plus every other current receivable line the filing tags (a total smaller than its
// parts is a mis-tag: EHC tags its 6 of other receivables as AccountsAndOtherReceivablesNetCurrent).
// Revision 15 (D3): AccountsNotesAndLoansReceivableNetCurrent is a total (CVX's face line, 18,075, includes notes and
// other receivables), not a trade line. Contract receivables and unbilled receivables are usually PART of the trade
// line (an ASC 606 disclosure: CAT's 9,402 inside 10,920; VST's unbilled 924 inside 2,323; POR's 180 inside 460), so
// they are added only when larger than the trade line, when they cannot be part of it (AR: "Accrued revenue" 473.5
// beside "Accounts receivable" 33.8). Smaller separate face lines are a reviewed exception (ADDED_LINES, IDA).
export const RECEIVABLES = Object.freeze({
    totals: ['AccountsAndOtherReceivablesNetCurrent', 'ReceivablesNetCurrent', 'AccountsNotesAndLoansReceivableNetCurrent'],
    trade: ['AccountsReceivableNetCurrent'],
    other: ['NontradeReceivablesCurrent', 'OtherReceivablesNetCurrent', 'UnbilledContractsReceivable', 'NotesAndLoansReceivableNetCurrent', 'AccountsReceivableRelatedPartiesCurrent'],
    otherIfLarger: ['ContractWithCustomerReceivableAfterAllowanceForCreditLossCurrent', 'UnbilledReceivablesCurrent']
});

// Debt: finance leases included, operating leases excluded (operating-lease payments are in OCF).
//   short-term debt:
//     1. DebtCurrent                                     (short-term debt + current maturities incl. finance leases)
//     2. LongTermDebtAndCapitalLeaseObligationsCurrent    (+ short-term borrowings)
//     3. LongTermDebtCurrent + short-term borrowings + FinanceLeaseLiabilityCurrent (a separately tagged
//        current finance-lease principal is added; stamped)
//     short-term borrowings = ShortTermBorrowings, else CommercialPaper + OtherShortTermBorrowings
//   long-term debt:
//     1. LongTermDebtAndCapitalLeaseObligations           (noncurrent, incl. finance leases)
//     2. LongTermDebtNoncurrent + FinanceLeaseLiabilityNoncurrent
//     3. LongTermDebt - LongTermDebtCurrent
//   4. (each side) only when none of the above is tagged: the debt-instrument tags (senior notes,
//      convertible debt, notes payable) plus the separately tagged finance-lease liability. Filers without
//      a debt total tag them this way (VIAV convertible notes, SM senior notes).
//   Guards (generic, each stamped on the field):
//     - Refinanced short-term debt: when ShortTermDebtRefinancedAmount is tagged, DebtCurrent is the gross
//       note subtotal before the reclassification to long-term (CVX: 10,918 gross, 9,941 reclassified, 977 on
//       the balance sheet), so short-term debt = DebtCurrent - refinanced amount (the long-term line already
//       holds it).
//     - Double-tagged borrowings: when the filer's own total (DebtLongtermAndShorttermCombinedAmount) shows
//       that short-term borrowings are already inside current maturities (case 2/3 sum exceeds the total by
//       at least the borrowings), the borrowings are counted once (LITE: the same 1,597 convertible notes are
//       tagged as both).
//     - Finance-lease liability tagged only as a total (FinanceLeaseLiability, no current / noncurrent split,
//       and no lease-inclusive debt tag): the total is added to long-term debt; its current part is unknown,
//       so 12-month coverage does not see it (MSFT 66,594 in other liabilities).
//     - Current maturities with no consolidated tag (revision 15, D1): when none of DebtCurrent,
//       LongTermDebtAndCapitalLeaseObligationsCurrent and LongTermDebtCurrent is tagged but long-term debt is,
//       the principal due in the next twelve months from the filer's own maturity table
//       (LongTermDebtMaturitiesRepaymentsOfPrincipalInNextTwelveMonths) is the current maturities, on a
//       consolidated basis (CAT: the face shows 35 + 7,085 per segment only, no consolidated fact; the table
//       says 7,120). Principal, not carrying amount: stamped.
//     - Current debt classified inside long-term debt (revision 15, D8, decision 2026-10-14): when the filer's
//       LongTermDebt total equals LongTermDebtNoncurrent (within half the current amount) while LongTermDebtCurrent is
//       tagged AND its maturity table shows that amount not due in the next twelve months (reclassified), the current tags
//       (current maturities and short-term borrowings) are inside the noncurrent line (MCD: 798 of borrowings and
//       725 of current maturities "classified as Long-term debt ... supported by a long-term line of credit"). They are
//       counted once: kept in short-term debt, since they fall due within a year and a backing credit line counts only
//       as evidenced additional data, and taken out of long-term debt.
//   No debt tag at all: debt is absent (missing), never assumed 0: a debt-free filer and one that tags
//   its debt with a company extension look the same in companyfacts.
// companyfacts does not carry the ASC 842 "extensible list" that names the balance-sheet line holding a
// finance-lease liability, so case 3 cannot tell whether that liability already sits inside the debt line
// (a possible double count; reported per company and listed in Known gaps).
export const DEBT = Object.freeze({
    currentTotal: 'DebtCurrent',
    currentWithLeases: 'LongTermDebtAndCapitalLeaseObligationsCurrent',
    currentLtd: 'LongTermDebtCurrent',
    shortBorrowings: 'ShortTermBorrowings',
    shortBorrowingParts: ['CommercialPaper', 'OtherShortTermBorrowings'],
    currentFinanceLease: 'FinanceLeaseLiabilityCurrent',
    noncurrentWithLeases: 'LongTermDebtAndCapitalLeaseObligations',
    noncurrentLtd: 'LongTermDebtNoncurrent',
    noncurrentFinanceLease: 'FinanceLeaseLiabilityNoncurrent',
    ltdTotal: 'LongTermDebt',
    refinanced: 'ShortTermDebtRefinancedAmount',
    combinedTotal: 'DebtLongtermAndShorttermCombinedAmount',
    maturityNext12: 'LongTermDebtMaturitiesRepaymentsOfPrincipalInNextTwelveMonths',
    financeLeaseTotal: 'FinanceLeaseLiability',
    // revision 37: a borrowings total by definition ("including the current and noncurrent portions, carrying value ...
    // of all notes and loans payable"), read when no other debt line is (KBH prints it as "Notes payable" on an
    // unclassified balance sheet); short-term = the maturity table's next twelve months, else short-term debt stays missing.
    // Revision 39: NotesPayable, by definition "including the current and noncurrent portions, aggregate carrying amount of
    // all types of notes payable", the same kind of total (DHI prints "Notes payable" 5,965.5 on an unclassified balance
    // sheet; its Note on notes payable totals 5,965.5 with 1.6B due in fiscal 2026). The first tag filed is read.
    notesAndLoansTotal: ['NotesAndLoansPayable', 'NotesPayable'],
    // revision 16: line-of-credit balances (KFRC's LongTermLineOfCredit; LinesOfCreditCurrent, LineOfCredit), read only
    // in the instrument case, i.e. when no debt total tag exists (a total may already include the revolver)
    // revision 68 (the blank-line audit): LoansPayableCurrent (Lifeloc), ConvertibleSubordinatedDebtNoncurrent (Blonder Tongue);
    // DebtInstrumentCarryingAmount only as a printed face line, as long-term debt (International Shipholding; it is a note
    // disclosure elsewhere)
    currentInstruments: ['SeniorNotesCurrent', 'ConvertibleDebtCurrent', 'ConvertibleNotesPayableCurrent', 'NotesPayableCurrent', 'LinesOfCreditCurrent'],
    // revision 68: LoansPayableCurrent is never added to the instruments above: it is read alone where it is the printed line
    // and they are not (with no printed statements: where none of them is tagged); Energy Fuels prints it and its note tags the
    // two parts: one line, not two; Performant tags it only in a note: not read
    currentLoansAlone: 'LoansPayableCurrent',
    noncurrentInstruments: ['SeniorLongTermNotes', 'ConvertibleDebtNoncurrent', 'ConvertibleNotesPayable', 'LongTermNotesPayable', 'LongTermLineOfCredit', 'LineOfCredit', 'ConvertibleSubordinatedDebtNoncurrent'],
    noncurrentFaceOnly: ['DebtInstrumentCarryingAmount']
});

// Interest expense (revision 15, D5): when the chain reaches InterestExpenseDebt (interest on debt only), the
// separately tagged finance-lease interest is added: File counts finance leases as debt, so their interest belongs in
// EBITDA / interest too (WMT: debt 2,318 + finance lease 383 on the face). Not with the broader tags, which include it.
export const INTEREST_FINANCE_LEASE = Object.freeze({ debtOnly: 'InterestExpenseDebt', add: 'FinanceLeaseInterestExpense' });

// No borrowings filed (revision 16, decision 2026-10-14): total debt is read as a filed zero ("defined zero") only when
// EVERY borrowing signal is absent: no instant tag with a positive value matching BORROWING_SIGNAL (debt, line of
// credit, notes or loans payable, convertible notes, commercial paper, finance-lease liability) outside the excluded
// families (investments, capacities, rates, maturity schedules); no debt-like line on the face balance sheet (label with
// debt / borrowing / notes / loan / credit facility / line of credit, note references and receivables excluded); and
// interest expense absent or under 0.5% of revenue (the face's interest lines included). Needs the face statements:
// without them a missing debt line stays missing.
export const NO_BORROWINGS = Object.freeze({
    signal: /Debt|Borrowing|LineOfCredit|LinesOfCredit|NotesPayable|LoansPayable|BankLoans|ConvertibleNotes|CommercialPaper|FinanceLeaseLiability|SeniorNotes/,
    notSignal: /Securities|Investment|Receivable|Capacity|Maximum|Remaining|Available|Commitment|Fee|InterestRate|Rate$|Percentage|Unamortized|IssuanceCost|Discount|Premium|Maturities|PaymentsDue|FairValue|DeferredTax|Covenant|Term$|Collateral|Weighted|Number|Shares|Converted|ConversionPrice|Undiscounted|Increase|Decrease|Gain|Loss|Expense|Income|FaceAmount|Repurchase|LiabilitiesOtherThanLongtermDebt/,
    faceLabel: /debt|borrowing|\bnotes?\b|\bloans?\b|credit facility|line of credit|revolv/i,
    faceLabelNot: /receivable|lease|investment|securities/i,
    interestShare: 0.005
});
// Net interest (revision 16): with no gross interest tag, a net interest EXPENSE (InterestIncomeExpenseNonoperatingNet /
// InterestIncomeExpenseNet below 0) is read as interest expense, stamped derived (interest income netted). Several
// filers present only "Interest expense, net" (BOOT, GCO, DBI, TNC, HWKN, MYE, RCMT, DAL, AR, ATKR). A net interest
// INCOME tells nothing about the expense: left blank.
// Decision 2026-10-14 (still revision 16): with interest income tagged, gross interest expense = interest income - net
// (derived); without it, a net interest expense is used as it is, approximate ("net interest used; interest cover may be
// overstated", a medium flag).
export const NET_INTEREST = Object.freeze(['InterestIncomeExpenseNonoperatingNet', 'InterestIncomeExpenseNet']);
export const INTEREST_INCOME = Object.freeze(['InvestmentIncomeInterest', 'InterestIncomeOperating', 'InterestAndOtherIncome', 'InvestmentIncomeInterestAndDividend']);

// Face-line fallbacks (decision 2026-10-14, revision 16): a canonical line still blank after every tag rule is read from
// the filing's face statement when a line there carries a COMPANY-SPECIFIC tag (not us-gaap) and a matching label;
// distinct matching lines are summed (CAT's two interest-expense lines), a repeated label counts once (a combined
// 10-K's subsidiary copy), and capex needs exactly one matching line. Stamped "from the printed statement (company-specific
// tag)"; reverted if it makes an identity check fail. statement: which face statement; section: the current part of
// the balance sheet only.
export const FACE_FALLBACK = Object.freeze({
    'income.revenue': { statement: 'income', label: /^(net )?(sales|revenues?)$|^total (net )?(sales|revenues?)$/i, sign: 1 },
    'income.interestExpense': { statement: 'income', label: /^interest expense\b/i, not: /income|, net|\bnet\b/i, sign: 1 },
    'balance.netReceivables': { statement: 'balance', section: 'AssetsCurrent', label: /receivable/i, not: /tax|long-term|non-?current|notes receivable from|related part/i, sign: 1 },
    // revision 68: also a printed inventory line under a us-gaap tag outside the chain (a component tag used as the line:
    // NKE, SYY, AZO, ULTA), `standardTags`; with no line, the printed classes summed (sec-adapter.js)
    'balance.inventory': { statement: 'balance', section: 'AssetsCurrent', label: /^inventor|merchandise inventor|^inventories/i, not: /reserve/i, sign: 1, standardTags: true },
    // revision 68: a cost-of-revenue line printed under a company-specific tag (Atmos "Total purchased gas cost", Tops, Meta
    // Materials); one line, its printed total when there is one; the cost-vs-gross-profit check and the reviewed
    // not-comparable rows apply as to any cost line
    'income.costOfRevenue': { statement: 'income', label: /^(total )?(cost of (sales|revenues?|goods sold|products sold|goods and services sold|merchandise sold)|purchased gas cost|cost of gas)\b/i, not: /depreciation and amortization$/i, sign: 1, totalAllowed: true },
    'balance.accountPayables': { statement: 'balance', section: 'LiabilitiesCurrent', label: /accounts payable|trade payables|^payables/i, not: /related part|long-term/i, sign: 1 },
    'cashFlow.capitalExpenditure': { statement: 'cash', label: /purchases? of property|capital expenditures?|additions to property|acquisitions? of property|payments? (for|to acquire) property|purchases? of (fixed assets|plant|equipment)|property and equipment (purchases|additions)/i, not: /proceeds|sale|disposal|software|business|included in|accrued/i, sign: -1 }
});

// Total liabilities: the Liabilities tag, else total liabilities and equity minus total equity
// (redeemable / temporary equity then counts as a liability).
export const LIABILITIES = Object.freeze({ total: 'Liabilities', liabilitiesAndEquity: 'LiabilitiesAndStockholdersEquity' });

// Every tag the adapter can read (fixtures are trimmed to these).
export const ALL_TAGS = Object.freeze([...new Set([
    ...Object.values(TAGS).flatMap((t) => [...t.chain, ...(t.sumOf || [])]),
    ...DA.totals, ...DA.parts, ...CAPEX.totals, ...CAPEX.parts, CAPEX.lastResort,
    ...RECEIVABLES.totals, ...RECEIVABLES.trade, ...RECEIVABLES.other, ...RECEIVABLES.otherIfLarger,
    ...Object.values(DEBT).flat(), ...Object.values(LIABILITIES),
    'CashCashEquivalentsAndShortTermInvestments', OPERATING_INCOME_FALLBACK.totalCosts, INTEREST_FINANCE_LEASE.add, ...NET_INTEREST, ...INTEREST_INCOME,
    INVENTORY_PARTS.airline, INVENTORY_PARTS.energyTotal, ...INVENTORY_PARTS.energyParts, ...INVENTORY_PARTS.supplies,
    OPERATING_FROM_GROSS_PROFIT.grossProfit, ...PRETAX_FACE_ONLY, ...INTEREST_PAID, ...INTEREST_INCURRED
])]);

// Air traffic liability (2026-10-15, docs/airlines-step0-2026-10.md): passengers' prepaid tickets, read from the printed
// balance sheet for information only (cash net of it on airline files; never scored). A face line with one of these
// labels, or a line printed per member under an axis row with such a label (DAL, ALK: air traffic / loyalty).
export const AIR_TRAFFIC_LABEL = /air traffic liabilit|advance ticket sales|unearned transportation revenue|passenger tickets sold|transportation liabilit/i;
export function airTrafficLine(balanceRows = []) {
    const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
    const line = balanceRows.find((r) => !r.dimensional && isNum(r.value) && r.value > 0 && !/Axis$/.test(r.element || '') && AIR_TRAFFIC_LABEL.test(r.label || ''));
    if (line) return { value: line.value, label: line.label, tag: `${line.prefix}:${line.element}`, how: 'printed line' };
    const k = balanceRows.findIndex((r) => /Axis$/.test(r.element || '') && AIR_TRAFFIC_LABEL.test(r.label || ''));
    const member = k >= 0 ? balanceRows.slice(k + 1).find((r) => isNum(r.value)) : null;
    return member && member.value > 0 ? { value: member.value, label: balanceRows[k].label, tag: `${member.prefix}:${member.element}`, how: 'printed per member' } : null;
}

// Revision 34 (2026-10-19, owner's data rules; docs/data-rules-revision-34-2026-10.md):
//  - BANK: a balance sheet with bank deposits (us-gaap Deposits, or interest-bearing plus noninterest-bearing deposit
//    liabilities) of at least depositsShare of total liabilities and loans of at least loansShare of total assets is a
//    bank's: refused ("bank"), like the other companies the model does not describe (CASS: deposits 51% of liabilities,
//    loans 40% of assets). Customer deposits of non-banks are other tags and never count.
//  - FCF_FROM_DA: capital expenditure not filed and D&A filed: free cash flow = operating cash flow - D&A, stamped
//    approximate (D&A as maintenance capex; the 12-month coverage takes D&A the same way, the mirror of its rule for a
//    blank D&A).
//  - ALL_LIABILITIES_CURRENT: no current-liabilities subtotal, a current-assets subtotal, and every liability line on the
//    printed balance sheet is a current one (element name ending in Current) adding up to total liabilities (within
//    tolerance): current liabilities = total liabilities, stamped derived (CLRI).
//  - The no-borrowings rule (revision 16): interest expense no longer blocks a filed zero when the printed balance sheet
//    is complete (it prints total liabilities) and shows no borrowing line and no borrowing tag is filed; the interest is
//    noted in the stamp (UEC, BFLY: interest from other items, no borrowings at the year-end).
//  - OPERATING_FROM_GROSS_PROFIT with a printed total: gross profit - the printed total operating expenses
//    (OperatingExpenses), when the lines after it to pre-tax income are non-operating and reconcile (their sum, or their
//    last line as their printed total) to the printed pre-tax income (CLRI).
export const BANK = Object.freeze({
    deposits: ['Deposits'], depositParts: ['InterestBearingDepositLiabilities', 'NoninterestBearingDepositLiabilities'],
    loans: ['LoansAndLeasesReceivableNetReportedAmount', 'LoansAndLeasesReceivableNetOfDeferredIncome', 'FinancingReceivableExcludingAccruedInterestAfterAllowanceForCreditLoss', 'LoansReceivableNetReportedAmount',
        // revision 46 (owner, 2026-10-22, #202 rule 3): loans before the allowance, where the net figure is not tagged (COF)
        'FinancingReceivableExcludingAccruedInterestBeforeAllowanceForCreditLoss'],
    // revision 46: the printed balance sheet's loans line where no loans tag above is filed (WFC: "Net loans" under its own
    // tag, wfc:FinancingReceivableAndNetInvestmentInLease...AfterAllowanceForCreditLoss): a row whose element names
    // financing receivables or loans and whose label is the loans line
    faceLoans: { element: /^(FinancingReceivable|LoansAndLeasesReceivable|LoansReceivable)(?!.*HeldForSale)/, label: /^(total |net )?loans( and leases)?(,? net)?( of allowance.*)?$/i },
    depositsShare: 0.25, loansShare: 0.10
});
export const ALL_LIABILITIES_CURRENT = Object.freeze({ tolerance: 0.005 });

// Revision 42 (owner, 2026-10-20 and 2026-10-21; docs/scale-errors-step0-2026-10.md, docs/scoring-revision-42-step0-2026-10.md):
//  - SCALE.aboveTotalAssets: a D&A or capex candidate (the tags and sums of DA and CAPEX above) larger than total assets is
//    a tag filed at the wrong scale (ATRION FY2019: Depreciation 10,733M against DepreciationAndAmortization 10.85M); it is
//    not read, and the largest of the rest is; none left: the line is blank. The bound, total assets, is judgment (the
//    year's charge on assets that sit inside total assets). Skipped where the scale-mismatch check fails (its premise,
//    correctly read total assets, does not hold: Hill-Rom FY2021).
//  - SCALE.mismatchBelow: total assets below this share of revenue (an asset turnover above 1,000) fail the runtime data
//    check "the balance sheet and income statement are tagged at different scales" (verify/checks.js); a high flag, the
//    score still given. Judgment.
export const SCALE = Object.freeze({ aboveTotalAssets: true, mismatchBelow: 0.001 });
export const scaleMismatch = (st) => {
    const ta = st?.balance?.totalAssets, rev = st?.income?.revenue;
    return typeof ta === 'number' && Number.isFinite(ta) && typeof rev === 'number' && Number.isFinite(rev) && rev > 0 && ta < rev * SCALE.mismatchBelow;
};

// Non-scoring standard lines (owner, 2026-10-20, brief 2.4; canonical.js CANONICAL_INFO_FIELDS): net property, plant and
// equipment (the tags the reading hint reads, revision 28) and depreciation on its own (never a D&A total: it includes the
// amortisation of intangibles). The first tag filed wins.
export const EXTRA_LINES = Object.freeze({
    propertyPlantEquipmentNet: ['PropertyPlantAndEquipmentNet', 'PropertyPlantAndEquipmentAndFinanceLeaseRightOfUseAssetAfterAccumulatedDepreciationAndAmortization', 'PublicUtilitiesPropertyPlantAndEquipmentNet'],
    depreciation: ['Depreciation', 'DepreciationNonproduction']
});
// Work-order step 7, part A (owner, 2026-10-23): the lines the industry master's NEW ratios read, information only (no
// score reads them; outside the fingerprint), each stamped with its tag. The first tag filed wins; the chains were chosen
// from the tags the beta seven's filers use (scripts/lookback, 2,916 latest 10-Ks; docs/step7-new-ratios-2026-10.md).
//   - operating lease cost ("rent" in fixed-charge cover): the operating lease cost (ASC 842) or, before it, rent expense;
//     never the total lease cost (it adds finance-lease, variable and short-term cost);
//   - contract assets, current (underbillings, unbilled receivables): ASC 606, or before it costs and estimated earnings in
//     excess of billings; the unsplit contract-asset tag and the unbilled tags after the current ones;
//   - contract liabilities, current (overbillings, current deferred revenue); the unsplit totals only when no noncurrent
//     part is tagged (they would include it), stamped "unsplit";
//   - contract liabilities, noncurrent (noncurrent deferred revenue);
//   - goodwill; intangible assets other than goodwill (the total, else finite-lived plus indefinite-lived);
//   - capitalised software (cash paid to develop or buy software, read positive).
export const NEW_RATIO_LINES = Object.freeze({
    operatingLeaseCost: Object.freeze({ kind: 'D', tags: ['OperatingLeaseCost', 'OperatingLeaseExpense', 'OperatingLeasesRentExpenseNet', 'LeaseAndRentalExpense'] }),
    contractAssetsCurrent: Object.freeze({ kind: 'I', tags: ['ContractWithCustomerAssetNetCurrent', 'CostsInExcessOfBillingsOnUncompletedContractsOrProgramsExpectedToBeCollectedWithinOneYear', 'ContractWithCustomerAssetNet', 'UnbilledReceivablesCurrent', 'UnbilledContractsReceivable'] }),
    contractLiabilitiesCurrent: Object.freeze({ kind: 'I', tags: ['ContractWithCustomerLiabilityCurrent', 'DeferredRevenueCurrent', 'BillingsInExcessOfCostCurrent', 'DeferredRevenueAndCreditsCurrent'], unsplit: ['ContractWithCustomerLiability', 'DeferredRevenue'] }),
    contractLiabilitiesNoncurrent: Object.freeze({ kind: 'I', tags: ['ContractWithCustomerLiabilityNoncurrent', 'DeferredRevenueNoncurrent', 'DeferredRevenueAndCreditsNoncurrent'] }),
    goodwill: Object.freeze({ kind: 'I', tags: ['Goodwill'] }),
    intangibleAssets: Object.freeze({ kind: 'I', tags: ['IntangibleAssetsNetExcludingGoodwill'], sumOf: ['FiniteLivedIntangibleAssetsNet', 'IndefiniteLivedIntangibleAssetsExcludingGoodwill'] }),
    capitalizedSoftware: Object.freeze({ kind: 'D', tags: ['PaymentsToDevelopSoftware', 'PaymentsForSoftware', 'PaymentsToAcquireSoftware'], positive: true }),
    // Master v1.1 step 6 (owner, 2026-10-23): the lines of the NEW ratios still unread (LINES_VERSION 4), information only.
    // E1's EBITDAX: exploration expense (dry-hole costs included where filed) and impairment of oil and gas properties
    explorationExpense: Object.freeze({ kind: 'D', tags: ['ExplorationExpense', 'ResultsOfOperationsExpenseExploration', 'ExplorationAbandonmentAndImpairmentExpense'], positive: true }),
    oilAndGasImpairment: Object.freeze({ kind: 'D', tags: ['ImpairmentOfOilAndGasProperties', 'ResultsOfOperationsImpairmentOfOilAndGasProperties'], positive: true }),
    // U1 / U2's CFO before working capital: the cash-flow statement's total change in operating assets and liabilities, as
    // tagged (an increase in operating capital is positive and lowers operating cash flow); never summed from its parts
    operatingCapitalChange: Object.freeze({ kind: 'D', tags: ['IncreaseDecreaseInOperatingCapital'] }),
    // G1's DSCR and A1's term debt coverage: current maturities of long-term debt (and finance leases), apart from
    // short-term borrowings; A1's cash taxes paid (net of refunds, as tagged)
    currentMaturities: Object.freeze({ kind: 'I', tags: ['LongTermDebtCurrent', 'LongTermDebtAndCapitalLeaseObligationsCurrent'], positive: true }),
    incomeTaxesPaid: Object.freeze({ kind: 'D', tags: ['IncomeTaxesPaidNet', 'IncomeTaxesPaid'] })
});
