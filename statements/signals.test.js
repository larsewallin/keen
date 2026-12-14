// Tests for the Signals panel's readers: SEC signals from submissions (statements/signals.js) and a material weakness in
// the 10-K (statements/materialWeakness.js). Never calls SEC. Run: node statements/signals.test.js
import assert from 'node:assert/strict';
import { secSignalsOf, SIGNAL_ROWS, MATERIAL_WEAKNESS } from './signals.js';
import { detectMaterialWeakness, materialWeaknessSentence, item9A } from './materialWeakness.js';
import { item502Text, classify502 } from './executiveChange.js';
import { classify301 } from './listingTransfer.js';

globalThis.fetch = () => { throw new Error('live network call in a test'); };
const out = process.stdout.write.bind(process.stdout);
let passed = 0, failed = 0;
function test(name, fn) {
    try { fn(); passed++; out(`  ✓ ${name}\n`); }
    catch (e) { failed++; out(`  ✗ ${name}\n      ${String(e.message).split('\n').slice(0, 6).join('\n      ')}\n`); }
}
const subs = (rows) => ({ cik: '0000000001', filings: { recent: {
    accessionNumber: rows.map((_, i) => `0000000001-25-${String(i).padStart(6, '0')}`), filingDate: rows.map((r) => r[0]),
    form: rows.map((r) => r[1]), items: rows.map((r) => r[2] || ''), primaryDocument: rows.map((_, i) => `d${i}.htm`) } } });

out('\nSEC signals\n');
test('a level only within the 12 months before the scoring date; older filings are history with no level', () => {
    const s = secSignalsOf(subs([['2025-09-01', '8-K', '3.01,9.01'], ['2024-03-01', '8-K', '3.01'], ['2025-12-01', '8-K', '2.02']]), { asOf: '2026-01-15', cik: '1' });
    const d = s.rows.find((r) => r.key === 'delistingNotice');
    assert.equal(s.window.from, '2025-01-15');
    assert.deepEqual(d.inWindow.map((f) => f.filed), ['2025-09-01']);
    assert.deepEqual(d.history.map((f) => f.filed), ['2024-03-01']);
    assert.equal(d.level, 'medium');
    assert.match(d.inWindow[0].url, /^https:\/\/www\.sec\.gov\/Archives\/edgar\/data\/1\/000000000125000000\/d0\.htm$/);
});
test('point in time: nothing filed after the scoring date counts', () => {
    const s = secSignalsOf(subs([['2026-02-01', '8-K', '1.03']]), { asOf: '2026-01-15' });
    assert.equal(s.rows.find((r) => r.key === 'bankruptcy').inWindow.length, 0);
});
test('forms and items: NT 10-K / NT 10-Q, 10-K/A, and every 8-K item of the plan; 8-K/A is not counted', () => {
    const s = secSignalsOf(subs([['2025-06-01', 'NT 10-K'], ['2025-06-02', 'NT 10-Q'], ['2025-06-03', '10-K/A'], ['2025-06-04', '8-K', '4.02'], ['2025-06-05', '8-K/A', '4.01'], ['2025-06-06', '8-K', '5.02']]), { asOf: '2025-12-31' });
    const found = Object.fromEntries(s.rows.map((r) => [r.key, r.inWindow.length]));
    assert.deepEqual({ late10K: found.lateAnnualReport, late10Q: found.lateQuarterlyReport, amended: found.amendedAnnualReport, nonReliance: found.nonReliance, auditor: found.auditorChange, exec: found.executiveChange },
        { late10K: 1, late10Q: 1, amended: 1, nonReliance: 1, auditor: 0, exec: 1 });
});
test('the decided levels (2026-10-15): high 1.03 and 2.04; medium 3.01, NT 10-K, 4.02; low NT 10-Q, 4.01, 2.06 and a CEO or CFO departure; none for other 5.02 and 10-K/A; bankruptcy first', () => {
    const lv = Object.fromEntries(SIGNAL_ROWS.map((r) => [r.key, r.level]));
    assert.deepEqual(lv, { bankruptcy: 'high', triggeringEvent: 'high', delistingNotice: 'medium', lateAnnualReport: 'medium', nonReliance: 'medium',
        lateQuarterlyReport: 'low', auditorChange: 'low', impairment: 'low', ceoCfoDeparture: 'low', executiveChange: null, amendedAnnualReport: null });
    assert.equal(SIGNAL_ROWS[0].key, 'bankruptcy');
    assert.deepEqual(MATERIAL_WEAKNESS, { level: 'low', rate: { with: 0.050, without: 0.012 } }, 'material weakness: low (decided 2026-10-15)');
    for (const r of SIGNAL_ROWS) assert.equal(!!r.rate, !!r.level, `${r.key}: a level comes with its measured rate`);
});
test('a 5.02 8-K is a CEO or CFO departure only when its text was read and says so; every 5.02 stays listed as a fact with what the text says', () => {
    const sub = subs([['2025-09-01', '8-K', '5.02'], ['2025-08-01', '8-K', '5.02,9.01'], ['2025-07-01', '8-K', '5.02']]);
    const acc = sub.filings.recent.accessionNumber;
    const ex = { [acc[0]]: { read: true, departure: true, cfoDeparture: true, ceoDeparture: false }, [acc[1]]: { read: true, departure: false, appointment: true } };
    const s = secSignalsOf(sub, { asOf: '2025-12-31', executiveChanges: ex });
    const dep = s.rows.find((r) => r.key === 'ceoCfoDeparture'), all = s.rows.find((r) => r.key === 'executiveChange');
    assert.deepEqual(dep.inWindow.map((f) => f.filed), ['2025-09-01']);
    assert.deepEqual(all.inWindow.map((f) => f.text ?? null), ['CFO departure', 'appointment, no departure', 'executive change (text not read)']);
    assert.equal(secSignalsOf(sub, { asOf: '2025-12-31' }).rows.find((r) => r.key === 'ceoCfoDeparture').inWindow.length, 0, 'unread: a fact only');
});
test('a 2.04 8-K whose only default wording is a debt agreement\'s own terms is not a trigger: listed as not counted (outcome correction, 2026-10-21)', () => {
    const sub = subs([['2025-11-01', '8-K', '1.01,2.03,2.04'], ['2025-09-01', '8-K', '2.04'], ['2025-08-01', '8-K', '2.04']]);
    const acc = sub.filings.recent.accessionNumber;
    const te = { [acc[0]]: { read: true, agreementTermsOnly: true, sentence: 'x' }, [acc[1]]: { read: true, agreementTermsOnly: false, sentence: 'y' } };
    const row = secSignalsOf(sub, { asOf: '2025-12-31', triggeringEvents: te }).rows.find((r) => r.key === 'triggeringEvent');
    assert.deepEqual(row.inWindow.map((f) => f.filed), ['2025-09-01', '2025-08-01'], 'a stated default and an unread 8-K count');
    assert.deepEqual(row.notCounted.map((f) => [f.filed, f.text]), [['2025-11-01', 'a debt agreement\'s own terms, not a trigger']]);
    const only = secSignalsOf(subs([['2025-11-01', '8-K', '1.01,2.03,2.04']]), { asOf: '2025-12-31', triggeringEvents: { '0000000001-25-000000': { read: true, agreementTermsOnly: true } } }).rows.find((r) => r.key === 'triggeringEvent');
    assert.equal(only.inWindow.length, 0, 'no high flag'); assert.equal(only.notCounted.length, 1);
    assert.equal(secSignalsOf(subs([['2025-11-01', '8-K', '2.04']]), { asOf: '2025-12-31' }).rows.find((r) => r.key === 'triggeringEvent').inWindow.length, 1, 'text not read: counts as before');
});
test('a 3.01 8-K that transfers the listing to another exchange is not a delisting notice: listed as not counted (owner, 2026-10-22)', () => {
    const sub = subs([['2025-11-20', '8-K', '3.01,7.01,9.01'], ['2025-06-01', '8-K', '3.01']]);
    const acc = sub.filings.recent.accessionNumber;
    const ln = { [acc[0]]: { read: true, transferOnly: true, sentence: 'x' }, [acc[1]]: { read: true, transferOnly: false, sentence: null } };
    const row = secSignalsOf(sub, { asOf: '2025-12-31', listingNotices: ln }).rows.find((r) => r.key === 'delistingNotice');
    assert.deepEqual(row.inWindow.map((f) => f.filed), ['2025-06-01'], 'a notice still counts');
    assert.deepEqual(row.notCounted.map((f) => [f.filed, f.text]), [['2025-11-20', 'a listing transfer to another exchange, not a delisting notice']]);
    const wmt = secSignalsOf(subs([['2025-11-20', '8-K', '3.01,7.01,9.01']]), { asOf: '2025-12-31', listingNotices: { '0000000001-25-000000': { read: true, transferOnly: true } } }).rows.find((r) => r.key === 'delistingNotice');
    assert.equal(wmt.inWindow.length, 0, 'no medium flag'); assert.equal(wmt.notCounted.length, 1);
    assert.equal(secSignalsOf(subs([['2025-11-20', '8-K', '3.01']]), { asOf: '2025-12-31' }).rows.find((r) => r.key === 'delistingNotice').inWindow.length, 1, 'text not read: counts as before');
});
test('a successor listed under the same ticker (XOM-shaped, decision 3) is not a delisting notice: not counted, with its own reason beside a 5.02', () => {
    const sub = subs([['2026-07-01', '8-K', '1.01,2.01,3.01,3.03,5.02,5.03,9.01']]);
    const acc = sub.filings.recent.accessionNumber[0];
    const r = secSignalsOf(sub, { asOf: '2026-10-22', listingNotices: { [acc]: { read: true, transferOnly: false, successor: true } }, executiveChanges: { [acc]: { read: true, departure: false, ceoDeparture: false, cfoDeparture: false, appointment: false } } }).rows.find((x) => x.key === 'delistingNotice');
    assert.equal(r.inWindow.length, 0);
    assert.deepEqual(r.notCounted.map((f) => f.text), ['a successor listed under the same ticker, not a delisting notice']);
    const doc = (body) => `<html><body><p>Item 3.01. Notice of Delisting or Failure to Satisfy a Continued Listing Rule or Standard; Transfer of Listing.</p><p>${body}</p><p>Item 3.03. Material Modification to Rights of Security Holders.</p></body></html>`;
    // XOM, 2026-07-01 (shortened): the old shares' suspension is part of the reorganisation, not a shortfall
    const xom = classify301(doc('In connection with the Redomiciliation Merger, ExxonMobil notified the NYSE that the Redomiciliation Merger had been completed and requested that trading of the ExxonMobil Common Stock be suspended on July 1, 2026. It is currently expected that, on July 2, 2026, shares of ExxonMobil Holdings Corporation Common Stock will commence trading under the current ExxonMobil ticker symbol XOM on the NYSE.'));
    assert.deepEqual([xom.transferOnly, xom.successor], [false, true]);
    // a reorganisation with a deficiency, or a new ticker, keeps the flag
    assert.equal(classify301(doc('In connection with the holding company reorganization, the successor will trade under the same ticker symbol. On May 1 the Company received a notice that it is not in compliance with the minimum bid price requirement, and it intends to regain compliance within the period allowed.')).successor, undefined);
    assert.equal(classify301(doc('In connection with the holding company reorganization, the shares of the new holding company will trade on the NYSE under the new ticker symbol ABCD beginning next week, and the old shares will be delisted from the exchange.')).successor, undefined);
    // a par value's decimal point does not end the transfer sentence (UHAL 2022)
    assert.equal(classify301(doc("On November 15, 2022, AMERCO announced it will transfer the listing of the Company's Common Stock, par value $0.25 per share, and its Series N Non-Voting Common Stock, par value $0.001, to the New York Stock Exchange from The Nasdaq Global Select Market effective December 2022.")).transferOnly, true);
});
test('classify301: a move to another exchange is a transfer; a notice, a Nasdaq tier move, a merger listing and an unread text are not', () => {
    const doc = (body) => `<html><body><p>Item 3.01. Notice of Delisting or Failure to Satisfy a Continued Listing Rule or Standard; Transfer of Listing.</p><p>${body}</p><p>Item 9.01. Financial Statements and Exhibits.</p><p>Forward-looking statements: the Company may fail to comply with covenants.</p></body></html>`;
    // WMT, 2025-11-20 (shortened)
    const wmt = classify301(doc('On November 19, 2025, the Company, acting pursuant to authorization from its Board of Directors, notified the New York Stock Exchange (the NYSE) of its intention to voluntarily withdraw the listing of its common stock and the listings of its notes from the NYSE and transfer the listings to The Nasdaq Stock Market LLC (Nasdaq). The Company expects that trading will begin on Nasdaq at market open on December 9, 2025.'));
    assert.equal(wmt.read, true); assert.equal(wmt.transferOnly, true); assert.match(wmt.sentence, /transfer the listings to The Nasdaq/);
    // withdrawn from one exchange, approved on another (DRH, 2025)
    assert.equal(classify301(doc('The Company notified the NYSE of its decision to transfer. The last day of trading of the Common Stock on NYSE is expected to be November 28, 2025. The Company\'s Common Stock has been approved for listing on Nasdaq and will continue to trade under its current stock symbol, with more words to pass the length test.')).transferOnly, true);
    // a notice next to a transfer keeps the flag
    assert.equal(classify301(doc('On May 1, 2026, the Company received a notice from Nasdaq that it is not in compliance with the minimum bid price requirement. The Company submitted an application to transfer its listing to The Nasdaq Capital Market, which is pending, and will continue to monitor the bid price.')).transferOnly, false);
    // a move between Nasdaq's own tiers keeps the flag
    assert.equal(classify301(doc('On August 4, 2026, the Company received approval from the Nasdaq Listing Qualifications Department to transfer the listing of its common stock from The Nasdaq Global Select Market to The Nasdaq Capital Market. The common stock will continue to trade under the same symbol.')).transferOnly, false);
    // a security that begins trading after a business combination is not a transfer
    assert.equal(classify301(doc('In connection with the Business Combination, the units ceased trading on Nasdaq. The Combined Company Class A Common Stock began trading on Nasdaq under the symbol ABCD on June 2, 2026, following the closing of the merger described above.')).transferOnly, false);
    // the forward-looking boilerplate after the item does not decide it; the heading is not a notice
    assert.deepEqual(classify301('<p>short</p>'), { read: false, transferOnly: false, sentence: null });
});
test('a recent-filings list shorter than the window is reported', () => {
    const many = Array.from({ length: 1000 }, (_, i) => [`2025-${String(12 - Math.floor(i / 100)).padStart(2, '0')}-15`, '8-K', '8.01']);
    const s = secSignalsOf(subs(many), { asOf: '2025-12-31' });
    assert.equal(s.coversWindow, false); assert.equal(s.coverageFrom, '2025-03-15');
    assert.equal(secSignalsOf(subs([['2025-06-01', '8-K', '8.01']]), { asOf: '2025-12-31' }).coversWindow, true);
});

out('\nmaterial weakness (10-K Item 9A)\n');
test('stated as fact: controls not effective, or a weakness identified; a risk factor, a remediated weakness or "no material weakness" is not', () => {
    assert.ok(materialWeaknessSentence('Our disclosure controls and procedures were not effective as of December 31, 2025 because of the material weakness described below.'));
    assert.ok(materialWeaknessSentence('We identified a material weakness in our internal control over financial reporting related to inventory.'));
    assert.equal(materialWeaknessSentence('If we identify a material weakness, our internal control over financial reporting may not be effective.'), null);
    assert.equal(materialWeaknessSentence('The material weakness reported last year has been remediated.'), null);
    assert.equal(materialWeaknessSentence('Management did not identify any material weakness.'), null);
    const d = detectMaterialWeakness('<p>Internal control over financial reporting was not effective.</p>', { accession: 'a', document: 'x.htm' });
    assert.deepEqual({ checked: d.checked, reported: d.reported, document: d.document }, { checked: true, reported: true, document: 'x.htm' });
    assert.deepEqual(detectMaterialWeakness(null), { checked: false, reported: false, accession: null, document: null });
});

test('only Item 9A\'s current-year conclusion counts: a risk factor about a past weakness does not (UPLD FY2025)', () => {
    const doc = (riskFactor, nineA) => `Table of Contents Item 1A. Risk Factors 12 Item 9A. Controls and Procedures 87 Item 9B. Other Information 87 `
        + `Item 1A. Risk Factors ${riskFactor} Item 8. Financial Statements As disclosed in Item 9A, "Controls and Procedures" below, see the evaluation. `
        + `Item 9A. Controls and Procedures ${nineA} Item 9B. Other Information None.`;
    const upld = doc('For example, in 2024 we identified a material weakness in our internal control over financial reporting related to a management review control.',
        'Our Chief Executive Officer and Chief Financial Officer concluded that our disclosure controls and procedures were effective at the reasonable assurance level as of December 31, 2025. Management concluded that our internal control over financial reporting was effective as of December 31, 2025.');
    assert.equal(materialWeaknessSentence(upld), null, 'the risk factor about 2024 is not this year\'s conclusion');
    assert.match(item9A(upld), /^Item 9A\. Controls and Procedures Our Chief Executive/, 'the contents line and the cross-reference are not the section');
    const current = doc('We have identified material weaknesses in the past.', 'Management concluded that our internal control over financial reporting was not effective as of December 31, 2025 because of the previously identified material weakness.');
    assert.match(materialWeaknessSentence(current), /was not effective as of December 31, 2025/, 'a current "not effective" conclusion counts, even citing an earlier weakness');
    assert.ok(materialWeaknessSentence(doc('', 'Management concluded that the Company\'s disclosure controls and procedures are ineffective.')), '"ineffective" counts');
    assert.equal(materialWeaknessSentence(doc('', 'Management previously identified a material weakness in revenue controls. Internal control over financial reporting was effective as of December 31, 2025.')), null);
    assert.ok(materialWeaknessSentence('Item 9A. Controls and Procedures We identified a material weakness in our internal control over financial reporting as of December 31, 2025. Item 9B. Other Information'));
});

out('\nexecutive change (8-K Item 5.02 text)\n');
test('the item heading is not a departure; resignations and retirements are; the CEO and CFO are told apart; severance terms are not a departure', () => {
    const c = (h) => classify502(item502Text(h));
    assert.equal(c('<p>Item 5.02 Departure of Directors or Certain Officers; Election of Directors; Appointment of Certain Officers; Compensatory Arrangements of Certain Officers.</p><p>The Board appointed Jane Doe as Chief Financial Officer. Upon termination without cause she will receive severance.</p><p>Item 9.01</p>').departure, false);
    const cfo = c('<p>Item 5.02. Departure of Directors or Certain Officers.</p><p>On March 3, John Smith resigned as Chief Financial Officer.</p>');
    assert.deepEqual({ d: cfo.departure, cfo: cfo.cfoDeparture, ceo: cfo.ceoDeparture }, { d: true, cfo: true, ceo: false });
    assert.equal(c('<p>Item 5.02</p><p>Mr. Lee will retire as Chief Executive Officer.</p>').ceoDeparture, true);
    assert.deepEqual(classify502(item502Text('<p>No such item</p>')), { read: false });
});

out(`\n${passed} passed, ${failed} failed\n`);
if (failed) process.exit(1);
