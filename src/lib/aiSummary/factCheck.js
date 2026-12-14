// The fact check of the review notes (prompt ai-summary-2): deterministic, run on File's server on the model's JSON, the
// rows and the findings it was given, before anything is shown. Every note must write one given finding (no new
// findings), in its section, from that finding's rows and facts. Shown only when `pass` is true.
//   factCheck(output, rows, findings) -> { pass, checked, problems: [string] }
import { AI_SUMMARY } from './prompt.js';
import { SCORE_LABELS } from '../../content/scoreLabels.js';
import { CATEGORIES } from '../scoreView.js';
import { REVIEW_SECTIONS } from '../reviewNotes/findings.js';

const CATEGORY_LABELS = CATEGORIES.filter((c) => !c.retired).map((c) => c.label);
// Words allowed with a capital besides company facts, the cited rows and the finding's own text.
const TERMS = new Set(['Filed', 'File', 'Keen', 'EBITDA', 'FCF', 'ROE', 'ROA', 'RE', 'WC', 'CF', 'D&A', 'SEC', 'FY', 'I', 'A', 'An', 'The',
  'Its', 'It', 'No', 'All', 'Both', 'This', 'These', 'Of', 'On', 'In', 'With', 'Without', 'At', 'And', 'But', 'Or', 'If', 'For',
  'Score', 'Points', 'Flag', 'Flags', 'High', 'Medium', 'Low', 'Consider', 'Check', 'Beta', 'Debt', 'Interest', 'Cash', 'Assets',
  'Liabilities', 'Current', 'Quick', 'Operating', 'Gross', 'Net', 'Margin', 'Ratio', 'Coverage',
  ...CATEGORY_LABELS.flatMap((l) => l.split(' ').map((w) => w[0].toUpperCase() + w.slice(1))),
  ...SCORE_LABELS.bands.flatMap((b) => b.label.split(' ').map((w) => w[0].toUpperCase() + w.slice(1)))]);
const FORECAST = /\b(will|would|expects?|expected|expecting|forecasts?|predicts?|predicted|prediction|likely|unlikely|probably|outlook|news|analysts?|guidance|recession|market share|rating agenc\w*|S&P|Moody|Fitch|investment[- ]grade|junk|upgrade|downgrade)\b/i;
const DIRECTIVE = /\b(should|must|recommend\w*|we suggest|you need to)\b/i;
const ADVICE = /\b(check|checking|review|verify|confirm|consider|considering|look into|investigate)\b/i;   // only in the adjustments section
const NUMBER_WORDS = /\b(two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|half|third|quarter|twice|double|triple|dozen|one (?:ratio|flag|filing|categor|point|input|signal|entry|item|line)\w*)\b/i;   // counts and fractions in words ("one" only as a count)
const POSITIVE = /\b(strong|stronger|strongest|solid|healthy|robust|excellent|good|comfortable|ample)\b/i;
const NEGATIVE = /\b(weak|weaker|weakest|poor|thin|strained|tight|stretched|deteriorat\w*)\b/i;
const DIRECTION = /(?<!\b(?:flags? (?:is|are)|level(?: is)?|only flag is|flagged(?: as)?|marked)\s)\b(low|lower|lowest|high|higher|highest)\b(?![- ]level)(?!\s+(?:(?:or|and)\s+\w+\s+)?(?:flags?|risk|level))/gi;   // not a flag level ("high flag", "low-level signal", "flagged high")
const SUPERLATIVE = /(?<!\bat )\b(most|largest|biggest|main|top|strongest|weakest|least|smallest|greatest)\b/i;   // not "at most" / "at least" (limits)
const BASIS = /points lost|\blost\b[^.;]*\bpoints\b|share of (?:its )?maximum/i;
const GOOD_BANDS = new Set(['excellent', 'good']);
const BAD_BANDS = (b) => b === 'fair' || /^poor|^below poor/.test(b || '');

const num = (t) => t.replace(/[$,+]/g, '').replace(/^[−–]/, '-');
const norm = (n) => n.replace(/(\.\d*?)0+(?=%|x|[BMK]?$)/, '$1').replace(/\.(?=%|x|[BMK]?$)/, '');
const NUM = /[-−–+]?\$?\d[\d,]*(?:\.\d+)?(?:%|x|[BMK]\b)?/g;
const strip = (t) => t.replace(/\bItems? \d+\.\d+(?:,? (?:and )?\d+\.\d+)*/g, ' ').replace(/\b12 months\b/gi, ' ').replace(/\b\d{4}-\d{2}-\d{2}\b/g, ' ').replace(/\bFY\d{4}\b/g, ' ').replace(/\b10-[KQ](\/A)?\b/g, ' ').replace(/\b12-month\b/gi, ' ').replace(/\b8-K\b/g, ' ');
const has = (text, phrase) => new RegExp(`(^|[^A-Za-z])${phrase.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}([^A-Za-z]|$)`, 'i').test(text);

export function factCheck(output, rows, findings) {
  const problems = [];
  const byKey = new Map(rows.map((r) => [r.key, r]));
  const byId = new Map((findings || []).map((f) => [f.id, f]));
  const facts = rows.filter((r) => r.meta?.kind === 'company').map((r) => r.value).join(' ');
  const labelRow = byKey.get('score.label'), rateRow = byKey.get('score.labelRate');
  const notes = Array.isArray(output?.notes) ? output.notes : [];
  const N = AI_SUMMARY.notes, min = Math.max(1, Math.min(N.min, (findings || []).length));   // fewer findings, fewer notes
  if (notes.length < min || notes.length > N.max) problems.push(`shape: ${min} to ${N.max} notes required, got ${notes.length}`);
  const order = REVIEW_SECTIONS.map(([k]) => k);
  for (let i = 1; i < notes.length; i++) if (order.indexOf(notes[i].section) < order.indexOf(notes[i - 1].section)) { problems.push('order: the notes are not grouped by section in order'); break; }
  const bottom = (findings || []).find((f) => f.section === 'summary');
  if (bottom && notes.length && notes[0].finding !== bottom.id) problems.push('order: the first note must be the bottom line');
  if (notes.filter((n) => n.section === 'summary').length > 1) problems.push('shape: one bottom-line note only');
  let numbers = 0;
  for (const note of notes) {
    const text = typeof note?.text === 'string' ? note.text.trim() : '';
    const where = `note "${text.slice(0, 80)}${text.length > 80 ? '…' : ''}"`;
    if (!text) { problems.push('shape: an empty note'); continue; }
    const f = byId.get(note.finding);
    if (!f) { problems.push(`finding: ${where} writes no given finding (${JSON.stringify(note.finding)}): no new findings`); continue; }
    if (note.section !== f.section) problems.push(`finding: ${where} is in section ${note.section}, its finding in ${f.section}`);
    const keys = Array.isArray(note.sources) ? note.sources : [];
    if (!keys.length) problems.push(`sources: ${where} cites no row`);
    const allowed = new Set([...f.rows, 'company.name', 'company.ticker', 'score.total']);
    const cited = [];
    for (const k of keys) {
      if (!byKey.has(k)) problems.push(`sources: ${where} cites an unknown row ${JSON.stringify(k)}`);
      else if (!allowed.has(k)) problems.push(`sources: ${where} cites ${k}, which is not a row of its finding`);
      else cited.push(byKey.get(k));
    }
    const pool = [...cited.map((r) => `${r.label} ${r.value}`), f.title, f.trigger, ...(f.facts || []), byKey.get('score.total')?.value ?? ''].join(' ');   // the Filed score is on every file

    // numbers: every number from a cited row or the finding's facts; extreme values in words; counts as digits
    for (const m of text.match(/\b\d{4}-\d{2}-\d{2}\b/g) || []) if (!pool.includes(m) && !facts.includes(m)) problems.push(`number: date ${m} is not in its finding (${where})`);
    for (const m of text.match(/\bFY\d{4}\b/g) || []) if (!facts.includes(m) && !pool.includes(m)) problems.push(`number: ${m} is not the filing's fiscal year (${where})`);
    const poolNums = new Set((strip(pool).match(NUM) || []).map((x) => norm(num(x))));
    for (const m of strip(text).match(NUM) || []) {
      numbers++;
      const n = norm(num(m));
      if (/^(19|20)\d\d$/.test(n) && facts.includes(n)) continue;
      if (/[x%]$/.test(n) && Math.abs(parseFloat(n)) >= AI_SUMMARY.extremeAbove) problems.push(`number: the extreme value ${m} should be in words (${where})`);
      else if (!poolNums.has(n)) problems.push(`number: ${m} is not in its finding's rows or facts (${where})`);
    }
    if (NUMBER_WORDS.test(text)) problems.push(`number: a count written as a word (${where})`);

    // names and wording
    const words = text.replace(/^[^A-Za-z]*\S+/, '').match(/\b[A-Z][A-Za-z&'’.-]*/g) || [];
    for (const w0 of words) {
      const w = w0.replace(/[.'’]+$/, '').replace(/[’']s$/, '').replace(/-(?:based|related|driven|free|only)$/i, '');   // "EBITDA-based" is EBITDA
      if (!TERMS.has(w) && !facts.includes(w) && !pool.includes(w)) problems.push(`name: "${w}" is not on the file (${where})`);
    }
    const worded = text.replace(/\bwould (?:change the score by up to|bring coverage to|restore)\b/gi, ' ');   // the dry run's and the suggestion's own wording (an effect, not a forecast)
    if (FORECAST.test(worded)) problems.push(`wording: forecast or outside-knowledge wording "${worded.match(FORECAST)[0]}" (${where})`);
    if (DIRECTIVE.test(text)) problems.push(`wording: an instruction "${text.match(DIRECTIVE)[0]}"; adjustments are only to consider (${where})`);
    if (/\b(?:enter(?:ing)?|fill(?:ing)? in|correct(?:ing)?|add(?:ing)?)\s+(?:the\s+|a\s+)?EBITDA\b/i.test(text)) problems.push(`wording: EBITDA suggested as a line to enter; name the blank statement line (${where})`);
    if (cited.some((r) => r.meta?.kind === 'ratio' && r.meta.state === 'missing') && NEGATIVE.test(text.replace(/\bmissing\b/gi, ''))) problems.push(`wording: missing data presented as weakness "${text.match(NEGATIVE)[0]}" (${where})`);
    if (note.section !== 'adjustments' && ADVICE.test(text.replace(/\breview (?:date|notes?)\b/gi, ' '))) problems.push(`wording: advice "${text.match(ADVICE)[0]}" outside the adjustments section; no new findings (${where})`);

    // label and rate, only as on the file
    const LABELS = SCORE_LABELS.bands.map((b) => b.label).sort((x, y) => y.length - x.length).join('|');
    const labelRe = new RegExp(`(?:label(?: is)?:?\\s+)(${LABELS})\\b|\\b(${LABELS})\\s*\\(beta\\)`, 'gi');
    for (const m of text.matchAll(labelRe)) if (!labelRow || (m[1] || m[2]).toLowerCase() !== labelRow.value.toLowerCase()) problems.push(`label: "${m[1] || m[2]}" is not the file's label (${where})`);
    if (/\bhard events?\b|company-years/i.test(text) && !(rateRow && pool.includes(rateRow.value))) problems.push(`label: a rate quoted without its row (${where})`);

    // comparisons: only for a ranking finding, about its first item, with the basis stated
    const judged = text.replace(labelRe, ' ').replace(/\b(?:to|on|from) weak ratios\b/gi, ' ').replace(/\bmain driver\b/gi, ' ');   // the findings' own terms ("points lost to weak ratios", the bottom line's "main driver")
    if (SUPERLATIVE.test(judged)) {
      if (!f.ranking) problems.push(`comparison: "${judged.match(SUPERLATIVE)[0]}" in a finding without a ranking (${where})`);
      else {
        if (!BASIS.test(text)) problems.push(`comparison: "${judged.match(SUPERLATIVE)[0]}" without its basis (by points lost or by share of its maximum) (${where})`);
        if (!has(text, f.ranking.items[0])) problems.push(`comparison: the first-ranked item (${f.ranking.items[0]}) is not the one named (${where})`);
      }
    }
    // each ratio named with its own category
    const cats = CATEGORY_LABELS.filter((l) => has(text, l));
    for (const r of cited.filter((x) => x.meta?.kind === 'ratio' && has(text, x.label))) {
      if (cats.length && !cats.includes(r.meta.categoryLabel)) problems.push(`category: ${r.label} is named with ${cats.join(', ')}, its category is ${r.meta.categoryLabel} (${where})`);
    }

    // band words
    const metas = cited.map((r) => r.meta || {});
    const bandOf = (m) => (m.kind === 'ratio' ? m.band : null);
    const positiveSupport = metas.some((m) => GOOD_BANDS.has(bandOf(m)) || ((m.kind === 'category' || m.kind === 'scale') && m.share >= 0.75));
    const negativeSupport = metas.some((m) => BAD_BANDS(bandOf(m)) || ((m.kind === 'category' || m.kind === 'scale') && m.share < 0.6)
      || (m.kind === 'flag' && (m.level === 'high' || m.level === 'medium')) || (m.kind === 'ratio' && m.state === 'missing'));
    if (POSITIVE.test(judged) && !positiveSupport) problems.push(`band words: "${judged.match(POSITIVE)[0]}" without a cited row in a good band (${where})`);
    if (NEGATIVE.test(judged) && !negativeSupport) problems.push(`band words: "${judged.match(NEGATIVE)[0]}" without a cited row in a weak band or a flag (${where})`);
    for (const m of (note.section === 'flags' ? [] : judged.matchAll(DIRECTION))) {   // in red flags, high / low are levels
      const low = m[1].toLowerCase().startsWith('low');
      const ratios = metas.filter((x) => x.kind === 'ratio' && x.band && x.band !== 'missing' && x.band !== 'n/a');
      const levelled = metas.some((x) => x.level === (low ? 'low' : 'high') && x.kind === 'info');   // an info row whose rule set its level (payable days above the threshold)
      const ok = levelled || (ratios.length ? ratios.some((x) => ((low === x.lowerIsBetter) ? GOOD_BANDS.has(x.band) : BAD_BANDS(x.band))) : (low ? negativeSupport : positiveSupport));
      if (!ok) problems.push(`band words: "${m[1]}" does not match the cited rows' bands (${where})`);
    }
  }
  if (numbers > AI_SUMMARY.maxNumbers) problems.push(`shape: ${numbers} numbers; at most about 6 asked for (${AI_SUMMARY.maxNumbers} the limit)`);
  return { pass: problems.length === 0, checked: notes.length, problems };
}
