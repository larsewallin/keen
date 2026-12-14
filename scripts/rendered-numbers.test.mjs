// Number display (owner, 2026-10-19): no number on a rendered page has more than 2 decimals. Points have at most 2,
// ratios 2, percentages 1, money as formatted. Renders the real pages to HTML with Vite's module loader and React's server
// renderer: files opened on snapshot statements (every file tab), the Admin breakdown, Scored companies and About; then
// scans the visible text. Run by `npm test` (no network: statements come from the committed snapshot and fixtures).
import fs from 'node:fs';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const root = new URL('..', import.meta.url).pathname;
const vite = await createServer({ root, configFile: false, logLevel: 'error', server: { middlewareMode: true, hmr: false }, appType: 'custom', css: { modules: false } });
let failed = 0;
const out = (s) => process.stdout.write(s);
try {
  // a browser-like global store for the contract (in memory)
  const storage = await vite.ssrLoadModule('/src/lib/storage.js');
  storage.useStore(new storage.MemoryStore());
  const contract = await vite.ssrLoadModule('/src/lib/fileContract.js');
  const FilePage = (await vite.ssrLoadModule('/src/pages/FilePage.jsx')).default;
  const AboutPage = (await vite.ssrLoadModule('/src/pages/AboutPage.jsx')).default;
  const Rated = (await vite.ssrLoadModule('/src/pages/RatedCompaniesPage.jsx')).default;
  const ScoreBreakdown = (await vite.ssrLoadModule('/src/components/ScoreBreakdown.jsx')).default;
  const engine = await vite.ssrLoadModule('/scoring-engine/index.js');

  const snapshot = JSON.parse(fs.readFileSync(new URL('../src/data/statementsSnapshot.json', import.meta.url), 'utf8'));
  // a refused company (managed care by its code, owner 2026-10-23) is never opened in the app: not rendered here either
  const { refusalOf } = await vite.ssrLoadModule('/statements/sec-adapter.js');
  const entries = Object.entries(snapshot.companies || snapshot.statements || {}).filter(([, e]) => (e.statements || e).income && !refusalOf((e.statements || e).profile));
  const quiet = async (f) => { const { log, warn, info } = console; console.log = console.warn = console.info = () => {}; try { return await f(); } finally { Object.assign(console, { log, warn, info }); } };

  const pages = [];
  for (const [ticker, e] of entries) {
    const statements = e.statements || e;
    const opened = await quiet(() => contract.openFile(ticker, { source: 'sec', statements, fetchedAt: statements.fetchedAt ?? null }));
    for (const tab of ['score', 'statements', 'adjustments', 'sources']) {
      pages.push([`${ticker} ${tab}`, await quiet(() => renderToStaticMarkup(React.createElement(FilePage, { id: opened.file_id, tab })))]);
    }
    const data = structuredClone(statements);
    const industry = engine.detectIndustry(data.profile?.sector, data.profile?.industry);
    const score = await quiet(() => engine.calculateFullScore(data, industry));
    pages.push([`${ticker} breakdown`, await quiet(() => renderToStaticMarkup(React.createElement(ScoreBreakdown, { result: { score, industry, expectedRating: null } })))]);
  }
  pages.push(['Scored companies', await quiet(() => renderToStaticMarkup(React.createElement(Rated, {})))]);
  pages.push(['About', await quiet(() => renderToStaticMarkup(React.createElement(AboutPage, {})))]);

  // visible text: tags and attribute values out; dates, accession numbers, versions and tags with dots are not decimals
  const text = (html) => html.replace(/<(script|style)[\s\S]*?<\/\1>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/&[a-z#0-9]+;/gi, ' ');
  const LONG = /(?<![\d.])\d+\.\d{3,}(?![\d.])/g;
  // Named exceptions (owner, 2026-10-19): (1) a multiplier keeps 3 decimals, written ×0.985; (2) on the About page, the
  // statistics keep theirs: an AUC (0.904, 3 decimals) and a difference in AUC (+0.0023, 4 decimals), values between
  // -1 and 1. Nothing else may have more than 2 decimals.
  const EXCEPTIONS = {
    multiplier: (t, m) => t[m.index - 1] === '×' && /^\d\.\d{3}$/.test(m[0]),
    aucStatistic: (t, m, name) => name === 'About' && /^0\.\d{3,4}$/.test(m[0])
  };
  const bad = [], allowed = { multiplier: 0, aucStatistic: 0 };
  for (const [name, html] of pages) {
    const t = text(html);
    for (const m of t.matchAll(LONG)) {
      const ok = Object.entries(EXCEPTIONS).find(([, f]) => f(t, m, name));
      if (ok) { allowed[ok[0]]++; continue; }
      bad.push(`${name}: "${t.slice(Math.max(0, m.index - 50), m.index + m[0].length + 10).trim()}"`);
    }
  }
  out(`  named exceptions: ${allowed.multiplier} multipliers, ${allowed.aucStatistic} AUC statistics (About)\n`);
  out(`\nrendered numbers: ${pages.length} pages from ${entries.length} companies\n`);
  if (bad.length) { failed++; out(`  ✗ ${bad.length} numbers with more than 2 decimals, e.g.\n${[...new Set(bad)].slice(0, 25).map((b) => `    ${b}`).join('\n')}\n`); }
  else out('  ✓ no rendered number has more than 2 decimals\n');
} finally { await vite.close(); }
out(`\n${failed ? 0 : 1} passed, ${failed} failed\n`);
if (failed) process.exit(1);
