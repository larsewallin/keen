// The browser's Supabase client (sign-in only; every data read and write goes through File's server, /api/contract).
// Uses File's project URL and public anon key (FILE_SUPABASE_URL / FILE_SUPABASE_ANON_KEY, injected by vite.config.js
// `define`; access is enforced by File's server and by row-level security). Any project but File's is refused. Magic links use the PKCE flow, so the sign-in code arrives as ?code= and does not
// collide with the hash router.
import { createClient } from '@supabase/supabase-js';
import { fileProjectProblem } from './fileProject.js';

/* global __FILE_SUPABASE_URL__, __FILE_SUPABASE_ANON_KEY__ */
const url = typeof __FILE_SUPABASE_URL__ === 'string' ? __FILE_SUPABASE_URL__ : '';
const anonKey = typeof __FILE_SUPABASE_ANON_KEY__ === 'string' ? __FILE_SUPABASE_ANON_KEY__ : '';

// Neither set: local mode. Otherwise both, and File's project only.
export const configProblem = !url && !anonKey ? null
  : !url || !anonKey ? 'FILE_SUPABASE_URL and FILE_SUPABASE_ANON_KEY must both be set'
    : fileProjectProblem(url);
export const accountsEnabled = !!(url && anonKey) && !configProblem;

// The shared demo (owner, 2026-10-28): its session and demo key are kept for this tab only (sessionStorage), under a
// storage key of their own, so the client's tab-to-tab messages never reach a normal session's tabs (and back). Every
// other tab keeps the normal session in localStorage.
const DEMO_KEY = 'file.demo.key';
const tabStore = () => { try { return window.sessionStorage; } catch { return null; } };
export const demoKey = () => { try { return tabStore()?.getItem(DEMO_KEY) || null; } catch { return null; } };
const DEMO_TAB = typeof window !== 'undefined' && !!demoKey();   // fixed when the page loads
export const isDemoTab = () => DEMO_TAB;
const demoAuth = () => ({ persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storage: tabStore(), storageKey: 'file-demo-auth' });
export const supabase = accountsEnabled
  ? createClient(url, anonKey, { auth: DEMO_TAB ? demoAuth() : { flowType: 'pkce', detectSessionInUrl: true, persistSession: true, autoRefreshToken: true } })
  : null;

// A magic link to an existing account (sign-ups are disabled: no account is created here).
export async function sendMagicLink(email) {
  const { error } = await supabase.auth.signInWithOtp({ email, options: { shouldCreateUser: false, emailRedirectTo: `${window.location.origin}/` } });
  if (error) throw error;
}
// The sign-in page's one step: the server first (POST /api/signin): the shared demo's address gets a demo session for
// this tab, with no email; every other address gets the sign-in email as before. Returns 'demo' or 'email'.
export async function signIn(email) {
  const res = await fetch('/api/signin', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email }) });
  let body = null;
  try { body = await res.json(); } catch { /* not JSON */ }
  if (!res.ok) throw Object.assign(new Error(body?.error?.message || `Server returned HTTP ${res.status}`), { code: body?.error?.code, status: res.status });
  if (body?.method === 'demo') {
    // the session is stored for this tab by a client on the demo's storage, then the page loads again as a demo tab
    const { error } = await createClient(url, anonKey, { auth: { ...demoAuth(), autoRefreshToken: false } }).auth.setSession(body.session);
    if (error) throw error;
    tabStore()?.setItem(DEMO_KEY, body.key);
    window.location.reload();
    return 'demo';
  }
  await sendMagicLink(email);
  return 'email';
}
// Signing out of a demo tab ends this tab's session only (never the other testers'), forgets its key and loads the page
// again as a normal tab.
export async function signOut() {
  if (!DEMO_TAB) return supabase.auth.signOut();
  try { await supabase.auth.signOut({ scope: 'local' }); }
  finally { tabStore()?.removeItem(DEMO_KEY); window.location.reload(); }
}
export async function accessToken() {
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token ?? null;
}
