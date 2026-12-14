import { MARK, markPaths } from './brandMark.js';

// The "Rising K" mark (owner, 2026-10-23; brandMark.js): on the navy sidebar and top bar the tile is --nav-active, on a
// light page (the sign-in page) --nav-bg; the blue arm (--brand-sky) is drawn last. Decorative: the wordmark names it.
export function Logo({ size = 28, tile = 'var(--nav-active)' }) {
  const { leg, arm } = markPaths(MARK), s = MARK.stem;
  return (
    <svg width={size} height={size} viewBox={`0 0 ${MARK.size} ${MARK.size}`} aria-hidden="true" focusable="false">
      <rect width={MARK.size} height={MARK.size} rx={MARK.rx} fill={tile} />
      <rect x={s.x} y={s.y} width={s.w} height={s.h} rx={s.rx} fill="#FFFFFF" />
      <path d={leg} stroke="#FFFFFF" strokeWidth={MARK.stroke} strokeLinecap="round" fill="none" />
      <path d={arm} stroke="var(--brand-sky)" strokeWidth={MARK.stroke} strokeLinecap="round" fill="none" />
    </svg>
  );
}
