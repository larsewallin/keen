// Data-verification checks for SEC statements (scripts/verify-sec-data.mjs). Pure: canonical statements,
// companyfacts, submissions, parsed R pages and FMP figures in; findings out. Nothing here changes a value,
// a tag mapping or a score: it reports.
//
// Every finding is { check, field?, status, detail, ... } with status
//   pass     - verified
//   flagged  - not verified, or verified with a caveat a reader should see (e.g. only in a note, a definition
//              difference against FMP)
//   failed   - a contradiction: a value differs from the filing's own line, an identity does not hold, a fact
//              of the wrong period type or form was used
//   n/a      - the check does not apply (a blank line, a derived total)
import { leaseLiabilityImplausible } from '../../scoring-engine/leases.js';
import { CANONICAL_FIELDS } from '../canonical.js';
import { columnFor } from './rpages.js';
import { SCALE, scaleMismatch } from '../sec-tags.js';
import { FILING_READINGS } from '../data-exceptions.js';

export const TOLERANCE = 0.005;          // identities: 0.5%
export const FMP_GAP = 0.02;             // cross-source: gaps over 2% are flagged
const ANNUAL = new Set(['10-K', '10-K/A']);
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const days = (a, b) => (Date.parse(b) - Date.parse(a)) / 86400000;
const fmt = (v) => (isNum(v) ? (Math.abs(v) >= 1e6 ? `${(v / 1e6).toLocaleString('en-US', { maximumFractionDigits: 1 })}M` : String(v)) : 'blank');
export const fmtM = fmt;

export const FIELDS = Object.entries(CANONICAL_FIELDS).flatMap(([s, ks]) => ks.map((k) => `${s}.${k}`));
export const kindOf = (path) => (path.startsWith('balance.') ? 'I' : 'D');
const get = (st, path) => { const [s, k] = path.split('.'); return st?.[s]?.[k]; };

// ---- origin stamps -> how a value was built ----
// type: tag | sum | formula | derived | none; tags: the us-gaap tags it names.
export function parseOrigin(origin) {
    const o = String(origin ?? '');
    const how = o.replace(/^SEC [^,]+\([^)]*\),\s*/, '');
    const camel = (s) => [...new Set((s.match(/\b[A-Z][a-z0-9]+(?:[A-Z][A-Za-z0-9]*)+\b/g) || []))];
    if (/^(exception|missing|not derived|no inventory)/i.test(how)) return { type: 'none', tags: [], how };
    if (/^(derived|approximate):/i.test(how)) return { type: 'derived', tags: camel(how), how };
    // a tag or a sum, with any parenthetical notes removed first, so lines added after a note count as parts too
    // ("tag A (largest D&A candidate) + B (exception: ...)", IBP; "sum of A + B (...) + C", VIAV)
    const bare = stripParens(how);
    let m = bare.match(/^(?:tag|sum of) (\w+)((?:\s*\+\s*\w+)*)\s*$/);
    if (m) {
        const tags = [m[1], ...m[2].split('+').map((t) => t.trim()).filter(Boolean)];
        return { type: tags.length > 1 || bare.startsWith('sum of') ? 'sum' : 'tag', tags, how };
    }
    m = how.match(/^tag (\w+)/);
    if (m) return { type: 'tag', tags: [m[1]], how };
    const tags = camel(how.split(' (')[0]);
    if (tags.length) return { type: 'formula', tags, how };
    return { type: 'derived', tags: [], how };
}

// Text with every (possibly nested) parenthetical removed.
function stripParens(t) {
    let out = '', depth = 0;
    for (const ch of String(t)) { if (ch === '(') depth++; else if (ch === ')') depth = Math.max(0, depth - 1); else if (!depth) out += ch; }
    return out.replace(/\s+/g, ' ').trim();
}

// ---- companyfacts: the facts for a tag at the fiscal-year end ----
// Annual forms, USD, the right period type (D: 350-380 days ending at `end`; I: an instant at `end`), filed on
// or before `cutoff` (the snapshot's date, so a later 10-K's comparative column is not mistaken for the
// period's own value). Returns { winner, all, otherKind } with winner = the latest filed (a 10-K/A wins).
export function factsAt(gaap, tag, kind, end, cutoff = '9999-12-31') {
    const usd = gaap?.[tag]?.units?.USD || [];
    const all = [], otherKind = [];
    for (const f of usd) {
        if (f.end !== end || !ANNUAL.has(f.form) || f.filed > cutoff) continue;
        const isDur = !!f.start, len = isDur ? days(f.start, f.end) : 0;
        const ok = kind === 'D' ? isDur && len >= 350 && len <= 380 : !isDur;
        (ok ? all : otherKind).push(f);
    }
    const winner = all.reduce((w, f) => (!w || f.filed > w.filed || (f.filed === w.filed && f.accn > w.accn) ? f : w), null);
    return { winner, all, otherKind };
}
export const factValue = (gaap, tag, kind, end, cutoff) => factsAt(gaap, tag, kind, end, cutoff).winner?.val ?? null;

// ---- 1. as presented ----
// Rows of the face statements (and, where fetched, note pages) in the fiscal-year column.
export function presentedRows(reports, end) {
    const out = [];
    for (const r of reports) {
        const dur = r.kind !== 'I';
        const col = columnFor(r.parsed, end, { duration: dur });
        if (col < 0) continue;
        for (const row of r.parsed.rows) {
            const v = row.values[col];
            if (!isNum(v)) continue;
            out.push({ page: r.name, where: r.where, scale: r.parsed.scale, element: row.element, prefix: row.prefix, label: row.label, value: v, dimensional: row.dimensional });
        }
    }
    return out;
}
const close = (a, b, scale, slack = 1.01) => Math.abs(Math.abs(a) - Math.abs(b)) <= Math.max(slack * scale, 5e-4 * Math.abs(b));

// Labels a line must fit for a match by value (a match by the field's own tag needs no label check).
export const LABEL_HINTS = {
    'income.revenue': /revenue|sales|income/i,
    'income.costOfRevenue': /cost|expense/i,
    'income.grossProfit': /gross/i,
    'income.operatingIncome': /operat|income|loss|earnings/i,
    'income.netIncome': /net|income|earnings|loss/i,
    'income.interestExpense': /interest/i,
    'income.incomeTaxExpense': /tax/i,
    'income.incomeBeforeTax': /before|pre-?tax|taxes/i,
    'balance.cashAndCashEquivalents': /cash/i,
    'balance.shortTermInvestments': /invest|securities|deposit/i,
    'balance.cashAndShortTermInvestments': /cash|invest|securities/i,
    'balance.netReceivables': /receivable|accounts/i,
    'balance.inventory': /inventor|materials|supplies|stock/i,
    'balance.totalCurrentAssets': /current assets/i,
    'balance.totalAssets': /total assets|assets/i,
    'balance.accountPayables': /payable/i,
    'balance.totalCurrentLiabilities': /current liabilities/i,
    'balance.shortTermDebt': /debt|borrow|notes|maturit|lease|paper|loan|financ/i,
    'balance.longTermDebt': /debt|borrow|notes|lease|loan|financ/i,
    'balance.totalDebt': /debt|borrow|notes|lease|loan/i,
    'balance.totalLiabilities': /liabilities/i,
    'balance.totalStockholdersEquity': /equity|deficit|investment|capital/i,
    'balance.totalEquity': /equity|deficit|investment|capital/i,
    'balance.retainedEarnings': /retained|reinvested|accumulated|deficit|employed|earnings/i,
    'cashFlow.operatingCashFlow': /operat/i,
    'cashFlow.capitalExpenditure': /capital|property|plant|equipment|additions|purchase|expenditure|acqui/i,
    'cashFlow.depreciationAndAmortization': /depreciation|amortization|depletion/i,
    'cashFlow.netDividendsPaid': /dividend/i,
    'cashFlow.freeCashFlow': /free cash/i
};

// One field: is its value on a matching line? `rows` from presentedRows (face first, then notes).
export function asPresentedField(path, st, rows, gaap, cutoff) {
    const v = get(st, path);
    const origin = st.sources?.origin?.[path];
    const o = parseOrigin(origin);
    const base = { check: 'as-presented', field: path, value: v, how: o.how };
    if (!isNum(v)) return { ...base, status: 'n/a', detail: `blank (${o.how || 'no line'})` };
    const consolidated = rows.filter((r) => !r.dimensional);
    const byTag = (tag) => consolidated.filter((r) => r.element === tag && r.prefix === 'us-gaap');
    const where = (r) => `${r.where === 'face' ? 'face' : 'note'}: "${r.label}" (${r.page})`;
    if (o.type === 'tag') {
        const t = o.tags[0], hits = byTag(t);
        const match = hits.find((r) => close(r.value, v, r.scale));
        if (match) return { ...base, status: 'pass', tag: t, line: match.label, page: match.page, where: match.where, detail: `${t} on ${where(match)}` };
        if (hits.length) {
            const face = hits[0];
            return { ...base, status: 'failed', tag: t, line: face.label, page: face.page, where: face.where,
                detail: `${t} is on ${where(face)} as ${fmt(face.value)}, File reads ${fmt(v)}` };
        }
    }
    // by value on any consolidated line (face first)
    // never a zero, a per-share amount or a share count, and only on a line whose label fits the field: a value
    // alone matches by accident (RRX short-term debt 24.1 = "Interest income")
    const fits = LABEL_HINTS[path] || /./;
    const byVal = v === 0 ? null : consolidated.find((r) => r.value !== 0 && !/PerShare|Shares|Share[A-Z]?$/.test(r.element || '') && fits.test(r.label) && close(r.value, v, r.scale, o.type === 'tag' ? 1.01 : 2.01));
    if (byVal) return { ...base, status: 'pass', tag: o.tags.join(' + ') || null, line: byVal.label, page: byVal.page, where: byVal.where, matchedBy: 'value',
        detail: `value on ${where(byVal)} (element ${byVal.element || 'none'})` };
    // a sum or formula: every named part on a line, by its tag, with the fact's value
    if ((o.type === 'sum' || o.type === 'formula') && o.tags.length) {
        const parts = o.tags.map((t) => {
            const fv = factValue(gaap, t, kindOf(path), st.period.end, cutoff);
            const hit = isNum(fv) ? byTag(t).find((r) => close(r.value, fv, r.scale)) : null;
            return { t, fv, hit };
        });
        if (parts.every((p) => p.hit)) {
            return { ...base, status: 'pass', tag: o.tags.join(' + '), line: parts.map((p) => p.hit.label).join(' + '), where: parts.every((p) => p.hit.where === 'face') ? 'face' : 'note', matchedBy: 'parts',
                detail: `${o.how}: each part on a line (${parts.map((p) => `${p.t} "${p.hit.label}"`).join('; ')})` };
        }
        const missing = parts.filter((p) => !p.hit).map((p) => p.t);
        return { ...base, status: 'flagged', tag: o.tags.join(' + '), detail: `${o.how}: not on a line as a total; part(s) not found on a line: ${missing.join(', ')}` };
    }
    if (o.type === 'derived') return { ...base, status: 'n/a', detail: `computed by File (${o.how}), not a filing line` };
    // tag not on any page checked, or only in a breakdown
    const t = o.tags[0];
    const dim = rows.find((r) => r.dimensional && r.element === t && close(r.value, v, r.scale));
    if (dim) return { ...base, status: 'flagged', tag: t, line: dim.label, page: dim.page, detail: `${t} found only in a breakdown (below a [Member] heading) on "${dim.page}"` };
    return { ...base, status: 'flagged', tag: t ?? null, detail: `${t ?? o.how}: ${fmt(v)} not found on the face statements or the note pages checked` };
}

// ---- 2. accounting identities ----
function eq(name, a, b, detail, { tol = TOLERANCE } = {}) {
    if (!isNum(a) || !isNum(b)) return { check: 'identity', name, status: 'n/a', detail: `${detail}: a side is blank` };
    const gap = Math.abs(a - b), rel = gap / Math.max(Math.abs(a), Math.abs(b), 1);
    return { check: 'identity', name, status: rel <= tol ? 'pass' : 'failed', gap, rel, detail: `${detail}: ${fmt(a)} vs ${fmt(b)}${rel > tol ? ` (off by ${fmt(gap)}, ${(rel * 100).toFixed(2)}%)` : ''}` };
}
function le(name, a, b, detail, { tol = TOLERANCE } = {}) {
    if (!isNum(a) || !isNum(b)) return { check: 'identity', name, status: 'n/a', detail: `${detail}: a side is blank` };
    const over = a - b, rel = over / Math.max(Math.abs(b), 1);
    return { check: 'identity', name, status: rel <= tol ? 'pass' : 'failed', gap: Math.max(0, over), rel, detail: `${detail}: ${fmt(a)} <= ${fmt(b)}${rel > tol ? ` fails by ${fmt(over)} (${(rel * 100).toFixed(2)}%)` : ''}` };
}
function sign(name, v, want, detail) {
    if (!isNum(v)) return { check: 'identity', name, status: 'n/a', detail: `${detail}: blank` };
    const ok = want === '>=0' ? v >= 0 : want === '<=0' ? v <= 0 : v > 0;
    return { check: 'identity', name, status: ok ? 'pass' : 'failed', detail: `${detail}: ${fmt(v)} (expected ${want})` };
}

// Extra tags the identities need, read at the fiscal-year end.
export const IDENTITY_TAGS = {
    I: ['LiabilitiesAndStockholdersEquity', 'MinorityInterest', 'StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest', 'StockholdersEquity',
        'TemporaryEquityCarryingAmountIncludingPortionAttributableToNoncontrollingInterest', 'TemporaryEquityCarryingAmountAttributableToParent',
        'RedeemableNoncontrollingInterestEquityCarryingAmount', 'RedeemableNoncontrollingInterestEquityCommonCarryingAmount', 'RedeemablePreferredStockCarryingAmount',
        'OperatingLeaseLiabilityCurrent', 'OperatingLeaseLiabilityNoncurrent', 'OperatingLeaseLiability'],
    D: ['ProfitLoss', 'NetIncomeLossAttributableToNoncontrollingInterest', 'NetIncomeLossAttributableToNonredeemableNoncontrollingInterest',
        'NetIncomeLossAttributableToRedeemableNoncontrollingInterest', 'IncomeLossFromDiscontinuedOperationsNetOfTax',
        'IncomeLossFromDiscontinuedOperationsNetOfTaxAttributableToReportingEntity', 'IncomeLossFromEquityMethodInvestments',
        'IncomeLossFromContinuingOperations', 'PreferredStockDividendsIncomeStatementImpact']
};
export function extrasAt(gaap, end, cutoff) {
    const out = {};
    for (const [kind, tags] of Object.entries(IDENTITY_TAGS)) for (const t of tags) { const v = factValue(gaap, t, kind, end, cutoff); if (isNum(v)) out[t] = v; }
    return out;
}

export function identities(st, extrasIn = {}) {
    const b = st.balance, i = st.income, c = st.cashFlow, o = st.sources?.origin || {};
    // a balance sheet tagged in other units (data-exceptions.js FILING_READINGS balanceScale): its balance facts read the same way
    const scaleR = FILING_READINGS[st.period?.accession];
    const extras = scaleR?.kind === 'balanceScale' ? Object.fromEntries(Object.entries(extrasIn).map(([t, v]) => [t, (IDENTITY_TAGS.I || []).includes(t) ? v * scaleR.factor : v])) : extrasIn;
    const out = [];
    // assets = liabilities + equity (incl. noncontrolling interest) + temporary (mezzanine) equity
    const lo = parseOrigin(o['balance.totalLiabilities']);
    const liabTagged = lo.type === 'tag' && lo.tags[0] === 'Liabilities';
    const LE = extras.LiabilitiesAndStockholdersEquity;
    out.push(eq('assets = liabilities and equity (filed total)', b.totalAssets, LE, 'Assets vs LiabilitiesAndStockholdersEquity'));
    if (liabTagged) {
        const eqIncl = extras.StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest
            ?? (isNum(extras.StockholdersEquity) ? extras.StockholdersEquity + (extras.MinorityInterest || 0) : b.totalEquity);
        const temp = extras.TemporaryEquityCarryingAmountIncludingPortionAttributableToNoncontrollingInterest
            ?? ((extras.TemporaryEquityCarryingAmountAttributableToParent || 0) + (extras.RedeemableNoncontrollingInterestEquityCarryingAmount || extras.RedeemableNoncontrollingInterestEquityCommonCarryingAmount || 0)
                + (extras.RedeemablePreferredStockCarryingAmount || 0));
        const r = eq('assets = liabilities + equity', b.totalAssets, b.totalLiabilities + eqIncl + temp,
            `total assets vs total liabilities + equity incl. noncontrolling interest${temp ? ` + temporary equity ${fmt(temp)}` : ''}`);
        if (r.status === 'failed' && isNum(LE)) r.detail += `; the filing's own total liabilities and equity is ${fmt(LE)}, so ${fmt(LE - b.totalLiabilities - eqIncl - temp)} sits in lines File does not read (other mezzanine or equity items)`;
        if (r.status === 'failed' && isNum(LE) && Math.abs(LE - b.totalAssets) <= TOLERANCE * b.totalAssets) r.status = 'flagged';
        out.push(r);
    } else {
        out.push({ check: 'identity', name: 'assets = liabilities + equity', status: 'n/a', detail: `total liabilities ${isNum(b.totalLiabilities) ? 'derived from the identity' : 'blank'} (${String(o['balance.totalLiabilities'] || 'no line').replace(/^SEC [^,]+\([^)]*\),\s*/, '')})` });
    }
    // equity: parent equity + noncontrolling interest = total equity
    if (isNum(extras.MinorityInterest) && isNum(b.totalStockholdersEquity) && b.totalEquity !== b.totalStockholdersEquity) {
        out.push(eq('total equity = parent equity + noncontrolling interest', b.totalEquity, b.totalStockholdersEquity + extras.MinorityInterest, 'total equity vs parent equity + MinorityInterest'));
    }
    out.push(le('current assets <= total assets', b.totalCurrentAssets, b.totalAssets, 'current assets vs total assets'));
    out.push(le('current liabilities <= total liabilities', b.totalCurrentLiabilities, b.totalLiabilities, 'current liabilities vs total liabilities'));
    out.push(le('cash + short-term investments <= current assets', b.cashAndShortTermInvestments, b.totalCurrentAssets, 'cash and short-term investments vs current assets'));
    out.push(le('receivables <= current assets', b.netReceivables, b.totalCurrentAssets, 'receivables vs current assets'));
    out.push(le('inventory <= current assets', b.inventory, b.totalCurrentAssets, 'inventory vs current assets'));
    const parts = [b.cashAndShortTermInvestments, b.netReceivables, b.inventory].filter(isNum);
    if (parts.length >= 2) out.push(le('cash + STI + receivables + inventory <= current assets', parts.reduce((a, x) => a + x, 0), b.totalCurrentAssets, 'the sum of the current-asset lines File reads vs current assets'));
    out.push(le('short-term debt <= current liabilities', b.shortTermDebt, b.totalCurrentLiabilities, 'short-term debt vs current liabilities'));
    out.push(le('payables <= current liabilities', b.accountPayables, b.totalCurrentLiabilities, 'payables vs current liabilities'));
    if (isNum(b.shortTermDebt) && isNum(b.accountPayables)) out.push(le('short-term debt + payables <= current liabilities', b.shortTermDebt + b.accountPayables, b.totalCurrentLiabilities, 'short-term debt + payables vs current liabilities'));
    out.push(le('total debt <= total liabilities', b.totalDebt, b.totalLiabilities, 'total debt vs total liabilities'));
    if (isNum(b.totalLiabilities) && isNum(b.totalCurrentLiabilities)) out.push(le('long-term debt <= noncurrent liabilities', b.longTermDebt, b.totalLiabilities - b.totalCurrentLiabilities, 'long-term debt vs total - current liabilities'));
    if (isNum(b.shortTermDebt) || isNum(b.longTermDebt)) out.push(eq('total debt = short-term + long-term', b.totalDebt, (b.shortTermDebt || 0) + (b.longTermDebt || 0), 'total debt vs short-term + long-term debt'));
    if (isNum(b.cashAndCashEquivalents)) out.push(eq('cash + STI = its parts', b.cashAndShortTermInvestments, b.cashAndCashEquivalents + (b.shortTermInvestments || 0), 'cash and short-term investments vs cash + short-term investments'));
    out.push(le('parent equity <= total assets', b.totalStockholdersEquity, b.totalAssets, 'parent equity vs total assets'));
    // income statement
    const gpTagged = /tag GrossProfit/.test(o['income.grossProfit'] || '');
    if (gpTagged && isNum(i.costOfRevenue)) out.push(eq('revenue - cost of revenue = gross profit', i.revenue - i.costOfRevenue, i.grossProfit, 'revenue - cost of revenue vs the filed gross profit'));
    out.push(le('gross profit <= revenue', i.grossProfit, i.revenue, 'gross profit vs revenue'));
    out.push(le('operating income <= revenue', i.operatingIncome, i.revenue, 'operating income vs revenue'));
    // cost far above revenue: a mixed-up cost line, unless the filing's own gross profit (or loss) confirms it (an
    // early-stage manufacturer selling below cost, EOSE): revenue - cost = the filed GrossProfit within 1% passes, noted
    const costCheck = le('cost of revenue <= revenue x 1.5', i.costOfRevenue, isNum(i.revenue) ? i.revenue * 1.5 : null, 'cost of revenue vs 1.5 x revenue (a partial or mixed-up cost line shows here)');
    if (costCheck.status === 'failed' && gpTagged && isNum(i.grossProfit)) {
        const implied = i.revenue - i.costOfRevenue;
        if (Math.abs(implied - i.grossProfit) <= 0.01 * Math.max(Math.abs(implied), Math.abs(i.grossProfit))) {
            costCheck.status = 'pass';
            costCheck.note = 'negative gross margin, as filed';
            costCheck.detail += `; the filing's own gross profit (loss) is ${fmt(i.grossProfit)} = revenue - cost of revenue: negative gross margin, as filed`;
        } else costCheck.detail += `; the filing's gross profit (loss) ${fmt(i.grossProfit)} disagrees with revenue - cost ${fmt(implied)}`;
    } else if (costCheck.status === 'failed' && extras.faceConfirmsCost) {
        // no GrossProfit tag, but the face statement shows File's revenue and cost lines as read (revision 16)
        costCheck.status = 'pass';
        costCheck.note = 'negative gross margin, as filed';
        costCheck.detail += '; the face statement shows these revenue and cost lines: negative gross margin, as filed';
    }
    out.push(costCheck);
    // revision 42 (owner, 2026-10-20; sec-tags.js SCALE): total assets below a thousandth of revenue: the balance sheet and the
    // income statement are tagged at different scales (Hill-Rom FY2021: total assets 4,999 against revenue of $3.0B)
    if (isNum(b.totalAssets) && isNum(i.revenue) && i.revenue > 0) out.push({ check: 'identity', name: 'the balance sheet and income statement are tagged at different scales', field: 'balance.totalAssets',
        ...(() => {
            // a filing reviewed as printed (data-exceptions.js FILING_READINGS asPrinted): the figures are what the 10-K prints
            const r = FILING_READINGS[st.period?.accession];
            const asPrinted = scaleMismatch(st) && r?.kind === 'asPrinted';
            return { status: scaleMismatch(st) && !asPrinted ? 'failed' : 'pass', ...(asPrinted ? { note: r.label } : {}),
                detail: `total assets ${fmt(b.totalAssets)} against revenue ${fmt(i.revenue)} (below ${SCALE.mismatchBelow} x revenue fails)${asPrinted ? `; reviewed record ${r.reviewed}: ${r.evidence}` : ''}` };
        })() });
    // revision 101 (owner, 2026-10-25; scoring-engine/leases.js LEASE_PLAUSIBILITY): a lease liability above total assets is
    // tagged at a different scale (BWX Technologies FY2023-2024: $20.2B against total assets of about $3B); not read as debt
    if (isNum(b.operatingLeaseLiabilities) && b.operatingLeaseLiabilities > 0 && isNum(b.totalAssets) && b.totalAssets > 0) out.push({ check: 'identity', name: 'the lease liability is tagged at a different scale', field: 'balance.operatingLeaseLiabilities',
        status: leaseLiabilityImplausible(st) ? 'failed' : 'pass', detail: `operating lease liability ${fmt(b.operatingLeaseLiabilities)} against total assets ${fmt(b.totalAssets)} (above total assets fails; not counted as debt)` });
    // net income = pre-tax - tax (+ discontinued, + equity-method income where the pre-tax tag excludes it, - noncontrolling interest)
    if (isNum(i.incomeBeforeTax) && isNum(i.incomeTaxExpense) && isNum(i.netIncome)) {
        const preTaxExclEq = /MinorityInterestAndIncomeLossFromEquityMethodInvestments/.test(o['income.incomeBeforeTax'] || '');
        const disc = extras.IncomeLossFromDiscontinuedOperationsNetOfTax ?? extras.IncomeLossFromDiscontinuedOperationsNetOfTaxAttributableToReportingEntity ?? 0;
        let eqm = preTaxExclEq ? extras.IncomeLossFromEquityMethodInvestments || 0 : 0;
        const parentNi = /NetIncomeLoss/.test(o['income.netIncome'] || '');
        const nci = parentNi ? (extras.NetIncomeLossAttributableToNoncontrollingInterest
            ?? (isNum(extras.NetIncomeLossAttributableToNonredeemableNoncontrollingInterest) || isNum(extras.NetIncomeLossAttributableToRedeemableNoncontrollingInterest)
                ? (extras.NetIncomeLossAttributableToNonredeemableNoncontrollingInterest || 0) + (extras.NetIncomeLossAttributableToRedeemableNoncontrollingInterest || 0) : 0)) : 0;
        // some filers tag a pre-tax line that already includes equity-method income with the "before ... equity
        // method" element (CVX): try it both ways, noted
        let note = '';
        if (eqm && Math.abs(i.netIncome - (i.incomeBeforeTax - i.incomeTaxExpense + disc - nci)) < Math.abs(i.netIncome - (i.incomeBeforeTax - i.incomeTaxExpense + disc + eqm - nci))) {
            note = '; the pre-tax element excludes equity-method income by name, but the filed line already includes it'; eqm = 0;
        }
        const expected = i.incomeBeforeTax - i.incomeTaxExpense + disc + eqm - nci;
        const r = eq('net income = pre-tax - tax (+ discontinued, equity method, - NCI)', i.netIncome, expected,
            `net income vs pre-tax income - tax${disc ? ` + discontinued ${fmt(disc)}` : ''}${eqm ? ` + equity-method ${fmt(eqm)}` : ''}${nci ? ` - noncontrolling ${fmt(nci)}` : ''}${note}`,
            { tol: TOLERANCE });
        // measured against revenue for small net incomes: a 0.5% gap on a near-zero net income is noise
        if (r.status === 'failed' && isNum(i.revenue) && r.gap / Math.abs(i.revenue) <= TOLERANCE) { r.status = 'pass'; r.detail += ' (within 0.5% of revenue)'; }
        else if (r.status === 'failed') r.status = 'flagged';   // other below-the-line items (preferred dividends, extraordinary) are legitimate
        out.push(r);
    }
    // cash flow
    if (isNum(c.operatingCashFlow) && isNum(c.capitalExpenditure)) out.push(eq('FCF = OCF - capex', c.freeCashFlow, c.operatingCashFlow - Math.abs(c.capitalExpenditure), 'free cash flow vs operating cash flow - |capex|'));
    out.push(sign('capex stored as an outflow', c.capitalExpenditure, '<=0', 'capex'));
    out.push(sign('dividends stored as an outflow', c.netDividendsPaid, '<=0', 'dividends paid'));
    out.push(sign('D&A not negative', c.depreciationAndAmortization, '>=0', 'D&A'));
    out.push(sign('interest expense not negative', i.interestExpense, '>=0', 'interest expense'));
    out.push(sign('revenue positive', i.revenue, '>0', 'revenue'));
    for (const k of ['cashAndCashEquivalents', 'shortTermInvestments', 'netReceivables', 'inventory', 'totalCurrentAssets', 'accountPayables', 'totalCurrentLiabilities', 'shortTermDebt', 'longTermDebt', 'totalDebt']) {
        out.push(sign(`${k} not negative`, b[k], '>=0', k));
    }
    return out;
}

// ---- 3. context ----
// cover: parseCover(R1) of the period's filing. submissions: the filer's submissions JSON. cutoff: the date the
// statements were built (facts filed later are not theirs).
export function context(st, { gaap, submissions, cover, cutoff = '9999-12-31', fresh = null }) {
    const out = [];
    const p = st.period || {};
    const push = (name, status, detail, field) => out.push({ check: 'context', name, status, detail, ...(field ? { field } : {}) });
    // the filing
    const recent = submissions?.filings?.recent;
    const col = (name, k) => (Array.isArray(recent?.[name]) ? recent[name][k] : undefined);
    const filings = Array.isArray(recent?.accessionNumber) ? recent.accessionNumber.map((a, k) => ({ accn: a, form: col('form', k), filed: col('filingDate', k), reportDate: col('reportDate', k) })) : [];
    const own = filings.find((f) => f.accn === p.accession);
    if (!own) push('filing in the submissions list', 'flagged', `${p.accession} not in the recent submissions list (older filings page not read)`);
    else {
        push('form', ANNUAL.has(own.form) && own.form === p.form ? 'pass' : 'failed', `File: ${p.form}; EDGAR: ${own.form}`);
        if (own.reportDate) push('period end = report date', own.reportDate === p.end ? 'pass' : 'failed', `File: ${p.end}; EDGAR report date: ${own.reportDate}`);
    }
    const annual = filings.filter((f) => ANNUAL.has(f.form) && f.filed <= cutoff).sort((a, b) => (a.filed < b.filed ? 1 : -1));
    if (annual.length && annual[0].filed) push('latest annual filing', annual[0].accn === p.accession || (annual[0].reportDate === p.end) ? 'pass' : 'failed',
        `File: ${p.accession} (${p.end}); latest 10-K / 10-K/A filed by ${cutoff}: ${annual[0].accn} (${annual[0].form}, ${annual[0].reportDate}, filed ${annual[0].filed})`);
    const amendments = filings.filter((f) => f.form === '10-K/A' && f.reportDate === p.end);
    if (amendments.length) push('amendments for the period', 'flagged', `10-K/A for this period: ${amendments.map((a) => `${a.accn} filed ${a.filed}`).join(', ')}; each figure uses the latest filed fact (checked per field below)`);
    const newer = filings.filter((f) => ANNUAL.has(f.form) && f.filed > cutoff && f.reportDate > p.end);
    if (newer.length) push('newer 10-K since these statements', 'flagged', `${newer[0].form} for ${newer[0].reportDate} filed ${newer[0].filed} (${newer[0].accn}); a fresh lookup scores that year`);
    // the cover page (dei)
    if (cover) {
        const dpe = cover.DocumentPeriodEndDate ? cover.DocumentPeriodEndDate.replace(/\s+/g, ' ') : null;
        const dpeIso = dpe ? (dpe.match(/\d{4}-\d{2}-\d{2}/)?.[0] || isoFromText(dpe)) : null;
        push('cover: document type', cover.DocumentType && cover.DocumentType.startsWith('10-K') ? 'pass' : 'failed', `cover DocumentType ${cover.DocumentType ?? 'blank'}`);
        // the cover's period end can be a nominal date (e.g. "Dec. 31" for a 52/53-week year ending Jan. 1); within 7 days passes, noted
        if (dpeIso) {
            const d = Math.abs(days(dpeIso, p.end));
            push('cover: period end', d === 0 ? 'pass' : d <= 7 ? 'flagged' : 'failed', `cover DocumentPeriodEndDate ${dpeIso}; File ${p.end}${d && d <= 7 ? ' (a 52/53-week year: the cover states a nominal date)' : ''}`);
        } else push('cover: period end', 'flagged', 'cover DocumentPeriodEndDate not read');
        const fy = cover.DocumentFiscalYearFocus;
        push('cover: fiscal year', fy && String(fy) === String(p.fiscalYear) ? 'pass' : 'flagged', `cover DocumentFiscalYearFocus ${fy ?? 'blank'}; File FY${p.fiscalYear}`);
        push('cover: fiscal period', !cover.DocumentFiscalPeriodFocus || cover.DocumentFiscalPeriodFocus === 'FY' ? 'pass' : 'failed', `cover DocumentFiscalPeriodFocus ${cover.DocumentFiscalPeriodFocus ?? 'blank'}`);
    } else push('cover page', 'flagged', 'cover page (R1) not read');
    push('currency', st.currency === 'USD' ? 'pass' : 'failed', `currency ${st.currency}; every fact read from units.USD`);
    push('consolidated', 'pass', 'companyfacts holds only non-dimensional (consolidated) facts; the as-presented check reads consolidated columns and flags breakdown-only matches');
    // per field: period type, period, form, latest filed
    for (const path of FIELDS) {
        const v = get(st, path);
        if (!isNum(v)) continue;
        const o = parseOrigin(st.sources?.origin?.[path]);
        if (!['tag', 'sum'].includes(o.type)) continue;
        const kind = kindOf(path);
        const problems = [], notes = [];
        for (const t of o.tags) {
            const { winner, all, otherKind } = factsAt(gaap, t, kind, p.end, cutoff);
            if (!winner) { problems.push(`${t}: no ${kind === 'D' ? '350-380-day duration' : 'instant'} fact at ${p.end} in a 10-K${otherKind.length ? ` (only ${otherKind.length} fact(s) of another period type)` : ''}`); continue; }
            if (winner.accn !== p.accession) {
                const w = filings.find((f) => f.accn === winner.accn);
                if (winner.form === '10-K/A' || (w && w.form === '10-K/A')) notes.push(`${t} from the amendment ${winner.accn} (filed ${winner.filed})`);
                else notes.push(`${t} from ${winner.accn} (${winner.form}, filed ${winner.filed}), not the period's own filing`);
            }
            const vals = [...new Set(all.map((f) => f.val))];
            if (vals.length > 1) notes.push(`${t} has ${vals.length} values for the period (${all.map((f) => `${fmt(f.val)} in ${f.accn} filed ${f.filed}`).join('; ')}); the latest filed (${fmt(winner.val)}) is used`);
            // a balance sheet tagged in other units (FILING_READINGS balanceScale): the fact is read x the reviewed factor
            const fr = FILING_READINGS[p.accession], f = fr?.kind === 'balanceScale' && path.startsWith('balance.') ? fr.factor : 1;
            if (o.type === 'tag' && Math.abs(Math.abs(winner.val * f) - Math.abs(v)) > 0.5 * f) problems.push(`${t}: File ${fmt(v)} vs the latest filed fact ${fmt(winner.val)}${f !== 1 ? ` x ${f}` : ''}`);
        }
        if (problems.length) push('fact: period type, form, latest filed', 'failed', problems.join('; '), path);
        else if (notes.length) push('fact: period type, form, latest filed', 'flagged', notes.join('; '), path);
        else push('fact: period type, form, latest filed', 'pass', `${o.tags.join(' + ')}: ${kind === 'D' ? 'full-year duration' : 'instant'} at ${p.end}, USD, ${p.form} ${p.accession}`, path);
    }
    // the statements used vs a fresh build from today's companyfacts (snapshot tickers)
    if (fresh) {
        if (fresh.error) push('snapshot vs fresh build', 'flagged', `fresh build failed: ${fresh.error}`);
        else if (fresh.period?.accession !== p.accession) push('snapshot vs fresh build', 'flagged', `a fresh build reads ${fresh.period?.form} ${fresh.period?.accession} (${fresh.period?.end}); the snapshot has ${p.accession} (${p.end})`);
        else {
            const diffs = FIELDS.filter((f) => { const a = get(st, f), b = get(fresh, f); return (isNum(a) || isNum(b)) && a !== b; });
            push('snapshot vs fresh build', diffs.length ? 'failed' : 'pass', diffs.length ? `same filing, different values: ${diffs.map((f) => `${f} ${fmt(get(st, f))} vs ${fmt(get(fresh, f))}`).join('; ')}` : 'same filing, every field identical');
        }
    }
    return out;
}
function isoFromText(t) {
    const m = String(t).match(/([A-Z][a-z]{2,3})\.?\s+(\d{1,2}),\s+(\d{4})/);
    if (!m) return null;
    const mo = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 }[m[1].toLowerCase()];
    return mo ? `${m[3]}-${String(mo).padStart(2, '0')}-${String(m[2]).padStart(2, '0')}` : null;
}

// ---- 4. cross-source (FMP) ----
// fmp: { income, balance, cashFlow } of FMP's annual statements (same field names). Only when FMP's period end
// equals the filing's. A gap over 2% is classified:
//   definition - File's figure is the filing's own line (as-presented pass) or File's stamped rule
//                (derived / approximate / exception), or FMP's figure is another tag of the same filing
//                (named), or FMP adds operating leases to debt
//   error?     - suspected error: neither figure traces to the filing
export function crossSource(st, fmp, { gaap, presented = {}, cutoff, faceRows = [] } = {}) {
    if (!fmp) return [{ check: 'cross-source', status: 'n/a', detail: 'no cached FMP figures' }];
    const fmpEnd = fmp.balance?.date || fmp.income?.date;
    if (fmpEnd !== st.period.end) return [{ check: 'cross-source', status: 'n/a', detail: `FMP's statements are for ${fmpEnd}, the filing for ${st.period.end}: not compared` }];
    const out = [];
    const end = st.period.end;
    const lease = ['OperatingLeaseLiabilityCurrent', 'OperatingLeaseLiabilityNoncurrent', 'OperatingLeaseLiability'].reduce((m, t) => ({ ...m, [t]: factValue(gaap, t, 'I', end, cutoff) }), {});
    for (const path of FIELDS) {
        const [s, k] = path.split('.');
        const a = get(st, path), f = fmp[s]?.[k];
        const base = { check: 'cross-source', field: path, file: a, fmp: f };
        if (!isNum(a) && !isNum(f)) continue;
        if (!isNum(a)) { out.push({ ...base, status: isNum(f) && f !== 0 ? 'flagged' : 'n/a', class: 'coverage', detail: `File blank (${parseOrigin(st.sources?.origin?.[path]).how || 'no line'}); FMP ${fmt(f)}` }); continue; }
        if (!isNum(f)) { out.push({ ...base, status: 'flagged', class: 'coverage', detail: `FMP blank; File ${fmt(a)}` }); continue; }
        const gap = Math.abs(Math.abs(a) - Math.abs(f)), rel = gap / Math.max(Math.abs(a), Math.abs(f), 1);
        if (rel <= FMP_GAP) { out.push({ ...base, status: 'pass', rel, detail: `within 2% (${(rel * 100).toFixed(2)}%)` }); continue; }
        const why = [];
        const stamp = st.sources?.fields?.[path];
        const o = parseOrigin(st.sources?.origin?.[path]);
        const pres = presented[path];
        const flag = (cls, text) => out.push({ ...base, status: 'flagged', rel, class: cls, detail: `File ${fmt(a)} vs FMP ${fmt(f)} (${(rel * 100).toFixed(1)}%): ${text}` });
        if (f === 0) { flag('coverage', 'FMP reports 0'); continue; }
        if (stamp) { flag('definition', `File's stamped rule: ${stamp}`); continue; }
        // a total File computes (total debt, FCF, cash + STI, gross profit = revenue - cost): the gap is its parts'
        if (o.type === 'derived') { flag('follows parts', `File computes it (${o.how}); the gap follows its parts`); continue; }
        if (/finance-lease/.test(o.how)) { flag('definition', `File adds finance-lease liabilities (${o.how}); FMP ${fmpLine(faceRows, f) || 'does not'}. Check the lease note that they are not already inside the face's debt line`); continue; }
        // FMP's figure on a face line while File's is only in a note or nowhere: File reads a narrower line (or a
        // wider sum) than the face shows. The face is the stronger evidence: a suspected File error unless File's
        // rule chose it on purpose (stated in the detail for review)
        const onFace = fmpLine(faceRows, f);
        if (onFace && !(pres?.status === 'pass' && pres.where === 'face')) {
            // recorded rules: trade payables over a payables-and-accrued line (D7, sec-tags.js)
            const recorded = path === 'balance.accountPayables' && /AccountsPayableAndAccruedLiabilities/.test(onFace) && /tag AccountsPayable(Trade)?Current/.test(o.how)
                ? ` File's rule (D7, 2026-10-14): trade payables, not payables and accrued liabilities.` : '';
            const rule = recorded || (/largest|sum of/.test(o.how) ? ` File's rule: ${o.how}.` : '');
            flag(rule ? 'definition' : 'error?', `FMP's figure is the face statement's line ${onFace}; File's ${pres?.status === 'pass' ? `is the note line "${pres.line}" (${o.tags.join(' + ')})` : `(${o.how}) is not on a face line`}.${rule}${rule ? '' : ' Suspected File error: check the 10-K'}`);
            continue;
        }
        if (pres?.status === 'pass') why.push(`File's figure is on the filing's ${pres.where === 'face' ? 'face statement' : 'note'} line "${pres.line}"`);
        if (/Debt$/.test(k)) {
            const ol = k === 'shortTermDebt' ? lease.OperatingLeaseLiabilityCurrent : k === 'longTermDebt' ? lease.OperatingLeaseLiabilityNoncurrent
                : (lease.OperatingLeaseLiability ?? ((lease.OperatingLeaseLiabilityCurrent || 0) + (lease.OperatingLeaseLiabilityNoncurrent || 0)));
            if (isNum(ol) && ol > 0 && Math.abs(Math.abs(f) - Math.abs(a) - ol) <= FMP_GAP * Math.abs(f)) why.push(`FMP adds operating-lease liabilities (${fmt(ol)}); File excludes them by definition`);
        }
        const other = otherTagsWithValue(gaap, f, kindOf(path), end, cutoff);
        if (other.length) why.push(`FMP's figure equals ${other.slice(0, 3).join(' / ')} in the same filing`);
        const cls = why.length ? 'definition' : 'error?';
        out.push({ ...base, status: 'flagged', rel, class: cls, detail: `File ${fmt(a)} vs FMP ${fmt(f)} (${(rel * 100).toFixed(1)}%)${why.length ? `: ${why.join('; ')}` : ': neither figure traced to the filing; suspected error, check the 10-K'}` });
    }
    return out;
}
// A face line (consolidated, non-zero, not a per-share amount or share count) showing value v, as text.
function fmpLine(faceRows, v) {
    const r = faceRows.find((x) => !x.dimensional && x.value !== 0 && !/PerShare|Shares|Share[A-Z]?$/.test(x.element || '') && Math.abs(Math.abs(x.value) - Math.abs(v)) <= Math.max(1.01 * x.scale, 5e-4 * Math.abs(v)));
    return r ? `"${r.label}" (${r.element}, ${r.page})` : null;
}
export function otherTagsWithValue(gaap, value, kind, end, cutoff) {
    if (!isNum(value) || value === 0) return [];
    const out = [];
    for (const t of Object.keys(gaap || {})) {
        const v = factValue(gaap, t, kind, end, cutoff);
        if (isNum(v) && Math.abs(Math.abs(v) - Math.abs(value)) <= 0.001 * Math.abs(value)) out.push(t);
    }
    return out;
}

// ---- 1b. as presented, complete: does the face show MORE than File reads? ----
// The as-presented check proves File's figure is a real line; it cannot see a second line File left out (CAT:
// "Short-term borrowings" 5,514 read, "Long-term debt due within one year" 7,085 and 35 not, shown per segment
// with no consolidated fact in companyfacts). This sums the face lines of the same kind in the right section of
// the face statement and flags when they exceed File's figure. Flagged, never failed: a face line can repeat a
// total, and File's definitions exclude some lines on purpose (operating leases, long-term receivables).
const SECTION = { currentAssets: 'AssetsCurrent', currentLiabilities: 'LiabilitiesCurrent' };
export const COMPLETENESS = {
    'balance.shortTermDebt': { statement: 'I', section: 'currentLiabilities',
        line: /short-term (debt|borrowings)|current (portion|maturities)|due within one year|commercial paper|notes payable|loans payable|bank (loans|borrowings)|current debt|debt.*current|finance lease|\bterm debt\b|^debt$|borrowings/i,
        not: /operating lease|interest|accrued|accounts payable|deferred/i },
    'balance.netReceivables': { statement: 'I', section: 'currentAssets', line: /receivable|unbilled|accrued revenue/i, not: /tax|income taxes|noncurrent|long-term/i },
    'balance.shortTermInvestments': { statement: 'I', section: 'currentAssets', line: /short-term investments|marketable securities|time deposits|investments.*current|held-to-maturity|available-for-sale/i, not: /restricted|equity method/i },
    'cashFlow.depreciationAndAmortization': { statement: 'CF', line: /depreciation|amortization|depletion/i,
        not: /lease|right-of-use|financing|debt|discount|premium|deferred (financing|charges|revenue)|stock|share|compensation|issuance|gain|loss|impairment|accretion of|investment|cloud computing|contract costs|in-the-money|step-up/i },
    'income.interestExpense': { statement: 'IS', line: /interest expense|interest on (long-term )?debt|interest charges/i, not: /income|net of|capitalized|interest and other|other income|extinguishment/i }
};
export const statementOf = (name) => (/balance sheet|financial position|financial condition|statement of condition/i.test(name) ? 'I'
    : /cash flow/i.test(name) ? 'CF' : /comprehensive|equity|stockholders|shareholders/i.test(name) ? 'other' : 'IS');
// gaap (optional): for short-term debt, the separately tagged current finance-lease liability File adds on purpose
// (usually printed in a note, not as a face debt line), so only the excess beyond it counts as "more than the face".
export function faceCompleteness(st, faceReports, end, gaap = null) {
    const out = [];
    for (const [path, rule] of Object.entries(COMPLETENESS)) {
        const v = get(st, path);
        const base = { check: 'complete', field: path, value: v };
        const reports = faceReports.filter((r) => statementOf(r.name) === rule.statement);
        if (!reports.length) { out.push({ ...base, status: 'n/a', detail: 'no such face statement' }); continue; }
        const lines = [];
        for (const r of reports) {
            const col = columnFor(r.parsed, end, { duration: rule.statement !== 'I' });
            if (col < 0) continue;
            let rows = r.parsed.rows;
            if (rule.section) {
                const all = rows;
                const totalIdx = rows.findIndex((x) => x.element === SECTION[rule.section] && x.prefix === 'us-gaap');
                if (totalIdx < 0) continue;   // unclassified balance sheet: no current section to read
                const startIdx = rule.section === 'currentLiabilities' ? Math.max(0, rows.findIndex((x) => x.element === 'Assets' && x.prefix === 'us-gaap')) : 0;
                rows = rows.slice(startIdx, totalIdx);
                // a heading in the section with no consolidated amount, whose lines appear only further down per
                // segment (CAT: "Long-term debt due within one year:" in the consolidated section; 35 and 7,085
                // in the Machinery and Financial Products blocks): those lines count, labelled "per segment"
                for (const h of rows.filter((x) => /Abstract$/.test(x.element || '') && rule.line.test(x.label) && !(rule.not && rule.not.test(x.label)))) {
                    const name = h.label.replace(/:\s*$/, '').trim().toLowerCase();
                    const inSection = rows.some((x) => x !== h && x.label.trim().toLowerCase() === name && typeof x.values[col] === 'number' && x.values[col] !== 0);
                    if (inSection) continue;
                    const outside = all.filter((x, i) => (i < startIdx || i >= totalIdx) && !/Abstract$/.test(x.element || '') && x.label.trim().toLowerCase() === name && typeof x.values[col] === 'number' && x.values[col] !== 0);
                    for (const x of outside) lines.push({ label: `${x.label} (per segment)`, element: x.element, value: Math.abs(x.values[col]), page: r.name, segment: true });
                }
            }
            for (const x of rows) {
                const val = x.values[col];
                if (typeof val !== 'number' || val === 0 || x.dimensional) continue;
                if (!rule.line.test(x.label) || (rule.not && rule.not.test(x.label))) continue;
                if (/Abstract$/.test(x.element || '') || /^total\b/i.test(x.label)) continue;
                lines.push({ label: x.label, element: x.element, value: Math.abs(val), page: r.name });
            }
        }
        // File reads MORE than the face shows (short-term debt): debt the balance sheet classifies elsewhere (MCD: 1,523 of
        // borrowings classified inside long-term debt, backed by a long-term credit line), counted twice
        const leaseAllowance = path === 'balance.shortTermDebt' && gaap ? Math.max(0, factValue(gaap, 'FinanceLeaseLiabilityCurrent', 'I', end) || 0) : 0;
        const faceSum0 = lines.reduce((a, l) => a + l.value, 0);
        if (path === 'balance.shortTermDebt' && isNum(v) && v - leaseAllowance > faceSum0 * (1 + TOLERANCE) + 0.5e6 && reports.some((r) => r.parsed.rows.some((x) => x.element === 'LiabilitiesCurrent'))) {
            // the filer's own totals decide: a debt total equal to its noncurrent part means the current portion is
            // inside the noncurrent line (MCD: LongTermDebt 39,973 = LongTermDebtNoncurrent); a total that exceeds it
            // means the current portion is separate, just in another current line (GOOGL, SM)
            const pairs = [['LongTermDebt', 'LongTermDebtNoncurrent'], ['SeniorNotes', 'SeniorLongTermNotes'], ['LongTermDebtAndCapitalLeaseObligationsIncludingCurrentMaturities', 'LongTermDebtAndCapitalLeaseObligations']];
            const ev = gaap ? pairs.map(([t, n]) => [t, n, factValue(gaap, t, 'I', end), factValue(gaap, n, 'I', end)]).find(([, , a, b]) => isNum(a) && isNum(b)) : null;
            // File's recorded rule (D8): debt the filer classifies inside long-term debt but due within a year stays in
            // short-term debt and is taken out of long-term debt, so it counts once
            if (/inside the filer's long-term debt line/.test(String(st.sources?.origin?.[path] || ''))) {
                out.push({ ...base, status: 'pass', faceSum: faceSum0, detail: `File's rule (D8): ${fmt(v - leaseAllowance - faceSum0)} the filer classifies inside long-term debt falls due within a year; counted once, as short-term debt (taken out of long-term debt)` });
                continue;
            }
            if (ev && Math.abs(ev[2] - ev[3]) > TOLERANCE * Math.abs(ev[2])) {
                out.push({ ...base, status: 'pass', faceSum: faceSum0, detail: `the current portion is not a face debt line but is separate from the noncurrent debt (${ev[0]} ${fmt(ev[2])} > ${ev[1]} ${fmt(ev[3])}): another current line holds it` });
                continue;
            }
            out.push({ ...base, status: 'flagged', faceSum: faceSum0, gap: faceSum0 - v, ...(ev ? { evidence: `${ev[0]} ${fmt(ev[2])} = ${ev[1]} ${fmt(ev[3])}` } : {}),
                detail: `File reads ${fmt(v)} but the face's current liabilities show ${lines.length ? `${fmt(faceSum0)} of debt lines (${lines.map((l) => `"${l.label}" ${fmt(l.value)}`).join(' + ')})` : 'no debt line'}${leaseAllowance ? ` (current finance-lease liability ${fmt(leaseAllowance)} allowed for)` : ''}: ${fmt(v - leaseAllowance - faceSum0)} ${ev ? `is inside the noncurrent debt (${ev[0]} ${fmt(ev[2])} = ${ev[1]} ${fmt(ev[3])}), counted twice` : 'may be debt the balance sheet classifies elsewhere (no total to confirm)'}` });
            continue;
        }
        if (!lines.length) { out.push({ ...base, status: 'n/a', detail: 'no line of this kind on the face statement' }); continue; }
        // a line repeated (the same element and value on two statements) counts once
        const seen = new Set();
        const uniq = lines.filter((l, i) => { const k = l.segment ? `seg${i}` : `${l.element}|${l.value}|${l.label}`; if (seen.has(k)) return false; seen.add(k); return true; });
        const sum = uniq.reduce((a, l) => a + l.value, 0);
        const mine = Math.abs(isNum(v) ? v : 0);
        const list = uniq.map((l) => `"${l.label}" ${fmt(l.value)}`).join(' + ');
        if (sum > mine * (1 + TOLERANCE) + 0.5e6) {
            out.push({ ...base, status: 'flagged', faceSum: sum, gap: sum - mine,
                detail: `the face shows ${fmt(sum)} on ${uniq.length} line(s) (${list}); File reads ${isNum(v) ? fmt(v) : 'blank'}: ${fmt(sum - mine)} on the face is not in File's figure` });
        } else out.push({ ...base, status: 'pass', faceSum: sum, detail: `face lines ${list} = ${fmt(sum)}; File ${fmt(v)}` });
    }
    return out;
}

// Split capex (2026-10-15, after NEE): capex blank while the cash-flow statement prints two or more investing lines
// with capital-spending labels. Report only, so split capex is found without a per-company search; a fix goes
// through a reviewed data-exceptions row (FACE_LINES) with sign-off. `rows`: the cash-flow statement's lines in printed
// order ({ label, value, element?, prefix?, dimensional? }). Investing lines: after the operating total and before the
// investing total when the statement prints them, else the whole statement outside financing.
export const CAPEX_LABEL = /capital expenditure|capital spending|capital investment|construction expenditure|purchases? of (property|plant|equipment|fixed assets|productive assets)|additions? (to|of) (property|plant|utility plant|equipment|fixed assets)|property,? plant|plant and equipment|property and equipment|independent power|generation (assets|investments)|nuclear fuel|flight equipment|oil and gas propert|development (costs|expenditures)|acquisitions? of (property|equipment)/i;
const CAPEX_NOT = /proceeds|sale|sold|disposal|software|business(es)?\b|acquired|accrued|included|non-?cash|depreciation|amortization|impairment|capitalized interest/i;
export function splitCapex(st, rows) {
    const base = { check: 'split capex', field: 'cashFlow.capitalExpenditure' };
    if (!Array.isArray(rows) || !rows.length) return { ...base, status: 'n/a', detail: 'no cash-flow statement' };
    const lab = (r) => String(r.label || '').trim();
    const opEnd = rows.findIndex((r) => /net cash.*operating/i.test(lab(r)));
    const invEnd = rows.findIndex((r, i) => i > opEnd && /net cash.*investing/i.test(lab(r)));
    const finStart = rows.findIndex((r, i) => i > opEnd && /financing/i.test(lab(r)));
    const section = invEnd >= 0 ? rows.slice(opEnd + 1, invEnd) : rows.slice(opEnd + 1, finStart > 0 ? finStart : rows.length);
    const seen = new Set();
    const lines = section.filter((r) => typeof r.value === 'number' && r.value !== 0 && !r.dimensional && CAPEX_LABEL.test(lab(r)) && !CAPEX_NOT.test(lab(r)) && !/^total\b/i.test(lab(r)))
        .filter((r) => { const k = lab(r).toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; })
        .map((r) => ({ label: lab(r), value: r.value, tag: r.prefix && r.element ? `${r.prefix}:${r.element}` : r.element || null }));
    const blank = !(typeof st?.cashFlow?.capitalExpenditure === 'number' && Number.isFinite(st.cashFlow.capitalExpenditure));
    if (blank && lines.length >= 2) return { ...base, status: 'flagged', lines, detail: `capex blank; ${lines.length} investing lines with capital-spending labels: ${lines.map((l) => `"${l.label}" ${fmtM(l.value)}${l.tag ? ` (${l.tag})` : ''}`).join(' + ')}; candidate for a reviewed FACE_LINES row` };
    return { ...base, status: 'pass', lines, detail: blank ? `capex blank; ${lines.length} capital-spending line(s)` : 'capex read' };
}
