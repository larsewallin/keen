// A complete, internally consistent company for correction tests: every statement line the engine
// or the correction cascade reads is present, and every identity holds exactly (the batch fixtures
// omit most statement lines). Units: raw dollars.
const B = 1e9;

// EBITDA (scored) = 5.2 operating income + 1.4 D&A = 6.6; FMP-style reported EBITDA 6.9 (reference only).
// Total debt = 1.5 + 12 + 1.3 leases.
export function richCompany(over = {}) {
    const f = {
        profile: { companyName: 'Rich Industrial', sector: 'Industrials', industry: 'Specialty Industrial Machinery' },
        ratios: {
            currentRatioTTM: 1.45, quickRatioTTM: 0.95, cashRatioTTM: 0.32, cashConversionCycleTTM: 95,
            daysOfSalesOutstandingTTM: 58, daysOfInventoryOutstandingTTM: 80, daysOfPayablesOutstandingTTM: 43,
            debtEquityRatioTTM: 0.9, returnOnEquityTTM: 0.22, receivablesTurnoverTTM: 6.3, grossProfitMarginTTM: 0.31,
            netProfitMarginTTM: 0.09, returnOnAssetsTTM: 0.07, assetTurnoverTTM: 0.78, inventoryTurnoverTTM: 4.6
        },
        income: {
            revenue: 40 * B, costOfRevenue: 27.6 * B, grossProfit: 12.4 * B, operatingIncome: 5.2 * B, ebitdaReported: 6.9 * B,
            netIncome: 3.6 * B, bottomLineNetIncome: 3.6 * B, interestExpense: 0.55 * B, depreciationAndAmortization: 1.4 * B,
            incomeTaxExpense: 0.9 * B, incomeBeforeTax: 4.5 * B
        },
        balance: {
            cashAndCashEquivalents: 4 * B, shortTermInvestments: 0.5 * B, cashAndShortTermInvestments: 4.5 * B, netReceivables: 6.4 * B, inventory: 6.1 * B,
            totalCurrentAssets: 18 * B, accountPayables: 3.3 * B, shortTermDebt: 1.5 * B, totalCurrentLiabilities: 12.4 * B,
            longTermDebt: 12 * B, totalDebt: 14.8 * B, netDebt: 10.8 * B, totalAssets: 51 * B, totalLiabilities: 34.6 * B,
            totalEquity: 16.4 * B, totalStockholdersEquity: 16.2 * B, totalLiabilitiesAndTotalEquity: 51 * B, retainedEarnings: 11 * B
        },
        cashFlow: { operatingCashFlow: 5.6 * B, capitalExpenditure: -1.6 * B, freeCashFlow: 4 * B, depreciationAndAmortization: 1.4 * B, netDividendsPaid: -1.2 * B },
        // revision 42: two previous profitable years, so the profit-record ceilings do not hold this company (statements
        // without a history hold them since revision 42)
        history: [{ periodEnd: '2024-12-31', operatingIncome: 5 * B, operatingCashFlow: 5.4 * B, revenue: 38 * B }, { periodEnd: '2023-12-31', operatingIncome: 4.8 * B, operatingCashFlow: 5.1 * B, revenue: 36 * B }]
    };
    for (const [section, vals] of Object.entries(over)) { if (Array.isArray(vals)) f[section] = vals; else Object.assign(f[section] ??= {}, vals); }
    return f;
}
