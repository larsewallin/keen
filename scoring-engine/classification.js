// Keen's sub-sectors (owner, 2026-10-22; the Keen Consolidated Master v1.0, work-order step 1, Mapping fix 16): a company's
// SIC code (SEC) or NAICS 2022 code (uploads) gives its sub-sector and its band group directly from the generated code
// file (industryCodes.js), not through sector / industry strings. A reviewed classification (the calibration companies'
// CLASSIFICATION rows and INDUSTRY_REVIEWED, statements/data-exceptions.js) keeps its strings and wins: industryOf reads
// them through detectIndustry, as before. Statements read before revision 47 carry no sub-sector: their strings are read.
// Pure; no network, clock or console.
import { SUBSECTORS, SIC_RANGES, SIC_BLANK, NAICS_PREFIXES } from './industryCodes.js';
import { detectIndustry } from './industries.js';

// The SIC range holding a code: { id, group } (group null for a refused sub-sector); null for a code no row lists.
// A blank or zero code is the nonclassifiable sub-sector's (X8).
export function sicEntry(sic) {
    const n = Number(sic);
    if (sic == null || String(sic).trim() === '' || !Number.isFinite(n) || n <= 0) return SIC_BLANK ? { id: SIC_BLANK, group: null } : null;
    let lo = 0, hi = SIC_RANGES.length - 1;
    while (lo <= hi) {
        const mid = (lo + hi) >> 1, r = SIC_RANGES[mid];
        if (n < r[0]) hi = mid - 1; else if (n > r[1]) lo = mid + 1; else return { id: r[2], group: r[3] };
    }
    return null;
}
// The longest listed NAICS prefix: the sub-sector id, or null.
export function naicsEntry(code) {
    const c = String(code ?? '').trim();
    if (!/^\d{2,6}$/.test(c)) return null;
    for (let k = c.length; k >= 2; k--) { const id = NAICS_PREFIXES[c.slice(0, k)]; if (id) return { id, group: SUBSECTORS[id].status === 'scored' ? SUBSECTORS[id].group : null }; }
    return null;
}

// A company's sub-sector from a code: { id, name, industry, status, reason?, code } for the profile (profile.subsector), or
// null when the code is not listed ("classification needed").
export function subsectorOf({ sic = null, naics = null, choice = null } = {}) {
    let e = null, code = null;
    if (choice != null && SUBSECTORS[choice]) { e = { id: choice }; code = `chosen: ${choice}`; }
    else if (naics != null && String(naics).trim() !== '') { e = naicsEntry(naics); code = `NAICS ${String(naics).trim()}`; }
    else { e = sicEntry(sic); code = sic == null || String(sic).trim() === '' || Number(sic) <= 0 ? 'SIC blank' : `SIC ${Number(sic)}`; }
    if (!e) return null;
    const s = SUBSECTORS[e.id];
    return { id: s.id, name: s.name, industry: s.industry, status: s.status, ...(s.reason ? { reason: s.reason } : {}), code };
}

// The band group of a profile (the engine's industry key): from the code file for a sub-sector classified by code; from
// the reviewed strings otherwise (detectIndustry); from the reviewed code for a row placed by one (asSic). The SIC range's group, so each code keeps the group it had before
// revision 47 (owner, 2026-10-22: step 1 moves no company to another band group). null for a refused sub-sector.
export function industryOf(profile) {
    const p = profile || {};
    const src = p.classification?.source;
    const sub = p.subsector;
    // a reviewed code (sub.asSic; revision 47, owner 2026-10-22): read like a company filed under that code
    if (sub?.id && (sub.asSic != null || (src !== 'override' && src !== 'reviewed'))) {
        const s = SUBSECTORS[sub.id];
        if (!s || s.status !== 'scored') return null;
        const m = sub.asSic != null ? [null, String(sub.asSic)] : String(sub.code || '').match(/^SIC (\d+)$/);
        if (m) return sicEntry(m[1])?.group ?? s.group;
        return s.group;
    }
    return detectIndustry(p.sector, p.industry);
}
