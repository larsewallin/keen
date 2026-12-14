// Upload statements in any format (the any-format reader, build PR 5; owner's decisions 2026-10-22): 1. who is uploading
// and where the document came from; 2. the PDF, read by Keen (about a minute); 3. the review: every line with the
// printed figure it came from, confirmed or corrected (lines Keen could not verify, or flagged by a check, one by one;
// the rest with "Confirm all" where the organisation has it), and the questions; 4. the score from the confirmed figures,
// the company, and the file. Shown in place of the Coming soon page where the server has documents on for the
// organisation (FILE_UPLOADS, FILE_UPLOADS_ORGS, FILE_PDF_READ, FILE_AI).
import { useMemo, useState } from 'react';
import { uploadDocument, previewDocument, openDocument, UPLOADER_CHOICES, SOURCE_CHOICES } from '../lib/backend.js';
import { navigate } from '../lib/router.js';
import { Notice } from '../components/ui.jsx';
import { PRODUCT_NAME } from '../content/product.js';
import { tidyName } from '../lib/companyName.js';

const NEW = '__new__';
const SECTIONS = [['income', 'Income statement'], ['balance', 'Balance sheet'], ['cashFlow', 'Cash flows'], ['fixedAssets', 'Fixed assets'], ['bank', 'Bank lines']];
export const FLAG_TEXT = Object.freeze({
  unverified: 'Not found beside its label on the cited page',
  'not-cited-by-name': 'The cited label does not name this line',
  'other-period': 'From another period\'s column',
  'mixed-units': 'Parts cited in different units',
  'not-shown': 'Not shown in the document: counted as none',
  'total-fails': 'A total these lines belong to does not add up',
  'readings-disagree': 'Two readings gave different figures',
  'from-notes': 'Read from a note',
  'unreadable-amount': 'The printed amount could not be read'
});
const m = (v) => (v == null ? '—' : (v / 1e6).toLocaleString('en-US', { maximumFractionDigits: 3 }));
const sourceText = (p) => `p. ${p.page}: ${p.label} ${p.printed}${p.units !== 'dollars' ? ` (${p.units})` : ''}`;

function Line({ id, line, decision, onDecide, bulkOn }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(line.value != null ? String(line.value / 1e6) : '');
  const own = line.confirm !== 'bulk';
  const decided = !!decision || (!own && bulkOn);
  const corrected = decision && decision.confirm !== true;
  return (
    <tr className={own && !decision ? 'row-attention' : undefined}>
      <th scope="row">{line.label}{line.column === 'prior' ? <span className="small muted"> (prior year)</span> : null}</th>
      <td className="num mono">{corrected ? (decision.status === 'value' ? m(decision.value) : decision.status === 'none' ? 'None' : 'Not provided') : line.status === 'none' ? 'None' : m(line.value)}</td>
      <td className="small">
        {line.parts?.length ? line.parts.map((p, i) => <div key={i}>{sourceText(p)}{p.ok ? '' : ' (not found on the page)'}{p.context ? <div className="muted">“{p.context}”</div> : null}</div>) : <span className="muted">Not printed in the pages read</span>}
        {line.flags?.length > 0 && <div>{line.flags.map((f) => <span key={f} className="pill pill-medium" style={{ marginRight: 4 }}>{FLAG_TEXT[f] ?? f}</span>)}</div>}
      </td>
      <td>
        {editing ? (
          <span className="form-row" style={{ margin: 0 }}>
            <label className="sr-only" htmlFor={`v-${id}`}>{line.label}, USD millions</label>
            <input id={`v-${id}`} className="input input-small" inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} />
            <button type="button" className="btn btn-small" onClick={() => { const n = Number(value.replace(/,/g, '')); if (Number.isFinite(n)) { onDecide(id, { value: n * 1e6, status: 'value' }); setEditing(false); } }}>Save</button>
            <button type="button" className="btn btn-quiet btn-small" onClick={() => { onDecide(id, { status: 'none' }); setEditing(false); }}>None</button>
            <button type="button" className="btn btn-quiet btn-small" onClick={() => { onDecide(id, { status: 'notProvided' }); setEditing(false); }}>Not provided</button>
          </span>
        ) : (
          <span className="form-row" style={{ margin: 0 }}>
            {decided && !corrected ? <span className="small">Confirmed</span> : corrected ? <span className="small">Corrected</span>
              : <button type="button" className="btn btn-small" onClick={() => onDecide(id, { confirm: true })}>Confirm</button>}
            <button type="button" className="btn btn-quiet btn-small" onClick={() => setEditing(true)}>Correct</button>
            {decision && <button type="button" className="btn btn-quiet btn-small" onClick={() => onDecide(id, null)}>Undo</button>}
          </span>
        )}
      </td>
    </tr>
  );
}

// initial: a reading to start from (the review's render check only; the page itself starts with none)
export default function DocumentUpload({ initial = null } = {}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [who, setWho] = useState(initial ? { relationship: 'supplier', other: '', source: 'public-filing' } : { relationship: '', other: '', source: '' });
  const [read, setRead] = useState(initial);
  const [decisions, setDecisions] = useState({});
  const [bulkOn, setBulkOn] = useState(false);
  const [answers, setAnswers] = useState({ industry: '', basis: 'audited', yearsOfAccounts: '', takesDeposits: '', bankruptcy: '', bankruptcyDate: '', goingConcern: null, unitsConfirmed: false });
  const [preview, setPreview] = useState(null);
  const [choice, setChoice] = useState(null);
  const [name, setName] = useState('');
  const [same, setSame] = useState(null);
  const run = async (fn) => { setBusy(true); setError(null); try { await fn(); } catch (e) { setError(e); } finally { setBusy(false); } };
  const whoReady = who.relationship && who.source && (who.relationship !== 'other' || who.other.trim());
  const decide = (id, d) => { setPreview(null); setDecisions((x) => { const y = { ...x }; if (d) y[id] = d; else delete y[id]; return y; }); };
  const lines = useMemo(() => Object.entries(read?.lines || {}).filter(([, l]) => l.status === 'value' || l.status === 'none'), [read]);
  const own = lines.filter(([, l]) => l.confirm !== 'bulk');
  const bulk = lines.filter(([, l]) => l.confirm === 'bulk');
  const left = own.filter(([id]) => !decisions[id]).length + (bulkOn ? 0 : bulk.filter(([id]) => !decisions[id]).length);
  const gc = read?.answers?.goingConcern;
  const answersOut = () => ({
    industry: answers.industry ? { choice: answers.industry } : null, basis: answers.basis, takesDeposits: answers.takesDeposits === 'yes' ? true : answers.takesDeposits === 'no' ? false : null,
    ...(answers.yearsOfAccounts ? { yearsOfAccounts: Number(answers.yearsOfAccounts) } : {}),
    bankruptcy: { answer: answers.bankruptcy, ...(answers.bankruptcy === 'yes' ? { date: answers.bankruptcyDate } : {}) },
    ...(answers.goingConcern ? { goingConcern: { answer: answers.goingConcern } } : {}),
    ...(answers.unitsConfirmed ? { unitsConfirmed: true } : {})
  });
  async function pick(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    await run(async () => {
      const r = await uploadDocument(file, { relationship: who.relationship, source: who.source, ...(who.relationship === 'other' ? { other: who.other } : {}) });
      setRead(r); setDecisions({}); setBulkOn(false); setPreview(null); setSame(null);
      setChoice(r.similar?.[0]?.id ?? (r.companies?.length ? null : NEW)); setName(r.answers?.companyName ?? '');
    });
  }
  const check = () => run(async () => setPreview(await previewDocument(read.extractionId, { decisions, answers: answersOut(), confirmAll: bulkOn })));
  const open = (sameAsNone = false) => run(async () => {
    const company = choice === NEW ? { name, ...(sameAsNone ? { sameAsNone: true } : {}) } : { id: choice };
    try {
      const r = await openDocument(read.extractionId, { decisions, answers: answersOut(), confirmAll: bulkOn, company });
      navigate(`/file/${r.file_id}`);
    } catch (err) {
      if (err.code === 'same-company') { setSame(err.detail?.similar ?? []); return; }
      throw err;
    }
  });
  const set = (k) => (e) => { setPreview(null); setAnswers((a) => ({ ...a, [k]: e.target.value })); };
  const scored = preview?.outcome === 'scored';
  return (
    <section className="card" aria-labelledby="doc-h">
      <div className="card-head"><h1 id="doc-h">Upload statements</h1><span className="small">A private company, from its annual statements</span></div>
      <ol className="small">
        <li>Say who is uploading and where the document came from.</li>
        <li>Upload the statements in any format: a PDF (a scan works too, up to 40 pages), a photo (JPEG or PNG), an Excel workbook in any layout, a CSV or a Word document. {PRODUCT_NAME} reads them (about a minute; a scan is read twice) and shows every figure with the page it came from.</li>
        <li>Confirm or correct each figure and answer the questions. The score is computed from the figures you confirm.</li>
      </ol>
      <fieldset className="adj-choice" disabled={busy || !!read}>
        <legend>Who is uploading?</legend>
        <label><span>Your relationship to the company</span>
          <select className="input" value={who.relationship} onChange={(e) => setWho({ ...who, relationship: e.target.value })}>
            <option value="">Choose…</option>{Object.entries(UPLOADER_CHOICES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select></label>
        {who.relationship === 'other' && <label><span>How you are related to it</span><input className="input" value={who.other} maxLength={200} onChange={(e) => setWho({ ...who, other: e.target.value })} /></label>}
        <label><span>Where the document came from</span>
          <select className="input" value={who.source} onChange={(e) => setWho({ ...who, source: e.target.value })}>
            <option value="">Choose…</option>{Object.entries(SOURCE_CHOICES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select></label>
      </fieldset>
      <p className="form-row" style={{ margin: 0 }}>
        <input type="file" accept=".pdf,.jpg,.jpeg,.png,.xlsx,.csv,.docx" id="doc-file" className="sr-only" onChange={pick} disabled={busy || !whoReady} />
        <label htmlFor="doc-file" className={`btn${!whoReady ? ' btn-disabled' : ''}`} aria-disabled={!whoReady}>{busy && !read ? 'Reading the statements…' : read ? 'Upload another document' : 'Upload the statements'}</label>
        {busy && !read && <span className="small muted" role="status"> This takes about a minute.</span>}
      </p>
      {error && <p className="adj-error" role="alert">{error.message}{error.detail?.lines ? ` (${error.detail.lines.length} left)` : ''}</p>}
      {read && (
        <div className="adj-block">
          <p style={{ margin: 0 }}><strong>{tidyName(read.answers?.companyName || read.name)}</strong>{read.answers?.fiscalYearEnd ? `, fiscal year ended ${read.answers.fiscalYearEnd}` : ''}.
            <span className="small muted"> Read {read.pagesSent.length} of {read.pagesTotal} pages.</span></p>
          <p className="small" style={{ margin: 0 }}>{own.length} line{own.length === 1 ? '' : 's'} need{own.length === 1 ? 's' : ''} your check (highlighted); {bulk.length} were found beside their labels and passed every check.</p>
          {read.canConfirmAll && bulk.length > 0 && (
            <label className="adj-radio"><input type="checkbox" checked={bulkOn} onChange={(e) => { setBulkOn(e.target.checked); setPreview(null); }} /> Confirm all {bulk.length} lines that passed every check</label>
          )}
          {SECTIONS.map(([sec, title]) => {
            const rows = lines.filter(([, l]) => l.key.startsWith(`${sec}.`));
            if (!rows.length) return null;
            return (
              <div key={sec} className="table-wrap" tabIndex={0} role="region" aria-label={`${title}: lines to confirm, scrollable`}>
                <table className="table table-stack">
                  <caption className="small" style={{ textAlign: 'left' }}><strong>{title}</strong> (USD millions)</caption>
                  <thead><tr><th scope="col">Line</th><th scope="col" className="num">Figure</th><th scope="col">Printed in the document</th><th scope="col">Your check</th></tr></thead>
                  <tbody>{rows.map(([id, l]) => <Line key={id} id={id} line={l} decision={decisions[id]} onDecide={decide} bulkOn={bulkOn} />)}</tbody>
                </table>
              </div>
            );
          })}
          <fieldset className="adj-choice">
            <legend>About the company</legend>
            <label><span>Industry</span><select className="input" value={answers.industry} onChange={set('industry')}><option value="">Choose…</option>{(read.choices?.industries || []).map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</select></label>
            <label><span>The statements are</span><select className="input" value={answers.basis} onChange={set('basis')}>{['audited', 'reviewed', 'compiled', 'management'].map((b) => <option key={b} value={b}>{b === 'management' ? 'management accounts' : b}</option>)}</select></label>
            <label><span>Years of annual accounts the company has</span><input className="input input-small" inputMode="numeric" value={answers.yearsOfAccounts} onChange={set('yearsOfAccounts')} /></label>
            <label><span>Does the company take deposits?</span><select className="input" value={answers.takesDeposits} onChange={set('takesDeposits')}><option value="">Choose…</option><option value="no">No</option><option value="yes">Yes</option></select></label>
            <label><span>Has the company filed for bankruptcy, receivership or an assignment for the benefit of creditors in the last 12 months?</span>
              <select className="input" value={answers.bankruptcy} onChange={set('bankruptcy')}><option value="">Choose…</option><option value="no">No</option><option value="yes">Yes</option><option value="unknown">Unknown</option></select></label>
            {answers.bankruptcy === 'yes' && <label><span>Date filed</span><input className="input input-small" type="date" value={answers.bankruptcyDate} onChange={set('bankruptcyDate')} /></label>}
            {answers.bankruptcy === 'unknown' && <p className="small muted" style={{ margin: 0 }}>Shown on the score as “Bankruptcy filing not checked”, and counted as no filing.</p>}
            <label><span>Does the auditor's report state substantial doubt about the company's ability to continue as a going concern?{gc && !gc.unknown ? ` Read from the auditor's report: ${gc.stated ? 'yes' : 'no'}.` : ' No auditor\'s report was found in the document.'}</span>
              <select className="input" value={answers.goingConcern ?? (gc?.unknown ? 'unknown' : gc?.stated ? 'yes' : 'no')} onChange={set('goingConcern')}><option value="no">No</option><option value="yes">Yes</option><option value="unknown">Unknown</option></select></label>
          </fieldset>
          <p className="form-row" style={{ margin: 0 }}>
            <button type="button" className="btn" disabled={busy || left > 0} onClick={check}>{left > 0 ? `${left} line${left === 1 ? '' : 's'} left to confirm` : 'Check and score'}</button>
          </p>
          {preview && (scored
            ? <p style={{ margin: 0 }}>Score <strong className="mono">{preview.score.total}</strong> ({preview.score.label}), {preview.score.pointsWithInput} of 100 points had an input{preview.corrections ? `; ${preview.corrections} correction${preview.corrections === 1 ? '' : 's'}` : ''}. Not saved yet.</p>
            : <Notice kind="warn" title={preview.outcome === 'needsConfirmation' ? 'Check the units' : 'No score'}><p style={{ margin: 0 }}>{preview.message}</p>
                {preview.outcome === 'needsConfirmation' && <button type="button" className="btn btn-small" onClick={() => { setAnswers((a) => ({ ...a, unitsConfirmed: true })); setPreview(null); }}>The units are as printed</button>}</Notice>)}
          {preview?.checks && [['To fix before a score', preview.checks.blocked], ['Flagged (scored, shown with the score)', preview.checks.flagged]].map(([t, items]) => (items?.length ? <div key={t}><p className="small" style={{ margin: 0 }}><strong>{t}</strong></p><ul className="small">{items.map((x, i) => <li key={i}>{x}</li>)}</ul></div> : null))}
          {scored && (
            <fieldset className="adj-choice">
              <legend>Which company is it?</legend>
              {read.companies.map((c) => <label key={c.id} className="adj-radio"><input type="radio" name="doc-company" checked={choice === c.id} onChange={() => { setChoice(c.id); setSame(null); }} /> {tidyName(c.name)}</label>)}
              <label className="adj-radio"><input type="radio" name="doc-company" checked={choice === NEW} onChange={() => { setChoice(NEW); setSame(null); }} /> A new company</label>
              {choice === NEW && <label><span>Company name</span><input className="input" type="text" value={name} onChange={(e) => { setName(e.target.value); setSame(null); }} /></label>}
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
          {scored && !same && <p className="form-row" style={{ margin: 0 }}><button type="button" className="btn" disabled={busy || !choice || (choice === NEW && !name.trim())} onClick={() => open(false)}>Open the score</button></p>}
        </div>
      )}
      <p className="small muted" style={{ margin: 0 }}>The document is stored privately for your account. Only the statement pages are sent to the AI service that reads them, never your name or your company's. The score is beta and not yet validated on private companies' outcomes.</p>
    </section>
  );
}
