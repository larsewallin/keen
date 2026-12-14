// The shared demo (owner, 2026-10-28; docs/demo-access-step0-2026-10.md): one demo account, entered by typing the demo
// address on the sign-in page. FILE_DEMO_EMAIL is server only (never VITE_, never in the bundle); unset, the demo is off.
//   POST /api/signin { email }: every attempt is rate-limited first (per sender, a keyed hash of the network address, and
//     in total, counted from signin_attempts, so it holds across serverless instances); the address, trimmed and
//     lower-cased, is compared with FILE_DEMO_EMAIL in constant time; the demo address gets a session for the demo user
//     (made on the server: no email is sent) and the demo key; any other address gets { method: 'email' } and the page
//     sends the normal sign-in email.
//   The demo key, HMAC(FILE_DEMO_EMAIL, session id), goes with every demo request (X-Keen-Demo): changing FILE_DEMO_EMAIL
//     ends every open demo session at once.
//   The daily cap: scores opened by the demo user per New York day (FILE_DEMO_DAILY_CAP, 200 when unset).
import { createHmac, timingSafeEqual } from 'node:crypto';
import { ServiceError } from './fileService.js';
import { sourceHashOf } from './accessRequests.js';

export const DEMO_USER_NAME = 'Demo user';          // signatures, decisions and entries in the demo
export const DEMO_ORG_NAME = 'Keen demo';
export const DEMO_HEADER = 'x-keen-demo';
export const SIGNIN_LIMITS = Object.freeze({ perSourcePerHour: 10, totalPerHour: 300, emailMax: 254 });
export const DEMO_DAILY_CAP_DEFAULT = 200;
export const DEMO_MESSAGES = Object.freeze({
  signInAgain: 'Please sign in again.',
  limit: "The demo has reached today's limit. Please try again tomorrow.",
  rateLimited: 'Too many sign-in attempts just now. Please try again in an hour.',
  off: 'The demo is not available right now.'
});
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const normaliseEmail = (s) => String(s ?? '').trim().toLowerCase();
// the server's demo settings: the address (normalised; null = off) and the daily cap
export function demoSettings(env = process.env) {
  const email = normaliseEmail(env.FILE_DEMO_EMAIL);
  const cap = Number(env.FILE_DEMO_DAILY_CAP);
  return { email: EMAIL.test(email) ? email : null, dailyCap: Number.isInteger(cap) && cap > 0 ? cap : DEMO_DAILY_CAP_DEFAULT };
}

// Constant time, whatever the guess: both sides hashed to the same length first, and a demo that is off still compares.
const digest = (s) => createHmac('sha256', 'keen-demo-compare').update(String(s)).digest();
export function isDemoAddress(typed, demoEmail) {
  const same = timingSafeEqual(digest(normaliseEmail(typed)), digest(demoEmail ?? '\u0000off'));
  return same && !!demoEmail;
}

export const demoKeyOf = (demoEmail, sessionId) => createHmac('sha256', String(demoEmail)).update(`keen-demo:${sessionId}`).digest('hex');
export function demoKeyValid(demoEmail, sessionId, key) {
  if (!demoEmail || !sessionId || typeof key !== 'string' || !/^[0-9a-f]{64}$/.test(key)) return false;
  return timingSafeEqual(Buffer.from(demoKeyOf(demoEmail, sessionId), 'hex'), Buffer.from(key, 'hex'));
}

// The session id of an access token the server has already verified (the JWT's session_id claim).
export function sessionIdOf(accessToken) {
  try {
    const part = String(accessToken).split('.')[1];
    const id = JSON.parse(Buffer.from(part, 'base64url').toString('utf8')).session_id;
    return typeof id === 'string' && id ? id : null;
  } catch { return null; }
}

// The start of the New York day that contains `now` (an ISO string): midnight in America/New_York, daylight time included.
const NY = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
const nyOffsetMs = (t) => {
  const p = Object.fromEntries(NY.formatToParts(new Date(t)).map((x) => [x.type, x.value]));
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(t / 1000) * 1000;
};
export function nyDayStart(now = new Date()) {
  const t = now.getTime();
  const p = Object.fromEntries(NY.formatToParts(now).map((x) => [x.type, x.value]));
  const midnightLocal = Date.UTC(+p.year, +p.month - 1, +p.day);
  const first = midnightLocal - nyOffsetMs(t);
  return new Date(midnightLocal - nyOffsetMs(first)).toISOString();
}

// POST /api/signin. createSession: () => { access_token, refresh_token, ... } for the demo user (db.demoSession). `now` for tests.
export async function signIn(db, { body, address, key, demoEmail, createSession, now = new Date() }) {
  const email = normaliseEmail(body?.email);
  if (!EMAIL.test(email) || email.length > SIGNIN_LIMITS.emailMax) throw new ServiceError(400, 'bad-request', 'Enter a valid email address.');
  // the limit first, for every attempt, the demo address included
  const sourceHash = sourceHashOf(address, key);
  const since = new Date(now.getTime() - 3600e3).toISOString();
  const [mine, all] = await Promise.all([db.countSigninAttempts({ sourceHash, since }), db.countSigninAttempts({ since })]);
  if (mine >= SIGNIN_LIMITS.perSourcePerHour || all >= SIGNIN_LIMITS.totalPerHour) throw new ServiceError(429, 'rate-limited', DEMO_MESSAGES.rateLimited);
  await db.addSigninAttempt({ source_hash: sourceHash });
  await db.pruneSigninAttempts();
  if (!isDemoAddress(email, demoEmail)) return { method: 'email' };
  const session = await createSession();
  const sessionId = sessionIdOf(session?.access_token);
  if (!sessionId || !session.refresh_token) throw new ServiceError(503, 'demo-off', DEMO_MESSAGES.off);
  return { method: 'demo', session: { access_token: session.access_token, refresh_token: session.refresh_token }, key: demoKeyOf(demoEmail, sessionId) };
}
