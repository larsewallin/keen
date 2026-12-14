// The demo's nightly reset (owner, 2026-11-09): at New York midnight the demo user gets a fresh demo organisation and every
// demo session is ended, the same as `file-admin.mjs demo-reset` (the old organisation keeps its rows, unreachable).
// GET /api/cron/demo-reset (api/cron/demo-reset.js) is called by a Vercel cron every hour (vercel.json), so New York's
// daylight saving needs no second schedule; it resets only in the first hour after New York midnight, and once per New York
// day (counted from its own audit rows, 'demo reset (nightly)'). The cron carries CRON_SECRET (server only; Vercel sends it
// as "Authorization: Bearer <CRON_SECRET>"); without CRON_SECRET set the route does nothing (503).
import { createHmac, timingSafeEqual } from 'node:crypto';
import { DEMO_ORG_NAME, nyDayStart } from './demo.js';

export const NIGHTLY_ACTION = 'demo reset (nightly)';
export const CRON_SECRET_MIN = 16;

const NY_HOUR = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hourCycle: 'h23', hour: '2-digit' });
export const nyHour = (now = new Date()) => Number(NY_HOUR.format(now));

// constant time, whatever is sent; a secret shorter than CRON_SECRET_MIN counts as not set
const digest = (s) => createHmac('sha256', 'keen-cron-compare').update(String(s)).digest();
export function cronAuthorized(authorization, secret) {
  if (!secret || String(secret).length < CRON_SECRET_MIN) return false;
  return timingSafeEqual(digest(authorization ?? ''), digest(`Bearer ${secret}`));
}

// One run: resets when it is the first hour after New York midnight and no nightly reset is recorded for this New York day.
export async function nightlyDemoReset(db, { now = new Date() } = {}) {
  if (nyHour(now) !== 0) return { reset: false, reason: 'not the first hour after New York midnight' };
  if ((await db.countActionSince({ action: NIGHTLY_ACTION, since: nyDayStart(now) })) > 0) return { reset: false, reason: 'already reset this New York day' };
  const demo = await db.demoUser();
  if (!demo) return { reset: false, reason: 'no demo user' };
  const orgId = await db.demoNewOrganisation(demo.id, DEMO_ORG_NAME);
  // recorded as soon as the organisation is new, so a later failure never resets twice in a day
  await db.audit({ user_id: null, org_id: orgId, file_id: null, action: NIGHTLY_ACTION, detail: { old_organisation: demo.orgId, new_organisation: orgId } });
  try { await db.signOutUser(demo.email); }
  catch (e) {
    await db.audit({ user_id: null, org_id: orgId, file_id: null, action: `${NIGHTLY_ACTION}: sessions not ended`, detail: { error: String(e?.message ?? e).slice(0, 200) } });
    return { reset: true, organisation: orgId, sessionsEnded: false };
  }
  return { reset: true, organisation: orgId, sessionsEnded: true };
}
