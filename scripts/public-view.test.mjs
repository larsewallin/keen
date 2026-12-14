// The public score (owner, 2026-11-08; docs/public-launch-step0-2026-11.md, part 1): renders the real pages with Vite's
// module loader and React's server renderer, on the committed snapshot's statements (no network), and checks that
//   - the public route's answer, opened by the browser (src/lib/publicScore.js), gives the same Filed score as the
//     contract on the same statements, and the request goes to /api/public-score with the robot check's token;
//   - the public view has the Score, Statements and Data sources tabs and nothing that writes: no Adjustments tab, no
//     link into a saved file, no feedback, review notes or entries, and the sign-up line where adjusting would be;
//   - the home page renders with its ticker box (no Documentation or About link since 2026-11-10: Documentation is for
//     signed-in users only, the About page was removed);
//   - the sign-in page is the name and the sign-in box only (owner, 2026-11-10).
// Run by `npm test`.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const root = new URL('..', import.meta.url).pathname;
const vite = await createServer({ root, configFile: false, logLevel: 'error', server: { middlewareMode: true, hmr: false }, appType: 'custom', css: { modules: false } });
const out = (s) => process.stdout.write(s);
let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); passed++; out(`  ✓ ${name}\n`); }
  catch (e) { failed++; out(`  ✗ ${name}\n      ${String(e.message).split('\n').slice(0, 6).join('\n      ')}\n`); }
}
const quiet = async (f) => { const { log, warn, info } = console; console.log = console.warn = console.info = () => {}; try { return await f(); } finally { Object.assign(console, { log, warn, info }); } };
try {
  const storage = await vite.ssrLoadModule('/src/lib/storage.js');
  storage.useStore(new storage.MemoryStore());
  const contract = await vite.ssrLoadModule('/src/lib/fileContract.js');
  const pubScore = await vite.ssrLoadModule('/src/lib/publicScore.js');
  const FilePage = (await vite.ssrLoadModule('/src/pages/FilePage.jsx')).default;
  const { PublicHome, PublicFrame } = await vite.ssrLoadModule('/src/pages/PublicPages.jsx');
  const { PUBLIC } = await vite.ssrLoadModule('/src/content/public.js');
  const { CONTACT_URL } = await vite.ssrLoadModule('/src/content/product.js');
  const { DISCLAIMER, BETA } = await vite.ssrLoadModule('/src/content/about.js');
  const { ContactLine, BetaBanner } = await vite.ssrLoadModule('/src/components/ui.jsx');
  const { refusalOf } = await vite.ssrLoadModule('/statements/sec-adapter.js');
  const snapshot = JSON.parse(fs.readFileSync(new URL('../src/data/statementsSnapshot.json', import.meta.url), 'utf8'));
  const entries = Object.entries(snapshot.companies || snapshot.statements || {}).filter(([, e]) => (e.statements || e).income && !refusalOf((e.statements || e).profile)).slice(0, 12);
  const text = (html) => html.replace(/<(script|style)[\s\S]*?<\/\1>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/&#x27;|&#39;/g, "'").replace(/&[a-z#0-9]+;/gi, ' ').replace(/\s+/g, ' ');

  out('\nthe public score\n');
  const opened = [];
  await test(`the public route's statements give the contract's Filed score (${entries.length} snapshot companies); the token goes with the request`, async () => {
    for (const [ticker, e] of entries) {
      const statements = e.statements || e;
      const sent = [];
      const fetchImpl = async (url, init) => { sent.push({ url, init }); return { ok: true, status: 200, json: async () => ({ statements: structuredClone(statements) }) }; };
      const id = await quiet(() => pubScore.openPublic(ticker, 'token-1', fetchImpl));
      assert.equal(sent.length, 1);
      assert.equal(sent[0].url, `/api/public-score?ticker=${encodeURIComponent(ticker)}`);
      assert.equal(sent[0].init.headers['X-Keen-Turnstile'], 'token-1');
      const direct = await quiet(() => contract.openFile(ticker, { source: 'sec', statements: structuredClone(statements), fetchedAt: statements.fetchedAt ?? null }));
      assert.equal(contract.getFile(id).baseScore.total, direct.score.total, ticker);
      assert.equal(pubScore.publicFileOf(ticker), id);
      // opened once per page load: the same ticker again sends nothing
      assert.equal(await pubScore.openPublic(ticker, 'token-2', fetchImpl), id);
      assert.equal(sent.length, 1);
      opened.push([ticker, id]);
    }
  });
  await test('a refused request keeps the route\'s code and message (the visitor limit)', async () => {
    const fetchImpl = async () => ({ ok: false, status: 429, json: async () => ({ error: { code: 'visitor-limit', message: 'You have scored the most companies allowed without an account for now.' } }) });
    await assert.rejects(pubScore.openPublic('ZZZZ', 't', fetchImpl), (e) => e.code === 'visitor-limit' && /without an account/.test(e.message));
  });
  await test('the public view: Score, Statements and Data sources only; nothing that writes; the sign-up line', async () => {
    for (const [ticker, id] of opened) {
      const pages = {};
      for (const tab of ['score', 'statements', 'sources']) pages[tab] = await quiet(() => renderToStaticMarkup(React.createElement(FilePage, { id, tab, publicTicker: ticker })));
      for (const [tab, html] of Object.entries(pages)) {
        const where = `${ticker} ${tab}`;
        assert.ok(!html.includes('#/file/'), `${where}: a link into a saved file`);
        assert.ok(!/id="tab-adjustments"/.test(html), `${where}: the Adjustments tab`);
        assert.ok(!text(html).includes('Send feedback'), `${where}: feedback`);
        assert.ok(!/<a[^>]*>fill it in<\/a>/.test(html), `${where}: a fill-in link`);
        assert.ok(!/<button[^>]*>(Re-score|Recompute|Write again)<\/button>/.test(html), `${where}: a button that writes`);
        assert.ok(/id="tab-score"/.test(html) && /id="tab-statements"/.test(html) && /id="tab-sources"/.test(html), `${where}: the three tabs`);
        assert.ok(html.includes(`#/company/${ticker}/sources`) || tab !== 'score' || !html.includes('details on Data sources'), `${where}: tab links under #/company`);
        assert.ok(!html.includes('#/company/') || !html.includes('/adjustments'), `${where}: an adjustments address`);
      }
      // the contact line stands where a feature needs an account (owner, 2026-11-09)
      assert.ok(!/Sign up to/.test(text(pages.score)), `${ticker}: no sign-up line (no open sign-up)`);
      assert.ok(pages.score.replace(/<[^>]+>/g, '').includes(`${PUBLIC.contactBefore}${PUBLIC.contactLink}${PUBLIC.contactAfter}`) && pages.score.includes(`href="${CONTACT_URL}"`), `${ticker}: the contact line on the Score tab`);
      assert.ok(text(pages.score).includes(DISCLAIMER), `${ticker}: the disclaimer under the score`);
      assert.ok(text(pages.score).includes(PUBLIC.publicNote), `${ticker}: the read-only note`);
      assert.ok(!/class="[^"]*summary-card/.test(pages.score) && !text(pages.score).includes('Review notes'), `${ticker}: review notes`);
    }
  });
  await test('signed in, the same file keeps its Adjustments tab and feedback (the public view changes nothing else)', async () => {
    const [, id] = opened[0];
    const html = await quiet(() => renderToStaticMarkup(React.createElement(FilePage, { id, tab: 'score' })));
    assert.ok(/id="tab-adjustments"/.test(html));
    assert.ok(text(html).includes('Send feedback'));
    assert.ok(!text(html).includes(PUBLIC.publicNote));
  });
  await test('the home page: the name and the ticker box, in the public frame; no Documentation or About link', async () => {
    const html = await quiet(() => renderToStaticMarkup(React.createElement(PublicFrame, null, React.createElement(PublicHome, { siteKey: 'site' }))));
    assert.ok(/<h1[^>]*>Keen<\/h1>/.test(html));
    assert.ok(/id="public-ticker"/.test(html));
    assert.ok(!html.includes('href="#/docs"') && !html.includes('href="#/about"'));
    assert.ok(html.includes('href="#/signin"'));
    assert.ok(text(html).includes(DISCLAIMER) && !text(html).includes('beta'), 'signed out: the box reads the disclaimer only');
    assert.ok(!html.includes('site"') || !html.includes('data-sitekey'), 'the site key is not rendered into the page');
  });
  await test('the contact line: the owner\'s wording, "Contact me on LinkedIn" opening the profile in a new tab; nothing without a link', async () => {
    assert.equal(CONTACT_URL, 'https://www.linkedin.com/in/larsewallin/');
    const html = renderToStaticMarkup(React.createElement(ContactLine, {}));
    assert.equal(html.replace(/<[^>]+>/g, ''), 'Want your own account, or to upload financial statements? Contact me on LinkedIn.');
    assert.ok(html.includes(`href="${CONTACT_URL}"`) && html.includes('target="_blank"') && html.includes('rel="noopener noreferrer"'));
    assert.equal(renderToStaticMarkup(React.createElement(ContactLine, { url: '' })), '');
  });
  await test('the home page and the Upload tab carry the contact line', async () => {
    const home = await quiet(() => renderToStaticMarkup(React.createElement(PublicHome, { siteKey: 'site' })));
    assert.ok(home.includes(`href="${CONTACT_URL}"`));
    const Upload = (await vite.ssrLoadModule('/src/pages/UploadPage.jsx')).default;
    const up = await quiet(() => renderToStaticMarkup(React.createElement(Upload, {})));
    assert.ok(up.includes(`href="${CONTACT_URL}"`) && !up.includes('Coming soon'), 'the Upload tab without documents: the contact line, not Coming soon');
  });
  await test('the box: the disclaimer for everyone; the beta line before it for signed-in users', async () => {
    assert.equal(DISCLAIMER, "Not a credit rating. For corporates' internal analysis use only. Not for banks or financial institutions.");
    const out1 = text(renderToStaticMarkup(React.createElement(BetaBanner, {}))).trim();
    const in1 = text(renderToStaticMarkup(React.createElement(BetaBanner, { beta: true }))).trim();
    assert.equal(out1, DISCLAIMER);
    assert.equal(in1, `${BETA.betaLine.replace('{product}', 'Keen')} ${DISCLAIMER}`);
  });

  out('\nthe sign-in page (owner, 2026-11-10: invite-only, minimal)\n');
  const { default: SignInPage } = await vite.ssrLoadModule('/src/pages/SignInPage.jsx');
  await test('signed out: the name and the sign-in box only; no intro, About link, access form, contact line, tagline or disclaimer box', async () => {
    const html = await quiet(() => renderToStaticMarkup(React.createElement(SignInPage, { account: { status: 'signed-out' } })));
    const t = text(html);
    assert.ok(html.includes('id="signin-email"') && t.includes('Send sign-in link'), 'the sign-in box (the demo address goes through it)');
    assert.ok(/<h1[^>]*>.*Keen.*<\/h1>/.test(html), 'the name');
    for (const gone of ['transparent credit analysis application', 'Connect with me on LinkedIn', 'What is Keen?', 'Request beta access', 'Contact me on LinkedIn', 'You set the limit', DISCLAIMER, 'invite-only beta'])
      assert.ok(!t.includes(gone), gone);
    assert.ok(!html.includes('href="#/about"') && !html.includes(CONTACT_URL) && !html.includes('<a '), 'no links on the page');
  });
  await test('the app: the sign-in page has no disclaimer box; the About page, its route and its sidebar link are gone', async () => {
    const app = fs.readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
    assert.ok(/if \(account\.status !== 'terms'\) return <div className="app-frame"><main [^>]*><SignInPage account=\{account\} \/><\/main><\/div>;/.test(app));
    assert.ok(!/AboutKeen/.test(app) && !fs.existsSync(new URL('../src/pages/AboutKeenPage.jsx', import.meta.url)));
    const sidebar = fs.readFileSync(new URL('../src/components/shell/Sidebar.jsx', import.meta.url), 'utf8');
    assert.ok(!/\['about'/.test(sidebar) && /\['docs', 'Documentation'\]/.test(sidebar));
  });
} finally {
  await vite.close();
}
out(`\n${passed} passed, ${failed} failed\n`);
if (failed) process.exit(1);
