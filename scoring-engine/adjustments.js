import { calculateFullScore } from './calculateScore.js';
import { industryOf } from './classification.js';
import { stampChanges } from './sources.js';
import { ebitdaOf } from './statementRatios.js';

// Named financial adjustments applied to the scoring INPUTS, with a full audit trail.
// Deterministic and pure: no DOM, no network, never mutates its arguments.
//
// Adjustments move statement lines only. Every ratio is computed from the statement lines
// (statementRatios.js, revision 14), so the ratios follow by themselves; nothing else is written.
// Every field touched is recorded in the adjustment's `changes` list.
//
// Scoring: `after` reuses the filing's classification gates (result.gates of `before`), so an
// adjustment that improves its target ratios can never lower the total. Debt changes are the
// one type where that choice has a visible trade-off; see CLAUDE.md "Classification gates".
//
// Adjustments are applied in the order given, each one seeing the result of the previous
// ones. The four types' formulas compose consistently (the result is the same in any order),
// but order still matters for validation, e.g. a second paydown that exceeds the debt left.

export const ADJUSTMENT_TYPES = {
    ebitda_addback: {
        id: 'ebitda_addback',
        label: 'Adjusted EBITDA add-back',
        description: 'Adds `amount` (> 0) to EBITDA. EBITDA is operating income + D&A, so the amount is added to ' +
            'operating income: the EBITDA-based ratios (Debt/EBITDA, EBITDA/Interest, Net Debt/EBITDA) and operating ' +
            'margin move. Nothing else (net income, cash, debt) is changed.',
        amountRule: 'positive',
        modifies: ['income.operatingIncome'],
        affectsRatios: ['debtToEBITDA', 'ebitdaToInterest']
    },
    capital_injection: {
        id: 'capital_injection',
        label: 'Capital injection',
        description: 'Adds `amount` (> 0) of equity-funded cash. Cash and total equity rise by `amount`; ' +
            'debt is not touched, so net debt (debt - cash) falls. Because cash is an asset, current assets ' +
            'and total assets also rise by `amount` (the balance sheet stays balanced), and so does cash + short-term ' +
            'investments where the statements carry it. The ratios follow from those lines. Net income, EBITDA and ' +
            'retained earnings are unchanged.',
        amountRule: 'positive',
        modifies: [
            'balance.cashAndCashEquivalents', 'balance.cashAndShortTermInvestments', 'balance.totalCurrentAssets', 'balance.totalAssets',
            'balance.totalStockholdersEquity', 'balance.totalEquity'
        ],
        affectsRatios: [
            'currentRatio', 'quickRatio', 'liquidityCoverage', 'cashToAssets', 'liabilitiesToAssets',
            'roa', 'retainedEarningsToAssets'
        ]
    },
    one_time_charge_exclusion: {
        id: 'one_time_charge_exclusion',
        label: 'One-time charge exclusion',
        description: 'Adds back a stated one-time loss: adds `amount` (> 0) to net income. Does NOT touch ' +
            'EBITDA, cash, debt or the balance sheet. Only net-income-based ratios move (net margin, ROE, ROA).',
        amountRule: 'positive',
        modifies: ['income.netIncome', 'income.bottomLineNetIncome'],
        affectsRatios: ['netMargin', 'roa']
    },
    debt_change: {
        id: 'debt_change',
        label: 'Debt paydown / new debt',
        description: 'Adds `amount` (signed, non-zero: negative = paydown, positive = new debt) to total debt and to ' +
            'total liabilities (blank: assets - equity, then + amount). Cash and total assets are not adjusted ' +
            '(proceeds/repayment funding are not modeled), and short-term debt is unchanged (with short-term debt blank, long-term debt moves too). Only leverage ratios move: ' +
            'Debt/EBITDA, Net Debt/EBITDA, FCF/Debt and liabilities/assets. ' +
            'Total debt must remain > 0 after the change.',
        amountRule: 'nonzero',
        modifies: ['balance.totalDebt', 'balance.longTermDebt', 'balance.totalLiabilities'],
        affectsRatios: ['debtToEBITDA', 'fcfToDebt', 'liabilitiesToAssets']
    }
};

// ---------- validation helpers ----------

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

function validateAdjustment(adj, index) {
    const where = `Adjustment #${index + 1}`;
    if (!adj || typeof adj !== 'object' || Array.isArray(adj)) {
        throw new Error(`${where} must be an object { type, amount, reason }`);
    }
    const spec = Object.prototype.hasOwnProperty.call(ADJUSTMENT_TYPES, adj.type) ? ADJUSTMENT_TYPES[adj.type] : null;
    if (!spec) {
        throw new Error(`${where}: unknown adjustment type "${adj.type}". Allowed: ${Object.keys(ADJUSTMENT_TYPES).join(', ')}`);
    }
    if (!isNum(adj.amount)) {
        throw new Error(`${where} (${spec.id}): amount must be a finite number, got ${JSON.stringify(adj.amount)}`);
    }
    if (spec.amountRule === 'positive' && !(adj.amount > 0)) {
        throw new Error(`${where} (${spec.id}): amount must be greater than 0, got ${adj.amount}`);
    }
    if (spec.amountRule === 'nonzero' && adj.amount === 0) {
        throw new Error(`${where} (${spec.id}): amount must be non-zero (negative = paydown, positive = new debt)`);
    }
    if (typeof adj.reason !== 'string' || adj.reason.trim() === '') {
        throw new Error(`${where} (${spec.id}): a non-empty reason is required`);
    }
    return spec;
}

function need(value, name, adjId, { positive = false, nonzero = false } = {}) {
    if (!isNum(value) || (positive && !(value > 0)) || (nonzero && value === 0)) {
        throw new Error(`${adjId}: cannot apply - ${name} is missing or invalid (${JSON.stringify(value)})`);
    }
    return value;
}

function resolveEquity(balance, adjId) {
    const equity = balance.totalStockholdersEquity ?? balance.totalEquity;
    return need(equity, 'total equity (balance.totalStockholdersEquity / totalEquity)', adjId, { nonzero: true });
}

// Same expressions calculateFullScore uses, so "before" and "adjusted" agree on the base value.
// EBITDA as the engine scores it: operating income + D&A (statementRatios.js).
export const resolveEbitda = (fin) => ebitdaOf(fin) ?? NaN;
const resolveDebt = (fin) => fin.balance.totalDebt || (fin.balance.longTermDebt + fin.balance.shortTermDebt);

// ---------- appliers: (financials, amount, set) -> void ----------
// `set(section, key, newValue)` writes the value and records before/after in the audit trail.

const APPLIERS = {
    ebitda_addback(fin, amount, set) {
        need(resolveEbitda(fin), 'EBITDA (operating income + D&A)', 'ebitda_addback');
        // EBITDA = operating income + D&A, so an EBITDA add-back is added to operating income.
        set('income', 'operatingIncome', fin.income.operatingIncome + amount);
    },

    capital_injection(fin, amount, set) {
        const id = 'capital_injection';
        const { balance } = fin;
        const equity = resolveEquity(balance, id);
        const assets = need(balance.totalAssets, 'balance.totalAssets', id, { positive: true });
        need(balance.totalCurrentLiabilities, 'balance.totalCurrentLiabilities', id, { positive: true });
        const cash = need(balance.cashAndCashEquivalents, 'balance.cashAndCashEquivalents', id);
        const currentAssets = need(balance.totalCurrentAssets, 'balance.totalCurrentAssets', id);
        if (equity + amount === 0) throw new Error(`${id}: cannot apply - equity after injection would be zero`);

        set('balance', 'cashAndCashEquivalents', cash + amount);
        if (isNum(balance.cashAndShortTermInvestments)) set('balance', 'cashAndShortTermInvestments', balance.cashAndShortTermInvestments + amount);
        set('balance', 'totalCurrentAssets', currentAssets + amount);
        set('balance', 'totalAssets', assets + amount);
        if (isNum(balance.totalStockholdersEquity)) set('balance', 'totalStockholdersEquity', balance.totalStockholdersEquity + amount);
        if (isNum(balance.totalEquity)) set('balance', 'totalEquity', balance.totalEquity + amount);
    },

    one_time_charge_exclusion(fin, amount, set) {
        const id = 'one_time_charge_exclusion';
        const { income, balance } = fin;
        need(income.revenue, 'income.revenue', id, { positive: true });
        resolveEquity(balance, id);
        need(balance.totalAssets, 'balance.totalAssets', id, { positive: true });

        // Net income moves; net margin, ROE and ROA follow from it.
        if (isNum(income.netIncome)) set('income', 'netIncome', income.netIncome + amount);
        if (isNum(income.bottomLineNetIncome)) set('income', 'bottomLineNetIncome', income.bottomLineNetIncome + amount);
    },

    debt_change(fin, amount, set) {
        const id = 'debt_change';
        const { balance } = fin;
        const debt = need(resolveDebt(fin), 'total debt (balance.totalDebt or long + short term debt)', id, { positive: true });
        const equity = resolveEquity(balance, id);
        const newDebt = debt + amount;
        if (!(newDebt > 0)) {
            throw new Error(`${id}: paydown of ${-amount} exceeds or fully retires total debt (${debt}); ` +
                'total debt must stay > 0 (FCF/Debt is undefined at zero debt)');
        }
        // Written to balance.totalDebt so the engine's `balance.totalDebt || (long + short)` uses it.
        set('balance', 'totalDebt', newDebt);
        // External review round 2: with short-term debt blank it is derived as total - long-term, so the change goes to
        // long-term debt as well (short-term debt is unchanged, as described)
        if (!isNum(balance.shortTermDebt) && isNum(balance.longTermDebt)) {
            if (balance.longTermDebt + amount < 0) throw new Error(`${id}: paydown of ${-amount} exceeds long-term debt (${balance.longTermDebt}) while short-term debt is blank`);
            set('balance', 'longTermDebt', balance.longTermDebt + amount);
        }
        // Total liabilities move by the same amount (revision 11: liabilities/assets). Cash and total assets stay
        // as filed, as for the debt itself; a blank total is written from its derivation (assets - equity).
        const liabilities = isNum(balance.totalLiabilities) ? balance.totalLiabilities
            : isNum(balance.totalAssets) ? balance.totalAssets - equity : null;
        if (liabilities !== null) set('balance', 'totalLiabilities', liabilities + amount);
    },

    // ---- internal steps (not public ADJUSTMENT_TYPES; used by the EBITDA restatement) ----

    // Operating income moves 1:1 with a restated EBITDA (D&A is unchanged); the engine derives
    // operating margin from it.
    operating_income_delta(fin, amount, set) {
        const opInc = need(fin.income.operatingIncome, 'income.operatingIncome', 'operating_income_delta');
        set('income', 'operatingIncome', opInc + amount);
    },

    // A cash item moves operating cash flow and FCF equally (capex unchanged); the engine derives
    // the Operating CF ratio and FCF/Debt from them.
    operating_cash_flow_delta(fin, amount, set) {
        const id = 'operating_cash_flow_delta';
        const ocf = need(fin.cashFlow.operatingCashFlow, 'cashFlow.operatingCashFlow', id);
        const fcf = need(fin.cashFlow.freeCashFlow, 'cashFlow.freeCashFlow', id);
        set('cashFlow', 'operatingCashFlow', ocf + amount);
        set('cashFlow', 'freeCashFlow', fcf + amount);
    }
};

// ---------- public API ----------

// Applies each adjustment in order to a deep copy of `rawFinancials`.
// Returns { financials, trail } where trail[i].changes lists every field touched by adjustment i.
export function applyAdjustmentsWithTrace(rawFinancials, adjustments) {
    if (!Array.isArray(adjustments)) throw new Error('adjustments must be an array');
    if (!rawFinancials || typeof rawFinancials !== 'object') throw new Error('rawFinancials must be an object');

    // Validate everything up front so a bad entry can't leave a half-applied result.
    const specs = adjustments.map(validateAdjustment);
    const { financials, steps } = applyStepsWithTrace(rawFinancials, adjustments);
    stampChanges(financials, steps.flatMap((st) => st.changes), 'adjusted');
    const trail = steps.map((st, i) => ({ type: st.type, amount: st.amount, reason: adjustments[i].reason, changes: st.changes }));
    return { financials, trail, specs };
}

// Runs applier steps [{ type, amount }] in order on a deep copy, with no sign/reason rules: the
// shared mechanics behind applyAdjustmentsWithTrace (which validates first) and the EBITDA
// restatement in ebitdaOverride.js (which needs negative amounts and the internal steps).
// `type` may be any APPLIERS key, including the internal operating_income_delta and
// operating_cash_flow_delta. Returns { financials, steps: [{ type, amount, changes }] }.
// A step may instead carry its own `apply(fin, amount, set)` (used by data corrections, whose
// per-field logic lives in corrections.js); `set` takes an optional note recorded in the trace.
export function applyStepsWithTrace(rawFinancials, steps) {
    const fin = structuredClone(rawFinancials);
    for (const section of ['profile', 'ratios', 'income', 'balance', 'cashFlow']) fin[section] = fin[section] || {};
    const out = steps.map(({ type, amount, apply }) => {
        const applier = typeof apply === 'function' ? apply
            : Object.prototype.hasOwnProperty.call(APPLIERS, type) ? APPLIERS[type] : null;
        if (!applier) throw new Error(`Unknown applier step "${type}"`);
        const changes = [];
        const set = (section, key, value, note) => {
            changes.push({ field: `${section}.${key}`, before: fin[section][key], after: value, ...(note ? { note } : {}) });
            fin[section][key] = value;
        };
        applier(fin, amount, set);
        return { type, amount, changes };
    });
    return { financials: fin, steps: out };
}

export function applyAdjustments(rawFinancials, adjustments) {
    return applyAdjustmentsWithTrace(rawFinancials, adjustments).financials;
}

const round = (n) => Math.round(n * 100) / 100;

export function diffBreakdowns(before, after) {
    const categories = {};
    for (const key of Object.keys(before.categoryTotals)) {
        categories[key] = {
            before: before.categoryTotals[key],
            after: after.categoryTotals[key],
            change: round(after.categoryTotals[key] - before.categoryTotals[key])
        };
    }
    const ratios = {};
    const changedRatios = [];
    // revision 113: a rule entry (cash covering debt) can be on one side only; absent reads as no value, 0 of 0 points
    const none = { value: null, score: 0, maxPoints: 0 };
    for (const key of [...new Set([...Object.keys(before.scores), ...Object.keys(after.scores)])]) {
        const b = before.scores[key] ?? none, a = after.scores[key] ?? none;
        const valueChanged = !Object.is(b.value, a.value);
        ratios[key] = {
            valueBefore: b.value, valueAfter: a.value,
            scoreBefore: b.score, scoreAfter: a.score,
            scoreChange: round(a.score - b.score),
            maxPoints: b.maxPoints || a.maxPoints,
            valueChanged
        };
        if (valueChanged || a.score !== b.score) changedRatios.push(key);
    }
    return {
        total: { before: before.total, after: after.total, change: after.total - before.total },
        rawScore: { before: before.rawScore, after: after.rawScore, change: after.rawScore - before.rawScore },
        categories,
        ratios,
        changedRatios
    };
}

// Scores the original and adjusted financials with the unchanged engine and returns the full
// audit record. options: { industry, appliedAt } (both optional; industry defaults to
// industryOf(profile), the same call the app makes; revision 47).
export function scoreWithAdjustments(rawFinancials, adjustments, options = {}) {
    const { financials: adjusted, trail, specs } = applyAdjustmentsWithTrace(rawFinancials, adjustments);
    const industry = options.industry ?? industryOf(rawFinancials.profile);

    const before = calculateFullScore(structuredClone(rawFinancials), industry);
    // The filing's classification gate (the cyclicality multiplier) are held fixed, as in scoreWithEbitdaOverride: an adjustment changes inputs, not
    // what kind of company this is, and re-deriving them from adjusted numbers can make an
    // improvement lower the total (see calculateFullScore's options.gates).
    const after = calculateFullScore(adjusted, industry, { gates: before.gates });

    return {
        before,
        after,
        diff: diffBreakdowns(before, after),
        adjustments: trail.map((t, i) => ({
            type: t.type,
            label: specs[i].label,
            description: specs[i].description,
            modifies: specs[i].modifies,
            amount: t.amount,
            reason: t.reason,
            changes: t.changes
        })),
        industry,
        appliedAt: options.appliedAt ?? null   // the engine never reads the clock (round 2): the caller stamps the time
    };
}
