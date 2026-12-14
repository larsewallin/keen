// The reading guide (docs/reading-guide-2026-10.md): where the SEC path's tag choice differs from Keen's definition of a
// line, the effect on the score of the gold-set company it was found on. Each difference puts the guide's value (the
// printed figures, from the 10-K) on that one line of the SEC read, recomputes Keen's computed lines with the shared rules
// (statements/lineRules.js) and scores both. Measurement only: no SEC reader change (owner, 2026-10-22: none without the
// guard and a revision). Offline: the recorded gold fixtures. Usage: node scripts/reading-guide/sec-differences.mjs [--json out]
import fs from 'node:fs';
import { fromCompanyFacts } from '../../statements/sec-adapter.js';
import { earlierTenKs, yearFromEarlierTenK, historyFrom, bankruptcyFiledOf, HISTORY_YEARS } from '../../statements/history.js';
import { LINE_RULES, ruleOfOrigin } from '../../statements/lineRules.js';
import { calculateFullScore, detectIndustry } from '../../scoring-engine/index.js';
import { SEC_DIFFERENCES } from '../../statements/reading-guide.js';

globalThis.fetch = () => { throw new Error('no network here'); };
const FETCHED_AT = '2026-10-14T00:00:00.000Z';   // the gold set's recording date
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const quiet = (fn) => { const { log, warn, info } = console; console.log = console.warn = console.info = () => {}; try { return fn(); } finally { Object.assign(console, { log, warn, info }); } };
const GOLD = new URL('../../statements/fixtures/gold/', import.meta.url);
const fixtures = Object.fromEntries(fs.readdirSync(GOLD).filter((x) => x.endsWith('.json')).map((x) => { const f = JSON.parse(fs.readFileSync(new URL(x, GOLD), 'utf8')); return [f.ticker, f]; }));

function secRead(f) {
  // a measurement of reading differences: a company refused by its classification (UNH, managed care since revision 47) is read too
  const st = fromCompanyFacts(f.companyfacts, { submissions: f.submissions, ticker: f.ticker, fetchedAt: FETCHED_AT, faceTags: f.faceTags || null, classificationRefusals: false });
  const years = [];
  for (const e of earlierTenKs(f.submissions, { before: st.period.filed ?? '9999-12-31' }).slice(0, HISTORY_YEARS + 2)) {
    if (historyFrom(years, st.period.end).length >= HISTORY_YEARS) break;
    years.push(yearFromEarlierTenK(f.companyfacts, f.submissions, e, { ticker: f.ticker }));
  }
  st.history = historyFrom(years, st.period.end);
  st.bankruptcyFiled = bankruptcyFiledOf(f.submissions, FETCHED_AT);
  return st;
}
const score = (st) => quiet(() => calculateFullScore(structuredClone(st), detectIndustry(st.profile?.sector, st.profile?.industry)));
// the guide's values on the named lines, then every line a shared rule computed is computed again from them
function withGuide(sec, values) {
  const st = structuredClone(sec);
  for (const [path, v] of Object.entries(values)) { const [s, k] = path.split('.'); st[s][k] = v; }
  for (const r of Object.values(LINE_RULES)) {
    if (ruleOfOrigin(r.path, st.sources?.origin?.[r.path]) !== r) continue;
    const [s, k] = r.path.split('.'); st[s][k] = null;
    const v = r.of(st); st[s][k] = v;
  }
  return st;
}
const reasons = (a, b) => Object.keys(a.scores).filter((k) => Math.abs((a.scores[k].score ?? 0) - (b.scores[k]?.score ?? 0)) >= 0.005)
  .map((k) => `${k} ${(a.scores[k].score ?? 0).toFixed(2)} -> ${(b.scores[k]?.score ?? 0).toFixed(2)}`);

const rows = [];
const cache = {};
for (const d of SEC_DIFFERENCES) {
  for (const c of d.cases) {
    const sec = (cache[c.ticker] ||= quiet(() => secRead(fixtures[c.ticker])));
    const values = Object.fromEntries(Object.entries(c.guide).map(([p, v]) => [p, v * 1e6]));
    const before = Object.fromEntries(Object.keys(c.guide).map((p) => { const [s, k] = p.split('.'); return [p, sec[s][k]]; }));
    for (const [p, v] of Object.entries(c.sec || {})) if (Math.abs(before[p] - v * 1e6) > 0.51e6) throw new Error(`${d.id} ${c.ticker} ${p}: the SEC read is ${before[p]}, the guide records ${v}M`);
    const a = score(sec), b = score(withGuide(sec, values));
    rows.push({ id: d.id, ticker: c.ticker, fiscalYear: sec.period.fiscalYear, lines: Object.keys(c.guide), secM: Object.fromEntries(Object.entries(before).map(([p, v]) => [p, v / 1e6])), guideM: c.guide,
      scoreSec: a.total, scoreGuide: b.total, diff: +(b.total - a.total).toFixed(2), ratios: reasons(a, b) });
  }
}
// every difference together, per company
const together = [];
for (const t of [...new Set(rows.map((r) => r.ticker))]) {
  const sec = cache[t];
  const values = Object.assign({}, ...SEC_DIFFERENCES.flatMap((d) => d.cases.filter((c) => c.ticker === t).map((c) => Object.fromEntries(Object.entries(c.guide).map(([p, v]) => [p, v * 1e6])))));
  const a = score(sec), b = score(withGuide(sec, values));
  together.push({ ticker: t, scoreSec: a.total, scoreGuide: b.total, diff: +(b.total - a.total).toFixed(2) });
}
const out = process.argv.includes('--json') ? process.argv[process.argv.indexOf('--json') + 1] : null;
if (out) fs.writeFileSync(out, `${JSON.stringify({ fetchedAt: FETCHED_AT, rows, together }, null, 1)}\n`);
for (const r of rows) console.log(`${r.id.padEnd(22)} ${r.ticker.padEnd(5)} FY${r.fiscalYear} ${r.scoreSec} -> ${r.scoreGuide} (${r.diff >= 0 ? '+' : ''}${r.diff})  ${r.ratios.join('; ')}`);
console.log('together:', together.map((x) => `${x.ticker} ${x.scoreSec} -> ${x.scoreGuide} (${x.diff >= 0 ? '+' : ''}${x.diff})`).join(', '));
