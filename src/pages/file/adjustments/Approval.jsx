// Second-person approval of a Signed score (Workstream 4 step 5; src/lib/governance.js, fileContract.js approvalStatus).
// Shown when the Signed score raises the Filed score by the approval threshold or into a higher range. Until another
// person in the organisation approves it, the score shown is the highest that needs no approval, with the full figure
// beside it marked "not approved". Nobody approves their own signature or entries.
import { useState } from 'react';
import { approvalStatus, approvalRefusals, GOVERNANCE_RULES } from '../../../lib/fileContract.js';
import { decideApproval, account, remote } from '../../../lib/backend.js';
import { Notice } from '../../../components/ui.jsx';

const when = (at) => new Date(at).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
const P = GOVERNANCE_RULES.approval.upliftPoints;

export function ApprovalPanel({ file, onChange }) {
  const [reason, setReason] = useState('');
  const [name, setName] = useState('');
  const [rejecting, setRejecting] = useState(false);
  const [error, setError] = useState(null);
  const st = approvalStatus(file);
  if (!st) return null;
  const why = `The entries raise the score by ${st.uplift} points${st.byLabel ? `, from ${st.fromLabel} to ${st.toLabel}` : ''}. A Signed score that rises by ${P} points or more, or into a higher range, needs a second person's approval.`;
  if (st.state === 'approved') {
    return <p className="small" style={{ margin: 0 }}>Approved by {st.decision.by} on {when(st.decision.at)}. {why}</p>;
  }
  const me = account();
  const mayTry = remote ? !!me?.canApprove : true;   // local mode (development): the typed name decides
  const refusals = mayTry && remote ? approvalRefusals(file, { userId: me.userId, email: me.email }) : [];
  async function act(decision) {
    try { onChange(await decideApproval(file.file_id, { decision, reason, by: remote ? 'account' : name.trim() })); setError(null); setReason(''); setRejecting(false); }
    catch (e) { setError(e.message); }
  }
  return (
    <Notice kind="warn" title={st.state === 'rejected' ? 'Not approved' : 'Awaiting a second approval'}>
      <p style={{ margin: 0 }}>
        {st.state === 'rejected' ? <>Not approved by {st.decision.by} on {when(st.decision.at)}: {st.decision.reason}. </> : null}
        {why} {st.state === 'rejected' ? 'Until it is signed again and approved' : 'Until another person at your company approves it'}, the score shown is <strong className="mono">{st.headline}</strong> (the full figure {st.signed}, not approved).
      </p>
      {st.state === 'awaiting' && !mayTry && <p className="small muted" style={{ margin: 0 }}>Only a member with approval rights can approve it. If no one else at your company can, ask us to add an approver.</p>}
      {st.state === 'awaiting' && mayTry && refusals.length > 0 && <p className="small muted" style={{ margin: 0 }}>You cannot approve it: {refusals.join('; ')}. Another member with approval rights can.</p>}
      {st.state === 'awaiting' && mayTry && refusals.length === 0 && (
        <div className="adj-form">
          {!remote && <label><span>Your name</span><input className="input" type="text" value={name} onChange={(e) => setName(e.target.value)} /></label>}
          {rejecting && <label className="adj-grow"><span>Why not (one line, kept with the score)</span><input className="input" type="text" value={reason} onChange={(e) => setReason(e.target.value)} /></label>}
          {!rejecting && <button type="button" className="btn btn-small" disabled={!remote && !name.trim()} onClick={() => act('approve')}>Approve the Signed score ({st.signed})</button>}
          {rejecting
            ? <button type="button" className="btn btn-quiet btn-small" disabled={!reason.trim() || (!remote && !name.trim())} onClick={() => act('reject')}>Do not approve</button>
            : <button type="button" className="btn btn-quiet btn-small" onClick={() => setRejecting(true)}>Do not approve…</button>}
        </div>
      )}
      {error && <p className="adj-error" role="alert">{error}</p>}
    </Notice>
  );
}
