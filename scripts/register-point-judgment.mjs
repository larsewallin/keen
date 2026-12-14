// Explicit judgment flags on every benchmark point of the source register (owner, 2026-10-28): `pointJudgment`
// { excellent, good, fair, poor } (true / false) on every group cell (cells), sub-sector row (subsectorBands) and payable-days
// row (payableDaysBands). The product's "Keen's assessment" label reads these flags only (scripts/assessment-flags.mjs), not
// the wording of a source. Set by rule, so a rebuild of the register can set them again:
//   a sub-sector or payable-days row: a point whose source text contains "judgment" anywhere, or every point of a row whose
//     status is judgment
//   a group cell: every point of a cell whose status is judgment, or a point its pointStatus marks judgment (debt to EBITDA's
//     unchecked excellent point, owner 2026-10-28)
// Register flags only: nothing in the engine reads them, no score changes.
//   node scripts/register-point-judgment.mjs [--apply]    (without --apply: exits 1 when a flag is missing or differs)
import fs from 'node:fs';

const FILE = new URL('../docs/source-register-2026-10.json', import.meta.url);
export const POINTS = ['excellent', 'good', 'fair', 'poor'];
const judged = (t) => /judgment/i.test(String(t ?? ''));
const statusJudgment = (s) => /^judgment\b/i.test(String(s ?? ''));

// the flags a record should carry, by the rule above
export function pointJudgmentOf(rec, kind) {
  if (kind === 'cells') return Object.fromEntries(POINTS.map((p) => [p, statusJudgment(rec.status) || statusJudgment(rec.pointStatus?.[p])]));
  return Object.fromEntries(POINTS.map((p) => [p, statusJudgment(rec.status) || judged(rec.points?.[p])]));
}
export const KINDS = ['cells', 'subsectorBands', 'payableDaysBands'];
export function setPointJudgment(register) {
  let changed = 0;
  for (const kind of KINDS) for (const rec of register[kind]) {
    const want = pointJudgmentOf(rec, kind);
    if (JSON.stringify(rec.pointJudgment) !== JSON.stringify(want)) { rec.pointJudgment = want; changed++; }
  }
  return changed;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const text = fs.readFileSync(FILE, 'utf8'), reg = JSON.parse(text);
  const changed = setPointJudgment(reg);
  if (process.argv.includes('--apply')) {
    fs.writeFileSync(FILE, JSON.stringify(reg, null, 1) + '\n');
    console.log(`pointJudgment set on ${changed} records`);
  } else if (changed) { console.error(`${changed} records lack or differ from their pointJudgment flags: run node scripts/register-point-judgment.mjs --apply`); process.exit(1); }
  else console.log('every register point carries its judgment flag');
}
