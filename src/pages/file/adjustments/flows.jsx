// The adjustment flows (requests and signing): a requester (the customer, the customer's agent, or the user) requests a
// restatement, a correction or additional data, with evidence; the user accepts (possibly with a changed value) or
// rejects (with a reason) each request, and signs the Adjusted score. Every rule is the file contract's; its messages
// are shown as they are.
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  getFile, restatementTaxRate, restatementBase, correctableInputs, previewCorrections, previewRestatement, currentScore,
  correctionDetail, ifAccepted, requestState, RATIOS_REACHED, ADDITIONAL_DATA_FIELDS, previewEntry, DEBT_FIELD, OBLIGATION_FIELD, leaseEntryIgnoredOn
} from '../../../lib/fileContract.js';
import { DEBT_TYPES, SUPPLIER_FINANCE_LINES, OBLIGATION_TYPES, REFUSED_OBLIGATIONS, FUNDED_ASSETS } from '../../../../scoring-engine/index.js';
import { decide, enter, remote } from '../../../lib/backend.js';
import { EvidencePicker, DocumentsLine, AttachLater, useDocuments } from './Evidence.jsx';
import { CUSTOMER_WORD_FLAG, STATE_LABEL, evidenceLabel, onCustomerWord, requesterLine, roleLabel } from '../../../lib/requests.js';
import { MILLION, formatRatio, ratioLabel } from '../../../lib/ratioFormat.js';
import { APPROX_OI_WARNING, fmtMoney, fmtPts, millionsToRaw } from '../../../lib/scoreView.js';
import { PRODUCT_NAME } from '../../../content/product.js';
import { CapPreviewNote, CapIfAccepted } from './CapNote.jsx';
import { CREDIT_LINES_PROMPT, DEFINED_ZERO_DEBT_TEXT, LEASE_NOT_FILED_TEXT } from '../../../content/about.js';
import { fill } from '../../../content/aboutValues.js';

// EBITDA = operating income + D&A (the engine's definition); null if a part is blank.
export const filingEbitda = (fin) => (Number.isFinite(fin.income.operatingIncome) && Number.isFinite(fin.cashFlow.depreciationAndAmortization)
  ? fin.income.operatingIncome + fin.cashFlow.depreciationAndAmortization : null);

const ErrorLine = ({ children }) => <p className="adj-error" role="alert">{children}</p>;
// One baseline and one wording in every entry form (QA Q7): the score the file shows now -> the score with this entry.
export function PreviewLine({ before, after, verb = 'entered', cap = null }) {
  return (
    <>
      <p style={{ margin: 0 }}>If {verb}: score <strong>{before}</strong> → <strong>{after}</strong>
</p>
      <CapPreviewNote cap={cap} />
    </>
  );
}

// V1 single-user entry (2026-10-15): the user enters an item on their own file; it is recorded as requested and
// accepted by that user in one step (fileContract.js enter). No document or evidence is needed. A short reason is
// required for every entry (owner, 2026-10-22: users are responsible for what they enter); a note is optional. With
// accounts, File's server records the signed-in account as the one who entered it, so no name is typed. Documents
// (Workstream 4 step 3) can be attached when File's server has them switched on.
const NO_ENTRANT = { name: '', reason: '', note: '' };
function useEntrant(file) {
  const [r, setR] = useState(NO_ENTRANT);
  const docs = useDocuments();
  const valid = (remote || r.name.trim() !== '') && r.reason.trim() !== '' && docs.ready;
  const value = () => ({ by: remote ? 'account' : r.name.trim(), reason: r.reason, note: r.note, ...(docs.docs.length ? { documents: docs.payload() } : {}) });
  const reset = () => { setR(NO_ENTRANT); docs.reset(); };
  const fields = () => (
    <>
    <EvidencePicker fileId={file.file_id} sec={file.statementSource === 'SEC'} state={docs} />
    <div className="adj-form">
      {!remote && (
        <label><span>Your name</span>
          <input className="input" type="text" value={r.name} placeholder="Recorded with the entry" onChange={(e) => setR({ ...r, name: e.target.value })} /></label>
      )}
      <label className="adj-grow"><span>Reason (required, a short text; listed with the entry on the score)</span>
        <input className="input" type="text" value={r.reason} placeholder="One line" onChange={(e) => setR({ ...r, reason: e.target.value })} /></label>
      <label className="adj-grow"><span>Note (optional)</span>
        <input className="input" type="text" value={r.note} placeholder="Anything worth keeping with the entry" onChange={(e) => setR({ ...r, note: e.target.value })} /></label>
    </div>
    </>
  );
  return { fields, valid, value, reset };
}

// "EBITDA $X = operating income $Y + D&A $Z · FMP reports $W", with the gap when over 5%.
export function EbitdaLine({ fin }) {
  const e = filingEbitda(fin), reported = fin.income.ebitdaReported;
  const gap = e != null && Number.isFinite(reported) && reported !== 0 ? (e - reported) / Math.abs(reported) : null;
  return (
    <p className="small muted" style={{ margin: 0 }}>
      {e == null
        ? <>EBITDA missing: operating income or D&amp;A is blank in the filing</>
        : <>EBITDA {fmtMoney(e)} = operating income {fmtMoney(fin.income.operatingIncome)} + D&amp;A {fmtMoney(fin.cashFlow.depreciationAndAmortization)}</>}
      {e != null && /^approximate:/.test(fin.sources?.fields?.['income.operatingIncome'] ?? '') && <strong> · operating income is pre-tax income + interest expense: {APPROX_OI_WARNING}</strong>}
      {Number.isFinite(reported) && <> · FMP reports {fmtMoney(reported)}</>}
      {gap != null && Math.abs(gap) > 0.05 && <strong> (differs by {gap > 0 ? '+' : ''}{(gap * 100).toFixed(0)}%)</strong>}
    </p>
  );
}

// ---------- restatement request ----------

export function RestatementRequest({ file, fin, onChange }) {
  const [valueText, setValueText] = useState('');
  const who = useEntrant(file);
  const [cash, setCash] = useState(null);   // required choice: true = cash cost, false = non-cash
  const [tax] = useState(() => restatementTaxRate(file.file_id));
  const pctTax = `${(tax.rate * 100).toFixed(1)}%`;
  const taxNote = tax.source === 'fallback' ? `${pctTax}, a standard rate (the filing's own rate can't be computed)` : `${pctTax}, the filing's effective rate${tax.source === 'filing (clamped)' ? ', limited to between 0% and 40%' : ''}`;
  const [error, setError] = useState(null);
  const base = useMemo(() => restatementBase(file.file_id), [file]);
  const typed = millionsToRaw(valueText);
  const preview = useMemo(() => {
    if (typed == null || cash === null) return null;
    try { return { ok: previewRestatement(file.file_id, { value: typed, cash }) }; } catch (e) { return { error: e.message }; }
  }, [file, typed, cash]);

  async function submit(e) {
    e.preventDefault();
    const value = millionsToRaw(valueText);   // $M as typed -> raw dollars for the contract
    if (value == null) return setError('Enter the requested EBITDA as a number, in $ millions.');
    try {
      await enter(file.file_id, { input: 'ebitda', value, cash, ...who.value() });
    } catch (err) { return setError(err.message); }
    onChange(getFile(file.file_id));
    setValueText(''); setCash(null); setError(null); who.reset();
  }

  return (
    <div className="adj-block">
      <p className="small muted" style={{ margin: 0 }}>
        Restates the filed period as if the one-time item were removed; not a forecast.
        The balance sheet stays as filed.
      </p>
      <details className="adj-explain small">
        <summary>What a restatement changes</summary>
        <ul>
          <li>EBITDA: debt to EBITDA, EBITDA to interest.</li>
          <li>Operating income: operating margin.</li>
          <li>Net income after tax at {taxNote}: net margin, ROE, ROA.</li>
          <li>For a cash cost, also operating cash flow and free cash flow: the operating cash flow ratio, free cash flow to debt, the 12-month coverage.</li>
          <li>Unchanged: cash, debt and equity of the figures it is applied to (as filed, or as changed by accepted requests).</li>
        </ul>
      </details>
      <p style={{ margin: 0 }}>{base.corrected ? 'EBITDA after the accepted figure changes' : 'Filed EBITDA'}: <strong>{fmtMoney(base.ebitda)}</strong>
      </p>
      {base.corrected && <p className="small muted" style={{ margin: 0 }}>A restatement is the one-time item on top of the accepted figure changes; a later accepted restatement replaces an earlier one.</p>}

      <form className="adj-form" onSubmit={submit}>
        <label>
          <span>Requested EBITDA, $M</span>
          <input className="input" type="text" inputMode="text" autoComplete="off" value={valueText} placeholder={String(Math.round((base.ebitda ?? filingEbitda(fin)) / MILLION))}
                 onChange={(e) => setValueText(e.target.value)} />
          <span className="adj-preview">{millionsToRaw(valueText) == null ? ' ' : `= ${fmtMoney(millionsToRaw(valueText))}`}</span>
        </label>
        <fieldset className="adj-choice">
          <legend>The item is (required)</legend>
          <label><input type="radio" name="adj-cash" checked={cash === true} onChange={() => setCash(true)} /> Cash cost</label>
          <label><input type="radio" name="adj-cash" checked={cash === false} onChange={() => setCash(false)} /> Non-cash</label>
        </fieldset>
        {preview?.ok && <div className="adj-preview-box"><PreviewLine before={preview.ok.before} after={preview.ok.after} cap={preview.ok.cap} /></div>}
        {preview?.error && <p className="small muted" style={{ margin: 0 }}>{preview.error}</p>}
        {who.fields()}
        <button type="submit" className="btn" disabled={!who.valid || cash === null}>Enter the restatement</button>
      </form>
      {error && <ErrorLine>{error}</ErrorLine>}
    </div>
  );
}

// One line per restated figure, from the signed score's restatement record.
function RestatementSummary({ restatement: r }) {
  const fields = { 'income.operatingIncome': 'Operating income', 'income.netIncome': 'Net income',
    'cashFlow.operatingCashFlow': 'Operating cash flow', 'cashFlow.freeCashFlow': 'Free cash flow' };
  const seen = r.changes.filter((c) => fields[c.field]);
  const signed = (n) => (n >= 0 ? '+' : '') + fmtMoney(n);
  return (
    <p className="small muted" style={{ margin: 0 }}>
      Restated: EBITDA {signed(r.delta)}
      {seen.map((c) => <span key={c.field}>; {fields[c.field]} {signed(c.after - c.before)}</span>)}
      {!seen.some((c) => c.field === 'income.netIncome') && <span>; net income {signed(r.afterTaxDelta)} (as ratios)</span>}
      {' '}(tax at {(r.taxRate * 100).toFixed(1)}%, {r.taxRateSource === 'fallback' ? 'a standard rate' : r.taxRateSource === 'filing (clamped)' ? 'the filing\'s rate limited to between 0% and 40%' : 'the filing\'s effective rate'}; {r.cash ? 'a cash cost' : 'non-cash: cash flow unchanged'}).
    </p>
  );
}

const signedMoney = (n) => (n == null ? '—' : `${n >= 0 ? '+' : '−'}${fmtMoney(Math.abs(n))}`);

function requestTitle(pr) {
  const input = pr.input ?? 'ebitda';
  const entries = pr.corrections ?? pr.items ?? [];
  if (input === 'ebitda') return `EBITDA ${fmtMoney(pr.value)}${typeof pr.amount === 'number' ? ` (one-time item ${signedMoney(pr.amount)})` : ''}`;
  // revision 45: a confirmation (one click, no document)
  if (input === 'confirmation') return fill(DEFINED_ZERO_DEBT_TEXT.confirmed, { user: pr.decision?.by ?? pr.recordedBy?.name ?? pr.requester?.name ?? '', date: String(pr.decision?.at ?? pr.proposedAt ?? '').slice(0, 10) });
  const prefix = input === 'additional' ? 'Additional data' : 'Correction';
  return `${prefix}: ${entries.map((c) => (c.field === 'trade.payment' ? paymentText(c) : (c.field === DEBT_FIELD || c.field === OBLIGATION_FIELD) ? `${c.label} ${fmtMoney(c.amount)}${typeof c.dueWithin12Months === 'number' && c.dueWithin12Months !== c.amount ? ` (${fmtMoney(c.dueWithin12Months)} due within 12 months)` : ''}` : c.filledIn ? `${c.label} ${input === 'additional' ? '' : 'blank → '}${fmtMoney(c.corrected)}${input === 'additional' ? '' : ' (filled in)'}`
    : `${c.label} ${fmtMoney(c.filing)} → ${fmtMoney(c.corrected)}`)).join('; ')}`;
}
// "Payment experience: 40 days beyond terms, 9 trade lines (Provider), observed 2026-10-01; payment default: 120 days past due on $250K".
function paymentText(c) {
  const d = c.default;
  const def = d ? `; payment default: ${d.creditorNotice ? 'creditor\'s default notice' : `${d.daysPastDue ?? '?'} days past due on ${fmtMoney(d.amount)}`}` : '';
  return `payment experience: ${c.dbt} days beyond terms, ${c.tradeLines} trade line${c.tradeLines === 1 ? '' : 's'} (${c.source}), observed ${c.observedAt}${def}`;
}
const kindOf = (pr) => ((pr.input ?? 'ebitda') === 'ebitda' ? (pr.cash === true ? 'restatement, cash cost' : pr.cash === false ? 'restatement, non-cash' : 'restatement, cash / non-cash not recorded')
  : pr.input === 'additional' ? 'additional data' : pr.input === 'confirmation' ? 'confirmation' : 'data correction');
const when = (iso) => (iso ? new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : 'date not recorded');

// Revision 44: an entry made from the leases flag, left out because the lease line already counts as debt on this file
function LeaseEntryNote({ pr, fileId }) {
  const why = (pr.items || []).filter((c) => c.from === 'lease').map((c) => { try { return leaseEntryIgnoredOn(fileId, c); } catch { return null; } }).find(Boolean);
  return why ? <p className="small" style={{ margin: 0 }}><span className="pill pill-low">Not counted</span> The lease entry is {why}.</p> : null;
}
// Who asked, on what evidence, and what the user decided: the same lines on every card.
function RequestFacts({ pr, fileId }) {
  const st = requestState(pr);
  const changed = pr.decision?.changed;
  return (
    <>
      <p className="adj-proposal-head">
        <span className={`pill ${st === 'accepted' ? 'pill-signed' : st === 'requested' ? 'pill-low' : 'pill-filed'}`}>{STATE_LABEL[st]}</span>
        <strong>{requestTitle(pr)}</strong>
      </p>
      <p className="small muted" style={{ margin: 0 }}>{kindOf(pr)} · {pr.requester?.role === 'user' && pr.decision?.by === pr.requester?.name ? `entered by ${pr.requester.name}` : `requested by ${requesterLine(pr)}`} on {when(pr.proposedAt)}</p>
      {pr.reason && <p style={{ margin: 0 }}>{pr.reason}</p>}
      {pr.note && <p className="small muted" style={{ margin: 0 }}>Note: {pr.note}</p>}
      <LeaseEntryNote pr={pr} fileId={fileId} />
      {pr.effect && <p className="small" style={{ margin: 0 }}>Score when entered: {pr.effect.scoreBefore} → {pr.effect.scoreAfter}{pr.effect.lines?.length ? ` · ${pr.effect.lines.map((l) => `${LINE_NAMES[l.field] ?? l.field.split('.')[1]} ${l.before == null ? 'blank' : fmtMoney(l.before)} → ${fmtMoney(l.after)}`).join('; ')}` : ''}</p>}
      {pr.evidence?.level && <p className="small" style={{ margin: 0 }}>Evidence: <strong>{evidenceLabel(pr.evidence.level)}</strong>{pr.evidence?.text ? ` · ${pr.evidence.text}` : ''}</p>}
      {(pr.items || pr.corrections || []).filter((c) => c.evidence).map((c) => <p key={c.field} className="small muted" style={{ margin: 0 }}>{c.label}: {c.evidence}{c.committedBeyond12Months ? ' · committed beyond 12 months: confirmed' : ''}</p>)}
      <DocumentsLine fileId={fileId} entry={pr} />
      {st === 'accepted' && (
        <p className="small" style={{ margin: 0 }}>Accepted by {pr.decision?.by ?? pr.status?.by ?? pr.signatures?.at(-1)?.party ?? 'name not recorded'} on {when(pr.decision?.at ?? pr.status?.at ?? pr.lockedAt)}
          {changed && <> with a change: <strong>{requestTitle({ ...pr, ...changed })}</strong> counts instead of the requested figure</>}
          {pr.decision?.defaultNature && <> · the non-payment decided as {pr.decision.defaultNature === 'credit' ? 'credit-related: the payment-default cap applies' : 'a commercial dispute: no default cap; days beyond terms still count'}</>}.</p>
      )}
      {onCustomerWord(pr) && <p className="small" style={{ margin: 0 }}><span className="pill pill-medium">{CUSTOMER_WORD_FLAG}</span></p>}
      {st === 'rejected' && <p className="small" style={{ margin: 0 }}>Rejected by {pr.status?.by ?? 'name not recorded'} on {when(pr.status?.at)}{pr.status?.reason ? `: ${pr.status.reason}` : ' (no reason recorded)'}.</p>}
      {st === 'withdrawn' && <p className="small muted" style={{ margin: 0 }}>Withdrawn by the requester; recorded by {pr.status?.by ?? 'name not recorded'} on {when(pr.status?.at)}.</p>}
      {st === 'lapsed' && <p className="small muted" style={{ margin: 0 }}>Lapsed on {when(pr.status?.at)}: {pr.status?.reason}.</p>}
    </>
  );
}

// A requested adjustment: what it would make the Adjusted score, and the user's decision.
function RequestCard({ file, pr, onChange }) {
  const fileId = file.file_id;
  const input = pr.input ?? 'ebitda';
  const [name, setName] = useState('');
  const [nature, setNature] = useState(null);   // a payment default: 'credit' | 'dispute', required to accept
  const [mode, setMode] = useState(null);   // 'change' | 'reject'
  const [reason, setReason] = useState('');
  const [changeText, setChangeText] = useState({});   // restatement: { value }; data: field -> $M text
  const [error, setError] = useState(null);
  const firstRef = useRef(null);
  const rootRef = useRef(null);
  const who = remote ? 'account' : name.trim();   // with accounts the server records the signed-in account
  let preview = null;
  const hasDefault = (pr.items || []).some((c) => c.field === 'trade.payment' && c.default);
  try { preview = ifAccepted(fileId, pr.proposal_id, { defaultNature: nature ?? 'credit' }); } catch { preview = null; }
  const natureMissing = hasDefault && !nature;
  const natureArg = hasDefault ? { defaultNature: nature } : {};
  useEffect(() => { if (mode) firstRef.current?.focus(); }, [mode]);   // focus follows the inline step

  async function act(fn) {
    const heading = rootRef.current?.closest('section')?.querySelector('h2');   // the card moves once decided
    try { onChange(await fn()); } catch (err) { return setError(err.message); }
    setName(''); setMode(null); setReason(''); setChangeText({}); setError(null);
    setTimeout(() => heading?.focus(), 0);
  }
  function change() {
    if (input === 'ebitda') {
      const v = millionsToRaw(changeText.value);
      if (v == null) throw new Error('Enter the accepted EBITDA as a number, in $ millions.');
      return { value: v };
    }
    const list = (pr.corrections ?? pr.items).map((c) => {
      const t = changeText[c.field];
      if (c.field === 'trade.payment') {   // a changed days-beyond-terms figure; the rest as requested
        const dbt = t == null || t === '' ? c.dbt : Number(t);
        if (!Number.isFinite(dbt)) throw new Error('Enter the accepted days beyond terms as a number.');
        return { ...c, dbt };
      }
      const v = t == null || t === '' ? c.corrected : millionsToRaw(t);
      if (v == null) throw new Error(`Enter ${c.label} as a number, in $ millions.`);
      return { field: c.field, value: v, ...(c.evidence ? { evidence: c.evidence, committedBeyond12Months: c.committedBeyond12Months } : {}) };
    });
    return input === 'additional' ? { items: list } : { corrections: list };
  }
  const entries = pr.corrections ?? pr.items ?? [];
  return (
    <div ref={rootRef} className="adj-proposal">
      <RequestFacts pr={pr} fileId={fileId} />
      <AttachLater file={file} pr={pr} onChange={onChange} />
      {preview && (
        <p style={{ margin: 0 }}>If accepted as requested{hasDefault ? (nature === 'dispute' ? ' (as a commercial dispute)' : ' (as credit-related)') : ''}: Adjusted score <strong className="mono">{preview.total}</strong>
          <span className="small muted"> · filed {file.baseScore.total}; on top of what is accepted now{preview.restatementCarriedOver ? ', with the accepted restatement carried over' : ''}</span></p>
      )}
      {preview && <CapIfAccepted cap={preview.cap} />}
      {!mode && (
        <form className="adj-form" onSubmit={(e) => { e.preventDefault(); act(() => decide(fileId, pr.proposal_id, { decision: 'accept', by: who, ...natureArg })); }}>
          {hasDefault && (
            <fieldset className="adj-choice">
              <legend>The reported non-payment is (required to accept)</legend>
              <label><input type="radio" name={`nature-${pr.proposal_id}`} checked={nature === 'credit'} onChange={() => setNature('credit')} /> Credit-related (unable or unwilling to pay)</label>
              <label><input type="radio" name={`nature-${pr.proposal_id}`} checked={nature === 'dispute'} onChange={() => setNature('dispute')} /> Commercial dispute</label>
            </fieldset>
          )}
          {!remote && (
            <label><span>Your name</span>
              <input className="input" type="text" value={name} placeholder="The user deciding" onChange={(e) => { setName(e.target.value); setError(null); }} /></label>
          )}
          <button type="submit" className="btn" disabled={who === '' || natureMissing}>Accept</button>
          <button type="button" className="btn btn-quiet" disabled={who === '' || natureMissing} onClick={() => setMode('change')}>Accept with a change</button>
          <button type="button" className="btn btn-quiet" disabled={who === ''} onClick={() => setMode('reject')}>Reject</button>
        </form>
      )}
      {mode === 'change' && (
        <div className="adj-form confirm" role="group" aria-label="Accept with a change">
          {input === 'ebitda' ? (
            <label><span>Accepted EBITDA, $M</span>
              <input ref={firstRef} className="input" type="text" inputMode="decimal" value={changeText.value ?? ''} placeholder={String(Math.round(pr.value / MILLION))}
                     onChange={(e) => setChangeText({ value: e.target.value })} /></label>
          ) : entries.map((c, i) => (c.field === 'trade.payment' ? (
            <label key={c.field}><span>Accepted days beyond terms</span>
              <input ref={i === 0 ? firstRef : undefined} className="input" type="text" inputMode="decimal" value={changeText[c.field] ?? ''} placeholder={String(c.dbt)}
                     onChange={(e) => setChangeText({ ...changeText, [c.field]: e.target.value })} /></label>
          ) : (
            <label key={c.field}><span>Accepted {c.label}, $M</span>
              <input ref={i === 0 ? firstRef : undefined} className="input" type="text" inputMode="decimal" value={changeText[c.field] ?? ''} placeholder={String(Math.round(c.corrected / MILLION))}
                     onChange={(e) => setChangeText({ ...changeText, [c.field]: e.target.value })} /></label>
          )))}
          <button type="button" className="btn" onClick={() => act(() => decide(fileId, pr.proposal_id, { decision: 'accept', by: who, change: change(), ...natureArg }))}>Accept with this change{remote ? '' : ` as ${who}`}</button>
          <button type="button" className="btn btn-quiet" onClick={() => setMode(null)}>Back</button>
        </div>
      )}
      {mode === 'reject' && (
        <div className="adj-form confirm" role="group" aria-label="Reject this request">
          <label className="adj-grow"><span>Reason (required)</span>
            <input ref={firstRef} className="input" type="text" value={reason} placeholder="e.g. withdrawn by the customer" onChange={(e) => setReason(e.target.value)} /></label>
          <button type="button" className="btn btn-danger" disabled={reason.trim() === ''} onClick={() => act(() => decide(fileId, pr.proposal_id, { decision: 'reject', by: who, reason }))}>Reject{remote ? '' : ` as ${who}`}</button>
          <button type="button" className="btn btn-quiet" onClick={() => setMode(null)}>Back</button>
        </div>
      )}
      {error && <ErrorLine>{error}</ErrorLine>}
    </div>
  );
}

// Requests waiting for the user's decision (newest first).
export function RequestsToDecide({ file, onChange }) {
  const list = file.proposals.filter((p) => requestState(p) === 'requested').reverse();
  if (!list.length) return <p className="muted" style={{ margin: 0 }}>No requests to decide.</p>;
  return <div className="adj-proposals">{list.map((pr) => <RequestCard key={pr.proposal_id} file={file} pr={pr} onChange={onChange} />)}</div>;
}

// Every accepted adjustment, in decision order, with its requester, evidence and decision; marked when it was accepted
// after the signature (not in the Signed score yet).
export function AcceptedList({ file, signedSeq, onChange = () => {} }) {
  const list = file.proposals.filter((p) => requestState(p) === 'accepted').sort((a, b) => (a.lockSeq ?? 0) - (b.lockSeq ?? 0));
  if (!list.length) return null;
  const layers = new Set((file.signedScore?.layers || []).map((l) => l.proposal_id));
  return (
    <div className="adj-proposals">
      {list.map((pr) => (
        <div key={pr.proposal_id} className={`adj-proposal${signedSeq != null && (pr.lockSeq ?? 0) <= signedSeq ? ' current' : ''}`}>
          <RequestFacts pr={pr} fileId={file.file_id} />
          <AttachLater file={file} pr={pr} onChange={onChange} />
          <p className="small muted" style={{ margin: 0 }}>
            {signedSeq == null ? 'Not signed yet.'
              : (pr.lockSeq ?? 0) > signedSeq ? 'Accepted after the signature: in the Adjusted score, not in the Signed score.'
                : layers.size && !layers.has(pr.proposal_id) ? 'In the signed set, replaced by a later accepted restatement.' : 'In the Signed score.'}
          </p>
        </div>
      ))}
    </div>
  );
}

// Rejected (with reasons), lapsed, and (older records) withdrawn requests: they stay visible in the file's history.
export function RequestHistory({ file }) {
  const list = file.proposals.filter((p) => ['rejected', 'withdrawn', 'lapsed'].includes(requestState(p))).reverse();
  if (!list.length) return null;
  return (
    <details className="adj-history">
      <summary>History: {list.length} rejected, withdrawn or lapsed request{list.length === 1 ? '' : 's'}</summary>
      <div className="adj-proposals">{list.map((pr) => <div key={pr.proposal_id} className="adj-proposal"><RequestFacts pr={pr} fileId={file.file_id} /></div>)}</div>
    </details>
  );
}

// ---------- data corrections ----------

const fmtField = (field, v) => (v == null ? '—' : field.startsWith('ratios.') ? (Math.round(v * 1000) / 1000).toString() : fmtMoney(v));
// Which of the given corrected fields reach a ratio (from the engine's dependency map).
// Additional debt and 12-month obligations reach these ratios (additionalDebt.js); not correctable fields, so not in RATIOS_REACHED.
// (debt itself; current liabilities for the 12-month part; equity or the funded asset for a called guarantee or other debt)
const DEBT_REACHES = { [DEBT_FIELD]: ['debtToEBITDA', 'fcfToDebt', 'liabilitiesToAssets', 'liquidityCoverage', 'currentRatio', 'quickRatio', 'operatingCFRatio',
  'workingCapitalToAssets', 'cashToAssets', 'roe', 'roa', 'retainedEarningsToAssets'], [OBLIGATION_FIELD]: ['liquidityCoverage'] };
const DEBT_LABELS = { [DEBT_FIELD]: 'additional debt', [OBLIGATION_FIELD]: '12-month obligations' };
// Statement lines additional debt changes that the correctable map does not list (totals), and the ratios they reach
const ASSET_RATIOS = ['cashToAssets', 'roa', 'retainedEarningsToAssets', 'workingCapitalToAssets', 'liabilitiesToAssets'];
const LINE_REACHES = { 'balance.totalDebt': ['debtToEBITDA', 'fcfToDebt'], 'balance.totalCurrentLiabilities': ['currentRatio', 'quickRatio', 'operatingCFRatio', 'workingCapitalToAssets'],
  'balance.totalLiabilities': ['liabilitiesToAssets'], 'balance.totalAssets': ASSET_RATIOS, 'balance.totalCurrentAssets': ['currentRatio', 'workingCapitalToAssets'],
  'balance.totalStockholdersEquity': ['roe'], 'balance.totalEquity': ['roe'] };
// The changed lines (not every line a type of entry could change) behind a moved ratio (QA Q20)
const becauseOf = (ratio, fields, labels) => [...new Set(fields.filter((f) => (RATIOS_REACHED[f] ?? LINE_REACHES[f] ?? DEBT_REACHES[f])?.includes(ratio)).map((f) => labels[f] || LINE_NAMES[f] || DEBT_LABELS[f] || f))];

// The 12-month coverage before -> after a correction (shown for every correction that moves it).
export function CoverageLine({ diff }) {
  const d = diff.ratios.liquidityCoverage;
  if (!d || !d.valueChanged) return null;
  return (
    <p style={{ margin: 0 }}>12-month liquidity coverage: <span className="was">{formatRatio('liquidityCoverage', d.valueBefore)} → </span>
      <strong>{formatRatio('liquidityCoverage', d.valueAfter)}</strong> <span className="muted">({fmtPts(d.scoreBefore)} → {fmtPts(d.scoreAfter)} of {fmtPts(d.maxPoints)} points)</span></p>
  );
}

export function MovedRatios({ record, fields, labels, after = 'corrected', fallback = 'classification re-derived' }) {
  const movedKeys = Object.keys(record.diff.ratios).filter((k) => record.diff.ratios[k].valueChanged || record.diff.ratios[k].scoreChange !== 0);
  if (movedKeys.length === 0) return <p className="muted" style={{ margin: 0 }}>No ratio moves.</p>;
  return (
    <div className="table-wrap" tabIndex={0} role="region" aria-label={`Ratios that moved, filing to ${after}, table, scrollable`}>
      <table className="table table-stack">
        <thead><tr><th scope="col">Ratio</th><th scope="col" className="num">Filing → {after}</th><th scope="col" className="num">Points</th><th scope="col">Because of</th></tr></thead>
        <tbody>
          {movedKeys.map((k) => {
            const r = record.diff.ratios[k];
            return (
              <tr key={k}>
                <th scope="row">{ratioLabel(k)}</th>
                <td className="num" data-label={`Filing → ${after}`}><span className="was">{formatRatio(k, r.valueBefore)} → </span>{formatRatio(k, r.valueAfter)}</td>
                <td className="num" data-label="Points">{fmtPts(r.scoreBefore)} → {fmtPts(r.scoreAfter)} of {fmtPts(r.maxPoints)}</td>
                <td className="muted" data-label="Because of">{becauseOf(k, fields, labels).join(', ') || fallback}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function Trace({ trace }) {
  return (
    <details className="adj-trace">
      <summary>Every figure that changed ({trace.length})</summary>
      <ul>
        {trace.map((t, i) => (
          <li key={i}>{LINE_NAMES[t.field] ?? t.field}: {fmtField(t.field, t.before)} → <strong>{fmtField(t.field, t.after)}</strong>{t.note && <span className="muted"> · {t.note}</span>}</li>
        ))}
      </ul>
    </details>
  );
}

const RESTATED_FIELDS = ['income.operatingIncome', 'income.netIncome', 'cashFlow.operatingCashFlow', 'cashFlow.freeCashFlow'];
const RESTATED_LABELS = { 'income.operatingIncome': 'restated EBITDA (operating income)', 'income.netIncome': 'net income after tax', 'cashFlow.operatingCashFlow': 'operating cash flow', 'cashFlow.freeCashFlow': 'free cash flow' };

// What a score record (the Signed score, or the Adjusted score) holds: figure changes (corrections, additional data),
// the restatement on top, and the ratios they moved against the filed score.
export function ScoreChanges({ file, rec, signed }) {
  const corr = rec.corrections || [];
  const additional = new Set(ADDITIONAL_DATA_FIELDS);
  const labels = { ...Object.fromEntries(corr.map((c) => [c.field, c.label])), ...(rec.restatement ? RESTATED_LABELS : {}) };
  const [detail, setDetail] = useState(null);
  const [error, setError] = useState(null);
  function loadTrace() {
    try { setDetail(correctionDetail(file.file_id, { signed })); } catch (e) { setError(e.message); }
  }
  return (
    <div className="adj-block adj-corrected">
      {corr.length > 0 && (
        <ul className="adj-list">
          {corr.map((c) => (
            <li key={c.field}>{c.label}: {c.filledIn
              ? <><span className="was">{additional.has(c.field) ? 'not in the statements → ' : 'blank in filing → '}</span><strong>{fmtMoney(c.corrected)}</strong> <span className="muted">({additional.has(c.field) ? 'additional data' : 'filled in'})</span></>
              : <><span className="was">{fmtMoney(c.filing)} → </span><strong>{fmtMoney(c.corrected)}</strong></>}</li>
          ))}
        </ul>
      )}
      {rec.restatement && (
        <>
          <p style={{ margin: 0 }}>EBITDA restatement: one-time item <strong>{signedMoney(rec.amount)}</strong>, EBITDA {fmtMoney(rec.override?.before)} → <strong>{fmtMoney(rec.value)}</strong>
            <span className="small muted"> ({rec.cash ? 'cash cost' : 'non-cash'}{corr.length ? ', on top of the accepted figure changes' : ''})</span></p>
          {rec.carriedOver && <p className="small" style={{ margin: 0 }}><span className="pill pill-low">Carried over</span> The restatement of {signedMoney(rec.amount)} was accepted before a later figure change and is carried over onto the corrected figures by its amount.</p>}
          <RestatementSummary restatement={rec.restatement} />
        </>
      )}
      {rec.additionalData && <PaymentEffect ad={rec.additionalData} maxTotal={rec.score.maxTotal} which={signed ? 'Signed' : 'Adjusted'} />}
      <CoverageLine diff={rec.diff} />
      <MovedRatios record={{ diff: rec.diff }} fields={[...corr.map((c) => c.field), ...(rec.restatement ? RESTATED_FIELDS.filter((f) => (rec.restatement.changes || []).some((c) => c.field === f && c.after !== c.before) || (f === 'income.operatingIncome')) : []), ...(rec.additionalDebt?.lines || []).map((l) => l.field), ...((rec.additionalDebt?.entries || []).some((e) => e.field === OBLIGATION_FIELD) ? [OBLIGATION_FIELD] : [])]} labels={labels} after={signed ? 'signed' : 'adjusted'} />
      <DebtFloor floor={rec.additionalDebt?.floor} />
      <DebtTrace lines={rec.additionalDebt?.lines} which={signed ? 'Signed' : 'Adjusted'} />
      {corr.length > 0 && (detail ? <Trace trace={detail.trace} /> : <button type="button" className="link-button" onClick={loadTrace}>Show every figure that changed</button>)}
      {error && <ErrorLine>{error}</ErrorLine>}
    </div>
  );
}

// What the payment rules did (rules 3: days beyond terms a fact with no points; a credit-related default caps).
function PaymentEffect({ ad, maxTotal, which }) {
  const rows = ad.payment.observations;
  const pct = (f) => `${Math.round(f * 100)}%`;
  return (
    <div className="adj-block">
      <p style={{ margin: 0 }}><strong>Payment experience</strong> <span className="small muted">as of {ad.asOf} · rules {ad.rulesVersion}: days beyond terms is a fact with no points; a credit-related default caps the score (provisional)</span></p>
      <div className="table-wrap" tabIndex={0} role="region" aria-label={`Payment observations in the ${which} score, table, scrollable`}>
        <table className="table table-stack">
          <thead><tr><th scope="col">Observed</th><th scope="col">Source</th><th scope="col" className="num">Days beyond terms</th><th scope="col">Default</th><th scope="col" className="num">Default counts</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.index}>
                <th scope="row">{r.observedAt}{r.index === ad.payment.primaryIndex ? <span className="cell-sub">primary source</span> : null}</th>
                <td data-label="Source">{r.source}{r.level !== 'own-records' ? ` (${evidenceLabel(r.level)})` : ''}</td>
                <td className="num" data-label="Days beyond terms">{r.dbt ?? '—'}</td>
                <td data-label="Default">{r.default ? (r.default.nature === 'dispute' ? 'commercial dispute' : 'credit-related') : '—'}</td>
                <td className="num" data-label="Default counts">{r.default ? pct(r.default.fade) : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="small" style={{ margin: 0 }}>{ad.defaultCap ? `Payment default: score at most ${Math.round(ad.defaultCap.ceiling)} of ${maxTotal} (capped at ${ad.defaultCap.cap} while fresh, fading out with age). ` : 'No default cap. '}Score {ad.before} → {ad.after}.</p>
      {ad.payment.disagreement.length > 0 && <p className="small" style={{ margin: 0 }}>Days beyond terms differ by more than the threshold between sources (a fact; no points).</p>}
    </div>
  );
}

// prefill (owner, 2026-10-26): the 10-K's tagged undrawn credit lines (statements.creditLines), entered only when the user submits
export function CorrectionPanel({ file, onChange, additional = false, prefill = null }) {
  const inputs = useMemo(() => correctableInputs(file.file_id).filter((x) => ADDITIONAL_DATA_FIELDS.includes(x.field) === additional), [file, additional]);
  const labels = Object.fromEntries(inputs.map((x) => [x.field, x.label]));
  const U = 'balance.undrawnCommittedFacilities';
  const [values, setValues] = useState(() => (prefill?.value > 0 ? { [U]: String(Math.round(prefill.value / MILLION)) } : {}));      // field -> text in $M
  const [evidence, setEvidence] = useState(() => (prefill?.value > 0 ? { [U]: CREDIT_LINES_PROMPT.evidence.replace('{amount}', fmtMoney(prefill.value)).replace('{cp}', prefill.commercialPaper > 0 ? `, after ${fmtMoney(prefill.commercialPaper)} of commercial paper` : '') } : {}));  // field -> evidence text (undrawn credit lines, P7)
  const [confirmed, setConfirmed] = useState({}); // field -> committed beyond 12 months (checkbox)
  const who = useEntrant(file);
  const [error, setError] = useState(null);
  const evidenced = new Set(inputs.filter((x) => x.evidenced).map((x) => x.field));
  const entered = Object.entries(values).map(([field, t]) => ({ field, value: millionsToRaw(t),
    ...(evidenced.has(field) ? { ...(evidence[field]?.trim() ? { evidence: evidence[field] } : {}), ...(confirmed[field] ? { committedBeyond12Months: true } : {}) } : {}) })).filter((c) => c.value != null);
  let preview = null, previewError = null;
  if (entered.length) {
    try { preview = previewCorrections(file.file_id, entered); } catch (e) { previewError = e.message; }
  }

  async function submit(e) {
    e.preventDefault();
    try { await enter(file.file_id, { ...(additional ? { input: 'additional', items: entered } : { input: 'correction', corrections: entered }), ...who.value() }); }
    catch (err) { return setError(err.message); }
    onChange(getFile(file.file_id));
    setValues({}); setEvidence({}); setConfirmed({}); setError(null); who.reset();
  }

  return (
    <div className="adj-block">
      <p className="small muted" style={{ margin: 0 }}>
        {additional
          ? <>Figures the statements do not contain. Undrawn committed credit lines count only in the 12-month coverage; where they
            come from and whether they are committed beyond 12 months can be noted (optional). Values in $ millions.</>
          : <>The filing figure was wrong: the corrected value replaces it and every ratio that depends on it follows,
            with the company re-classified on the corrected data. Totals (EBITDA, total debt, FCF, assets) can't be edited directly:
            correct one of their parts. An asset or liability correction is balanced through equity. A line the filing left blank can be
            filled in; its stored totals stay as filed. Values in $ millions.</>}
      </p>
      <form onSubmit={submit} className="adj-correct-form">
        {['Income statement', 'Balance sheet', 'Cash flow'].filter((g) => inputs.some((x) => x.group === g)).map((g) => (
          <fieldset key={g} className="adj-group">
            <legend>{g}</legend>
            {inputs.filter((x) => x.group === g).map((x) => {
              const t = values[x.field] ?? '';
              const raw = millionsToRaw(t);
              return (
                <label key={x.field} className="adj-row">
                  <span className="adj-row-label">{x.label}</span>
                  <span className="num adj-row-filing">
                    {x.corrected != null
                      ? <><span className="was">{x.filing == null ? 'blank' : fmtMoney(x.filing)} → </span>{fmtMoney(x.corrected)}</>
                      : x.filing == null ? <span className="muted">{x.fillInOnly ? 'not in the statements' : 'blank in filing'}</span> : fmtMoney(x.filing)}
                  </span>
                  <input className="input" type="text" inputMode="text" autoComplete="off" value={t} aria-label={`${x.label} ($ millions)`}
                         placeholder={x.filing == null && x.corrected == null ? 'fill in' : String(Math.round((x.corrected ?? x.filing) / MILLION))}
                         onChange={(e) => setValues({ ...values, [x.field]: e.target.value })} />
                  <span className="adj-preview">{raw == null ? ' ' : `= ${fmtMoney(raw)}`}</span>
                  {x.evidenced && (
                    <span className="adj-evidence">
                      <input className="input" type="text" value={evidence[x.field] ?? ''} aria-label={`Evidence for ${x.label}`} placeholder='Source (optional), e.g. "10-K FY2025, note 9: $4.0B revolver, matures 2029"'
                             onChange={(e) => setEvidence({ ...evidence, [x.field]: e.target.value })} />
                      <span className="adj-check">
                        <input type="checkbox" aria-label="Committed beyond 12 months" checked={!!confirmed[x.field]}
                               onChange={(e) => setConfirmed({ ...confirmed, [x.field]: e.target.checked })} />
                        {' '}Committed, available, not maturing within 12 months (optional)
                      </span>
                    </span>
                  )}
                </label>
              );
            })}
          </fieldset>
        ))}
        {previewError && <ErrorLine>{previewError}</ErrorLine>}
        {preview && (
          <div className="adj-preview-box">
            <PreviewLine before={currentScore(file.file_id)} after={preview.after.total} cap={preview.cap} />
            {preview.restatementCarriedOver && <p className="small muted" style={{ margin: 0 }}>The accepted restatement is carried over onto these figures.</p>}
            <CoverageLine diff={preview.diff} />
            <MovedRatios record={preview} fields={[...new Set([...entered.map((c) => c.field), ...inputs.filter((x) => x.corrected != null).map((x) => x.field)])]} labels={labels}
              fallback={file.proposals.some((p) => requestState(p) === 'accepted') ? 'earlier accepted entries' : 'classification re-derived'} />
            <Trace trace={preview.trace} />
          </div>
        )}
        {who.fields()}
        <button type="submit" className="btn" disabled={!entered.length || !!previewError || !who.valid}>{additional ? 'Enter the credit lines' : 'Enter the correction'}</button>
        {error && <ErrorLine>{error}</ErrorLine>}
      </form>
      <p className="small muted" style={{ margin: 0 }}>Accepted figure changes stack in the order you accept them; the latest wins per figure.</p>
    </div>
  );
}

// ---------- additional debt and 12-month obligations (V1 build step 3, 2026-10-15) ----------
const LINE_NAMES = { 'balance.cashAndCashEquivalents': 'Cash', 'balance.cashAndShortTermInvestments': 'Cash and short-term investments', 'balance.netReceivables': 'Receivables',
  'balance.inventory': 'Inventory', 'balance.totalCurrentAssets': 'Current assets', 'balance.totalAssets': 'Total assets', 'balance.accountPayables': 'Accounts payable',
  'balance.shortTermDebt': 'Short-term debt', 'balance.longTermDebt': 'Long-term debt', 'balance.totalDebt': 'Total debt', 'balance.totalCurrentLiabilities': 'Current liabilities',
  'balance.totalLiabilities': 'Total liabilities', 'balance.retainedEarnings': 'Retained earnings', 'balance.totalStockholdersEquity': 'Equity', 'balance.totalEquity': 'Total equity',
  'balance.shortTermInvestments': 'Short-term investments', 'balance.otherDebt': 'Other debt (leases etc.)', 'balance.undrawnCommittedFacilities': 'Undrawn committed credit lines',
  'income.revenue': 'Revenue', 'income.costOfRevenue': 'Cost of revenue', 'income.grossProfit': 'Gross profit', 'income.operatingIncome': 'Operating income', 'income.netIncome': 'Net income',
  'income.interestExpense': 'Interest expense', 'income.incomeBeforeTax': 'Pre-tax income', 'cashFlow.operatingCashFlow': 'Operating cash flow', 'cashFlow.capitalExpenditure': 'Capital expenditure',
  'cashFlow.freeCashFlow': 'Free cash flow', 'cashFlow.depreciationAndAmortization': 'Depreciation and amortization', 'cashFlow.netDividendsPaid': 'Dividends paid',
  [OBLIGATION_FIELD]: '12-month obligations' };
// The floor (2026-10-15): entries that add debt never raise the score; when it applies, both figures are shown.
export const DEBT_FLOOR_TEXT = `This entry adds debt; ${PRODUCT_NAME} does not let added debt raise the score`;
export function DebtFloor({ floor }) {
  if (!floor) return null;
  return <p className="small" style={{ margin: 0 }}><span className="pill pill-low">Floor</span> {DEBT_FLOOR_TEXT}. With the debt added the ratios give <strong className="mono">{floor.withDebt}</strong>; without it <strong className="mono">{floor.withoutDebt}</strong>, the score that counts.</p>;
}
// The statement lines additional debt changed (assets = liabilities + equity kept), as corrections show their trace.
export function DebtTrace({ lines, which }) {
  if (!lines?.length) return null;
  return (
    <div className="table-wrap" tabIndex={0} role="region" aria-label={`Statement lines changed by additional debt${which ? ` in the ${which} score` : ''}, table, scrollable`}>
      <table className="table">
        <thead><tr><th scope="col">Line (additional debt)</th><th scope="col" className="num">Filing</th><th scope="col" className="num">Adjusted</th></tr></thead>
        <tbody>{lines.map((l) => <tr key={l.field}><th scope="row">{LINE_NAMES[l.field] ?? l.field}</th><td className="num">{l.before == null ? 'blank' : fmtMoney(l.before)}</td><td className="num">{fmtMoney(l.after)}</td></tr>)}</tbody>
      </table>
    </div>
  );
}
function EntryPreview({ preview }) {
  if (!preview) return null;
  return (
    <div className="adj-preview-box">
      <PreviewLine before={preview.before} after={preview.after} cap={preview.cap} />
      <DebtFloor floor={preview.floor} />
      {preview.lines.length > 0 && (
        <ul className="small" style={{ margin: 0 }}>
          {preview.lines.map((l) => <li key={l.field}>{LINE_NAMES[l.field] ?? l.field}: {l.before == null ? 'blank' : fmtMoney(l.before)} → {fmtMoney(l.after)}</li>)}
        </ul>
      )}
    </div>
  );
}
function useEntryPreview(fileId, item) {
  return useMemo(() => {
    if (!item) return { preview: null, error: null };
    try { return { preview: previewEntry(fileId, { items: [item] }), error: null }; } catch (e) { return { preview: null, error: e.message }; }
  }, [fileId, JSON.stringify(item)]);
}

const toMillionsText = (v) => (typeof v === 'number' && Number.isFinite(v) ? String(Math.round(v / 1e3) / 1e3) : '');
export function AdditionalDebtEntry({ file, onChange, prefill = null }) {
  const who = useEntrant(file);
  const [f, setF] = useState({ type: prefill?.type ?? 'supplierFinance', amount: toMillionsText(prefill?.amount), due: toMillionsText(prefill?.due),
    sitsIn: prefill?.sitsIn ?? 'balance.accountPayables', onBalanceSheet: false, funds: 'equity' });
  const [error, setError] = useState(null);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  const flagOnly = DEBT_TYPES[f.type]?.flagOnly;
  const amount = millionsToRaw(f.amount), due = f.due === '' ? null : millionsToRaw(f.due);
  const item = amount == null ? null : { field: DEBT_FIELD, type: f.type, amount, ...(flagOnly ? {} : { dueWithin12Months: due ?? amount }),
    ...(f.type === 'supplierFinance' ? { sitsIn: f.sitsIn } : {}), ...(f.type === 'other' ? { funds: f.funds } : {}), ...(f.type === 'factoringRecourse' && f.onBalanceSheet ? { onBalanceSheet: true } : {}),
    ...(prefill?.from === 'lease' ? { from: 'lease' } : {}) };   // revision 44: recorded, so the lease is never counted twice
  const { preview, error: previewError } = useEntryPreview(file.file_id, item);
  async function submit(e) {
    e.preventDefault();
    try { await enter(file.file_id, { input: 'additional', items: [{ ...item, note: who.value().note }], ...who.value() }); }
    catch (err) { return setError(err.message); }
    onChange(getFile(file.file_id));
    setF({ ...f, amount: '', due: '', onBalanceSheet: false }); setError(null); who.reset();
  }
  return (
    <form className="adj-block" onSubmit={submit}>
      <p className="small muted" style={{ margin: 0 }}>
        Debt the balance sheet does not show as debt, treated like filed debt: the part due within 12 months goes to short-term
        debt and current liabilities, the rest to long-term debt, and the balance sheet stays in balance. Supplier finance moves
        from the line it sits in to debt. Factoring with recourse brings the receivables back. A drawn or called guarantee is a
        loss (equity falls). Other debt adds the asset it funded, or reduces equity when none is named. A guarantee's maximum
        exposure is shown as a fact, not counted. Values in $ millions.
      </p>
      {/* opened from the note on debt to EBITDA and FCF to debt (owner, 2026-10-25): leases not in the filing, no amount */}
      {prefill?.from === 'lease' && typeof prefill.amount !== 'number' && <p className="small" style={{ margin: 0 }}>{LEASE_NOT_FILED_TEXT.prefill}</p>}
      {prefill?.from === 'lease' && typeof prefill.amount === 'number' && (
        <p className="small" style={{ margin: 0 }}>
          Prefilled from the 10-K's operating lease liability ({fmtMoney(prefill.amount)}): entered as another liability line moved into
          debt, so total liabilities stay as filed. {typeof prefill.due === 'number' ? `${fmtMoney(prefill.due)} is due within 12 months.` : 'The 10-K gives no current portion: enter the part due within 12 months.'} Check the amounts, then enter.
        </p>
      )}
      <div className="adj-form">
        <label><span>Type</span>
          <select className="select" value={f.type} onChange={set('type')}>
            {Object.entries(DEBT_TYPES).map(([k, t]) => <option key={k} value={k}>{t.label}</option>)}
          </select></label>
        <label><span>{flagOnly ? 'Maximum exposure, $M' : 'Amount, $M'}</span>
          <input className="input" type="text" inputMode="decimal" autoComplete="off" value={f.amount} onChange={set('amount')} /></label>
        {!flagOnly && (
          <label><span>Due within 12 months, $M</span>
            <input className="input" type="text" inputMode="decimal" autoComplete="off" value={f.due} placeholder="all of it" onChange={set('due')} /></label>
        )}
        {f.type === 'supplierFinance' && (
          <label><span>It sits in</span>
            <select className="select" value={f.sitsIn} onChange={set('sitsIn')}>
              {Object.entries(SUPPLIER_FINANCE_LINES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select></label>
        )}
        {f.type === 'other' && (
          <label><span>It funded</span>
            <select className="select" value={f.funds} onChange={set('funds')}>
              {Object.entries(FUNDED_ASSETS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select></label>
        )}
        {f.type === 'factoringRecourse' && (
          <span className="adj-check"><input type="checkbox" aria-label="Already on the balance sheet as a borrowing" checked={f.onBalanceSheet} onChange={set('onBalanceSheet')} /> Already on the balance sheet as a borrowing</span>
        )}
      </div>
      {previewError && <ErrorLine>{previewError}</ErrorLine>}
      <EntryPreview preview={preview} />
      {who.fields()}
      <button type="submit" className="btn" disabled={!item || !!previewError || !who.valid}>Enter the debt</button>
      {error && <ErrorLine>{error}</ErrorLine>}
    </form>
  );
}

export function ObligationEntry({ file, onChange }) {
  const who = useEntrant(file);
  const [f, setF] = useState({ type: 'committedCapex', amount: '' });
  const [error, setError] = useState(null);
  const amount = millionsToRaw(f.amount);
  const item = amount == null ? null : { field: OBLIGATION_FIELD, type: f.type, amount };
  const { preview, error: previewError } = useEntryPreview(file.file_id, item);
  async function submit(e) {
    e.preventDefault();
    try { await enter(file.file_id, { input: 'additional', items: [{ ...item, note: who.value().note }], ...who.value() }); }
    catch (err) { return setError(err.message); }
    onChange(getFile(file.file_id));
    setF({ ...f, amount: '' }); setError(null); who.reset();
  }
  return (
    <form className="adj-block" onSubmit={submit}>
      <p className="small muted" style={{ margin: 0 }}>
        Cash the company must pay within the year that is neither short-term debt nor already in operating cash flow. It counts as a
        use in the 12-month coverage. Not here: {Object.values(REFUSED_OBLIGATIONS).map((r) => r.label.toLowerCase()).join(' and ')} ({Object.values(REFUSED_OBLIGATIONS)[0].why}).
        Values in $ millions.
      </p>
      <div className="adj-form">
        <label><span>Type</span>
          <select className="select" value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}>
            {Object.entries(OBLIGATION_TYPES).map(([k, t]) => <option key={k} value={k}>{t.label}</option>)}
          </select></label>
        <label><span>Amount, $M</span>
          <input className="input" type="text" inputMode="decimal" autoComplete="off" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></label>
      </div>
      {previewError && <ErrorLine>{previewError}</ErrorLine>}
      <EntryPreview preview={preview} />
      {who.fields()}
      <button type="submit" className="btn" disabled={!item || !!previewError || !who.valid}>Enter the obligation</button>
      {error && <ErrorLine>{error}</ErrorLine>}
    </form>
  );
}

// Revision 45 (brief 2.12, owner 2026-10-22): "No borrowings: confirmed", one click. Shown while the score limits the
// leverage ratios because debt reads 0 while the company pays interest; recorded under the account, no reason, no document.
export function NoBorrowingsConfirm({ file, score, onChange }) {
  const [name, setName] = useState('');
  const [err, setErr] = useState(null);
  const dz = score?.ruleEffects?.definedZeroDebt;
  if (!dz?.limited) return null;
  async function onConfirm() {
    try { onChange(await enter(file.file_id, { input: 'confirmation', confirm: 'noBorrowings', by: remote ? 'account' : name.trim() })); setErr(null); }
    catch (e) { setErr(e.message); }
  }
  return (
    <div>
      <h3>{DEFINED_ZERO_DEBT_TEXT.action}</h3>
      <p className="small" style={{ margin: 0 }}>{DEFINED_ZERO_DEBT_TEXT.actionHelp}</p>
      <div className="adj-form">
        {!remote && <label><span>Your name</span><input className="input" type="text" value={name} placeholder="Recorded with the confirmation" onChange={(e) => setName(e.target.value)} /></label>}
        <button type="button" className="btn" disabled={!remote && name.trim() === ''} onClick={onConfirm}>{DEFINED_ZERO_DEBT_TEXT.action}</button>
      </div>
      {err && <p className="adj-error" role="alert">{err}</p>}
    </div>
  );
}
