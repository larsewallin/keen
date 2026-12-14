// FMP "stable" API -> legacy v3 shape adapter.
// FMP retired /api/v3 on 2025-08-31. The stable endpoints renamed a few fields
// and moved others between endpoints; this restores the shape scoring-engine/
// was written against, so the engine needs no changes.
//
// Stable endpoints used (all take ?symbol=):
//   /stable/profile, /stable/ratios-ttm, /stable/key-metrics-ttm,
//   /stable/income-statement?limit=1, /stable/balance-sheet-statement?limit=1,
//   /stable/cash-flow-statement?limit=1

// Fields the engine reads from `ratios` that now live in key-metrics-ttm.
const RATIOS_FROM_KEY_METRICS = [
    'cashConversionCycleTTM', 'daysOfSalesOutstandingTTM',
    'daysOfInventoryOutstandingTTM', 'daysOfPayablesOutstandingTTM',
    'returnOnEquityTTM', 'returnOnAssetsTTM'
];

// meta.fetchedAt: when the raw responses were fetched (the cache entry's time), recorded in `sources`.
export function normalizeFmpData({ profile, ratios, keyMetrics, income, balance, cashFlow, history }, meta = {}) {
    const p = profile || {}, r = ratios || {}, k = keyMetrics || {}, b = balance || {};

    const normRatios = { ...r };
    // renamed: debtEquityRatioTTM -> debtToEquityRatioTTM
    if (normRatios.debtEquityRatioTTM === undefined) normRatios.debtEquityRatioTTM = r.debtToEquityRatioTTM;
    // moved: ratios-ttm -> key-metrics-ttm (never overwrite a value ratios-ttm still provides)
    for (const f of RATIOS_FROM_KEY_METRICS) {
        if (normRatios[f] === undefined && k[f] !== undefined) normRatios[f] = k[f];
    }

    return {
        // renamed: mktCap -> marketCap
        profile: { ...p, mktCap: p.mktCap ?? p.marketCap },
        ratios: normRatios,
        // EBITDA is computed by the engine as operating income + D&A; FMP's own figure is kept as
        // ebitdaReported for reference only (never scored).
        income: (({ ebitda, ...rest }) => ({ ...rest, ebitdaReported: ebitda ?? null }))(income || {}),
        // renamed: accountReceivables -> accountsReceivables (only used as a fallback by the engine)
        balance: { ...b, accountReceivables: b.accountReceivables ?? b.accountsReceivables },
        cashFlow: cashFlow || {},
        // revision 42: earlier fiscal years, when the raw data carries them (the offline fixtures; FMP's own data never
        // does, so an FMP file holds the profit-record ceilings)
        ...(Array.isArray(history) ? { history: history.map((y) => ({ ...y })) } : {}),
        // Where each input came from. Statement fields are the latest annual filing; ratio fields are
        // FMP's trailing-twelve-month figures. `fields` holds per-field overrides written later by
        // corrections ("corrected" / "filled in") and the EBITDA restatement ("restated").
        sources: {
            statements: { period: income?.period ?? null, date: income?.date ?? null, fiscalYear: income?.fiscalYear ?? null },
            fetchedAt: meta.fetchedAt ?? null,
            fields: {}
        }
    };
}
