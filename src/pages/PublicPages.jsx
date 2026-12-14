// The public pages (owner, 2026-11-08; docs/public-launch-step0-2026-11.md, part 1), shown signed out only while the
// server's public scoring is on (GET /api/public-score's status): the home page (the name, one line, a ticker box) and the public score, the Filed score's Score, Statements and Data sources tabs, read-only. A score is
// opened in this browser's in-memory store from the statements the public route returns (src/lib/publicScore.js), one
// robot check per score; nothing is saved.
import { useEffect, useRef, useState } from 'react';
import { href, navigate } from '../lib/router.js';
import { Notice, BetaBanner, ContactLine } from '../components/ui.jsx';
import { Logo } from '../components/shell/Logo.jsx';
import { SEC_ERROR_HELP, errorTitleOf } from '../lib/secErrors.js';
import { openPublic, publicFileOf } from '../lib/publicScore.js';
import { turnstileToken } from '../lib/turnstile.js';
import { PUBLIC } from '../content/public.js';
import { PRODUCT_NAME } from '../content/product.js';
import FilePage from './FilePage.jsx';

const f = (s, v = {}) => String(s).replaceAll('{product}', PRODUCT_NAME).replace(/\{(\w+)\}/g, (m, k) => (k in v ? v[k] : m));
// the robot check's own messages and the visitor limit (server/publicScore.js) need no SEC help line
const OWN_TITLE = { 'bot-check': 'The robot check did not pass', 'bot-check-unavailable': 'The robot check is not available', 'visitor-limit': 'The limit without an account', busy: `${PRODUCT_NAME} is busy` };

// The frame of every public page: the disclaimer box top and bottom, a bar with the name and Sign in (no About page or
// public Documentation since 2026-11-10, owner: invite-only, minimal).
export function PublicFrame({ children }) {
  return (
    <div className="app-frame"><BetaBanner />
      <header className="public-bar">
        <a href={href('/')} className="public-brand"><Logo /><span>{PRODUCT_NAME}</span></a>
        <nav className="public-links" aria-label="Public pages">
          <a className="btn btn-small" href={href('/signin')}>{PUBLIC.signIn}</a>
        </nav>
      </header>
      <main id="main-content" className="main public-main" tabIndex={-1}>{children}</main>
      <BetaBanner position="bottom" /></div>
  );
}

// One public score: the robot check, then the statements, opened here. `onOpened(fileId)`.
function useOpenPublic(siteKey) {
  const box = useRef(null);
  const [state, setState] = useState({ kind: 'idle' });
  async function open(ticker) {
    setState({ kind: 'checking', ticker });
    try {
      const token = await turnstileToken(box.current, siteKey);
      setState({ kind: 'loading', ticker });
      const id = await openPublic(ticker, token);
      setState({ kind: 'idle' });
      return id;
    } catch (error) {
      setState({ kind: 'error', ticker, error });
      return null;
    }
  }
  const status = (
    <div aria-live="polite">
      <div ref={box} className="turnstile-box" />
      {state.kind === 'checking' && <p className="muted">{PUBLIC.checking}</p>}
      {state.kind === 'loading' && <p className="muted">{f(PUBLIC.scoring, { ticker: state.ticker })}</p>}
      {state.kind === 'error' && (
        <Notice kind="error" title={OWN_TITLE[state.error.code] ?? errorTitleOf(state.ticker, state.error.code)}>
          <p style={{ margin: 0 }}>{state.error.message}</p>
          {state.error.code === 'visitor-limit' && <ContactLine className="" />}
          {!OWN_TITLE[state.error.code] && SEC_ERROR_HELP[state.error.code] && <p className="muted" style={{ margin: 0 }}>{SEC_ERROR_HELP[state.error.code]}</p>}
        </Notice>
      )}
    </div>
  );
  return { open, state, status };
}

export function PublicHome({ siteKey }) {
  const [ticker, setTicker] = useState('');
  const { open, state, status } = useOpenPublic(siteKey);
  const busy = state.kind === 'checking' || state.kind === 'loading';
  async function onSubmit(e) {
    e.preventDefault();
    const t = ticker.trim().toUpperCase();
    if (!t || busy) return;
    if (await open(t)) navigate(`/company/${t}`);
  }
  return (
    <section className="public-home" aria-labelledby="home-h">
      <h1 id="home-h">{f(PUBLIC.homeTitle)}</h1>
      <p className="keen-about-lead">{f(PUBLIC.homeLead)}</p>
      <p className="muted">{f(PUBLIC.homeDetail)}</p>
      <form className="form-row" onSubmit={onSubmit} aria-describedby="public-status">
        <label htmlFor="public-ticker" className="sr-only">{PUBLIC.tickerLabel}</label>
        <input id="public-ticker" className="input" type="search" placeholder="Ticker, e.g. MCD" value={ticker} onChange={(e) => setTicker(e.target.value.toUpperCase())}
               autoComplete="off" autoCapitalize="characters" spellCheck={false} style={{ width: 240 }} />
        <button type="submit" className="btn" disabled={busy}>{busy ? 'Scoring…' : PUBLIC.scoreButton}</button>
      </form>
      <div id="public-status">{status}</div>
      <ContactLine className="" />
    </section>
  );
}

// #/company/<TICKER>[/<tab>]: the score opened in this window, else scored now (a shared link, or after a reload)
export function PublicScorePage({ ticker, tab, siteKey }) {
  const [fileId, setFileId] = useState(() => publicFileOf(ticker));
  const { open, state, status } = useOpenPublic(siteKey);
  const started = useRef(false);
  useEffect(() => {
    if (fileId || started.current) return;
    started.current = true;
    open(ticker).then((id) => { if (id) setFileId(id); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ticker, fileId]);
  if (fileId) return <FilePage key={fileId} id={fileId} tab={tab} publicTicker={ticker} />;
  return (
    <>
      <div className="page-head"><div><a className="back-link" href={href('/')}><span aria-hidden="true">← </span>{PUBLIC.backHome}</a><h1>{ticker}</h1></div></div>
      {status}
      {state.kind === 'error' && <p><button type="button" className="btn" onClick={() => open(ticker).then((id) => { if (id) setFileId(id); })}>{PUBLIC.scoreButton}</button></p>}
    </>
  );
}
