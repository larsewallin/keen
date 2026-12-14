// A small hash router (no dependency): routes live after '#', so a static host (Vercel) needs no rewrite rules.
//   #/score                              Score a company
//   #/files                              Rated companies ("Your files", browser-local)
//   #/file/<file_id>[/<tab>]             a company file; tab: score | statements | adjustments | sources
//   #/connectors  #/settings
//   #/about                              Documentation (the About page was removed, owner 2026-11-10: invite-only, minimal)
//   #/docs[/<section>|/industries/<id>]  Documentation (the reference page called About until 2026-10-27); a sub-sector's
//                                        benchmarks (owner, 2026-10-28); the old #/about/<section> and
//                                        #/(about|docs)/bands/<group> addresses still open it
//   #/company/<TICKER>[/<tab>]          the public score (owner, 2026-11-08): signed out, read-only; tab: score | statements | sources
//   #/signin                             the sign-in page (signed out); signed in, Scored companies
//   extra routes (options.extra: { 'path/segments': name }) are registered by the caller; App registers the internal
//   Admin route only in dev builds, so production bundles contain neither the route nor its strings.
import { useEffect, useState } from 'react';

export const FILE_TABS = ['score', 'statements', 'adjustments', 'sources'];

// Pure: hash string -> { name, params }. Unknown paths -> { name: 'not-found', params: { path } }.
export function parseHash(hash, { extra = {} } = {}) {
  const path = String(hash || '').replace(/^#/, '').replace(/\/+$/, '') || '/';
  const parts = path.split('/').filter(Boolean).map((p) => { try { return decodeURIComponent(p); } catch { return p; } });
  if (parts.length === 0) return { name: 'home', params: {} };
  if (Object.prototype.hasOwnProperty.call(extra, parts.join('/'))) return { name: extra[parts.join('/')], params: {} };
  const [head, a, b, ...rest] = parts;
  if (rest.length) return { name: 'not-found', params: { path } };
  if (!a && ['score', 'upload', 'files', 'connectors', 'docs', 'settings', 'terms', 'signin'].includes(head)) return { name: head, params: {} };   // terms: the beta terms' text, read only (Settings)
  if (!a && head === 'about') return { name: 'docs', params: {} };   // the About page was removed (owner, 2026-11-10): old links open Documentation   // terms: the beta terms' text, read only (Settings)
  // Documentation: a section, or the band table on one industry; the same paths under about/ (links made before 2026-10-27)
  if ((head === 'docs' || head === 'about') && a && !b && /^[a-z]+$/.test(a)) return { name: 'docs', params: { section: a } };
  if ((head === 'docs' || head === 'about') && (a === 'bands' || a === 'industries') && b && /^[A-Za-z0-9_]+$/.test(b)) return { name: 'docs', params: { section: a, group: b } };
  if (head === 'company' && a && /^[A-Za-z0-9.-]{1,10}$/.test(a) && (!b || ['score', 'statements', 'sources'].includes(b))) return { name: 'company', params: { ticker: a.toUpperCase(), tab: b || 'score' } };
  if (head === 'file' && a && (!b || FILE_TABS.includes(b))) return { name: 'file', params: { id: a, tab: b || 'score' } };
  return { name: 'not-found', params: { path } };
}

// '/file/abc/score' -> '#/file/abc/score' (each segment encoded)
export const href = (path) => '#/' + String(path).replace(/^\/+/, '').split('/').map(encodeURIComponent).join('/');
export const navigate = (path) => { window.location.hash = href(path).slice(1); };

export function useRoute(options) {
  const read = () => parseHash(window.location.hash, options);
  const [route, setRoute] = useState(read);
  useEffect(() => {
    const on = () => setRoute(read());
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return route;
}
