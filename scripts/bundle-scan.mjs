// The bundle checks, shared by the build-time test (scripts/bundle.test.js, in npm test: a fresh `vite build`) and the
// production check (scripts/prod-check.mjs: the live site). Each check is [name, count]; every count must be 0.
//   everything: the page and every script chunk; publicCode: the same without the admin-only Admin page chunk (its code
//   renders data from /api/admin).
// Rating-agency names and rating-scale tokens stay out of the public bundle (owner, 2026-10-18): the industry benchmark
// rows carry numbers only, their citations live in the source register (scripts/lookback/agency-citations.mjs).
// Never prints what it matched.
export const isAdminChunk = (path) => /(^|\/)AdminPage-/.test(path);

const count = (text, re) => (text.match(re) || []).length;
// S&P / Fitch scale values as string literals (the old check), Moody's scale values as literals, the boundary notation
// of a scorecard ("A/Baa", "B / Caa") and Moody's level names as words
const SP_SCALE = /["'`](AAA|AA[+-]?|A[+-]|BBB[+-]?|BB[+-]?|B[+-]|CCC[+-]?)["'`]/g;
const MOODYS_SCALE = /["'`](Aaa|Aa[1-3]|A[1-3]|Baa[1-3]?|Ba[1-3]|B[1-3]|Caa[1-3]?)["'`]/g;
const BOUNDARY = /\b(Aaa|Aa|A|Baa|Ba|B|Caa|Ca)\s?\/\s?(Aa|A|Baa|Ba|B|Caa|Ca|C)\b(?![\w])/g;
const MOODYS_WORDS = /\b(Aaa|Baa[1-3]?|Caa[1-3]?)\b/g;

// Names for the owner's decision (2026-10-19) are not listed yet: SEC / EDGAR (the data source), method names (AUC,
// DeLong, Harrell-Davis), FMP on Connectors, the AI model named in Review notes.
export const THIRD_PARTY = [
  ['Damodaran', /Damodaran/gi], ['RMA', /\bRMA\b|Risk Management Association/g], ['IRS SOI', /\bIRS\b|Statistics of Income/g],
  ['Census QFR', /\bCensus\b|\bQFR\b|Quarterly Financial Report/g], ['Fullratio', /Fullratio/gi], ['Report A', /Report A\b/g],
  ['Morningstar', /Morningstar/g], ['Bloomberg', /Bloomberg/g], ['Refinitiv', /Refinitiv|LSEG/g], ['Dun & Bradstreet', /Dun (&|and) Bradstreet|\bD&B\b/g],
  ['Experian', /Experian/g], ['Equifax', /Equifax/g], ['Creditsafe', /Creditsafe/g], ['Kroll', /\bKroll\b/g], ['DBRS', /\bDBRS\b/g]
];

// The benchmark sources by kind (owner, 2026-10-28): every benchmark, point and industry-risk source shown to users is
// "Industry data"; the kinds of source and the peer counts stay in the source register and
// docs/internal/industry-data-sources.md, never in the product (the public chunks)
export const SOURCE_WORDS = [
  ['published methodology', /published (credit[- ])?(rating[- ])?methodolog/gi], ['sector scorecard', /sector scorecards?/gi], ['volatility table', /volatility tables?/gi],
  ['profitable peers', /profitable peers/gi], ['industry review', /industry review/gi], ['survey', /\bsurveys?\b/gi], ['official aggregates', /official aggregates?/gi],
  ['source register', /source register/gi], ['peer counts', /\bn(?:\u00a0|\\u00a0| )(?:\d{2,}|\$\{)/g]
];


export function scanBundle({ everything, publicCode }) {
  return [
    ['rating values', count(everything, SP_SCALE)],
    ['rating-scale tokens outside the Admin page chunk', count(publicCode, MOODYS_SCALE) + count(publicCode, BOUNDARY) + count(publicCode, MOODYS_WORDS)],
    ['rating field names outside the Admin page chunk', count(publicCode, /externalRating|ratingSource|ratedAsOf/g)],
    ['"S&P"', count(everything, /S&(amp;)?P\b/g)],
    ['"Moody"', count(everything, /Moody/gi)],
    ['"Fitch"', count(everything, /Fitch/gi)],
    // third-party sources (owner, 2026-10-19, beta readiness): reference data, research reports and data vendors are
    // named only in the source register and Building Keen, never in the product (the public chunks)
    ...THIRD_PARTY.map(([name, re]) => [`"${name}"`, count(publicCode, re)]),
    ...SOURCE_WORDS.map(([name, re]) => [`source words: "${name}"`, count(publicCode, re)]),
    // the shared demo (owner, 2026-10-28): its address is a server-only setting; neither the setting's name nor the demo
    // user's own internal address is in the bundle
    ['the demo setting\'s name', count(everything, /FILE_DEMO_/g)],
    ['the demo user\'s internal address', count(everything, /@demo\.keencredit\.invalid/gi)],
    // public scoring (owner, 2026-11-08): its settings are server only; the Turnstile site key reaches the browser only in
    // the server's status answer at run time, never in the bundle
    ['the public scoring settings\' names', count(everything, /FILE_PUBLIC_SCORING|FILE_TURNSTILE_/g)]
  ];
}
