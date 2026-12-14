// The app's own version against the server's (owner, 2026-10-28; no score change). A page loaded before a deploy keeps
// running the old bundle: a score the server computed under a newer revision is not an older score to re-score, and the
// browser's own engine cannot show it correctly, so the page asks for a reload instead. The version is the scoring
// revision and the build's commit (Vercel's VERCEL_GIT_COMMIT_SHA, at build time in the bundle through `define` and at run
// time on the server; absent locally, where only the revision is compared). The server sends its version on every
// /api/contract answer (X-Keen-Version) and on GET /api/contract?version; the app checks it every few minutes as well.
import { SCORING_REVISION } from './fileContract.js';

/* global __KEEN_BUILD__ */
const BUILD = typeof __KEEN_BUILD__ === 'string' ? __KEEN_BUILD__ : '';
export const APP_VERSION = Object.freeze({ revision: SCORING_REVISION, build: BUILD });
export const VERSION_HEADER = 'X-Keen-Version';
export const VERSION_CHECK_MS = 5 * 60 * 1000;

// "120" or "120+1330ed0abcde": the header's value; parseVersion reads it back (null when absent or unreadable)
export const formatVersion = ({ revision, build }) => `${revision}${build ? `+${build}` : ''}`;
export function parseVersion(text) {
  const m = /^(\d+)(?:\+([0-9a-f]{7,40}))?$/i.exec(String(text ?? '').trim());
  return m ? { revision: Number(m[1]), build: m[2] ?? '' } : null;
}
// another version than this page's: a different revision, or a different build where both know theirs
export const versionDiffers = (server, app = APP_VERSION) => !!server
  && (server.revision !== app.revision || (!!server.build && !!app.build && server.build !== app.build));

// A score's revision against this page's: 'current', 'older' (re-score), 'newer' (reload) or 'unknown' (not recorded)
export function revisionStatus(revision, current = SCORING_REVISION) {
  if (revision == null) return 'unknown';
  return revision === current ? 'current' : revision < current ? 'older' : 'newer';
}

// "a newer version is out" for every page; a score page showing its own reload notice hides the app-wide one
const state = { updated: false, scoreNotices: 0 };
let snapshot = { ...state };
const listeners = new Set();
const emit = () => { snapshot = { ...state }; for (const l of listeners) l(); };
export function noteServerVersion(value) {
  const v = typeof value === 'string' ? parseVersion(value) : value;
  if (!state.updated && versionDiffers(v)) { state.updated = true; emit(); }
}
export function markUpdated() { if (!state.updated) { state.updated = true; emit(); } }
export function holdScoreNotice() { state.scoreNotices += 1; emit(); return () => { state.scoreNotices -= 1; emit(); }; }
export const updateState = () => snapshot;
export const subscribeUpdate = (l) => { listeners.add(l); return () => listeners.delete(l); };

// GET /api/contract?version every VERSION_CHECK_MS and when the tab comes back into view; a failed check says nothing
export function startVersionCheck({ fetchImpl = globalThis.fetch, every = VERSION_CHECK_MS } = {}) {
  const check = async () => {
    if (state.updated) return;
    try {
      const res = await fetchImpl('/api/contract?version', { cache: 'no-store' });
      if (!res.ok) return;
      noteServerVersion(res.headers.get(VERSION_HEADER) ?? (await res.json())?.version);
    } catch { /* offline or not served: try again later */ }
  };
  const onVisible = () => { if (document.visibilityState === 'visible') check(); };
  const timer = setInterval(check, every);
  document.addEventListener('visibilitychange', onVisible);
  check();
  return () => { clearInterval(timer); document.removeEventListener('visibilitychange', onVisible); };
}

export const reloadPage = () => window.location.reload();
