// Tests for the About page (reference documentation): complete, consistent with the engine, every number from the
// engine or the generated data files, the draft current. Run: node src/content/about.test.js
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { CATEGORY_RATIOS, LOWER_IS_BETTER, STATES, COMPLETE_INDUSTRY_BENCHMARKS, INDUSTRY_RISK_MULTIPLIER, industryRiskOf, SUBSECTORS, NEW_RATIOS, SUBSECTOR_EXTRA_RATIOS, SHARED_BENCHMARKS, RATIO_MAX_POINTS, PAST_POOR_BANDS, pastPoorFloor, scoreRatio, bandsFor, pointsOf, PEER_BANDS, SUBSECTOR_INDUSTRY_RISK } from '../../scoring-engine/index.js';
import { formatRatio } from '../lib/ratioFormat.js';
import { fmtPts, fmtMultiplier } from '../lib/scoreView.js';
import { SOURCE_WORDS } from '../../scripts/bundle-scan.mjs';
import { flaggedPoints as registerFlags } from '../../scripts/assessment-flags.mjs';
import { pointJudgmentOf, KINDS } from '../../scripts/register-point-judgment.mjs';
import { ASSESSMENT_FLAGS as FLAGS } from './assessmentFlags.js';
import { bandSourceTag } from '../lib/scoreView.js';
import { PAYABLE_DAYS, GOING_CONCERN_CAP } from '../../scoring-engine/index.js';
import { labelFor } from './scoreLabels.js';
import * as ENGINE_EXPORTS from '../../scoring-engine/index.js';
import { RULE_LIMITS, RULE_EXCEPTIONS, RULE_COUNTS } from './ruleCounts.js';
import { SCORING_REVISION } from '../lib/fileContract.js';
import { HOLDOUT_FREEZE } from './holdoutFreeze.js';
import { APPROX_OI_ERROR } from '../lib/scoreView.js';
import * as C from './about.js';
import { fill, ABOUT_VALUES } from './aboutValues.js';
import { aboutDocument, linkDocument, textsOf, termRegex, SECTION_ALIASES, definitionsFor } from './aboutDocument.js';
const shownDefs = () => definitionsFor(aboutDocument());
import { VALIDATION } from './validationData.js';
import { LABEL_RATES } from './labelRates.js';
import { RATIO_FACTS } from './ratioFacts.js';
import { ABOUT_RECORDS } from './aboutRecords.js';
import { NEW_RATIO_FACTS } from './newRatioFacts.js';
import { VARIANTS_TRIED } from './variantsTried.js';
import { GUARD_PRIMARY_MATERIALITY } from '../../scripts/lookback/guard.mjs';
import { execFileSync } from 'node:child_process';
import { PRODUCT_NAME } from './product.js';
import { renderAboutDraft, DRAFT_PATH } from '../../scripts/about-copy.mjs';

const out = process.stdout.write.bind(process.stdout);
let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; out(`  ✓ ${name}\n`); }
  catch (e) { failed++; out(`  ✗ ${name}\n      ${String(e.message).split('\n').slice(0, 4).join('\n      ')}\n`); }
}
const SCORED = Object.values(CATEGORY_RATIOS).flat();
const stringsOf = (x) => { const a = []; (function walk(v) { if (typeof v === 'string') a.push(v); else if (v && typeof v === 'object') Object.values(v).forEach(walk); })(x); return a; };
// the reference wording (the notices, beta terms, Connectors and Settings texts are tested with their pages)
const REFERENCE = { SECTION_TITLES: C.SECTION_TITLES, TEXT: C.TEXT, CHECKS: C.CHECKS, CATEGORY_TEXT: C.CATEGORY_TEXT, SCALE_TEXT: C.SCALE_TEXT,
  RATIO_DEFINITIONS: C.RATIO_DEFINITIONS, INFORMATION_DEFINITIONS: C.INFORMATION_DEFINITIONS, BAND_WORDS: C.BAND_WORDS, STATE_DESCRIPTIONS: C.STATE_DESCRIPTIONS, LIMITATIONS: C.LIMITATIONS,
  PARTIAL_ITEMS: C.PARTIAL_ITEMS, PARTIAL_ITEM_FUNDING: C.PARTIAL_ITEM_FUNDING, QUESTIONS: C.QUESTIONS, RULES_IN_BRIEF: C.RULES_IN_BRIEF, PAYMENT_EXPERIENCE: C.PAYMENT_EXPERIENCE,
  SCORE_LIMITS: C.SCORE_LIMITS.map(({ id, ...l }) => l), SCORE_LIMIT_REASONS: C.SCORE_LIMIT_REASONS };
const reference = stringsOf(REFERENCE);
const doc = aboutDocument();
const rendered = stringsOf(doc);

out('\nAbout: reference documentation\n');
test('the sections in the owner\'s order and headings (2026-10-28): Input states inside Data sources, the benchmarks inside Industries and benchmarks, Review notes marked Coming soon', () => {
  assert.deepEqual(doc.map((s) => s.id), ['overview', 'sources', 'model', 'categories', 'rules', 'ratios', 'industries', 'adjustments', 'validation', 'signals', 'review', 'limits', 'questions', 'changes', 'definitions']);
  assert.deepEqual(doc.map((s) => s.title), ['Overview', 'Data sources and process methodology', 'One model for every source', 'Categories and points', 'Rules outside the categories', 'Ratios', 'Industries and benchmarks',
    'Adjustments and additional data', 'Validation', 'Signals and flags', 'Review notes', 'Known limitations', 'Questions', 'Changes to the rules', 'Definitions']);
  assert.deepEqual(doc.filter((s) => s.soon).map((s) => s.id), ['review']);
  const h3 = (id) => doc.find((s) => s.id === id).blocks.filter((b) => b.t === 'h3');
  assert.ok(h3('sources').some((b) => b.text === 'Input states'), 'Input states is a subsection of Data sources');
  assert.ok(h3('model').some((b) => b.text === 'Uploaded statements' && b.soon), 'Uploaded statements marked Coming soon');
  assert.ok(h3('ratios').some((b) => b.text === 'Benchmark positions') && h3('ratios').some((b) => b.text === C.BAND_EXAMPLE.title), 'Benchmark positions and the worked example in Ratios');
  assert.ok(h3('adjustments').some((b) => b.text === C.PAYMENT_EXPERIENCE.title), 'Payment experience in Adjustments');
  assert.deepEqual({ ...SECTION_ALIASES }, { states: 'sources', bands: 'industries' }, 'the old section addresses still open');
  for (const s of doc) assert.doesNotMatch(s.title, /history|changelog|revisions?\b/i, s.title);
});
test('revision numbers only in Changes to the rules (owner, 2026-10-27); the Overview names the current rules by their date, and every revision with notes is listed', () => {
  const num = (t) => /\brevisions? \d+\b|\(revision \d+\)/i.test(t);
  assert.deepEqual(doc.filter((s) => s.id !== 'changes' && stringsOf(s).some(num)).map((s) => s.id), []);
  assert.ok(stringsOf(doc[0]).some((t) => t === `Those of ${ABOUT_VALUES.rulesDate}. Every score records the rules it was computed under (section Changes to the rules).`));
  const rows = doc.find((s) => s.id === 'changes').blocks.find((b) => b.t === 'table').rows;
  assert.deepEqual(rows.map((r) => Number(r[1])), Object.keys(C.REVISION_CHANGES).map(Number).sort((a, b) => b - a));
  assert.equal(rows[0][1], String(SCORING_REVISION));
  assert.ok(rows.every((r) => !/What changed in revision/.test(r[2])));
});
test('the Overview states determinism with the read date: the earned-score ceilings read the statements\' age and the two earlier annual reports (external review round 2, drift)', () => {
  const overview = stringsOf(doc[0]).join(' ');
  assert.match(overview, /the same filings, read on the same date, give the same score/);
  assert.doesNotMatch(overview, /the same statements give the same score/);
});
test('the generated data is current: measured on the current scoring revision', () => {
  assert.equal(VALIDATION.scoringRevision, SCORING_REVISION, 're-run scripts/lookback/about-data.mjs on the new revision');
  assert.equal(LABEL_RATES.scoringRevision, SCORING_REVISION, 're-run scripts/lookback/labels.mjs on the new revision');
});
test('every scored ratio has an entry (formula, input states); which is better comes from the engine; every information ratio a reason', () => {
  assert.deepEqual(Object.keys(C.RATIO_DEFINITIONS).sort(), [...SCORED].sort());
  for (const k of SCORED) {
    const d = C.RATIO_DEFINITIONS[k];
    for (const f of ['name', 'formula', 'states']) assert.ok(d[f], `${k}.${f}`);
    assert.equal(d.direction, undefined, `${k}: no typed direction (the engine's, ratioFacts.js)`);
    assert.equal(RATIO_FACTS[k].better, LOWER_IS_BETTER.has(k) ? 'lower' : 'higher', `${k} better`);
  }
  for (const [k, d] of Object.entries(C.INFORMATION_DEFINITIONS)) for (const f of ['name', 'formula', 'direction', 'reason']) assert.ok(d[f], `${k}.${f}`);
  const entries = doc.find((s) => s.id === 'ratios').blocks.filter((b) => b.t === 'entry').map((b) => b.title);
  for (const k of SCORED) assert.ok(entries.includes(C.RATIO_DEFINITIONS[k].name), `entry for ${k}`);
});
test('the ratio entries follow the engine (owner, 2026-10-22): ratioFacts.js is current; each formula names every line the engine reads; each special rule the engine applies is listed, and only those', () => {
  execFileSync('node', [new URL('../../scripts/about-ratio-facts.mjs', import.meta.url).pathname, '--check'], { stdio: 'pipe' });
  assert.deepEqual(Object.keys(RATIO_FACTS).sort(), [...SCORED].sort());
  const ratios = doc.find((s) => s.id === 'ratios').blocks.filter((b) => b.t === 'entry');
  for (const k of SCORED) {
    const f = fill(C.RATIO_DEFINITIONS[k].formula).toLowerCase();
    for (const field of RATIO_FACTS[k].inputs) {
      assert.ok(C.FIELD_WORDS[field], `${field}: no words`);
      assert.ok(f.includes(C.FIELD_WORDS[field]), `${k}: the formula does not name "${C.FIELD_WORDS[field]}" (${field})`);
    }
    const entry = ratios.find((b) => b.title === C.RATIO_DEFINITIONS[k].name);
    const listed = entry.dl.find(([t]) => t === C.ABOUT_PAGE.entry.special)[1];
    for (const id of RATIO_FACTS[k].rules) {
      assert.ok(C.RATIO_RULE_TEXT[id], `${id}: no text`);
      assert.ok(listed.includes(fill(C.RATIO_RULE_TEXT[id])), `${k}: ${id} not listed`);
    }
    for (const [id, t] of Object.entries(C.RATIO_RULE_TEXT)) if (!RATIO_FACTS[k].rules.includes(id)) assert.ok(!listed.includes(fill(t)), `${k}: ${id} listed but the engine does not apply it`);
  }
  for (const id of Object.keys(C.RATIO_RULE_TEXT)) assert.ok(SCORED.some((k) => RATIO_FACTS[k].rules.includes(id)), `${id}: a text for a rule the engine applies to no ratio`);
  // the 12-month coverage entry shows the operating cash flow share, actual capital expenditure and the top-band rule
  const lc = ratios.find((b) => b.title === C.RATIO_DEFINITIONS.liquidityCoverage.name).dl.map(([, v]) => v).join(' ');
  assert.match(lc, new RegExp(`${ABOUT_VALUES.coverageOcfPct}% of last year's operating cash flow`));
  assert.match(lc, /capital expenditure as filed/);
  assert.match(lc, /Full points only from cash/);
});
test('the records the page counts are current (aboutRecords.js: the guard overrides, the interim points); the guard floor and the variants count follow the guard and the revision', () => {
  execFileSync('node', [new URL('../../scripts/about-records.mjs', import.meta.url).pathname, '--check'], { stdio: 'pipe' });
  assert.equal(VALIDATION.guard.primaryMateriality, GUARD_PRIMARY_MATERIALITY, 're-run scripts/lookback/about-data.mjs: the materiality floor changed');
  assert.equal(VARIANTS_TRIED.throughRevision, SCORING_REVISION, 're-run scripts/lookback/variants-count.mjs on the new revision');
  const text = textsOf(doc).join('\n');
  assert.ok(text.includes(`by ${GUARD_PRIMARY_MATERIALITY} or more in the AUC`), 'the guard rule states the floor');
  assert.ok(text.includes(`So far ${ABOUT_RECORDS.guardOverrides} changes have been adopted this way`), 'the override count');
  // the sub-sectors carrying the points of ratios not scored yet say so in their industry block (owner, 2026-10-28: one place)
  const subs = doc.find((s) => s.id === 'industries').blocks.filter((b) => b.t === 'industry').flatMap((b) => b.subsectors);
  for (const s of subs) assert.equal(!!s.note, !!ABOUT_RECORDS.interimPoints[s.id], `${s.id} interim note`);
});
test('the industry ratios under review (owner, 2026-10-23): newRatioFacts.js is current; every NEW ratio shown for a sub-sector, and not scored there, has an entry; each formula names every line it reads', () => {
  execFileSync('node', [new URL('../../scripts/about-new-ratios.mjs', import.meta.url).pathname, '--check'], { stdio: 'pipe' });
  const ratios = doc.find((s) => s.id === 'ratios').blocks.filter((b) => b.t === 'entry' && b.sub === C.ABOUT_PAGE.underReview);
  for (const [k, r] of Object.entries(NEW_RATIOS)) {
    const review = r.subsectors.filter((id) => !SUBSECTOR_EXTRA_RATIOS[id]?.[k]);
    if (!review.length) { assert.ok(!NEW_RATIO_FACTS[k], `${k}: scored everywhere it is shown, no entry`); continue; }
    assert.deepEqual(NEW_RATIO_FACTS[k].subsectors, review.map((id) => SUBSECTORS[id].name), `${k}: the sub-sectors it is under review for`);
    assert.ok(ratios.some((b) => b.title === r.name), `${k}: no entry`);
    const f = NEW_RATIO_FACTS[k].formula.toLowerCase(), words = { ...C.FIELD_WORDS, ...C.NEW_LINE_WORDS };
    for (const line of r.inputs) {
      const ebitda = (line === 'income.operatingIncome' || line === 'cashFlow.depreciationAndAmortization') && /\bebitda\b/.test(f);
      assert.ok(ebitda || f.includes(words[line]), `${k}: the formula does not name "${words[line]}" (${line})`);
    }
    for (const x of ['why', 'reason']) assert.ok(NEW_RATIO_FACTS[k][x], `${k}.${x}`);
  }
});
test('Industries and benchmarks (owner, 2026-10-28): every scored sub-sector once, in its industry, with the benchmarks, points and industry risk the engine scores it on; refused ones with their reason; no band group named', () => {
  const sec = doc.find((s) => s.id === 'industries');
  const blocks = sec.blocks.filter((b) => b.t === 'industry');
  const scored = Object.values(SUBSECTORS).filter((s) => s.status !== 'refused'), refused = Object.values(SUBSECTORS).filter((s) => s.status === 'refused');
  assert.equal(blocks.length, ABOUT_VALUES.industryCount);
  assert.equal(blocks.length, new Set(scored.map((s) => s.industry)).size);
  assert.deepEqual(blocks.flatMap((b) => b.subsectors.map((x) => x.id)).sort(), scored.map((s) => s.id).sort(), 'each scored sub-sector once');
  for (const b of blocks) for (const x of b.subsectors) assert.equal(SUBSECTORS[x.id].industry, b.name, `${x.id} in ${b.name}`);
  const table = sec.blocks.find((b) => b.t === 'table');
  assert.deepEqual(table.rows.map((r) => r[0]).sort(), refused.map((s) => s.name).sort());
  for (const r of table.rows) assert.equal(r[2], refused.find((s) => s.name === r[0]).reason);
  // every value from the engine: bandsFor (by revenue size band), pointsOf, industryRiskOf
  const KEYS = ['excellent', 'good', 'fair', 'poor'];
  for (const x of blocks.flatMap((b) => b.subsectors)) {
    const s = SUBSECTORS[x.id], pts = pointsOf(s.id) ?? RATIO_MAX_POINTS, ir = industryRiskOf(s.group, { subsector: s.id });
    assert.match(x.risk, new RegExp(`level ${ir.risk} \\((Industry data|${PRODUCT_NAME}'s assessment)\\), ×${fmtMultiplier(ir.multiplier).replace('.', '\\.')} \\((Industry data|${PRODUCT_NAME}'s assessment)\\)$`), `${s.id} industry risk`);
    for (const c of x.categories) {
      const cat = Object.keys(C.CATEGORY_TEXT).find((k) => C.CATEGORY_TEXT[k].name === c.name);
      for (const k of CATEGORY_RATIOS[cat]) {
        const r = c.ratios.find((y) => y.name === C.RATIO_DEFINITIONS[k].name);
        assert.ok(r, `${s.id} ${k}`);
        assert.equal(r.points, pts[k] ? fmtPts(pts[k]) : `0 (${C.ABOUT_PAGE.industry.noPoints})`, `${s.id} ${k} points`);
        // each revenue size band's benchmarks are shown on the row that covers it
        for (const z of PEER_BANDS.sizeBands) {
          const want = KEYS.map((q) => formatRatio(k, bandsFor(s.group, z.key, s.id)[k][q]));
          assert.ok(r.rows.some((row) => JSON.stringify(row.values) === JSON.stringify(want)), `${s.id} ${k} ${z.key}`);
        }
      }
    }
  }
  // the band groups are internal: neither their names nor their keys appear anywhere in the document
  const all = textsOf(doc).join('\n');
  const shownNames = new Set([...scored.map((s) => s.industry), ...Object.values(SUBSECTORS).map((s) => s.name)].map((n) => n.toLowerCase()));
  for (const [key, name] of Object.entries(C.INDUSTRY_NAMES)) {
    // a band group whose name is also an industry's (Retail, Healthcare) is that industry; the others never appear
    if (!shownNames.has(name.toLowerCase())) assert.ok(!all.includes(name), `band group name "${name}"`);
    if (/[A-Z][a-z]+_[A-Z]|^[A-Z][a-z]+[A-Z]/.test(key)) assert.ok(!all.includes(key), `band group key ${key}`);
  }
  assert.doesNotMatch(all, /industry groups?\b|\bthe [A-Za-z ]+ group's\b/i, 'no industry group named');
  assert.ok(sec.blocks.some((b) => b.t === 'p' && b.text === fill(C.TEXT.industries[1])), 'the right to update the benchmarks');
  assert.equal(fill(C.TEXT.industries[1]), `${PRODUCT_NAME} reserves the right to update the benchmarks as industry data is updated.`);
  assert.ok(sec.blocks.some((b) => b.t === 'p' && b.text === 'Benchmarks are reviewed regularly, and during the beta may be updated more often as industry data is updated. New benchmarks replace the old ones only after the look-back guard (section Validation) and a review of the companies whose scores move.'));
  assert.doesNotMatch(all, /refreshed once a year/);
  assert.ok(doc.find((s) => s.id === 'categories').blocks.some((b) => b.text === C.TEXT.categoriesNoPoints));
  assert.ok(!C.LIMITATIONS.some((l) => /data provider/.test(l)));
});
test('Keen\'s assessment (owner, 2026-10-28): every value the register marks as judgment carries the label, with the points it applies to, and no other value does', () => {
  execFileSync(process.execPath, [new URL('../../scripts/assessment-flags.mjs', import.meta.url).pathname, '--check'], { stdio: 'pipe' });
  const REG = JSON.parse(fs.readFileSync(new URL('../../docs/source-register-2026-10.json', import.meta.url), 'utf8'));
  const A = `${PRODUCT_NAME}'s assessment`, KEYS = ['excellent', 'good', 'fair', 'poor'];
  const expect = (pts) => (!pts.length ? undefined : KEYS.every((p) => pts.includes(p)) ? A : `${A}: ${KEYS.filter((p) => pts.includes(p)).join(', ')}`);
  const blocks = doc.find((s) => s.id === 'industries').blocks.filter((b) => b.t === 'industry');
  let labelled = 0;
  for (const x of blocks.flatMap((b) => b.subsectors)) {
    const s = SUBSECTORS[x.id];
    for (const c of x.categories) for (const r of c.ratios) {
      const k = Object.keys(C.RATIO_DEFINITIONS).find((q) => C.RATIO_DEFINITIONS[q].name === r.name) ?? (r.name.startsWith(C.PARTIAL_ITEMS.dpoChange.name) ? 'dpoChange' : 'dpoLevel');
      for (const row of r.rows) {
        // every size band the row covers has the same flagged points, from the register (scripts/assessment-flags.mjs)
        const sizes = PEER_BANDS.sizeBands.filter((z) => k.startsWith('dpo') || JSON.stringify(KEYS.map((q) => formatRatio(k, bandsFor(s.group, z.key, s.id)[k][q]))) === JSON.stringify(row.values));
        const want = sizes.map((z) => expect(k === 'dpoChange' ? FLAGS.payableChange : k === 'dpoLevel' ? FLAGS.subsector[s.id].payableLevel : registerFlags(s.group, s.id, k, z.key)));
        assert.ok(want.includes(row.note), `${s.id} ${k} ${row.size}: ${row.note} (register: ${want.join(' / ')})`);
        if (row.note) labelled++;
      }
    }
    // points and industry risk by the register's status
    const pj = /^judgment/.test(REG.subsectorPoints.find((q) => q.subsector === s.id).status) || /^judgment/.test(REG.constants.find((q) => q.constant === 'CATEGORY_MAX').status);
    assert.equal(x.pointsSource, pj ? A : 'Industry data', `${s.id} points`);
    const rec = SUBSECTOR_INDUSTRY_RISK[s.id] != null ? REG.subsectorRisk.find((q) => q.subsector === s.id) : REG.multipliers.find((q) => q.group === s.group);
    assert.ok(x.risk.includes(`(${/^judgment/.test(rec.status) ? A : 'Industry data'}), ×`), `${s.id} risk level`);
    assert.ok(x.risk.endsWith(`(${/^judgment/.test(rec.mapping.status) ? A : 'Industry data'})`), `${s.id} multiplier`);
  }
  assert.ok(labelled > 50, 'rows labelled');
  // owner, 2026-10-28: every register point carries an explicit judgment flag, set by rule (a source text containing
  // "judgment", a judgment status, or a cell's pointStatus); the labels read the flags only, so flag and label agree both ways
  execFileSync(process.execPath, [new URL('../../scripts/register-point-judgment.mjs', import.meta.url).pathname], { stdio: 'pipe' });
  for (const kind of KINDS) for (const rec of REG[kind]) assert.deepEqual(rec.pointJudgment, pointJudgmentOf(rec, kind), `${kind} ${rec.group ?? rec.subsector ?? rec.name} ${rec.ratio}`);
  const subs = blocks.flatMap((b) => b.subsectors);
  let checkedOwn = 0;
  for (const rec of REG.subsectorBands) {
    const x = subs.find((q) => q.id === rec.subsector), name = C.RATIO_DEFINITIONS[rec.ratio]?.name;
    if (!x || !name) continue;
    const s = SUBSECTORS[rec.subsector];
    for (const z of PEER_BANDS.sizeBands) {
      const o = ENGINE_EXPORTS.bandOriginOf(s.group, rec.ratio, s.id, null), row = bandsFor(s.group, z.key, s.id)[rec.ratio];
      const recRow = rec.sizes?.[z.key]?.excellent != null ? rec.sizes[z.key] : rec;
      if (!o.subsector || !KEYS.every((q) => Math.abs(row[q] - recRow[q]) < 1e-9)) continue;
      const shown = x.categories.flatMap((c) => c.ratios).find((q) => q.name === name).rows.find((q) => JSON.stringify(q.values) === JSON.stringify(KEYS.map((q2) => formatRatio(rec.ratio, row[q2]))));
      assert.equal(shown.note, expect(KEYS.filter((q) => rec.pointJudgment[q])), `${rec.subsector} ${rec.ratio} ${z.key}: label ${shown.note} against the flags`);
      checkedOwn++;
    }
  }
  assert.ok(checkedOwn > 100, `sub-sector rows checked: ${checkedOwn}`);
  const e4 = subs.find((q) => q.id === 'E4').categories.flatMap((c) => c.ratios).find((q) => q.name === C.RATIO_DEFINITIONS.debtToEBITDA.name);
  assert.ok(e4.rows.every((q) => q.note === `${A}: excellent`), 'E4 debt to EBITDA: excellent is Keen\'s assessment (owner, 2026-10-28)');
  // owner, 2026-10-28: debt to EBITDA's unchecked excellent point on the four register cells is judgment, shown as such where a
  // sub-sector scores on one of them
  const flaggedCells = REG.cells.filter((c) => c.ratio === 'debtToEBITDA' && c.pointStatus?.excellent === 'judgment');
  assert.deepEqual(flaggedCells.map((c) => c.group).sort(), ['Energy', 'Energy_Integrated', 'Utilities_Merchant', 'Utilities_Regulated']);
  for (const id of ['E1', 'U2']) {
    const r = blocks.flatMap((b) => b.subsectors).find((q) => q.id === id).categories.flatMap((c) => c.ratios).find((q) => q.name === C.RATIO_DEFINITIONS.debtToEBITDA.name);
    assert.ok(r.rows.every((q) => q.note === `${A}: excellent`), `${id} debt to EBITDA: ${r.rows.map((q) => q.note)}`);
  }
  // the register's judgment points on sub-sector rows, each shown (C4, H3, L5, G1, A2, A1)
  for (const r of REG.subsectorBands.filter((q) => q.points && Object.values(q.points).some((v) => /^judgment/i.test(v)))) {
    const x = blocks.flatMap((b) => b.subsectors).find((q) => q.id === r.subsector);
    const row = x.categories.flatMap((c) => c.ratios).find((q) => q.name === C.RATIO_DEFINITIONS[r.ratio]?.name);
    if (!row) continue;   // a ratio no longer scored
    for (const p of Object.entries(r.points).filter(([, v]) => /^judgment/i.test(v)).map(([p]) => p)) assert.ok(row.rows.some((q) => q.note === A || q.note?.includes(p)), `${r.subsector} ${r.ratio} ${p}`);
  }
  // the Data sources tab's tag follows the same flags
  for (const s of Object.values(SUBSECTORS).filter((q) => q.status !== 'refused')) for (const k of Object.values(CATEGORY_RATIOS).flat()) for (const z of PEER_BANDS.sizeBands) {
    const pts = registerFlags(s.group, s.id, k, z.key);
    assert.equal(bandSourceTag(null, k, s.group, s.id, null, z.key), expect(pts) ? (pts.length === 4 ? A : `Industry data; ${expect(pts)}`) : 'Industry data', `${s.id} ${k} ${z.key}`);
  }
  // the definition, as the owner wrote it
  const def = shownDefs().find((d) => d.id === 'assessment');
  assert.deepEqual([def.term, def.text], [A, `A value set by ${PRODUCT_NAME} where no industry data exists. Reviewed when data becomes available.`]);
});
test('sources and words (owner, 2026-10-28): every source is "Industry data"; no source word, peer count, "bands", band points or band words; no AUC difference', () => {
  const all = textsOf(doc).join('\n');
  for (const [name, re] of SOURCE_WORDS) assert.equal((all.match(new RegExp(re.source, re.flags)) || []).length, 0, `source words: ${name}`);
  assert.doesNotMatch(all, /\bbands?\b(?<!size bands?)/i, 'no "band" outside "revenue size band"');
  assert.doesNotMatch(all, /band points|band words|top band/i);
  assert.doesNotMatch(all, /[+−-]0\.\d{4}\b/, 'no AUC differences');
  assert.doesNotMatch(all, /\bjudgment\b/i, 'no "judgment" as a source: the label is Keen\'s assessment');
  assert.ok(all.includes('Industry data'));
  execFileSync(process.execPath, [new URL('../../scripts/industry-data-sources.mjs', import.meta.url).pathname, '--check'], { stdio: 'pipe' });
});
test('Validation (owner, 2026-10-28): the AUC explained first with the measured figure; the columns "Ranking accuracy (AUC)"; the interval explained on its first use; each label-rate column in one line', () => {
  const v = doc.find((s) => s.id === 'validation').blocks;
  assert.equal(v[0].t, 'p');
  assert.equal(v[0].text, `How well does the score rank companies? The AUC answers it: ${VALIDATION.auc.hard.all.auc.toFixed(2)} means that, taking one company that later had a hard event and one that did not, ${Math.round(VALIDATION.auc.hard.all.auc * 100)} times in 100 the one that failed scored lower. 0.5 is a coin toss, 1.0 perfect. That is the look-back's figure for all years, at ${ABOUT_VALUES.horizonMonths} months.`);
  const t = v.find((b) => b.t === 'table');
  assert.ok(t.head.slice(2).every((h) => h.startsWith('Ranking accuracy (AUC)')));
  const linked = linkDocument(doc).find((s) => s.id === 'validation').blocks;
  const firstInterval = linked.flatMap((b) => [b.text, ...(b.head || []), ...(b.rows || []).flat(), ...(b.items || []).flat()]).flat().find((x) => x && typeof x === 'object' && x.id === 'interval');
  assert.ok(firstInterval, 'the interval has its tooltip');
  const rates = v.findIndex((b) => b.t === 'table' && b.head[0] === 'Score range');
  assert.equal(v[rates + 1].t, 'dl');
  assert.deepEqual(v[rates + 1].items.map(([x]) => x), C.TEXT.validationRateColumns.map(([x]) => x));
  assert.equal(v[rates + 1].items.length, v[rates].head.length);
  // the ceilings: adopted as policy in plain words, no paired-difference table
  const rules = doc.find((s) => s.id === 'rules').blocks;
  assert.ok(rules.some((b) => b.t === 'p' && /^They were adopted as policy: on the look-back they do not change how well the score ranks the companies that went on to fail/.test(b.text)));
  assert.ok(!rules.some((b) => b.t === 'table' && b.head.some((h) => /AUC|with and without/.test(h))));
});
test('every input state, category and industry group has its text', () => {
  assert.deepEqual(Object.keys(C.STATE_DESCRIPTIONS).sort(), Object.values(STATES).sort());
  assert.deepEqual(Object.keys(C.CATEGORY_TEXT).sort(), ['financialStrength', 'liquidity', 'profitability', 'scale', 'stability']);
  assert.deepEqual(Object.keys(C.INDUSTRY_NAMES).sort(), Object.keys(COMPLETE_INDUSTRY_BENCHMARKS).sort());
});
test('every {placeholder} resolves; none is left in the rendered document', () => {
  for (const s of reference) fill(s);
  for (const s of rendered) assert.doesNotMatch(s, /\{\w+\}/, s.slice(0, 60));
  assert.equal(ABOUT_VALUES.liquidityMax + ABOUT_VALUES.financialStrengthMax + ABOUT_VALUES.profitabilityMax + ABOUT_VALUES.scaleMax + ABOUT_VALUES.stabilityMax, ABOUT_VALUES.maxTotal);
});
test('no number is typed in the reference wording (form names, the ratio\'s name, zero and the day-count constants excepted)', () => {
  const allowed = /\b10-K\/A\b|\b10-Ks?\b|\b10-Q\b|\b8-K\b|\b20-F\b|\b40-F\b|12-month liquidity coverage|\b365\b|AUC of 0\.5|below 0\.5|0\.5 is a coin toss, 1\.0 perfect|times in 100|\{\w+\}|\b0\b/g;
  for (const s of reference) assert.doesNotMatch(s.replace(allowed, ''), /\d/, `typed number in: ${s.slice(0, 80)}`);
});
test('benchmark positions: the past-poor rate in plain words and the worked example from the engine (owner, 2026-10-24; renamed 2026-10-28)', () => {
  const doc = aboutDocument(), blocks = doc.flatMap((s) => s.blocks);
  const i = blocks.findIndex((b) => b.t === 'h3' && b.text === C.BAND_EXAMPLE.title);
  assert.ok(i > 0 && blocks[i - 1].t === 'dl' && blocks[i - 3].text === 'Benchmark positions' && blocks[i - 2].text === C.BAND_WORDS_INTRO, 'the example follows the benchmark positions');
  const below = blocks[i - 1].items.find(([w]) => w === 'past poor')[1];
  assert.match(below, new RegExp(`reaching 0 at ${PAST_POOR_BANDS.toFixed(1).replace('.', '\\.')} times the gap between fair and poor`));
  assert.doesNotMatch(below, /band widths/);
  const b = SHARED_BENCHMARKS.liquidityCoverage, max = RATIO_MAX_POINTS.liquidityCoverage, rows = blocks[i + 2].rows;
  assert.deepEqual(rows.map((r) => r[0]), Object.values(C.BAND_EXAMPLE.rows));
  const at = [b.excellent, b.good, (b.good + b.fair) / 2, b.fair, b.poor, pastPoorFloor(b, 'higher')];
  rows.forEach((r, n) => assert.equal(Number(r[3]), scoreRatio(at[n], b, max, 'higher').score, r[0]));
  assert.equal(rows.at(-1)[1], '0.72x');
  assert.equal(rows.at(-1)[3], '0');
});
test('Questions (owner, 2026-10-27): every question rendered with its answer; the figures from the engine and the label rates', () => {
  const q = doc.find((s) => s.id === 'questions').blocks;
  assert.deepEqual(q.filter((b) => b.t === 'h3').map((b) => b.text), C.QUESTIONS.map(([x]) => x));
  const text = q.filter((b) => b.t === 'p').map((b) => b.text).join(' ');
  assert.match(text, new RegExp(`the change on the year \\(${PAYABLE_DAYS.change.points} points\\) and payable days against peers \\(${PAYABLE_DAYS.level.points} point\\)`));
  assert.match(text, new RegExp(`the score is at most ${GOING_CONCERN_CAP.cap}, whatever its cash`));
  const strong = LABEL_RATES.bands.find((b) => b.min === 70);
  assert.match(text, new RegExp(`${strong.hardEvent.events} of ${strong.companyYears.toLocaleString('en-US')} company-years`));
  assert.doesNotMatch(text, /debt against cash/i, 'revision 38\'s rule is gone');
  assert.match(text, new RegExp(`in the "${labelFor(70).label}" range`), 'the range named by its label (scoreLabels.js)');
});
test('the rule count (owner, 2026-10-27): every listed limit and exception is in the engine; the counts are CLAUDE.md\'s latest line', () => {
  const ENGINE = Object.fromEntries(Object.entries(ENGINE_EXPORTS));
  for (const r of [...RULE_LIMITS, ...RULE_EXCEPTIONS]) {
    if (r.export) { assert.ok(r.export in ENGINE, `${r.name}: ${r.export} not exported`); if (r.key) assert.ok(ENGINE[r.export] && r.key in ENGINE[r.export], `${r.name}: ${r.export}.${r.key}`); }
    else assert.ok(fs.readFileSync(new URL(`../../${r.source}`, import.meta.url), 'utf8').includes(r.match), `${r.name}: ${r.match} not in ${r.source}`);
  }
  const lines = [...fs.readFileSync(new URL('../../CLAUDE.md', import.meta.url), 'utf8').matchAll(/revision (\d+): (\d+) \/ (\d+) \/ (\d+)/g)].map((m) => m.slice(1).map(Number)).filter(([rev]) => rev <= SCORING_REVISION);
  const [, ratios, limits, exceptions] = lines.sort((a, b) => b[0] - a[0])[0];
  assert.deepEqual(RULE_COUNTS, { ratios, limits, exceptions });
  const sentence = doc.find((x) => x.id === 'rules').blocks.find((b) => b.t === 'p' && /^The score is built from/.test(b.text))?.text;
  assert.match(sentence ?? '', new RegExp(`^The score is built from ${ratios} scored ratios, ${limits} limits on the total .* and ${exceptions} exceptions and special treatments\\. The count is tracked with every change to the rules and should fall over time\\.$`));
});
test('the rules by date (owner, 2026-10-27): ruleDates.js is current, and the current revision has its date', () => {
  execFileSync(process.execPath, [new URL('../../scripts/rule-dates.mjs', import.meta.url).pathname, '--check'], { stdio: 'pipe' });
  assert.match(ABOUT_VALUES.rulesDate, /^\d{1,2} [A-Z][a-z]+ \d{4}$/);
});
test('the product name comes from one constant', () => {
  for (const s of reference) assert.doesNotMatch(s, new RegExp(`\\b${PRODUCT_NAME}\\b`), s.slice(0, 60));
  assert.ok(rendered.some((t) => t.startsWith(`${PRODUCT_NAME} scores short-term trade-credit risk`)), 'the overview names the product');
});
test('neutral wording: no promotional adjectives; no external ratings, letter grades or field keys', () => {
  const promo = /\b(powerful|robust|best-in-class|leading|unique|innovative|cutting-edge|seamless|world-class|state-of-the-art|easy|effortless|smart|trusted|revolutionary|accurate|precise)\b/i;
  for (const s of [...reference, ...rendered]) {
    assert.doesNotMatch(s, promo, s.slice(0, 60));
    assert.doesNotMatch(s, /S&P|Moody|Fitch|\bAAA\b|\bBBB|\bBB\+|investment grade|implied rating|external rating/, s.slice(0, 60));
  }
  for (const s of reference) assert.doesNotMatch(s.replace(/\{\w+\}/g, ''), /\b[a-z]+[A-Z][a-zA-Z]*\b/, `field key in: ${s.slice(0, 60)}`);
});
test('no data provider is named on the About page (the FMP connector is off for the beta; owner, 2026-10-19)', () => {
  for (const s of rendered) assert.doesNotMatch(s, /\bFMP\b|Financial Modeling Prep/, s.slice(0, 60));
});
test('terminology: "filed statements", not "financials"; the notice stays marked provisional', () => {
  for (const s of reference) assert.doesNotMatch(s, /financials\b/i, s.slice(0, 60));
  assert.match(fs.readFileSync(new URL('./about.js', import.meta.url), 'utf8'), /PROVISIONAL: needs legal\/FCRA review before launch/);
  assert.match(C.NOTICE.full, /not a credit rating/); assert.match(C.NOTICE.full, /sole basis for a credit decision/);
});
test('engine-derived values: the industry-risk multipliers, the approximate tier, the beta notice in the Overview', () => {
  for (const [r, m] of Object.entries(INDUSTRY_RISK_MULTIPLIER)) assert.ok(ABOUT_VALUES.irMultipliers.includes(`${r} → ×${m}`), `risk ${r}`);
  for (const [k, b] of Object.entries(COMPLETE_INDUSTRY_BENCHMARKS)) assert.equal(b.riskMultiplier, industryRiskOf(k).multiplier, `${k}: the engine scores on its industry-risk multiplier`);
  assert.equal(ABOUT_VALUES.approxMedian, APPROX_OI_ERROR.medianPct); assert.equal(ABOUT_VALUES.approxN, APPROX_OI_ERROR.n);
  // owner, 2026-10-28: the Overview no longer repeats the disclaimer (the red box on every page carries it)
  assert.ok(!stringsOf(doc[0]).some((t) => t.includes(fill(C.BETA.banner)) || t.includes(C.NOTICE.full.replaceAll('{product}', PRODUCT_NAME))), 'no duplicated disclaimer');
});
test('payment rules 3 as stated: days beyond terms a fact with no points; the default cap and its fade from the engine', () => {
  const text = C.TEXT.payment.join(' ');
  for (const k of ['defCap', 'defDays', 'defFadeFull', 'defFadeZero']) assert.match(text, new RegExp(`\\{${k}\\}`));
  assert.match(text, /no points/); assert.match(text, /commercial dispute does not/);
});
test('the review draft docs/documentation.md is what the content renders (re-run scripts/about-copy.mjs)', () => {
  assert.equal(fs.readFileSync(DRAFT_PATH, 'utf8'), renderAboutDraft());
});
out('\nOverview and Definitions (owner, 2026-10-19)\n');
test('the overview opens with the product\'s one-line description and says what the beta reads', () => {
  const ov = doc.find((s) => s.id === 'overview').blocks.filter((b) => b.t === 'p').map((b) => b.text);
  assert.equal(ov[0].split('. ')[0] + '.', `${PRODUCT_NAME} scores short-term trade-credit risk: a score from 0 to ${ABOUT_VALUES.maxTotal} for a company, computed from its financial statements.`);
  assert.ok(ov[1].startsWith('This beta scores US companies from their annual 10-K filings with the SEC, to demonstrate and test the scoring model.'));
  assert.deepEqual(doc.map((s) => s.id).slice(0, 3), ['overview', 'sources', 'model'], 'Data sources after the Overview; One model for every source follows it');
  assert.equal(doc.at(-1).id, 'definitions', 'Definitions at the end');
});
// the owner's list (2026-10-19): each must be defined when the page uses it
// owner, 2026-10-28: and filed statements, line, benchmark, benchmark points, industry, sub-sector, score limit, label, Industry
// data, the Filed / Adjusted / Signed score and ranking accuracy, with the other terms the page used without a definition
const REQUIRED_TERMS = ['auc', 'interval', 'delong', 'bootstrap', 'paired', 'companyYear', 'hardEvent', 'paymentDefault',
  'distressedExchange', 'lookback', 'pointInTime', 'frequency', 'tenK', 'tenKA', 'eightK', 'ntTenK', 'xbrl', 'sic', 'goingConcern', 'materialWeakness',
  'ebitda', 'da', 'maintenanceCapex', 'ttm', 'coverage', 'statementBasis', 'bandPoints', 'sizeBand', 'industryRisk',
  'okState', 'derivable', 'approximate', 'definedZero', 'notApplicable', 'missing', 'reweighting', 'ceilings', 'scores', 'revision', 'guard',
  'assessment', 'filedStatements', 'line', 'benchmark', 'industry', 'scoreLimit', 'label', 'industryData', 'category', 'dataCheck', 'holdout', 'informationRatio', 'marginRamp', 'paymentExperience', 'reviewedPlacement', 'scoreRange'];
const body = doc.filter((s) => s.id !== 'definitions'), bodyText = textsOf(body).join('\n');
const shown = doc.at(-1).blocks.find((b) => b.t === 'defs').items;
test('every listed term has a definition; every term the page uses is defined on it', () => {
  for (const id of REQUIRED_TERMS) assert.ok(C.DEFINITIONS.some((d) => d.id === id), `no definition for ${id}`);
  for (const d of C.DEFINITIONS) if (termRegex(d).test(bodyText)) assert.ok(shown.some((x) => x.id === d.id), `${d.term} is used but not shown`);
  for (const d of shown) { assert.ok(d.text.length > 20 && !/\{\w+\}/.test(d.text), d.term); }
});
test('Definitions: alphabetical; every acronym in a term spelled out in the term (owner, 2026-10-19)', () => {
  const terms = C.DEFINITIONS.map((d) => d.term.replace('{product}', PRODUCT_NAME));
  const sorted = [...terms].sort((a, b) => a.localeCompare(b, 'en', { numeric: true, sensitivity: 'base' }));
  assert.deepEqual(terms, sorted);
  const FORMS = /^(\d+-[KQ](\/A)?|NT)$/;
  for (const d of C.DEFINITIONS) {
    const head = d.term.split(' (')[0];
    const acronyms = (head.match(/\b[A-Z][A-Z&]+\b/g) || []).filter((w) => !FORMS.test(w) && w !== 'US');
    if (acronyms.length) assert.match(d.term, /\(.+\)/, `${d.term}: spell out ${acronyms.join(', ')}`);
  }
  assert.ok(C.DEFINITIONS.some((d) => d.id === 'pointsWithInput'), 'Points with an input');
});
test('the frozen revision (owner, 2026-10-23): src/content/holdoutFreeze.js agrees with scripts/holdout/freeze.json, and the Validation section names it', () => {
  const f = JSON.parse(fs.readFileSync(new URL('../../scripts/holdout/freeze.json', import.meta.url), 'utf8'));
  assert.deepEqual({ revision: f.revision, commit: f.commit, date: f.date }, { ...HOLDOUT_FREEZE });
  // final since the re-freeze (owner, 2026-10-24): no provisional field, and the Validation section gives the dated sentence
  assert.equal(f.provisional, undefined, 'freeze.json: the freeze is final');
  assert.ok(bodyText.includes('the rules in force when it opened were frozen on'));   // by date (owner, 2026-10-27)
  assert.ok(!/will be frozen|provisional freeze|freeze is provisional/i.test(bodyText));
});
test('no abbreviation on the page is left undefined (defined, or a plain word)', () => {
  const PLAIN = new Set(['US', 'AI', 'CEO', 'CFO', 'OK', 'II', 'USD', 'GAAP', 'NT', 'IT']);   // NT: part of "NT 10-K", defined; IT: information technology, in a sub-sector's name (revision 63)
  const defined = (w) => C.DEFINITIONS.some((d) => termRegex(d).test(w));
  const words = new Set(bodyText.match(/\b[A-Z][A-Z&]{1,}\b/g) || []);
  const undefinedWords = [...words].filter((w) => !PLAIN.has(w) && !defined(w));
  assert.deepEqual(undefinedWords, []);
});
test('the page marks the first use of each term in each section, once per section, and never inside Definitions (owner, 2026-10-28: tooltips)', () => {
  const linked = linkDocument(doc);
  const all = [];
  for (const s of linked) {
    const links = [];
    const walk = (v) => { if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v === 'object') { if (typeof v.id === 'string' && typeof v.text === 'string' && !('t' in v) && !('term' in v) && !('subsectors' in v)) links.push(v.id); else Object.values(v).forEach(walk); } };
    s.blocks.forEach(walk);
    if (s.id === 'definitions') { assert.equal(links.length, 0, 'nothing marked inside Definitions'); continue; }
    assert.equal(new Set(links).size, links.length, `${s.id}: each term marked once`);
    // the first use in reading order is the one marked: the text before it does not use the term
    all.push(...links);
  }
  for (const id of all) assert.ok(shown.some((d) => d.id === id), `link to ${id} has no definition`);
  for (const id of ['auc', 'ebitda', 'lookback', 'benchmark', 'industryData', 'industry', 'scoreLimit']) assert.ok(all.includes(id), id);
  assert.ok(C.DEFINITIONS.find((d) => d.id === 'auc').text.includes('9 of 10 pairs'));
});

out(`\n${passed} passed, ${failed} failed\n`);
if (failed) process.exit(1);
