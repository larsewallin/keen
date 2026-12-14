// Scored companies: "Your files", every company scored in this browser (the file contract is browser-local).
import { useEffect, useState } from 'react';
import { listFiles } from '../lib/fileContract.js';
import { deleteFile, hydrate, remote } from '../lib/backend.js';
import { ImportBanner } from '../components/ImportBanner.jsx';
import { everyFile, fileStats, industryOf, nameOf, periodLabel, scoreTypeOf, shownScore, sourceLabel, isOlderRevision, signedForLabel } from '../lib/files.js';
import { href } from '../lib/router.js';
import { Footer, Stat } from '../components/ui.jsx';
import { PRODUCT_NAME } from '../content/product.js';
import { SETTINGS, RULES_TEXT } from '../content/about.js';
import { fill } from '../content/aboutValues.js';

const fmtDate = (iso) => (iso ? new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : '—');

export default function RatedCompaniesPage() {
  const [rows, setRows] = useState(listFiles);
  const [confirm, setConfirm] = useState(null);    // file_id awaiting delete confirmation
  const list = everyFile(rows);
  // With accounts: the organisation's files again from the server each time the page opens, so a file opened in
  // another tab or on another device is listed too (the list never waits for a reload)
  const [syncError, setSyncError] = useState(null);
  useEffect(() => {
    if (!remote) return undefined;
    let live = true;
    hydrate().then(() => { if (live) { setRows(listFiles()); setSyncError(null); } }, (e) => { if (live) setSyncError(e.message); });
    return () => { live = false; };
  }, []);
  const stats = fileStats(rows);
  // moved from Settings (owner, 2026-10-27): companies counted as in the stats, with the files behind them
  const companies = stats.companies, fileCount = rows.length;

  // Keyboard focus follows the inline confirmation: into it ("Keep", the safe choice), back to the row's
  // Delete button on Keep, and to the page heading once the row is gone.
  const focusSoon = (sel) => setTimeout(() => document.querySelector(sel)?.focus(), 0);   // after the re-render
  const [deleteError, setDeleteError] = useState(null);
  async function onDelete(id) {
    try { await deleteFile(id); setDeleteError(null); } catch (e) { setDeleteError(e.message); return; }
    setConfirm(null);
    setRows(listFiles());
    focusSoon('#rated-h');
  }
  function ask(id) { setConfirm(id); focusSoon(`[data-keep="${id}"]`); }
  function keep(id) { setConfirm(null); focusSoon(`[data-delete="${id}"]`); }

  const fileRow = ({ file: f, earlierVersion: earlier, sameFiling, olderPeriod }) => {
    const type = scoreTypeOf(f);
    return (
      <tr key={f.file_id} className={earlier ? 'row-earlier' : undefined}>
        <th scope="row">
          <a href={href(`/file/${f.file_id}`)} className="row-link">{nameOf(f)}</a>
          <span className="muted small"> {f.ticker} · opened {fmtDate(f.createdAt)}{earlier ? ` · earlier version${sameFiling ? ', same filing scored again' : ''}` : ''}</span>
        </th>
        <td className="muted" data-label="Industry">{industryOf(f) || '—'}</td>
        <td className="num big-num" data-label="Score">{shownScore(f)}</td>
        <td data-label="Score type">
          <span className={`pill pill-${type.toLowerCase()}`}>{type}</span>{isOlderRevision(f) && <span className="muted small"> · {RULES_TEXT.olderTag}</span>}
          {type === 'Signed' && f.signed?.by && <span className="cell-note small muted">by {f.signed.by}; your view, not {PRODUCT_NAME}'s filed score (filed {f.filedTotal})</span>}
          {olderPeriod && type === 'Signed' && <span className="cell-note small">{signedForLabel(f)}, an older period: not the current score</span>}
          {f.changedSinceSigned && <span className="cell-note small">Changed since signed</span>}
          {!f.changedSinceSigned && f.newRequestsSinceSigned > 0 && <span className="cell-note small">{f.newRequestsSinceSigned} new request{f.newRequestsSinceSigned === 1 ? '' : 's'} since signed</span>}
          {f.openProposals > 0 && <span className="cell-note small muted">{f.openProposals} request{f.openProposals === 1 ? '' : 's'} to decide</span>}
        </td>
        <td className="num" data-label="Points with input">{f.pointsWithInput == null ? '—' : Math.round(f.pointsWithInput)}</td>
        <td className="muted" data-label="Source">{sourceLabel(f)}</td>
        <td className="muted" data-label="Period">{periodLabel(f)}</td>
        <td className="actions">
          {confirm === f.file_id ? (
            <span className="confirm" role="group" aria-label={`Delete the score for ${nameOf(f)}?`}>
              <span className="small">Delete?</span>
              <button type="button" className="btn btn-small btn-danger" onClick={() => onDelete(f.file_id)}>Delete</button>
              <button type="button" className="btn btn-small btn-quiet" data-keep={f.file_id} onClick={() => keep(f.file_id)}>Keep</button>
            </span>
          ) : (
            <button type="button" className="btn btn-small btn-quiet" data-delete={f.file_id} onClick={() => ask(f.file_id)} aria-label={`Delete the score for ${nameOf(f)} opened ${fmtDate(f.createdAt)}`}>Delete</button>
          )}
        </td>
      </tr>
    );
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1 id="rated-h" tabIndex={-1}>Scored companies</h1>
          <div className="meta">Every company you have scored, with the score type and where the figures came from.</div>
        </div>
      </div>

      {remote && <ImportBanner onImported={() => setRows(listFiles())} />}
      {deleteError && <p className="adj-error" role="alert">{deleteError}</p>}
      {syncError && <p className="adj-error" role="alert">The list could not be refreshed from the server: {syncError}</p>}
      <div className="stats">
        <Stat label="Companies scored" value={stats.companies} mid />
        <Stat label="With adjustments" value={stats.withAdjustments} mid />
        <Stat label="Signed by you" value={stats.signed} mid />
        <Stat label={RULES_TEXT.olderStat} value={stats.olderRevision} mid
              sub={stats.unknownRevision > 0 ? RULES_TEXT.olderUndated.replace('{n}', stats.unknownRevision) : undefined} />
      </div>

      <section className="card" aria-labelledby="files-h">
        <div className="card-head">
          <h2 id="files-h">{SETTINGS.filesTitle}</h2>
          <span className="small muted">{companies} compan{companies === 1 ? 'y' : 'ies'}, {fileCount} score{fileCount === 1 ? '' : 's'}{fileCount > companies ? ' (including re-scored versions of the same filing)' : ''}</span>
        </div>
        <p className="small muted" style={{ margin: 0 }}>{fill(remote ? SETTINGS.filesText : SETTINGS.filesTextLocal)}</p>
        {list.length === 0 ? (
          <div className="empty">
            <p style={{ margin: 0 }}>No scores yet. Score a company; it will be listed here.</p>
            <a className="btn" href={href('/score')}>Score a company</a>
          </div>
        ) : (
          <div className="table-wrap" tabIndex={0} role="region" aria-label="Your scores table, scrollable">
            <table className="table files-table table-stack table-stack-md">
              <thead>
                <tr>
                  <th scope="col">Company</th><th scope="col">Industry</th><th scope="col" className="num">Score</th><th scope="col">Score type</th>
                  <th scope="col" className="num">Points with input</th><th scope="col">Source</th><th scope="col">Period</th><th scope="col"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {list.map(fileRow)}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <Footer />
    </>
  );
}
