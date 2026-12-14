// Governance rules for the Adjusted and Signed scores (Workstream 4; docs/ws4-governance-step0-2026-10.md, decided by
// the owner on 2026-10-20, docs/decisions.md). The Filed score is never touched by anything here. Every value is
// judgment, in the source register (kind: governance). Step 4: the cap on undocumented uplift (decision 2, option D).
// Step 5: second-person approval (decisions 4 and 5).
//
// The cap: Adjusted = min(S_all, cap(S_doc)), where S_all is the score with every accepted entry and S_doc the score
// without the undocumented entries that raise it (leave-one-out on the full set, in fileContract.js), and
// cap(s) = min(s + points, the top of s's score label). Documenting an entry never lowers the score; an entry that
// lowers the score is in both S_all and S_doc, so it never makes room for undocumented uplift.
import { labelFor } from '../content/scoreLabels.js';

export const GOVERNANCE_RULES = Object.freeze({
  version: 2,               // 1: the cap (step 4); 2: approval (step 5)
  undocumentedCap: Object.freeze({
    points: 5,              // GOVERNANCE.undocumentedCap.points (judgment)
    labelBoundary: true     // GOVERNANCE.undocumentedCap.labelBoundary (judgment): never into a higher label
  }),
  approval: Object.freeze({
    upliftPoints: 10,       // GOVERNANCE.approval.upliftPoints (judgment): 10 points or more over the Filed score
    labelChange: true       // GOVERNANCE.approval.labelChange (judgment): or a higher label than the Filed score
  })
});

// The most undocumented entries can add on top of S_doc (a whole score).
export function undocumentedCeiling(sDoc, rules = GOVERNANCE_RULES.undocumentedCap) {
  const byPoints = sDoc + rules.points;
  const top = rules.labelBoundary ? labelFor(sDoc)?.max ?? Infinity : Infinity;
  return Math.min(byPoints, top);
}

// The beta's settings (owner, 2026-10-22: no documents are required anywhere, and users are responsible for what they
// enter): the limit on undocumented entries (step 4) and second-person approval (step 5) each behind a setting, both off
// in production for the beta, the code kept. The server sets them from FILE_UNDOCUMENTED_LIMIT and FILE_SECOND_APPROVAL
// ('on'); the browser from the server's whoami. Off: entries count in full, and a Signed score has no "not approved" state.
let SETTINGS = Object.freeze({ undocumentedLimit: false, approval: false });
export const governanceSettings = () => SETTINGS;
export function configureGovernance(s = {}) {
  SETTINGS = Object.freeze({ undocumentedLimit: s.undocumentedLimit === true, approval: s.approval === true });
  return SETTINGS;
}
export const governanceFromEnv = (env = {}) => ({ undocumentedLimit: env.FILE_UNDOCUMENTED_LIMIT === 'on', approval: env.FILE_SECOND_APPROVAL === 'on' });

// { adjusted, ceiling, applied } for the scores with every entry (sAll) and without the undocumented raising ones (sDoc).
// With the limit off: every entry counts in full.
export function capUndocumented(sAll, sDoc) {
  if (!SETTINGS.undocumentedLimit) return { adjusted: sAll, ceiling: null, applied: false };
  const ceiling = undocumentedCeiling(sDoc);
  const adjusted = Math.min(sAll, ceiling);
  return { adjusted, ceiling, applied: adjusted < sAll };
}

// Second-person approval (step 5). A Signed score needs approval when its uplift over the Filed score is upliftPoints or
// more, or it is in a higher label. Until approved, the headline is the highest score that needs none: the Filed score
// plus less than upliftPoints, within the Filed score's label (decision 5). A lowering Signed score never needs it.
const rank = (score) => { const b = labelFor(score); return b ? b.min : -1; };
export function approvalNeed(signed, filed, rules = GOVERNANCE_RULES.approval) {
  if (!SETTINGS.approval) return null;   // approval off: no Signed score needs one
  const uplift = signed - filed;
  const byPoints = uplift >= rules.upliftPoints;
  const byLabel = rules.labelChange && rank(signed) > rank(filed);
  if (!byPoints && !byLabel) return null;
  const headline = Math.min(signed, filed + rules.upliftPoints - 1, rules.labelChange ? labelFor(filed)?.max ?? Infinity : Infinity);
  return { uplift, byPoints, byLabel, headline, fromLabel: labelFor(filed)?.label ?? null, toLabel: labelFor(signed)?.label ?? null };
}
