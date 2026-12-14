// Randomised monotonicity test (external review round 1, item 2): nudge one input at a time in its "better" direction
// and re-score; the total must not fall. Shared by the look-back run (scripts/lookback/monotonicity-hook.mjs) and the
// fixture test (scoring-engine/monotonicityRandom.test.js). A nudge changes one input and only the lines that are
// definitionally the same quantity: debt's short- and long-term parts with the total; operating cash flow carries free
// cash flow with it (FCF = OCF + capex at the same capex); less capex raises FCF by the same amount.
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const up = (v, x) => v + x * Math.abs(v);            // "better" = higher, whatever the sign
const down = (v, x) => v - x * Math.abs(v);          // "better" = lower (debt, liabilities)

export const NUDGE_SIZES = [0.01, 0.1, 0.5];

// name -> (statements, x) -> statements | null (null: the input is blank or zero, nothing to nudge)
export const NUDGES = {
  'more cash': (s, x) => (isNum(s.balance.cashAndCashEquivalents) && s.balance.cashAndCashEquivalents > 0
    ? (s.balance.cashAndCashEquivalents = up(s.balance.cashAndCashEquivalents, x), s) : null),
  'less debt': (s, x) => {
    const b = s.balance; if (!isNum(b.totalDebt) || b.totalDebt <= 0) return null;
    for (const k of ['totalDebt', 'shortTermDebt', 'longTermDebt']) if (isNum(b[k]) && b[k] > 0) b[k] = down(b[k], x);
    return s;
  },
  'higher EBITDA': (s, x) => (isNum(s.income.operatingIncome) && s.income.operatingIncome !== 0
    ? (s.income.operatingIncome = up(s.income.operatingIncome, x), s) : null),
  'higher operating cash flow': (s, x) => {
    const c = s.cashFlow; if (!isNum(c.operatingCashFlow) || c.operatingCashFlow === 0) return null;
    const d = x * Math.abs(c.operatingCashFlow); c.operatingCashFlow += d; if (isNum(c.freeCashFlow)) c.freeCashFlow += d;
    return s;
  },
  'higher free cash flow (less capex)': (s, x) => {
    const c = s.cashFlow; if (!isNum(c.capitalExpenditure) || c.capitalExpenditure === 0 || !isNum(c.freeCashFlow)) return null;
    const d = x * Math.abs(c.capitalExpenditure); c.capitalExpenditure = -(Math.abs(c.capitalExpenditure) - d); c.freeCashFlow += d;
    return s;
  },
  'higher revenue': (s, x) => (isNum(s.income.revenue) && s.income.revenue > 0 ? (s.income.revenue = up(s.income.revenue, x), s) : null),
  'higher equity': (s, x) => (isNum(s.balance.totalStockholdersEquity) && s.balance.totalStockholdersEquity !== 0
    ? (s.balance.totalStockholdersEquity = up(s.balance.totalStockholdersEquity, x), s) : null),
  'lower liabilities': (s, x) => (isNum(s.balance.totalLiabilities) && s.balance.totalLiabilities > 0
    ? (s.balance.totalLiabilities = down(s.balance.totalLiabilities, x), s) : null)
};

// What took the points: every ratio whose points fell, every rule effect that lowered the total more than before.
export function attribute(before, after) {
  const out = [];
  for (const [k, r] of Object.entries(after.scores || {})) {
    const b = before.scores?.[k]; if (!b || !isNum(r?.score) || !isNum(b.score)) continue;
    if (r.score < b.score - 1e-9) out.push(`${k} ${b.score.toFixed(2)} -> ${r.score.toFixed(2)}`);
  }
  if ((after.scale?.score ?? 0) < (before.scale?.score ?? 0)) out.push('scale');
  const fx = (r) => r.ruleEffects || {};
  const cap = (r, k) => (fx(r)[k] ? fx(r)[k].after ?? fx(r)[k].ceiling ?? null : null);
  for (const k of ['distressCap', 'negativeEquityCap']) if (cap(after, k) != null && (cap(before, k) == null || cap(after, k) < cap(before, k))) out.push(`rule ${k}`);
  const lowest = (r) => (fx(r).ceilings?.applied || []).reduce((m, c) => (c.cap < m.cap ? c : m), { cap: Infinity, id: null });
  if (lowest(after).cap < lowest(before).cap) out.push(`ceiling ${lowest(after).id} ${lowest(before).cap === Infinity ? 'none' : lowest(before).cap} -> ${lowest(after).cap}`);
  if (fx(after).industryRisk?.multiplier !== fx(before).industryRisk?.multiplier) out.push('industry risk');
  if (fx(after).debtVsCash && !fx(before).debtVsCash) out.push('rule debtVsCash');
  // revision 113: cash covering debt fading out between a +2% and a +6% margin (the named exception, CASH_COVERS_DEBT)
  if (fx(before).cashCoversDebt && (fx(after).cashCoversDebt?.points ?? 0) < fx(before).cashCoversDebt.points - 1e-9) out.push('rule cashCoversDebt fade');
  return out.length ? out : ['rounding / reweighting'];
}
