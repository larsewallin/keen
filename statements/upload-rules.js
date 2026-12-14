// The scoring rules for uploads (brief 2.2-2.4 as rewritten 2026-10-21; owner's decisions on 2.2a): one module, applied to
// the upload adapter's result (statements/upload-adapter.js fromTemplate; this module uses its interfaces and changes none
// of its files). In order:
//   1. a score requires a cash-flow statement: "Not enough data to score: add the cash-flow statement."
//   2. with a cash-flow statement, D&A is required (blocking): it is always on the statement, and a missing D&A switched the
//      distress cap off and raised scores (2.2a); "None" for D&A is a true zero (EBITDA = operating income)
//   3. net income is required; operating income as printed or, when the statement prints none, through the shared
//      approximation (owner, 2026-10-21: a missing one switched the distress cap off and raised scores)
//   3b. a line the user marked "not provided" scores 0 and is never replaced by an approximation (an approximate operating
//      income computed by the SEC path's rule is withdrawn); the engine scores every ratio that reads it as missing
//      (scoring-engine/inputStates.js SCORED_RATIO_LINES); "None" is the company has none, scored as the SEC path scores
//      a line a company does not have
//   4. minimum coverage 70 points with an input; below: "Not enough data to score: add {lines} ({n} of 100 points have an
//      input; at least 70 are needed)" (the not-provided lines, by the points they carry)
// The partial-data note for a scored file is src/lib/partialData.js (both paths). Pure; the engine never reads it.
import { fromTemplate, coverageGate, NOT_SCORABLE } from './upload-adapter.js';
import { BLANK } from './upload-shape.js';
import { labelOf } from './upload-checks.js';
import { UPLOAD_RULES } from './upload-template.js';
import { calculateFullScore, industryOf } from '../scoring-engine/index.js';

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const DA = 'cashFlow.depreciationAndAmortization';
const NOT_PROVIDED = 'missing: not provided in the upload';
export const UPLOAD_SCORING_RULES = Object.freeze({
    cashFlowStatementRequired: true,
    depreciationRequired: DA,
    minimumCoverage: UPLOAD_RULES.minimumCoverage,
    // owner, 2026-10-21: net income is required; operating income as printed, or, when the statement prints none ("None"),
    // through the shared approximation (pre-tax income + interest, statements/lineRules.js); "not provided" blocks
    requiredLines: Object.freeze(['income.netIncome', 'income.operatingIncome']),
    messages: Object.freeze({
        noCashFlowStatement: NOT_SCORABLE.noCashFlowStatement,
        add: (labels) => `Not enough data to score: add ${labels.join(', ')}.`,
        // the same wording as the upload adapter's NOT_SCORABLE.coverage (#164): {lines} by labelOf (upload-checks.js), {n} as given
        coverage: (labels, points) => (labels.length
            ? `Not enough data to score: add ${labels.join(', ')} (${points} of 100 points have an input; at least ${UPLOAD_RULES.minimumCoverage} are needed).`
            : `Not enough data to score (${points} of 100 points have an input; at least ${UPLOAD_RULES.minimumCoverage} are needed).`)
    })
});

// Rules 2 and 3 on the adapter's statements (mutates the given statements; callers pass the adapter's own result):
// { blocked: message | null }
export function applyUploadRules(statements, shape) {
    const blanks = shape?.blanks || {}, F = (statements.sources ||= {}).fields ||= {}, O = statements.sources.origin ||= {};
    // 2. D&A: required with a cash-flow statement; None is a true zero
    if (!isNum(statements.cashFlow?.depreciationAndAmortization)) {
        if (blanks[DA] === BLANK.none) { statements.cashFlow.depreciationAndAmortization = 0; O[DA] = 'upload: None (a true zero)'; delete F[DA]; }
        else return { blocked: UPLOAD_SCORING_RULES.messages.add([labelOf(DA)]) };
    }
    // 3. a not-provided line is never replaced by an approximation (exact computations, e.g. gross profit, stand)
    for (const [path, b] of Object.entries(blanks)) {
        if (b !== BLANK.notProvided) continue;
        const [s, k] = path.split('.');
        if (isNum(statements[s]?.[k]) && /^approximate:/.test(F[path] || '')) { delete statements[s][k]; F[path] = NOT_PROVIDED; delete O[path]; }
    }
    // net income and operating income are required (owner, 2026-10-21): a missing one switched the distress cap off and raised
    // scores. Operating income not printed ("None") stands through the shared approximation (computed above by the adapter);
    // "not provided", or "None" with no pre-tax income and interest to approximate it, blocks
    const missing = UPLOAD_SCORING_RULES.requiredLines.filter((p) => { const [s, k] = p.split('.'); return !isNum(statements[s]?.[k]); });
    if (missing.length) return { blocked: UPLOAD_SCORING_RULES.messages.add(missing.map(labelOf)) };
    return { blocked: null };
}

// The whole path for one upload: the adapter, the rules, the engine and the minimum coverage. Returns
//   { outcome: 'scored' | 'notScorable' | adapter outcomes ('refused', 'blocked', 'needsConfirmation'), message, score,
//     statements, adapter: the adapter's result }
export function scoreUpload(template, opts = {}) {
    const r = fromTemplate(template, opts);
    if (r.outcome !== 'statements') return { outcome: r.outcome, message: r.message, adapter: r };
    // 1. the cash-flow statement (the adapter already stops when the company has none; an upload that answered yes but left
    //    operating cash flow out is stopped by the adapter's required lines)
    const st = r.statements;
    const rules = applyUploadRules(st, r.shape);
    if (rules.blocked) return { outcome: 'notScorable', message: rules.blocked, statements: st, adapter: r };
    const score = calculateFullScore(structuredClone(st), industryOf(st.profile));
    // 4. the minimum coverage, with the owner's wording and the adapter's ordering of the lines to add
    const gate = coverageGate(score, st);
    if (gate) return { outcome: 'notScorable', message: UPLOAD_SCORING_RULES.messages.coverage(gate.add, gate.points), points: gate.points, statements: st, adapter: r };
    return { outcome: 'scored', message: null, score, statements: st, adapter: r };
}
