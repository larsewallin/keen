// Shared loader for the benchmark-session scripts (measurement only; never writes scoring files).
//
// Data path: the same as docs/liquidity-step0-2026-10.md. The browser's FMP cache (localStorage keys
// `pulse.fmpCache.v1:<TICKER>`, one { fetchedAt, raw } entry per calibration ticker) dumped to one JSON
// object { TICKER: { fetchedAt, raw } }. To make the dump, run in the app's page (dev server) console:
//   const o = {}; for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i);
//     if (k.startsWith('pulse.fmpCache.v1:')) o[k.slice(18)] = JSON.parse(localStorage.getItem(k)); }
//   copy(JSON.stringify(o));
// and save it to a file. The dump is FMP data and is not committed. Pass its path with --cache <file>.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const E = await import(path.join(ROOT, 'scoring-engine/index.js'));
const { normalizeRaw } = await import(path.join(ROOT, 'src/lib/fmp.js'));
const { CALIBRATION_COMPANIES } = await import(path.join(ROOT, 'server/calibration/companies.js'));
const { ratingToScore } = await import(path.join(ROOT, 'src/lib/ratings.js'));

export function arg(name, fallback = null) {
    const i = process.argv.indexOf(name);
    return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}
export function loadCompanies(cachePath) {
    if (!cachePath || !fs.existsSync(cachePath)) throw new Error('pass --cache <file>: the dumped browser FMP cache (see the header of scripts/benchmark-lib.mjs)');
    const cache = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
    return CALIBRATION_COMPANIES.map((c) => {
        const entry = cache[c.ticker] ?? (c.formerTicker ? cache[c.formerTicker] : undefined);   // VISN: cached as COMM
        if (!entry) throw new Error(`no cached data for ${c.ticker}`);
        return { t: c.ticker, fin: normalizeRaw(entry.raw), fetchedAt: entry.fetchedAt, rating: c.externalRating || null,
            implied: c.externalRating ? ratingToScore[c.externalRating] : null, orig22: !!c.externalRating && c.ticker !== 'RRX' };
    });
}
// Every ticker in a dump (step 2: the 52 plus the fetched universe). Calibration tickers carry their rating.
export function loadDump(cachePath) {
    if (!cachePath || !fs.existsSync(cachePath)) throw new Error('pass --cache <file>: the dump (see the header of this file)');
    const cache = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
    const cal = new Map(CALIBRATION_COMPANIES.map((c) => [c.ticker, c]));
    return Object.entries(cache).map(([t, v]) => {
        const c = cal.get(t);
        return { t, fin: normalizeRaw(v.raw), fetchedAt: v.fetchedAt, calibration: !!c, rating: c?.externalRating || null,
            implied: c?.externalRating ? ratingToScore[c.externalRating] : null, orig22: !!c?.externalRating && t !== 'RRX' };
    });
}
// LOWER_IS_BETTER, read from calculateScore.js itself (single source).
export const LOWER_IS_BETTER = (() => {
    const src = fs.readFileSync(path.join(ROOT, 'scoring-engine/calculateScore.js'), 'utf8');
    const m = src.match(/const LOWER_IS_BETTER = new Set\(\[([^\]]*)\]\)/);
    if (!m) throw new Error('LOWER_IS_BETTER not found in calculateScore.js');
    return new Set([...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]));
})();
export const SCORED = Object.values(E.CATEGORY_RATIOS).flat();                 // the 22 scored ratios
const { SAME_IN_EVERY_GROUP } = await import(path.join(ROOT, 'scoring-engine/industries.js'));
export const SHARED = new Set(SAME_IN_EVERY_GROUP);                   // same bands in every bucket
export const BUCKETS = Object.keys(E.COMPLETE_INDUSTRY_BENCHMARKS);
export const industryOf = (d) => E.detectIndustry(d.profile.sector, d.profile.industry);
export function quiet(fn) { const a = console.log, b = console.warn; console.log = console.warn = () => {}; try { return fn(); } finally { console.log = a; console.warn = b; } }
export const score = (d) => quiet(() => E.calculateFullScore(structuredClone(d), industryOf(d)));
export function mae(rows) {
    const st = (f) => { const r = rows.filter(f); const e = r.map((x) => Math.abs(x.total - x.implied));
        return { n: r.length, mae: +(e.reduce((a, b) => a + b, 0) / r.length).toFixed(2), w5: e.filter((x) => x <= 5).length, w10: e.filter((x) => x <= 10).length }; };
    return { orig22: st((x) => x.orig22), all23: st((x) => x.implied !== null) };
}
// Percentile (linear between order statistics). Infinite values (defined zeros such as FCF/Debt with no
// debt) rank at the end; an interpolation touching one returns it.
export function percentile(xs, p) {
    const a = [...xs].sort((x, y) => x - y);
    if (!a.length) return null;
    const i = (a.length - 1) * p, lo = Math.floor(i), hi = Math.ceil(i);
    if (lo === hi || a[lo] === a[hi]) return a[lo];
    if (!Number.isFinite(a[lo]) || !Number.isFinite(a[hi])) return i - lo < 0.5 ? a[lo] : a[hi];
    return a[lo] + (a[hi] - a[lo]) * (i - lo);
}
// Percentile rank of x in xs: share below plus half the share equal (0..1).
export function pctRank(xs, x) {
    const below = xs.filter((v) => v < x).length, eq = xs.filter((v) => v === x).length;
    return (below + eq / 2) / xs.length;
}
// The fixed rule: higher is better -> p80 / p60 / p40 / p20; lower is better -> p20 / p40 / p60 / p80.
export function ruleBands(xs, key) {
    const q = LOWER_IS_BETTER.has(key) ? [0.2, 0.4, 0.6, 0.8] : [0.8, 0.6, 0.4, 0.2];
    const [excellent, good, fair, poor] = q.map((p) => percentile(xs, p));
    return { excellent, good, fair, poor };
}
// Seeded PRNG (mulberry32) for reproducible subsets.
export function rng(seed) {
    return () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
