// Feedback on a file (beta readiness, owner 2026-10-19): "Score looks wrong" / "Something is unclear" with free text,
// sent with the file, its ticker and scoring revision (src/lib/backend.js sendFeedback; with accounts the server keeps it
// per organisation, no user id or email). A button in the file header opens a small form under it.
import { rulesDateOf } from '../../lib/rulesDate.js';
import { useState } from 'react';
import { sendFeedback, FEEDBACK_KINDS } from '../../lib/backend.js';

const MAX = 2000;

export function FeedbackButton({ open, onToggle }) {
  return <button type="button" className="btn btn-quiet btn-small" aria-expanded={open} aria-controls="feedback-panel" onClick={onToggle}>Send feedback</button>;
}

export function FeedbackPanel({ file, onClose }) {
  const [kind, setKind] = useState('score_wrong');
  const [text, setText] = useState('');
  const [status, setStatus] = useState(null);   // { type, message }
  const [busy, setBusy] = useState(false);
  async function submit(e) {
    e.preventDefault();
    if (!text.trim()) { setStatus({ type: 'error', message: 'Write a few words first.' }); return; }
    setBusy(true);
    try {
      const sent = await sendFeedback(file.file_id, kind, text);
      setStatus({ type: 'ok', message: `Thank you. Sent with this score (${sent.ticker}${rulesDateOf(sent.scoring_revision) ? `, rules of ${rulesDateOf(sent.scoring_revision)}` : ''}).` });
      setText('');
    } catch (err) {
      setStatus({ type: 'error', message: err?.message || 'Not sent; try again.' });
    } finally { setBusy(false); }
  }
  return (
    <section id="feedback-panel" className="card feedback-panel" aria-labelledby="feedback-h">
      <div className="card-head"><h2 id="feedback-h">Feedback on this score</h2></div>
      <form onSubmit={submit} className="feedback-form">
        <fieldset className="feedback-kinds">
          <legend className="field-label">What is it about?</legend>
          {Object.entries(FEEDBACK_KINDS).map(([k, label]) => (
            <label key={k} className="feedback-kind"><input type="radio" name="feedback-kind" value={k} checked={kind === k} onChange={() => setKind(k)} /> {label}</label>
          ))}
        </fieldset>
        <label className="field-label" htmlFor="feedback-text">Your note</label>
        <textarea id="feedback-text" className="input" rows={4} maxLength={MAX} value={text} onChange={(e) => setText(e.target.value)}
                  placeholder="What looks wrong or unclear, and where on the page?" />
        <p className="small muted" style={{ margin: 0 }}>Sent with this score, its ticker and the date of its rules. {MAX - text.length} characters left.</p>
        <div className="form-row">
          <button className="btn" type="submit" disabled={busy || !text.trim()}>{busy ? 'Sending…' : 'Send'}</button>
          <button className="btn btn-quiet" type="button" onClick={onClose}>Close</button>
        </div>
        <div aria-live="polite">{status && <p className="small" style={{ margin: 0 }}>{status.type === 'error' ? <strong>Not sent: </strong> : null}{status.message}</p>}</div>
      </form>
    </section>
  );
}
