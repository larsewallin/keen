// Adjustments tab (requests and signing): the Filed, Adjusted and Signed scores side by side; every accepted adjustment
// with its requester, evidence and decision; the requests waiting for the user's decision; forms to record a request
// (a restatement, a correction, or additional data); and the history of rejected, withdrawn and lapsed requests.
// A requester never signs: the user decides on each request and signs the Adjusted score. The file contract enforces
// every rule; its messages are shown as they are.
import { useState } from 'react';
import { getFile, signedScoreStatus, periodStatus, adjustedScore, changedSinceSigned, newRequestsSinceSigned, signatureOf, signedCapView, approvalStatus, requestState, governanceSettings } from '../../../lib/fileContract.js';
import { recomputeSignedScore, signScore, remote } from '../../../lib/backend.js';
import { namesNote } from '../../../lib/namesNote.js';
import { signedForLabel, signedLabel, periodAgeLabel } from '../../../lib/files.js';
import { href } from '../../../lib/router.js';
import { takeDebtPrefill } from '../../../lib/prefill.js';
import { Notice } from '../../../components/ui.jsx';
import { PaymentSection } from '../PaymentExperience.jsx';
import { staleReason } from '../../../lib/scoreView.js';
import { AcceptedList, AdditionalDebtEntry, CorrectionPanel, EbitdaLine, NoBorrowingsConfirm, ObligationEntry, RequestHistory, RequestsToDecide, RestatementRequest, ScoreChanges } from './flows.jsx';
import './adjustments.css';
import { PRODUCT_NAME } from '../../../content/product.js';
import { CREDIT_LINES_PROMPT, PAYMENT_EXPERIENCE } from '../../../content/about.js';
import { fmtMoney } from '../../../lib/scoreView.js';
import { correctableInputs } from '../../../lib/fileContract.js';
import { CapNotice, SignedBeforeRules } from './CapNote.jsx';
import { ApprovalPanel } from './Approval.jsx';

export default function AdjustmentsTab({ file, fin, onChange }) {
  // a flag's "Add as additional debt" (the Score tab) opens the debt form prefilled, once
  const [prefill] = useState(() => takeDebtPrefill(file.file_id));
  const [linesPrefill, setLinesPrefill] = useState(null);
  const [open, setOpen] = useState({ ebitda: false, correction: false, additional: false, debt: !!prefill, obligation: false });
  const [signer, setSigner] = useState('');
  const [signError, setSignError] = useState(null);
  const [recomputeError, setRecomputeError] = useState(null);
  const signed = file.signedScore;
  const status = signedScoreStatus(file);
  // the prompt shows while no credit-line entry has been accepted
  const linesEntered = (() => { try { return correctableInputs(file.file_id).some((x) => x.field === 'balance.undrawnCommittedFacilities' && x.corrected != null); } catch { return false; } })();
  const linesPrompt = fin?.creditLines?.value > 0 && !linesEntered ? fin.creditLines : null;
  const stale = !!status?.stale;
  let adjusted = null, adjustedError = null;
  try { adjusted = adjustedScore(file.file_id); } catch (e) { adjustedError = e.message; }
  const changed = changedSinceSigned(file);
  let beforeRules = null;
  try { beforeRules = signedCapView(file.file_id); } catch { beforeRules = null; }
  const sig = signatureOf(file);
  const approval = approvalStatus(file);
  let period = null;
  try { period = periodStatus(file.file_id); } catch { period = null; }
  const newer = period?.supersededBy;
  const signedSeq = signed ? (signed.seq ?? Math.max(0, ...file.proposals.filter((p) => p.locked).map((p) => p.lockSeq ?? 0))) : null;
  const requested = file.proposals.filter((p) => requestState(p) === 'requested').length;
  const newRequests = newRequestsSinceSigned(file);
  // Signing with nothing accepted is a recorded review: the Signed score equals the Filed score.
  const canSign = !newer && (!signed || changed || stale);

  async function onRecompute() {
    try { onChange(await recomputeSignedScore(file.file_id)); setRecomputeError(null); }
    catch (err) { setRecomputeError(err.message); }
  }
  async function onSign(e) {
    e.preventDefault();
    try { onChange(await signScore(file.file_id, remote ? 'account' : signer)); setSigner(''); setSignError(null); }
    catch (err) { setSignError(err.message); }
  }
  const toggle = (k) => setOpen({ ...open, [k]: !open[k] });
  return (
    <div className="adjustments-tab">
      <section className="card" aria-labelledby="adj-scores-h">
        <div className="card-head"><h2 id="adj-scores-h">Changes and signing: enter a change, then sign the score</h2></div>
        <div className="adj-scores">
          <div><span className="stat-label">Filed score</span><span className="mono adj-score">{file.baseScore.total}</span><span className="small muted">the statements as filed</span></div>
          <div>
            <span className="stat-label">Adjusted score</span>
            {adjusted ? <span className="mono adj-score">{adjusted.total}</span> : <span className="adj-score-none">Nothing accepted</span>}
            <span className="small muted">{signed && !changed && !stale ? 'Signed as shown' : 'Adjusted, not signed'}{adjusted?.record?.additionalData ? ` · as of ${adjusted.asOf}` : ''}</span>
          </div>
          <div>
            <span className="stat-label">Signed score</span>
            {signed ? <span className={`mono adj-score${stale ? ' stale' : ''}`}>{approval && approval.state !== 'approved' ? approval.headline : signed.score.total}</span> : <span className="adj-score-none">Not signed</span>}
            {signed && approval && approval.state !== 'approved' && <span className="small">{signed.score.total} signed, not approved</span>}
            {signed && <span className="small muted">{signedLabel(sig)}{signed.additionalData ? ` · as of ${signed.asOf}` : ''}</span>}
          </div>
        </div>
        {signed && (
          <p className="small" style={{ margin: 0 }}>
            {signedForLabel(file)}{period?.periodEnd ? ` (${periodAgeLabel(period.periodEnd)})` : ''}{newer ? ': an older period, not the company\'s current score' : ''}.
          </p>
        )}
        <ApprovalPanel file={file} onChange={onChange} />
        <CapNotice adjusted={adjusted} />
        <SignedBeforeRules view={beforeRules} />
        {changed && <Notice kind="warn" title="Changed since signed"><p style={{ margin: 0 }}>The accepted adjustments changed after the signature. The Signed score stays {signed.score.total} until you sign again{adjusted ? `; the Adjusted score is ${adjusted.total}` : ''}.</p></Notice>}
        {signed && newRequests > 0 && <p className="small" style={{ margin: 0 }}><strong>{newRequests} new request{newRequests === 1 ? '' : 's'} since signed.</strong> <span className="muted">The Signed score is unchanged until you accept one and sign again.</span></p>}
        {adjustedError && <p className="adj-error" role="alert">{adjustedError}</p>}
        {canSign && (
          <form className="adj-form" onSubmit={onSign}>
            {!remote && (
              <label><span>Your name</span>
                <input className="input" type="text" value={signer} placeholder="The user signing" onChange={(e) => { setSigner(e.target.value); setSignError(null); }} /></label>
            )}
            <button type="submit" className="btn" disabled={!remote && signer.trim() === ''}>{adjusted ? `Sign the Adjusted score (${adjusted.total})` : `Sign the Filed score (${file.baseScore.total}), no adjustments`}</button>
          </form>
        )}
        {signError && <p className="adj-error" role="alert">{signError}</p>}
        {stale && (
          <Notice kind="warn" title="The Signed score needs a recompute">
            <p style={{ margin: 0 }}>{staleReason(status)}</p>
            <p style={{ margin: 0 }}><button type="button" className="btn btn-small" onClick={onRecompute}>Recompute</button></p>
          </Notice>
        )}
        {recomputeError && <p className="adj-error" role="alert">{recomputeError}</p>}
        {signed?.recomputations?.length > 0 && !stale && (
          <p className="small muted" style={{ margin: 0 }}>Recomputed {new Date(signed.recomputations.at(-1).at).toLocaleDateString()}: {signed.recomputations.at(-1).previousTotal} → {signed.recomputations.at(-1).newTotal} (scoring fix; same accepted figures).</p>
        )}
        <p className="small muted" style={{ margin: 0 }}>The Signed score is your view, not {PRODUCT_NAME}'s filed score. {namesNote(file, remote)}</p>
        {file.baseScore.dataQualityWarning && <p className="small muted" style={{ margin: 0 }}>{file.baseScore.dataQualityWarning}</p>}
      </section>

      {(signed && !stale) || adjusted ? (
        <section className="card" aria-labelledby="adj-accepted-h">
          <div className="card-head"><h2 id="adj-accepted-h" tabIndex={-1}>Accepted adjustments</h2><span className="small">Each with its requester, evidence and decision</span></div>
          <AcceptedList file={file} signedSeq={signedSeq} onChange={onChange} />
          {signed && !stale && signed.kind !== 'none' && <><h3>In the Signed score</h3><ScoreChanges file={file} rec={signed} signed /></>}
          {signed && !stale && signed.kind === 'none' && <p style={{ margin: 0 }}>Signed with no adjustments: the Filed score, reviewed.</p>}
          {adjusted && (!signed || changed || stale) && <><h3>In the Adjusted score (not signed)</h3><ScoreChanges file={file} rec={adjusted.record} signed={false} /></>}
        </section>
      ) : null}

      <section className="card" aria-labelledby="adj-decide-h">
        <div className="card-head"><h2 id="adj-decide-h" tabIndex={-1}>Requests from others to decide</h2>{requested ? <span className="small">{requested} waiting</span> : null}</div>
        <RequestsToDecide file={file} onChange={onChange} />
        <RequestHistory file={file} />
      </section>

      {newer ? (
        <Notice kind="info" title="Requests and signing are closed on this score">
          <p style={{ margin: 0 }}>This score is about an older filed period. A newer 10-K ({newer.fiscalYear ? `FY${newer.fiscalYear}` : periodAgeLabel(newer.periodEnd)}) is open in this browser; requests here have lapsed.</p>
          <p style={{ margin: 0 }}><a className="standalone-link" href={href(`/file/${newer.file_id}/adjustments`)}>Open the {newer.fiscalYear ? `FY${newer.fiscalYear}` : 'newer'} file</a></p>
        </Notice>
      ) : (
        <section className="card" aria-labelledby="adj-record-h">
          <div className="card-head"><h2 id="adj-record-h" tabIndex={-1}>Enter a change</h2><span className="small">You enter and accept a change in one step, then sign the score.</span></div>
          <p className="small muted" style={{ margin: 0 }}>No document is needed. Every entry needs a short reason{governanceSettings().undocumentedLimit ? '' : ' and counts in full'}; it is recorded with the score under your account with when, what it changed and your note, and listed on the score. You are responsible for what you enter. The Filed score never changes.</p>
          {/* owner, 2026-10-27 (outside review): the payment experience section, further down, in one line */}
          <p className="small" style={{ margin: 0 }}>{PAYMENT_EXPERIENCE.pointer} <a href="#payment-experience-h" onClick={(e) => { e.preventDefault(); const h = document.getElementById('payment-experience-h'); h?.scrollIntoView({ block: 'start' }); h?.focus({ preventScroll: true }); }}>{PAYMENT_EXPERIENCE.pointerLink}</a>.</p>
          <div className="adj-request-kinds">
            <NoBorrowingsConfirm file={file} score={adjusted?.score ?? file.baseScore} onChange={onChange} />
            <div>
              <h3>Restate EBITDA</h3>
              <EbitdaLine fin={fin} />
              <p style={{ margin: 0 }}><button type="button" className="btn btn-quiet" onClick={() => toggle('ebitda')} aria-expanded={open.ebitda}>{open.ebitda ? 'Close' : 'Enter a restatement'}</button></p>
              {open.ebitda && <RestatementRequest file={file} fin={fin} onChange={onChange} />}
            </div>
            <div>
              <h3>Correct a figure</h3>
              <p className="small muted" style={{ margin: 0 }}>Replace a figure that is wrong or missing in the filing.</p>
              <p style={{ margin: 0 }}><button type="button" className="btn btn-quiet" onClick={() => toggle('correction')} aria-expanded={open.correction}>{open.correction ? 'Close' : 'Enter a correction'}</button></p>
              {open.correction && <CorrectionPanel file={file} onChange={onChange} />}
            </div>
            <div>
              <h3>Debt and obligations not in the statements</h3>
              <p className="small muted" style={{ margin: 0 }}>Add supplier finance, factoring with recourse, guarantees and other off-balance-sheet debt, and cash the company must pay within 12 months. They count through the usual ratios.</p>
              <p style={{ margin: 0 }} className="form-row">
                <button type="button" className="btn btn-quiet" onClick={() => toggle('debt')} aria-expanded={open.debt}>{open.debt ? 'Close debt' : 'Enter debt'}</button>
                <button type="button" className="btn btn-quiet" onClick={() => toggle('obligation')} aria-expanded={open.obligation}>{open.obligation ? 'Close obligations' : 'Enter a 12-month obligation'}</button>
              </p>
              {open.debt && <AdditionalDebtEntry file={file} onChange={onChange} prefill={prefill} />}
              {open.obligation && <ObligationEntry file={file} onChange={onChange} />}
            </div>
            <div>
              <h3>Other additional data</h3>
              <p className="small muted" style={{ margin: 0 }}>Add undrawn committed credit lines.</p>
              {/* the 10-K's tagged undrawn lines (owner, 2026-10-26): a prompt, prefilled; never counted without the entry */}
              {linesPrompt && !open.additional && (
                <Notice kind="info" title={null}>
                  <p style={{ margin: 0 }}>{CREDIT_LINES_PROMPT.text.replace('{amount}', fmtMoney(linesPrompt.value))}</p>
                  <p className="small muted" style={{ margin: 0 }}>{CREDIT_LINES_PROMPT.note}</p>
                  <p style={{ margin: 0 }}><button type="button" className="btn btn-small" onClick={() => { setLinesPrefill(linesPrompt); setOpen((o) => ({ ...o, additional: true })); }}>{CREDIT_LINES_PROMPT.button}</button></p>
                </Notice>
              )}
              <p style={{ margin: 0 }} className="form-row">
                <button type="button" className="btn btn-quiet" onClick={() => toggle('additional')} aria-expanded={open.additional}>{open.additional ? 'Close credit lines' : 'Enter credit lines'}</button>
              </p>
              {open.additional && <CorrectionPanel file={file} onChange={onChange} additional prefill={linesPrefill} />}
            </div>
            <PaymentSection file={file} onChange={() => onChange(getFile(file.file_id))} />
          </div>
        </section>
      )}
    </div>
  );
}
