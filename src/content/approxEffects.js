// The measured effect of each approximate input (external review round 1, 2026-10-19; docs/external-review-round1-2026-10.md
// section 5; scripts/review/approximations-report.mjs on the revision 39 look-back): on every look-back 10-K that files
// the real line, the approximation put in its place and the 10-K re-scored; the share whose label (85 / 70 / 55 / 40 / 25)
// changed. Shown in the approximate-input flags. Interest incurred (revision 37) was not measured (homebuilders file no
// gross interest to compare with).
export const APPROX_LABEL_CHANGE_PCT = Object.freeze({
  operatingIncome: 3.6,   // pre-tax income + interest, 20,477 10-Ks
  freeCashFlow: 6.2,      // capex not filed, D&A as maintenance capex, 32,245 10-Ks
  interestPaid: 0.7,      // cash interest paid, 21,759 10-Ks
  netInterest: 1.1        // net interest expense, 1,863 10-Ks
});
export const approxEffectText = (key) => `Approximate; on past filings this changed the label in ${APPROX_LABEL_CHANGE_PCT[key]}% of cases`;
