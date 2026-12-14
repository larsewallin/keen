// The Statements and Data sources tabs: line labels for the canonical statements and how each line's origin
// reads (presentation only).
import { CANONICAL_FIELDS } from '../../statements/canonical.js';
import { ratioLabel } from './ratioFormat.js';

export const LINE_LABELS = {
  income: {
    revenue: 'Revenue', costOfRevenue: 'Cost of revenue', grossProfit: 'Gross profit', operatingIncome: 'Operating income',
    netIncome: 'Net income (attributable to the parent)', interestExpense: 'Interest expense (gross)', incomeTaxExpense: 'Income tax expense',
    incomeBeforeTax: 'Income before tax'
  },
  balance: {
    cashAndCashEquivalents: 'Cash and cash equivalents', shortTermInvestments: 'Short-term investments',
    cashAndShortTermInvestments: 'Cash and short-term investments', netReceivables: 'Receivables (trade and other)', inventory: 'Inventory',
    totalCurrentAssets: 'Total current assets', totalAssets: 'Total assets', accountPayables: 'Accounts payable',
    totalCurrentLiabilities: 'Total current liabilities', shortTermDebt: 'Short-term debt (incl. current finance-lease principal)',
    longTermDebt: 'Long-term debt (incl. finance leases)', totalDebt: 'Total debt (operating leases excluded)', totalLiabilities: 'Total liabilities',
    totalStockholdersEquity: 'Equity attributable to the parent', totalEquity: 'Total equity (incl. non-controlling interests)',
    retainedEarnings: 'Retained earnings',
    operatingLeaseLiabilities: 'Operating lease liabilities (debt for retail, restaurants, airlines, transport)',
    operatingLeaseLiabilitiesCurrent: 'Of which current (display only)'
  },
  cashFlow: {
    operatingCashFlow: 'Operating cash flow', capitalExpenditure: 'Capital expenditure (PP&E)', freeCashFlow: 'Free cash flow',
    depreciationAndAmortization: 'Depreciation and amortization', netDividendsPaid: 'Dividends paid'
  }
};
export const STATEMENT_TITLES = { income: 'Income statement', balance: 'Balance sheet', cashFlow: 'Cash flow statement' };
export const STATEMENT_ORDER = ['income', 'balance', 'cashFlow'];
export const linesOf = (section) => CANONICAL_FIELDS[section];

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

// How one line reads: { value, origin (the tag or rule, without the filing prefix), kind } where kind is
// 'filing' (a tag), 'computed' (an adapter rule: a sum, a total, a difference), 'derived', 'approximate',
// 'exception' (a reviewed data exception), 'missing' (the inventory guard), 'printed' (read from the printed statement:
// a company-specific tag, or a line filed only per member; revision 16; by label, revision 28), 'notPrinted' (revision 28:
// a balance sheet that prints no receivables line reads 0) or 'absent' (not read from the filing).
export function lineInfo(fin, section, key) {
  const path = `${section}.${key}`;
  const value = fin?.[section]?.[key];
  const stamp = String(fin?.sources?.fields?.[path] ?? '');
  const raw = fin?.sources?.origin?.[path] ?? '';
  const origin = raw.replace(/^SEC [^,]+, /, '');
  let kind;
  if (/^approximate:/.test(stamp)) kind = 'approximate';
  else if (/^derived:/.test(stamp)) kind = 'derived';
  else if (/^exception:/.test(stamp)) kind = 'exception';
  else if (/^missing:/.test(stamp)) kind = 'missing';
  else if (/^from the printed statement/.test(stamp) && isNum(value)) kind = 'printed';
  else if (/^not on the printed statement/.test(stamp) && isNum(value)) kind = 'notPrinted';   // revision 28: receivables, none printed
  else if (!isNum(value)) kind = 'absent';
  else if (!raw) kind = 'fmp';
  else if (/^tag /.test(origin)) kind = 'filing';
  else kind = 'computed';
  return { path, value: isNum(value) ? value : null, origin: readableStamp(stamp && kind !== 'filing' && kind !== 'computed' && kind !== 'printed' ? stamp : origin), kind };
}

// A blank line's source cell on the Statements tab (owner, 2026-10-23): what was checked, and what the score did with the
// blank, read from the file's Filed score (each ratio's input list and input state): counted as 0, worked out from other
// lines, not applicable, missing (0 points), used only by information ratios, or not needed.
export function blankLineText(score, path, { sec = true } = {}) {
  const head = sec ? 'Not reported in this 10-K (no tagged or printed line found)' : 'Not in the statements';
  if (!score?.scores) return head;
  const zero = [], derived = [], na = [], missing = [];
  for (const [k, r] of Object.entries(score.scores)) {
    const i = (r.inputs || []).find((x) => x.field === path);
    if (!i) continue;
    if (r.state === 'missing') missing.push(k);
    else if (r.state === 'not applicable') na.push(k);
    else if (/counted as 0/.test(String(i.source))) zero.push(k);
    else if (/^derivable/.test(String(r.state))) derived.push(k);
  }
  const info = Object.entries(score.information || {}).filter(([, r]) => (r?.inputs || []).some((x) => x.field === path)).length;
  const lc = (t) => (/^[A-Z][a-z]/.test(t) ? t[0].toLowerCase() + t.slice(1) : t);   // "Quick ratio" -> "quick ratio", "EBITDA / interest" kept
  const names = (ks) => ks.map((k) => lc(ratioLabel(k))).join(', ');
  const parts = [
    zero.length && `counted as 0 in ${names(zero)}`,
    derived.length && `${names(derived)} worked out from other lines`,
    na.length && `${names(na)} not applicable (${na.length > 1 ? 'their' : 'its'} points move to the category's other ratios)`,
    missing.length && `${names(missing)} missing: 0 points`
  ].filter(Boolean);
  if (!parts.length) parts.push(info ? 'used only in information ratios (no points)' : 'no scored ratio needs it for this company');
  return `${head}; ${parts.join('; ')}`;
}

export const KIND_LABEL = {
  approximate: 'approximate', derived: 'derived', exception: 'data exception', missing: 'missing', absent: 'not read from the filing', computed: 'from rule', printed: 'printed statement', notPrinted: 'not on the printed statement (0)'
};

// The EDGAR filing index for a 10-K: https://www.sec.gov/Archives/edgar/data/<cik>/<accession digits>/<accession>-index.htm
export function edgarFilingUrl(fin) {
  const cik = String(fin?.profile?.cik ?? '').replace(/^0+/, '');
  const acc = fin?.period?.accession;
  if (!cik || !acc) return null;
  return `https://www.sec.gov/Archives/edgar/data/${cik}/${acc.replace(/-/g, '')}/${acc}-index.htm`;
}

// A stamp in plain words for display (owner's review of 2026-10-17). The stored stamp is unchanged: it is part of the
// statements the file's fingerprint covers. "the cost tag X, 1,234M, is -3.5M short of the cost ..." reads
// "is $3.5M more than the cost ..."; a positive gap reads "is $X less than".
export const readableStamp = (s) => (typeof s === 'string'
  ? s.replace(/is (-?[\d.]+)M short of /g, (_, x) => `is $${Math.abs(Number(x))}M ${Number(x) < 0 ? 'more' : 'less'} than `)
    // number display (2026-10-19): amounts in a stamp ($ millions) with more than 2 decimals to 1 decimal
    .replace(/(?<![\d.])\d+\.\d{3,}(?![\d.])/g, (m) => String(Math.round(Number(m) * 10) / 10))
  : s);

// Reviewed exceptions and rules the source applied to this filing, for the Data sources tab.
// A stamp shown as a sentence: first letter capitalised (ui-final-touches item 14)
export const sentence = (s) => (s ? String(s).charAt(0).toUpperCase() + String(s).slice(1) : s);

export function appliedToFiling(fin) {
  const out = [];
  if (fin?.sources?.identity) out.push({ kind: 'Successor registrant', text: sentence(fin.sources.identity.note), detail: `${fin.sources.identity.reason}; reviewed ${fin.sources.identity.reviewed}` });
  const cls = fin?.profile?.classification;
  // A short label first, the full stamp as the detail (ui-final-touches item 18)
  if (cls?.label) {
    const reviewed = cls.label.match(/reviewed (\d{4}-\d{2}-\d{2})/)?.[1];
    out.push(cls.source === 'override'
      ? { kind: 'Classification', text: `Reviewed classification${reviewed ? `, ${reviewed}` : ''}`, detail: sentence(cls.label) }
      : { kind: 'Classification', text: sentence(cls.label), detail: 'Provisional, from the SEC SIC code' });
  }
  for (const [path, stamp] of Object.entries(fin?.sources?.fields || {})) {
    const s = String(stamp);
    const [section, key] = path.split('.');
    const label = LINE_LABELS[section]?.[key] || path;
    if (/^exception:/.test(s)) out.push({ kind: 'Reviewed data exception', text: label, detail: readableStamp(s.replace(/^exception:\s*/, '')) });
    else if (/^missing:/.test(s)) out.push({ kind: 'Inventory guard', text: label, detail: readableStamp(s.replace(/^missing:\s*/, '')) });
    else if (/^approximate:/.test(s)) out.push({ kind: 'Approximate line', text: label, detail: readableStamp(s.replace(/^approximate:\s*/, '')) });
    else if (/^derived:/.test(s)) out.push({ kind: 'Derived line', text: label, detail: readableStamp(s.replace(/^derived:\s*/, '')) });
    else if (/^from the printed statement/.test(s)) out.push({ kind: 'Printed statement line', text: label, detail: readableStamp(String(fin?.sources?.origin?.[path] ?? s).replace(/^SEC [^,]+, /, '')) });
    else if (/^not on the printed statement/.test(s)) out.push({ kind: 'Not on the printed statement', text: label, detail: 'the printed balance sheet shows no such line, so it reads 0' });
  }
  return out;
}
