// Payment experience per company (V1 build step 4, 2026-10-15; docs/payment-experience-plan-2026-10.md): the user's own
// records with the company, kept per counterparty across files and periods, one-step entry, editable with history.
// Rules 3 (scoring-engine/additionalData.js): days beyond terms is a fact with no points and no level; a credit-related
// default (90 or more days past due, or a default notice) caps the Adjusted and Signed scores, fading with age.
//   PaymentFacts    the Score tab's block (the current entries as facts, and the default cap)
//   PaymentSection  the Adjustments tab's section (the entry form with its preview, and the history)
import { useMemo, useState } from 'react';
import { ADDITIONAL_DATA_RULES } from '../../../scoring-engine/index.js';
import { paymentHistory, previewPayment, isPaymentDefault } from '../../lib/fileContract.js';
import { enterPayment, editPayment, removePayment, remote } from '../../lib/backend.js';
import { EvidencePicker, DocumentsLine, useDocuments } from './adjustments/Evidence.jsx';
import { fmtMoney, millionsToRaw } from '../../lib/scoreView.js';
import { href } from '../../lib/router.js';
import { displayName } from '../../lib/companyName.js';
import { CapPreviewNote } from './adjustments/CapNote.jsx';

const R = ADDITIONAL_DATA_RULES;
const ErrorLine = ({ children }) => <p className="adj-error" role="alert">{children}</p>;
const fmtDate = (d) => (d ? new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '');
const daysOld = (d) => Math.max(0, Math.round((Date.now() - Date.parse(`${d}T00:00:00Z`)) / 864e5));
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

// One version in words: "35 days beyond 30-day terms; oldest invoice 120 days past due; $0.25M overdue; credit-related default".
export function paymentSummary(v) {
  const parts = [];
  if (v.daysBeyondTerms != null) parts.push(v.daysBeyondTerms < 0 ? `paid ${plural(-v.daysBeyondTerms, 'day')} early` : `${plural(v.daysBeyondTerms, 'day')} beyond ${v.termsDays != null ? `${v.termsDays}-day ` : ''}terms`);
  else if (v.termsDays != null) parts.push(`${v.termsDays}-day terms`);
  if (v.daysPastDue != null) parts.push(`oldest invoice ${plural(v.daysPastDue, 'day')} past due`);
  if (v.amountOverdue != null) parts.push(`${fmtMoney(v.amountOverdue)} overdue`);
  if (v.creditorNotice) parts.push('default notice sent');
  if (isPaymentDefault(v)) parts.push(v.nature === 'dispute' ? 'a commercial dispute (no cap)' : 'credit-related default');
  if (v.curedAt) parts.push(`paid in full ${fmtDate(v.curedAt)}`);
  return parts.join('; ');
}

// ---------- the Score tab ----------
export function PaymentFacts({ file, adjusted }) {
  let h = null;
  try { h = paymentHistory(file.file_id); } catch { h = null; }
  const current = (h?.entries || []).filter((e) => e.current.state === 'active').map((e) => e.current);
  if (!current.length) return null;
  const cap = adjusted?.score?.ruleEffects?.additionalData?.defaultCap ?? null;
  const ad = adjusted?.score?.ruleEffects?.additionalData;
  return (
    <section className="card" aria-labelledby="pay-h">
      <div className="card-head"><h2 id="pay-h">Payment experience</h2><span className="small">Your records with this company</span></div>
      {cap && (
        <p style={{ margin: 0 }}><span className="pill pill-high">High</span> Payment default, credit-related: the Adjusted score is at most <strong className="mono">{Math.round(cap.ceiling)}</strong>
          <span className="small muted"> (capped at {cap.cap} for {R.paymentDefault.fade.fullUntilMonths} months, then rising to no cap at {R.paymentDefault.fade.zeroAtMonths} months; provisional rule)</span></p>
      )}
      <ul className="pay-list">
        {current.map((v) => (
          <li key={v.entry_id}>
            <span className="mono small">{fmtDate(v.observedAt)}</span> {paymentSummary(v)}
            <span className="small muted"> · {plural(daysOld(v.observedAt), 'day')} old{v.note ? ` · ${v.note}` : ''}</span>
          </li>
        ))}
      </ul>
      <p className="small muted" style={{ margin: 0 }}>Days beyond terms is shown for information, with no points and no level, until there is outcome data to measure it. A credit-related default of {R.paymentDefault.minDaysPastDue} days or more past due, or a default notice, caps the score; a commercial dispute never does.</p>
      {ad?.payment?.disagreement?.length > 0 && <p className="small" style={{ margin: 0 }}>Your entries differ by more than {R.payment.disagreementDays} days beyond terms between dates (a fact; no points).</p>}
      <p className="small" style={{ margin: 0 }}><a href={href(`/file/${file.file_id}/adjustments`)}>Enter or edit payment experience</a> on the Adjustments tab.</p>
    </section>
  );
}

// ---------- the Adjustments tab ----------
const EMPTY = { observedAt: '', termsDays: '', daysBeyondTerms: '', daysPastDue: '', amountOverdue: '', creditorNotice: false, nature: '', curedAt: '', note: '' };
const intOrNull = (t) => (t === '' || t == null ? null : Number(t));
function toEntry(f) {
  return { observedAt: f.observedAt, termsDays: intOrNull(f.termsDays), daysBeyondTerms: intOrNull(f.daysBeyondTerms), daysPastDue: intOrNull(f.daysPastDue),
    amountOverdue: f.amountOverdue === '' ? null : millionsToRaw(f.amountOverdue), creditorNotice: f.creditorNotice,
    nature: f.nature || null, curedAt: f.curedAt || null, note: f.note };
}
const fromVersion = (v) => ({ observedAt: v.observedAt, termsDays: v.termsDays ?? '', daysBeyondTerms: v.daysBeyondTerms ?? '', daysPastDue: v.daysPastDue ?? '',
  amountOverdue: v.amountOverdue == null ? '' : String(v.amountOverdue / 1e6), creditorNotice: !!v.creditorNotice, nature: v.nature ?? '', curedAt: v.curedAt ?? '', note: v.note ?? '' });

function PaymentForm({ file, editing, onDone, onCancel }) {
  const [f, setF] = useState(editing ? fromVersion(editing) : EMPTY);
  const [name, setName] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState(null);
  const docs = useDocuments();
  const set = (k) => (e) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  const isDefault = f.creditorNotice || (f.daysPastDue !== '' && Number(f.daysPastDue) >= R.paymentDefault.minDaysPastDue);
  const entry = toEntry({ ...f, nature: isDefault ? f.nature : '' });
  const preview = useMemo(() => {
    if (!f.observedAt) return null;
    try { return { ok: previewPayment(file.file_id, entry, { entryId: editing?.entry_id ?? null }) }; } catch (e) { return { error: e.message }; }
  }, [file, JSON.stringify(entry), editing?.entry_id]);
  async function submit(e) {
    e.preventDefault();
    try {
      const by = remote ? 'account' : name.trim();
      const documents = docs.docs.length ? docs.payload() : undefined;
      if (editing) await editPayment(file.file_id, editing.entry_id, entry, { by, reason, documents });
      else await enterPayment(file.file_id, entry, { by, reason, documents });
    } catch (err) { return setError(err.message); }
    setError(null); setF(EMPTY); setReason(''); docs.reset(); onDone();
  }
  // every entry and edit needs a short reason (owner, 2026-10-22)
  const ready = f.observedAt && (remote || name.trim()) && (!isDefault || f.nature) && preview?.ok && reason.trim() && docs.ready;
  return (
    <form className="adj-block" onSubmit={submit} aria-label={editing ? 'Edit payment experience' : 'Add payment experience'}>
      <div className="adj-form">
        <label><span>Date observed</span><input className="input" type="date" value={f.observedAt} max={new Date().toISOString().slice(0, 10)} onChange={set('observedAt')} required /></label>
        <label><span>Payment terms, days</span><input className="input" type="text" inputMode="numeric" value={f.termsDays} placeholder="e.g. 30" onChange={set('termsDays')} /></label>
        <label><span>Days beyond terms</span><input className="input" type="text" inputMode="numeric" value={f.daysBeyondTerms} placeholder="e.g. 12" onChange={set('daysBeyondTerms')} /></label>
        <label><span>Oldest unpaid invoice, days past due</span><input className="input" type="text" inputMode="numeric" value={f.daysPastDue} placeholder="optional" onChange={set('daysPastDue')} /></label>
        <label><span>Amount overdue, $M</span><input className="input" type="text" inputMode="decimal" value={f.amountOverdue} placeholder="optional" onChange={set('amountOverdue')} /></label>
      </div>
      <span className="adj-check"><input type="checkbox" id={`notice-${editing?.entry_id ?? 'new'}`} checked={f.creditorNotice} onChange={set('creditorNotice')} /><label htmlFor={`notice-${editing?.entry_id ?? 'new'}`}>A default notice was sent</label></span>
      {isDefault && (
        <fieldset className="adj-choice">
          <legend>This is a default ({R.paymentDefault.minDaysPastDue} days or more past due, or a notice). The non-payment is</legend>
          <label><input type="radio" name={`nature-${editing?.entry_id ?? 'new'}`} value="credit" checked={f.nature === 'credit'} onChange={set('nature')} /> Credit-related (unable or unwilling to pay)</label>
          <label><input type="radio" name={`nature-${editing?.entry_id ?? 'new'}`} value="dispute" checked={f.nature === 'dispute'} onChange={set('nature')} /> A commercial dispute</label>
        </fieldset>
      )}
      <div className="adj-form">
        {(isDefault || f.daysPastDue !== '') && <label><span>Paid in full on (optional)</span><input className="input" type="date" value={f.curedAt} onChange={set('curedAt')} /></label>}
        {!remote && <label><span>Your name</span><input className="input" type="text" value={name} placeholder="Recorded with the entry" onChange={(e) => setName(e.target.value)} /></label>}
        <label className="adj-grow"><span>Note (optional)</span><input className="input" type="text" value={f.note} placeholder="Anything worth keeping with the entry" onChange={set('note')} /></label>
      </div>
      {preview?.ok && (
        <div className="adj-preview-box">
          <p style={{ margin: 0 }}>{preview.ok.after !== preview.ok.before
            ? <>If {editing ? 'saved' : 'entered'}: score <strong>{preview.ok.before}</strong> → <strong>{preview.ok.after}</strong> (payment default cap)</>
            : <>If {editing ? 'saved' : 'entered'}: score <strong>{preview.ok.before}</strong>, no change{isDefault && f.nature === 'dispute' ? ' (a commercial dispute never caps)' : ' (shown as a fact)'}</>}</p>
          <CapPreviewNote cap={preview.ok.cap} />
        </div>
      )}
      <EvidencePicker fileId={file.file_id} sec={file.statementSource === 'SEC'} state={docs} />
      <div className="adj-form"><label className="adj-grow"><span>Reason (required, a short text; listed with the entry on the score)</span><input className="input" type="text" value={reason} onChange={(e) => setReason(e.target.value)} /></label></div>
      {preview?.error && f.observedAt && !(isDefault && !f.nature) && <p className="small muted" style={{ margin: 0 }}>{preview.error}</p>}
      <p className="form-row" style={{ margin: 0 }}>
        <button type="submit" className="btn" disabled={!ready}>{editing ? 'Save as a new version' : 'Enter payment experience'}</button>
        {onCancel && <button type="button" className="btn btn-quiet" onClick={onCancel}>Cancel</button>}
      </p>
      {error && <ErrorLine>{error}</ErrorLine>}
    </form>
  );
}

function RemoveForm({ file, entry, onDone, onCancel }) {
  const [reason, setReason] = useState('');
  const [name, setName] = useState('');
  const [error, setError] = useState(null);
  const docs = useDocuments();   // removing a default raises the score: a document lets it count in full (step 4)
  async function submit(e) {
    e.preventDefault();
    if (!docs.ready) return setError('Give the page (or sheet and cell) for each document');
    try { await removePayment(file.file_id, entry.entry_id, { by: remote ? 'account' : name.trim(), reason, documents: docs.payload() }); } catch (err) { return setError(err.message); }
    onDone();
  }
  return (
    <form className="adj-block" onSubmit={submit} aria-label="Remove payment experience">
      <div className="adj-form">
        <label className="adj-grow"><span>Why remove it (one line, kept in the history)</span><input className="input" type="text" value={reason} onChange={(e) => setReason(e.target.value)} /></label>
        {!remote && <label><span>Your name</span><input className="input" type="text" value={name} onChange={(e) => setName(e.target.value)} /></label>}
      </div>
      <EvidencePicker fileId={file.file_id} state={docs} />
      <p className="form-row" style={{ margin: 0 }}>
        <button type="submit" className="btn" disabled={!reason.trim() || (!remote && !name.trim())}>Remove the entry</button>
        <button type="button" className="btn btn-quiet" onClick={onCancel}>Cancel</button>
      </p>
      {error && <ErrorLine>{error}</ErrorLine>}
    </form>
  );
}

export function PaymentSection({ file, onChange }) {
  const [open, setOpen] = useState(false);
  const [action, setAction] = useState(null);   // { kind: 'edit' | 'remove', entry }
  let h = null;
  try { h = paymentHistory(file.file_id); } catch { h = { entries: [] }; }
  const done = () => { setOpen(false); setAction(null); onChange(); };
  const enteredBy = (v) => `${v.enteredBy}, ${new Date(v.enteredAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}`;
  return (
    <div>
      <h3 id="payment-experience-h" tabIndex={-1}>Payment experience</h3>
      <p className="small muted" style={{ margin: 0 }}>Your own records of how {displayName(file.display?.companyName) || file.ticker} pays you, kept for the company across its 10-Ks. Days beyond terms is shown as a fact (no points). A credit-related default of {R.paymentDefault.minDaysPastDue} days or more past due, or a default notice, caps the score at {R.paymentDefault.cap}, fading with age; a commercial dispute never does. No document is needed.</p>
      <p style={{ margin: 0 }}><button type="button" className="btn btn-quiet" onClick={() => setOpen(!open)} aria-expanded={open}>{open ? 'Close' : 'Add payment experience'}</button></p>
      {open && <PaymentForm file={file} onDone={done} onCancel={() => setOpen(false)} />}
      {h.entries.length > 0 && (
        <div className="table-wrap" tabIndex={0} role="region" aria-label="Payment experience history, table, scrollable">
          <table className="table pay-table">
            <thead><tr><th scope="col">Observed</th><th scope="col">Recorded</th><th scope="col">Entered</th><th scope="col">State</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>
              {h.entries.map(({ entry_id, current: v, versions }) => (
                <tr key={entry_id} className={v.state === 'removed' ? 'pay-removed' : ''}>
                  <th scope="row" className="mono">{fmtDate(v.observedAt)}</th>
                  <td>{paymentSummary(v)}{v.note ? <span className="cell-sub">{v.note}</span> : null}
                    {v.state === 'active' && <DocumentsLine fileId={file.file_id} entry={v} />}
                    {versions.length > 1 && (
                      <details className="pay-versions"><summary className="small">Earlier versions ({versions.length - 1})</summary>
                        <ol className="small">{versions.slice(0, -1).map((x) => <li key={x.version}>Version {x.version}: {x.state === 'removed' ? `removed (${x.removedReason})` : paymentSummary(x)}{x.editReason ? ` (reason: ${x.editReason})` : ''} · {enteredBy(x)}</li>)}</ol>
                      </details>
                    )}</td>
                  <td className="small">{enteredBy(v)}</td>
                  <td className="small">{v.state === 'removed' ? `Removed: ${v.removedReason}` : v.version > 1 ? `Current (version ${v.version}${v.editReason ? `; reason: ${v.editReason}` : ''})` : 'Current'}</td>
                  <td>{v.state === 'active' && (
                    <span className="form-row">
                      <button type="button" className="btn btn-quiet btn-small" onClick={() => setAction({ kind: 'edit', entry: v })} aria-label={`Edit the entry of ${fmtDate(v.observedAt)}`}>Edit</button>
                      <button type="button" className="btn btn-quiet btn-small" onClick={() => setAction({ kind: 'remove', entry: v })} aria-label={`Remove the entry of ${fmtDate(v.observedAt)}`}>Remove</button>
                    </span>
                  )}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {action?.kind === 'edit' && <><h4>Edit the entry of {fmtDate(action.entry.observedAt)}</h4><PaymentForm file={file} editing={action.entry} onDone={done} onCancel={() => setAction(null)} /></>}
      {action?.kind === 'remove' && <><h4>Remove the entry of {fmtDate(action.entry.observedAt)}</h4><RemoveForm file={file} entry={action.entry} onDone={done} onCancel={() => setAction(null)} /></>}
    </div>
  );
}
