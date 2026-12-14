// Small shared pieces of the File UI.
import { useState } from 'react';
import { openFile } from '../lib/backend.js';
import { href, navigate } from '../lib/router.js';
import { SEC_ERROR_HELP, errorTitleOf } from '../lib/secErrors.js';
import { NOT_A_RATING } from './shell/Sidebar.jsx';
import { NOTICE, BETA, DEMO } from '../content/about.js';
import { isDemoTab } from '../lib/supabaseClient.js';
import { fill } from '../content/aboutValues.js';
import { PUBLIC } from '../content/public.js';
import { CONTACT_URL } from '../content/product.js';

export function Footer() {
  return (
    <footer className="footer">
      <a href={href('/docs')}>{fill(NOTICE.footerLink)}</a>
    </footer>
  );
}
export { NOT_A_RATING };

// The one line that stands where a feature needs an account (owner, 2026-11-09: no open sign-up for now; accounts and
// uploads on request): on the home page, the public score and the Upload tab; the link opens the owner's LinkedIn
// profile in a new tab. Nothing while CONTACT_URL is not set.
export function ContactLine({ url = CONTACT_URL, className = 'small muted' }) {
  if (!url) return null;
  return <p className={`${className} contact-line`} style={{ margin: 0 }}>{PUBLIC.contactBefore}<a href={url} target="_blank" rel="noopener noreferrer">{PUBLIC.contactLink}</a>{PUBLIC.contactAfter}</p>;
}

// V1 invite-only beta: on every page, signed in or not, as the first line of the page, above the logo (owner, 2026-10-24).
// Owner, 2026-10-27: the disclaimer at the top and the bottom of every page, in a red-outlined box (BETA.banner, one source)
// Owner, 2026-11-09: the box reads the disclaimer (BETA.banner); for signed-in users (beta) the beta line stays before it.
export function BetaBanner({ position = 'top', beta = false }) {
  return (
    <>
      <aside className={`beta-banner beta-banner-${position}`} aria-label={position === 'top' ? 'Notice' : 'Notice, end of page'}>{beta ? `${fill(BETA.betaLine)} ` : ''}{fill(BETA.banner)}</aside>
      {/* the shared demo (owner, 2026-10-28): under the beta box, on every page of a demo tab */}
      {position === 'top' && isDemoTab() && <aside className="beta-banner beta-banner-demo" aria-label="Shared demo notice">{DEMO.banner}</aside>}
    </>
  );
}

// kind: info | warn | error
export function Notice({ kind = 'info', title, children, role }) {
  return (
    <div className={`notice notice-${kind}`} role={role || (kind === 'error' ? 'alert' : undefined)}>
      {title && <h2>{title}</h2>}
      {children}
    </div>
  );
}

export function Stat({ label, value, unit, sub, mid, children }) {
  return (
    <div className="stat">
      <div className="stat-label">{label}</div>
      <div className="stat-value"><span className={`big${mid ? ' mid' : ''}`}>{value}</span>{unit && <span className="muted">{unit}</span>}</div>
      {sub && <div className="stat-sub">{sub}</div>}
      {children}
    </div>
  );
}

// Ticker + Score. Opens a file from the company's SEC filings through the contract and goes to it. The FMP connector
// and its key are not part of the beta (owner, 2026-10-20).
export function ScoreForm({ compact = false, idPrefix = 'score' }) {
  const [ticker, setTicker] = useState('');
  const [state, setState] = useState({ kind: 'idle' });
  async function onSubmit(e) {
    e.preventDefault();
    const t = ticker.trim().toUpperCase();
    if (!t) { setState({ kind: 'error', ticker: '', error: { message: 'Enter a ticker, for example MCD.' } }); return; }
    setState({ kind: 'loading', ticker: t });
    try {
      const opened = await openFile(t, { source: 'sec' });
      navigate(`/file/${opened.file_id}`);
      setTicker(''); setState({ kind: 'idle' });   // the top bar stays on screen: ready for the next ticker
    } catch (error) {
      setState({ kind: 'error', ticker: t, error });
    }
  }
  return (
    <div className="score-form">
      <form className="form-row" onSubmit={onSubmit} aria-describedby={`${idPrefix}-status`}>
        <label htmlFor={`${idPrefix}-ticker`} className="sr-only">Ticker</label>
        <input id={`${idPrefix}-ticker`} className="input" type="search" placeholder="Ticker, e.g. MCD" value={ticker}
               onChange={(e) => setTicker(e.target.value.toUpperCase())} autoComplete="off" autoCapitalize="characters" spellCheck={false} style={{ width: compact ? 200 : 240 }} />
        <button type="submit" className="btn" disabled={state.kind === 'loading'}>{state.kind === 'loading' ? 'Scoring…' : 'Score a company'}</button>
      </form>
      <div id={`${idPrefix}-status`} aria-live="polite">
        {state.kind === 'loading' && <p className="muted">Scoring {state.ticker} from its latest 10-K…</p>}
        {state.kind === 'error' && (
          <Notice kind="error" title={errorTitleOf(state.ticker, state.error.code)}>
            <p style={{ margin: 0 }}>{state.error.message}</p>
            {SEC_ERROR_HELP[state.error.code] && <p className="muted" style={{ margin: 0 }}>{SEC_ERROR_HELP[state.error.code]}</p>}
          </Notice>
        )}
      </div>
    </div>
  );
}
