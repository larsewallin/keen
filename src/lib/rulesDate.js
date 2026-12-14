// The rules a score was computed under, by their date (owner, 2026-10-27: no revision numbers in user-facing text; the
// numbers stay in the data, the exports and Documentation's "Changes to the rules"). RULE_DATES: scripts/rule-dates.mjs.
import { RULE_DATES } from '../content/ruleDates.js';
import { RULES_TEXT } from '../content/about.js';
import { fill } from '../content/aboutValues.js';
import { LABEL_RATES } from '../content/labelRates.js';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const fmtRulesDate = (iso) => { const [y, m, d] = iso.split('-').map(Number); return `${d} ${MONTHS[m - 1]} ${y}`; };
// "27 October 2026", or null for a revision with no recorded date (before 25, and the unused numbers)
export const rulesDateOf = (revision) => (RULE_DATES[revision] ? fmtRulesDate(RULE_DATES[revision]) : null);
// "Scored under the rules of 27 October 2026." / "Scored under earlier rules." / a revision newer than this page's (an app
// loaded before a deploy; owner, 2026-10-28): "Scored under newer rules than this page."
export const scoredUnderText = (revision, current = LABEL_RATES.scoringRevision) => (revision != null && revision > current ? fill(RULES_TEXT.scoredUnderNewer) : rulesDateOf(revision) ? fill(RULES_TEXT.scoredUnder, { date: rulesDateOf(revision) }) : fill(RULES_TEXT.scoredUnderEarlier));
