// SEC EDGAR adapter: companyfacts (+ submissions) JSON -> canonical statements (statements/canonical.js).
// Pure: no network, no clock except the fetchedAt passed in. Annual statements of the latest 10-K.
//
// Annual-period selection:
//   - Only forms 10-K and 10-K/A (a filer with only 20-F / 40-F / IFRS facts is refused as a foreign filer).
//   - Fiscal-year end = the latest balance-sheet date (Assets) reported in the most recently filed 10-K.
//   - Duration facts: a period of 350-380 days ending on that date (52/53-week years included).
//     Instant facts: dated on that date.
//   - Duplicates / restatements: among facts for that exact period, the most recently filed wins
//     (a 10-K/A restating the year beats the original 10-K). The `fy` field is not used to pick the
//     period: it is the filing's fiscal year, not the fact's.
//   - USD only: a value in another unit is not read; a filer with no USD facts is refused (non-usd).
import { NEW_RATIO_LINES } from './sec-tags.js';
import { TAGS, DA, CAPEX, RECEIVABLES, DEBT, LIABILITIES, OPERATING_INCOME_FALLBACK, INVENTORY_PARTS, INTEREST_FINANCE_LEASE, NO_BORROWINGS, NET_INTEREST, INTEREST_INCOME, FACE_FALLBACK, OPERATING_FROM_GROSS_PROFIT, PRETAX_FACE_ONLY, INTEREST_PAID, INTEREST_INCURRED, BANK, ALL_LIABILITIES_CURRENT, EXTRA_LINES, SCALE, scaleMismatch, airTrafficLine } from './sec-tags.js';
import { identities } from './verify/checks.js';
import { NoStatementsError, assertScorable, PRIOR_FIELDS, LINES_VERSION } from './canonical.js';
import { classifyFromSic } from './sic.js';
import { subsectorOf, industryOf } from '../scoring-engine/classification.js';
import { LINE_RULES, bankTest } from './lineRules.js';
import { dataChecks } from './verify/runtime.js';
import { tidyName } from '../src/lib/companyName.js';
import { applyFaceRoles } from './faceRoles.js';

// the year-two row of the debt maturity table, and its common variants
const YEAR_TWO_MATURITIES = ['LongTermDebtMaturitiesRepaymentsOfPrincipalInYearTwo', 'LongTermDebtMaturitiesRepaymentsOfPrincipalInRollingYearTwo', 'LongTermDebtAndCapitalLeaseObligationsMaturitiesRepaymentsOfPrincipalInYearTwo'];
import { CLASSIFICATION, CLASSIFICATION_REASON, EXCEPTIONS_REVIEWED, COST_NOT_COMPARABLE, INVENTORY_COMPANY_TAG, ADDED_LINES, FACE_LINES, INDUSTRY_REVIEWED, INDUSTRY_REVIEWED_BY_CIK, FILING_READINGS, CAPTIVE_FINANCE, REVIEWED_REFUSALS_BY_CIK } from './data-exceptions.js';
import { industrialDebt, industrialInterest, memberLinesFromFace, interestLinesFromFace } from './captiveFinance.js';

const ANNUAL = new Set(['10-K', '10-K/A']);
const COST_VS_GROSS_PROFIT_TOLERANCE = 0.005;   // D6: the identity tolerance of the data-verification harness
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const days = (a, b) => (Date.parse(b) - Date.parse(a)) / 86400000;

function usd(facts, tag) { return facts?.[tag]?.units?.USD || []; }

function latestAnnual(gaap) {
    let best = null;
    for (const f of usd(gaap, 'Assets')) {
        if (!ANNUAL.has(f.form)) continue;
        if (!best || f.filed > best.filed || (f.filed === best.filed && f.end > best.end)) best = f;
    }
    if (!best) return null;
    // the latest balance-sheet date in that filing
    const end = usd(gaap, 'Assets').filter((f) => f.accn === best.accn).reduce((m, f) => (f.end > m ? f.end : m), best.end);
    return { end, accn: best.accn, filed: best.filed, form: best.form, fy: best.fy };
}

// The fact for `tag` covering the fiscal year ending `end` (latest filed wins), or null.
function factFor(gaap, tag, kind, end) {
    let win = null;
    for (const f of usd(gaap, tag)) {
        if (f.end !== end || !ANNUAL.has(f.form)) continue;
        if (kind === 'D') { if (!f.start) continue; const d = days(f.start, f.end); if (d < 350 || d > 380) continue; }
        else if (f.start) continue;
        if (!win || f.filed > win.filed || (f.filed === win.filed && f.accn > win.accn)) win = f;
    }
    return win;
}

// Reviewed override for the calibration tickers (data-exceptions.js), else the provisional SIC mapping. Revision 47
// (owner, 2026-10-22; the Keen Consolidated Master's codes, scoring-engine/classification.js): every profile carries its
// sub-sector from the SIC code (null when the code is not listed); a code-classified company's band group comes from the
// code file (industryOf), the sector / industry strings stay for display and for the reviewed rows, which win.
export function classify(ticker, sic, cik = null) {
    const subsector = subsectorOf({ sic });
    const o = ticker ? CLASSIFICATION[String(ticker).toUpperCase()] : null;
    if (o) return { sector: o.sector, industry: o.industry, classification: { source: 'override', label: o.reason ?? `${CLASSIFICATION_REASON}, reviewed ${EXCEPTIONS_REVIEWED}`, sic: sic ? Number(sic) : null }, subsector };
    // revision 100 (owner, 2026-10-25): a reviewed refusal reads the filer as a refused code (Apollo Infrastructure Co: a
    // holding company under SIC 4900); refusalOf then refuses it with that sub-sector's reason
    const x = cik ? REVIEWED_REFUSALS_BY_CIK[String(cik).padStart(10, '0')] : null;
    if (x) {
        const s = subsectorOf({ sic: x.asSic });
        return { ...classifyFromSic(sic), classification: { source: 'reviewed refusal', label: `reviewed: ${s.name} (${s.id}, as SIC ${x.asSic}; filed under SIC ${Number(sic)}) (${x.evidence}; reviewed ${x.reviewed})`, sic: sic ? Number(sic) : null }, subsector: { ...s, code: `reviewed, as SIC ${x.asSic}`, asSic: x.asSic } };
    }
    // a ticker's row, else the CIK's (revision 48: co-registrants and filers without a ticker)
    const r = (ticker ? INDUSTRY_REVIEWED[String(ticker).toUpperCase()] : null) ?? (cik ? INDUSTRY_REVIEWED_BY_CIK[String(cik).padStart(10, '0')] : null) ?? null;
    // a reviewed code (revision 47, owner 2026-10-22: CBRE, TPL): the sub-sector and step-1 band group of that code
    if (r?.asSic) {
        const s = subsectorOf({ sic: r.asSic });
        return { sector: r.sector, industry: r.industry, classification: { source: 'reviewed', label: `reviewed industry: ${s.name} (${s.id}, as SIC ${r.asSic}; filed under SIC ${Number(sic)}) (${r.evidence}; reviewed ${r.reviewed})`, sic: sic ? Number(sic) : null }, subsector: { ...s, code: `reviewed, as SIC ${r.asSic}`, asSic: r.asSic } };
    }
    if (r) return { sector: r.sector, industry: r.industry, classification: { source: 'reviewed', label: `reviewed industry: ${r.group} (${r.evidence}; reviewed ${r.reviewed})`, sic: sic ? Number(sic) : null, ...(r.interim ? { interim: { industry: r.interim, note: 'interim; no bands yet for this industry' } } : {}) }, subsector };
    const c = classifyFromSic(sic);
    return { ...c, classification: { ...c.classification, label: subsector ? `${subsector.name} (${subsector.id}, ${subsector.code})` : c.classification.label }, subsector };
}

// Revision 47: why a company is not scored by its classification (owner, 2026-10-22: the Master's exclusions X1-X8, S3,
// and managed care H4, "not scored for now"); null when it is scored. A reviewed classification wins, except managed care.
export const CLASSIFICATION_NEEDED = 'classification needed';
export function refusalOf(profile) {
    const p = profile || {};
    const reviewed = p.classification?.source === 'override' || p.classification?.source === 'reviewed';
    if (p.subsector?.id === 'H4' || (reviewed && detectManagedCare(p))) return { code: 'not-covered', reason: 'not scored for now', what: 'managed care' };
    if (reviewed) return null;
    const s = p.subsector;
    if (!s) return { code: 'classification-needed', reason: CLASSIFICATION_NEEDED, what: p.sic ? `SIC ${Number(p.sic)} is not in Keen's industry codes` : 'no SIC code' };
    if (s.status !== 'refused') return null;
    if (s.reason === CLASSIFICATION_NEEDED) return { code: 'classification-needed', reason: CLASSIFICATION_NEEDED, what: `${s.name}, ${s.code}` };
    return { code: 'not-covered', reason: s.reason, what: `${s.name}, ${s.code}` };
}
const detectManagedCare = (p) => industryOf({ sector: p.sector, industry: p.industry }) === 'Healthcare_ManagedCare';

// faceTags (optional, revision 15, D9): the us-gaap elements on the filing's face statements, { I: [...], D: [...] }
// (sec-fetch.js faceTagsOf). When the tag a rule reads is not on the face and another candidate for the same line is,
// within 1%, the face's tag wins (JNJ: the face's ShortTermBorrowings 8,495, not DebtCurrent 8,500 from a note).
// The latest annual period in the facts (the filing the statements would come from), or null: lets the fetcher read
// that filing's face statements when a required line sits under a company tag (TG: revenue as tg:GrossSales)
export function annualPeriodOf(companyfacts) { const g = companyfacts?.facts?.['us-gaap']; return g ? latestAnnual(g) : null; }
export const FACE_PREFERENCE_TOLERANCE = 0.01;
export function fromCompanyFacts(companyfacts, { submissions = null, ticker = null, fetchedAt = null, faceTags = null, priorRead = false, bankLines = false, captiveLines = null, captiveInterestLines = null, classificationRefusals = true } = {}) {
    const gaap = companyfacts?.facts?.['us-gaap'];
    // the name as filed goes into the profile (inside the statements fingerprint); the messages show it tidied
    const filedName = companyfacts?.entityName || submissions?.name || ticker;
    const name = tidyName(filedName);
    if (!gaap || !Object.keys(gaap).length) {
        if (companyfacts?.facts?.['ifrs-full']) throw new NoStatementsError('foreign-filer', `${name}: reports under IFRS (no us-gaap facts); foreign filers are not supported yet.`);
        throw new NoStatementsError('no-10k', `${name}: no us-gaap financial facts in EDGAR.`);
    }
    const period = latestAnnual(gaap);
    // a foreign private issuer files 20-F / 40-F annual reports, not 10-K: say so (QA Q15; no score either way)
    const foreignForm = (submissions?.filings?.recent?.form || []).find((f) => /^(20-F|40-F)(\/A)?$/.test(f));
    if (!period && foreignForm) throw new NoStatementsError('foreign-filer', `${name}: files ${foreignForm.replace('/A', '')} annual reports, not 10-K (a foreign filer): not scored.`);
    if (!period) {
        const nonUsd = Object.values(gaap.Assets?.units || {}).length && !gaap.Assets?.units?.USD;
        if (nonUsd) throw new NoStatementsError('non-usd', `${name}: balance sheet not reported in USD (${Object.keys(gaap.Assets.units).join(', ')}).`);
        throw new NoStatementsError('no-10k', `${name}: no annual report (10-K) with a balance sheet in EDGAR.`);
    }
    const { end } = period;
    const label = `SEC ${period.form} FY${period.fy ?? end.slice(0, 4)} (${end})`;
    const origin = {};
    const derivedFields = {};   // field -> "derived: ..." / "exception: ..." stamp (sources.fields)
    const st = { income: {}, balance: {}, cashFlow: {} };
    const set = (path, value, how) => { const [s, k] = path.split('.'); st[s][k] = value; origin[path] = `${label}, ${how}`; };
    const val = (tag, kind) => { const f = factFor(gaap, tag, kind, end); return f ? f.val : null; };

    const face = faceTags ? { I: new Set(faceTags.I || []), D: new Set(faceTags.D || []) } : null;
    // { balance, income, cash }: every face line with label and current value; a face with no statement lines (a filing
    // read without its statements) counts as no face
    const faceRows = faceTags?.rows && (faceTags.rows.balance?.length || faceTags.rows.income?.length) ? faceTags.rows : null;
    const st_income = () => st.income;
    // the borrowing signals present (empty: none), for the no-borrowings rule
    let interestNoted = null;   // revision 34: interest noted, not a signal, on a complete printed balance sheet
    const noBorrowingSignals = () => {
        const out = [];
        const tags = Object.keys(gaap).filter((t) => NO_BORROWINGS.signal.test(t) && !NO_BORROWINGS.notSignal.test(t) && val(t, 'I') > 0);
        if (tags.length) out.push(`borrowing tags filed: ${tags.slice(0, 4).join(', ')}`);
        const strip = (l) => String(l).replace(/\((?:see\s+)?notes?\b[^)]*\)/gi, '').replace(/\bnotes?\s+[A-Z0-9]+(\s*(and|,)\s*[A-Z0-9]+)*\b/g, '');
        const lines = faceRows.balance.filter((r) => !r.dimensional && typeof r.value === 'number' && r.value !== 0
            && NO_BORROWINGS.faceLabel.test(strip(r.label)) && !NO_BORROWINGS.faceLabelNot.test(r.label));
        if (lines.length) out.push(`debt-like face line: "${lines[0].label}"`);
        const rev = st.income.revenue;
        const faceInterest = faceRows.income.filter((r) => /interest expense/i.test(r.label) && typeof r.value === 'number').map((r) => Math.abs(r.value));
        const interest = Math.max(isNum(st.income.interestExpense) ? st.income.interestExpense : 0, ...faceInterest, 0);
        // revision 34: on a complete printed balance sheet (it prints total liabilities) with no borrowing line and no
        // borrowing tag, interest expense alone does not block the filed zero; it is noted in the stamp
        const completeFace = faceRows.balance.some((r) => r.prefix === 'us-gaap' && r.element === 'Liabilities' && !r.dimensional && typeof r.value === 'number');
        if (interest >= NO_BORROWINGS.interestShare * rev) {
            const what = `interest expense ${Math.round(interest / 1e5) / 10}M (${(interest / rev * 100).toFixed(2)}% of revenue)`;
            if (out.length || !completeFace) out.push(what); else interestNoted = what;
        }
        return out;
    };
    const onFace = (kind, t) => !!face && face[kind].has(t);
    const near = (a, b) => Math.abs(a - b) <= FACE_PREFERENCE_TOLERANCE * Math.max(Math.abs(a), Math.abs(b));
    const faceNote = (other, v) => ` (the face statement's tag; ${other}, ${Math.round(v / 1e5) / 10}M, is not on the face)`;
    // plain chains (+ sum fallbacks)
    for (const [path, spec] of Object.entries(TAGS)) {
        const sign = spec.sign || 1;
        let hit = spec.chain.find((t) => isNum(val(t, spec.kind)));
        let preferred = '';
        if (hit && face && !onFace(spec.kind, hit)) {
            const alt = spec.chain.find((t) => t !== hit && onFace(spec.kind, t) && isNum(val(t, spec.kind)) && near(val(t, spec.kind), val(hit, spec.kind)));
            if (alt) { preferred = faceNote(hit, val(hit, spec.kind)); hit = alt; }
        }
        // revenue (owner, 2026-10-22; #196 rule C): a revenue tag at or below 0 is skipped for the next tag of the chain above
        // 0, the printed one first (PSMT FY2014-2015 tagged Revenues 0, PLXS FY2013-2014 negative; the total is under
        // SalesRevenueNet)
        if (path === 'income.revenue' && hit && !(val(hit, spec.kind) > 0)) {
            const above = spec.chain.filter((t) => val(t, spec.kind) > 0);
            const alt = above.find((t) => onFace(spec.kind, t)) ?? above[0];
            if (alt) { preferred = ` (the first revenue tag, ${hit}, reads ${Math.round(val(hit, spec.kind) / 1e5) / 10}M: a revenue tag at or below 0 is skipped)`; hit = alt; }
        }
        if (hit) {
            const v = val(hit, spec.kind);
            if (spec.abs && v < 0) set(path, -v, `tag ${hit} (filed as a negative number; read as the expense)${preferred}`);
            else set(path, sign * v, `tag ${hit}${preferred}`);
            continue;
        }
        if (spec.sumOf) {
            const parts = spec.sumOf.filter((t) => isNum(val(t, spec.kind)));
            if (parts.length) set(path, sign * parts.reduce((a, t) => a + val(t, spec.kind), 0), `sum of ${parts.join(' + ')}`);
        }
    }
    // revision 68: the three current-securities tags added after the blank-line audit count only above 0 (a 0 there is a note's
    // empty year-end column, not a printed line: NEO); the line then stays blank, as before
    if (st.balance.shortTermInvestments === 0 && /tag (DebtSecuritiesAvailableForSaleExcludingAccruedInterestCurrent|DebtSecuritiesCurrent|AvailableForSaleSecuritiesCurrent)\b/.test(origin['balance.shortTermInvestments'] || '')) {
        delete st.balance.shortTermInvestments; delete origin['balance.shortTermInvestments'];
    }
    // finance-lease interest beside interest on debt only (sec-tags.js INTEREST_FINANCE_LEASE)
    {
        const fl = val(INTEREST_FINANCE_LEASE.add, 'D');
        if (isNum(st.income.interestExpense) && isNum(fl) && fl > 0 && String(origin['income.interestExpense']).endsWith(`tag ${INTEREST_FINANCE_LEASE.debtOnly}`)) {
            set('income.interestExpense', st.income.interestExpense + fl, `sum of ${INTEREST_FINANCE_LEASE.debtOnly} + ${INTEREST_FINANCE_LEASE.add} (finance-lease interest added: finance leases are debt)`);
        }
    }
    // net interest expense when no gross interest is tagged (sec-tags.js NET_INTEREST, revision 16)
    if (!isNum(st.income.interestExpense)) {
        const t = NET_INTEREST.find((x) => isNum(val(x, 'D')));
        const inc = INTEREST_INCOME.find((x) => isNum(val(x, 'D')));
        if (t && inc && val(inc, 'D') - val(t, 'D') >= 0) {
            // gross = interest income - net (net is income-positive): exact when both are filed
            const stamp = `derived: gross interest expense = interest income (${inc}) - net interest (${t})`;
            set('income.interestExpense', val(inc, 'D') - val(t, 'D'), stamp);
            derivedFields['income.interestExpense'] = stamp;
        } else if (t && val(t, 'D') < 0) {
            const stamp = `approximate: net interest used (${t}; interest income not tagged), interest cover may be overstated`;
            set('income.interestExpense', -val(t, 'D'), stamp);
            derivedFields['income.interestExpense'] = stamp;
        }
    }
    // inventory components when no inventory total is tagged (sec-tags.js INVENTORY_PARTS)
    if (!isNum(st.balance.inventory)) {
        const I = (t) => val(t, 'I');
        const energy = isNum(I(INVENTORY_PARTS.energyTotal)) ? [INVENTORY_PARTS.energyTotal] : INVENTORY_PARTS.energyParts.filter((t) => isNum(I(t)));
        const parts = [INVENTORY_PARTS.airline, ...energy, ...INVENTORY_PARTS.supplies].filter((t) => isNum(I(t)));
        if (parts.length) set('balance.inventory', parts.reduce((a, t) => a + I(t), 0), parts.length > 1 ? `sum of ${parts.join(' + ')}` : `tag ${parts[0]}`);
    }
    // D&A: the largest candidate (sec-tags.js DA); ties go to the earlier-listed tag
    {
        const cands = DA.totals.filter((t) => isNum(val(t, 'D'))).map((t) => [val(t, 'D'), `tag ${t}`]);
        const parts = DA.parts.filter((t) => isNum(val(t, 'D')));
        if (parts.length) cands.push([parts.reduce((a, t) => a + val(t, 'D'), 0), parts.length > 1 ? `sum of ${parts.join(' + ')}` : `tag ${parts[0]}`]);
        const best = cands.reduce((m, c) => (!m || c[0] > m[0] ? c : m), null);
        if (best) set('cashFlow.depreciationAndAmortization', best[0], `${best[1]} (largest D&A candidate)`);
    }
    // receivables: total current receivables (trade + other), the largest candidate (sec-tags.js RECEIVABLES)
    {
        const cands = RECEIVABLES.totals.filter((t) => isNum(val(t, 'I'))).map((t) => [val(t, 'I'), `tag ${t}`]);
        const trade = RECEIVABLES.trade.find((t) => isNum(val(t, 'I')));
        const tradeVal = trade ? val(trade, 'I') : 0;
        const larger = RECEIVABLES.otherIfLarger.filter((t) => isNum(val(t, 'I')) && val(t, 'I') > tradeVal);   // cannot be part of the trade line
        // with the face statements (revision 16): an "other" receivable counts only when it is its own face line;
        // otherwise it sits inside another line (CNXN: NontradeReceivablesCurrent 64 inside "Accounts receivable, net" 648)
        const ownLine = (t) => !faceRows || faceRows.balance.some((r) => r.prefix === 'us-gaap' && r.element === t && typeof r.value === 'number' && r.value !== 0);
        const others = [...RECEIVABLES.other.filter((t) => isNum(val(t, 'I'))), ...larger];
        const parts = [...(trade ? [trade] : []), ...others.filter(ownLine)];
        const dropped = others.filter((t) => !ownLine(t));
        if (parts.length) cands.push([parts.reduce((a, t) => a + val(t, 'I'), 0), parts.length > 1 ? `sum of ${parts.join(' + ')}` : `tag ${parts[0]}`]);
        // revision 68 (the blank-line audit): AccountsReceivableNet (no "Current") where the balance sheet has no current-assets
        // subtotal (Lennar, Trinity, Icahn Enterprises), as revision 46's printed-borrowings rule reads an unclassified sheet
        if (!cands.length && isNum(val('AccountsReceivableNet', 'I')) && !isNum(val('AssetsCurrent', 'I'))) cands.push([val('AccountsReceivableNet', 'I'), 'tag AccountsReceivableNet (an unclassified balance sheet: no current-assets subtotal)']);
        const best = cands.reduce((m, c) => (!m || c[0] > m[0] ? c : m), null);
        if (best) set('balance.netReceivables', best[0], `${cands.length > 1 ? `${best[1]} (largest receivables candidate)` : best[1]}${dropped.length ? ` (${dropped.join(', ')} not added: not its own line on the face balance sheet)` : ''}`);
    }
    // capex: the largest total tag, else the sum of the component tags (sec-tags.js CAPEX); stored negative
    {
        const tot = CAPEX.totals.filter((t) => isNum(val(t, 'D')));
        if (tot.length) {
            const t = tot.reduce((m, x) => (val(x, 'D') > val(m, 'D') ? x : m));
            set('cashFlow.capitalExpenditure', -val(t, 'D'), `tag ${t}`);
        } else {
            const parts = CAPEX.parts.filter((t) => isNum(val(t, 'D')));
            if (parts.length) set('cashFlow.capitalExpenditure', -parts.reduce((a, t) => a + val(t, 'D'), 0), parts.length > 1 ? `sum of ${parts.join(' + ')}` : `tag ${parts[0]}`);
            else if (isNum(val(CAPEX.lastResort, 'D')) && val(CAPEX.lastResort, 'D') >= 0) set('cashFlow.capitalExpenditure', -val(CAPEX.lastResort, 'D'), `tag ${CAPEX.lastResort} (no other capex tag)`);
        }
    }
    // revision 68 (the blank-line audit): a capex or D&A line the printed cash-flow statement shows as 0 for the year reads as
    // 0 (companyfacts omits the year's zero fact and keeps the prior year's: TransparentBusiness, Onconetix, Hartford Creative)
    {
        const zeroOnFace = (tags) => (faceRows?.cash || []).find((r) => r.prefix === 'us-gaap' && tags.includes(r.element) && !r.dimensional && r.value === 0);
        const zc = !isNum(st.cashFlow.capitalExpenditure) && zeroOnFace([...CAPEX.totals, ...CAPEX.parts]);
        if (zc) set('cashFlow.capitalExpenditure', 0, `printed as 0 on the cash-flow statement ("${zc.label}", ${zc.element})`);
        const zd = !isNum(st.cashFlow.depreciationAndAmortization) && zeroOnFace([...DA.totals, ...DA.parts]);
        if (zd) set('cashFlow.depreciationAndAmortization', 0, `printed as 0 on the cash-flow statement ("${zd.label}", ${zd.element})`);
    }
    // debt (finance leases in, operating leases out; see sec-tags.js DEBT)
    {
        const I = (t) => val(t, 'I');
        const borrowTag = isNum(I(DEBT.shortBorrowings)) ? [DEBT.shortBorrowings] : DEBT.shortBorrowingParts.filter((t) => isNum(I(t)));
        const sum = (tags) => tags.reduce((a, t) => a + I(t), 0);
        const flc = isNum(I(DEBT.currentFinanceLease)), fln = isNum(I(DEBT.noncurrentFinanceLease));
        // long-term debt first (the borrowings guard compares against it)
        let lt = null, ltHow = null, ltNonLease = null, ltHasLeases = false, ltFromTotal = false;
        // a "noncurrent" tag that is the total (revision 16, MODV: LongTermDebtAndCapitalLeaseObligations 1,260.7 =
        // LongTermDebtNoncurrent 986.4 + current maturities 274.25): long-term debt is then the noncurrent tag
        const curMat = I(DEBT.currentWithLeases) ?? I(DEBT.currentLtd);
        const withLeasesIsTotal = isNum(I(DEBT.noncurrentWithLeases)) && isNum(I(DEBT.noncurrentLtd)) && isNum(curMat) && curMat > 0
            && Math.abs(I(DEBT.noncurrentWithLeases) - (I(DEBT.noncurrentLtd) + curMat)) <= Math.max(0.5e6, 0.001 * I(DEBT.noncurrentWithLeases));
        if (isNum(I(DEBT.noncurrentWithLeases)) && !withLeasesIsTotal) { lt = I(DEBT.noncurrentWithLeases); ltNonLease = lt; ltHasLeases = true; ltHow = `tag ${DEBT.noncurrentWithLeases}`; }
        else if (withLeasesIsTotal) {
            const parts = [DEBT.noncurrentLtd, ...(fln ? [DEBT.noncurrentFinanceLease] : [])];
            lt = sum(parts); ltNonLease = I(DEBT.noncurrentLtd);
            ltHow = `${parts.length > 1 ? `sum of ${parts.join(' + ')}` : `tag ${parts[0]}`} (${DEBT.noncurrentWithLeases} ${Math.round(I(DEBT.noncurrentWithLeases) / 1e5) / 10}M is the total incl. current maturities: not read as long-term)`;
        }
        else if (isNum(I(DEBT.noncurrentLtd))) {
            const parts = [DEBT.noncurrentLtd, ...(fln ? [DEBT.noncurrentFinanceLease] : [])];
            lt = sum(parts); ltNonLease = I(DEBT.noncurrentLtd); ltHow = parts.length > 1 ? `sum of ${parts.join(' + ')} (finance-lease liability added: separately tagged)` : `tag ${parts[0]}`;
        } else if (isNum(I(DEBT.ltdTotal))) { lt = I(DEBT.ltdTotal) - (I(DEBT.currentLtd) || 0); ltNonLease = lt; ltHow = `${DEBT.ltdTotal} - ${DEBT.currentLtd}`; ltFromTotal = !isNum(I(DEBT.currentLtd)); }
        else {
            let inst = [...DEBT.noncurrentInstruments, ...DEBT.noncurrentFaceOnly.filter((t) => onFace('I', t))].filter((t) => isNum(I(t)));
            // revision 120 (owner, 2026-10-27; outside review round 2): with the printed balance sheet, where it prints at least one
            // of the instruments, only the printed ones are read: an instrument tagged only in a note is a disclosure of a printed
            // line (Performant FY2024: "Long-term loan payable" 8.0M as LongTermNotesPayable, the same loan as LineOfCredit 8.0M in
            // its debt note; read as 16.0M until then)
            if (face && inst.some((t) => onFace('I', t))) inst = inst.filter((t) => onFace('I', t));
            const parts = [...inst, ...(fln ? [DEBT.noncurrentFinanceLease] : [])];
            if (parts.length) { lt = sum(parts); ltNonLease = sum(inst); ltHow = `sum of ${parts.join(' + ')}${fln ? ' (finance-lease liability added: separately tagged)' : ''}`; }
        }
        // short-term debt
        let st = null, stHow = null;
        if (isNum(I(DEBT.currentTotal))) {
            const refin = I(DEBT.refinanced) ?? val(DEBT.refinanced, 'D');   // some filers (CVX) tag it as a duration
            if (isNum(refin) && refin > 0 && I(DEBT.currentTotal) - refin >= 0) { st = I(DEBT.currentTotal) - refin; stHow = `${DEBT.currentTotal} - ${DEBT.refinanced} (reclassified to long-term debt by refinancing)`; }
            else { st = I(DEBT.currentTotal); stHow = `tag ${DEBT.currentTotal}`; }
            // DebtCurrent not on the face: the face's own current-debt lines, when they agree within 1% (D9, JNJ)
            if (face && !onFace('I', DEBT.currentTotal)) {
                const lines = [DEBT.shortBorrowings, ...DEBT.shortBorrowingParts, DEBT.currentLtd, DEBT.currentWithLeases, DEBT.currentFinanceLease, ...DEBT.currentInstruments]
                    .filter((t) => onFace('I', t) && isNum(I(t)));
                if (lines.length && near(sum(lines), st)) {
                    const was = st;
                    st = sum(lines);
                    stHow = `${lines.length > 1 ? `sum of ${lines.join(' + ')}` : `tag ${lines[0]}`}${faceNote(DEBT.currentTotal, was)}`;
                }
            }
        } else {
            let base = isNum(I(DEBT.currentWithLeases)) ? [DEBT.currentWithLeases] : isNum(I(DEBT.currentLtd)) ? [DEBT.currentLtd] : [];
            // no current-maturities tag, but long-term debt and the maturity table: next twelve months' principal (D1)
            let maturityNote = '';
            if (!base.length && lt != null && isNum(I(DEBT.maturityNext12)) && I(DEBT.maturityNext12) > 0) {
                base = [DEBT.maturityNext12];
                maturityNote = ` (current maturities: no consolidated current-debt tag; ${DEBT.maturityNext12} from the maturity table, principal)`;
            }
            let borrow = borrowTag, note = '';
            const comb = I(DEBT.combinedTotal), bAmt = sum(borrowTag);
            if (borrow.length && base.length && isNum(comb) && isNum(ltNonLease) && sum(base) + bAmt + ltNonLease - comb >= bAmt - 0.5e6) {
                borrow = []; note = ` (${borrowTag.join(' + ')} not added: already inside current maturities per ${DEBT.combinedTotal})`;
            }
            // the same line tagged twice (revision 16, MODV: ShortTermBorrowings 274.25 = LongTermDebtCurrent 274.25):
            // borrowings exactly equal to the current maturities count once
            if (borrow.length && base.length && bAmt > 0 && Math.abs(bAmt - sum(base)) <= 0.5e6) {
                note = ` (${borrowTag.join(' + ')} ${Math.round(bAmt / 1e5) / 10}M not added: equal to the current maturities, the same line tagged twice)`;
                borrow = [];
            }
            const leases = !isNum(I(DEBT.currentWithLeases)) && flc ? [DEBT.currentFinanceLease] : [];
            let inst = base.length || borrow.length ? [] : DEBT.currentInstruments.filter((t) => isNum(I(t)));
            // revision 68: LoansPayableCurrent alone, and with printed statements only where it is printed (Performant tags it in a
            // note beside a printed long-term loan: not a current line)
            if (!base.length && !borrow.length && isNum(I(DEBT.currentLoansAlone)) && (face ? onFace('I', DEBT.currentLoansAlone) && !inst.some((t) => onFace('I', t)) : !inst.length)) inst = [DEBT.currentLoansAlone];
            // revision 120 (owner, 2026-10-27; outside review round 2): a loan tagged only in a note is read when it is the company's
            // only borrowing read (no other debt line, current or long-term): it sits inside a printed liability line (Personalis
            // FY2021-FY2024: LoansPayableCurrent 1.7M inside "Accrued and other current liabilities"; debt was missing, and with it
            // the 12-month coverage, so the distress cap held 25). Beside a printed borrowing (Performant) it stays unread.
            let noteLoan = '';
            if (!base.length && !borrow.length && !inst.length && lt == null && face && isNum(I(DEBT.currentLoansAlone)) && I(DEBT.currentLoansAlone) > 0 && !onFace('I', DEBT.currentLoansAlone)) {
                inst = [DEBT.currentLoansAlone]; noteLoan = ' (tagged only in a note: the only borrowing read; inside a printed liability line)';
            }
            const parts = [...base, ...borrow, ...inst, ...leases];
            if (parts.length) { st = sum(parts); stHow = `sum of ${parts.join(' + ')}${leases.length ? ' (finance-lease principal added: separately tagged)' : ''}${note}${maturityNote}${noteLoan}`; }
            // revision 39 (OPAL): long-term debt read from the LongTermDebt total (current portion included by definition)
            // with no LongTermDebtCurrent to subtract, while the current maturities come from the maturity table: they are
            // inside that total, so they come out of long-term debt and count once, as short-term debt
            if (maturityNote && ltFromTotal && lt - I(DEBT.maturityNext12) >= 0) {
                lt -= I(DEBT.maturityNext12); ltNonLease -= I(DEBT.maturityNext12);
                ltHow = `${DEBT.ltdTotal} - ${DEBT.maturityNext12} (no ${DEBT.currentLtd}; the current maturities from the maturity table are inside the total, counted once, as short-term debt)`;
            }
            // current debt classified inside long-term debt (D8, revision 15; sec-tags.js DEBT): the filer's long-term
            // debt total equals its noncurrent line while current maturities are tagged, so the current tags are inside
            // the noncurrent line (MCD: borrowings backed by a long-term credit line). Counted once: they stay in
            // short-term debt (due within a year: a backing line counts only as evidenced additional data) and come out
            // of long-term debt.
            const total = I(DEBT.ltdTotal), nonc = I(DEBT.noncurrentLtd);
            const inside = base.includes(DEBT.currentLtd) && I(DEBT.currentLtd) > 0 ? I(DEBT.currentLtd) + sum(borrow) : 0;
            // Both signals are required: the totals agree to within half the current amount (UFPI, CENT, ATKR differ by
            // exactly their current portion: separate), and the filer's maturity table shows that amount NOT due in the
            // next twelve months, i.e. reclassified (MCD: 0; IDA tags its noncurrent line LongTermDebt, but its table
            // shows the 116.3 due: separate). No maturity table: not applied.
            const next12 = I(DEBT.maturityNext12), cur = I(DEBT.currentLtd);
            if (inside > 0 && lt != null && isNum(total) && isNum(nonc) && ltHow?.includes(DEBT.noncurrentLtd)
                && Math.abs(total - nonc) < 0.5 * cur && isNum(next12) && next12 < 0.5 * cur && nonc - inside >= 0) {
                lt -= inside; ltNonLease -= inside;
                ltHow += ` - ${[DEBT.currentLtd, ...borrow].join(' - ')} (classified inside long-term debt: ${DEBT.ltdTotal} = ${DEBT.noncurrentLtd}; counted once, as short-term debt)`;
                stHow += ` (inside the filer's long-term debt line, ${DEBT.ltdTotal} = ${DEBT.noncurrentLtd}; kept as due within a year, out of long-term debt)`;
            }
        }
        // finance-lease liability tagged only as a total
        const flt = I(DEBT.financeLeaseTotal);
        if (isNum(flt) && flt > 0 && !flc && !fln && !ltHasLeases && !isNum(I(DEBT.currentWithLeases))) {
            lt = (lt || 0) + flt; ltHow = `${ltHow ? `${ltHow} + ` : ''}${DEBT.financeLeaseTotal} (finance-lease total, no current / noncurrent split: counted as long-term)`;
        }
        // revision 37: NotesAndLoansPayable, the notes-and-loans total, when no other debt line was read (KBH)
        const nlpTag = DEBT.notesAndLoansTotal.find((t) => isNum(I(t)));
        const nlp = nlpTag ? I(nlpTag) : null;
        let nlpTotal = null;
        // revision 39: the total only when it is the whole of the borrowings, not a subtotal (TRN FY2014 prints "Wholly-owned
        // subsidiaries" 1,207.8 under NotesPayable beside recourse debt, partially-owned subsidiaries' debt and a "Total
        // debt" of 3,553.0): no other borrowing tag more than 5% larger (BBXIB's DebtInstrumentCarryingAmount 38.8 against
        // its notes and loans payable of 38.5 is the same debt before issuance costs), and no other borrowing line printed with
        // a value among the liabilities (GBX's term loans, 184.9 inside its notes payable of 304.0, are smaller, not printed)
        const nlpIsTotal = () => {
            const larger = Object.keys(gaap).filter((t) => t !== nlpTag && NO_BORROWINGS.signal.test(t) && !NO_BORROWINGS.notSignal.test(t) && val(t, 'I') > 1.05 * nlp);
            if (larger.length) return false;
            if (!faceRows) return true;
            const bal = faceRows.balance, from = bal.findIndex((r) => r.element === 'Assets' && !r.dimensional);
            return !bal.slice(from + 1).some((r) => !r.dimensional && r.element !== nlpTag && typeof r.value === 'number' && r.value > 0
                && ((NO_BORROWINGS.signal.test(r.element) && !NO_BORROWINGS.notSignal.test(r.element))
                    || (NO_BORROWINGS.faceLabel.test(r.label || '') && !NO_BORROWINGS.faceLabelNot.test(r.label || ''))));
        };
        if (st == null && lt == null && isNum(nlp) && nlp > 0 && nlpIsTotal()) {
            nlpTotal = nlp;
            const m12 = I(DEBT.maturityNext12);
            if (isNum(m12) && m12 >= 0 && m12 <= nlp) {
                st = m12; stHow = `${DEBT.maturityNext12} (the maturity table's next twelve months, principal; within ${nlpTag})`;
                lt = nlp - m12; ltHow = `${nlpTag} - ${DEBT.maturityNext12} (notes and loans payable, the borrowings total)`;
            }
        }
        if (st != null) set('balance.shortTermDebt', st, stHow);
        if (lt != null) set('balance.longTermDebt', lt, ltHow);
        if (st != null || lt != null) set('balance.totalDebt', LINE_RULES.totalDebt.compute(st, lt), nlpTotal != null ? `tag ${nlpTag} (notes and loans payable, the borrowings total)` : LINE_RULES.totalDebt.how);
        else if (nlpTotal != null) set('balance.totalDebt', nlpTotal, `tag ${nlpTag} (notes and loans payable, the borrowings total; no maturity table: short-term debt missing)`);
        // no debt line read at all: a filed zero only when every borrowing signal is absent (sec-tags.js NO_BORROWINGS)
        if (st == null && lt == null && nlpTotal == null && faceRows && isNum(st_income().revenue) && st_income().revenue > 0) {
            const why = noBorrowingSignals();
            if (!why.length) {
                const stamp = 'no borrowings filed (read as zero)';
                for (const f of ['balance.shortTermDebt', 'balance.longTermDebt', 'balance.totalDebt']) {
                    set(f, 0, `defined zero: ${stamp} (no debt, line-of-credit, notes, convertible, commercial-paper or finance-lease tag; no debt line on the face balance sheet; ${interestNoted ? `${interestNoted} with no borrowing line on the complete printed balance sheet` : 'interest expense absent or under 0.5% of revenue'})`);
                    derivedFields[f] = stamp;
                }
            } else origin['balance.totalDebt'] = `${label}, debt missing: ${why.join('; ')}`;
        }
    }
    // captive finance (owner, 2026-10-22; statements/captiveFinance.js): a company on the reviewed list prints its debt by
    // member, the manufacturer and its finance arm; debt is the members' debt with the finance arm left out, whatever the
    // tags above read. The members from the printed balance sheet (faceTags.balanceAll, the R pages), or `captiveLines`
    // (the look-back's: scripts/refs/captive-finance-debt.json). No member line printed: the read above stands.
    {
        const record = CAPTIVE_FINANCE[String(companyfacts.cik ?? '').padStart(10, '0')];
        const r = record ? industrialDebt(captiveLines ?? memberLinesFromFace(faceTags?.balanceAll, record), record) : null;
        if (r) {
            const stamp = `derived: ${r.how}`;
            set('balance.shortTermDebt', r.current, r.how);
            set('balance.longTermDebt', r.total - r.current, r.how);
            set('balance.totalDebt', r.total, r.how);
            for (const f of ['balance.shortTermDebt', 'balance.longTermDebt', 'balance.totalDebt']) derivedFields[f] = stamp;
            // interest expense on the same footing (owner, 2026-10-22, decision 2): the finance arm's interest left out
            // where the income statement prints interest by member; otherwise the read stands
            const ii = industrialInterest(captiveInterestLines ?? interestLinesFromFace(faceTags?.incomeAll, record), record);
            if (ii) { set('income.interestExpense', ii.total, ii.how); derivedFields['income.interestExpense'] = `derived: ${ii.how}`; }
        }
    }
    // total liabilities
    if (isNum(val(LIABILITIES.total, 'I'))) set('balance.totalLiabilities', val(LIABILITIES.total, 'I'), `tag ${LIABILITIES.total}`);
    else if (isNum(val(LIABILITIES.liabilitiesAndEquity, 'I')) && isNum(st.balance.totalEquity)) {
        set('balance.totalLiabilities', val(LIABILITIES.liabilitiesAndEquity, 'I') - st.balance.totalEquity, `${LIABILITIES.liabilitiesAndEquity} - total equity`);
    }
    // the tags File's own rules read for each fallback line
    const OWN_TAGS = {
        'income.revenue': TAGS['income.revenue'].chain, 'income.interestExpense': TAGS['income.interestExpense'].chain,
        'balance.netReceivables': [...RECEIVABLES.totals, ...RECEIVABLES.trade], 'balance.inventory': TAGS['balance.inventory'].chain,
        'balance.accountPayables': TAGS['balance.accountPayables'].chain, 'cashFlow.capitalExpenditure': CAPEX.totals,
        'income.costOfRevenue': TAGS['income.costOfRevenue'].chain
    };
    // face-line fallbacks for lines under company-specific tags (sec-tags.js FACE_FALLBACK, revision 16)
    const faceFilled = [];
    if (faceRows) {
        for (const [path, rule] of Object.entries(FACE_FALLBACK)) {
            const [sec, key] = path.split('.');
            if (isNum(st[sec][key])) continue;
            // a reviewed not-comparable cost line stays absent (data-exceptions.js COST_NOT_COMPARABLE)
            if (path === 'income.costOfRevenue' && ticker && COST_NOT_COMPARABLE[String(ticker).toUpperCase()]) continue;
            let rows = faceRows[rule.statement] || [];
            if (rule.section) { const end = rows.findIndex((r) => r.element === rule.section); if (end >= 0) rows = rows.slice(0, end); }
            const lab = (r) => r.label.trim();
            const matches = (r) => rule.label.test(lab(r)) && !(rule.not && rule.not.test(lab(r)));
            const isTotal = (r) => /^total\b/i.test(lab(r)) && path !== 'income.revenue' && !rule.totalAllowed;   // a "Total revenues" line is the revenue line
            // (a) a company-specific tag with a matching label, in the right section; (b) File's own us-gaap tag for the line
            // anywhere on the statement: companyfacts omits a fact filed only per member (HFFG: receivables and payables
            // split into third and related parties, printed at the foot of the balance sheet)
            const own = new Set(OWN_TAGS[path] || []);
            const all = faceRows[rule.statement] || [];
            // revision 68: a rule with `standardTags` also reads a us-gaap tag outside the line's own tags (inventory under a component tag)
            let hits = rows.filter((r) => (r.prefix !== 'us-gaap' || (rule.standardTags && !own.has(r.element))) && !r.dimensional && typeof r.value === 'number' && r.value !== 0 && matches(r) && !isTotal(r));
            let perMember = false;
            // revision 68: never per member for cost of revenue (a cost line split by nature or segment is not the line: DUK, CNX, KRUS)
            if (!hits.length && path !== 'income.costOfRevenue') {
                // one element only (the first of File's tags printed), its rows under the members of ONE axis printed on the
                // face (an axis row, value blank, labelled with the member, precedes each): at least two members, one row
                // each, summed. A single row under a segment (CAT: "Interest expense excluding Financial Products") is a
                // part, not the line, and is not read.
                let axis = null;
                const ctx = all.map((r) => { if (/Axis$/.test(r.element)) axis = { axis: r.element, member: r.label }; return axis; });
                const rowsOf = (t) => all.map((r, k) => ({ r, c: ctx[k] })).filter(({ r }) => r.prefix === 'us-gaap' && r.element === t && typeof r.value === 'number' && r.value !== 0);
                const el = [...own].find((t) => rowsOf(t).length);
                const cand = el ? rowsOf(el) : [];
                const members = new Set(cand.map(({ c }) => c?.member));
                const oneAxis = cand.length >= 2 && cand.every(({ c }) => c && c.axis === cand[0].c.axis) && members.size === cand.length;
                hits = oneAxis ? cand.map(({ r, c }) => ({ ...r, label: `${r.label} (${c.member})` })) : [];
                perMember = hits.length > 0;
            }
            if (path === 'income.revenue' && hits.length > 1) hits = [hits.find((r) => /^total/i.test(lab(r))) || hits[0]];   // one revenue line, never a sum
            if (rule.totalAllowed && hits.some((r) => /^total\b/i.test(lab(r)))) hits = [hits.find((r) => /^total\b/i.test(lab(r)))];   // the printed total over its parts
            // distinct lines are summed (CAT: "Interest expense of Financial Products" + "... excluding Financial Products");
            // a label repeated is another registrant's copy in a combined 10-K (NEE and FPL): the first, the parent's, counts
            const seenLabel = new Set();
            if (!perMember) hits = hits.filter((r) => { const k = lab(r).toLowerCase(); if (seenLabel.has(k)) return false; seenLabel.add(k); return true; });
            // capex: one printed line only; several (NEE: "Capital expenditures of FPL", "Other capital expenditures", and
            // investments under other labels) cannot be summed reliably from labels, so the line stays missing
            if (path === 'cashFlow.capitalExpenditure' && hits.length > 1) continue;
            if (!hits.length) continue;
            const v = hits.reduce((a, r) => a + Math.abs(r.value), 0) * rule.sign;
            const stamp = perMember ? 'from the printed statement (filed only per member)' : hits.some((r) => r.prefix === 'us-gaap') ? 'from the printed statement (a us-gaap tag outside the line\'s own tags)' : 'from the printed statement (company-specific tag)';
            set(path, v, `${stamp}: ${hits.map((r) => `"${r.label}" (${r.prefix}:${r.element})`).join(' + ')}`);
            derivedFields[path] = stamp;
            faceFilled.push(path);
        }
    }
    // revision 68 (the blank-line audit): with no inventory line, the inventory classes printed among current assets, summed
    // (Amcor: raw materials and supplies + work in process and finished goods); at least two, each its own printed line
    if (faceRows && !isNum(st.balance.inventory)) {
        const bal = faceRows.balance || [], endCur = bal.findIndex((r) => r.element === 'AssetsCurrent');
        const seen = new Set();
        const cls = (endCur >= 0 ? bal.slice(0, endCur) : []).filter((r) => !r.dimensional && typeof r.value === 'number' && r.value > 0
            && /^Inventory(RawMaterials|WorkInProcess|FinishedGoods|Supplies)/.test(r.element) && !/^total\b/i.test(r.label.trim())
            && !seen.has(r.label.trim().toLowerCase()) && seen.add(r.label.trim().toLowerCase()));
        if (cls.length >= 2) {
            const stamp = 'from the printed statement (inventory classes summed)';
            set('balance.inventory', cls.reduce((a, r) => a + r.value, 0), `${stamp}: ${cls.map((r) => `"${r.label}" (${r.prefix}:${r.element})`).join(' + ')}`);
            derivedFields['balance.inventory'] = stamp; faceFilled.push('balance.inventory');
        }
    }
    // revision 68 (the blank-line audit): MarketableSecurities (no "Current") read as short-term investments only where the face
    // prints it among current assets, before the current-assets subtotal (Kraft Heinz); it can be noncurrent elsewhere
    if (faceRows && !isNum(st.balance.shortTermInvestments) && isNum(val('MarketableSecurities', 'I'))) {
        const bal = faceRows.balance || [], endCur = bal.findIndex((r) => r.element === 'AssetsCurrent');
        const row = endCur >= 0 ? bal.slice(0, endCur).find((r) => r.prefix === 'us-gaap' && r.element === 'MarketableSecurities' && !r.dimensional && typeof r.value === 'number') : null;
        if (row) set('balance.shortTermInvestments', val('MarketableSecurities', 'I'), `tag MarketableSecurities (printed among current assets: "${row.label}")`);
    }
    // revision 68 (the blank-line audit): InterestExpenseOther when no other interest line is read (gross, net or printed),
    // above 0 only (374Water: its only interest line; URI tags its "other" interest part 0 beside net interest)
    if (!isNum(st.income.interestExpense) && isNum(val('InterestExpenseOther', 'D')) && Math.abs(val('InterestExpenseOther', 'D')) > 0) {
        set('income.interestExpense', Math.abs(val('InterestExpenseOther', 'D')), 'tag InterestExpenseOther (no other interest line)');
    }
    // interest incurred (capitalised and expensed) when no interest expense is filed (revision 37, KBH; sec-tags.js
    // INTEREST_INCURRED); after the face-line fallbacks, before cash interest paid
    if (!isNum(st.income.interestExpense)) {
        const t = INTEREST_INCURRED.find((x) => isNum(val(x, 'D')) && val(x, 'D') > 0);
        if (t) {
            const stamp = `approximate: interest incurred (capitalised and expensed, ${t})`;
            set('income.interestExpense', val(t, 'D'), stamp);
            derivedFields['income.interestExpense'] = stamp;
        }
    }
    // cash interest paid when no interest expense is filed at all: no gross, net or printed interest line (revision 27,
    // KFRC); after the face-line fallbacks, so a printed interest line wins (NEE)
    if (!isNum(st.income.interestExpense)) {
        const t = INTEREST_PAID.find((x) => isNum(val(x, 'D')) && val(x, 'D') > 0);
        if (t) {
            const stamp = `approximate: interest paid (cash flow statement, ${t})`;
            set('income.interestExpense', val(t, 'D'), stamp);
            derivedFields['income.interestExpense'] = stamp;
        }
    }
    // derived lines
    const b = st.balance, i = st.income, c = st.cashFlow;
    if (isNum(val('CashCashEquivalentsAndShortTermInvestments', 'I'))) {
        const tot = val('CashCashEquivalentsAndShortTermInvestments', 'I');
        set('balance.cashAndShortTermInvestments', tot, 'tag CashCashEquivalentsAndShortTermInvestments');
        // short-term investments already inside cash equivalents (TGT: cash 5,488 = the total, investments 4,611
        // are part of it): only the part of the total beyond cash is counted as short-term investments
        if (isNum(b.cashAndCashEquivalents) && isNum(b.shortTermInvestments) && b.cashAndCashEquivalents + b.shortTermInvestments > tot + 0.5e6) {
            set('balance.shortTermInvestments', Math.max(0, tot - b.cashAndCashEquivalents), `CashCashEquivalentsAndShortTermInvestments - cash (the tagged investments, ${b.shortTermInvestments}, are inside cash equivalents)`);
        }
    } else if (isNum(b.cashAndCashEquivalents)) set('balance.cashAndShortTermInvestments', LINE_RULES.cashAndShortTermInvestments.compute(b.cashAndCashEquivalents, b.shortTermInvestments), LINE_RULES.cashAndShortTermInvestments.how);
    // operating income fallback (sec-tags.js OPERATING_INCOME_FALLBACK); the "derived:" field stamp makes the
    // engine score its ratios in the derivable state
    // Accepted only when it differs from pre-tax income: where revenue - total costs equals pre-tax income, the
    // total costs include interest and other non-operating items, so the result is not operating income.
    // the oil-and-gas pre-tax tag, only when it is the face's pre-tax line (revision 27, RRC)
    // a reviewed reading (data-exceptions.js FILING_READINGS, kind otherTag; revision 46, CASY): the line is printed under
    // another concept's tag; read from that tag before the lines derived from it (operating income)
    {
        const r = FILING_READINGS[period.accn];
        if (r?.kind === 'otherTag') {
            const [s0, k0] = r.field.split('.'), v = val(r.tag, r.period);
            if (!isNum(st[s0][k0]) && isNum(v)) set(r.field, v, `tag ${r.tag}, read as the line it prints (reviewed record ${r.reviewed}: ${r.evidence})`);
        }
    }
    if (!isNum(i.incomeBeforeTax) && face) {
        const t = PRETAX_FACE_ONLY.find((x) => face.D.has(x) && isNum(val(x, 'D')));
        if (t) set('income.incomeBeforeTax', val(t, 'D'), `tag ${t} (the face's pre-tax line)`);
    }
    const totalCosts = val(OPERATING_INCOME_FALLBACK.totalCosts, 'D');
    if (!isNum(i.operatingIncome) && isNum(i.revenue) && isNum(totalCosts)) {
        const derived = i.revenue - totalCosts;
        const pretax = i.incomeBeforeTax;
        const isPretax = !isNum(pretax) || Math.abs(derived - pretax) <= OPERATING_INCOME_FALLBACK.pretaxTolerance * Math.max(Math.abs(pretax), 1);
        if (!isPretax) {
            set('income.operatingIncome', derived, `derived: revenue - total costs and expenses (${OPERATING_INCOME_FALLBACK.totalCosts})`);
            derivedFields['income.operatingIncome'] = 'derived: revenue - total costs and expenses';
        } else {
            origin['income.operatingIncome'] = `${label}, not derived: revenue - total costs and expenses ${isNum(pretax) ? 'equals pre-tax income (total costs include non-operating items)' : 'cannot be checked against pre-tax income (blank)'}; missing`;
        }
    }
    // gross profit - the operating expenses printed between gross profit and pre-tax income, only when the set is
    // complete (revision 27, BBW; sec-tags.js OPERATING_FROM_GROSS_PROFIT)
    if (!isNum(i.operatingIncome) && faceRows && isNum(i.incomeBeforeTax)) {
        const G = OPERATING_FROM_GROSS_PROFIT;
        const rows = faceRows.income.filter((r) => !r.dimensional);
        const gi = rows.findIndex((r) => r.prefix === 'us-gaap' && r.element === G.grossProfit);
        const pretaxTags = new Set([...TAGS['income.incomeBeforeTax'].chain, ...PRETAX_FACE_ONLY]);
        const pi = rows.findIndex((r, k) => k > gi && r.prefix === 'us-gaap' && pretaxTags.has(r.element));
        const gp = val(G.grossProfit, 'D');
        if (gi >= 0 && pi > gi + 1 && isNum(gp)) {
            const between = rows.slice(gi + 1, pi).filter((r) => typeof r.value === 'number');
            const valued = between.map((r) => ({ r, v: r.prefix === 'us-gaap' ? val(r.element, 'D') : null }));
            const complete = valued.length > 0 && valued.every((x) => isNum(x.v)) && !valued.some((x) => G.subtotal.test(x.r.element));
            if (complete) {
                const nonop = valued.filter((x) => G.nonOperating.test(x.r.element));
                const opex = valued.filter((x) => !G.nonOperating.test(x.r.element));
                const opSum = opex.reduce((a, x) => a + x.v, 0);
                const nonopNet = nonop.reduce((a, x) => a + (G.incomePositive.test(x.r.element) ? x.v : -x.v), 0);
                const derived = gp - opSum;
                const tol = OPERATING_INCOME_FALLBACK.pretaxTolerance * Math.max(Math.abs(i.incomeBeforeTax), 1);
                if (opex.length && Math.abs(derived + nonopNet - i.incomeBeforeTax) <= tol) {
                    const stamp = `derived: gross profit - operating expenses printed between gross profit and pre-tax income (${opex.map((x) => x.r.element).join(', ')})`;
                    set('income.operatingIncome', derived, stamp);
                    derivedFields['income.operatingIncome'] = 'derived: gross profit - operating expenses (face)';
                }
            }
            // revision 34: the printed total operating expenses (OperatingExpenses) with only non-operating lines after it
            // that reconcile to pre-tax income, their sum or their last line (their printed total) (CLRI). Not when an
            // interest line is printed above the total: then the total is "total expenses and other income" and the result
            // is pre-tax income (FCFS, LOW, GCP; G.interestAbove); and, as for revenue - total costs, not when the result
            // equals pre-tax income while interest expense is filed. Operating gains and losses inside the total stay
            // (NUVA's litigation gain, ELON's contract termination).
            const ox = valued.findIndex((x) => x.r.prefix === 'us-gaap' && x.r.element === 'OperatingExpenses' && isNum(x.v));
            if (!isNum(i.operatingIncome) && ox >= 0 && !valued.slice(0, ox).some((x) => G.interestAbove.test(x.r.element))) {
                const after = valued.slice(ox + 1);
                const net = (xs) => xs.reduce((a, x) => a + (G.incomePositive.test(x.r.element) ? x.v : -x.v), 0);
                const derived = gp - valued[ox].v;
                const tol = OPERATING_INCOME_FALLBACK.pretaxTolerance * Math.max(Math.abs(i.incomeBeforeTax), 1);
                const isPretax = Math.abs(derived - i.incomeBeforeTax) <= tol && Math.abs(i.interestExpense || 0) > tol;
                if (!isPretax && after.every((x) => isNum(x.v) && G.nonOperating.test(x.r.element)) && [net(after), after.length ? net(after.slice(-1)) : 0].some((n) => Math.abs(derived + n - i.incomeBeforeTax) <= tol)) {
                    set('income.operatingIncome', derived, 'derived: gross profit - total operating expenses printed (OperatingExpenses), reconciled to pre-tax income');
                    derivedFields['income.operatingIncome'] = 'derived: gross profit - total operating expenses (face)';
                }
            }
        }
    }
    // revision 37: operating income printed only per segment (KBH: "Homebuilding" and "Financial services" each print
    // revenues, costs, operating income and pre-tax income below the consolidated lines). The segments' operating income is
    // summed when one axis (not a legal entity's) holds every printed operating-income row, one per member, and every member
    // that prints a pre-tax row prints one operating-income row, and the members' pre-tax rows add up to the consolidated
    // pre-tax income within 0.1%: then the segments are the whole company (no corporate or eliminations line). Derived.
    if (!isNum(i.operatingIncome) && faceRows && isNum(i.incomeBeforeTax)) {
        const pretaxTags = new Set([...TAGS['income.incomeBeforeTax'].chain, ...(TAGS['income.incomeBeforeTax'].sumOf || []), ...PRETAX_FACE_ONLY]);
        let axis = null;
        const ctx = faceRows.income.map((r) => { if (/Axis$/.test(r.element || '')) axis = { axis: r.element, member: r.label }; return axis; });
        const at = (test) => faceRows.income.map((r, k) => ({ r, c: ctx[k] })).filter(({ r, c }) => c && r.prefix === 'us-gaap' && test(r) && typeof r.value === 'number');
        const oi = at((r) => r.element === 'OperatingIncomeLoss'), pt = at((r) => pretaxTags.has(r.element));
        const consolidatedOi = faceRows.income.some((r, k) => !ctx[k] && r.element === 'OperatingIncomeLoss' && typeof r.value === 'number');
        const axes = new Set([...oi, ...pt].map(({ c }) => c.axis));
        const membersOi = oi.map(({ c }) => c.member), membersPt = new Set(pt.map(({ c }) => c.member));
        const tol = OPERATING_INCOME_FALLBACK.pretaxTolerance * Math.max(Math.abs(i.incomeBeforeTax), 1);
        if (!consolidatedOi && oi.length >= 2 && axes.size === 1 && !/LegalEntityAxis$/.test([...axes][0]) && new Set(membersOi).size === oi.length
            && membersPt.size === pt.length && [...membersPt].every((m) => membersOi.includes(m)) && membersOi.every((m) => membersPt.has(m))
            && Math.abs(pt.reduce((a, { r }) => a + r.value, 0) - i.incomeBeforeTax) <= tol) {
            const stamp = `derived: operating income printed per segment, summed (${oi.map(({ c }) => c.member).join(' + ')}; the segments' pre-tax income adds up to the total)`;
            set('income.operatingIncome', oi.reduce((a, { r }) => a + r.value, 0), stamp);
            derivedFields['income.operatingIncome'] = 'derived: operating income per segment (face)';
        }
    }
    // approximate tier: pre-tax income + gross interest expense (sec-tags.js), only when nothing above gave one
    {
        const R = LINE_RULES.operatingIncomeApprox, v = R.of(st);
        if (v != null) { set(R.path, v, R.how); derivedFields[R.path] = R.stamp; }
    }
    // reviewed data exceptions (data-exceptions.js): a partial cost line is read as absent; inventory under a
    // company-specific tag is read as missing (never as "no inventory"). Stamped on the input.
    const T = ticker ? String(ticker).toUpperCase() : null;
    const costEx = T ? COST_NOT_COMPARABLE[T] : null;
    // cost of revenue against the filed gross profit (revision 15, D6): when GrossProfit is tagged and revenue - cost
    // differs from it by more than 0.5%, the cost tag leaves out part of cost of sales (LITE: the cost tag excludes
    // 77.6 of amortization the filing puts above gross profit), so cost = revenue - gross profit, stamped derived.
    // Not where a reviewed exception reads the cost line as absent.
    if (!costEx && isNum(i.revenue) && isNum(i.costOfRevenue) && isNum(val('GrossProfit', 'D'))) {
        const gp = val('GrossProfit', 'D'), implied = i.revenue - i.costOfRevenue;
        if (Math.abs(implied - gp) > COST_VS_GROSS_PROFIT_TOLERANCE * Math.max(Math.abs(implied), Math.abs(gp), 1)) {
            const tag = String(origin['income.costOfRevenue'] || '').replace(/^.*tag /, '');
            const m = (x) => Math.round(x / 1e5) / 10;   // $M, one decimal
            const stamp = `derived: revenue - gross profit (the cost tag ${tag}, ${m(i.costOfRevenue)}M, is ${m(implied - gp)}M short of the cost the filed gross profit implies)`;
            set('income.costOfRevenue', i.revenue - gp, stamp);
            derivedFields['income.costOfRevenue'] = stamp;
        }
    }
    if (costEx && isNum(i.costOfRevenue) && origin['income.costOfRevenue']?.endsWith(`tag ${costEx.tag}`)) {
        const stamp = `exception: cost line not comparable (${costEx.tag} ${costEx.value / 1e6} vs a data provider's ${costEx.fmp / 1e6}; ${costEx.evidence}; reviewed ${costEx.reviewed})`;
        delete i.costOfRevenue;
        origin['income.costOfRevenue'] = `${label}, ${stamp}`;
        derivedFields['income.costOfRevenue'] = stamp;
    }
    // separate face lines the general rules do not add (data-exceptions.js ADDED_LINES): added to the field when it
    // was built from the expected base, each line by its tag, stamped; otherwise not applied, and the stamp says so
    for (const [path, ex] of Object.entries(T ? ADDED_LINES[T] || {} : {})) {
        const [sec, key] = path.split('.');
        const how = String(origin[path] || '');
        const vals = ex.add.map((t) => val(t, ex.kind));
        if (isNum(st[sec][key]) && how.includes(ex.base) && vals.every(isNum)) {
            const added = vals.reduce((a, v) => a + v, 0);
            st[sec][key] += sec === 'cashFlow' && key === 'capitalExpenditure' ? -added : added;
            const stamp = `exception: separate face lines added (${ex.add.join(' + ')}; ${ex.evidence}; reviewed ${ex.reviewed})`;
            origin[path] = `${how} + ${ex.add.join(' + ')} (${stamp})`;
            derivedFields[path] = stamp;
        } else {
            origin[path] = `${how}; exception not applied (expected base ${ex.base} and ${ex.add.join(', ')} tagged; review the row)`;
        }
    }
    // a line printed on several face lines under company-specific tags (data-exceptions.js FACE_LINES): the named lines
    // summed by tag, only when the field is blank; each line's first printed copy counts (a combined 10-K repeats the
    // subsidiary's statement after the parent's). All lines must be printed, else not applied and the stamp says so.
    for (const [path, ex] of Object.entries(T ? FACE_LINES[T] || {} : {})) {
        const [sec, key] = path.split('.');
        if (isNum(st[sec][key])) continue;
        const rows = faceRows?.[ex.statement] || [];
        const found = ex.lines.map((t) => rows.find((r) => `${r.prefix}:${r.element}` === t && !r.dimensional && typeof r.value === 'number'));
        if (found.every(Boolean)) {
            const stamp = `exception: printed lines summed (${found.map((r) => `"${r.label}"`).join(' + ')}; ${ex.evidence}; reviewed ${ex.reviewed})`;
            set(path, found.reduce((a, r) => a + Math.abs(r.value), 0) * ex.sign, stamp);
            derivedFields[path] = stamp;
        } else {
            origin[path] = `${origin[path] || label}; exception not applied (printed lines ${ex.lines.filter((_, k) => !found[k]).join(', ')} not found; review the row)`;
        }
    }
    const invEx = T ? INVENTORY_COMPANY_TAG[T] : null;
    if (invEx && !isNum(st.balance.inventory)) {
        const stamp = `exception: inventory under a company-specific tag, missing (${invEx.evidence}; reviewed ${invEx.reviewed})`;
        origin['balance.inventory'] = `${label}, ${stamp}`;
        derivedFields['balance.inventory'] = stamp;
    } else if (!isNum(st.balance.inventory)) {
        // Inventory guard (B3 iii): no inventory tag this year is "no inventory" only for a company that never
        // tagged it; a standard inventory tag in an earlier 10-K balance sheet makes it MISSING, stamped.
        const tags = [...TAGS['balance.inventory'].chain, INVENTORY_PARTS.airline, INVENTORY_PARTS.energyTotal, ...INVENTORY_PARTS.energyParts, ...INVENTORY_PARTS.supplies];
        // only the two previous 10-Ks count (revision 16, decision 2026-10-14): their balance-sheet dates
        const priorEnds = new Set([...new Set(usd(gaap, 'Assets').filter((f) => ANNUAL.has(f.form) && !f.start && f.end < end).map((f) => f.end))].sort().reverse().slice(0, 2));
        let last = null;
        for (const t of tags) for (const f of usd(gaap, t)) {
            if (!ANNUAL.has(f.form) || f.start || !priorEnds.has(f.end) || !isNum(f.val)) continue;
            if (!last || f.end > last.end) last = { end: f.end, tag: t };
        }
        if (last) {
            const stamp = `missing: inventory tagged in FY${last.end.slice(0, 4)} (${last.end}, ${last.tag}), absent in FY${end.slice(0, 4)} (${end})`;
            origin['balance.inventory'] = `${label}, ${stamp}`;
            derivedFields['balance.inventory'] = stamp;
        } else {
            origin['balance.inventory'] = `${label}, no inventory line in the filing (no standard inventory tag in this or the two previous 10-Ks)`;
        }
    }
    // computed lines (statements/lineRules.js, shared with the upload adapter)
    { const g = LINE_RULES.grossProfit.of(st); if (g != null) set(LINE_RULES.grossProfit.path, g, LINE_RULES.grossProfit.how); }
    if (isNum(c.operatingCashFlow) && isNum(c.capitalExpenditure)) set(LINE_RULES.freeCashFlow.path, LINE_RULES.freeCashFlow.compute(c.operatingCashFlow, c.capitalExpenditure), LINE_RULES.freeCashFlow.how);

    const profile = {
        symbol: ticker, companyName: filedName, cik: String(companyfacts.cik ?? '').padStart(10, '0'),
        sic: submissions?.sic ?? null, sicDescription: submissions?.sicDescription ?? null,
        ...classify(ticker, submissions?.sic, companyfacts.cik)
    };
    const statements = {
        profile, ...st, ratios: {},
        period: { end, fiscalYear: period.fy ?? null, form: period.form, accession: period.accn, filed: period.filed },
        currency: 'USD', source: 'SEC', fetchedAt,
        sources: { statements: { period: 'FY', date: end, fiscalYear: period.fy != null ? String(period.fy) : null }, fetchedAt, fields: { ...derivedFields }, origin, linesVersion: LINES_VERSION }
    };
    assertScorable(statements);
    // runtime data checks (identities and context against the facts and EDGAR's filing list): reported, never scored
    // a face-line fallback must not make an identity check fail: each one that does is reverted (and stamped)
    if (faceFilled.length) {
        const failedNames = (x) => new Set(identities(x).filter((r) => r.status === 'failed').map((r) => r.name));
        const without = structuredClone(statements);
        for (const p of faceFilled) { const [a, b] = p.split('.'); delete without[a][b]; }
        const base = failedNames(without);
        for (const p of faceFilled) {
            const now = failedNames(statements);
            if (![...now].some((n) => !base.has(n))) break;
            const [a, b] = p.split('.');
            const trial = structuredClone(statements); delete trial[a][b];
            if ([...failedNames(trial)].length < now.size) {
                delete statements[a][b];
                statements.sources.origin[p] = `${label}, not read: the printed statement's line (company-specific tag) fails an identity check`;
                delete statements.sources.fields[p];
                // lines computed from it go too
                if (p === 'cashFlow.capitalExpenditure' && /operating cash flow \+ capex/.test(statements.sources.origin['cashFlow.freeCashFlow'] || '')) { delete statements.cashFlow.freeCashFlow; delete statements.sources.origin['cashFlow.freeCashFlow']; }
                if (p === 'income.revenue' && /revenue - cost of revenue/.test(statements.sources.origin['income.grossProfit'] || '')) { delete statements.income.grossProfit; delete statements.sources.origin['income.grossProfit']; }
            }
        }
    }
    // revision 28 (docs/data-quality-step0-2026-10.md): key lines still blank read from the printed statements by role and
    // label (statements/faceRoles.js); without the printed statements, or for a statement the rendering does not hold,
    // the lines stay as the tag rules above leave them
    if (faceRows) applyFaceRoles(statements, { rows: faceRows });
    // revision 34 (sec-tags.js BANK): a bank's balance sheet is refused, like the other companies the model does not describe
    {
        const first = (tags) => tags.map((t) => val(t, 'I')).find(isNum);
        const deposits = first(BANK.deposits) ?? (BANK.depositParts.some((t) => isNum(val(t, 'I'))) ? BANK.depositParts.reduce((a, t) => a + (val(t, 'I') || 0), 0) : null);
        // the printed loans line where no loans tag is filed (revision 46, BANK.faceLoans): net loans before total loans
        const faceLoans = () => { const rows = (faceRows?.balance || []).filter((r) => !r.dimensional && isNum(r.value) && r.value > 0 && BANK.faceLoans.element.test(r.element) && BANK.faceLoans.label.test(String(r.label || '').trim())); return (rows.find((r) => /^net /i.test(String(r.label).trim())) || rows[0])?.value; };
        const loans = first(BANK.loans) ?? faceLoans(), L = statements.balance.totalLiabilities, A = statements.balance.totalAssets;
        // bankLines (the upload equivalence test only): the deposit and loan lines the rule read, kept on the statements
        // and on the refusal, so the upload path's bank refusal is held to this one
        const lines = bankLines ? { deposits: isNum(deposits) ? deposits : null, loans: isNum(loans) ? loans : null } : null;
        if (lines) statements.bankLines = lines;
        if (bankTest({ deposits, loans, totalLiabilities: L, totalAssets: A }, BANK).bank) {
            throw new NoStatementsError('bank', `${name}: reports as a bank (deposits ${Math.round(100 * deposits / L)}% of liabilities, loans ${Math.round(100 * loans / A)}% of assets); banks need other ratios (capital, reserves, deposits) and are outside the model.`, { ticker, ...(lines ? { bankLines: lines, statements } : {}) });
        }
    }
    // revision 47 (refusalOf): the Master's exclusions by code, managed care, and a code Keen does not list ("classification
    // needed", never a fallback); a reviewed classification wins, except managed care. Replaces revision 46's SIC list.
    {
        // classificationRefusals: false only in tests and measurements that read a refused company's statements (the
        // managed-care fixtures' reading tests); production always refuses
        // an earlier 10-K read for history (priorRead) is data only: the current 10-K's read decides the refusal
        const no = classificationRefusals && !priorRead ? refusalOf(statements.profile) : null;
        // the reason once (owner, 2026-10-23): the page shows this message with no second explanation
        const sub = statements.profile.subsector;
        if (no) throw new NoStatementsError(no.code, no.code === 'classification-needed'
            ? `${name}: ${no.what}; a reviewed classification is needed before it can be scored.`
            : no.what === 'managed care' ? `${name}: managed care is not scored for now.`
              : `${name}: not scored. Its sub-sector, ${sub?.name ?? no.reason}${sub?.code ? ` (${sub.code})` : ''}, needs other ratios and is outside the model.`, { ticker, reason: no.reason, subsector: statements.profile.subsector ?? null, ...(bankLines ? { statements } : {}) });
    }
    // a reviewed reading of this filing (data-exceptions.js FILING_READINGS, 2026-10-21): its tags disagree with its printed
    // statements; the record names the page. asPrinted rows change no line (the runtime check reads them)
    const reading = FILING_READINGS[statements.period.accession];
    if (reading) {
        const o = statements.sources.origin, note = `reviewed record ${reading.reviewed}: ${reading.evidence}`;
        if (reading.kind === 'balanceScale') {
            for (const [k, v] of Object.entries(statements.balance)) if (isNum(v)) { statements.balance[k] = v * reading.factor; o[`balance.${k}`] = `${o[`balance.${k}`] || label} x ${reading.factor.toLocaleString('en-US')} (${note})`; statements.sources.fields[`balance.${k}`] = reading.label; }
        } else if (reading.kind === 'tagNotRead') {
            const [sec, key] = reading.field.split('.');
            statements[sec][key] = reading.printed;
            o[reading.field] = `${label}, read as printed, ${reading.printed} (tag ${reading.tag} not read; ${note})`;
            statements.sources.fields[reading.field] = reading.label;
            if (reading.field === 'income.revenue' && /revenue - cost of revenue/.test(o['income.grossProfit'] || '')) {
                if (isNum(statements.income.costOfRevenue)) statements.income.grossProfit = statements.income.revenue - statements.income.costOfRevenue; else { delete statements.income.grossProfit; delete o['income.grossProfit']; }
            }
        } else if (reading.kind === 'otherTag') {
            if (/reviewed record/.test(o[reading.field] || '')) statements.sources.fields[reading.field] = reading.label;
        } else if (reading.kind === 'printedSum') {
            const parts = reading.tags.map((t) => val(t, 'I'));
            if (parts.every(isNum)) {
                const [sec, key] = reading.field.split('.');
                statements[sec][key] = parts.reduce((a, x) => a + x, 0);
                o[reading.field] = `${label}, sum of ${reading.tags.join(' + ')} (the printed total is wrong; ${note})`;
                statements.sources.fields[reading.field] = reading.label;
            }
        }
    }
    // revision 42 (sec-tags.js SCALE): D&A and capex candidates above total assets are not read (a tag filed at the wrong
    // scale); only where the tag rules above read the line, and not where the balance sheet itself is at another scale
    if (SCALE.aboveTotalAssets && !scaleMismatch(statements)) {
        const ta = statements.balance.totalAssets, c = statements.cashFlow, o = statements.sources.origin;
        if (isNum(ta) && isNum(c.depreciationAndAmortization) && c.depreciationAndAmortization > ta && /largest D&A candidate/.test(o['cashFlow.depreciationAndAmortization'] || '')) {
            const cands = DA.totals.filter((t) => isNum(val(t, 'D'))).map((t) => [val(t, 'D'), `tag ${t}`]);
            const parts = DA.parts.filter((t) => isNum(val(t, 'D')));
            if (parts.length) cands.push([parts.reduce((a, t) => a + val(t, 'D'), 0), parts.length > 1 ? `sum of ${parts.join(' + ')}` : `tag ${parts[0]}`]);
            const best = cands.filter(([v]) => v <= ta).reduce((m, x) => (!m || x[0] > m[0] ? x : m), null);
            const above = cands.filter(([v]) => v > ta).map(([v, h]) => `${h} ${Math.round(v / 1e5) / 10}M`).join(', ');
            if (best) { c.depreciationAndAmortization = best[0]; o['cashFlow.depreciationAndAmortization'] = `${label}, ${best[1]} (largest D&A candidate at or below total assets; not read, above total assets: ${above}, a tag filed at the wrong scale)`; }
            else { delete c.depreciationAndAmortization; o['cashFlow.depreciationAndAmortization'] = `${label}, not read: every D&A candidate is above total assets (${above}), a tag filed at the wrong scale`; }
        }
        if (isNum(ta) && isNum(c.capitalExpenditure) && Math.abs(c.capitalExpenditure) > ta && /^SEC .*, (tag|sum of)/.test(o['cashFlow.capitalExpenditure'] || '')) {
            const tot = CAPEX.totals.filter((t) => isNum(val(t, 'D'))).map((t) => [val(t, 'D'), `tag ${t}`]);
            const parts = CAPEX.parts.filter((t) => isNum(val(t, 'D')));
            const lr = val(CAPEX.lastResort, 'D');
            const cands = tot.length ? tot : parts.length ? [[parts.reduce((a, t) => a + val(t, 'D'), 0), parts.length > 1 ? `sum of ${parts.join(' + ')}` : `tag ${parts[0]}`]] : isNum(lr) && lr >= 0 ? [[lr, `tag ${CAPEX.lastResort}`]] : [];
            const best = cands.filter(([v]) => v <= ta).reduce((m, x) => (!m || x[0] > m[0] ? x : m), null);
            const above = cands.filter(([v]) => v > ta).map(([v, h]) => `${h} ${Math.round(v / 1e5) / 10}M`).join(', ');
            if (best) { c.capitalExpenditure = -best[0]; o['cashFlow.capitalExpenditure'] = `${label}, ${best[1]} (largest capex candidate at or below total assets; not read, above total assets: ${above}, a tag filed at the wrong scale)`; }
            else { delete c.capitalExpenditure; o['cashFlow.capitalExpenditure'] = `${label}, not read: every capex candidate is above total assets (${above}), a tag filed at the wrong scale`; }
            // free cash flow follows the capex it was built from
            if (/operating cash flow \+ capex/.test(o['cashFlow.freeCashFlow'] || '')) {
                if (isNum(c.operatingCashFlow) && isNum(c.capitalExpenditure)) c.freeCashFlow = c.operatingCashFlow + c.capitalExpenditure;
                else { delete c.freeCashFlow; delete o['cashFlow.freeCashFlow']; }
            }
        }
    }
    // revision 34 (sec-tags.js FCF_FROM_DA): capex not filed, D&A filed: free cash flow = operating cash flow - D&A, approximate
    {
        const R = LINE_RULES.freeCashFlowFromDA, v = R.of(statements);
        if (v != null) {
            statements.cashFlow.freeCashFlow = v;
            statements.sources.origin[R.path] = `${label}, ${R.how}`;
            statements.sources.fields[R.path] = R.stamp;
        }
    }
    // revision 34 (sec-tags.js ALL_LIABILITIES_CURRENT): no current-liabilities subtotal, every printed liability line current
    {
        const b = statements.balance;
        if (faceRows && !isNum(b.totalCurrentLiabilities) && isNum(b.totalCurrentAssets) && b.totalLiabilities > 0) {
            const rows = faceRows.balance.filter((r) => !r.dimensional);
            const ai = rows.findIndex((r) => r.prefix === 'us-gaap' && r.element === 'Assets');
            const li = rows.findIndex((r) => r.prefix === 'us-gaap' && r.element === 'Liabilities');
            const lines = ai >= 0 && li > ai ? rows.slice(ai + 1, li).filter((r) => typeof r.value === 'number' && r.value !== 0) : [];
            const sum = lines.reduce((a, r) => a + r.value, 0);
            if (lines.length && lines.every((r) => /Current$/.test(r.element)) && Math.abs(sum - b.totalLiabilities) <= ALL_LIABILITIES_CURRENT.tolerance * b.totalLiabilities) {
                const stamp = 'derived: total liabilities (every liability line on the printed balance sheet is current; no current-liabilities subtotal printed)';
                b.totalCurrentLiabilities = b.totalLiabilities;
                statements.sources.origin['balance.totalCurrentLiabilities'] = `${label}, ${stamp}`;
                statements.sources.fields['balance.totalCurrentLiabilities'] = stamp;
            }
        }
    }
    // the face's own revenue and cost lines (revision 16): when both equal File's figures, a negative gross margin
    // is as filed even without a GrossProfit tag (LCID, SPCE)
    const faceLine = (path) => {
        const tag = String(origin[path] || '').match(/tag (\w+)/)?.[1];
        const v = statements.income[path.split('.')[1]];
        return !!(faceRows && tag && isNum(v) && faceRows.income.some((r) => r.prefix === 'us-gaap' && r.element === tag && typeof r.value === 'number' && Math.abs(Math.abs(r.value) - Math.abs(v)) <= 0.01 * Math.abs(v)));
    };
    const faceConfirmsCost = faceLine('income.revenue') && faceLine('income.costOfRevenue');
    statements.dataChecks = dataChecks(statements, { gaap, submissions, faceConfirmsCost });
    // reading hints for the "not read from the filing" flag (revision 28, display only, outside the statements
    // fingerprint): net property and equipment, and whether the filer is a partnership (partners' capital, no retained
    // earnings line)
    {
        const ppe = ['PropertyPlantAndEquipmentNet', 'PropertyPlantAndEquipmentAndFinanceLeaseRightOfUseAssetAfterAccumulatedDepreciationAndAmortization', 'PublicUtilitiesPropertyPlantAndEquipmentNet']
            .map((t) => val(t, 'I')).find(isNum);
        const partnership = /partners|unitholders|limited partner|general partner|members' (equity|capital)/i.test((faceRows?.balance || []).map((r) => r.label).join(' | '))
            || /\bL\.?P\.?$|\bLP\b|Partners\b/.test(name || '');
        statements.readingHints = { ppeNet: isNum(ppe) ? ppe : null, partnership };
    }
    // debt maturing in year two (2026-10-17, docs/leverage-24m-step0-2026-10.md; display only, outside the statements
    // fingerprint): the 10-K's maturity table, when reported (58.5% of 10-Ks with long-term debt on the look-back)
    {
        const tag = YEAR_TWO_MATURITIES.find((t) => isNum(val(t, 'I')));
        if (tag) statements.debtMaturities = { yearTwo: val(tag, 'I'), tag };
    }
    // operating leases (2026-10-18, owner's decision on #73; display only, outside the statements fingerprint): the lease
    // (source: industry data; the citation is in Keen's private source register)
    // additional debt
    {
        const total = val('OperatingLeaseLiability', 'I'), cur = val('OperatingLeaseLiabilityCurrent', 'I'), non = val('OperatingLeaseLiabilityNoncurrent', 'I');
        // owner, 2026-10-22 (#196 rule B): no lease liability tag (MCD prints its lease lines under its own tags, operating and
        // finance leases together): the lessee maturity table, payments due less the undiscounted excess (the discount)
        const due = val('LesseeOperatingLeaseLiabilityPaymentsDue', 'I'), excess = val('LesseeOperatingLeaseLiabilityUndiscountedExcessAmount', 'I');
        const fromTable = !isNum(total) && !isNum(cur) && !isNum(non) && isNum(due) && isNum(excess) && due - excess > 0 ? due - excess : null;
        const liability = isNum(total) ? total : isNum(cur) || isNum(non) ? (cur || 0) + (non || 0) : fromTable;
        if (liability > 0) statements.leases = { liability, current: isNum(cur) ? cur : null, tag: isNum(total) ? 'OperatingLeaseLiability' : fromTable !== null ? 'the lease maturity table' : 'OperatingLeaseLiabilityCurrent + OperatingLeaseLiabilityNoncurrent' };
        // revision 44 (owner, 2026-10-21): the same figure as a balance-sheet line, scored as debt for the lease-heavy groups
        // (scoring-engine/leases.js); inside the statements fingerprint. Absent when not reported; the current portion only
        // when tagged (display)
        if (isNum(liability) && liability >= 0) {
            const o = (statements.sources ||= {}).origin ||= {};
            statements.balance.operatingLeaseLiabilities = liability;
            o['balance.operatingLeaseLiabilities'] = `${label}, ${isNum(total) ? 'tag OperatingLeaseLiability' : fromTable !== null ? 'LesseeOperatingLeaseLiabilityPaymentsDue - LesseeOperatingLeaseLiabilityUndiscountedExcessAmount (the lease maturity table: no lease liability tag)' : 'sum of OperatingLeaseLiabilityCurrent + OperatingLeaseLiabilityNoncurrent'}`;
            if (fromTable !== null) (statements.sources.fields ||= {})['balance.operatingLeaseLiabilities'] = 'derived: the lease maturity table (payments due less the discount)';
            if (isNum(cur) && cur >= 0) { statements.balance.operatingLeaseLiabilitiesCurrent = cur; o['balance.operatingLeaseLiabilitiesCurrent'] = `${label}, tag OperatingLeaseLiabilityCurrent`; }
        }
    }
    // air traffic liability, information only (outside the statements fingerprint, like goingConcern)
    const atl = faceRows ? airTrafficLine(faceRows.balance) : null;
    if (atl) statements.airTraffic = atl;
    // non-scoring standard lines (owner, 2026-10-20, brief 2.4; canonical.js CANONICAL_INFO_FIELDS; outside the statements
    // fingerprint): net property, plant and equipment, and depreciation on its own (never D&A: amortisation of intangibles
    // has nothing to do with fixed assets)
    {
        const ppeTag = EXTRA_LINES.propertyPlantEquipmentNet.find((t) => isNum(val(t, 'I')));
        const depTag = EXTRA_LINES.depreciation.find((t) => isNum(val(t, 'D')));
        const extra = { ...(ppeTag ? { propertyPlantEquipmentNet: val(ppeTag, 'I') } : {}), ...(depTag ? { depreciation: val(depTag, 'D') } : {}) };
        // a balance sheet tagged in other units (FILING_READINGS balanceScale): net PP&E is a balance-sheet line too
        if (reading?.kind === 'balanceScale' && isNum(extra.propertyPlantEquipmentNet)) extra.propertyPlantEquipmentNet *= reading.factor;
        const origin = { ...(ppeTag ? { propertyPlantEquipmentNet: `tag ${ppeTag}${reading?.kind === 'balanceScale' ? ` x ${reading.factor.toLocaleString('en-US')} (reviewed record ${reading.reviewed})` : ''}` } : {}), ...(depTag ? { depreciation: `tag ${depTag}` } : {}) };
        // work-order step 7, part A: the NEW ratios' lines (sec-tags.js NEW_RATIO_LINES), information only
        for (const [k, spec] of Object.entries(NEW_RATIO_LINES)) {
            let tag = spec.tags.find((t) => isNum(val(t, spec.kind))), v = tag ? val(tag, spec.kind) : null, how = tag ? `tag ${tag}` : null;
            if (!tag && spec.unsplit && !NEW_RATIO_LINES.contractLiabilitiesNoncurrent.tags.some((t) => isNum(val(t, 'I')))) {
                tag = spec.unsplit.find((t) => isNum(val(t, spec.kind))); if (tag) { v = val(tag, spec.kind); how = `tag ${tag} (unsplit; no noncurrent part tagged)`; }
            }
            if (!tag && spec.sumOf) { const parts = spec.sumOf.filter((t) => isNum(val(t, spec.kind))); if (parts.length) { v = parts.reduce((a, t) => a + val(t, spec.kind), 0); how = `sum of ${parts.join(' + ')}`; } }
            if (!isNum(v)) continue;
            if (spec.positive) v = Math.abs(v);
            if (spec.kind === 'I' && reading?.kind === 'balanceScale') { v *= reading.factor; how += ` x ${reading.factor.toLocaleString('en-US')} (reviewed record ${reading.reviewed})`; }
            extra[k] = v; origin[k] = how;
        }
        if (Object.keys(extra).length) statements.extraLines = { ...extra, origin };
    }
    // the prior year-end balance sheet (owner, 2026-10-20, brief 2.4; non-scoring, outside the fingerprint): the same 10-K's
    // comparative column, read by the same rules from this filing's facts only (never the previous 10-K); tag rules only,
    // since the printed statements hold the current column
    if (!priorRead) statements.prior = priorBalanceOf(companyfacts, period, { submissions, ticker, fetchedAt });
    return statements;
}

// The comparative column of the 10-K `period` came from: its facts only (accession), without the current year-end, so the
// prior year-end is the latest date left and every rule reads it as it reads the current year. Null when unreadable.
export function priorBalanceOf(companyfacts, period, opts = {}) {
    const keep = (f) => f.accn === period.accn && f.end !== period.end;
    const facts = {};
    for (const [tax, tags] of Object.entries(companyfacts.facts || {})) {
        facts[tax] = {};
        for (const [tag, d] of Object.entries(tags)) {
            const units = {};
            for (const [u, arr] of Object.entries(d.units || {})) { const a = arr.filter(keep); if (a.length) units[u] = a; }
            if (Object.keys(units).length) facts[tax][tag] = { ...d, units };
        }
    }
    try {
        const p = fromCompanyFacts({ ...companyfacts, facts }, { ...opts, faceTags: null, priorRead: true });
        if (p.period.accession !== period.accn) return null;
        const balance = Object.fromEntries(PRIOR_FIELDS.filter((k) => k !== 'propertyPlantEquipmentNet' && isNum(p.balance[k])).map((k) => [k, p.balance[k]]));
        const ppe = p.extraLines?.propertyPlantEquipmentNet;
        return { periodEnd: p.period.end, balance: { ...balance, ...(isNum(ppe) ? { propertyPlantEquipmentNet: ppe } : {}) }, source: 'the 10-K\'s comparative column (its own facts)' };
    } catch { return null; }
}
