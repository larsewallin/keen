// The working-capital panel on the Score tab (owner, 2026-10-26; docs/outside-review-step0-2026-10.md, item A):
// receivable, inventory and payable days for up to three fiscal years, against the sub-sector's peers (the median and
// where the latest year sits). Information only, never scored, no flag: on the look-back none of them separated failures
// beyond what the score already shows. Peer rows: src/content/workingCapitalPeers.js (scripts/lookback/wc-peers.mjs).
import { WC_PEERS, WC_PERCENTILES } from '../content/workingCapitalPeers.js';
import { riskSubsectorOf } from '../../scoring-engine/index.js';
// the reader version that reads the earlier 10-Ks' working-capital lines (statements/canonical.js LINES_ADDED 5)
const WC_LINES_VERSION = 5;

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
export const WC_RATIOS = Object.freeze([
  { key: 'dso', name: 'Receivable days (DSO)', short: 'DSO', above: 'Collects from customers later than most of its', below: 'Collects from customers sooner than most of its' },
  { key: 'dio', name: 'Inventory days (DIO)', short: 'DIO', above: 'Holds inventory longer than most of its', below: 'Holds inventory for less time than most of its' },
  { key: 'dpo', name: 'Payable days (DPO)', short: 'DPO', above: 'Pays suppliers later than most of its', below: 'Pays suppliers sooner than most of its' }
]);
// the wording's thresholds (judgment, display only): the quartiles, and a change shown when it is 10 days or more
export const WC_WORDING = Object.freeze({ above: 75, below: 25, changeDays: 10 });

// one year's days from its lines: DIO and DPO are not applicable without cost of revenue, DIO without inventory (the owner's rule)
export function daysOf(y) {
  const out = {};
  out.dso = !isNum(y.receivables) || !isNum(y.revenue) || y.revenue <= 0 ? { value: null, state: 'missing' } : { value: (y.receivables / y.revenue) * 365, state: 'ok' };
  if (!isNum(y.costOfRevenue) || y.costOfRevenue <= 0) {
    out.dio = { value: null, state: 'not applicable', note: 'no cost of revenue' };
    out.dpo = { value: null, state: 'not applicable', note: 'no cost of revenue' };
  } else {
    out.dio = !isNum(y.inventory) || y.inventory === 0 ? { value: null, state: 'not applicable', note: 'no inventory' } : { value: (y.inventory / y.costOfRevenue) * 365, state: 'ok' };
    out.dpo = !isNum(y.payables) ? { value: null, state: 'missing' } : { value: (y.payables / y.costOfRevenue) * 365, state: 'ok' };
  }
  return out;
}

// where a value sits in a peer row (percentiles 5 to 95): interpolated, "below 5" / "above 95" at the ends
export function percentileOf(x, p) {
  if (!isNum(x) || !p) return null;
  if (x < p[0]) return { below: WC_PERCENTILES[0] };
  if (x > p.at(-1)) return { above: WC_PERCENTILES.at(-1) };
  for (let i = 1; i < p.length; i++) {
    if (x <= p[i]) { const span = p[i] - p[i - 1]; const t = span > 0 ? (x - p[i - 1]) / span : 0.5; return { at: Math.round(WC_PERCENTILES[i - 1] + t * (WC_PERCENTILES[i] - WC_PERCENTILES[i - 1])) }; }
  }
  return { above: WC_PERCENTILES.at(-1) };
}
const pctNum = (q) => (q == null ? null : q.at ?? (q.below != null ? 0 : 100));
export const ordinal = (n) => { const s = n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th'; return `${n}${s}`; };
export const percentileText = (q) => (q == null ? '–' : q.below != null ? `below the ${ordinal(q.below)} percentile` : q.above != null ? `above the ${ordinal(q.above)} percentile` : `${ordinal(q.at)} percentile`);

// the peer row a ratio is shown against: the sub-sector's, else its band group's (fewer than 30 companies)
export function peerRowOf(key, subsector, group) {
  const s = subsector ? WC_PEERS.subsectors[subsector]?.[key] : null;
  if (s?.p) return { scope: 'sub-sector', id: subsector, n: s.n, p: s.p };
  const g = group ? WC_PEERS.groups[group]?.[key] : null;
  if (g?.p) return { scope: 'group', id: group, n: g.n, p: g.p };
  return null;
}

// The earlier years: the earlier 10-Ks' lines (statements.workingCapitalHistory, LINES_VERSION 5), or, for a file read before
// them and for an upload, the prior year from the comparative balance sheet and the history's revenue (no cost of revenue,
// so DSO only).
function earlierYearsOf(fin) {
  if (Array.isArray(fin?.workingCapitalHistory) && fin.workingCapitalHistory.length) return fin.workingCapitalHistory.slice(0, 2);
  const pr = fin?.prior, h0 = (fin?.history || [])[0];
  if (pr?.balance && pr.periodEnd && h0 && h0.periodEnd === pr.periodEnd) return [{ periodEnd: pr.periodEnd, revenue: h0.revenue, costOfRevenue: null, receivables: pr.balance.netReceivables, inventory: null, payables: null, partial: true }];
  return [];
}

// The panel: null when the score has no cash-conversion components (a file scored before them).
export function workingCapitalPanel(fin, score) {
  const comp = score?.information?.cashConversionCycle?.components;
  if (!comp) return null;
  const subsector = riskSubsectorOf(fin?.profile), group = score.detectedIndustry ?? null;
  const latest = { periodEnd: fin?.period?.end ?? null, days: Object.fromEntries(WC_RATIOS.map(({ key }) => [key, { value: isNum(comp[key]?.value) ? comp[key].value : null, state: comp[key]?.state ?? 'missing', ...(comp[key]?.note ? { note: comp[key].note } : {}) }])) };
  const earlier = earlierYearsOf(fin).map((y) => ({ periodEnd: y.periodEnd, partial: !!y.partial, days: daysOf(y) }));
  for (const y of earlier) if (y.partial) { y.days.dio = { value: null, state: 'not read' }; y.days.dpo = { value: null, state: 'not read' }; }
  const years = [latest, ...earlier];
  const rows = WC_RATIOS.map((r) => {
    const peer = peerRowOf(r.key, subsector, group);
    const v = latest.days[r.key].value;
    const q = peer ? percentileOf(v, peer.p) : null;
    const twoBack = years[2]?.days[r.key]?.value, oneBack = years[1]?.days[r.key]?.value;
    const back = isNum(twoBack) ? { years: 2, change: v - twoBack } : isNum(oneBack) ? { years: 1, change: v - oneBack } : null;
    return { ...r, values: years.map((y) => y.days[r.key]), peer: peer ? { ...peer, median: peer.p[WC_PERCENTILES.indexOf(50)] } : null, percentile: q, change: isNum(v) && back ? back : null };
  });
  // neutral sentences: only for a ratio outside the middle half of its peers
  const scopeWord = (p) => (p.scope === 'sub-sector' ? 'sub-sector' : 'industry group');
  const sentences = rows.filter((r) => r.percentile && r.peer).map((r) => {
    const n = pctNum(r.percentile);
    const side = n > WC_WORDING.above ? r.above : n < WC_WORDING.below ? r.below : null;
    if (!side) return null;
    const ch = r.change && Math.abs(r.change.change) >= WC_WORDING.changeDays ? `, ${r.change.change > 0 ? 'up' : 'down'} ${Math.round(Math.abs(r.change.change))} days in ${r.change.years === 2 ? 'two years' : 'a year'}` : '';
    return `${side} ${scopeWord(r.peer)} (${percentileText(r.percentile)}${ch}).`;
  }).filter(Boolean);
  // a saved SEC file read before the earlier years' lines: "Read the 10-K again"
  const readAgain = fin?.source === 'SEC' && (fin?.sources?.linesVersion ?? 1) < WC_LINES_VERSION && !(fin?.workingCapitalHistory?.length);
  return { subsector, group, years: years.map((y) => y.periodEnd), rows, sentences, readAgain, upload: fin?.source === 'upload' };
}
