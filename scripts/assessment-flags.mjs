// Generates src/content/assessmentFlags.js (owner, 2026-10-28): which benchmark, point and industry-risk values the source
// register (docs/source-register-2026-10.json) marks as judgment. The product labels those "Keen's assessment" and every
// other source "Industry data"; the register itself never reaches the bundle (it names its sources), only these flags.
// A value is flagged when the register record the engine's row comes from flags it (each point's explicit pointJudgment,
// set by scripts/register-point-judgment.mjs; owner, 2026-10-28):
//   benchmarks, per sub-sector (and per band group, for a score with no sub-sector), ratio and revenue size band, the
//     flagged points of the four: a sub-sector's own row (subsectorBands: a point whose source reads "judgment ...", or
//     the row's status), a band group's cell (status judgment: the small groups scored on a parent group's companies),
//     a single point a cell marks judgment (pointStatus), a peer row with no peer cell of its own but a judgment cell, the small-company adjustment (its constant's status),
//     the payable-days change (PAYABLE_DAYS); the payable-days level (payableDaysBands) by its status
//   points: the points sets (subsectorPoints) and the general weights (CATEGORY_MAX, RATIO_MAX_POINTS)
//   industry risk: the level where its record's status is judgment; the multiplier where the mapping is judgment
//   node scripts/assessment-flags.mjs [--check]
import fs from 'node:fs';
import { SUBSECTORS, CATEGORY_RATIOS, PEER_BANDS, POOLED_PEER_RATIOS, COMPLETE_INDUSTRY_BENCHMARKS, SMALL_COMPANY_BAND_ADJUSTMENTS, SUBSECTOR_INDUSTRY_RISK, bandsFor, bandOriginOf } from '../scoring-engine/index.js';
import { DPO_LEVEL_BANDS } from '../scoring-engine/payableDays.js';

const ROOT = new URL('../', import.meta.url);
const OUT = new URL('src/content/assessmentFlags.js', ROOT);
const REG = JSON.parse(fs.readFileSync(new URL('docs/source-register-2026-10.json', ROOT), 'utf8'));
const KEYS = ['excellent', 'good', 'fair', 'poor'];
const isJudgment = (status) => /^judgment\b/i.test(String(status ?? ''));
const constantStatus = (name) => REG.constants.find((c) => c.constant === name)?.status;
// a register record's flagged points: its explicit pointJudgment flags (scripts/register-point-judgment.mjs; owner,
// 2026-10-28: never the wording of its source); a record without them is an error
function flagged(rec) {
  if (!rec) return [];
  if (!rec.pointJudgment) throw new Error(`register record without pointJudgment: ${JSON.stringify(rec).slice(0, 120)}`);
  return KEYS.filter((p) => rec.pointJudgment[p] === true);
}
const same = (a, b) => a && b && KEYS.every((k) => Math.abs(Number(a[k]) - Number(b[k])) < 1e-9);

// the flagged points of the row a company in this band group / sub-sector / size band is scored on, for one ratio
export function flaggedPoints(group, sub, k, size) {
  const row = bandsFor(group, size, sub)?.[k];
  if (!row) return [];
  const o = bandOriginOf(group, k, sub, null);
  if (o.subsector) {
    const own = REG.subsectorBands.filter((x) => x.subsector === sub && x.ratio === k);
    // a size band the record lists with values has its own row; the others ("kept") take the record's all-sizes row
    const rowOfRec = (x) => (x.sizes?.[size]?.excellent != null ? x.sizes[size] : x);
    const r = own.find((x) => same(rowOfRec(x), row)) ?? own[0];
    return flagged(r);
  }
  if (o.kind === 'judgment') { const cell = REG.cells.find((c) => c.group === group && c.size === 'all' && c.ratio === k); return cell ? flagged(cell) : KEYS; }
  if (o.kind === 'industry benchmark' || o.kind === 'shared') return flagged(REG.cells.find((c) => c.group === group && c.size === 'all' && c.ratio === k));
  if (o.kind === 'peer') {
    const adjusted = SMALL_COMPANY_BAND_ADJUSTMENTS.sizeBands.includes(size) && SMALL_COMPANY_BAND_ADJUSTMENTS[k] && (!SMALL_COMPANY_BAND_ADJUSTMENTS[k].groups || SMALL_COMPANY_BAND_ADJUSTMENTS[k].groups.includes(group));
    if (adjusted && isJudgment(constantStatus('SMALL_COMPANY_BAND_ADJUSTMENTS'))) return KEYS;
    // the pooled ratios (cash to assets, liabilities to assets) are one row in every group: any group's peer cell of the size
    if (POOLED_PEER_RATIOS.has(k)) { const peer = REG.cells.find((c) => c.ratio === k && c.size === size && c.status === 'keen-peers'); return peer ? flagged(peer) : KEYS; }
    const cells = REG.cells.filter((c) => c.group === group && c.ratio === k && (c.size === size || c.size === 'all'));
    const peer = cells.find((c) => c.status === 'keen-peers');
    if (peer) return flagged(peer);
    // a group scored on its parent's companies: its revision-32 peer cell (inEngine); a cell the register marks superseded
    // (the revision-31 proxy cells, #344) is never read
    const live = cells.filter((c) => !c.supersededBy), other = live.find((c) => c.inEngine) ?? live.find((c) => c.pointJudgment && KEYS.some((p) => c.pointJudgment[p]));
    return other ? flagged(other) : [];
  }
  return [];
}
function benchmarksOf(group, sub) {
  const out = {};
  for (const k of Object.values(CATEGORY_RATIOS).flat()) {
    for (const z of PEER_BANDS.sizeBands) {
      const f = flaggedPoints(group, sub, k, z.key);
      if (f.length) ((out[k] ??= {})[z.key] = f);
    }
  }
  return out;
}
const pdLevel = (sub, group) => {
  const rec = DPO_LEVEL_BANDS.subsector[sub] ? REG.payableDaysBands.find((x) => x.scope === 'subsector' && x.name === sub) : REG.payableDaysBands.find((x) => x.scope === 'group' && x.name === group);
  return rec ? flagged(rec) : [];
};
function riskOf(group, sub) {
  const rec = sub && SUBSECTOR_INDUSTRY_RISK[sub] != null ? REG.subsectorRisk.find((x) => x.subsector === sub) : REG.multipliers.find((x) => x.group === group);
  return { level: isJudgment(rec?.status), multiplier: isJudgment(rec?.mapping?.status) };
}

export function flags() {
  const scored = Object.values(SUBSECTORS).filter((s) => s.status !== 'refused');
  const pointsJudgment = isJudgment(constantStatus('CATEGORY_MAX')) || isJudgment(constantStatus('RATIO_MAX_POINTS'));
  return {
    // the general weights (the category maximums and each ratio's points)
    points: pointsJudgment,
    // the payable-days change: the same benchmarks everywhere
    payableChange: isJudgment(constantStatus('PAYABLE_DAYS')) ? KEYS : [],
    subsector: Object.fromEntries(scored.map((s) => [s.id, {
      benchmarks: benchmarksOf(s.group, s.id),
      payableLevel: pdLevel(s.id, s.group),
      points: pointsJudgment || isJudgment(REG.subsectorPoints.find((x) => x.subsector === s.id)?.status),
      risk: riskOf(s.group, s.id)
    }])),
    // a score with no sub-sector (statements read before revision 47): its band group's rows
    group: Object.fromEntries(Object.keys(COMPLETE_INDUSTRY_BENCHMARKS).map((g) => [g, { benchmarks: benchmarksOf(g, null), payableLevel: pdLevel(null, g), risk: riskOf(g, null) }]))
  };
}

const text = `// Generated by scripts/assessment-flags.mjs from docs/source-register-2026-10.json (never edit by hand; about.test.js fails
// when it is stale). The benchmark, point and industry-risk values the register marks as judgment: the product labels
// them "Keen's assessment" (src/lib/assessment.js) and every other source "Industry data". Benchmarks: the flagged points
// (excellent, good, fair, poor) by ratio and revenue size band; listed only where a point is flagged.
export const ASSESSMENT_FLAGS = ${JSON.stringify(flags(), null, 1)};
`;
if (import.meta.url === `file://${process.argv[1]}`) {
  if (process.argv.includes('--check')) {
    const now = fs.existsSync(OUT) ? fs.readFileSync(OUT, 'utf8') : '';
    if (now !== text) { console.error('src/content/assessmentFlags.js is stale: run node scripts/assessment-flags.mjs'); process.exit(1); }
    console.log('assessmentFlags.js current');
  } else {
    fs.writeFileSync(OUT, text);
    const f = flags(), rows = Object.values(f.subsector).reduce((a, s) => a + Object.values(s.benchmarks).reduce((b, r) => b + Object.keys(r).length, 0), 0);
    console.log(`wrote src/content/assessmentFlags.js: ${rows} flagged sub-sector benchmark rows (ratio x size band); points ${f.points}; levels flagged ${Object.values(f.subsector).filter((s) => s.risk.level).length}, multipliers ${Object.values(f.subsector).filter((s) => s.risk.multiplier).length} of ${Object.keys(f.subsector).length}`);
  }
}
