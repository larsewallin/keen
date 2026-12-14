// Evidence documents on entries (Workstream 4 step 3): attach an uploaded document or cite a SEC filing, with the page
// where the figure is; each entry shows "Documented" (the document, page and hash prefix, or the filing) or
// "Undocumented". Shown only when File's server has documents switched on (FILE_EVIDENCE); "documented" means a
// document is attached and cited, not that Keen checked it. Nothing here changes a score.
import { useRef, useState } from 'react';
import { evidenceRules, uploadEvidence, openEvidence, attachEvidence, remote } from '../../../lib/backend.js';
import { isDocumented } from '../../../lib/fileContract.js';
import { PRODUCT_NAME } from '../../../content/product.js';

const SEC_FILING = (cik, acc) => `https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${acc.replace(/-/g, '')}/${acc}-index.htm`;
export const evidenceOn = () => remote && !!evidenceRules();
const acceptOf = (rules) => Object.values(rules.types).flatMap((t) => t.extensions.map((e) => `.${e}`)).join(',');
const typesText = (rules) => Object.values(rules.types).map((t) => t.label).join(', ');

// The documents chosen for one entry (not yet saved): [{ kind: 'upload', evidence_id, name, pageRef } | { kind: 'filing', accession, pageRef }]
export function useDocuments() {
  const [docs, setDocs] = useState([]);
  const payload = () => docs.map((d) => (d.kind === 'upload' ? { kind: 'upload', evidence_id: d.evidence_id, pageRef: d.pageRef } : { kind: 'filing', accession: d.accession, pageRef: d.pageRef }));
  const ready = docs.every((d) => d.pageRef.trim());
  return { docs, setDocs, payload, ready, reset: () => setDocs([]) };
}

export function EvidencePicker({ fileId, sec = false, state }) {
  const rules = evidenceRules();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [accession, setAccession] = useState('');
  const input = useRef(null);
  if (!evidenceOn()) return null;
  const { docs, setDocs } = state;
  const full = docs.length >= rules.maxPerEntry;
  const setPage = (i, pageRef) => setDocs(docs.map((d, j) => (j === i ? { ...d, pageRef } : d)));
  async function pick(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > rules.maxBytes) return setError(`${file.name} is larger than ${rules.maxBytes / 1024 / 1024} MB`);
    setBusy(true); setError(null);
    try {
      const d = await uploadEvidence(fileId, file);
      setDocs([...docs, { kind: 'upload', evidence_id: d.evidence_id, name: d.name, sha256: d.sha256, pageRef: '' }]);
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  }
  function cite() {
    const acc = accession.trim();
    if (!/^\d{10}-\d{2}-\d{6}$/.test(acc)) return setError('Enter the SEC accession number as 0000063908-26-000035');
    setDocs([...docs, { kind: 'filing', accession: acc, pageRef: '' }]); setAccession(''); setError(null);
  }
  return (
    <fieldset className="adj-choice adj-evidence-pick">
      <legend>Documents (optional)</legend>
      <p className="small muted" style={{ margin: 0 }}>Attach the document the figure comes from{sec ? ', or cite the SEC filing by its accession number' : ''}, with the page (or sheet and cell). A note alone is a reason, not evidence. Documents are checked by the people who sign, not by {PRODUCT_NAME}. Accepted: {typesText(rules)}; up to {rules.maxBytes / 1024 / 1024} MB, {rules.maxPerEntry} per entry.</p>
      {docs.map((d, i) => (
        <div key={d.kind === 'upload' ? d.evidence_id : `${d.accession}-${i}`} className="adj-form">
          <span className="small">{d.kind === 'upload' ? d.name : `Filing ${d.accession}`}</span>
          <label><span>Page, or sheet and cell (required)</span>
            <input className="input" type="text" value={d.pageRef} placeholder="e.g. p. 47, note 9" onChange={(e) => setPage(i, e.target.value)} /></label>
          <button type="button" className="btn btn-quiet btn-small" onClick={() => setDocs(docs.filter((_, j) => j !== i))} aria-label={`Do not cite ${d.kind === 'upload' ? d.name : d.accession}`}>Remove</button>
        </div>
      ))}
      {!full && (
        <div className="adj-form">
          <input ref={input} type="file" accept={acceptOf(rules)} onChange={pick} disabled={busy} className="sr-only" id={`evidence-${fileId}`} />
          <button type="button" className="btn btn-quiet btn-small" disabled={busy} onClick={() => input.current?.click()}>{busy ? 'Uploading…' : 'Upload a document'}</button>
          {sec && (
            <>
              <label><span>Or cite a filing: accession number</span>
                <input className="input" type="text" value={accession} placeholder="0000063908-26-000035" onChange={(e) => setAccession(e.target.value)} /></label>
              <button type="button" className="btn btn-quiet btn-small" onClick={cite} disabled={!accession.trim()}>Cite the filing</button>
            </>
          )}
        </div>
      )}
      {error && <p className="adj-error" role="alert">{error}</p>}
    </fieldset>
  );
}

// "Documented: ..." or "Undocumented" for one entry (a request or a payment version).
export function DocumentsLine({ fileId, entry }) {
  const [error, setError] = useState(null);
  const docs = entry?.documents || [];
  if (!evidenceOn() && !docs.length) return null;
  if (!isDocumented(entry) && !docs.length) return <p className="small muted" style={{ margin: 0 }}>Undocumented</p>;
  return (
    <div className="small" style={{ margin: 0 }}>
      {!isDocumented(entry) && <p className="small muted" style={{ margin: 0 }}>Undocumented (every document it cited was removed)</p>}
      <ul className="adj-docs">
        {docs.map((d) => (
          <li key={d.kind === 'upload' ? d.evidence_id : `${d.accession}-${d.pageRef}`}>
            {d.removed ? <span className="muted">{d.name ?? d.accession}, removed on request</span>
              : d.kind === 'upload' ? <>Documented: {evidenceOn() ? <button type="button" className="btn btn-quiet btn-small" onClick={() => openEvidence(fileId, d.evidence_id).catch((e) => setError(e.message))}>{d.name}</button> : d.name}, {d.pageRef} <span className="mono muted">· {d.sha256.slice(0, 8)}</span></>
                : <>Documented: <a href={SEC_FILING(d.cik, d.accession)} target="_blank" rel="noreferrer">filing {d.accession}</a>, {d.pageRef} <span className="muted">· checked with SEC</span></>}
          </li>
        ))}
      </ul>
      {error && <p className="adj-error" role="alert">{error}</p>}
    </div>
  );
}

// Attach documents to an entry already recorded (a request, requested or accepted).
export function AttachLater({ file, pr, onChange }) {
  const state = useDocuments();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState(null);
  if (!evidenceOn()) return null;
  async function save() {
    try { onChange(await attachEvidence(file.file_id, { requestId: pr.proposal_id }, state.payload())); } catch (e) { return setError(e.message); }
    state.reset(); setOpen(false); setError(null);
  }
  return (
    <div>
      <button type="button" className="btn btn-quiet btn-small" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Close' : 'Attach a document'}</button>
      {open && (
        <>
          <EvidencePicker fileId={file.file_id} sec={file.statementSource === 'SEC'} state={state} />
          <button type="button" className="btn btn-small" disabled={!state.docs.length || !state.ready} onClick={save}>Attach to this entry</button>
          {error && <p className="adj-error" role="alert">{error}</p>}
        </>
      )}
    </div>
  );
}
