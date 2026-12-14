// "No statements, no score": what each statements-service refusal means (codes from statements/canonical.js). A bank, a
// sub-sector Keen does not score and a code needing a classification have none: their message states the reason once
// (owner, 2026-10-23).
// A refusal (the company has statements, but Keen does not score its kind) gets its own heading, "Not scored: TICKER";
// "No statements, no score" stays for the codes where no statements could be read (owner, 2026-10-24).
export const REFUSAL_CODES = Object.freeze(['bank', 'not-covered', 'classification-needed']);
export const errorTitleOf = (ticker, code) => (!ticker ? 'Nothing to score' : REFUSAL_CODES.includes(code) ? `Not scored: ${ticker}` : `No statements, no score for ${ticker}`);

export const SEC_ERROR_HELP = {
  'unknown-ticker': 'The ticker is not in SEC\'s ticker list (not an SEC registrant, or a former ticker).',
  'no-10k': 'Companies are scored from the annual report they file with SEC on Form 10-K.',
  'foreign-filer': 'Foreign filers (annual reports on Form 20-F or 40-F) are not scored yet.',
  'non-usd': 'Statements not reported in US dollars are not supported yet.',
  'missing-required': 'The 10-K lacks a line the score needs (revenue, total assets or operating cash flow).',
  'sec-busy': 'SEC EDGAR is limiting requests. Nothing was saved; try again in a few minutes.',
  'not-configured': 'The statements service is not configured (SEC_USER_AGENT is not set on the server).',
  'fetch-failed': 'The statements service could not be reached.'
};
