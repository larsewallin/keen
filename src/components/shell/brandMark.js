// The "Rising K" mark (owner, 2026-10-23): one geometry for the app's logo (Sidebar.jsx) and the favicons
// (scripts/brand-icons.mjs writes public/favicon.svg, favicon.ico, favicon-32.png and apple-touch-icon.png from it).
// A navy tile, a white stem and lower leg, and the blue upper arm drawn last; strokes with round caps.
export const BRAND_COLORS = Object.freeze({ tile: '#0B1F3F', tileOnNav: '#17325E', ink: '#FFFFFF', sky: '#2B94FF' });

// the mark on its 64-unit grid
export const MARK = Object.freeze({
  size: 64, rx: 15,
  stem: Object.freeze({ x: 17, y: 13, w: 8, h: 38, rx: 4 }),
  leg: Object.freeze([32, 31, 46, 50]),   // M32 31 L46 50
  arm: Object.freeze([27, 35, 46, 14]),   // M27 35 L46 14
  stroke: 8
});
// the 16 px favicon on its own 16-unit grid
export const MARK_16 = Object.freeze({
  size: 16, rx: 3.5,
  stem: Object.freeze({ x: 3.5, y: 2.5, w: 2.6, h: 11, rx: 1.3 }),
  leg: Object.freeze([8, 7.8, 11.8, 12.8]),
  arm: Object.freeze([6.6, 9, 11.8, 3.4]),
  stroke: 2.6
});

const line = ([x1, y1, x2, y2]) => `M${x1} ${y1} L${x2} ${y2}`;
export const markPaths = (g) => ({ leg: line(g.leg), arm: line(g.arm) });

// the mark as a standalone SVG document (the favicon)
export function markSvg(g, { tile = BRAND_COLORS.tile } = {}) {
  const { leg, arm } = markPaths(g), s = g.stem;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${g.size} ${g.size}" width="${g.size}" height="${g.size}">`
    + `<rect width="${g.size}" height="${g.size}" rx="${g.rx}" fill="${tile}"/>`
    + `<rect x="${s.x}" y="${s.y}" width="${s.w}" height="${s.h}" rx="${s.rx}" fill="${BRAND_COLORS.ink}"/>`
    + `<path d="${leg}" stroke="${BRAND_COLORS.ink}" stroke-width="${g.stroke}" stroke-linecap="round" fill="none"/>`
    + `<path d="${arm}" stroke="${BRAND_COLORS.sky}" stroke-width="${g.stroke}" stroke-linecap="round" fill="none"/>`
    + '</svg>\n';
}
