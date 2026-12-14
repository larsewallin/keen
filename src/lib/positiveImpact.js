// "The following could have a positive impact on the score:" (revision 36, owner's decision 2026-10-19). Each item is
// evidence the user can enter on the Adjustments tab, with the engine's dry run on a copy: the score the file would show
// if that evidence were entered and signed. Only items whose dry run lifts the score are listed. Display only: nothing is
// applied, the statements are never changed.
//  - the profit ceilings: earlier statements (private) or a restatement of a one-time item;
//  - the staleness ceiling: newer statements;
//  - the leverage ceiling: debt repaid after year-end, the repayment that brings debt / EBITDA to the fair point;
//  - undrawn committed credit lines when the 12-month coverage is under 1.2x: the line that brings it to 1.2x;
//  - missing statement lines: filling in the line (interest expense: the dry run with interest at its top band, an upper
//    bound; other lines: the points at stake).
import { calculateFullScore, bandsFor, ebitdaOf, liquidityCoverageParts, RATIO_MAX_POINTS } from '../../scoring-engine/index.js';
import { applyAdjustments } from '../../scoring-engine/adjustments.js';
import { fmtMoney, fmtPts } from './scoreView.js';
import { ratioLabel } from './ratioFormat.js';
import { POSITIVE_IMPACT } from '../content/about.js';

export const COVERAGE_LOW = 1.2;
// Items a user can enter on the Adjustments tab today (owner, 2026-10-19): undrawn committed credit lines (additional
// data) and filling in a missing line (a correction). Earlier years' statements, a restatement of an earlier year, newer
// statements and debt repaid after year-end have no form yet: their dry runs are computed (positiveImpactsOf) but not
// shown (enterableImpactsOf) until that form exists (status, input-data backlog).
export const ENTERABLE = new Set(['creditLines', 'missing']);
export const enterableImpactsOf = (...args) => positiveImpactsOf(...args).filter((it) => ENTERABLE.has(it.id.split('.')[0]));
const quiet = (f) => { const { log, warn } = console; console.log = console.warn = () => {}; try { return f(); } catch { return null; } finally { console.log = log; console.warn = warn; } };

// score: the score shown (filed, adjusted or signed); fin: the statements it was computed on
export function positiveImpactsOf(score, fin, industry) {
    if (!score || !fin) return [];
    const now = score.total, out = [];
    const run = (data, opts) => quiet(() => calculateFullScore(structuredClone(data), industry, opts)?.total);
    const add = (id, text, after) => { if (typeof after === 'number' && after > now) out.push({ id, text, after, effect: after - now }); };
    const binding = new Set((score.ruleEffects?.ceilings?.applied || []).filter((c) => c.binding).map((c) => c.id));
    const ceiling = (id) => score.ruleEffects.ceilings.applied.find((c) => c.id === id);
    if (binding.has('profit85')) add('profit85', `${POSITIVE_IMPACT.profit85} (${ceiling('profit85').detail})`, run(fin, { liftCeilings: ['profit85', 'profit70'] }));
    if (binding.has('profit70')) add('profit70', `${POSITIVE_IMPACT.profit70} (${ceiling('profit70').detail})`, run(fin, { liftCeilings: ['profit70'] }));
    if (binding.has('stale')) add('stale', POSITIVE_IMPACT.stale, run(fin, { liftCeilings: ['stale'] }));
    if (binding.has('leverage')) {
        // the ceiling falls from 100 at the fair point to 69 at poor: a repayment to the fair point lifts it entirely
        const ebitda = ebitdaOf(fin), fair = bandsFor(score.detectedIndustry, score.sizeBand, score.bandSubsector, score.bandScope)?.debtToEBITDA?.fair, debt = score.scores?.debtToEBITDA?.value * ebitda;
        if (ebitda > 0 && fair > 0 && debt > fair * ebitda) {
            const repay = debt - fair * ebitda * 0.999;
            const data = quiet(() => applyAdjustments(fin, [{ type: 'debt_change', amount: -repay, reason: 'dry run' }]));
            if (data) add('leverage', `${POSITIVE_IMPACT.leverage}: a repayment of ${fmtMoney(repay)} brings debt / EBITDA to the industry's fair point (${fair}x)`, run(data));
        }
    }
    const parts = liquidityCoverageParts(fin), lc = score.scores?.liquidityCoverage?.value;
    if (Number.isFinite(lc) && lc < COVERAGE_LOW && parts?.uses > 0) {
        const needed = Math.max(0, COVERAGE_LOW * parts.uses - parts.sources);
        if (needed > 0) { const data = structuredClone(fin); data.balance.undrawnCommittedFacilities = needed; add('creditLines', `${POSITIVE_IMPACT.creditLines}: a line of ${fmtMoney(needed)} would bring the 12-month coverage to ${COVERAGE_LOW}x`, run(data)); }
    }
    // missing lines: one item per blank line; interest expense gets the dry run with interest at its top band
    const blanks = new Map();
    for (const [k, r] of Object.entries(score.scores || {})) {
        if (r.state !== 'missing') continue;
        for (const x of (r.inputs || []).filter((i) => i.source === 'blank')) { if (!blanks.has(x.field)) blanks.set(x.field, []); blanks.get(x.field).push(k); }
    }
    for (const [field, ratios] of blanks) {
        const points = ratios.reduce((a, k) => a + (score.scores[k]?.maxPoints ?? RATIO_MAX_POINTS[k] ?? 0), 0);
        const text = `${POSITIVE_IMPACT.missingLine} ${POSITIVE_IMPACT.lineNames[field] ?? field} (${ratios.map(ratioLabel).join(', ')}; ${fmtPts(points)} points at stake)`;
        if (field === 'income.interestExpense' && ebitdaOf(fin) > 0) { const d = structuredClone(fin); d.income.interestExpense = 1; add(`missing.${field}`, `${text}; dry run with interest at its top band, an upper bound`, run(d)); }
        // no dry run for other lines: shown only when no ceiling holds the score (a held score would not move)
        else if (points > 0 && !score.ruleEffects?.ceilings?.lowered) out.push({ id: `missing.${field}`, text, after: null, effect: null, atStake: points });
    }
    return out;
}
