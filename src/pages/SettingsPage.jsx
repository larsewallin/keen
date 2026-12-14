// Settings, the account page (owner, 2026-10-27): the signed-in account (email, company, sign out) and the beta terms the
// user accepted, with a link to their text. The beta shows no organisations (each user's scores stay private to the
// account's organisation underneath). Wording: src/content/about.js (SETTINGS).
import { remote, account } from '../lib/backend.js';
import { signOut } from '../lib/supabaseClient.js';
import { href } from '../lib/router.js';
import { SETTINGS as S, DEMO } from '../content/about.js';
import { fill } from '../content/aboutValues.js';
import { Footer } from '../components/ui.jsx';

const dateOf = (iso) => (iso ? new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }) : '');

export default function SettingsPage() {
  const a = remote ? account() : null;
  return (
    <>
      <div className="page-head"><div><h1>Settings</h1><div className="meta">{fill(S.intro)}</div></div></div>
      {!remote ? (
        <section className="card"><p style={{ margin: 0 }}>{fill(S.local)}</p></section>
      ) : (
        <>
          <section className="card" aria-labelledby="account-h">
            <div className="card-head"><h2 id="account-h">{S.accountTitle}</h2></div>
            <p style={{ margin: 0, overflowWrap: 'anywhere' }}><span className="muted">{S.signedInAs}</span> {a?.demo ? DEMO.account : a?.email}</p>
            {a?.orgName && <p style={{ margin: 0 }}><span className="muted">{S.company}</span> {a.orgName}</p>}
            <p style={{ margin: 0 }}><button type="button" className="btn btn-quiet" onClick={() => signOut()}>{S.signOut}</button></p>
          </section>
          <section className="card" aria-labelledby="terms-set-h">
            <div className="card-head"><h2 id="terms-set-h">{S.termsTitle}</h2></div>
            {a?.betaTerms?.acceptedAt && <p style={{ margin: 0 }}>{S.termsAccepted.replace('{version}', a.betaTerms.version).replace('{date}', dateOf(a.betaTerms.acceptedAt))}</p>}
            <p style={{ margin: 0 }}><a href={href('/terms')}>{S.termsLink}</a></p>
          </section>
        </>
      )}
      <Footer />
    </>
  );
}
