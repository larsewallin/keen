// The partial-data note (owner, 2026-10-21, brief 2.2): on every score with a missing input, on both paths, each missing
// line with its measured label-change rate (src/content/partialDataRates.js, generated from the look-back by
// scripts/lookback/partial-lines-report.mjs), or "not yet measured". Missing lines: on an upload, the lines marked "not
// provided"; on an SEC file, the blank lines behind each scored ratio the engine scored as missing; on both, the earlier
// fiscal years when the profit-record ceilings held for want of them. Presentation only; the engine never reads it.
import { SCORED_RATIO_LINES } from '../../scoring-engine/inputStates.js';
import { LINE_LABELS } from './statementLines.js';
import { PARTIAL_DATA_LABEL_CHANGE_PCT } from '../content/partialDataRates.js';
import { PARTIAL_DATA_TEXT } from '../content/about.js';

const READ = new Set(Object.values(SCORED_RATIO_LINES).flat());
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const get = (st, path) => { const [s, k] = path.split('.'); return st?.[s]?.[k]; };
const labelOf = (key) => (key === 'earlierYears' ? PARTIAL_DATA_TEXT.earlierYears : key === 'cashFlowStatement' ? PARTIAL_DATA_TEXT.cashFlowStatement : (LINE_LABELS[key.split('.')[0]]?.[key.split('.')[1]] ?? key).toLowerCase());

// [{ key, label, notProvided }] in the order of the points the lines' ratios carry
export function missingLinesOf(score, statements) {
    const fields = statements?.sources?.fields || {}, out = new Map();
    const notProvided = (p) => /^missing: not provided/.test(String(fields[p] ?? ''));
    const weight = {};
    for (const [k, lines] of Object.entries(SCORED_RATIO_LINES)) {
        const r = score?.scores?.[k];
        if (!r || r.state !== 'missing') continue;
        for (const p of lines) if (!isNum(get(statements, p))) weight[p] = (weight[p] || 0) + (r.maxPoints || 0);
    }
    for (const [p, w] of Object.entries(weight).sort((a, b) => b[1] - a[1])) out.set(p, { key: p, label: labelOf(p), notProvided: notProvided(p) });
    // a not-provided line no scored ratio reads (income tax, pre-tax income, inventory, payables, ...) changes no score: no
    // line in the note (owner, 2026-10-21)
    for (const [p, s] of Object.entries(fields)) if (/^missing: not provided/.test(String(s)) && !isNum(get(statements, p)) && !out.has(p) && READ.has(p)) out.set(p, { key: p, label: labelOf(p), notProvided: true });
    if (score?.ruleEffects?.ceilings?.notChecked?.includes('history')) out.set('earlierYears', { key: 'earlierYears', label: labelOf('earlierYears'), notProvided: false });
    return [...out.values()];
}
// The note's lines: { key, label, pct (null: not yet measured), text }
export function partialDataNote(score, statements) {
    const lines = missingLinesOf(score, statements);
    if (!lines.length) return null;
    return lines.map((l) => {
        const pct = PARTIAL_DATA_LABEL_CHANGE_PCT[l.key] ?? null;
        return { ...l, pct, text: PARTIAL_DATA_TEXT.line(l.label, l.notProvided, pct) };
    });
}
