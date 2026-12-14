// Writes the favicons from the "Rising K" geometry (src/components/shell/brandMark.js; owner, 2026-10-23), with no image
// tool: favicon.svg (the 16-unit design), favicon-32.png and favicon.ico (16 px from the 16-unit design, 32 px from the
// mark), apple-touch-icon.png (180 px, opaque and square: iOS rounds the corners itself). The PNGs are drawn from signed
// distances (anti-aliased by coverage) and encoded with node:zlib. --check compares the drawn pixels and the SVG with
// the committed files (src/content/brand.test.js runs it).
//   node scripts/brand-icons.mjs [--check]
import fs from 'node:fs';
import zlib from 'node:zlib';
import { MARK, MARK_16, BRAND_COLORS, markSvg } from '../src/components/shell/brandMark.js';

const PUBLIC = new URL('../public/', import.meta.url);
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const clamp = (x) => Math.max(0, Math.min(1, x));
// signed distances, in grid units: a rounded rectangle, and a segment widened by a radius (a round-capped stroke)
function roundRect(px, py, x, y, w, h, r) {
  const qx = Math.abs(px - (x + w / 2)) - (w / 2 - r), qy = Math.abs(py - (y + h / 2)) - (h / 2 - r);
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}
function capsule(px, py, [x1, y1, x2, y2], r) {
  const dx = x2 - x1, dy = y2 - y1, t = clamp(((px - x1) * dx + (py - y1) * dy) / (dx * dx + dy * dy));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy)) - r;
}
// RGBA pixels of the mark drawn at `px` pixels; `square`: the tile fills the whole square (no transparent corners)
export function drawMark(g, px, { square = false } = {}) {
  const k = g.size / px, out = new Uint8Array(px * px * 4);
  const layers = [
    [hex(BRAND_COLORS.tile), (x, y) => (square ? -1 : roundRect(x, y, 0, 0, g.size, g.size, g.rx))],
    [hex(BRAND_COLORS.ink), (x, y) => roundRect(x, y, g.stem.x, g.stem.y, g.stem.w, g.stem.h, g.stem.rx)],
    [hex(BRAND_COLORS.ink), (x, y) => capsule(x, y, g.leg, g.stroke / 2)],
    [hex(BRAND_COLORS.sky), (x, y) => capsule(x, y, g.arm, g.stroke / 2)]   // the blue arm last
  ];
  for (let j = 0; j < px; j++) for (let i = 0; i < px; i++) {
    const x = (i + 0.5) * k, y = (j + 0.5) * k;
    let c = [0, 0, 0], a = 0;
    for (const [rgb, d] of layers) {
      const cov = clamp(0.5 - d(x, y) / k);   // coverage of the pixel from the distance in pixels
      if (!cov) continue;
      const na = cov + a * (1 - cov);
      c = c.map((v, n) => (rgb[n] * cov + v * a * (1 - cov)) / na);
      a = na;
    }
    out.set([...c.map((v) => Math.round(v)), Math.round(a * 255)], (j * px + i) * 4);
  }
  return out;
}

// PNG: RGBA, 8 bits, filter 0 on every row
const CRC = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (buf) => { let c = 0xFFFFFFFF; for (const b of buf) c = CRC[(c ^ b) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
const rows = (rgba, px) => Buffer.concat(Array.from({ length: px }, (_, j) => Buffer.concat([Buffer.from([0]), Buffer.from(rgba.subarray(j * px * 4, (j + 1) * px * 4))])));
export function png(rgba, px) {
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(px, 0); ihdr.writeUInt32BE(px, 4); ihdr.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(rows(rgba, px), { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}
// ICO with PNG images inside (every current browser reads them)
function ico(images) {
  const head = Buffer.alloc(6); head.writeUInt16LE(1, 2); head.writeUInt16LE(images.length, 4);
  let offset = 6 + 16 * images.length;
  const dir = images.map(([px, data]) => { const e = Buffer.alloc(16); e[0] = px; e[1] = px; e.writeUInt16LE(1, 4); e.writeUInt16LE(32, 6); e.writeUInt32LE(data.length, 8); e.writeUInt32LE(offset, 12); offset += data.length; return e; });
  return Buffer.concat([head, ...dir, ...images.map(([, d]) => d)]);
}
// the pixels inside a PNG (the first IDAT, inflated): --check compares pixels, not the deflate stream
const pixelsOf = (buf) => { let p = 8; while (p < buf.length) { const n = buf.readUInt32BE(p), t = buf.toString('ascii', p + 4, p + 8); if (t === 'IDAT') return zlib.inflateSync(buf.subarray(p + 8, p + 8 + n)); p += 12 + n; } return null; };

const p16 = drawMark(MARK_16, 16), p32 = drawMark(MARK, 32), p180 = drawMark(MARK, 180, { square: true });
const files = {
  'favicon.svg': { text: markSvg(MARK_16) },
  'favicon-32.png': { png: [p32, 32] },
  'apple-touch-icon.png': { png: [p180, 180] },
  'favicon.ico': { ico: [[16, p16], [32, p32]] }
};
if (process.argv.includes('--check')) {
  const stale = [];
  for (const [name, f] of Object.entries(files)) {
    const path = new URL(name, PUBLIC);
    if (!fs.existsSync(path)) { stale.push(name); continue; }
    const now = fs.readFileSync(path);
    if (f.text && now.toString('utf8') !== f.text) stale.push(name);
    if (f.png && !pixelsOf(now)?.equals(rows(...f.png))) stale.push(name);
    if (f.ico) {   // each image's pixels, in order
      const imgs = Array.from({ length: now.readUInt16LE(4) }, (_, i) => now.subarray(now.readUInt32LE(6 + i * 16 + 12), now.readUInt32LE(6 + i * 16 + 12) + now.readUInt32LE(6 + i * 16 + 8)));
      if (imgs.length !== f.ico.length || f.ico.some(([px, rgba], i) => !pixelsOf(imgs[i])?.equals(rows(rgba, px)))) stale.push(name);
    }
  }
  if (stale.length) { console.error(`public/ icons stale: ${stale.join(', ')}; run node scripts/brand-icons.mjs`); process.exit(1); }
  console.log('brand icons current');
} else {
  fs.mkdirSync(PUBLIC, { recursive: true });
  for (const [name, f] of Object.entries(files)) fs.writeFileSync(new URL(name, PUBLIC), f.text ?? (f.png ? png(...f.png) : ico(f.ico.map(([px, rgba]) => [px, png(rgba, px)]))));
  console.log(`wrote ${Object.keys(files).map((n) => `public/${n}`).join(', ')}`);
}
