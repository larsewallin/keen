// The residual industry effect behind Known limitations (external review round 1, 2026-10-19, on the revision 39 look-back;
// re-measured in brief 2.15's step 0, 2026-10-22, docs/residual-industry-2-15-step0-2026-10.md, run r215-r0: revision 45
// without the industry-risk multiplier): observed / expected hard events within 12 months, energy 2.54 and retail 2.10 on
// 10-Ks filed 2015-2021, stated on the About page as "about 2-2.5 times" (the owner's wording) for that period. It follows
// the cycle: on 10-Ks filed 2022-2025 energy 0.78 and retail 1.35, so a factor estimated from it was measured and not
// adopted (owner, 2026-10-22).
export const RESIDUAL_INDUSTRY = Object.freeze({
  low: 2, high: 2.5, period: '2015-2021', laterPeriod: '2022-2025',
  measured: { energy12: 2.54, retail12: 2.10, energy12Later: 0.78, retail12Later: 1.35 }
});
