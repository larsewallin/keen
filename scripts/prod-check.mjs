// Production checks, run after every merge to main once the deploy has finished: npm run prod:check [-- --expect "<text>" ... --absent "<text>" ...]
//   1. Signed out, the three server routes answer 401: POST /api/contract, GET /api/statements, GET /api/admin; the
//      demo's sign-in route is there and refuses a malformed address (400; nothing recorded, no attempt counted).
//   2. Bundle scan (the page and every script chunk it loads, lazy ones included): no rating values, no rating field
//      names or rating-scale tokens outside the admin-only Admin page chunk (that code renders data from /api/admin), no
//      "S&P", "Moody" or "Fitch" anywhere (scripts/bundle-scan.mjs, shared with scripts/bundle.test.js), no
//      service-role key, no Anthropic API key or its setting name, no token whose role is not anon, no personal email
//      addresses.
//   3. Each --expect text is live in the bundle (new text from the merge); each --absent text is not (text the merge removed).
// Host: Keen's site (https://keencredit.co). The old Vercel address (https://file-credit.vercel.app) must redirect to it
// (308, path kept, vercel.json); --no-legacy skips that check. --host <url> checks another host instead (and then it must
// answer), for example a deployment before the redirect is live.
// Prints status codes, counts and PASS / FAIL only; never prints what it matched. Exits 1 on any failure.
import { SITE_URL, LEGACY_SITE_URL } from '../src/content/product.js';
import { scanBundle, isAdminChunk } from './bundle-scan.mjs';

const args = process.argv.slice(2);
let only = null, legacy = true;
const expect = [], absent = [];
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--host') only = args[++i].replace(/\/$/, '');
  else if (args[i] === '--no-legacy') legacy = false;
  else if (args[i] === '--expect') expect.push(args[++i]);
  else if (args[i] === '--absent') absent.push(args[++i]);
  else { console.error(`unknown argument: ${args[i]}\nusage: npm run prod:check -- [--host <url>] [--expect "<text>" ...] [--absent "<text>" ...]`); process.exit(2); }
}
const hosts = only ? [only] : [SITE_URL];

let failed = 0, checkedHosts = 0;
const check = (ok, name) => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`); };

async function checkHost(host) {
  const status = async (path, init) => (await fetch(host + path, { redirect: 'manual', ...init })).status;
  let html;
  try {
    const res = await fetch(host + '/', { signal: AbortSignal.timeout(15000) });
    html = await res.text();
    if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status}`), { code: `HTTP ${res.status}` });
  } catch (e) {
    const why = e.cause?.code || e.code || e.name || 'no answer';
    if (only) { check(false, `${host}: not reachable (${why})`); return; }
    console.log(`SKIP  ${host}: not reachable yet (${why})`);
    return;
  }
  checkedHosts++;
  console.log(`\nHost: ${host}`);
  const contract = await status('/api/contract', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"op":"whoami"}' });
  check(contract === 401, `signed out: POST /api/contract -> ${contract}`);
  const statements = await status('/api/statements?ticker=AAPL');
  check(statements === 401, `signed out: GET /api/statements -> ${statements}`);
  const admin = await status('/api/admin');
  check(admin === 401, `signed out: GET /api/admin -> ${admin}`);
  const signin = await status('/api/signin', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"email":"not-an-address"}' });
  check(signin === 400, `signed out: POST /api/signin (a malformed address) -> ${signin}`);
  // public scoring (owner, 2026-11-08): the status answers { on }; a score without the Turnstile token is refused (404 while
  // off, 403 once on) before any limit is counted or SEC asked
  const pub = await fetch(host + '/api/public-score', { redirect: 'manual' }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));
  check(pub.status === 200 && typeof pub.body?.on === 'boolean', `GET /api/public-score (the status) -> ${pub.status}, public scoring ${pub.body?.on ? 'on' : 'off'}`);
  const noToken = await status('/api/public-score?ticker=AAPL');
  check(noToken === (pub.body?.on ? 403 : 404), `GET /api/public-score?ticker without the bot check -> ${noToken}`);

  const assets = new Map();
  const queue = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+\.(?:js|css))"/g)].map((m) => m[1]);
  while (queue.length) {
    const path = queue.shift();
    if (assets.has(path)) continue;
    const res = await fetch(host + path);
    if (!res.ok) { check(false, `asset ${path} -> ${res.status}`); assets.set(path, ''); continue; }
    const text = await res.text();
    assets.set(path, text);
    for (const m of text.matchAll(/["'`(/]((?:\/?assets\/)?[\w.-]+-[\w-]{8}\.js)["'`)]/g)) {
      const next = '/assets/' + m[1].replace(/^\/?assets\//, '');
      if (!assets.has(next)) queue.push(next);
    }
  }
  const everything = html + [...assets.values()].join('\n');
  const publicCode = html + [...assets].filter(([path]) => !isAdminChunk(path)).map(([, text]) => text).join('\n');
  check(assets.size > 0 && [...assets.keys()].some((p) => /\/AdminPage-/.test(p)), `bundle: ${assets.size} assets scanned, the Admin page chunk among them`);

  const count = (text, re) => (text.match(re) || []).length;
  const none = (n, name) => check(n === 0, `bundle: ${name}: ${n}`);
  for (const [name, n] of scanBundle({ everything, publicCode })) none(n, name);
  none(count(everything, /service_role|SERVICE_ROLE/g), 'service-role key or name');
  none(count(everything, /sk-ant-|ANTHROPIC_API_KEY|FILE_ANTHROPIC/g), 'Anthropic API key or its setting name');
  let nonAnon = 0;
  for (const m of everything.matchAll(/eyJ[\w-]+\.(eyJ[\w-]+)\.[\w-]+/g)) {
    try { if (JSON.parse(Buffer.from(m[1], 'base64url').toString()).role !== 'anon') nonAnon++; } catch { nonAnon++; }
  }
  none(nonAnon, 'tokens whose role is not anon');
  none(count(everything, /[\w.+-]+@(gmail|googlemail|hotmail|outlook|live|icloud|me|yahoo|proton|protonmail)\.[a-z.]+/gi), 'personal email addresses');
  for (const text of expect) check(everything.includes(text), `text live: "${text}"`);
  for (const text of absent) check(!everything.includes(text), `text gone: "${text}"`);
}

for (const h of hosts) await checkHost(h);
// the old address redirects every path (pages and the API) to Keen's site
if (legacy && !only) {
  console.log(`\nOld address: ${LEGACY_SITE_URL}`);
  for (const p of ['/', '/api/contract', '/#/docs']) {
    const res = await fetch(LEGACY_SITE_URL + p, { redirect: 'manual' }).catch(() => null);
    const loc = res?.headers.get('location') || '';
    const target = SITE_URL + (p.startsWith('/#') ? '/' : p);
    check(res && [301, 308].includes(res.status) && loc.replace(/\/$/, '') === target.replace(/\/$/, ''), `redirect ${LEGACY_SITE_URL}${p} -> ${res?.status ?? 'no answer'} ${loc || ''}`);
  }
}
if (!checkedHosts) check(false, 'no host could be checked');
console.log(failed ? `\n${failed} check(s) failed` : `\nAll production checks passed (${checkedHosts} host${checkedHosts === 1 ? '' : 's'})`);
process.exit(failed ? 1 : 0);
