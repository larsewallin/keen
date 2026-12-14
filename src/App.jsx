// The File app shell: sidebar navigation and a hash route per page (src/lib/router.js).
// With accounts (File's Supabase project configured), every page needs a signed-in member of an organisation; the
// files come from File's server (src/lib/backend.js). Without them (local development), the app runs in this browser
// as before.
import { Suspense, lazy, useEffect, useState } from 'react';
import Sidebar from './components/shell/Sidebar.jsx';
import RatedCompaniesPage from './pages/RatedCompaniesPage.jsx';
import ScoreCompanyPage from './pages/ScoreCompanyPage.jsx';
import FilePage from './pages/FilePage.jsx';
import SettingsPage from './pages/SettingsPage.jsx';
import { ConnectorsPage, NotFoundPage } from './pages/SimplePages.jsx';
import AboutPage from './pages/AboutPage.jsx';
import SignInPage, { BetaTermsPage, BetaTermsText } from './pages/SignInPage.jsx';
import { BetaBanner, Notice, ScoreForm } from './components/ui.jsx';
import { UpdateNotice } from './components/UpdateNotice.jsx';
import { startVersionCheck } from './lib/appVersion.js';
import { openFile, whoami, hydrate, uploadsEnabled } from './lib/backend.js';
import { UPLOAD_COMING_SOON } from './content/upload.js';
import { accountsEnabled, configProblem, supabase, signOut, isDemoTab } from './lib/supabaseClient.js';
import { DEMO } from './content/about.js';
import { navigate, useRoute } from './lib/router.js';
import { PRODUCT_NAME } from './content/product.js';
import { PublicFrame, PublicHome, PublicScorePage } from './pages/PublicPages.jsx';
import { publicStatus } from './lib/publicScore.js';

// Internal: the Admin / calibration page (Test results). Shown to admins (app_admins) and in development; the route is
// always parsed, the page renders only for them.
const AdminPage = lazy(() => import('./pages/AdminPage.jsx'));
const UploadPage = lazy(() => import('./pages/UploadPage.jsx'));
const EXTRA_ROUTES = { 'internal/test-results': 'test-results' };
const INTERNAL_NAV = { route: 'test-results', heading: 'Internal', links: [['/internal/test-results', 'test-results', 'Test results']] };

const TITLES = { company: 'Company score', signin: 'Sign in', home: 'Scored companies', files: 'Scored companies', score: 'Score a company', upload: 'Upload statements', file: 'Company score', connectors: 'Connectors',
  docs: 'Documentation', terms: 'Beta terms', settings: 'Settings', 'not-found': 'Not found', 'test-results': 'Test results' };

// Account state: 'local' (no accounts configured), 'loading', 'signed-out', 'terms' (a member who has not accepted the
// beta terms), 'ready' (a member), 'no-access', 'error'.
function useAccount() {
  const [state, setState] = useState(() => ({ status: accountsEnabled ? 'loading' : 'local' }));
  const [reload, setReload] = useState(0);
  useEffect(() => {
    if (!accountsEnabled) return undefined;
    let live = true;
    const load = async (session) => {
      if (!session) { if (live) setState({ status: 'signed-out' }); return; }
      // the shared demo: its account's own address is never shown
      session = isDemoTab() ? { ...session, user: { ...session.user, email: DEMO.account } } : session;
      try {
        const who = await whoami();
        if (!live) return;
        // a member: a user, or an approver-only seat (Workstream 4 step 5: reads the files and approves; the server refuses its writes)
        if (who.role !== 'user' && who.role !== 'approver') { setState({ status: 'no-access', who, email: session.user.email }); return; }
        if (who.betaTerms && !who.betaTerms.acceptedAt) { setState({ status: 'terms', who, email: session.user.email, onAccepted: () => setReload((n) => n + 1) }); return; }
        await hydrate();
        if (live) setState({ status: 'ready', who, email: session.user.email });
      } catch (e) { if (live) setState({ status: 'error', message: e.message, email: session.user.email }); }
    };
    supabase.auth.getSession().then(({ data }) => load(data.session));
    const { data: sub } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_IN' || event === 'SIGNED_OUT') load(session);
    });
    return () => { live = false; sub.subscription.unsubscribe(); };
  }, [reload]);
  return state;
}

// Public scoring (owner, 2026-11-08): the server's status, asked once when signed out; null while unknown
function usePublicStatus(signedOut) {
  const [state, setState] = useState(null);
  useEffect(() => {
    if (!signedOut || state) return undefined;
    let live = true;
    publicStatus().then((st) => { if (live) setState(st); });
    return () => { live = false; };
  }, [signedOut, state]);
  return state;
}

// Signed in, a public score's address opens the company as a file of the account (Score a company's path)
function OpenCompany({ ticker }) {
  const [err, setErr] = useState(null);
  useEffect(() => {
    let live = true;
    openFile(ticker, { source: 'sec' }).then((o) => { if (live) navigate(`/file/${o.file_id}`); }, (e) => { if (live) setErr(e); });
    return () => { live = false; };
  }, [ticker]);
  return err ? <Notice kind="error" title={`Could not score ${ticker}`}><p style={{ margin: 0 }}>{err.message}</p></Notice> : <p className="muted" role="status">Scoring {ticker} from its latest 10-K…</p>;
}

export default function App() {
  const route = useRoute({ extra: EXTRA_ROUTES });
  const account = useAccount();
  const signedOut = accountsEnabled && account.status === 'signed-out';
  const pub = usePublicStatus(signedOut);
  // signed out with public scoring on: the home page and the public score need no account (Documentation is for signed-in
  // users only, owner 2026-11-10)
  const publicPage = signedOut && pub?.on && ['home', 'company'].includes(route.name);
  // The FMP key is no longer kept (owner, 2026-10-20): clear one an earlier version saved in this browser.
  useEffect(() => { try { localStorage.removeItem('pulse.fmpApiKey.v1'); } catch { /* nothing to clear */ } }, []);
  // the server's version every few minutes: a newer deploy than this page shows the reload prompt (owner, 2026-10-28)
  useEffect(() => startVersionCheck(), []);
  // Signed out (or before the beta terms), the page is the sign-in or terms form, whatever the address says.
  const gate = accountsEnabled && account.status !== 'ready' && !publicPage ? (account.status === 'terms' ? 'Beta terms' : 'Sign in') : null;
  useEffect(() => { document.title = `${gate || (publicPage && route.name === 'home' ? PRODUCT_NAME : TITLES[route.name]) || PRODUCT_NAME} · ${PRODUCT_NAME}`; window.scrollTo(0, 0); }, [gate, route.name, route.params.id]);
  // A finished magic-link sign-in leaves ?code= in the address; clear it once the session exists.
  useEffect(() => {
    if (account.status === 'ready' && /[?&]code=/.test(window.location.search)) window.history.replaceState(null, '', window.location.pathname + window.location.hash);
  }, [account.status]);

  if (configProblem) {
    return (
      <div className="app-frame"><BetaBanner /><main id="main-content" className="main auth-main">
        <Notice kind="error" title={`${PRODUCT_NAME} is not configured`}><p style={{ margin: 0 }}>{configProblem}.</p></Notice>
      </main><BetaBanner position="bottom" /></div>
    );
  }
  if (publicPage) {
    const page = route.name === 'company' ? <PublicScorePage key={route.params.ticker} ticker={route.params.ticker} tab={route.params.tab} siteKey={pub.siteKey} />
      : <PublicHome siteKey={pub.siteKey} />;
    return <PublicFrame>{page}</PublicFrame>;
  }
  // signed out, while the public status is asked: the sign-in page would flash before the home page
  if (signedOut && pub === null && ['home', 'company'].includes(route.name)) return <div className="app-frame"><BetaBanner /><main id="main-content" className="main auth-main" tabIndex={-1}><p className="muted" role="status">Loading…</p></main><BetaBanner position="bottom" /></div>;
  if (accountsEnabled && account.status !== 'ready') {
    // the sign-in page (owner, 2026-11-10, invite-only, minimal): the name and the sign-in box, no disclaimer box; the beta
    // terms (signed in) keep it
    if (account.status !== 'terms') return <div className="app-frame"><main id="main-content" className="main auth-main" tabIndex={-1}><SignInPage account={account} /></main></div>;
    return <div className="app-frame"><BetaBanner /><main id="main-content" className="main auth-main" tabIndex={-1}><BetaTermsPage account={account} /></main><BetaBanner position="bottom" /></div>;
  }

  const isAdmin = import.meta.env.DEV || !!account.who?.admin;
  const internal = isAdmin ? INTERNAL_NAV : null;
  // Admin's "Open in Score page": a file on the snapshot's SEC statements (with accounts: opened by File's server).
  const openFromSnapshot = async (ticker, statements) => {
    const opened = await openFile(ticker, { source: 'sec', statements, fetchedAt: statements?.fetchedAt ?? null });
    navigate(`/file/${opened.file_id}`);
  };

  let page;
  if (route.name === 'test-results') {
    page = isAdmin
      ? <Suspense fallback={<p className="muted">Loading…</p>}><AdminPage onOpenInScore={openFromSnapshot} /></Suspense>
      : <NotFoundPage path="/internal/test-results" />;
  } else switch (route.name) {
    case 'home':
    case 'files': page = <RatedCompaniesPage />; break;
    case 'score': page = <ScoreCompanyPage />; break;
    case 'upload': page = <Suspense fallback={<p className="muted">Loading…</p>}><UploadPage /></Suspense>; break;
    case 'file': page = <FilePage key={route.params.id} id={route.params.id} tab={route.params.tab} />; break;
    case 'company': page = <OpenCompany key={route.params.ticker} ticker={route.params.ticker} />; break;
    case 'signin': page = <RatedCompaniesPage />; break;
    case 'connectors': page = <ConnectorsPage />; break;
    case 'docs': page = <AboutPage section={route.params.section} group={route.params.group} />; break;
    case 'settings': page = <SettingsPage />; break;
    case 'terms': page = <BetaTermsText />; break;
    default: page = <NotFoundPage path={route.params.path} />;
  }
  return (
    <div className="app-frame">
      <a className="skip-link" href="#main-content" onClick={(e) => { e.preventDefault(); document.getElementById('main-content')?.focus(); }}>Skip to content</a>
      <BetaBanner beta />
      <div className="app">
      <Sidebar active={route.name} internal={internal} uploads={UPLOAD_COMING_SOON ? accountsEnabled : uploadsEnabled()} account={accountsEnabled ? { email: account.email, onSignOut: () => signOut() } : null} />
      <main id="main-content" className="main" tabIndex={-1}>
        <UpdateNotice />
        {route.name !== 'score' && <div className="quickbar"><ScoreForm compact idPrefix="top" /></div>}
        {page}
      </main>
      </div>
      <BetaBanner position="bottom" beta />
    </div>
  );
}
