// The AI summary's inputs: the rows a company's file shows, each with a stable key, a label and the value as the page
// shows it (the same formatting functions), plus `meta` the fact check uses (never sent to the model). The Filed score
// only (owner's decision 2026-10-16). Typed text (evidence, reasons, payment notes) is never a row.
import { flagsFor } from '../flags.js';
import { labelView } from '../../content/scoreLabels.js';
import { displayName } from '../companyName.js';
import { ratioLabel, ratioValueText } from '../ratioFormat.js';
import { categoriesOf, bandFor, fmtPts, fmtMultiplier, fmtMoney, STATE_LABEL } from '../scoreView.js';
import { LOWER_IS_BETTER } from '../../../scoring-engine/index.js';
import { PRODUCT_NAME } from '../../content/product.js';

// file: the record; fin: its statements; payments: the company's current payment entries ([{ entry_id, current }]).
export function summaryRows(file, fin, { payments = [] } = {}) {
  const s = file.baseScore;
  const rows = [];
  const add = (key, label, value, meta = {}) => rows.push({ key, label, value: String(value), meta });
  const p = fin?.period || {};
  const d = file.display || {};
  add('company.name', 'Company', displayName(fin?.profile?.companyName || d.companyName) || file.ticker, { kind: 'company' });
  add('company.ticker', 'Ticker', file.ticker, { kind: 'company' });
  add('company.industry', `Industry group (${PRODUCT_NAME} bucket)`, s.detectedIndustry || file.industry || '', { kind: 'company' });
  add('company.filing', 'Filing', `${p.form || d.form || '10-K'} for FY${p.fiscalYear ?? d.fiscalYear ?? ''}${p.filed ? `, filed ${p.filed}` : ''}${p.end ? `, period ended ${p.end}` : ''}`, { kind: 'company' });
  add('score.total', 'Filed score', `${s.total} of ${s.maxTotal ?? 100}`, { kind: 'score' });
  add('score.coverage', 'Points with an input', `${Math.round(s.coverage?.pointsWithInput ?? 0)} of 100`, { kind: 'score' });
  const lv = labelView(s.total);
  if (lv) {
    add('score.label', 'Score label (beta)', lv.label, { kind: 'label' });
    add('score.labelRate', 'Measured 12-month hard-event frequency for the score range', lv.rateText, { kind: 'label' });
  }
  for (const c of categoriesOf(s)) {
    const cat = s.categories[c.key];
    add(`category.${c.key}`, `${c.label} (category)`, `${fmtPts(cat.cappedPoints)} of ${cat.maxPoints} points`, { kind: 'category', share: cat.maxPoints ? cat.cappedPoints / cat.maxPoints : null });
  }
  for (const c of categoriesOf(s)) for (const k of c.ratios) {
    const r = s.scores[k];
    if (!r) continue;
    const band = bandFor(k, r);
    const pts = r.state === 'not applicable' ? 'not applicable (reweighted)' : `${fmtPts(r.score)} of ${fmtPts(r.maxPoints)} points`;
    const value = ratioValueText(k, r);
    add(`ratio.${k}`, ratioLabel(k), `${value}; band ${band}; ${pts}; input ${STATE_LABEL[r.state] ?? r.state}`,
      { kind: 'ratio', ratio: k, band, lowerIsBetter: LOWER_IS_BETTER.has(k), state: r.state, category: c.key, categoryLabel: c.label });
  }
  // revision 33: the one industry adjustment, a rule on the whole score (never named by agency)
  const ir = s.ruleEffects?.industryRisk;
  if (ir) add('rule.industryRisk', 'Industry risk (multiplier on the whole score)', `industry risk ${ir.risk}, ×${fmtMultiplier(ir.multiplier)}: score ${ir.before} before and ${ir.after} after`, { kind: 'rule' });
  if (s.scale) add('ratio.scale', 'Scale (revenue band)', `${fmtMoney(s.scale.value)} revenue; ${fmtPts(s.scale.score)} of ${s.scale.maxPoints} points`, { kind: 'scale', share: s.scale.maxPoints ? s.scale.score / s.scale.maxPoints : null });
  const flags = flagsFor(s, { dataChecks: file.dataChecks ?? fin?.dataChecks ?? null, goingConcern: file.goingConcern ?? fin?.goingConcern ?? null, statements: fin });
  flags.forEach((f, i) => add(`flag.${i}`, `Flag (${f.level})`, `${f.title}: ${f.detail}. Rule: ${f.rule}`, { kind: 'flag', level: f.level }));
  const sig = file.signals ?? fin?.signals ?? null;
  for (const r of sig?.rows ?? []) {
    if (!r.inWindow?.length) continue;
    const latest = r.inWindow[0];
    add(`signal.${r.key}`, `SEC filing signal (${r.level ?? 'no level'})`, `${r.label} (${r.source}): ${r.inWindow.length} filing${r.inWindow.length === 1 ? '' : 's'} in the 12 months before the scoring date, latest ${latest.filed}`, { kind: 'signal', level: r.level ?? null });
  }
  const ne = s.information?.negativeEquity;
  if (ne && ne.equity <= 0 && (ne.netIncome <= 0 || ne.operatingCashFlow <= 0)) add('info.negativeEquity', 'Negative equity', `equity ${fmtMoney(ne.equity)}, net income ${fmtMoney(ne.netIncome)}, operating cash flow ${fmtMoney(ne.operatingCashFlow)}`, { kind: 'info' });
  // Payment entries: structured fields only (the owner's decision: included; typed notes stay out)
  const live = payments.filter((e) => e.current && e.current.state !== 'removed');
  if (!live.length) add('payments', 'Payment experience entries', 'none', { kind: 'payments' });
  live.forEach((e) => {
    const c = e.current;
    const parts = [`observed ${c.observedAt}`];
    if (c.termsDays != null) parts.push(`terms ${c.termsDays} days`);
    if (c.daysBeyondTerms != null) parts.push(`${c.daysBeyondTerms} days beyond terms`);
    if (c.daysPastDue != null) parts.push(`${c.daysPastDue} days past due`);
    if (c.amountOverdue != null) parts.push(`${fmtMoney(c.amountOverdue)} overdue`);
    if (c.creditorNotice) parts.push('default notice');
    if (c.nature) parts.push(`default ${c.nature === 'dispute' ? 'commercial dispute' : 'credit-related'}`);
    if (c.curedAt) parts.push(`paid in full ${c.curedAt}`);
    add(`payment.${e.entry_id}`, 'Payment experience entry', parts.join('; '), { kind: 'payment' });
  });
  const failed = file.dataChecks?.failed ?? fin?.dataChecks?.failed;
  const nFailed = Array.isArray(failed) ? failed.length : Number(failed) || 0;
  add('dataChecks', 'Data checks', file.dataChecks || fin?.dataChecks ? (nFailed ? `${nFailed} failed` : 'all passed') : 'not run', { kind: 'checks' });
  return rows;
}

// What the model receives: key, label and value only.
export const rowsForModel = (rows) => rows.map(({ key, label, value }) => ({ key, label, value }));
