// Sign-in (accounts, step 5): a magic link by email to an existing account. Sign-ups are disabled: an admin creates
// accounts. Also the states between signing in and the app: loading, no organisation, an error.
import { useState } from 'react';
import { signIn, signOut } from '../lib/supabaseClient.js';
import { acceptBetaTerms } from '../lib/backend.js';
import { Notice } from '../components/ui.jsx';
import { BETA } from '../content/about.js';
import { fill } from '../content/aboutValues.js';
import { PRODUCT_NAME } from '../content/product.js';
import { Logo } from '../components/shell/Logo.jsx';

// V1 beta: the terms a member accepts once, at first sign-in; recorded per user and version by File's server.
// The beta terms' text, read only (owner, 2026-10-27: linked from Settings)
export function BetaTermsText() {
  const T = BETA.terms;
  return (
    <>
      <div className="page-head"><div><h1>{fill(T.readTitle)}</h1><div className="meta">Version {T.version}</div></div></div>
      <section className="card" aria-labelledby="terms-text-h">
        <h2 id="terms-text-h">{fill(T.intro)}</h2>
        <ol className="terms-list">{T.points.map((p) => <li key={p}>{fill(p)}</li>)}</ol>
        <p className="small muted" style={{ margin: 0 }}>{T.recorded}</p>
      </section>
    </>
  );
}

export function BetaTermsPage({ account }) {
  const [checked, setChecked] = useState(false);
  const [state, setState] = useState({ kind: 'idle' });
  const T = BETA.terms;
  async function onSubmit(e) {
    e.preventDefault();
    setState({ kind: 'saving' });
    try { await acceptBetaTerms(T.version); account.onAccepted?.(); }
    catch (err) { setState({ kind: 'error', message: err.message }); }
  }
  return (
    <>
      <div className="page-head"><div><h1>{fill(T.title)}</h1><div className="meta">{account.email}</div></div></div>
      <section className="card" aria-labelledby="terms-h">
        <h2 id="terms-h">{fill(T.intro)}</h2>
        <ol className="terms-list">{T.points.map((p) => <li key={p}>{fill(p)}</li>)}</ol>
        <form className="terms-form" onSubmit={onSubmit}>
          <span className="terms-check"><input id="beta-terms" type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} /><label htmlFor="beta-terms">{T.checkbox}</label></span>
          <p className="form-row" style={{ margin: 0 }}>
            <button type="submit" className="btn" disabled={!checked || state.kind === 'saving'}>{state.kind === 'saving' ? 'Saving…' : T.button}</button>
            <button type="button" className="btn btn-quiet" onClick={() => signOut()}>Sign out</button>
          </p>
          {state.kind === 'error' && <p className="adj-error" role="alert">{state.message}</p>}
          <p className="small muted" style={{ margin: 0 }}>{T.recorded}</p>
        </form>
      </section>
    </>
  );
}

export default function SignInPage({ account }) {
  const [email, setEmail] = useState('');
  const [state, setState] = useState({ kind: 'idle' });
  async function onSubmit(e) {
    e.preventDefault();
    setState({ kind: 'sending' });
    // the server first: the shared demo's address signs this tab in (the page loads again), any other gets the email
    try { if ((await signIn(email.trim())) === 'email') setState({ kind: 'sent' }); }
    catch (err) {
      const noAccount = /signups not allowed|not found|user not found/i.test(err.message);
      setState({ kind: 'error', message: noAccount ? `This email has no ${PRODUCT_NAME} account. Accounts are created by an administrator.` : err.message });
    }
  }
  const head = (title, sub) => <div className="page-head"><div><h1>{title}</h1>{sub && <div className="meta">{sub}</div>}</div></div>;
  if (account.status === 'loading') return <p className="muted" role="status">Loading…</p>;
  if (account.status === 'no-access' || account.status === 'error') {
    return (
      <>
        {head(PRODUCT_NAME, account.email)}
        <Notice kind={account.status === 'error' ? 'error' : 'info'} title={account.status === 'error' ? 'Could not load your account' : 'No access yet'}>
          <p style={{ margin: 0 }}>{account.status === 'error' ? account.message
            : account.who?.role === 'requester' ? 'Your account has access to scores shared with you. The screens for requesters come in the next release.'
              : `Your account is not set up in ${PRODUCT_NAME} yet. Ask the administrator to add you.`}</p>
          <p style={{ margin: 0 }}><button type="button" className="btn btn-quiet btn-small" onClick={() => signOut()}>Sign out</button></p>
        </Notice>
      </>
    );
  }
  return (
    <>
      {/* invite-only, minimal (owner, 2026-11-10): the name and the sign-in box only */}
      <h1 className="signin-brand"><Logo size={36} tile="var(--nav-bg)" /><span className="brand-name">{PRODUCT_NAME}</span></h1>
      <section className="card" aria-labelledby="signin-h">
        <h2 id="signin-h">Sign in with your email</h2>
        {state.kind === 'sent' ? (
          <p style={{ margin: 0 }} role="status">Check your email for a sign-in link. Open it in this browser.</p>
        ) : (
          <form className="form-row" onSubmit={onSubmit}>
            <label htmlFor="signin-email" className="sr-only">Email</label>
            <input id="signin-email" className="input" type="email" autoComplete="email" required placeholder="you@example.com" value={email} onChange={(e) => setEmail(e.target.value)} style={{ minWidth: 0, flex: '1 1 240px' }} />
            <button type="submit" className="btn" disabled={state.kind === 'sending' || !email.trim()}>{state.kind === 'sending' ? 'Sending…' : 'Send sign-in link'}</button>
          </form>
        )}
        {state.kind === 'error' && <p className="adj-error" role="alert">{state.message}</p>}
        <p className="small muted" style={{ margin: 0 }}>No password: we email you a link. Accounts are created by an administrator.</p>
      </section>
    </>
  );
}
