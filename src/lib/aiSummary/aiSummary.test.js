// Review notes (prompt ai-summary-2): the deterministic findings, the rows, and the fact check. Notes written from the
// findings pass; every planted error fails with its own problem. Rows and findings come from the committed SEC
// snapshot, built as the server builds them. Run: node src/lib/aiSummary/aiSummary.test.js
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { rowsForModel } from './rows.js';
import { factCheck } from './factCheck.js';
import { AI_SUMMARY, SYSTEM_PROMPT, OUTPUT_SCHEMA, modelName } from './prompt.js';
import { buildReview, findingsForModel, REVIEW_RULES, REVIEW_SECTIONS } from '../reviewNotes/findings.js';
import { calculateFullScore, detectIndustry } from '../../../scoring-engine/index.js';

const out = process.stdout.write.bind(process.stdout);
let passed = 0, failed = 0;
function test(name, fn) { try { fn(); passed++; out(`  ✓ ${name}\n`); } catch (e) { failed++; out(`  ✗ ${name}\n      ${e.message.split('\n')[0]}\n`); } }

const snap = JSON.parse(fs.readFileSync(new URL('../../data/statementsSnapshot.json', import.meta.url), 'utf8'));
const { log, warn } = console;
const AS_OF = '2026-10-16';
function fileOf(ticker) {
  const fin = structuredClone(snap.companies[ticker].statements);
  console.log = console.warn = () => {};
  try {
    const industry = detectIndustry(fin.profile?.sector, fin.profile?.industry);
    return { file: { ticker, industry, baseScore: calculateFullScore(structuredClone(fin), industry), display: {}, dataChecks: fin.dataChecks ?? null, statementSource: 'SEC' }, fin };
  } finally { console.log = log; console.warn = warn; }
}
const review = (t, opts = {}) => { const { file, fin } = fileOf(t); return buildReview(file, fin, { asOf: AS_OF, ...opts }); };
const R = Object.fromEntries(['MSFT', 'SG', 'SM', 'AAPL', 'NEE', 'MCD'].map((t) => [t, review(t)]));
// Notes written straight from the findings (what a correct model writes): one per finding, in order; a ranking with
// its first fact, an adjustment with its effect, the rest by title (few numbers).
const notesFrom = ({ findings }) => ({ notes: findings.slice(0, AI_SUMMARY.notes.max).map((f) => ({ section: f.section, finding: f.id,
  text: f.ranking ? `By points lost, ${f.facts[0]}.` : f.effect ? `${f.title}: ${f.facts[0]}.` : `${f.title}.`, sources: [...f.rows] })) });
const pad = (n) => { while (n.notes.length < AI_SUMMARY.notes.min) n.notes.push({ ...n.notes[n.notes.length - 1], text: 'See the rows of this finding.' }); return n; };
const planted = (t, edit) => { const n = pad(notesFrom(R[t])); edit(n, R[t]); return factCheck(n, R[t].rows, R[t].findings); };
const fails = (res, re) => { assert.equal(res.pass, false, 'should fail'); assert.ok(res.problems.some((p) => re.test(p)), `no problem matching ${re}: ${JSON.stringify(res.problems)}`); };
const find = (t, id) => R[t].findings.find((f) => f.id === id);

out('Review notes: findings (deterministic, no AI)\n');
test('a payment default stays a flag while its cap applies, also once paid in full, and says when it was paid (owner, 2026-10-28)', () => {
  const { file, fin } = fileOf('MSFT');
  const def = (observedAt, curedAt = null) => buildReview(file, fin, { asOf: AS_OF, payments: [{ entry_id: 'd1', current: { observedAt, daysPastDue: 120, nature: 'credit', curedAt, state: 'active' } }] })
    .findings.find((f) => f.rule === 'flags.paymentDefault');
  assert.equal(def('2026-06-30').title, 'A credit-related payment default in your records');
  assert.equal(def('2026-06-30', '2026-09-15').title, 'A credit-related payment default in your records, paid in full 2026-09-15');
  assert.equal(def('2025-01-10', '2025-03-01').title, 'A credit-related payment default in your records, paid in full 2025-03-01', 'inside the fade: the cap still applies');
  assert.equal(def('2024-09-01'), undefined, 'past the fade: no cap, no flag');
  assert.ok(!REVIEW_RULES.some((r) => r.id === 'outliers.leverageTail'), 'the leverage tail rule is gone (revision 115)');
  assert.match(REVIEW_RULES.find((r) => r.id === 'outliers.industryRisk').says, /^The sub-sector, /);
});
test('every finding comes from a documented rule, in section order, with rows that exist', () => {
  const order = REVIEW_SECTIONS.map(([k]) => k);
  for (const [t, r] of Object.entries(R)) {
    const keys = new Set(r.rows.map((x) => x.key));
    for (const f of r.findings) {
      assert.ok(REVIEW_RULES.some((x) => x.id === f.rule), `${t} ${f.id}: rule ${f.rule}`);
      assert.ok(f.rows.length && f.rows.every((k) => keys.has(k)), `${t} ${f.id}: rows`);
    }
    const idx = r.findings.map((f) => order.indexOf(f.section));
    assert.deepEqual(idx, [...idx].sort((a, b) => a - b), `${t}: section order`);
  }
});
test('the same inputs give the same findings', () => assert.deepEqual(review('SM'), R.SM));
test('main reason: categories and ratios ranked by points lost, each ratio with its own category', () => {
  const c = find('SG', 'reason.categories');
  assert.deepEqual(c.ranking.items, ['Liquidity', 'Profitability']);   // revision 99: ROE and the operating margin count in Profitability (Financial strength before)   // revision 38: SG (no debt, losses) earns 60% on its debt ratios assert.equal(c.ranking.basis, 'points lost to weak ratios');
  assert.match(c.facts[0], /^Liquidity lost 36\.91 points to weak ratios \(22\.38 of 59\.29 earned\)$/);   // revision 113: SG (no debt, losses) has both debt ratios scored in Liquidity as cash covering debt (60% of 21.37); 28.36 / 9.56 of 37.92 in revisions 61-112   // revision 61 (Restaurants' own points; 22.29 / 15.63 in revisions 43-60; 17.69 / 20.23 in revisions 36-42)
  // AAPL (blank gross interest with long-term debt): missing inputs are not weakness: Financial strength's 5.5 missing
  // points are kept apart, and the blank ratio is not ranked (SM until revision 28 read its D&A from the printed statement)
  const rc = find('AAPL', 'reason.categories');
  assert.ok(rc.facts.includes('5.67 points had no input (missing figures, not weakness)'), JSON.stringify(rc.facts));   // revision 116: Technology's industry set (5.5 before)
  assert.ok(!find('AAPL', 'reason.ratios').facts.some((x) => /EBITDA to interest/.test(x)), 'missing ratios are not ranked as weak');
  assert.match(find('MCD', 'reason.ratios').facts[0], /^12-month liquidity coverage \(Liquidity\) lost 12\.42 of 14 points$/);   // revision 117: dividends at half lift its coverage (14 of 14 lost in revisions 42-116); revision 61: Restaurants' coverage carries 14 points (11.85 before); revision 42: operating cash flow counts at half
  assert.match(find('MCD', 'reason.ratios').facts[1], /^Liabilities to assets \(Financial strength\) lost 7\.95 of 9\.35 points$/);   // revision 61 (8.95 of 10.53 in revisions 36-60; 9.35 of 11 in revisions 32-35)
});
test('red flags, outliers, missing figures: SG\'s distress cap, RRC\'s missing inputs and industry risk', () => {
  assert.ok(R.SG.findings.some((f) => f.section === 'flags' && /Distress cap/.test(f.title)));
  const m = find('AAPL', 'adjust.missing.income_interestExpense');
  assert.equal(m.title, 'Consider filling in interest expense (gross) from the 10-K');
  assert.match(m.facts[0], /^interest expense \(gross\) is blank; it restores EBITDA to interest \(Financial strength\)$/);
  assert.equal(m.facts[1], '5.67 points at stake');   // revision 116 (5.5 before)
  assert.equal(R.AAPL.findings.filter((f) => f.rule === 'adjust.missing').length, 1, 'one note per blank line, not one per ratio');
  assert.ok(!R.AAPL.findings.some((f) => /EBITDA from|filling in EBITDA/i.test(f.title)), 'never EBITDA itself');
  assert.match(find('SM', 'outliers.industryRisk').facts[0], /77 before and 72 after the industry-risk multiplier of [A-Za-z&,' ]+ \(×0\.94, industry risk 4\)/);   // owner, 2026-10-28: the sub-sector named   // revision 116 (76 / 71 in revision 115, 75 / 70 in revisions 70-114); revision 70: E1's own points and rows (76 / 71 in revisions 43-69; 77 / 72 in revision 42, 84 / 79 in revisions 36-41, 87 / 82 in revisions 33-35)
});
test('adjustments come from rules with visible triggers; effects are the engine\'s dry run; nothing is applied', () => {
  const i = find('AAPL', 'adjust.missing.income_interestExpense');
  const { file, fin } = fileOf('AAPL');
  const copy = structuredClone(fin); copy.income.interestExpense = 1;
  console.log = console.warn = () => {}; const dry = calculateFullScore(copy, file.industry).total - file.baseScore.total; console.log = log; console.warn = warn;
  assert.equal(i.effect, dry); assert.ok(i.facts.includes(`would change the score by up to +${dry}`)); assert.ok(i.facts.includes('5.67 points at stake'));
  // revision 36: NEE's leverage ceiling (69) held its score, so credit lines were not suggested; revision 42: its score (66)
  // is below that ceiling, so a credit line lifts it and is suggested, with its dry-run effect
  // revision 71: on U1's own points NEE reaches 69 and its leverage ceiling (69) binds again, so credit lines were not suggested;
  // revision 116: on the utilities' industry points NEE is below its ceiling again, so a credit line is suggested with its effect;
  // revisions 118-119: on U1's own points and its debt / EBITDA row without the notch NEE reaches 71 before the leverage ceiling
  // (69), which binds again, so credit lines are not suggested
  assert.equal(find('NEE', 'adjust.creditLines'), undefined, 'suggested only where it would lift the score');
  assert.ok(R.NEE.findings.some((f) => f.section === 'flags' || f.section === 'outliers' || f.section === 'reason'), 'NEE still reviewed');
  for (const r of Object.values(R)) for (const f of r.findings.filter((x) => x.section === 'adjustments' && 'effect' in x)) assert.ok(f.effect > 0, `only items that would lift the score: ${f.id}`);
  assert.ok(review('DUK').findings.find((f) => f.id === 'adjust.creditLines').effect > 0);
  assert.ok(find('MCD', 'adjust.buybacks'));
  const before = JSON.stringify(fin); buildReview(file, fin, { asOf: AS_OF }); assert.equal(JSON.stringify(fin), before, 'the statements are never changed');
  assert.ok(!find('MSFT', 'adjust.supplierFinance'), 'payable days only for a goods business');
});
test('old figures: past 9 months the age is a finding and the latest 10-Q a check', () => {
  const r = review('SM', { asOf: '2026-12-31' });
  assert.ok(r.findings.some((f) => f.id === 'uncertain.periodAge')); assert.ok(r.findings.some((f) => f.id === 'adjust.latest10Q'));
  assert.ok(!R.SM.findings.some((f) => f.id === 'uncertain.periodAge'));
});
test('the model gets the findings and rows only (key, label, value); typed payment notes never', () => {
  const { file, fin } = fileOf('SM');
  const r = buildReview(file, fin, { asOf: AS_OF, payments: [{ entry_id: 'e1', current: { observedAt: '2026-09-30', daysBeyondTerms: 12, note: 'SECRET NOTE', state: 'active' } }] });
  const sent = JSON.stringify({ findings: findingsForModel(r.findings), rows: rowsForModel(r.rows) });
  assert.ok(/12 days beyond terms/.test(sent)); assert.ok(!/SECRET/.test(sent));
  for (const x of rowsForModel(r.rows)) assert.deepEqual(Object.keys(x).sort(), ['key', 'label', 'value']);
});
test('the prompt and schema: findings only, sections, about 6 numbers, extreme values in words', () => {
  for (const s of ['Write ONLY these', 'at most 6 figures across all notes', 'in words', 'by points lost', 'own category', '"sources"']) assert.ok(SYSTEM_PROMPT.includes(s), s);
  assert.deepEqual(OUTPUT_SCHEMA.required, ['notes']); assert.equal(AI_SUMMARY.promptVersion, 'ai-summary-4'); assert.equal(AI_SUMMARY.name, 'Review notes');
});

out('\nReview notes: fact check, notes written from the findings pass\n');
for (const t of ['MSFT', 'SG', 'SM', 'AAPL', 'NEE', 'MCD']) test(`${t}: notes from its findings pass`, () => { const r = factCheck(pad(notesFrom(R[t])), R[t].rows, R[t].findings); assert.deepEqual(r.problems, []); });

out('\nReview notes: fact check, planted errors fail\n');
test('the bottom line comes first, once, in plain words (score, label, the main driver)', () => {
  for (const t of Object.keys(R)) { const b = R[t].findings[0]; assert.equal(b.id, 'summary.bottomLine', t); assert.match(b.facts[1], /^main driver: /); }
  assert.match(find('SG', 'summary.bottomLine').facts[1], /distress cap/);
  fails(planted('SM', (n) => { n.notes.push(n.notes.shift()); n.notes.sort((a, b) => (a.section === 'summary') - (b.section === 'summary')); }), /first note must be the bottom line/);
});
test('each item once: the past-poor list skips ratios already ranked, at most 3 then "and N more"', () => {
  const pp = find('SG', 'outliers.pastPoor');
  const ranked = find('SG', 'reason.ratios').rows;
  assert.ok(pp.rows.every((k) => !ranked.includes(k)));
  assert.match(pp.facts[0], /^also past the poor point: .+ and \d+ more$/);
  // revision 115: MCD's ROE (0 at negative equity in revisions 99-114, its one past-poor ratio not ranked) is information
  assert.equal(find('MCD', 'outliers.pastPoor'), undefined);
});
test('missing data presented as weakness fails; EBITDA as a line to enter fails', () => {
  fails(planted('AAPL', (n, r) => { const f = r.findings.find((x) => x.rule === 'adjust.missing'); const i = n.notes.findIndex((x) => x.finding === f.id); n.notes[i].text = 'EBITDA to interest is weak because interest expense is missing.'; }), /missing data presented as weakness/);
  fails(planted('AAPL', (n, r) => { const f = r.findings.find((x) => x.rule === 'adjust.missing'); const i = n.notes.findIndex((x) => x.finding === f.id); n.notes[i].text = 'Consider entering EBITDA from the 10-K: 5.74 points at stake.'; }), /EBITDA suggested as a line to enter/);
});
test('a new finding (an id not given)', () => fails(planted('SM', (n) => { n.notes[0].finding = 'reason.invented'; }), /no new findings/));
test('a note in the wrong section', () => fails(planted('SM', (n) => { n.notes[0].section = 'flags'; }), /is in section flags/));
test('notes out of section order', () => fails(planted('SM', (n) => { n.notes.reverse(); }), /order:/));
test('a source outside its finding', () => fails(planted('SM', (n) => { n.notes[0].sources.push('ratio.roa'); }), /not a row of its finding/));
test('a number not in its finding (a computed total)', () => fails(planted('SM', (n) => { n.notes[0].text = 'By points lost, Financial strength lost the most, 30.17 points with Liquidity.'; }), /number: 30\.17/));
test('an extreme value written as a number', () => fails(planted('SG', (n, r) => { const f = r.findings.find((x) => x.id === 'outliers.pastPoor'); const i = n.notes.findIndex((x) => x.finding === f.id); n.notes[i].text = 'EBITDA/Interest is -3567.42x.'; n.notes[i].sources = [...f.rows]; }), /extreme value -3567\.42x/));
test('a count written as a word', () => fails(planted('AAPL', (n) => { const i = n.notes.findIndex((x) => x.rule === undefined && x.finding.startsWith('adjust.missing')); n.notes[i].text = 'Two ratios need interest expense, 5.74 points at stake.'; }), /count written as a word/));
test('too many numbers', () => fails(planted('SM', (n) => { const i = n.notes.findIndex((x) => x.finding === 'reason.ratios'); n.notes[i].text = `By points lost, ${find('SM', 'reason.ratios').facts.join('; ')}.`; }), /numbers; at most about 6/));
test('a comparison in a finding without a ranking', () => fails(planted('SM', (n) => { const i = n.notes.findIndex((x) => x.finding === 'outliers.industryRisk'); n.notes[i].text = 'The largest move: the score went from 64 to 62.'; }), /comparison: "largest" in a finding without a ranking/));
test('a comparison without its basis', () => fails(planted('SM', (n) => { const i = n.notes.findIndex((x) => x.finding === 'reason.categories'); n.notes[i].text = 'Liquidity is the weakest category.'; }), /without its basis/));
test('a comparison naming the wrong item', () => fails(planted('SG', (n) => { const i = n.notes.findIndex((x) => x.finding === 'reason.categories'); n.notes[i].text = 'By points lost to weak ratios, Financial strength lost the most.'; }), /first-ranked item \(Liquidity\)/));
test('a ratio named with the wrong category', () => fails(planted('MCD', (n) => { const i = n.notes.findIndex((x) => x.finding === 'reason.ratios'); n.notes[i].text = 'In Liquidity, Liabilities to assets lost 6.2 of 7.7 points.'; }), /Liabilities to assets is named with Liquidity, its category is Financial strength/));
test('forecast wording and an outside name', () => { const r = planted('SM', (n) => { n.notes[0].text += ' Analysts expect gas prices to recover.'; }); fails(r, /forecast/); fails(r, /name: "Analysts"/); });
test('an instruction instead of something to consider', () => fails(planted('AAPL', (n) => { const i = n.notes.findIndex((x) => x.finding === 'adjust.missing.income_interestExpense'); n.notes[i].text = 'Interest expense should be corrected.'; }), /instruction "should"/));
test('a band word against the band', () => fails(planted('MCD', (n) => { const i = n.notes.findIndex((x) => x.finding === 'adjust.buybacks'); n.notes[i].text = 'Equity is strong.'; }), /band words: "strong"/));
test('too few notes (4, or as many as there are findings)', () => { const n = notesFrom(R.SM); n.notes = n.notes.slice(0, 2); fails(factCheck(n, R.SM.rows, R.SM.findings), /4 to 8 notes/);
  const m = notesFrom(R.MSFT); assert.equal(R.MSFT.findings.length, 3); assert.deepEqual(factCheck(m, R.MSFT.rows, R.MSFT.findings).problems, [], 'a clean file: 3 findings (bottom line, 2 reasons; revision 117\'s dividends at half bring its coverage back above 1.2x, so the credit-line suggestion of revisions 43-116 is gone; 3 in revision 42), as many notes as findings'); });
test('advice outside the adjustments section (a new finding in disguise)', () => fails(planted('SG', (n) => { const i = n.notes.findIndex((x) => x.section === 'flags'); n.notes[i].text += ' Check the conditions behind it.'; }), /advice "Check" outside the adjustments section/));
test('the model is shown by name, not by its ID (QA Q29)', () => {
  assert.equal(modelName('claude-opus-5-5'), 'Claude Opus 5.5');
  assert.equal(modelName('claude-haiku-4-5-20251001'), 'Claude Haiku 4.5');
  assert.equal(modelName('something-else'), 'something-else');
});

test('a category named for one ratio but not the next', () => fails(planted('SG', (n) => { const i = n.notes.findIndex((x) => x.finding === 'reason.ratios'); n.notes[i].text = 'By points lost, Operating cash flow ratio (Liquidity) lost the most, all 14 of 14 points, ahead of Debt to EBITDA.'; }), /Debt to EBITDA is named with Liquidity, its category is Financial strength/));   // revision 61: SG's ranked ratios are now the OCF ratio, the coverage and debt to EBITDA (EBITDA to interest until revision 60)
out(`\n${passed} passed, ${failed} failed\n`);
if (failed) process.exit(1);
