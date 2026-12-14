// WCAG contrast of the design tokens (direction B, 2026-10-16) and the design rules the tokens carry:
// every text pair 4.5:1, borders, the focus ring and the bars 3:1 (WCAG 1.4.11); one self-hosted family with tabular
// numerals; amber and red only in the flag tokens. Run: node src/styles/tokens.test.js
import fs from 'node:fs';

const css = fs.readFileSync(new URL('./tokens.css', import.meta.url), 'utf8');
const t = Object.fromEntries([...css.matchAll(/--([a-z-]+):\s*(#[0-9A-Fa-f]{6})/g)].map((m) => [m[1], m[2]]));
const lum = (hex) => {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

let pass = 0, fail = 0;
const check = (ok, name) => { (ok ? pass++ : fail++); console.log(`  ${ok ? '✓' : '✗'} ${name}`); };

// [foreground, background, minimum, what]
const PAIRS = [
  ['ink', 'bg', 4.5, 'text on page'], ['ink', 'surface', 4.5, 'text on cards'],
  ['ink', 'surface-sunken', 4.5, 'text on sunken boxes'], ['ink', 'surface-good', 4.5, 'text on the current proposal'],
  ['muted', 'bg', 4.5, 'secondary text on page'], ['muted', 'surface', 4.5, 'secondary text on cards'],
  ['muted', 'surface-sunken', 4.5, 'secondary text on sunken boxes'],
  ['accent', 'surface', 4.5, 'links on cards'], ['accent', 'bg', 4.5, 'links on page'],
  ['#FFFFFF', 'accent', 4.5, 'button text on primary'], ['#FFFFFF', 'accent-dark', 4.5, 'button text on hover'],
  ['#FFFFFF', 'pill-high-fg', 4.5, 'danger button text'], ['#FFFFFF', 'nav-bg', 4.5, 'selected segment text'],
  ['nav-ink', 'nav-bg', 4.5, 'navigation text'], ['nav-muted', 'nav-bg', 4.5, 'navigation secondary'],
  ['nav-active-ink', 'nav-active', 4.5, 'active navigation item'],
  ['pill-high-fg', 'pill-high-bg', 4.5, 'high flag'], ['pill-medium-fg', 'pill-medium-bg', 4.5, 'medium flag'],
  ['pill-low-fg', 'pill-low-bg', 4.5, 'low flag and neutral status pills (Beta)'],
  ['pill-filed-fg', 'pill-filed-bg', 4.5, 'filed pill'], ['pill-agreed-fg', 'pill-agreed-bg', 4.5, 'positive pill'],
  ['pill-high-fg', 'surface', 4.5, 'error text on cards'], ['good', 'surface', 4.5, 'positive text'],
  ['line-strong', 'surface', 3, 'form borders (1.4.11)'], ['line-strong', 'bg', 3, 'form borders on page (1.4.11)'],
  ['accent', 'surface', 3, 'focus ring on cards (1.4.11)'], ['accent', 'bg', 3, 'focus ring on page (1.4.11)'],
  ['accent-light', 'nav-bg', 3, 'focus ring in navigation (1.4.11)'],
  ['brand-sky', 'nav-bg', 3, 'the mark\'s blue arm on the navy tile (1.4.11)'], ['brand-sky', 'nav-active', 3, 'the mark\'s blue arm on the sidebar tile (1.4.11)'],
  ['pill-high-fg', 'bg', 3, 'disclaimer outline on page (1.4.11)'], ['pill-high-fg', 'surface', 3, 'disclaimer outline on cards (1.4.11)'],
  ['bar', 'track', 3, 'category bar on its track (1.4.11)'], ['bar-low', 'track', 3, 'low-category bar on its track (1.4.11)'],
];
console.log('tokens: contrast');
for (const [f, b, min, what] of PAIRS) {
  const fg = f.startsWith('#') ? f : t[f], bg = t[b];
  if (!fg || !bg) { check(false, `${what}: token missing (${f} / ${b})`); continue; }
  const r = ratio(fg, bg);
  check(r >= min, `${what}: ${r.toFixed(2)}:1 (at least ${min}:1)`);
}

console.log('tokens: type and colour rules');
check(/--sans:\s*'Public Sans'/.test(css), 'one family: Public Sans');
check(/--mono:\s*var\(--sans\)/.test(css) && /--serif:\s*var\(--sans\)/.test(css), 'figures and headings use the same family');
check(/--numerals:\s*tabular-nums/.test(css), 'tabular numerals');
const main = fs.readFileSync(new URL('../main.jsx', import.meta.url), 'utf8');
check(/@fontsource\/public-sans/.test(main) && !/ibm-plex|source-serif/.test(main), 'self-hosted with @fontsource; IBM Plex and Source Serif gone');
const ui = fs.readFileSync(new URL('../components/ui.jsx', import.meta.url), 'utf8');
check(!/className="pill pill-(high|medium)">Beta</.test(ui), 'a Beta pill, where shown, never uses a flag colour');
check(/--disclaimer-line:\s*var\(--pill-high-fg\)/.test(css) && /\.beta-banner \{[^}]*border: 2px solid var\(--disclaimer-line\)/.test(fs.readFileSync(new URL('./app.css', import.meta.url), 'utf8')), 'the disclaimer box: a red outline from the high flag token');
// Amber / red hues (roughly 0-50 degrees, saturated) only in flag tokens.
const hue = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  if (d === 0) return { h: 0, s: 0 };
  let h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: (h * 60 + 360) % 360, s: d / (1 - Math.abs(max + min - 1)) };
};
const warm = Object.entries(t).filter(([, v]) => { const { h, s } = hue(v); return s > 0.35 && h <= 50; }).map(([k]) => k);
const FLAG_TOKENS = new Set(['pill-high-bg', 'pill-high-fg', 'pill-medium-bg', 'pill-medium-fg', 'bar-low']);
check(warm.every((k) => FLAG_TOKENS.has(k)), `amber and red only in flag tokens (${warm.join(', ')})`);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
