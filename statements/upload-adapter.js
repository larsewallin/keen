// The upload adapter (Workstream 3 release 1, docs/ws3-upload-step0-2026-10.md section 4.1; owner's answers 2026-10-21):
// template values (statements/upload-template.js; from the Excel parser, or later the confirmed PDF lines) -> the upload
// shape (statements/upload-shape.js) -> canonical statements with source 'upload', through the same reader the upload
// equivalence test holds to the SEC path's score. It applies the units and signs, computes Keen's lines with the SEC path's
// own rules (statements/lineRules.js), builds the profit ceilings' history, and records the industry choice, the declared
// events and the bank lines. Every check of section 3 runs here (statements/upload-checks.js). Pure: no network, no clock
// (the upload date comes in as uploadedAt); the engine never reads it. The upload path itself stays off (FILE_UPLOADS).
import { assertScorable, NoStatementsError, CANONICAL_INFO_FIELDS } from './canonical.js';
import { fromUploadShape, BLANK } from './upload-shape.js';
import { applyLineRules, LINE_RULES } from './lineRules.js';
import { classifyFromChoice } from './sic.js';
import { STATUS, UNITS, LINE, TEMPLATE_LINES, PRIOR_BALANCE_KEYS, HISTORY_KEYS, CHECK_KEYS, INCOME_CHECK_KEYS, UPLOAD_RULES } from './upload-template.js';
import { templateChecks, statementChecks, outcomeOf, labelOf } from './upload-checks.js';

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const SCORED = TEMPLATE_LINES.filter((l) => l.scored).map((l) => l.key);
const ORIGIN = { entered: 'upload: as entered', computed: 'upload: computed, ' };

// The messages for an upload that cannot be scored
export const NOT_SCORABLE = Object.freeze({
    noCashFlowStatement: 'Not enough data to score: add the cash-flow statement.',
    missing: (labels) => `Not enough data to score: add ${labels.join(', ')}.`,
    // the owner's wording (2026-10-21), the same in statements/upload-rules.js; with no not-provided line to name, the
    // sentence keeps the points only
    coverage: (points, add) => `Not enough data to score${add.length ? `: add ${add.join(', ')} ` : ' '}(${points} of 100 points have an input; at least ${UPLOAD_RULES.minimumCoverage} are needed).`
});

// A cell's value in dollars with Keen's sign, or null
function valueOf(cell, line, factor) {
    if (!isNum(cell?.value)) return null;
    const v = cell.value * factor;
    return line?.sign === 'outflow' ? -v : v;
}

// fromTemplate(template values, { uploadedAt, by }) -> {
//   outcome: 'statements' | 'refused' | 'blocked' | 'needsConfirmation' | 'notScorable',
//   statements (canonical, source 'upload'; also built when blocked, for display), shape, checks, refusal, blocked, flagged,
//   message (why there is no score) }
export function fromTemplate(t, { uploadedAt = null, by = 'the user' } = {}) {
    const checksA = templateChecks(t);
    const a0 = outcomeOf(checksA);
    if (checksA.some((c) => c.id === 'version' && c.status === 'failed')) return { outcome: 'blocked', checks: checksA, blocked: a0.blocked, refused: [], flagged: [], message: a0.blocked[0].message };
    if (a0.refused.length) return { outcome: 'refused', checks: checksA, refused: a0.refused, blocked: a0.blocked, flagged: [], refusal: { code: a0.refused[0].id.split('.')[0], message: a0.refused[0].message }, message: a0.refused[0].message };
    const a = t.answers;
    const f = UNITS[a.units] ?? 1;
    const cur = t.current || {}, pri = t.prior || {};

    // the scored lines: values, blanks ('none' / 'notProvided') and the company's own derived / approximate labels
    const lines = {}, blanks = {}, basis = {};
    const put = (key, v, status) => {
        lines[key] = isNum(v) ? v : null;
        if (!isNum(v)) blanks[key] = status === STATUS.notProvided ? BLANK.notProvided : BLANK.none;
        else if (status === STATUS.derived || status === STATUS.approximate) basis[key] = status;
    };
    for (const key of SCORED) put(key, valueOf(cur[key], LINE[key], f), cur[key]?.status);
    const origin = {};
    // short-term debt from its three printed parts, when it is not printed as one line (a part not provided leaves it not provided)
    if (!isNum(lines['balance.shortTermDebt'])) {
        const parts = TEMPLATE_LINES.filter((l) => l.part === 'balance.shortTermDebt');
        const given = parts.filter((l) => isNum(cur[l.key]?.value));
        if (given.length) {
            if (parts.some((l) => cur[l.key]?.status === STATUS.notProvided)) put('balance.shortTermDebt', null, STATUS.notProvided);
            else { put('balance.shortTermDebt', given.reduce((s, l) => s + valueOf(cur[l.key], l, f), 0), STATUS.value); origin['balance.shortTermDebt'] = `${ORIGIN.computed}${given.map((l) => l.label.toLowerCase()).join(' + ')}`; }
        }
    }
    // capex as given (owner, 2026-10-21): the cash-flow statement's purchases line, else the fixed-asset note's additions;
    // derived capex is not in release 1 (question 2); else D&A with its note (the free cash flow rule below)
    if (!isNum(lines['cashFlow.capitalExpenditure']) && isNum(cur['fixedAssets.additionsToFixedAssets']?.value)) {
        put('cashFlow.capitalExpenditure', -cur['fixedAssets.additionsToFixedAssets'].value * f, STATUS.value);
        origin['cashFlow.capitalExpenditure'] = `${ORIGIN.entered} (additions to fixed assets, the fixed-asset note)`;
    }
    // total liabilities from the printed total liabilities and equity, when not printed (the SEC rule: the total - total equity)
    const checkLinesOf = (cells) => Object.fromEntries(CHECK_KEYS.map((key) => [key.split('.')[1], valueOf(cells[key], LINE[key], f)]));
    const checkLines = checkLinesOf(cur), priorCheckLines = checkLinesOf(pri);
    const incomeLines = Object.fromEntries(INCOME_CHECK_KEYS.map((key) => [key.split('.')[1], valueOf(cur[key], LINE[key], f)]));
    if (!isNum(lines['balance.totalLiabilities']) && isNum(checkLines.totalLiabilitiesAndEquity) && isNum(lines['balance.totalEquity'])) {
        put('balance.totalLiabilities', checkLines.totalLiabilitiesAndEquity - lines['balance.totalEquity'], STATUS.value);
        origin['balance.totalLiabilities'] = `${ORIGIN.computed}total liabilities and equity - total equity`;
    }

    // the prior year-end (non-scoring) and the profit ceilings' history
    const priorBalance = {};
    for (const key of PRIOR_BALANCE_KEYS) { const v = valueOf(pri[key], LINE[key], f); if (isNum(v)) priorBalance[key.split('.')[1]] = v; }
    const history = [];
    // an earlier year's operating income not printed: pre-tax income + interest expense, the SEC path's approximate tier
    // (LINE_RULES.operatingIncomeApprox), as the SEC path reads each earlier 10-K (statements/history.js)
    const approxOI = (oi, preTax, interest) => (isNum(oi) ? oi : isNum(preTax) && isNum(interest) ? LINE_RULES.operatingIncomeApprox.compute(preTax, interest) : null);
    const priorHist = Object.fromEntries(Object.entries(HISTORY_KEYS).map(([k, key]) => [k, valueOf(pri[key], LINE[key], f)]));
    priorHist.operatingIncome = approxOI(priorHist.operatingIncome, valueOf(pri['income.incomeBeforeTax'], LINE['income.incomeBeforeTax'], f), valueOf(pri['income.interestExpense'], LINE['income.interestExpense'], f));
    if (a.priorYearEnd && Object.values(priorHist).some(isNum)) history.push({ periodEnd: a.priorYearEnd, operatingIncome: priorHist.operatingIncome, operatingCashFlow: priorHist.operatingCashFlow, revenue: priorHist.revenue });
    const inDollars = (v) => (isNum(v) ? v * f : null);
    for (const y of t.earlierYears || []) history.push({ periodEnd: y.periodEnd, operatingIncome: approxOI(inDollars(y.operatingIncome), inDollars(y.incomeBeforeTax), inDollars(y.interestExpense)), operatingCashFlow: inDollars(y.operatingCashFlow), revenue: inDollars(y.revenue) });
    history.sort((x, y) => String(y.periodEnd).localeCompare(String(x.periodEnd)));

    const cls = classifyFromChoice(a.industry || {}, by);
    const shape = {
        period: { end: a.fiscalYearEnd, fiscalYear: a.fiscalYear ?? (a.fiscalYearEnd ? Number(String(a.fiscalYearEnd).slice(0, 4)) : null) },
        statementDate: uploadedAt,
        industry: { sector: cls?.sector ?? null, industry: cls?.industry ?? null },
        lines, blanks, basis,
        extraLines: Object.fromEntries(CANONICAL_INFO_FIELDS.extraLines.map((k) => [k, valueOf(cur[`fixedAssets.${k}`], LINE[`fixedAssets.${k}`], f)])),
        prior: a.priorYearEnd && Object.keys(priorBalance).length ? { periodEnd: a.priorYearEnd, balance: priorBalance } : null,
        // the history is always an array on an upload (the company answered how many years it has): a young company and one
        // with more years than uploaded score the same (both hold the profit ceilings); only the message differs (moreYearsExist)
        earlierYears: history,
        events: { bankruptcyFiled: a.bankruptcy?.filed ? { date: a.bankruptcy.date } : null }
    };
    const st = fromUploadShape(shape);
    // provenance: every entered line as entered, the lines built above, then Keen's computed lines (the SEC rules)
    st.sources.origin = {};
    for (const key of SCORED) if (isNum(lines[key])) st.sources.origin[key] = origin[key] ?? `${ORIGIN.entered}${cur[key]?.status && cur[key].status !== STATUS.value ? ` (${cur[key].status})` : ''}`;
    const computed = applyLineRules(st, { prefix: ORIGIN.computed });
    for (const p of Object.keys(computed)) if (/^missing:/.test(st.sources.fields[p] || '')) delete st.sources.fields[p];   // computed: no longer missing
    if (isNum(cur['fixedAssets.additionsToFixedAssets']?.value)) st.extraLines.additionsToFixedAssets = cur['fixedAssets.additionsToFixedAssets'].value * f;
    st.profile = { ...st.profile, companyName: a.companyName ?? null, classification: cls?.classification ?? null, ...(cls?.subsector !== undefined ? { subsector: cls.subsector } : {}) };
    // going concern unknown (a document without an auditor's report; owner, 2026-10-22): not checked, a flag only
    st.goingConcern = { checked: !a.goingConcern?.unknown, stated: !!a.goingConcern?.stated, declared: true, by, ...(a.goingConcern?.unknown ? { unknown: true } : {}) };
    if (st.bankruptcyFiled) st.bankruptcyFiled = { ...st.bankruptcyFiled, declared: true, by };
    // the operating lease lines (template version 2): in statements.balance as on the SEC path; None is a true zero, not
    // provided is left out; not scored until revision 44
    for (const l of TEMPLATE_LINES.filter((x) => x.lease)) {
        const k = l.key.split('.')[1], c = cur[l.key];
        if (isNum(c?.value)) st.balance[k] = c.value * f;
        else if (c?.status === STATUS.none) st.balance[k] = 0;
    }
    const bankLines = { deposits: valueOf(cur['bank.deposits'], LINE['bank.deposits'], f), loans: valueOf(cur['bank.loans'], LINE['bank.loans'], f) };
    const uploadedYears = 1 + history.length;
    const yearsOfAccounts = Number.isInteger(a.yearsOfAccounts) ? a.yearsOfAccounts : (Number.isInteger(a.yearFounded) && a.fiscalYearEnd ? Number(String(a.fiscalYearEnd).slice(0, 4)) - a.yearFounded + 1 : null);
    // outside the engine: what the score shows for an upload (section 6); moreYearsExist gives "add earlier years to lift this"
    st.upload = { basis: a.basis, units: a.units, framework: a.framework, by, uploadedAt, yearsOfAccounts, uploadedYears, moreYearsExist: isNum(yearsOfAccounts) && yearsOfAccounts > uploadedYears, hasCashFlowStatement: a.hasCashFlowStatement,
        // the answers given as unknown (question 7: bankruptcy unknown counts as no filing), each a medium flag on the score
        ...(a.bankruptcy?.unknown || a.goingConcern?.unknown ? { notChecked: { bankruptcy: !!a.bankruptcy?.unknown, goingConcern: !!a.goingConcern?.unknown } } : {}) };

    const checks = [...checksA, ...statementChecks(st, { answers: a, checkLines, priorCheckLines, incomeLines, bankLines, prior: shape.prior, earlierYears: t.earlierYears || [] })];
    const o = outcomeOf(checks);
    // the units answer, recorded with the upload when the question was asked
    if (checks.some((c) => c.id.startsWith('units.') && c.confirmed)) st.upload.unitsConfirmed = { confirmed: true, units: a.units, by };
    const base = { statements: st, shape, checks, refused: o.refused, blocked: o.blocked, confirm: o.confirm, flagged: o.flagged };
    if (o.refused.length) return { ...base, outcome: 'refused', refusal: { code: 'bank', message: o.refused[0].message }, message: o.refused[0].message };
    if (o.blocked.length) return { ...base, outcome: 'blocked', message: o.blocked[0].message };
    // the units look wrong and are not yet confirmed: ask (owner, 2026-10-21); the answer comes back as answers.unitsConfirmed
    if (o.confirm.length) return { ...base, outcome: 'needsConfirmation', confirm: o.confirm.map((c) => ({ id: c.id, question: c.question, answer: c.answer })), message: o.confirm[0].question };
    // no cash-flow statement: no score in release 1 (the built statement is release 2)
    if (a.hasCashFlowStatement === false) return { ...base, outcome: 'notScorable', message: NOT_SCORABLE.noCashFlowStatement };
    try { assertScorable(st); } catch (e) {
        if (!(e instanceof NoStatementsError)) throw e;
        return { ...base, outcome: 'notScorable', message: NOT_SCORABLE.missing(e.detail.missing.map(labelOf)) };
    }
    return { ...base, outcome: 'statements', message: null };
}

// The minimum coverage after scoring (2.2a, owner 2026-10-21): fewer than 70 of 100 points with an input, no score. The lines
// to add are the not-provided lines, ordered by the points of the ratios they feed. null when the score stands.
export function coverageGate(result, statements) {
    const pts = result?.coverage?.pointsWithInput;
    if (!isNum(pts) || pts >= UPLOAD_RULES.minimumCoverage) return null;
    const notProvided = Object.entries(statements?.sources?.fields || {}).filter(([, s]) => /^missing: not provided/.test(s)).map(([p]) => p);
    const weight = (p) => Object.values(result.scores || {}).filter((r) => r.state === 'missing' && (r.inputs || []).some((x) => x.field === p)).reduce((s, r) => s + (r.maxPoints || 0), 0);
    const add = notProvided.sort((x, y) => weight(y) - weight(x)).map(labelOf);
    return { points: pts, message: NOT_SCORABLE.coverage(pts, add), add };
}
