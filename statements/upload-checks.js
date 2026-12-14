// Checks before scoring an upload (Workstream 3 release 1, docs/ws3-upload-step0-2026-10.md section 3; owner 2026-10-21,
// question 1). Each check: { id, name, severity, status, message, line? }.
// - severity 'refused': the upload is outside the model (a bank, not US GAAP, not USD); no score.
// - severity 'blocking': the upload cannot be scored until it is corrected (balance, periods, signs, answers, statuses).
// - severity 'confirm': the units look wrong (the scale-mismatch check, revenue under $10,000): the user is asked to confirm
//   them, and the answer is recorded (answers.unitsConfirmed); confirmed, the check is flagged with the high flag.
// - severity 'flagged': the subtotal checks; scored with "Data check failed: ..." and a high flag once the user confirms the
//   figures are as printed, as on the SEC path.
// A failure is shown with the line and both figures; nothing is silently fixed. Pure; no network, no clock.
import { identities } from './verify/checks.js';
import { scaleMismatch, SCALE, BANK } from './sec-tags.js';
import { bankTest } from './lineRules.js';
import { INDUSTRY_CHOICES, BANK_CHOICE, classifyFromChoice, LEGACY_REFUSED } from './sic.js';
import { SUBSECTORS } from '../scoring-engine/industryCodes.js';
import { TEMPLATE_VERSION, STATUS, VALUE_STATUSES, UNITS, BASES, FRAMEWORKS, UPLOAD_RULES, LINE, TEMPLATE_LINES, HISTORY_KEYS } from './upload-template.js';

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
export const usd = (v) => (isNum(v) ? `${v < 0 ? '-' : ''}$${Math.abs(Math.round(v)).toLocaleString('en-US')}` : 'blank');
const days = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 864e5);
const isDate = (d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`));
const fail = (id, name, severity, message, extra = {}) => ({ id, name, severity, status: 'failed', message, ...extra });
const pass = (id, name, severity) => ({ id, name, severity, status: 'pass' });
// a line's short name in messages: its template label without the trailing note in parentheses or the ", if ..." clause
// ("Depreciation and amortisation (the cash-flow add-back)" -> "Depreciation and amortisation")
const labelOf = (key) => String(LINE[key]?.label ?? key).replace(/\s*\([^()]*\)\s*$/, '').replace(/, if [^,]*$/, '');

// The refusal messages (the SEC wording for a bank)
export const REFUSAL = Object.freeze({
    bank: 'Keen does not score banks: their credit risk needs other ratios (capital, reserves, deposits).',
    framework: (f) => `Keen scores US GAAP statements in US dollars only: ${f} is not supported.`,
    currency: (c) => `Keen scores US GAAP statements in US dollars only: ${c} is not supported.`,
    // revision 47: the SEC path's refusals by classification (the code file's refused sub-sectors), for the sub-sector,
    // NAICS or SIC code the user gives
    notCovered: (reason, what) => (reason === 'not scored for now' ? `Keen does not score managed care for now (${what}).` : `Keen does not score this kind of company yet (${what}).`),
    classificationNeeded: (what) => `Keen needs a classification for this company: ${what} is not in Keen's industry codes. Choose its sub-sector instead.`
});

// Phase A: the template values as entered, before anything is built
export function templateChecks(t) {
    const out = [];
    const a = t?.answers || {};
    if (t?.version !== TEMPLATE_VERSION) return [fail('version', 'template version', 'blocking', 'This template is out of date: download the current one.')];
    // 3.6 framework and currency
    if (a.framework != null && !FRAMEWORKS.accepted.includes(a.framework)) out.push(fail('framework', 'US GAAP only', 'refused', REFUSAL.framework(a.framework)));
    if (a.currency != null && a.currency !== 'USD') out.push(fail('currency', 'US dollars only', 'refused', REFUSAL.currency(a.currency)));
    // 3.4 a bank by the answers
    const choice = a.industry?.choice;
    if (a.takesDeposits === true || choice === BANK_CHOICE) out.push(fail('bank', 'banks are refused', 'refused', REFUSAL.bank));
    // revision 47: the legacy choices (template version 2) whose group the Master excludes: financial services, real
    // estate, managed care (sic.js LEGACY_REFUSED)
    const legacy = INDUSTRY_CHOICES.find((c) => c.id === a.industry?.choice);
    if (legacy && LEGACY_REFUSED[legacy.industry]) out.push(fail('not-covered', 'excluded industries are refused', 'refused', REFUSAL.notCovered(LEGACY_REFUSED[legacy.industry], legacy.label)));
    // revision 47: a sub-sector, NAICS or SIC code the code file refuses, or a code it does not list
    if (a.industry && (a.industry.sic != null || a.industry.naics != null || SUBSECTORS[a.industry.choice])) {
        const sub = classifyFromChoice(a.industry).subsector;
        const what = a.industry.naics != null ? `NAICS ${a.industry.naics}` : a.industry.sic != null ? `SIC ${a.industry.sic}` : a.industry.choice;
        if (!sub || sub.reason === 'classification needed') out.push(fail('classification-needed', 'a classification Keen lists', 'refused', REFUSAL.classificationNeeded(what)));
        else if (sub.status === 'refused') out.push(fail('not-covered', 'excluded industries are refused', 'refused', REFUSAL.notCovered(sub.reason, `${sub.name}, ${what}`)));
    }
    // 3.7 required answers (owner, 2026-10-21, question 6: bankruptcy filing and going-concern doubt both required)
    const required = [
        ['industry', 'the industry', a.industry && ((a.industry.choice && (INDUSTRY_CHOICES.some((c) => c.id === a.industry.choice) || SUBSECTORS[a.industry.choice])) || (a.industry.naics != null && /^\d{2,6}$/.test(String(a.industry.naics))) || (a.industry.sic != null && /^\d{4}$/.test(String(a.industry.sic))))],
        ['framework', 'the accounting framework', a.framework != null],
        ['currency', 'the currency', a.currency != null],
        ['units', 'the units', Object.hasOwn(UNITS, a.units ?? '')],
        ['basis', 'the statement basis (audited, reviewed, compiled or management accounts)', BASES.includes(a.basis)],
        ['fiscalYearStart', 'the start of the fiscal year', isDate(a.fiscalYearStart)],
        ['fiscalYearEnd', 'the end of the fiscal year', isDate(a.fiscalYearEnd)],
        ['hasCashFlowStatement', '"Does the company have a cash-flow statement?"', typeof a.hasCashFlowStatement === 'boolean'],
        ['yearsOfAccounts', '"How many years of annual accounts does the company have?" (or the year founded)', (Number.isInteger(a.yearsOfAccounts) && a.yearsOfAccounts >= 1) || Number.isInteger(a.yearFounded)],
        ['takesDeposits', '"Does the company take deposits?"', typeof a.takesDeposits === 'boolean'],
        ['bankruptcy', '"Has the company filed for bankruptcy, receivership or an assignment for the benefit of creditors in the last 12 months?"', typeof a.bankruptcy?.filed === 'boolean' && (!a.bankruptcy.filed || isDate(a.bankruptcy.date))],
        ['goingConcern', '"Do the statements or the auditor\'s report state substantial doubt about the company\'s ability to continue as a going concern?"', typeof a.goingConcern?.stated === 'boolean']
    ];
    for (const [id, what, ok] of required) out.push(ok ? pass(`answer.${id}`, `answered: ${id}`, 'blocking') : fail(`answer.${id}`, `answered: ${id}`, 'blocking', `Answer ${what} before scoring.`));
    if (a.unitsConfirmed != null && typeof a.unitsConfirmed !== 'boolean') out.push(fail('answer.unitsConfirmed', 'the units confirmation', 'blocking', 'Answer yes or no to the units question.'));
    if (isDate(a.priorYearEnd) === false && a.priorYearEnd != null) out.push(fail('answer.priorYearEnd', 'the prior year-end', 'blocking', 'Enter the prior year-end as a date.'));
    // 3.8 a status on every line; 3.5 signs
    for (const [col, cells] of [['current', t.current || {}], ['prior', t.prior || {}]]) {
        for (const [key, c] of Object.entries(cells)) {
            const l = LINE[key];
            if (!l) { out.push(fail(`line.${col}.${key}`, 'unknown line', 'blocking', `Unknown line ${key}: use the current template.`, { line: key })); continue; }
            const where = col === 'prior' ? `${l.label} (prior year)` : l.label;
            if (isNum(c?.value)) {
                if (!VALUE_STATUSES.includes(c.status ?? STATUS.value)) out.push(fail(`status.${col}.${key}`, 'status', 'blocking', `${where}: a figure is entered, but the status says ${c.status}.`, { line: key }));
                if (l.sign !== 'any' && c.value < 0) out.push(fail(`sign.${col}.${key}`, 'signs', 'blocking', `${where} is negative: enter it as a positive figure${l.sign === 'outflow' ? ' (Keen treats it as an outflow)' : ''}.`, { line: key }));
            } else if (c?.value != null && c?.value !== '') out.push(fail(`value.${col}.${key}`, 'a number', 'blocking', `${where}: enter a number.`, { line: key }));
            else if (![STATUS.none, STATUS.notProvided].includes(c?.status)) out.push(fail(`status.${col}.${key}`, 'status', 'blocking', `Choose None or Not provided for ${where}.`, { line: key }));
        }
    }
    for (const l of TEMPLATE_LINES) if (!t.current?.[l.key]) out.push(fail(`status.current.${l.key}`, 'status', 'blocking', `Choose None or Not provided for ${l.label}.`, { line: l.key }));
    // years of accounts at least the years uploaded
    // (the years with income lines: the prior year-end's balance sheet alone is not a year of accounts)
    const uploaded = 1 + (Object.values(HISTORY_KEYS).some((k) => isNum(t.prior?.[k]?.value)) ? 1 : 0) + (t.earlierYears || []).length;
    if (Number.isInteger(a.yearsOfAccounts) && a.yearsOfAccounts < uploaded) out.push(fail('yearsOfAccounts', 'years of accounts', 'blocking', `The company has ${a.yearsOfAccounts} year${a.yearsOfAccounts === 1 ? '' : 's'} of accounts, but ${uploaded} are uploaded: check the answer.`));
    return out;
}

// Phase B: the canonical statements built from the upload (statements/upload-adapter.js), with the lines kept for the checks
export function statementChecks(st, { answers = {}, checkLines = {}, priorCheckLines = {}, incomeLines = {}, bankLines = null, prior = null, earlierYears = [] } = {}) {
    const out = [];
    const b = st.balance, i = st.income;
    // 3.4 b a bank by its lines: the SEC rule (deposits >= 25% of liabilities, loans >= 10% of assets)
    if (bankLines && bankTest({ ...bankLines, totalLiabilities: b.totalLiabilities, totalAssets: b.totalAssets }, BANK).bank) out.push(fail('bank.lines', 'banks are refused', 'refused', REFUSAL.bank));
    // 3.1 the balance sheet balances (current and prior year-end)
    const balance = (bal, extra, when) => {
        const E = isNum(bal.totalEquity) ? bal.totalEquity : isNum(bal.totalStockholdersEquity) ? bal.totalStockholdersEquity + (extra.noncontrollingInterest || 0) : null;
        const LE = isNum(bal.totalLiabilities) && isNum(E) ? bal.totalLiabilities + E + (extra.temporaryEquity || 0) : extra.totalLiabilitiesAndEquity;
        if (!isNum(bal.totalAssets) || !isNum(LE)) return { id: `balance.${when}`, name: 'the balance sheet balances', severity: 'blocking', status: 'n/a' };
        const gap = bal.totalAssets - LE, tol = UPLOAD_RULES.balanceTolerance * Math.abs(bal.totalAssets);
        if (Math.abs(gap) <= tol) return pass(`balance.${when}`, 'the balance sheet balances', 'blocking');
        // the printed total liabilities and equity equals total assets: the gap sits in lines the template does not ask for
        // (other mezzanine or equity items); flagged, as the SEC path flags it (statements/verify/checks.js identities)
        const printed = extra.totalLiabilitiesAndEquity;
        if (isNum(printed) && Math.abs(bal.totalAssets - printed) <= tol) {
            return fail(`balance.${when}`, 'the balance sheet balances', 'flagged', `Data check failed: liabilities + equity is ${usd(LE)}, the printed total liabilities and equity ${usd(printed)}${when === 'prior' ? ' at the prior year-end' : ''}: ${usd(gap)} sits in lines the template does not ask for (other mezzanine or equity items). Confirm the figures are as printed.`);
        }
        return fail(`balance.${when}`, 'the balance sheet balances', 'blocking', `The balance sheet${when === 'prior' ? ' at the prior year-end' : ''} does not balance: total assets ${usd(bal.totalAssets)}, liabilities + equity ${usd(LE)} (difference ${usd(gap)}). Check total liabilities and equity.`);
    };
    out.push(balance(b, checkLines, 'current'));
    if (isNum(checkLines.totalLiabilitiesAndEquity) && isNum(b.totalAssets) && Math.abs(b.totalAssets - checkLines.totalLiabilitiesAndEquity) > UPLOAD_RULES.balanceTolerance * Math.abs(b.totalAssets)) {
        out.push(fail('balance.printedTotal', 'the balance sheet balances', 'blocking', `Total assets ${usd(b.totalAssets)} and the printed total liabilities and equity ${usd(checkLines.totalLiabilitiesAndEquity)} differ: check both totals.`));
    }
    if (prior?.balance && isNum(prior.balance.totalAssets) && isNum(prior.balance.totalLiabilities)) out.push(balance(prior.balance, priorCheckLines, 'prior'));
    // 3.2 matching fiscal year-ends and full years
    const { fiscalYearStart: s, fiscalYearEnd: e, priorYearEnd: p } = answers;
    if (s && e) {
        const d = days(s, e) + 1;
        out.push(d >= UPLOAD_RULES.periodDays.min && d <= UPLOAD_RULES.periodDays.max ? pass('period.length', 'a full fiscal year', 'blocking')
            : fail('period.length', 'a full fiscal year', 'blocking', `The fiscal year runs ${d} days; Keen scores full years only (${UPLOAD_RULES.periodDays.min}-${UPLOAD_RULES.periodDays.max} days).`));
    }
    if (e && p) {
        const d = days(p, e);
        out.push(d >= UPLOAD_RULES.priorYearEndDays.min && d <= UPLOAD_RULES.priorYearEndDays.max ? pass('period.prior', 'the prior year-end one year earlier', 'blocking')
            : fail('period.prior', 'the prior year-end one year earlier', 'blocking', `The statements cover different periods: the balance sheet at ${e}, the prior column at ${p} (${d} days apart; one fiscal year expected).`));
    }
    for (const y of earlierYears) if (e && (!isDate(y.periodEnd) || y.periodEnd >= (p || e))) out.push(fail('period.earlier', 'earlier years before the prior year', 'blocking', `An earlier year ends ${y.periodEnd ?? '(no date)'}, not before the ${p ? 'prior' : 'current'} year-end (${p || e}).`));
    // 3.3 units and scale: the scale-mismatch check, and revenue under $10,000 after units. Owner, 2026-10-21 (on #162's
    // reviewed records: Bravo FY2017 prints total assets of $474, Macquarie FY2017 nil): a real company can fail either, so
    // neither blocks. Unanswered, the user is asked to confirm the units ('confirm'); confirmed, the answer is recorded and
    // the score is given with the high flag ("Data check failed"); answered no, the units must be corrected (blocking).
    const unitsWord = { dollars: 'dollars', thousands: 'thousands of dollars', millions: 'millions of dollars' }[answers.units] ?? 'the units chosen';
    const unitsCheck = (id, failed, question, finding) => {
        if (!failed) return pass(id, 'units and scale', 'confirm');
        if (answers.unitsConfirmed === true) return fail(id, 'units and scale', 'flagged', `Data check failed: ${finding}; the units were confirmed as ${unitsWord}.`, { highFlag: true, confirmed: true });
        if (answers.unitsConfirmed === false) return fail(id, 'units and scale', 'blocking', `${finding}, and the figures are not in ${unitsWord}: correct the units (dollars, thousands, millions), then score again.`);
        return fail(id, 'units and scale', 'confirm', question, { question, answer: 'unitsConfirmed' });
    };
    if (isNum(b.totalAssets) && isNum(i.revenue) && i.revenue > 0) {
        out.push(unitsCheck('units.scale', scaleMismatch(st),
            `Your balance sheet totals ${usd(b.totalAssets)} against revenue of ${usd(i.revenue)}: are these figures in ${unitsWord}?`,
            `the balance sheet and income statement are at different scales (total assets ${usd(b.totalAssets)} against revenue ${usd(i.revenue)}, below ${SCALE.mismatchBelow} x revenue)`));
    }
    if (isNum(i.revenue) && i.revenue > 0) {
        out.push(unitsCheck('units.revenue', i.revenue < UPLOAD_RULES.revenueBelow,
            `Your revenue reads as ${usd(i.revenue)}: are these figures in ${unitsWord}?`,
            `revenue reads as ${usd(i.revenue)}`));
    }
    // 3.1 b the subtotal checks: flagged (the SEC path's identities, less the balance and scale checks above)
    const skip = new Set(['assets = liabilities and equity (filed total)', 'assets = liabilities + equity', 'the balance sheet and income statement are tagged at different scales',
        'net income = pre-tax - tax (+ discontinued, equity method, - NCI)']);
    for (const r of identities(st, {})) {
        if (skip.has(r.name) || (r.status !== 'failed' && r.status !== 'flagged')) continue;
        out.push(fail(`subtotal.${r.name}`, r.name, 'flagged', `Data check failed: ${r.name}${isNum(r.gap) && r.gap > 0 ? ` (off by ${usd(r.gap)})` : ''}. Correct the figure, or confirm it is as printed.`));
    }
    // net income (attributable to the company) = income before tax - tax + equity-method income (where printed below the
    // pre-tax line) + discontinued operations - the noncontrolling interest's share, within 0.5% (or 0.5% of revenue for a small net income, as on the SEC path); flagged
    if (isNum(i.incomeBeforeTax) && isNum(i.incomeTaxExpense) && isNum(i.netIncome)) {
        const expected = i.incomeBeforeTax - i.incomeTaxExpense + (incomeLines.equityMethodIncome || 0) + (incomeLines.discontinuedOperations || 0) - (incomeLines.netIncomeToNoncontrolling || 0);
        const gap = Math.abs(i.netIncome - expected), tol = UPLOAD_RULES.balanceTolerance;
        if (gap > tol * Math.max(Math.abs(i.netIncome), Math.abs(expected), 1) && !(isNum(i.revenue) && gap <= tol * Math.abs(i.revenue))) {
            out.push(fail('subtotal.netIncome', 'net income = income before tax - tax + equity-method income + discontinued operations - noncontrolling interest', 'flagged',
                `Data check failed: net income ${usd(i.netIncome)} against income before tax - tax + equity-method income + discontinued operations - the noncontrolling interest's share, ${usd(expected)} (off by ${usd(gap)}). Correct the figure, or confirm it is as printed.`));
        }
    }
    // gross profit as printed against revenue - cost of revenue (the identities test it on a tagged gross profit only)
    if (/upload: as entered/.test(st.sources?.origin?.['income.grossProfit'] || '') && isNum(i.revenue) && isNum(i.costOfRevenue) && isNum(i.grossProfit)) {
        const gap = i.revenue - i.costOfRevenue - i.grossProfit;
        if (Math.abs(gap) > UPLOAD_RULES.balanceTolerance * Math.max(Math.abs(i.revenue), 1)) out.push(fail('subtotal.grossProfit', 'revenue - cost of revenue = gross profit', 'flagged', `Data check failed: revenue - cost of revenue = gross profit (off by ${usd(Math.abs(gap))}). Correct the figure, or confirm it is as printed.`));
    }
    return out;
}

// The checks that stop an upload: { refused, blocked } (failed checks only)
export function outcomeOf(checks) {
    const failed = checks.filter((c) => c.status === 'failed');
    return { refused: failed.filter((c) => c.severity === 'refused'), blocked: failed.filter((c) => c.severity === 'blocking'), confirm: failed.filter((c) => c.severity === 'confirm'), flagged: failed.filter((c) => c.severity === 'flagged') };
}

export { labelOf };
