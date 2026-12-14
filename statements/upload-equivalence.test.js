// Same inputs, same score, from any source (owner, 2026-10-20, decision 5): every gold-set 10-K (the 19 companies and the
// extended 81) scored through the SEC path and through the upload path must give the same score, ratio by ratio, with the
// same ceilings. Three comparisons:
// 1. the upload input shape (statements/upload-shape.js): SEC statements -> shape -> canonical;
// 2. the template and the upload adapter (Workstream 3 release 1, statements/upload-adapter.js): SEC statements -> what a
//    user would enter in the template (lines Keen computes left to Keen, outflows positive) -> the adapter's checks and
//    computed lines -> canonical. A 10-K the SEC path refuses is refused through the template with the same code;
//    2b. the same through a real file: the template filled with ExcelJS (scripts/lib/upload-template-xlsx.mjs), read back
//    by the server's reader (server/xlsxRead.js, statements/upload-layout.js): the same template values, the same score;
// 3. the printed lines (the 19 gold companies, every line located in the printed 10-K, docs/gold-set-2026-10.md) entered by
//    hand: every line within half a printed unit of the SEC read, and the same score; each difference is traced to a line
//    (the SEC value put back gives the SEC score exactly). Tolerances: owner, 2026-10-21 (question 12).
// The SEC side is read as the SEC client reads it: the latest 10-K, the two previous fiscal years from the earlier 10-Ks as
// filed, the bankruptcy 8-K check. Never calls SEC. Run: node statements/upload-equivalence.test.js
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fromCompanyFacts } from './sec-adapter.js';
import { earlierTenKs, yearFromEarlierTenK, historyFrom, bankruptcyFiledOf, HISTORY_YEARS, cutFacts, cutSubmissions } from './history.js';
import { LINE_RULES, ruleOfOrigin } from './lineRules.js';
import { toUploadShape, fromUploadShape } from './upload-shape.js';
import { templateFromStatements, STATUS, LINE } from './upload-template.js';
import { fromTemplate } from './upload-adapter.js';
import { INDUSTRY_CHOICES } from './sic.js';
import { sicEntry } from '../scoring-engine/classification.js';
import { extrasAt } from './verify/checks.js';
import { calculateFullScore, detectIndustry, detectUtilityType, industryOf } from '../scoring-engine/index.js';
import { readWorkbook } from '../server/xlsxRead.js';
import { templateFromWorkbook } from './upload-layout.js';
import { workbookBuffer } from '../scripts/lib/upload-template-xlsx.mjs';

globalThis.fetch = () => { throw new Error('live network call in a test'); };
const out = process.stdout.write.bind(process.stdout);
let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; out(`  ✓ ${name}\n`); }
  catch (e) { failed++; out(`  ✗ ${name}\n      ${String(e.message).split('\n').slice(0, 8).join('\n      ')}\n`); }
}
const FETCHED_AT = '2026-10-14T00:00:00.000Z';   // the gold set's recording date (the upload's date in comparisons 2 and 3)
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const quiet = (fn) => { const { log, warn, info } = console; console.log = console.warn = console.info = () => {}; try { return fn(); } finally { Object.assign(console, { log, warn, info }); } };
function secRead(f) {
  // bankLines: the deposit and loan lines the bank rule read, kept for the template (never scored)
  const st = fromCompanyFacts(f.companyfacts, { submissions: f.submissions, ticker: f.ticker, fetchedAt: FETCHED_AT, faceTags: f.faceTags || null, bankLines: true });
  const years = [];
  for (const e of earlierTenKs(f.submissions, { before: st.period.filed ?? '9999-12-31' }).slice(0, HISTORY_YEARS + 2)) {
    if (historyFrom(years, st.period.end).length >= HISTORY_YEARS) break;
    years.push(yearFromEarlierTenK(f.companyfacts, f.submissions, e, { ticker: f.ticker }));
  }
  st.history = historyFrom(years, st.period.end);
  st.bankruptcyFiled = bankruptcyFiledOf(f.submissions, FETCHED_AT);
  // revision 101: the upload template has no operating lease cost line yet (docs/backlog.md), so an upload's debt / EBITDA
  // keeps EBITDA as filed, with the note; the SEC side is compared without the line
  if (st.extraLines) delete st.extraLines.operatingLeaseCost;
  return st;
}
// the earlier 10-Ks behind the SEC history, read in full as statements/history.js reads them (the prior years by hand)
function earlierStatements(f, sec) {
  const filed = Object.fromEntries(earlierTenKs(f.submissions, { before: sec.period.filed ?? '9999-12-31' }).map((e) => [e.accession, e.filed]));
  return sec.history.map((y) => fromCompanyFacts(cutFacts(f.companyfacts, filed[y.accession]), { submissions: cutSubmissions(f.submissions, filed[y.accession]), ticker: f.ticker, fetchedAt: filed[y.accession], priorRead: true }));
}
const approximatedOI = (st) => ruleOfOrigin('income.operatingIncome', st.sources?.origin?.['income.operatingIncome']) === LINE_RULES.operatingIncomeApprox;
const priorApproximated = [];   // the gold companies whose earlier year's operating income the SEC path approximates
const score = (st) => quiet(() => calculateFullScore(structuredClone(st), industryOf(st.profile)));
// revision 112 (owner, 2026-10-27): debt to tangible net worth needs the goodwill and intangibles lines, which the upload
// template does not have, so an upload keeps liabilities / assets' full points in retail, restaurants, wholesale and
// contractors; the SEC side is compared as an upload scores it (docs/backlog.md: the template lines). Every other ratio,
// ceiling and the total are still held to the SEC path.
// revision 114 (owner, 2026-10-27): the change in payable days reads the earlier year's payables and cost of revenue
// (revision 110's history lines), which an upload's history does not carry, so an upload keeps today's weights for it
const secAsUpload = (st) => score({ ...st, source: 'upload', ...(Array.isArray(st.history) ? { history: st.history.map(({ costOfRevenue, receivables, inventory, payables, ...y }) => y) } : {}) });
const ceilingsOf = (r) => (r.ruleEffects.ceilings?.applied || []).map((c) => [c.id, c.cap]);
const ratioDiff = (a, b) => Object.keys(a.scores).filter((k) => a.scores[k].score !== b.scores[k]?.score).map((k) => `${k} ${a.scores[k].score} (${a.scores[k].state}) -> ${b.scores[k]?.score} (${b.scores[k]?.state})`);
function sameScore(a, b) {
  const diff = ratioDiff(a, b);
  assert.equal(b.total, a.total, `total ${a.total} -> ${b.total}; ${diff.join('; ') || 'no ratio differs'}`);
  assert.deepEqual(diff, [], 'a ratio scores differently');
  assert.deepEqual(ceilingsOf(b), ceilingsOf(a), 'the ceilings differ');
}
// the industry a user picks (statements/sic.js INDUSTRY_CHOICES): the company's own (sector, industry) where the list has
// it, else the first choice landing in the same bucket (a calibration ticker's reviewed label is not a SIC row)
const bucketOf = (p) => detectUtilityType({ profile: p }, detectIndustry(p.sector, p.industry));
const choiceFor = (p) => (INDUSTRY_CHOICES.find((c) => c.sector === p.sector && c.industry === p.industry) || INDUSTRY_CHOICES.find((c) => !c.refused && bucketOf(c) === bucketOf(p)))?.id;
// revision 48: the industry answer is the company's SIC code where the code's band group is the one the SEC path scores it
// on, so the upload carries the same sub-sector (it sets the industry risk); else the industry choice above (an upload and
// the matching SEC company in one band group waits for the bands step: docs/backlog.md)
// revision 69: a company placed by a reviewed code (asSic; IBP as 1742) answers with that code, as a user entering the code of
// its business would
// revision 71: groups compared after the utility type is resolved (a calibration ticker's 'Utilities' is the code's
// 'Utilities_Regulated'), so DUK and IDA answer with their SIC code and carry U1, as the SEC path does
const sameGroup = (code, p) => { const g = sicEntry(code)?.group; return !!g && detectUtilityType({ profile: p }, g) === detectUtilityType({ profile: p }, industryOf(p)); };
const industryAnswerFor = (p) => (p.subsector?.asSic && sameGroup(p.subsector.asSic, p) ? { sic: String(p.subsector.asSic) }
    : p.subsector?.code === `SIC ${Number(p.sic)}` && sameGroup(p.sic, p) ? { sic: String(p.sic) } : { choice: choiceFor(p) });
// the balance check's lines as printed (a user enters the printed total liabilities and equity and any temporary equity)
function checkLinesAt(gaap, end) {
  if (!end) return {};
  const x = extrasAt(gaap, end);
  const temp = x.TemporaryEquityCarryingAmountIncludingPortionAttributableToNoncontrollingInterest
    ?? ((x.TemporaryEquityCarryingAmountAttributableToParent || 0) + (x.RedeemableNoncontrollingInterestEquityCarryingAmount || x.RedeemableNoncontrollingInterestEquityCommonCarryingAmount || 0) + (x.RedeemablePreferredStockCarryingAmount || 0));
  return { totalLiabilitiesAndEquity: x.LiabilitiesAndStockholdersEquity ?? null, temporaryEquity: temp || null };
}
// the net-income check's lines as printed: discontinued operations, and the noncontrolling interest's share where the net
// income read is the company's own (NetIncomeLoss; statements/verify/checks.js identities does the same)
function incomeLinesAt(gaap, st) {
  const x = extrasAt(gaap, st.period.end);
  const disc = x.IncomeLossFromDiscontinuedOperationsNetOfTax ?? x.IncomeLossFromDiscontinuedOperationsNetOfTaxAttributableToReportingEntity ?? null;
  const parent = /NetIncomeLoss/.test(st.sources?.origin?.['income.netIncome'] || '');
  const nci = !parent ? null : x.NetIncomeLossAttributableToNoncontrollingInterest
    ?? (isNum(x.NetIncomeLossAttributableToNonredeemableNoncontrollingInterest) || isNum(x.NetIncomeLossAttributableToRedeemableNoncontrollingInterest)
      ? (x.NetIncomeLossAttributableToNonredeemableNoncontrollingInterest || 0) + (x.NetIncomeLossAttributableToRedeemableNoncontrollingInterest || 0) : null);
  // equity-method income, where the pre-tax line printed is before it (the SEC check's rule)
  const preTaxExclEq = /MinorityInterestAndIncomeLossFromEquityMethodInvestments/.test(st.sources?.origin?.['income.incomeBeforeTax'] || '');
  return { equityMethodIncome: preTaxExclEq ? x.IncomeLossFromEquityMethodInvestments ?? null : null, discontinuedOperations: disc, netIncomeToNoncontrolling: nci };
}
const templateOf = (st, f) => templateFromStatements(st, {
  answers: { industry: industryAnswerFor(st.profile) },
  checkLines: { current: { ...checkLinesAt(f.companyfacts.facts['us-gaap'], st.period.end), ...incomeLinesAt(f.companyfacts.facts['us-gaap'], st) }, prior: checkLinesAt(f.companyfacts.facts['us-gaap'], st.prior?.periodEnd) }
});
// The net-income check in the template round trip (owner, 2026-10-21, on #163 and #164): with equity-method income,
// discontinued operations and the noncontrolling interest's share on the template, these 10-Ks still flag it (a flag only,
// never blocking): the SEC path's own check flags them too (their noncontrolling share is not under the standard tags; NEE
// prints it, -1,503M, and entered by hand it passes). 14 flagged without the three lines, 4 with the first two (CNNE: its
// equity-method income). The test fails if the set changes.
const NET_INCOME_FLAGGED = ['NEE', 'RMR', 'TLRY'];
const netIncomeFlagged = [];
const upload = (t) => fromTemplate(JSON.parse(JSON.stringify(t)), { uploadedAt: FETCHED_AT });   // the upload travels as JSON

// the printed lines: half of each printed unit, summed over the printed parts (statements/gold.test.js)
const unitOf = (x) => x.scale / 10 ** ((String(x.printed).match(/\.(\d+)/) || ['', ''])[1].length);
const slack = (line) => (line.lines ? line.lines.reduce((a, x) => a + 0.51 * unitOf(x), 0) : 0.51e6);

out('upload equivalence: the gold set through the SEC path and through the upload path\n');
let n = 0, refused = 0, printed = 0;
const viaFile = [];   // [ticker, sec, template values]: comparison 2b, run after the loop (writing a workbook is asynchronous)
const GOLD = new URL('./fixtures/gold/', import.meta.url);
for (const dir of [GOLD, new URL('./fixtures/gold-extended/', import.meta.url)]) {
  for (const file of fs.readdirSync(dir).filter((x) => x.endsWith('.json')).sort()) {
    const f = JSON.parse(fs.readFileSync(new URL(file, dir), 'utf8'));
    let sec;
    try { sec = quiet(() => secRead(f)); } catch (e) {
      // a 10-K the SEC path refuses is refused through the template, with the same code (closes the CASS gap)
      test(`${f.ticker}: refused on the SEC path (${e.code}) and through the template with the same code`, () => {
        assert.ok(e.detail?.statements, `${f.ticker}: ${e.message}`);
        const r = upload(templateOf(e.detail.statements, f));
        assert.equal(r.outcome, 'refused', `the upload is ${r.outcome}: ${r.message}`);
        assert.equal(r.refusal.code, e.code);
      });
      refused++;
      continue;
    }
    n++;
    test(`${f.ticker} FY${sec.period.fiscalYear}: same score through the upload shape`, () => {
      const up = fromUploadShape(JSON.parse(JSON.stringify(toUploadShape(sec))));
      sameScore(secAsUpload(sec), score(up));
      // the non-scoring lines travel too (2.4): the same values as read
      for (const k of ['propertyPlantEquipmentNet', 'depreciation']) assert.equal(up.extraLines?.[k] ?? null, typeof sec.extraLines?.[k] === 'number' ? sec.extraLines[k] : null, `extra line ${k}`);
    });
    const t = templateOf(sec, f);
    test(`${f.ticker} FY${sec.period.fiscalYear}: same score through the template and the upload adapter`, () => {
      const r = upload(t);
      assert.equal(r.outcome, 'statements', `${r.outcome}: ${r.message}`);
      sameScore(secAsUpload(sec), score(r.statements));
      if (r.flagged.some((c) => c.id === 'subtotal.netIncome')) netIncomeFlagged.push(f.ticker);
      assert.deepEqual(r.statements.history, sec.history.map((y) => ({ periodEnd: y.periodEnd, operatingIncome: y.operatingIncome ?? null, operatingCashFlow: y.operatingCashFlow ?? null, revenue: y.revenue ?? null })), 'the history differs');
      assert.deepEqual(r.statements.prior?.balance ?? null, sec.prior ? Object.fromEntries(Object.entries(sec.prior.balance).filter(([, v]) => isNum(v))) : null, 'the prior year-end differs');
      for (const k of ['propertyPlantEquipmentNet', 'depreciation']) assert.equal(r.statements.extraLines?.[k] ?? null, isNum(sec.extraLines?.[k]) ? sec.extraLines[k] : null, `extra line ${k}`);
      assert.match(r.statements.profile.classification.source, /^user/, 'the industry is recorded as chosen by the user');
    });
    viaFile.push([f.ticker, sec, t]);
    // 3. the printed lines entered by hand (the 19 gold companies; the extended set's lines were placed by a script)
    if (String(dir) !== String(GOLD)) continue;
    printed++;
    test(`${f.ticker} FY${sec.period.fiscalYear}: the printed lines entered by hand: within half a printed unit, same score, each difference traced`, () => {
      const hand = structuredClone(t), off = [], traced = [];
      for (const [path, line] of Object.entries(f.lines)) {
        if (!LINE[path]?.scored) continue;
        if (line.how === 'absent' || line.how === 'computed' || line.how === 'difference') { hand.current[path] = { value: null, status: STATUS.none }; continue; }
        if (line.how === 'unlocated' || !isNum(line.gold)) continue;   // a person could not place it: the SEC read stands
        hand.current[path] = { value: LINE[path].sign === 'outflow' ? -line.gold : line.gold, status: STATUS.value };
        const [s, k] = path.split('.');
        const v = sec[s]?.[k];
        if (v !== line.gold) {
          traced.push(path);
          if (!line.knownDifference && !(isNum(v) && Math.abs(v - line.gold) <= slack(line))) off.push(`${path}: SEC ${v} vs printed ${line.gold}`);
        }
      }
      assert.deepEqual(off, [], 'a printed line differs from the SEC read by more than half a printed unit, with no recorded difference');
      // the prior years as printed: an earlier year whose operating income the SEC path approximates (not printed) is
      // entered as not provided, with its printed income before tax and interest expense (the adapter approximates it the same way)
      const earlier = quiet(() => earlierStatements(f, sec));
      earlier.forEach((e, i) => {
        if (!approximatedOI(e)) return;
        priorApproximated.push(`${f.ticker} FY${e.period.fiscalYear}`);
        const y = sec.history[i];
        if (y.periodEnd === hand.answers.priorYearEnd) {
          hand.prior['income.operatingIncome'] = { value: null, status: STATUS.notProvided };
          hand.prior['income.incomeBeforeTax'] = { value: e.income.incomeBeforeTax, status: STATUS.value };
          hand.prior['income.interestExpense'] = { value: e.income.interestExpense, status: STATUS.value };
        } else {
          const row = hand.earlierYears.find((x) => x.periodEnd === y.periodEnd);
          Object.assign(row, { operatingIncome: null, incomeBeforeTax: e.income.incomeBeforeTax, interestExpense: e.income.interestExpense });
        }
      });
      const r = upload(hand);
      assert.deepEqual(r.statements.history, sec.history.map((y) => ({ periodEnd: y.periodEnd, operatingIncome: y.operatingIncome ?? null, operatingCashFlow: y.operatingCashFlow ?? null, revenue: y.revenue ?? null })), 'the prior years differ');
      assert.equal(r.outcome, 'statements', `${r.outcome}: ${r.message}`);
      const a = secAsUpload(sec), b = score(r.statements);
      // the same score, unless a difference the gold set records (a pending finding) explains it
      if (!traced.some((p) => f.lines[p].knownDifference)) sameScore(a, b);
      // the trace: the SEC read's value put back on every line that differs gives the SEC score exactly
      const back = structuredClone(hand);
      for (const p of traced) { const [s, k] = p.split('.'); back.current[p] = { value: LINE[p].sign === 'outflow' ? -sec[s][k] : sec[s][k], status: STATUS.value }; }
      sameScore(a, score(upload(back).statements));
    });
  }
}
// 2b. through a real file
for (const [ticker, sec, t] of viaFile) {
  const buf = await workbookBuffer({ fill: t });
  test(`${ticker} FY${sec.period.fiscalYear}: the same template values and score through a filled workbook and the server's reader`, () => {
    const { template, errors } = templateFromWorkbook(readWorkbook(buf));
    assert.deepEqual(errors, []);
    assert.deepEqual(template, JSON.parse(JSON.stringify(t)), 'the workbook read back differs from the template values written');
    const r = upload(template);
    assert.equal(r.outcome, 'statements', `${r.outcome}: ${r.message}`);
    sameScore(secAsUpload(sec), score(r.statements));
  });
}
test('every gold-set 10-K was compared (scored or refused)', () => assert.ok(n + refused >= 100, `${n} compared, ${refused} refused`));
// revision 47: UNH (managed care, not scored for now) is refused on both paths, so 18 of the 19 are compared by hand
test('the gold companies\' printed lines were entered by hand (18 of the 19; UNH refused on both paths)', () => assert.equal(printed, 18));
// BURL, JNJ, PFE and XOM print no operating income line: the SEC path approximates it in the earlier years too, and so
// must the upload, or the profit ceilings read a blank year (BURL and JNJ lost the 85+ ceiling on the upload path; any-format
// step 0, docs/ws3-any-format-step0-2026-10.md). The test fails if the set changes.
const PRIOR_APPROXIMATED = ['BURL', 'JNJ', 'PFE', 'XOM'];
test(`the prior years by hand: the earlier years with an approximated operating income came through the same (${priorApproximated.join(', ')})`, () => {
  assert.deepEqual([...new Set(priorApproximated.map((x) => x.split(' ')[0]))].sort(), PRIOR_APPROXIMATED);
});
test(`the net-income check flags ${NET_INCOME_FLAGGED.length} of the round trip's 10-Ks, as recorded (${NET_INCOME_FLAGGED.join(', ')})`, () => assert.deepEqual(netIncomeFlagged.sort(), NET_INCOME_FLAGGED));
out(`\n${passed} passed, ${failed} failed\n`);
if (failed) process.exit(1);
