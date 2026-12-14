// Upload statements (Workstream 3 release 1; docs/ws3-upload-route-2026-10.md): a private company scored from Keen's
// Excel template. 1. Download the template and fill it in. 2. Upload it: the server reads it back, runs the checks and
// scores it as a preview (nothing is opened yet). 3. Say which company it is: one of the organisation's companies, or a
// new one (a close name match asks "Is this the same company?"). 4. Open the file. Shown only when File's server has
// uploads switched on (FILE_UPLOADS). Not shown while UPLOAD_COMING_SOON is set (owner, 2026-10-21): every signed-in
// organisation sees the Coming soon page instead; the template flow below stays in place.
import { useState } from 'react';
import templateUrl from '../../templates/keen-upload-template-2.xlsx?url';
import { uploadStatements, rereadStatements, openStatementUpload, uploadsEnabled, documentsEnabled } from '../lib/backend.js';
import DocumentUpload from './DocumentUpload.jsx';
import { navigate } from '../lib/router.js';
import { Notice, ContactLine } from '../components/ui.jsx';
import { PRODUCT_NAME, CONTACT_URL } from '../content/product.js';
import { UPLOAD_COMING_SOON, UPLOAD_COMING_SOON_TEXT } from '../content/upload.js';
import { tidyName } from '../lib/companyName.js';

const NEW = '__new__';

function Checks({ checks }) {
  if (!checks) return null;
  const list = (title, items) => (items.length ? <><p className="small" style={{ margin: 0 }}><strong>{title}</strong></p><ul className="small">{items.map((m, i) => <li key={i}>{m}</li>)}</ul></> : null);
  return <>{list('Refused', checks.refused)}{list('To fix before a score', checks.blocked)}{list('Flagged (scored, shown with the score)', checks.flagged)}</>;
}

// owner, 2026-11-09: an organisation without documents switched on (not in FILE_UPLOADS_ORGS, and the demo) sees the
// contact line; the Coming soon text only while no contact link is set
function ComingSoon() {
  return <section className="card" aria-labelledby="upload-h"><h1 id="upload-h">Upload statements</h1>{CONTACT_URL ? <ContactLine className="" /> : <p>{UPLOAD_COMING_SOON_TEXT}</p>}</section>;
}

// documents in any format replace the Coming soon page where the server has them on for the organisation (owner,
// 2026-10-22: the Coming soon page is replaced when the reader is switched on)
export default function UploadRoute() {
  if (documentsEnabled()) return <DocumentUpload />;
  return UPLOAD_COMING_SOON ? <ComingSoon /> : <UploadPage />;
}

function UploadPage() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [read, setRead] = useState(null);           // the server's preview
  const [confirmUnits, setConfirmUnits] = useState(false);
  const [choice, setChoice] = useState(null);       // a company id, or NEW
  const [name, setName] = useState('');
  const [same, setSame] = useState(null);           // the close matches the server asked about
  if (!uploadsEnabled()) {
    return <section className="card"><h1>Upload statements</h1><p>Uploading statements is not switched on for {PRODUCT_NAME} yet.</p></section>;
  }
  const run = async (fn) => { setBusy(true); setError(null); try { await fn(); } catch (e) { setError(e); } finally { setBusy(false); } };
  async function pick(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    await run(async () => {
      const r = await uploadStatements(file);
      setRead(r); setConfirmUnits(false); setSame(null);
      const match = r.similar?.[0];
      setChoice(match ? match.id : r.companies?.length ? null : NEW);
      setName(r.companyName ?? '');
    });
  }
  const confirm = () => run(async () => { setRead(await rereadStatements(read.uploadId, { confirmUnits: true })); setConfirmUnits(true); });
  const open = (sameAsNone = false) => run(async () => {
    const company = choice === NEW ? { name, ...(sameAsNone ? { sameAsNone: true } : {}) } : { id: choice };
    try {
      const r = await openStatementUpload(read.uploadId, { confirmUnits, company });
      navigate(`/file/${r.file_id}`);
    } catch (e) {
      if (e.code === 'same-company') { setSame(e.detail?.similar ?? []); return; }
      throw e;
    }
  });
  const scored = read?.outcome === 'scored';
  return (
    <section className="card" aria-labelledby="upload-h">
      <div className="card-head"><h1 id="upload-h">Upload statements</h1><span className="small">A private company, from its annual statements</span></div>
      <ol className="small">
        <li><a href={templateUrl} download="keen-upload-template-2.xlsx">Download the Excel template</a> and fill it in from the company's annual statements (US GAAP, in US dollars).</li>
        <li>Upload it. {PRODUCT_NAME} checks it and shows the score before anything is saved.</li>
        <li>Say which company it is, then open the score.</li>
      </ol>
      <p className="form-row" style={{ margin: 0 }}>
        <input type="file" accept=".xlsx" id="upload-file" className="sr-only" onChange={pick} disabled={busy} />
        <label htmlFor="upload-file" className="btn">{busy && !read ? 'Uploading…' : read ? 'Upload another workbook' : 'Upload the workbook'}</label>
      </p>
      {error && <p className="adj-error" role="alert">{error.message}</p>}
      {read && (
        <div className="adj-block">
          <p style={{ margin: 0 }}><strong>{tidyName(read.companyName) || 'The workbook'}</strong>{read.periodEnd ? `, fiscal year ended ${read.periodEnd}` : ''}</p>
          {scored
            ? <p style={{ margin: 0 }}>Score <strong className="mono">{read.score.total}</strong> ({read.score.label}), {read.score.pointsWithInput} of 100 points had an input. Not saved yet.</p>
            : <Notice kind="warn" title={read.outcome === 'needsConfirmation' ? 'Check the units' : 'No score'}><p style={{ margin: 0 }}>{read.message}</p></Notice>}
          {read.outcome === 'needsConfirmation' && (
            <p className="form-row" style={{ margin: 0 }}><button type="button" className="btn btn-small" onClick={confirm} disabled={busy}>The units are as printed</button>
              <span className="small muted"> or correct the units in the workbook and upload it again</span></p>
          )}
          <Checks checks={read.checks} />
          {scored && (
            <fieldset className="adj-choice">
              <legend>Which company is it?</legend>
              {read.companies.map((c) => (
                <label key={c.id} className="adj-radio"><input type="radio" name="company" checked={choice === c.id} onChange={() => { setChoice(c.id); setSame(null); }} />
                  {tidyName(c.name)} <span className="small muted">({c.files} file{c.files === 1 ? '' : 's'}{c.latestPeriodEnd ? `, latest ${c.latestPeriodEnd}` : ''})</span></label>
              ))}
              <label className="adj-radio"><input type="radio" name="company" checked={choice === NEW} onChange={() => { setChoice(NEW); setSame(null); }} /> A new company</label>
              {choice === NEW && <label><span>Company name</span><input className="input" type="text" value={name} onChange={(e) => { setName(e.target.value); setSame(null); }} /></label>}
              {read.similar?.length > 0 && choice === NEW && !same && <p className="small" style={{ margin: 0 }}>You already have {read.similar.map((c) => c.name).join(', ')}.</p>}
            </fieldset>
          )}
          {same && (
            <Notice kind="warn" title="Is this the same company?">
              <p style={{ margin: 0 }}>You already have {same.map((c) => c.name).join(' and ')}.</p>
              <p className="form-row" style={{ margin: 0 }}>
                {same.map((c) => <button key={c.id} type="button" className="btn btn-small" onClick={() => { setChoice(c.id); setSame(null); }}>Yes: {tidyName(c.name)}</button>)}
                <button type="button" className="btn btn-quiet btn-small" onClick={() => open(true)} disabled={busy}>No, a different company</button>
              </p>
            </Notice>
          )}
          {scored && !same && (
            <p className="form-row" style={{ margin: 0 }}>
              <button type="button" className="btn" disabled={busy || !choice || (choice === NEW && !name.trim())} onClick={() => open(false)}>Open the score</button>
            </p>
          )}
        </div>
      )}
      <p className="small muted" style={{ margin: 0 }}>The workbook is stored privately for your account. The score is beta and not yet validated on private companies' outcomes.</p>
    </section>
  );
}
