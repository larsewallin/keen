// Operating leases in debt (scoring revision 44; owner, 2026-10-21, on #176 and #177; brief 2.8 (c);
// docs/scoring-revision-44-step0-2026-10.md). For the lease-heavy groups the operating lease liability
// (balance.operatingLeaseLiabilities: ASC 842, current plus non-current) counts as debt: the industry benchmark rows of
// debt / EBITDA and FCF / debt come from methodologies that put it there. Only debt changes: EBITDA and free cash flow
// stay as filed (the methodologies also take the lease cost out of EBITDA; Keen does not, which is stricter), and
// short-term debt, so the 12-month coverage, is unchanged (lease payments are already in operating cash flow). Debt that
// was not read at all (every debt line blank) stays unread. The groups and the SIC range are judgment (source register).
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

// Revision 101 (owner, 2026-10-25; docs/benchmark-levels-step0-2-2026-10.md, L0 + V7): the lease liability counts as debt in
// every industry where it is filed (`everyIndustry`), and debt / EBITDA reads EBITDA plus the operating lease cost
// (LEASE_ADJUSTED_EBITDA), as the published methodologies adjust both sides. The groups and SIC range below are revision
// 44's (retail, restaurants, airlines, transport), kept for the record.
export const LEASES_IN_DEBT = Object.freeze({
    everyIndustry: true,
    groups: Object.freeze(['Retail', 'Restaurants', 'Airlines']),
    // transport has no group of its own: railroads, trucking, water, air, pipelines and transport services, in any group
    sic: Object.freeze({ from: 4000, to: 4799 }),
    // the industries SIC 4000-4799 map to (statements/sic.js; leases.test.js checks it): a profile with no SIC code (an
    // upload classified by the user's industry choice) is transport by its industry instead
    transportIndustries: Object.freeze(['Integrated Freight & Logistics', 'Airlines, Airports & Air Services'])
});

export const leasesInDebtApplies = (data, group) => {
    if (LEASES_IN_DEBT.everyIndustry) return true;
    if (LEASES_IN_DEBT.groups.includes(group)) return true;
    const p = data?.profile || {}, sic = Number(p.sic);
    if (p.sic != null && String(p.sic).trim() !== '' && Number.isFinite(sic)) return sic >= LEASES_IN_DEBT.sic.from && sic <= LEASES_IN_DEBT.sic.to;
    return LEASES_IN_DEBT.transportIndustries.includes(p.industry);
};

// Revision 101: debt / EBITDA where the lease line counts as debt reads EBITDA + the operating lease cost (the filing's
// operating lease cost, extraLines.operatingLeaseCost); without that line EBITDA stays as filed and the ratio carries `note`
// Revision 101 (owner, 2026-10-25): a lease liability above total assets is a tagging scale error (BWX Technologies FY2023-2024
// tags $20.2B and $21.1B against total assets of about $3B and lease expense of $7-9M): it is not read as debt, and the data
// check "the lease liability is tagged at a different scale" fails on the score (statements/verify/checks.js)
export const LEASE_PLAUSIBILITY = Object.freeze({ maxShareOfTotalAssets: 1 });
export const leaseLiabilityImplausible = (data) => {
    const L = data?.balance?.operatingLeaseLiabilities, A = data?.balance?.totalAssets;
    return isNum(L) && isNum(A) && A > 0 && L > LEASE_PLAUSIBILITY.maxShareOfTotalAssets * A;
};

export const LEASE_ADJUSTED_EBITDA = Object.freeze({
    line: 'extraLines.operatingLeaseCost',
    note: 'Operating lease cost not in the filing: EBITDA not adjusted; the ratio may be understated.'
});

// The lease line counts as debt on these statements: the rule applies and there is a lease liability (withLeasesInDebt
// adds it only where some debt line was read; an additional-debt entry from the lease flag is ignored either way, so the
// lease is never counted twice: additionalDebt.js)
export const leaseLineCounted = (data, group) => {
    const L = data?.balance?.operatingLeaseLiabilities;
    return isNum(L) && L > 0 && !leaseLiabilityImplausible(data) && leasesInDebtApplies(data, group);
};

// The statements the ratios read: a copy with the lease in debt where the rule applies, and what was done (null when not)
export function withLeasesInDebt(data, group) {
    const b = data?.balance || {}, L = b.operatingLeaseLiabilities;
    if (!isNum(L) || !(L > 0) || !leasesInDebtApplies(data, group)) return { data, applied: null };
    if (leaseLiabilityImplausible(data)) return { data, applied: null };   // revision 101: above total assets, not read
    if (!isNum(b.totalDebt) && !isNum(b.shortTermDebt) && !isNum(b.longTermDebt)) return { data, applied: null };
    const before = b.totalDebt || (isNum(b.shortTermDebt) ? b.shortTermDebt : 0) + (isNum(b.longTermDebt) ? b.longTermDebt : 0);
    const nb = { ...b, leasesInDebt: true };   // read by sources.js (debt's inputs list the lease line)
    if (isNum(b.totalDebt) && b.totalDebt) {
        // debt is read from the total line: the lease is added there; short-term debt, where it was derived from that line,
        // keeps its value
        if (!isNum(b.shortTermDebt) && isNum(b.longTermDebt)) nb.shortTermDebt = Math.max(0, b.totalDebt - b.longTermDebt);
        nb.totalDebt = b.totalDebt + L;
    } else nb.longTermDebt = (isNum(b.longTermDebt) ? b.longTermDebt : 0) + L;
    return { data: { ...data, balance: nb }, applied: { lease: L, debtBefore: before, debtAfter: before + L } };
}
