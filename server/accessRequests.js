// "Request beta access" (owner, 2026-10-19, item 5): the signed-out sign-in page sends an email, a company and an
// optional note. Stored in beta_access_requests (server only; supabase/migrations/20261019130000_beta_access_requests.sql).
// - Honeypot: a field people never see (`website`); when it is filled the request is answered as accepted and dropped.
// - Rate limit: per sender (a keyed hash of the network address, never the address) and in total, counted from the
//   stored rows, so it holds across serverless instances.
// - Nothing is sent back but "received": no account, no file, no other data is reachable from this form.
import { createHmac } from 'node:crypto';
import { ServiceError } from './fileService.js';

export const ACCESS_REQUEST_LIMITS = Object.freeze({
  perSourcePerHour: 3,     // one person, a few tries
  totalPerHour: 30,        // the whole form: far above an invite-only beta's need, well below a flood
  emailMax: 254, companyMax: 200, noteMax: 1000
});
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const sourceHashOf = (address, key) => createHmac('sha256', String(key)).update(String(address || 'unknown')).digest('hex');

// body -> { email, company, note } or a 400; the honeypot -> { dropped: true }
export function validAccessRequest(body = {}) {
  if (typeof body.website === 'string' && body.website.trim()) return { dropped: true };
  const email = String(body.email ?? '').trim();
  const company = String(body.company ?? '').trim();
  const note = String(body.note ?? '').trim();
  const L = ACCESS_REQUEST_LIMITS;
  if (!EMAIL.test(email) || email.length > L.emailMax) throw new ServiceError(400, 'bad-request', 'Enter a valid email address.');
  if (!company || company.length > L.companyMax) throw new ServiceError(400, 'bad-request', `Enter your company (up to ${L.companyMax} characters).`);
  if (note.length > L.noteMax) throw new ServiceError(400, 'bad-request', `The note can be up to ${L.noteMax} characters.`);
  return { email, company, note: note || null };
}

// One request: validate, rate-limit, store. `now` for tests.
export async function submitAccessRequest(db, { body, address, key, now = new Date() }) {
  const v = validAccessRequest(body);
  if (v.dropped) return { received: true };
  const sourceHash = sourceHashOf(address, key);
  const since = new Date(now.getTime() - 3600e3).toISOString();
  const [mine, all] = await Promise.all([db.countAccessRequests({ sourceHash, since }), db.countAccessRequests({ since })]);
  if (mine >= ACCESS_REQUEST_LIMITS.perSourcePerHour || all >= ACCESS_REQUEST_LIMITS.totalPerHour) {
    throw new ServiceError(429, 'rate-limited', 'Too many requests just now. Please try again in an hour.');
  }
  await db.addAccessRequest({ email: v.email, company: v.company, note: v.note, source_hash: sourceHash });
  return { received: true };
}
