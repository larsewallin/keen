// Public scoring (owner, 2026-11-08; docs/public-launch-step0-2026-11.md, part 2): GET /api/public-score, signed out.
//   Off unless FILE_PUBLIC_SCORING=on (with both Turnstile keys set). With no ticker it answers the status, { on } and,
//   when on, the Turnstile site key (public by design; owner, 2026-11-08: the one exception to the two-browser-settings
//   rule, sent by the server so turning the page on or off needs no rebuild).
//   With a ticker, the gate below runs first, then the SEC statements come through the shared cache and limiter as for a
//   signed-in user (statements/handler.js), on a client that gives way when the shared queue is busy (PUBLIC_MAX_WAIT_S).
//   The answer is the statements only: the visitor's browser scores them with the same engine. Nothing is saved but the
//   request row (public_score_requests: a keyed hash of the sender, whether SEC was needed, when).
// The gate, in order: the Turnstile token (one token per score; verified with Cloudflare, the visitor's address not sent),
// then the limits: 10 scores an hour and 30 a day per visitor (an IPv6 sender by its /64), 3,000 public requests an hour
// in total, and for a ticker not fresh in the shared cache 300 SEC reads an hour and 2,000 a day.
import { ServiceError } from './fileService.js';
import { sourceHashOf } from './accessRequests.js';

export const PUBLIC_LIMITS = Object.freeze({ perSourcePerHour: 10, perSourcePerDay: 30, totalPerHour: 3000, secReadsPerHour: 300, secReadsPerDay: 2000 });
export const PUBLIC_MAX_WAIT_S = 1;   // signed-in users wait up to MAX_WAIT_S (5) in the shared SEC queue; visitors give way at 1
export const TURNSTILE_HEADER = 'x-keen-turnstile';
export const TURNSTILE_ACTION = 'public-score';
export const TURNSTILE_VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
export const PUBLIC_MESSAGES = Object.freeze({
  botCheck: 'The check that you are not a robot did not pass. Please try again.',
  botCheckUnavailable: 'The check that you are not a robot could not be completed just now. Please try again in a minute.',
  visitorLimit: 'You have scored the most companies allowed without an account for now. Please try again later.',
  busy: 'Keen is busy just now. Please try again in a minute.',
  off: 'Not found'
});

export function publicSettings(env = process.env) {
  const siteKey = String(env.FILE_TURNSTILE_SITE_KEY ?? '').trim();
  const secret = String(env.FILE_TURNSTILE_SECRET ?? '').trim();
  return { on: env.FILE_PUBLIC_SCORING === 'on' && !!siteKey && !!secret, siteKey, secret };
}

// The sender the limits count: an IPv4 address as is, an IPv6 address by its /64 (one host's block, which it can rotate
// within), an IPv4-mapped IPv6 address as its IPv4.
export function visitorOf(address) {
  let a = String(address ?? '').trim().toLowerCase();
  if (a.includes('%')) a = a.slice(0, a.indexOf('%'));
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(a);
  if (mapped) return mapped[1];
  if (!a.includes(':')) return a || 'unknown';
  const [head, tail] = a.split('::');
  const h = head ? head.split(':') : [];
  const t = tail === undefined ? [] : tail ? tail.split(':') : [];
  const groups = tail === undefined ? h : [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t];
  return `${groups.slice(0, 4).map((g) => (g || '0').replace(/^0+(?=.)/, '')).join(':')}::/64`;
}

// Cloudflare's published test secrets (always pass / always fail / token spent) answer with their own action
const TEST_SECRET = /^[123]x0{20,}[A-Z]{2}$/;
// One token, one check: true when Cloudflare says it passed for the public score's action. A failure to ask is an error
// (503), never a pass.
export async function verifyTurnstile({ token, secret, fetchImpl = globalThis.fetch }) {
  if (typeof token !== 'string' || !token || token.length > 2048) return false;
  let res;
  try {
    res = await fetchImpl(TURNSTILE_VERIFY_URL, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ secret, response: token }).toString() });
  } catch { throw new ServiceError(503, 'bot-check-unavailable', PUBLIC_MESSAGES.botCheckUnavailable); }
  if (!res.ok) throw new ServiceError(503, 'bot-check-unavailable', PUBLIC_MESSAGES.botCheckUnavailable);
  const body = await res.json().catch(() => ({}));
  if (body?.success !== true) return false;
  return TEST_SECRET.test(secret) || body.action === TURNSTILE_ACTION;
}

// The gate for one public score request: the Turnstile check, then the limits; records the request. Throws a
// ServiceError (403 bot check, 429 the visitor's limit, 503 busy). `isFresh(ticker)`: the statements are fresh in the
// shared cache (no SEC request needed). `now` for tests.
export async function publicGate(db, { ticker, token, address, key, secret, isFresh, verify = verifyTurnstile, now = new Date() }) {
  if (!(await verify({ token, secret }))) throw new ServiceError(403, 'bot-check', PUBLIC_MESSAGES.botCheck);
  const sourceHash = sourceHashOf(visitorOf(address), key);
  const hour = new Date(now.getTime() - 3600e3).toISOString(), day = new Date(now.getTime() - 864e5).toISOString();
  const L = PUBLIC_LIMITS;
  const [mineHour, mineDay, allHour] = await Promise.all([
    db.countPublicRequests({ sourceHash, since: hour }), db.countPublicRequests({ sourceHash, since: day }), db.countPublicRequests({ since: hour })
  ]);
  if (mineHour >= L.perSourcePerHour || mineDay >= L.perSourcePerDay) throw new ServiceError(429, 'visitor-limit', PUBLIC_MESSAGES.visitorLimit);
  if (allHour >= L.totalPerHour) throw new ServiceError(503, 'busy', PUBLIC_MESSAGES.busy);
  const fresh = await isFresh(ticker);
  if (!fresh) {
    const [secHour, secDay] = await Promise.all([db.countPublicRequests({ since: hour, secRead: true }), db.countPublicRequests({ since: day, secRead: true })]);
    if (secHour >= L.secReadsPerHour || secDay >= L.secReadsPerDay) throw new ServiceError(503, 'busy', PUBLIC_MESSAGES.busy);
  }
  await db.addPublicRequest({ source_hash: sourceHash, sec_read: !fresh });
  await db.prunePublicRequests();
  return { sourceHash, secRead: !fresh };
}
