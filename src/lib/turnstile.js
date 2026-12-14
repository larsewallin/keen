// Cloudflare Turnstile for the public score (owner, 2026-11-08): one token per score, asked for when the visitor submits
// a ticker. The widget shows only when Cloudflare needs the visitor to interact. The site key comes from the server's
// status answer (GET /api/public-score), never from the bundle.
const SCRIPT = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
export const TURNSTILE_ACTION = 'public-score';   // server/publicScore.js checks the same action
let loading = null;

function loadScript() {
  if (globalThis.turnstile) return Promise.resolve(globalThis.turnstile);
  loading ??= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = SCRIPT; s.async = true; s.defer = true;
    s.onload = () => (globalThis.turnstile ? resolve(globalThis.turnstile) : reject(new Error('The robot check did not load.')));
    s.onerror = () => { loading = null; reject(new Error('The robot check could not be loaded. Check your connection and try again.')); };
    document.head.appendChild(s);
  });
  return loading;
}

// A fresh token, from a widget rendered (once) into `container`.
export async function turnstileToken(container, siteKey) {
  const ts = await loadScript();
  return new Promise((resolve, reject) => {
    const done = (fn) => (v) => { try { ts.remove(id); } catch { /* already gone */ } fn(v); };
    const id = ts.render(container, {
      sitekey: siteKey, action: TURNSTILE_ACTION, appearance: 'interaction-only',
      callback: done(resolve),
      'error-callback': done(() => reject(Object.assign(new Error('The check that you are not a robot did not pass. Please try again.'), { code: 'bot-check' }))),
      'expired-callback': done(() => reject(Object.assign(new Error('The robot check expired. Please try again.'), { code: 'bot-check' })))
    });
  });
}
