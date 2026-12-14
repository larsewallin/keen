// Default wording (statements/defaultWording.js), on passages from the reviewed 8-Ks (outcome correction, owner 2026-10-21;
// docs/outcome-correction-step0-2026-10.md): the rule of outcomes version 2 drops a debt agreement's own terms and a
// default not yet occurred and keeps every stated default; the Item 2.04 flag (classify204) drops only an 8-K whose
// default wording is all an agreement's own terms.
import assert from 'node:assert/strict';
import { defaultSentenceV1 as defaultSentence, defaultSentence as defaultSentenceCorrected, classify204 } from './defaultWording.js';

let passed = 0, failed = 0;
const out = (s) => process.stdout.write(s);
function test(name, fn) { try { fn(); passed++; out(`  ✓ ${name}\n`); } catch (e) { failed++; out(`  ✗ ${name}\n      ${String(e.message).split('\n')[0]}\n`); } }
out('\ndefault wording (look-back E2 events, the Item 2.04 flag)\n');

// boilerplate and prospective passages (the review's 7): the rule in use counted each; the proposed rule counts none
const NOT_A_DEFAULT = {
    'Dollar Tree 2021 (new notes)': 'The Indenture also provides for events of default which, if any of them occurs, would permit or require the principal of and accrued interest on the Notes to become or to be declared due and payable, as applicable.',
    'Nordstrom 2021 (new notes)': 'The Indenture sets forth certain events of default after which the Notes may be declared immediately due and payable and sets forth certain types of bankruptcy or insolvency events of default involving the Company.',
    'Expro 2021 (new credit facility)': 'If the Company fails to perform its obligations under the agreement that results in an event of default, the commitments under the New Credit Facility could be terminated and any outstanding borrowings under the New Credit Facility may be declared immediately due and payable.',
    'Crown Media 2015 (new credit agreement)': 'Each of the following constitutes an event of default under the Credit Agreement: (1) failure to pay any principal of any loan when the same becomes due and payable.',
    'Nutralife 2019 (new note)': 'For purposes of the June 2019 Note, an event of default means that the Company has failed to make any payment required under the June 2019 Note within 15 days after the date the payment is due. So long as the Company is in default of its obligations under the June 2019 Note, then the Company will pay the Pledgor interest at a rate of 10%.',
    'Rivulet 2021 (new notes)': 'In addition, the Company may be considered in default on all three Geneva Notes if the Company fails to comply with the reporting requirements. Once a notice of default is received by the Company, the Company has twenty days to cure the default. The Company is currently delinquent on the filing of its Form 10-K but has not received a notice of default.',
    'New Source 2015 (prospective)': 'If the Partnership is unable to successfully negotiate a forbearance agreement, obtain a waiver of compliance or cure the borrowing base deficiency, an event of default under the Credit Facility would occur on November 9, 2015.'
};
// stated defaults (the review's actual class), including the forms nearest to the new exclusions: both rules count each
const A_DEFAULT = {
    'a lender declared (past tense)': 'As a result, Dominion declared all unpaid principal be due and payable immediately.',
    'a notice declared': 'On November 14, 2024, the Company received written notice from Oxford of the Trial Results Default, which notice declared all of the Loan Agreement obligations immediately due and payable.',
    'a petition accelerating the debt listed': 'The filing described in Item 1.03 above constitutes an event of default that accelerated the Company\'s obligations, as applicable, under each of the following debt instruments: The 2008 Indenture.',
    'a covenant breach': 'Noncompliance with these financial covenants constitutes an event of default under the Loan Agreement, which, if not waived, would give the Lender the right to declare the loans immediately due and payable.',
    'a missed payment beside "no notice yet"': 'The Company has not received a notice of default from any of the Senior Secured Promissory Note holders as of October 14, 2015. The Company will not pay the quarterly interest payment to the Senior Secured Convertible Promissory Note Holders, which is currently due, at this time.',
    'a hedged statement of an actual trigger': 'The entry into the agreement described in Item 1.01 above or the matters contemplated thereby may be deemed to have constituted an event of default with respect to the Credit Facility and the Outstanding Notes.',
    'an elected non-payment': 'In light of this uncertainty, we have elected not to make an approximately $326 million cash interest payment due on May 30, 2025.',
    'a forbearance after a missed payment': 'On April 1, 2019, Monitronics failed to make the interest payment due on its Senior Notes and such failure constituted a default under the Indenture.',
    'a notice of default received': 'On February 20, 2019, the Company received a notice of default under the Credit Agreement from APEG II.'
};

test('version 2 counts none of the 7 reviewed non-defaults', () => {
    for (const [k, s] of Object.entries(NOT_A_DEFAULT)) assert.equal(defaultSentenceCorrected(s), undefined, k);
});
test('version 1 counted each of them (the defect being corrected)', () => {
    for (const [k, s] of Object.entries(NOT_A_DEFAULT)) assert.ok(defaultSentence(s), k);
});
test('both rules count every stated default', () => {
    for (const [k, s] of Object.entries(A_DEFAULT)) { assert.ok(defaultSentence(s), `version 1: ${k}`); assert.ok(defaultSentenceCorrected(s), `version 2: ${k}`); }
});
test('version 2 only removes: it never counts a passage version 1 does not', () => {
    for (const s of [...Object.values(NOT_A_DEFAULT), ...Object.values(A_DEFAULT), 'The Company is in compliance with its covenants.', 'No event of default has occurred.'])
        if (!defaultSentence(s)) assert.equal(defaultSentenceCorrected(s), undefined, s);
});

// the Item 2.04 flag: an 8-K page (heading, then the passage), padded past the reader's 200-character minimum
const page = (passage) => `<html><body><p>Item 2.04. Triggering Events That Accelerate or Increase a Direct Financial Obligation or an Obligation under an Off-Balance Sheet Arrangement.</p><p>${passage}</p><p>${'The foregoing description is qualified in its entirety by reference to the full text of the agreement. '.repeat(3)}</p></body></html>`;
test('the 2.04 flag: an 8-K whose only default wording is an agreement\'s own terms is not a trigger', () => {
    for (const k of ['Dollar Tree 2021 (new notes)', 'Nordstrom 2021 (new notes)', 'Expro 2021 (new credit facility)', 'Crown Media 2015 (new credit agreement)']) {
        const c = classify204(page(NOT_A_DEFAULT[k]));
        assert.equal(c.read, true, k); assert.equal(c.agreementTermsOnly, true, k);
    }
});
test('the 2.04 flag: a stated default, a default not yet occurred, or no default wording at all stays a trigger', () => {
    for (const s of [...Object.values(A_DEFAULT), NOT_A_DEFAULT['New Source 2015 (prospective)'], 'On March 4, 2020, the Company redeemed all of its outstanding 5.125% Senior Notes due 2023 at a redemption price of 101.281%.'])
        assert.equal(classify204(page(s)).agreementTermsOnly, false, s);
    // terms and a stated default in the same 8-K: a trigger
    assert.equal(classify204(page(`${NOT_A_DEFAULT['Dollar Tree 2021 (new notes)']} ${A_DEFAULT['a notice of default received']}`)).agreementTermsOnly, false);
});
test('the 2.04 flag: a text not read stays a trigger', () => {
    for (const html of [null, '', '<html></html>']) assert.deepEqual(classify204(html), { read: false, agreementTermsOnly: false, sentence: null });
});

out(`\n${passed} passed, ${failed} failed\n`);
if (failed) process.exit(1);
