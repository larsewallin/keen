// Additional data (build order step 4, first slice, 2026-10-13; plan docs/additional-data-step0-2026-10.md).
//
// Rule-type additional data: trade payment experience. It never enters the categories (their maxes and weights are
// unchanged) and never touches the Filed score: it is applied to the Adjusted / Signed score only, after the step 3
// layers (accepted figure changes, then the restatement), as a cap.
//
// Rules version 3 (V1 build step 4, 2026-10-15, docs/payment-experience-plan-2026-10.md; user decision of the V1 plan,
// section 9.1): days beyond terms is a FACT, with no points and no level, until outcome data exists (SEC filings carry
// none, so the look-back cannot test it). The default cap is unchanged. Versions 1-2 took up to 15 points for days
// beyond terms; signed scores that carry such a penalty are flagged stale by the file contract and recomputed only by
// one click.
//
//   A1  Every observation is shown; the most adverse is no longer scored (version 3).
//   A2  (versions 1-2 only) a payment penalty for days beyond terms. Retired: payment.points is always 0.
//   A3  No positive points: good payment data can only be shown, never raise a score.
//   A4  Fading by age (age = asOf - observedAt, in months of 30.4375 days): 1 up to fullUntilMonths, then linear to 0 at
//       zeroAtMonths. Continuous, never negative.
//   A5  Payment default (days past due >= minDaysPastDue, or a creditor's default notice; no amount threshold for now:
//       scaling one to company size is band work, see CLAUDE.md Known gaps),
//       counted only when the user confirmed the non-payment as credit-related (`default.nature: 'credit'`, unable or
//       unwilling to pay). A commercial dispute (`nature: 'dispute'`) never triggers the cap (its days beyond terms are
//       shown as a fact). Observations recorded before the choice existed (no `nature`) count as
//       credit-related only when a creditor's default notice is recorded: that is documentary evidence of a default,
//       while days past due alone can be a dispute. The ceiling is cap + (maxTotal - cap) x (1 - fade(age)); the total
//       becomes min(total, ceiling). At full weight the score is capped at `cap`; as the default fades the ceiling rises
//       continuously to the maximum (no jump).
//   Waterfall: the primary observation (shown as "the" payment figure) is the highest evidence level, then the newest,
//   among observations still inside their fade window. Two observations whose DBT differs by more than
//   disagreementDays are listed as "sources disagree" (a fact).
//
// asOf is an explicit input (YYYY-MM-DD): identical observations and asOf give an identical result. This module never
// reads the clock. Every number below is PROVISIONAL: set without data, to be set from outcome data in the band work
// (build order step 6); never tuned toward ratings.
const deepFreeze = (o) => { Object.values(o).forEach((v) => v && typeof v === 'object' && deepFreeze(v)); return Object.freeze(o); };

export const ADDITIONAL_DATA_RULES = deepFreeze({
    version: 3,   // 2 (2026-10-13): a default caps only when confirmed credit-related; 3 (2026-10-15): days beyond terms a fact, no points
    provisional: true,
    set: '2026-10-15, no data (provisional)',
    payment: {
        provisional: true,
        // version 3: no points; the fade sets how long an observation counts as current (shown first, compared for
        // disagreement) before it is history
        disagreementDays: 15,
        fade: { provisional: true, fullUntilMonths: 3, zeroAtMonths: 18 }
    },
    paymentDefault: {
        provisional: true,
        cap: 25,
        minDaysPastDue: 90,
        fade: { provisional: true, fullUntilMonths: 12, zeroAtMonths: 24 }
    }
});

// Evidence levels, strongest first (the order of the source waterfall).
// 'own-records' (version 3): the user's own receivables records with the company, entered per counterparty.
export const EVIDENCE_RANK = Object.freeze({ 'sec-filing': 1, 'signed-document': 2, 'own-records': 3, 'third-party': 3, 'customer-word': 4 });
export const PAYMENT_FIELD = 'trade.payment';

const DAY = 86400000;
const MONTH_DAYS = 30.4375;
const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

// Age in months from observedAt to asOf (both YYYY-MM-DD); 0 for an observation dated after asOf.
export function ageMonths(observedAt, asOf) {
    if (!isDate(observedAt) || !isDate(asOf)) throw new Error(`dates must be YYYY-MM-DD (observedAt ${observedAt}, asOf ${asOf})`);
    const days = (Date.parse(`${asOf}T00:00:00Z`) - Date.parse(`${observedAt}T00:00:00Z`)) / DAY;
    return Math.max(0, days / MONTH_DAYS);
}
// A4: 1 up to fullUntilMonths, linear to 0 at zeroAtMonths, 0 after. Continuous.
export function fadeFactor(age, { fullUntilMonths, zeroAtMonths }) {
    if (age <= fullUntilMonths) return 1;
    if (age >= zeroAtMonths) return 0;
    return 1 - (age - fullUntilMonths) / (zeroAtMonths - fullUntilMonths);
}
export const DEFAULT_NATURES = Object.freeze(['credit', 'dispute']);
const creditRelated = (d) => (d.nature ? d.nature === 'credit' : d.creditorNotice === true);
const qualifiesAsDefault = (d, r = ADDITIONAL_DATA_RULES.paymentDefault) =>
    !!d && creditRelated(d) && (d.creditorNotice === true || (isNum(d.daysPastDue) && d.daysPastDue >= r.minDaysPastDue));

// Refuses an observation that could not be scored: { observedAt, dbt, tradeLines, source, level, default? }. Version 3:
// dbt may be null (an entry that records only a default) and tradeLines is optional (own records have none).
// default: null, or { daysPastDue, amount, creditorNotice, nature: 'credit' | 'dispute' (set by the user's decision) }.
export function validatePaymentObservation(o) {
    const bad = (m) => { throw new Error(`payment experience: ${m}`); };
    if (!o || typeof o !== 'object') bad('an observation object is required');
    if (!isDate(o.observedAt)) bad('observedAt must be a date (YYYY-MM-DD)');
    if (o.dbt != null && (!isNum(o.dbt) || o.dbt < -365 || o.dbt > 3650)) bad('dbt (days beyond terms) must be a number of days, -365 to 3650');
    if (o.dbt == null && o.default == null) bad('days beyond terms or a default is required');
    if (o.tradeLines != null && (!Number.isInteger(o.tradeLines) || o.tradeLines < 1)) bad('tradeLines must be a whole number, at least 1');
    if (typeof o.source !== 'string' || !o.source.trim()) bad('source (who reported it) is required');
    if (!(o.level in EVIDENCE_RANK)) bad(`level must be one of ${Object.keys(EVIDENCE_RANK).join(', ')}`);
    if (o.default != null) {
        const d = o.default;
        if (typeof d !== 'object') bad('default must be an object or null');
        if (d.daysPastDue != null && (!isNum(d.daysPastDue) || d.daysPastDue < 0)) bad('default.daysPastDue must be 0 or more');
        if (d.amount != null && (!isNum(d.amount) || d.amount < 0)) bad('default.amount must be 0 or more');
        if (d.creditorNotice != null && typeof d.creditorNotice !== 'boolean') bad('default.creditorNotice must be true or false');
        if (d.nature != null && !DEFAULT_NATURES.includes(d.nature)) bad(`default.nature must be one of ${DEFAULT_NATURES.join(', ')}`);
    }
    return o;
}

// Applies accepted payment observations to a score (the Adjusted / Signed layers' result). Pure: returns a new score
// object, or the same one when there are no observations. { asOf } is required when there are observations.
export function applyAdditionalData(score, observations, { asOf } = {}) {
    const obs = observations || [];
    if (!obs.length) return score;
    if (!isDate(asOf)) throw new Error('applyAdditionalData: asOf (YYYY-MM-DD) is required');
    const R = ADDITIONAL_DATA_RULES;
    obs.forEach(validatePaymentObservation);
    const rows = obs.map((o, index) => {
        const age = ageMonths(o.observedAt, asOf);
        const fade = fadeFactor(age, R.payment.fade);
        return { index, observedAt: o.observedAt, level: o.level, source: o.source, dbt: o.dbt, tradeLines: o.tradeLines,
            ...(o.entry_id ? { entry_id: o.entry_id, version: o.version } : {}),
            ageMonths: age, fade, points: 0,
            default: qualifiesAsDefault(o.default) ? { ...o.default, fade: fadeFactor(age, R.paymentDefault.fade) } : null };
    });
    const live = rows.filter((r) => r.fade > 0);
    // Waterfall: the primary observation is the strongest evidence level, then the newest, still inside its window.
    const primary = [...live].sort((a, b) => EVIDENCE_RANK[a.level] - EVIDENCE_RANK[b.level] || b.observedAt.localeCompare(a.observedAt) || a.index - b.index)[0] ?? null;
    const disagreement = [];
    for (let i = 0; i < live.length; i++) for (let j = i + 1; j < live.length; j++) {
        if (isNum(live[i].dbt) && isNum(live[j].dbt) && Math.abs(live[i].dbt - live[j].dbt) > R.payment.disagreementDays) disagreement.push([live[i].index, live[j].index]);
    }
    // Version 3: no payment penalty (days beyond terms is a fact).
    const counted = null;
    // A5: the lowest default ceiling.
    const ceilings = rows.filter((r) => r.default).map((r) => ({ index: r.index,
        ceiling: R.paymentDefault.cap + (score.maxTotal - R.paymentDefault.cap) * (1 - r.default.fade) }));
    const cap = ceilings.length ? ceilings.reduce((a, b) => (b.ceiling < a.ceiling ? b : a)) : null;
    const unrounded = Math.min(score.total, cap ? cap.ceiling : Infinity);
    const total = Math.min(score.maxTotal, Math.max(0, Math.round(unrounded)));
    return {
        ...score,
        total,
        ruleEffects: {
            ...score.ruleEffects,
            additionalData: {
                rulesVersion: R.version,
                asOf,
                before: score.total,
                after: total,
                payment: {
                    points: 0,   // rules 3: days beyond terms takes no points
                    countedIndex: counted ? counted.index : null,
                    primaryIndex: primary ? primary.index : null,
                    observations: rows,
                    disagreement
                },
                defaultCap: cap && cap.ceiling < score.maxTotal ? { cap: R.paymentDefault.cap, ceiling: cap.ceiling, index: cap.index } : null
            }
        }
    };
}
