// Going-concern doubt in a 10-K (statements/goingConcern.js). Run: node statements/goingConcern.test.js
import assert from 'node:assert/strict';
import { detectGoingConcern, affirmativeSentences } from './goingConcern.js';

const out = process.stdout.write.bind(process.stdout);
let passed = 0, failed = 0;
function test(name, fn) { try { fn(); passed++; out(`  ✓ ${name}\n`); } catch (e) { failed++; out(`  ✗ ${name}\n      ${e.message.split('\n')[0]}\n`); } }
const pad = '<p>' + 'Filler text about the business and its operations. '.repeat(60) + '</p>';
const doc = (...parts) => `<html><body>${pad}${parts.join(pad)}${pad}</body></html>`;
const RISK = '<h2>Item 1A. Risk Factors</h2>';
const MDNA = '<h2>Item 7. Management&#8217;s Discussion and Analysis of Financial Condition</h2>';
const AUD = '<h2>Report of Independent Registered Public Accounting Firm</h2>';
const NOTES = '<h3>Notes to Consolidated Financial Statements</h3>';

out('going-concern doubt in the 10-K\n');
test('stated in the auditor\'s report: found, located, quoted', () => {
    const r = detectGoingConcern(doc(AUD, '<p>As discussed in Note 1, the Company has suffered recurring losses from operations and has a net capital deficiency that raise substantial doubt about its ability to continue as a going concern.</p>'), { accession: 'A', document: 'x.htm' });
    assert.equal(r.checked, true); assert.equal(r.stated, true); assert.equal(r.section, 'auditor'); assert.equal(r.location, "auditor's report");
    assert.match(r.sentence, /raise substantial doubt about its ability/); assert.equal(r.document, 'x.htm');
});
test('the auditor\'s report is preferred over risk factors and the notes', () => {
    const r = detectGoingConcern(doc(RISK, '<p>There is substantial doubt about our ability to continue as a going concern.</p>', AUD, '<p>These conditions raise substantial doubt about the Company&#8217;s ability to continue as a going concern.</p>', NOTES, '<p>These factors raise substantial doubt about the Company\'s ability to continue as a going concern.</p>'));
    assert.equal(r.section, 'auditor'); assert.equal(r.sentences, 3);
});
test('the notes and MD&A are located', () => {
    assert.equal(detectGoingConcern(doc(NOTES, '<p>Management has concluded that substantial doubt exists about the Company\'s ability to continue as a going concern.</p>')).section, 'notes');
    assert.equal(detectGoingConcern(doc(MDNA, '<p>Accordingly, there is substantial doubt about our ability to continue as a going concern.</p>')).section, 'mdna');
});
test('not flagged: negated, alleviated, hypothetical, a standard or an evaluation described', () => {
    for (const s of [
        'We have concluded that there is not substantial doubt about our ability to continue as a going concern.',
        'Determining the extent to which conditions or events raises substantial doubt about our ability to continue as a going concern requires significant judgment.',
        'In prior periods, we identified conditions and events that raised substantial doubt about the Company\'s ability to continue as a going concern.',
        'The Company believes that substantial doubt about its ability to continue as a going concern does not exist as its cash on hand will be sufficient.',
        'The conditions that raised substantial doubt about our ability to continue as a going concern have been alleviated.',
        'Management\'s plans alleviate the conditions that raise substantial doubt about the Company\'s ability to continue as a going concern.',
        'If we cannot raise capital, these conditions could raise substantial doubt about our ability to continue as a going concern.',
        'ASU 2014-15 requires management to evaluate whether there is substantial doubt about the Company\'s ability to continue as a going concern.',
        'In accordance with ASC 205-40, we evaluated whether there are conditions that raise substantial doubt about our ability to continue as a going concern.'
    ]) assert.equal(detectGoingConcern(doc(NOTES, `<p>${s}</p>`)).stated, false, s);
});
test('revision 103: the doubt resolved in the same 10-K (alleviated, mitigated) is not stated; boilerplate, "do not alleviate" and hedged plans still are', () => {
    const doubt = 'These conditions raise substantial doubt about the Company\'s ability to continue as a going concern.';
    for (const resolved of ['The Company believes that the actions taken have alleviated the substantial doubt about the Company\'s ability to continue as a going concern.',
        'Management believes completion of the Plan of Merger mitigates the substantial doubt raised by our historical operating results.']) {
        const r = detectGoingConcern(doc(`${doubt} ${resolved}`));
        assert.equal(r.stated, false, resolved); assert.match(r.resolved, /alleviated|mitigates/);
    }
    for (const still of ['When substantial doubt exists, management evaluates whether the mitigating effect of its plans sufficiently alleviates substantial doubt about the Company\'s ability to continue as a going concern.',
        'As a result, the Company\'s plans do not alleviate substantial doubt about our ability to continue as a going concern.',
        'While we believe our plans will alleviate the conditions that raise substantial doubt about our ability to continue as a going concern, these plans cannot be assessed as probable.',
        'The amendments require certain disclosures when substantial doubt is alleviated as a result of consideration of management\'s plans.']) {
        assert.equal(detectGoingConcern(doc(`${doubt} ${still}`)).stated, true, still);
    }
});
test('revision 103: an earlier fiscal year\'s doubt, in the past tense, is not the current doubt', () => {
    const past = 'The Company disclosed in its audited financial statements as of December 31, 2017 that it believed that there was substantial doubt about its ability to continue as a going concern given its then available capital resources.';
    assert.equal(detectGoingConcern(doc(past), { fiscalYear: 2018 }).stated, false, 'FY2018 10-K, the FY2017 doubt');
    assert.equal(detectGoingConcern(doc(past), { fiscalYear: 2017 }).stated, true, 'the same year: current');
    assert.equal(detectGoingConcern(doc('These conditions raise substantial doubt about our ability to continue as a going concern within one year after the date the financial statements for 2018 are issued.'), { fiscalYear: 2018 }).stated, true, 'present tense: current');
});
test('other subjects (the Partnership) and other prepositions (as to) are read', () => {
    assert.equal(affirmativeSentences('These conditions raise substantial doubt about the Partnership\'s ability to continue as a going concern.').length, 1);
    assert.equal(affirmativeSentences('There is substantial doubt as to our ability to continue as a going concern.').length, 1);
});
test('a document that cannot be read is "not checked", never "no doubt"', () => {
    const r = detectGoingConcern('', { accession: 'A' });
    assert.equal(r.checked, false); assert.equal(r.stated, false);
});
out(`\n${passed} passed, ${failed} failed\n`);
if (failed) process.exit(1);
