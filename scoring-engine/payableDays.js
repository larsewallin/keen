// Revision 114 (owner, 2026-10-27; E1fp's B as BTLp, docs/package-step0-2026-10.md part B and check 2): payable days in
// Liquidity. Two items, scored only where their inputs are read, funded from the current ratio, quick ratio and cash /
// assets pro rata to their points (where an item is not scored, those three keep today's points: no item, no reweight, so a
// missing input never raises a score):
//   - the change in payable days (DPO) on the year: this year's DPO less the previous fiscal year's, both as filed (the
//     earlier year from statements.history, revision 110), lower is better, 1.5 points on CHANGE_BANDS (judgment);
//   - payable days against peers: this year's DPO on its sub-sector's row (30 or more profitable, established companies),
//     else its band group's, lower is better, 1 point (DPO_LEVEL_BANDS: Keen's own data, the revision-32 method).
// DPO = payables / cost of revenue x 365, read only where cost of revenue is at least half of revenue (MIN_COST_SHARE), in
// both years; the earlier year must end 330 to 400 days before this one. Numbers only; sources in the register.
const row = (excellent, good, fair, poor) => Object.freeze({ excellent, good, fair, poor });
export const PAYABLE_DAYS = Object.freeze({
    change: Object.freeze({ points: 1.5, bands: row(5, 12, 20, 30) }),
    level: Object.freeze({ points: 1 }),
    fundedFrom: Object.freeze(['currentRatio', 'quickRatio', 'cashToAssets']),
    category: 'liquidity',
    minCostShare: 0.5,
    priorYearDays: Object.freeze({ min: 330, max: 400 })
});
// DPO level rows (days, lower is better: p25 / p50 / p75 / p90 of profitable, established companies; wc103 and scores109,
// 2026-10-26), by sub-sector where it has 30 or more companies, else by band group
export const DPO_LEVEL_BANDS = Object.freeze({
  subsector: Object.freeze({
    B2: row(15.3, 30, 52.4, 102),
    H1: row(31.5, 41.1, 55.1, 71.4),
    M1: row(34, 45.6, 58.1, 71.9),
    M3: row(31, 44.4, 60.7, 82.5),
    P1: row(27.4, 39.1, 58.5, 83.6),
    P4: row(31.6, 47.8, 69, 89.1),
    R2: row(31.3, 41.9, 53, 66.7),
    R3: row(11.4, 26.6, 51.5, 103),
    T2: row(11.3, 22.6, 39.2, 62.7),
    T3: row(37.5, 53.3, 66.8, 85.5),
    V2: row(42.8, 54.1, 68.8, 98.9),
    V3: row(32.8, 45.8, 61.4, 80.1),
    W1: row(26, 38.6, 55, 73)
  }),
  group: Object.freeze({
    BusinessServices: row(14.3, 28.4, 46.9, 82.1),
    Consumer: row(26.8, 39.3, 58.6, 83.3),
    Healthcare: row(24.8, 36.8, 51.4, 70.1),
    Industrials: row(27.8, 41.1, 58.7, 79.4),
    Industrials_Wholesale: row(25.7, 38.4, 54.8, 72.7),
    Manufacturing: row(28.8, 41.8, 55.7, 71.5),
    Retail: row(22.7, 37.5, 51.1, 65.2),
    Technology: row(23.8, 41.1, 59.5, 78.1),
    Utilities_Regulated: row(11.4, 35.8, 52.7, 81.1)
  })
});
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const READ = new Set(['ok', 'derivable', 'derivable (approximate)']);
const dayMs = 24 * 3600 * 1000;
// this year's DPO where it counts (read, cost of revenue at least half of revenue), else null
export function dpoNow(data, dpoInput) {
    const rev = data.income?.revenue, cost = data.income?.costOfRevenue;
    if (!dpoInput || !READ.has(dpoInput.state) || !isNum(dpoInput.value)) return null;
    return isNum(rev) && rev > 0 && isNum(cost) && cost >= PAYABLE_DAYS.minCostShare * rev ? dpoInput.value : null;
}
// the previous fiscal year's DPO from the history (revision 110's lines), else null
export function dpoPrior(data) {
    const h = data.history?.[0], end = data.period?.end;
    if (!h || !end || !h.periodEnd) return null;
    const gap = (Date.parse(String(end).slice(0, 10)) - Date.parse(String(h.periodEnd).slice(0, 10))) / dayMs;
    if (!(gap >= PAYABLE_DAYS.priorYearDays.min && gap <= PAYABLE_DAYS.priorYearDays.max)) return null;
    if (!(isNum(h.payables) && h.payables > 0 && isNum(h.costOfRevenue) && h.costOfRevenue > 0 && isNum(h.revenue) && h.revenue > 0 && h.costOfRevenue >= PAYABLE_DAYS.minCostShare * h.revenue)) return null;
    return (h.payables / h.costOfRevenue) * 365;
}
export const dpoLevelBandOf = (subsector, group) => (subsector && DPO_LEVEL_BANDS.subsector[subsector]) || (group && DPO_LEVEL_BANDS.group[group]) || null;
