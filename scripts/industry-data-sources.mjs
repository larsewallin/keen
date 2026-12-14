// Generates docs/internal/industry-data-sources.md (owner, 2026-10-28): the internal table behind "Industry data", never
// in the product. Industry -> sub-sector -> ratio, with the benchmarks, points and industry risk each sub-sector is scored
// on (from the engine: bandsFor with the sub-sector's band group, pointsOf, industryRiskOf; the same values Documentation
// shows) and each one's real source and date (from the source register, docs/source-register-2026-10.json). Where the
// engine's row differs from the register row it cites, the line says so (a later adjustment, such as the small-company
// adjustments). Users see "Industry data" only; the band groups are named here for the reader of this file.
//   node scripts/industry-data-sources.mjs [--check]
import fs from 'node:fs';
import { SUBSECTORS, CATEGORY_RATIOS, RATIO_MAX_POINTS, PEER_BANDS, POOLED_PEER_RATIOS, SMALL_COMPANY_BAND_ADJUSTMENTS, bandsFor, bandOriginOf, pointsOf, industryRiskOf, SUBSECTOR_INDUSTRY_RISK, INDUSTRY_RISK_MULTIPLIER } from '../scoring-engine/index.js';
import { PAYABLE_DAYS, dpoLevelBandOf, DPO_LEVEL_BANDS } from '../scoring-engine/payableDays.js';
import { OWN_POINTS_SUBSECTORS } from '../scoring-engine/industryPoints.js';
import { formatRatio } from '../src/lib/ratioFormat.js';
import { RATIO_DEFINITIONS, PARTIAL_ITEMS } from '../src/content/about.js';
import { flaggedPoints } from './assessment-flags.mjs';
import { sourceLabel, riskLabels, pointsLabel } from '../src/lib/assessment.js';
const riskShown = (s) => riskLabels({ subsector: s.id });

const ROOT = new URL('../', import.meta.url);
const OUT = new URL('docs/internal/industry-data-sources.md', ROOT);
const REG = JSON.parse(fs.readFileSync(new URL('docs/source-register-2026-10.json', ROOT), 'utf8'));
const KEYS = ['excellent', 'good', 'fair', 'poor'];
const esc = (t) => String(t ?? '').replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim();
const same = (a, b) => a && b && KEYS.every((k) => Math.abs(Number(a[k]) - Number(b[k])) < 1e-9);
const fmtRow = (k, r) => (r ? KEYS.map((x) => formatRatio(k, r[x])).join(' / ') : 'none');
const sourceText = (src) => (typeof src === 'string' ? src : src ? [src.name, src.date, src.page && `p. ${src.page}`, src.table].filter(Boolean).join(', ') : '');
// the four points' sources, once when they are the same
const pointsText = (p) => { if (!p) return ''; const v = KEYS.map((k) => p[k]).filter(Boolean); return new Set(v).size === 1 ? v[0] : KEYS.filter((k) => p[k]).map((k) => `${k}: ${p[k]}`).join('; '); };

// the record of one benchmark row, by the engine's origin of it (bandOriginOf): a sub-sector's own row (the register's
// subsectorBands), a rating-agency cell or the shared coverage (the register's cells), or a peer row of profitable,
// established companies (peerBands.js, generated, with its method, run and company count), with the small-company
// adjustment where it applies (the register's constants)
const SMALL = REG.constants.find((c) => c.constant === 'SMALL_COMPANY_BAND_ADJUSTMENTS');
function bandRecord(sub, k, size, row) {
  const o = bandOriginOf(sub.group, k, sub.id, null);
  if (o.subsector) {
    const own = REG.subsectorBands.filter((x) => x.subsector === sub.id && x.ratio === k);
    // a size band the record lists with values has its own row; the others ("kept") take the record's all-sizes row
    const rowOfRec = (x) => (x.sizes?.[size]?.excellent != null ? x.sizes[size] : x);
    const r = own.find((x) => same(rowOfRec(x), row)) ?? own[0];
    return r ? { values: rowOfRec(r), text: `${pointsText(r.points) || r.note || ''} [${r.status ?? 'sub-sector row'}; the sub-sector's own row${r.decided ? `; ${r.decided}` : ''}]` } : null;
  }
  if (o.kind === 'industry benchmark' || o.kind === 'shared') {
    const cell = REG.cells.find((c) => c.group === sub.group && c.size === 'all' && c.ratio === k);
    const judgedPoints = Object.entries(cell?.pointStatus ?? {}).filter(([, v]) => /^judgment/.test(v)).map(([p]) => `${p}: judgment (${cell.pointNote?.[p] ?? ''}${cell.pointDecided ? `; ${cell.pointDecided}` : ''})`);
    return cell ? { values: cell, text: `${sourceText(cell.source)}${cell.derivation ? `; ${cell.derivation}` : ''}${judgedPoints.length ? `; ${judgedPoints.join('; ')}` : ''} [${cell.status}; group ${sub.group}]` } : null;
  }
  if (o.kind === 'judgment') return { values: row, text: `${o.note} [judgment; peerBands.js, group ${sub.group}]` };
  if (o.kind === 'peer') {
    // the register's revision-32 peer cell (status keen-peers); the pooled ratios are one row in every group
    const cell = POOLED_PEER_RATIOS.has(k)
      ? REG.cells.find((c) => c.ratio === k && c.size === size && c.status === 'keen-peers')
      : (REG.cells.find((c) => c.group === sub.group && c.ratio === k && c.size === size && c.status === 'keen-peers') ?? REG.cells.find((c) => c.group === sub.group && c.ratio === k && c.size === 'all' && c.status === 'keen-peers'));
    // a group scored on its parent's companies: its revision-32 peer cell (status judgment, inEngine); a cell the register marks
    // superseded (the revision-31 proxy cells, owner 2026-10-28) is never cited
    const judgedCells = !cell ? REG.cells.filter((c) => c.group === sub.group && c.ratio === k && (c.size === size || c.size === 'all') && /^judgment/.test(c.status) && !c.supersededBy) : [];
    const judged = judgedCells.find((c) => c.inEngine) ?? judgedCells[0];
    if (cell || judged) {
      const c = cell ?? judged;
      const adj = SMALL_COMPANY_BAND_ADJUSTMENTS.sizeBands.includes(size) && SMALL_COMPANY_BAND_ADJUSTMENTS[k] && (!SMALL_COMPANY_BAND_ADJUSTMENTS[k].groups || SMALL_COMPANY_BAND_ADJUSTMENTS[k].groups.includes(sub.group));
      return { values: adj ? row : c, text: `${sourceText(c.source)}${c.derivation ? `; ${c.derivation}` : ''}${c.judgment ? `; judgment: ${c.judgment}` : ''}${c.n ? `; n ${c.n}` : ''}${adj ? `; then the small-company adjustment: ${SMALL.value} [${SMALL.status}]` : ''} [${c.status}; ${POOLED_PEER_RATIOS.has(k) ? 'pooled' : `group ${sub.group}`}, ${c.size}]` };
    }
    const pooled = POOLED_PEER_RATIOS.has(k), adj = SMALL_COMPANY_BAND_ADJUSTMENTS.sizeBands.includes(size) && SMALL_COMPANY_BAND_ADJUSTMENTS[k] && (!SMALL_COMPANY_BAND_ADJUSTMENTS[k].groups || SMALL_COMPANY_BAND_ADJUSTMENTS[k].groups.includes(sub.group));
    return { values: row, text: `Keen's SEC universe: profitable, established companies (positive operating income in ${PEER_BANDS.method.profitableYears} of the last ${PEER_BANDS.method.ofYears} fiscal years), one value per company, Harrell-Davis p${PEER_BANDS.method.percentiles.join(' / p')}, at least ${PEER_BANDS.method.minCompanies} per cell; ${pooled ? 'pooled across every group' : `group ${sub.group}${o.proxy ? ` (the companies of ${o.proxy})` : ''}`}, by revenue size band where a cell is large enough; peerBands.js version ${PEER_BANDS.version}, run ${PEER_BANDS.run} (scripts/lookback/peer-bands-build.mjs)${o.n ? `; n ${o.n} (all sizes)` : ''}${adj ? `; small-company adjustment: ${SMALL.value} [${SMALL.status}]` : ''} [keen-universe]` };
  }
  return null;
}
function riskRecord(sub) {
  const own = SUBSECTOR_INDUSTRY_RISK[sub.id] != null ? REG.subsectorRisk.find((x) => x.subsector === sub.id) : null;
  const m = own ?? REG.multipliers.find((x) => x.group === sub.group);
  if (!m) return 'no register record';
  return `${sourceText(m.source)}${m.spLine ? `; line: ${m.spLine}` : m.spLines ? `; lines: ${m.spLines}` : ''}; mapping: ${m.mapping?.table ?? ''} (${m.mapping?.source ?? ''}, ${m.mapping?.status ?? ''}) [${m.status}; ${own ? 'the sub-sector\'s own line' : `group ${sub.group}`}]`;
}
function pointsRecord(sub) {
  const master = REG.subsectorPoints.find((x) => x.subsector === sub.id);
  if (OWN_POINTS_SUBSECTORS.includes(sub.id)) return `the sub-sector's own set: ${master?.source ?? 'no register record'}, with the ratios retired in revisions 115-116 folded pro rata within their category [${master?.status ?? ''}]`;
  const peers = Object.values(SUBSECTORS).filter((x) => x.industry === sub.industry && x.status !== 'refused' && !OWN_POINTS_SUBSECTORS.includes(x.id)).map((x) => x.id);
  return `the industry's set (revision 116, owner 2026-10-27): the mean of the Master's recommended points of ${peers.join(', ')} (register subsectorPoints: ${master?.source ?? 'no record'}), retired ratios folded pro rata [judgment]`;
}

function render() {
  const L = ['# Industry data: sources (internal)', '',
    '_Generated by `scripts/industry-data-sources.mjs` from the engine and `docs/source-register-2026-10.json` (never edit by hand). Internal: not in the product. Users see every source below as "Industry data"; Documentation shows the same benchmarks, points and industry risk (section Industries and benchmarks)._', '',
    'Each sub-sector: its band group (internal), its industry risk with the source of the level and of the multiplier mapping, the source of its points, then every scored ratio with its points, its benchmarks (excellent / good / fair / poor) by revenue size band where they differ, and the register record behind them (source, date, status). A line marked **differs** has an engine row that is not the register row it cites (an adjustment made later, for example the small-company adjustments); the engine row is the one scored.', ''];
  const by = new Map();
  for (const s of Object.values(SUBSECTORS).filter((x) => x.status !== 'refused')) { if (!by.has(s.industry)) by.set(s.industry, []); by.get(s.industry).push(s); }
  for (const [industry, subs] of by) {
    L.push(`## ${industry}`, '');
    for (const s of subs) {
      const ir = industryRiskOf(s.group, { subsector: s.id }), pts = pointsOf(s.id) ?? RATIO_MAX_POINTS;
      L.push(`### ${s.name} (${s.id}; band group ${s.group})`, '',
        `- Industry risk: level ${ir.risk}, ×${INDUSTRY_RISK_MULTIPLIER[ir.risk]} (${ir.source}); shown as level ${riskShown(s).level}, multiplier ${riskShown(s).multiplier}. Source: ${esc(riskRecord(s))}`,
        `- Points (shown as ${pointsLabel(s.id)}): ${esc(pointsRecord(s))}`, '',
        '| Ratio | Points | Revenue | Benchmarks | Shown as | Source and date |', '|---|---|---|---|---|---|');
      for (const k of Object.values(CATEGORY_RATIOS).flat()) {
        const rows = PEER_BANDS.sizeBands.map((z) => ({ size: z, row: bandsFor(s.group, z.key, s.id)?.[k] }));
        const runs = [];
        for (const r of rows) { const last = runs.at(-1); if (last && same(last.row, r.row)) last.sizes.push(r.size); else runs.push({ row: r.row, sizes: [r.size] }); }
        runs.forEach((run, i) => {
          const label = runs.length === 1 ? 'all sizes' : run.sizes.map((z) => z.label).join(', ');
          const rec = bandRecord(s, k, run.sizes[0].key, run.row);
          const note = rec ? `${esc(rec.text)}${same(rec.values, run.row) ? '' : ` **differs** (register ${fmtRow(k, rec.values)})`}` : 'no register record';
          L.push(`| ${i ? '' : RATIO_DEFINITIONS[k].name} | ${i ? '' : Math.round((pts[k] ?? 0) * 1000) / 1000} | ${label} | ${fmtRow(k, run.row)} | ${sourceLabel(flaggedPoints(s.group, s.id, k, run.sizes[0].key))} | ${note} |`);
        });
      }
      const lvl = dpoLevelBandOf(s.id, s.group);
      const pd = lvl ? REG.payableDaysBands.find((x) => (DPO_LEVEL_BANDS.subsector[s.id] ? x.scope === 'subsector' && x.name === s.id : x.scope === 'group' && x.name === s.group)) : null;
      L.push(`| ${PARTIAL_ITEMS.dpoChange.name} | ${PAYABLE_DAYS.change.points} where read | all sizes | ${KEYS.map((x) => `+${PAYABLE_DAYS.change.bands[x]}`).join(' / ')} days | ${sourceLabel(['excellent', 'good', 'fair', 'poor'])} | the register's constants (PAYABLE_DAYS) [judgment] |`,
        `| ${PARTIAL_ITEMS.dpoLevel.name} | ${lvl ? `${PAYABLE_DAYS.level.points} where read` : 'not scored'} | all sizes | ${lvl ? `${KEYS.map((x) => lvl[x]).join(' / ')} days` : 'none'} | ${lvl ? sourceLabel(/^judgment/.test(pd?.status ?? '') ? KEYS : []) : ''} | ${pd ? `${esc(pointsText(pd.points))} [${pd.status}; ${pd.scope} ${pd.name}]` : 'none'} |`, '');
    }
  }
  return L.join('\n');
}

const text = render();
if (process.argv.includes('--check')) {
  const now = fs.existsSync(OUT) ? fs.readFileSync(OUT, 'utf8') : '';
  if (now !== text) { console.error('docs/internal/industry-data-sources.md is stale: run node scripts/industry-data-sources.mjs'); process.exit(1); }
  console.log('industry-data-sources.md current');
} else {
  fs.mkdirSync(new URL('docs/internal/', ROOT), { recursive: true });
  fs.writeFileSync(OUT, text);
  console.log(`wrote docs/internal/industry-data-sources.md (${text.length.toLocaleString('en-US')} bytes)`);
}
