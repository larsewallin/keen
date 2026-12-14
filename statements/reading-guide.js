// The reading guide (owner, 2026-10-22; docs/reading-guide-2026-10.md): Keen's definition of each upload line, one per
// line, used by the any-format reader's instructions, the review screen's help text and the gold set. Where the SEC
// path's tag choice differs from a definition, the difference is listed below with its measured effect
// (scripts/reading-guide/sec-differences.mjs) for the owner's decision; the SEC reader changes only with the guard and a
// scoring revision. Pure data; no network, no clock.
//
// A definition: { line, definition, includes[], excludes[], where, citeAs }
//   where:  'face' (the primary statements), 'face or notes', 'notes' (usually only in a note)
//   citeAs: words one of the cited labels must carry (the reader's "cited by name" check, any one of them), or null

const D = (line, definition, { includes = [], excludes = [], where = 'face', citeAs = null } = {}) =>
    Object.freeze({ line, definition, includes: Object.freeze(includes), excludes: Object.freeze(excludes), where, citeAs: citeAs && Object.freeze(citeAs) });

export const READING_GUIDE_VERSION = 1;

// The statements read: the reporting company's consolidated statements (the parent's, where several registrants file
// together), the latest fiscal year and the prior one, never a segment, quarterly or summary table.
export const GENERAL = Object.freeze([
    'Use the consolidated statements of the reporting company; where several registrants file together, the parent\'s. Never a subsidiary\'s, a segment table, a quarterly table or a summary in the management discussion.',
    'Every figure is cited as printed: page, label, amount (parentheses, commas and decimals kept), units as the page states them, the period-end of its column, and the sign with which it enters the line. A line built from several printed lines cites each part.',
    'Never compute, estimate or round a figure; never use one that is not printed on a page read. Keen computes its own lines (gross profit, cash and short-term investments, total debt, total liabilities, free cash flow) where they are not printed.',
    'Status: a value when cited; None when the statements show the company has no such item, or a line asked for only "if printed" is not printed; Not provided when the item likely exists but is not in the pages read.',
    'A part a full set of statements would show but these do not (a finance-lease liability, a current portion of debt) is None, with a flag on the line (owner, 2026-10-22, question 2).',
    'The face statement wins: where a face line and a note give different figures for the same item, the face line is used; a note is used for what the face does not split out.'
]);

export const LINES = Object.freeze([
    D('income.revenue', 'Total revenue: every operating revenue (net sales, services, fees, rentals, interest and finance revenue of a finance arm).',
        { includes: ['excise and sales taxes only where printed inside revenue'], excludes: ['other income, gains, equity-method income and interest income printed in a "revenues and other income" total'], citeAs: ['revenue', 'revenues', 'sales'] }),
    D('income.costOfRevenue', 'Total cost of revenue (cost of sales, cost of goods sold), as printed. None when the income statement prints no such line; never a total of operating costs in its place.',
        { citeAs: ['cost'] }),
    D('income.grossProfit', 'Gross profit (gross margin), only if printed as a line.', { citeAs: ['gross'] }),
    D('income.operatingIncome', 'Operating income (loss), as printed. Not provided when the income statement prints none: Keen approximates it from income before tax and interest expense (both years).',
        { citeAs: ['operating', 'income from operations'] }),
    D('income.netIncome', 'Net income (loss) attributable to the company (the parent\'s shareholders or owners).',
        { excludes: ['the noncontrolling interest\'s share ("including noncontrolling interests", "profit of consolidated and affiliated companies")'], citeAs: ['net income', 'net earnings', 'net loss', 'profit'] }),
    D('income.interestExpense', 'Interest expense charged to income: interest on debt and finance leases and other interest, after interest capitalised (a utility\'s allowance for borrowed funds used during construction), before interest income. A positive amount.',
        { includes: ['finance-lease interest printed on its own line', 'a net interest line only where nothing gross is printed (flagged)'], excludes: ['interest income', 'interest on operating leases'], where: 'face or notes', citeAs: ['interest'] }),
    D('income.incomeTaxExpense', 'Provision for income taxes (a benefit as negative). None for a pass-through entity with no tax line.', { citeAs: ['tax'] }),
    D('income.incomeBeforeTax', 'Income (loss) before income taxes, as printed.', { citeAs: ['before'] }),

    D('balance.cashAndCashEquivalents', 'Cash and cash equivalents available to the company.',
        { excludes: ['restricted cash (a company printing only restricted cash has cash of 0)', 'cash held for customers'], citeAs: ['cash'] }),
    D('balance.shortTermInvestments', 'Current investments readily turned into cash: short-term investments and current marketable securities, each printed current line summed.',
        { excludes: ['non-current investments', 'restricted investments', 'equity-method investments'], citeAs: ['investments', 'marketable securities', 'securities'] }),
    D('balance.cashAndShortTermInvestments', 'Only where cash and short-term investments are printed as one combined line; Keen adds the two otherwise.', { citeAs: ['cash'] }),
    D('balance.netReceivables', 'Every current receivable on the balance sheet, net of allowances: trade, unbilled or accrued revenue, other receivables, finance receivables, and the receivables of consolidated VIEs.',
        { excludes: ['income taxes receivable', 'long-term receivables', 'receivables printed inside "prepaid and other current assets" unless split out'], citeAs: ['receivable', 'receivables'] }),
    D('balance.inventory', 'Inventories: every printed inventory line summed (merchandise, materials and supplies, fuel). Where inventory sits inside another current-asset line, the amount a note states.',
        { where: 'face or notes', citeAs: ['inventor', 'materials', 'supplies', 'fuel'] }),
    D('balance.totalCurrentAssets', 'Total current assets, as printed.', { citeAs: ['current assets'] }),
    D('balance.totalAssets', 'Total assets, as printed.', { citeAs: ['assets'] }),
    D('balance.accountPayables', 'Trade payables: amounts owed to suppliers for goods and services, including related-party payables labelled as trade.',
        { excludes: ['accrued liabilities', 'notes payable', 'payables to equity companies or affiliates not labelled as trade'], where: 'face or notes', citeAs: ['payable', 'payables'] }),
    D('balance.totalCurrentLiabilities', 'Total current liabilities, as printed.', { citeAs: ['current liabilities'] }),
    D('balance.shortTermDebt', 'Only where all short-term debt is printed as one line; otherwise the three parts below.', { citeAs: ['debt', 'borrowings'] }),
    D('balance.shortTermBorrowings', 'Short-term borrowings: notes payable, commercial paper, lines of credit and receivables financing presented as borrowings (all segments, a finance arm\'s included).',
        { citeAs: ['borrowings', 'commercial paper', 'notes payable', 'financing', 'debt'] }),
    D('balance.currentPortionOfLongTermDebt', 'Current maturities of long-term debt (all segments, a finance arm\'s included).', { citeAs: ['current', 'due within', 'due currently'] }),
    D('balance.currentFinanceLeaseLiabilities', 'The current part of finance-lease liabilities (often only in the leases note). None, with a flag, where no finance lease is printed anywhere.',
        { where: 'face or notes', citeAs: ['finance lease', 'capital lease'] }),
    D('balance.longTermDebt', 'Long-term debt, non-current, plus the non-current part of finance-lease liabilities (often in the leases note).',
        { excludes: ['operating lease liabilities', 'the current part of finance leases (short-term debt)'], where: 'face or notes', citeAs: ['debt', 'borrowings', 'notes', 'finance lease'] }),
    D('balance.totalDebt', 'Only where total debt is printed as one line with no split.', { citeAs: ['debt'] }),
    D('balance.totalLiabilities', 'Total liabilities, if printed (Keen computes it otherwise).', { citeAs: ['liabilities'] }),
    D('balance.totalStockholdersEquity', 'Equity attributable to the company\'s shareholders or owners (members\' or partners\' capital).',
        { excludes: ['the noncontrolling interest', 'redeemable (temporary) equity'], citeAs: ['equity', 'capital', 'deficit'] }),
    D('balance.totalEquity', 'Total equity including the noncontrolling interest.', { citeAs: ['equity', 'capital', 'deficit'] }),
    D('balance.retainedEarnings', 'Retained earnings (accumulated deficit negative). Not provided for a pass-through entity that prints no split.', { citeAs: ['retained', 'deficit', 'reinvested'] }),
    D('balance.operatingLeaseLiabilities', 'Operating lease liabilities, current and non-current (ASC 842). None when the company states it has no operating leases.', { where: 'face or notes', citeAs: ['operating lease'] }),
    D('balance.operatingLeaseLiabilitiesCurrent', 'The current part of operating lease liabilities (display only).', { where: 'face or notes', citeAs: ['operating lease'] }),

    D('cashFlow.operatingCashFlow', 'Net cash provided by (used in) operating activities.', { citeAs: ['operating activities', 'operations'] }),
    D('cashFlow.capitalExpenditure', 'Payments for property, plant and equipment, cited as printed (usually in parentheses): every investing line buying fixed assets, including equipment leased to others and, for oil and gas producers, drilling and development and property acquisitions, proved and unproved.',
        { excludes: ['business acquisitions', 'purchases of investments', 'capitalised software only where printed apart from fixed assets'], citeAs: ['property', 'capital expenditure', 'equipment', 'additions', 'drilling', 'acquisitions of oil'] }),
    D('cashFlow.freeCashFlow', 'Only if printed.', { citeAs: ['free cash'] }),
    D('cashFlow.depreciationAndAmortization', 'Depreciation and amortisation added back in operating activities. Where the add-back also carries other items ("and other", accretion), the depreciation and amortisation the income statement or notes print, where they do.',
        { excludes: ['accretion of asset retirement obligations', 'impairments', 'amortisation of debt costs'], where: 'face or notes', citeAs: ['depreciation', 'amortization', 'amortisation', 'depletion'] }),
    D('cashFlow.netDividendsPaid', 'Dividends paid to shareholders (common and preferred) in financing activities; a pass-through entity\'s tax distributions included. Cited as printed.', { citeAs: ['dividend', 'distribution'] }),

    D('income.equityMethodIncome', 'Equity in earnings of unconsolidated affiliates, only where printed below income before tax (the net-income check).'),
    D('income.discontinuedOperations', 'Income (loss) from discontinued operations, net of tax (the net-income check).'),
    D('income.netIncomeToNoncontrolling', 'Net income attributable to the noncontrolling interest (the net-income check).'),
    D('balance.noncontrollingInterest', 'The noncontrolling interest in equity (the balance check).'),
    D('balance.temporaryEquity', 'Redeemable or temporary equity printed between liabilities and equity (the balance check).'),
    D('balance.totalLiabilitiesAndEquity', 'Total liabilities and equity, as printed (the balance check).'),
    D('bank.deposits', 'Customer deposits held (the bank test).'),
    D('bank.loans', 'Loans and leases receivable (the bank test).'),
    D('fixedAssets.propertyPlantEquipmentNet', 'Property, plant and equipment, net (both year-ends).', { citeAs: ['property'] }),
    D('fixedAssets.depreciation', 'Depreciation apart from amortisation, where printed.', { where: 'face or notes' }),
    D('fixedAssets.additionsToFixedAssets', 'Additions to fixed assets, from the fixed-asset note.', { where: 'notes' })
]);
export const GUIDE = Object.freeze(Object.fromEntries(LINES.map((d) => [d.line, d])));

// Where the SEC path's choice differs from the guide, found on the gold set (any-format step 0, run 2). Each case puts
// the guide's printed figures ($M, Keen's signs) on the SEC read of that gold company; `sec` is what the SEC path reads
// today ($M; the script refuses to run if the recorded SEC value has moved). proposal: the definition was ambiguous in
// step 0 and the guide's choice is Claude's proposal. No SEC reader change without the owner, the guard and a revision.
const C = (ticker, guide, sec) => Object.freeze({ ticker, guide: Object.freeze(guide), sec: Object.freeze(sec) });
export const SEC_DIFFERENCES = Object.freeze([
    { id: 'finance-lease-current', line: 'balance.shortTermDebt', proposal: false,
        guide: 'The current part of finance leases is short-term debt.',
        sec: 'A finance-lease total printed without its split is counted long-term (MSFT).',
        cases: [C('MSFT', { 'balance.shortTermDebt': 13517, 'balance.longTermDebt': 93371 }, { 'balance.shortTermDebt': 9227, 'balance.longTermDebt': 97661 })] },
    { id: 'finance-lease-noncurrent', line: 'balance.longTermDebt', proposal: false,
        guide: 'Non-current finance leases are long-term debt, also when printed only in the leases note.',
        sec: 'The finance-lease tag is not read where the company does not tag it (IDA; XOM\'s finance leases with equity companies).',
        cases: [C('IDA', { 'balance.longTermDebt': 3547.733 }, { 'balance.longTermDebt': 3331.038 }), C('XOM', { 'balance.longTermDebt': 34350 }, { 'balance.longTermDebt': 34241 })] },
    { id: 'parent-equity', line: 'balance.totalStockholdersEquity', proposal: false,
        guide: 'Equity attributable to the company, without the noncontrolling interest.',
        sec: 'Falls back to total equity including the noncontrolling interest where the parent\'s equity is not tagged (UNH).',
        cases: [C('UNH', { 'balance.totalStockholdersEquity': 94110 }, { 'balance.totalStockholdersEquity': 100090 })] },
    { id: 'parent-net-income', line: 'income.netIncome', proposal: false,
        guide: 'Net income attributable to the company.',
        sec: 'Falls back to net income including the noncontrolling interest (ProfitLoss) where the parent\'s is not tagged (AR, CAT).',
        cases: [C('AR', { 'income.netIncome': 634.418 }, { 'income.netIncome': 674.567 }), C('CAT', { 'income.netIncome': 8884 }, { 'income.netIncome': 8882 })] },
    { id: 'restricted-cash', line: 'balance.cashAndCashEquivalents', proposal: false,
        guide: 'Restricted cash is not cash; a company printing only restricted cash has cash of 0.',
        sec: 'Falls back to cash including restricted cash where no plain cash tag exists (AR).',
        cases: [C('AR', { 'balance.cashAndCashEquivalents': 0 }, { 'balance.cashAndCashEquivalents': 210 })] },
    { id: 'vie-receivables', line: 'balance.netReceivables', proposal: false,
        guide: 'Receivables of consolidated VIEs are receivables.',
        sec: 'Reads the receivables tag, without the VIE line (DUK).',
        cases: [C('DUK', { 'balance.netReceivables': 4230 }, { 'balance.netReceivables': 4214 })] },
    { id: 'marketable-securities', line: 'balance.shortTermInvestments', proposal: false,
        guide: 'Current marketable securities printed on their own line are short-term investments, added to the short-term investments line.',
        sec: 'Takes the first tag of its chain (ShortTermInvestments) and not the current marketable securities beside it (KO); the printed combined line does not include them either.',
        cases: [C('KO', { 'balance.shortTermInvestments': 5536, 'balance.cashAndShortTermInvestments': 15806 }, { 'balance.shortTermInvestments': 3602, 'balance.cashAndShortTermInvestments': 13872 })] },
    { id: 'revenue-other-income', line: 'income.revenue', proposal: false,
        guide: 'Revenue without other income and equity-company income printed in a "revenues and other income" total.',
        sec: 'Reads the Revenues tag, which is the total with other income (XOM).',
        cases: [C('XOM', { 'income.revenue': 323905 }, { 'income.revenue': 332238 })] },
    { id: 'face-lease-interest', line: 'income.interestExpense', proposal: false,
        guide: 'The face statement\'s finance-lease interest line wins over a note\'s figure.',
        sec: 'Adds the finance-lease interest tag (383, from a note), not the face line (481) (WMT).',
        cases: [C('WMT', { 'income.interestExpense': 2799 }, { 'income.interestExpense': 2701 })] },
    { id: 'capex-leased-equipment', line: 'cashFlow.capitalExpenditure', proposal: true,
        guide: 'Equipment bought to lease to others is capital expenditure (the cash leaves either way).',
        sec: 'Reads capital expenditure excluding equipment leased to others (CAT).',
        cases: [C('CAT', { 'cashFlow.capitalExpenditure': -4286 }, { 'cashFlow.capitalExpenditure': -2821 })] },
    { id: 'capex-unproved-property', line: 'cashFlow.capitalExpenditure', proposal: true,
        guide: 'An oil and gas producer\'s additions to unproved properties are capital expenditure, as its proved property acquisitions are.',
        sec: 'Sums drilling, other property and property acquisitions, without unproved property additions (AR).',
        cases: [C('AR', { 'cashFlow.capitalExpenditure': -1073.25 }, { 'cashFlow.capitalExpenditure': -944.003 })] },
    { id: 'receivables-financing', line: 'balance.shortTermBorrowings', proposal: true,
        guide: 'Receivables financing presented as a borrowing is short-term debt.',
        sec: 'Reads short-term borrowings without the accounts receivable financing line (VST).',
        cases: [C('VST', { 'balance.shortTermDebt': 4226 }, { 'balance.shortTermDebt': 3001 })] }
].map((d) => Object.freeze({ ...d, cases: Object.freeze(d.cases) })));

// The step-0 cases the guide decides as the SEC path already reads them: the reader's instructions change, the SEC path
// does not (no score effect).
export const AS_SEC = Object.freeze([
    { line: 'cashFlow.depreciationAndAmortization', ticker: 'MSFT', note: 'the add-back "Depreciation, amortization, and other" carries other items: the notes\' depreciation plus amortisation (39.0 billion)' },
    { line: 'cashFlow.depreciationAndAmortization', ticker: 'AR', note: 'accretion is not D&A: the income statement\'s depletion, depreciation and amortisation' },
    { line: 'income.interestExpense', ticker: 'IDA', note: 'interest after the allowance for borrowed funds used during construction (168.2 million)' },
    { line: 'balance.netReceivables', ticker: 'IDA', note: 'income taxes receivable is not a receivable for Keen' },
    { line: 'balance.accountPayables', ticker: 'XOM', note: 'payables to equity companies are not trade payables' },
    { line: 'balance.longTermDebt', ticker: 'AAPL', note: 'finance leases printed only in a note are debt (the note page must be read)' },
    { line: 'balance.inventory', ticker: 'UNH', note: 'inventory inside another current-asset line: the amount the note states' }
].map(Object.freeze));
