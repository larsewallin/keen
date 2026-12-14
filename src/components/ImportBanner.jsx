// The one-time import (step 5): files kept in this browser before accounts move to the organisation on File's server.
// The server verifies each file's statements by fingerprint and recomputes its Filed score; files it cannot verify,
// and FMP-connector files (FMP data is not uploaded), come across read-only with their stored scores. The browser
// copies are removed only when the user confirms, after the import.
import { useState } from 'react';
import { browserFiles, importBrowserFiles, removeImportedBrowserCopies } from '../lib/backend.js';
import { Notice } from './ui.jsx';
import { PRODUCT_NAME } from '../content/product.js';

export function ImportBanner({ onImported }) {
  const [count] = useState(() => browserFiles().records.length);
  const [state, setState] = useState({ kind: 'idle' });
  if (!count && state.kind === 'idle') return null;
  async function run() {
    setState({ kind: 'running' });
    try { const results = await importBrowserFiles(); setState({ kind: 'done', results }); onImported?.(); }
    catch (e) { setState({ kind: 'error', message: e.message }); }
  }
  if (state.kind === 'done') {
    const moved = state.results.filter((r) => r.status !== 'skipped');
    const ro = state.results.filter((r) => r.status === 'imported read-only');
    const differs = state.results.filter((r) => r.check?.filed && r.check.filed !== 'identical' && r.check.filed !== 'not checked');
    return (
      <Notice kind={differs.length ? 'warn' : 'info'} title="Import finished">
        <p style={{ margin: 0 }}>{moved.length} score{moved.length === 1 ? '' : 's'} imported ({ro.length} read-only), {state.results.length - moved.length} skipped.
          {' '}{differs.length ? `${differs.length} recomputed Filed score${differs.length === 1 ? '' : 's'} differ from the stored one; the stored numbers were kept.` : 'Every verified score recomputed to the same Filed score.'}</p>
        {ro.length > 0 && <p className="small muted" style={{ margin: 0 }}>Read-only: {ro.map((r) => r.ticker).join(', ')} (statements not available in this browser, or scores from the retired FMP connector).</p>}
        <p style={{ margin: 0 }}>
          <button type="button" className="btn btn-quiet btn-small" onClick={() => { removeImportedBrowserCopies(state.results.filter((r) => r.status !== 'skipped' || r.note === 'already imported').map((r) => r.file_id)); setState({ kind: 'removed' }); }}>
            Remove the browser copies
          </button>
        </p>
      </Notice>
    );
  }
  if (state.kind === 'removed') return <Notice kind="info"><p style={{ margin: 0 }}>The browser copies were removed. Your scores are on {PRODUCT_NAME}'s server.</p></Notice>;
  return (
    <Notice kind="info" title={`${count} score${count === 1 ? '' : 's'} kept in this browser`}>
      <p style={{ margin: 0 }}>Scores opened before accounts are still in this browser. Import them into your account: each is checked against the statements it was scored on and keeps its numbers. Names typed before accounts are marked as not verified.</p>
      <p style={{ margin: 0 }}><button type="button" className="btn btn-small" disabled={state.kind === 'running'} onClick={run}>{state.kind === 'running' ? 'Importing…' : 'Import into my account'}</button></p>
      {state.kind === 'error' && <p className="adj-error" role="alert">{state.message}</p>}
    </Notice>
  );
}
