// Review notes (AI-written from File's deterministic findings; docs/ai-summary-plan-2026-10.md and the owner's change
// of direction of 2026-10-16): display only, never changes the score, never applies an adjustment. Written once when a
// file is scored (asked for right after opening, with File's server and its switch on); "Write again" on the user's
// click. Shown only when the server's fact check passed; each note lists the rows it rests on.
import { useEffect, useRef, useState } from 'react';
import { remote, aiSummaryEnabled, writeSummary } from '../../lib/backend.js';
import { paymentHistory, requestState } from '../../lib/fileContract.js';
import { AI_SUMMARY, modelName } from '../../lib/aiSummary/prompt.js';
import { REVIEW_SECTIONS } from '../../lib/reviewNotes/findings.js';
import { href } from '../../lib/router.js';
import { PRODUCT_NAME } from '../../content/product.js';

const dateOf = (iso) => (iso ? iso.slice(0, 10) : '');

// Accepted adjustments and payment entries recorded after the notes were written
function laterChanges(file, since) {
  let n = (file.proposals || []).filter((p) => requestState(p) === 'accepted' && (p.status?.at ?? '') > since).length;
  try { n += paymentHistory(file.file_id).entries.flatMap((e) => e.versions).filter((v) => (v.enteredAt ?? '') > since).length; } catch { /* no payment records */ }
  return n;
}

export default function SummaryCard({ file, onChanged }) {
  const enabled = remote && aiSummaryEnabled();
  const s = file.aiSummary ?? null;
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const asked = useRef(false);
  async function run(again) {
    setBusy(true); setErr(null);
    try { await writeSummary(file.file_id, { again }); onChanged?.(); } catch (e) { setErr(e.message); } finally { setBusy(false); }
  }
  // the one automatic write, right after scoring (never a silent rewrite: the server returns existing notes)
  useEffect(() => {
    if (enabled && !s && !asked.current && file.statementSource === 'SEC' && !file.imported?.readOnly) { asked.current = true; run(false); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, s, file.file_id]);
  if (!enabled && !s) return null;   // local mode, or switched off with nothing stored

  const shown = s?.state === 'shown' && Array.isArray(s.notes);
  const later = shown ? laterChanges(file, s.generatedAt) : 0;
  const again = enabled && !file.imported?.readOnly && (
    <button type="button" className="btn btn-quiet btn-small" disabled={busy} onClick={() => run(true)}>{busy ? 'Writing…' : 'Write again'}</button>
  );
  const sources = (x) => (x.sources || []).map((k) => s.sourceLabels?.[k] ?? k);
  return (
    <section className="card summary-card" aria-labelledby="sum-h">
      <div className="card-head"><h2 id="sum-h">{AI_SUMMARY.name}</h2><span className="pill pill-low">AI-written</span></div>
      {!s && <p className="muted" role="status" style={{ margin: 0 }}>{busy ? 'Writing the review notes…' : 'No review notes for this score.'}</p>}
      {s?.state === 'failed' && <p style={{ margin: 0 }}><strong>Review notes not shown:</strong> they did not pass the automatic check against the figures on this score.</p>}
      {s?.state === 'error' && <p style={{ margin: 0 }}><strong>No review notes:</strong> the service did not answer.</p>}
      {shown && (
        <>
          <p className="small summary-label" style={{ margin: 0 }}>{AI_SUMMARY.label}</p>
          {REVIEW_SECTIONS.filter(([k]) => s.notes.some((n) => n.section === k)).map(([k, title]) => (
            <div key={k} className="review-section">
              <h3 className="review-h">{title}</h3>
              <ul className="summary-points">
                {s.notes.filter((n) => n.section === k).map((n, i) => (
                  <li key={i} title={`Sources: ${sources(n).join('; ')}`}>{n.text}</li>
                ))}
              </ul>
              {k === 'adjustments' && <p className="small muted" style={{ margin: 0 }}>Never applied automatically. To use one, enter it on the <a href={href(`/file/${file.file_id}/adjustments`)}>Adjustments</a> tab.</p>}
            </div>
          ))}
          <details className="summary-sources small">
            <summary>Sources of each note</summary>
            <ol>
              {s.notes.map((n, i) => (
                <li key={i}><span className="muted">{n.text}</span>
                  <ul>{sources(n).map((x) => <li key={x}>{x}</li>)}</ul>
                </li>
              ))}
            </ol>
          </details>
          <p className="small muted" style={{ margin: 0 }}>
            Written {dateOf(s.generatedAt)} by {modelName(s.model)} from {PRODUCT_NAME}'s review findings for the Filed score {s.scoreTotal}{s.fallbackUsed ? ' (by the fallback model)' : ''}; prompt {s.promptVersion}. Display only: it never changes the score. The rules are on the <a href={href('/about/review')}>About</a> page.
            {later > 0 && <strong> Written before {later} later change{later === 1 ? '' : 's'}.</strong>}
          </p>
        </>
      )}
      {err && <p className="adj-error" role="alert">{err}</p>}
      {s && again && <div>{again}</div>}
    </section>
  );
}
