// Display labels/formatters for the scored ratios (16 since revision 21), the information rows (the CCC since revision 20; net
// debt / EBITDA and the turnovers since revision 21), the CCC's DSO / DIO / DPO components and
// receivable days (information, no points), matching the formats used in ScoreBreakdown.
const num = (d) => (v) => v.toFixed(d);
const times = (d) => (v) => v.toFixed(d) + 'x';
const pct = (v) => (v * 100).toFixed(1) + '%';
// $ millions / billions, for the information row in money (cash net of air traffic liability)
const fmtMoneyLocal = (v) => { const a = Math.abs(v), s = v < 0 ? '-' : ''; return a >= 1e9 ? `${s}$${(a / 1e9).toFixed(2)}B` : `${s}$${Math.round(a / 1e6)}M`; };
const days = (v) => Math.round(v) + ' days';

export const RATIO_FORMATS = {
  liquidityCoverage: ['12-month liquidity coverage', times(2)],
  cashToAssets: ['Cash to assets', pct],
  currentRatio: ['Current ratio', num(2)],
  quickRatio: ['Quick ratio', num(2)],
  cashRatio: ['Cash ratio', num(2)],
  operatingCFRatio: ['Operating cash flow ratio', num(2)],
  cashConversionCycle: ['Cash conversion cycle', days],
  dso: ['DSO', days],
  dio: ['DIO', days],
  dpo: ['DPO', days],
  receivableDays: ['Receivable days', days],
  cashNetOfAirTrafficLiability: ['Cash net of air traffic liability', (v) => fmtMoneyLocal(v)],
  debtToEBITDA: ['Debt to EBITDA', times(2)],
  debtToRevenue: ['Debt to revenue', times(2)],
  debtToTangibleNetWorth: ['Debt to tangible net worth', times(2)],
  cashCoversDebt: ['At a loss: cash covers debt', times(2)],
  dpoChange: ['Payable days, change on the year', (v) => `${v >= 0 ? '+' : ''}${Math.round(v)} days`],   // revision 114
  dpoLevel: ['Payable days against peers', days],   // revision 114   // revision 113: cash and short-term investments / debt (a rule, in Liquidity)   // revision 112: retail, restaurants, wholesale, contractors
  debtToCapital: ['Debt to capital', pct],   // revision 65: C4 homebuilders   // revision 64: T1 software at EBITDA of 0 or below
  ebitdaToInterest: ['EBITDA to interest', times(2)],
  fcfToDebt: ['Free cash flow to debt', pct],
  debtToEquity: ['Debt to equity', num(2)],
  liabilitiesToAssets: ['Liabilities to assets', pct],
  netDebtToEBITDA: ['Net debt to EBITDA', times(2)],
  roe: ['Return on equity', pct],
  operatingMargin: ['Operating margin', pct],
  receivablesTurnover: ['Receivables turnover', times(1)],
  arToSales: ['Receivables to sales', pct],
  grossMargin: ['Gross margin', pct],
  netMargin: ['Net margin', pct],
  roa: ['Return on assets', pct],
  assetTurnover: ['Asset turnover', times(2)],
  inventoryTurnover: ['Inventory turnover', times(1)],
  retainedEarningsToAssets: ['Retained earnings to assets', pct],
  workingCapitalToAssets: ['Working capital to assets', pct]
};

export function formatRatio(key, value) {
  const [, fmt] = RATIO_FORMATS[key] || [key, num(2)];
  if (value == null) return '—';   // missing or not applicable (input states)
  if (value === Infinity) return 'none to cover';
  return Number.isFinite(value) ? fmt(value) : String(value);
}

// A ratio's value as the pages show it: a debt ratio of a company with no debt (a defined zero) reads "no debt", not
// "0.00x" or "Infinity%" (revision 23: it keeps the top band whatever the EBITDA; review of 2026-10-18: FCF / debt too);
// interest cover with no interest and no borrowings reads "no interest".
const DEFINED_ZERO_TEXT = { debtToEBITDA: 'no debt', debtToRevenue: 'no debt', debtToCapital: 'no debt', netDebtToEBITDA: 'no debt', fcfToDebt: 'no debt', ebitdaToInterest: 'no interest' };
export const ratioValueText = (key, r) => (r?.state === 'defined zero' && DEFINED_ZERO_TEXT[key] ? DEFINED_ZERO_TEXT[key] : key === 'cashCoversDebt' && r?.value == null ? 'no debt' : formatRatio(key, r?.value));

export const ratioLabel = (key) => (RATIO_FORMATS[key] || [key])[0];

// Category names; the maxes come from the score itself (categories[k].maxPoints). Receivables: up to revision 17.
export const CATEGORY_LABELS = {
  liquidity: ['Liquidity'],
  financialStrength: ['Financial Strength'],
  receivables: ['Receivables'],
  profitability: ['Profitability'],
  scale: ['Scale'],
  stability: ['Stability']
};

// Amounts are entered in millions of reporting currency; the engine works in raw units.
export const MILLION = 1e6;
export const fmtMillions = (raw) => {
  const m = raw / MILLION;
  return (m < 0 ? '-' : '') + Math.abs(m).toLocaleString('en-US', { maximumFractionDigits: 2 }) + 'M';
};
