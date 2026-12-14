// Documentation for agents (owner, 2026-11-22; server/mcp.js): the app's Documentation (src/content/aboutDocument.js), one
// markdown text per section, rendered exactly as scripts/about-copy.mjs renders docs/documentation.md (mcp.test.js
// checks every section against the draft), so an agent reads what a signed-in user reads. Display content only: no
// scoring here. Rendered once per process.
import * as C from '../src/content/about.js';
import { fill } from '../src/content/aboutValues.js';
import { aboutDocument } from '../src/content/aboutDocument.js';

const esc = (s) => String(s).replace(/\|/g, '\\|');
const slug = (title) => title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/-$/, '');

// One section (index i of the document) as the draft's lines.
function renderSection(doc, s, i) {
  const L = [];
  const table = (head, rows) => { L.push(`| ${head.map(esc).join(' | ')} |`, `|${head.map(() => '---').join('|')}|`); for (const r of rows) L.push(`| ${r.map(esc).join(' | ')} |`); L.push(''); };
  const soon = (x) => (x ? ` (${C.COMING_SOON})` : '');
  L.push(`## ${i + 1}. ${s.title}${soon(s.soon)}`, '');
  for (const b of s.blocks) {
    if (b.t === 'p') L.push(b.text, '');
    else if (b.t === 'ul') { for (const x of b.items) L.push(`- ${x}`); L.push(''); }
    else if (b.t === 'dl') { for (const [t, d] of b.items) L.push(`- **${t}:** ${d}`); L.push(''); }
    else if (b.t === 'h3') L.push(`### ${b.text}${soon(b.soon)}`, '');
    else if (b.t === 'defs') { for (const d of b.items) L.push(`- **${d.term}:** ${d.text}`); L.push(''); }
    else if (b.t === 'table') table(b.head, b.rows);
    else if (b.t === 'entry') { L.push(`**${b.title}** (${b.sub})`, ''); for (const [t, d] of b.dl) L.push(`- ${t}: ${d}`); L.push(''); }
    else if (b.t === 'see') L.push(`${b.text}: ${b.links.map(([t, id]) => `${t} (section ${doc.findIndex((x) => x.id === id) + 1})`).join(', ')}.`, '');
    else if (b.t === 'industry') {
      const I = C.ABOUT_PAGE.industry;
      L.push(`#### ${b.name} (${b.sub})`, '');
      for (const sub of b.subsectors) {
        L.push(`**${sub.name}.** ${sub.risk}.${sub.note ? ` ${sub.note}` : ''}`, '');
        table([I.ratio, `${I.points} (${sub.pointsSource})`, I.better, I.size, I.excellent, I.good, I.fair, I.poor], sub.categories.flatMap((c) => [[`*${c.name} (${c.points} ${I.points.toLowerCase()})*`, '', '', '', '', '', '', ''],
          ...c.ratios.flatMap((r) => (r.rows.length ? r.rows.map((row, k) => [k ? '' : `${r.name}${r.sub ? `, ${r.sub}` : ''}`, k ? '' : r.points, k ? '' : r.better, row.note ? `${row.size} (${row.note})` : row.size, ...row.values]) : [[r.name, r.points, r.better, r.none, '', '', '', '']]))]));
      }
    }
  }
  return L.join('\n');
}

let cached = null;
// [{ n, id, title, slug, uri, text }]
export function docSections() {
  if (cached) return cached;
  const doc = aboutDocument();
  cached = doc.map((s, i) => ({ n: i + 1, id: s.id, title: s.title, slug: `${i + 1}-${slug(s.title)}`, uri: `keen://documentation/${i + 1}-${slug(s.title)}`, text: renderSection(doc, s, i) }));
  return cached;
}

// The contents: title, subtitle and one line per section with its resource URI.
export function docContents() {
  const head = [`# ${fill(C.ABOUT_PAGE.title)}`, '', fill(C.ABOUT_PAGE.subtitle), '', `## ${C.ABOUT_PAGE.contents}`, ''];
  return [...head, ...docSections().map((s) => `${s.n}. ${s.title}: ${s.uri}`), ''].join('\n');
}
