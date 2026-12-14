// (source: industry data; the citation is in Keen's private source register)
// the snapshot statements and the scores on them) comes from GET /api/admin, which answers admins only (app_admins);
// the public bundle holds no rating.
//
// Calibration is reproducible and offline (revision 14): every company is scored from the committed snapshot of
// its SEC 10-K statements (src/data/statementsSnapshot.json, built by scripts/sec-snapshot.mjs). Neither the page nor
// the endpoint calls SEC or FMP. Refreshing the calibration data means re-recording and rebuilding the snapshot (a commit).
import { useEffect, useMemo, useState } from 'react';
import { calculateFullScore, industryOf } from '../../scoring-engine/index.js';
import { calibrationStats } from '../lib/ratings.js';
import { adminData, accessRequests } from '../lib/backend.js';
import { downloadJson } from '../lib/download.js';
import ScoreBreakdown from '../components/ScoreBreakdown.jsx';
import BenchmarksReference from '../components/BenchmarksReference.jsx';
import Modal from '../components/Modal.jsx';
import { Stat } from '../components/ui.jsx';
import './admin.css';
import { displayName } from '../lib/companyName.js';
import { PRODUCT_NAME } from '../content/product.js';

// The well-covered view: rated companies with at least this many of 100 points backed by an input.
const COVERED_MIN = 90;

// Score snapshot statements. The engine logs heavily, so silence it during bulk scoring.
function scoreStatements(statements) {
  const { log, warn } = console;
  console.log = console.warn = () => {};
  try {
    const data = structuredClone(statements);
    const industry = industryOf(data.profile);
    return { data, industry, score: calculateFullScore(data, industry) };
  } finally { console.log = log; console.warn = warn; }
}

// Distance from the rating-implied score: within 5, within 10, further. The number is always shown with the pill.
const deltaLevel = (d) => (Math.abs(d) <= 5 ? 'agreed' : Math.abs(d) <= 10 ? 'medium' : 'high');

export default function AdminPage({ onOpenInScore }) {
  const [section, setSection] = useState('calibration');
  const [modal, setModal] = useState(null);             // ticker whose ratios are shown
  // Ratings, scores and the snapshot statements from File's server (admins only).
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => { adminData().then(setData, setError); }, []);
  if (error) return <div className="notice notice-error" role="alert"><h2>Test results are not available</h2><p style={{ margin: 0 }}>{error.message}</p></div>;
  if (!data) return <p className="muted">Loading the calibration data…</p>;
  return <Calibration data={data} section={section} setSection={setSection} modal={modal} setModal={setModal} onOpenInScore={onOpenInScore} />;
}

function Calibration({ data, section, setSection, modal, setModal, onOpenInScore }) {
  const SNAPSHOT = data.snapshot;
  const rows = data.companies;

  const rated = rows.filter((r) => r.delta !== null);
  const stats = calibrationStats(rated.map((r) => r.delta));
  const covered = calibrationStats(rated.filter((r) => r.coverage >= COVERED_MIN).map((r) => r.delta));
  const ratedTotal = rows.filter((r) => r.externalRating).length;
  const servedCount = rows.filter((r) => r.total !== null).length;

  function onExport() {
    downloadJson({
      exportDate: new Date().toISOString(),
      snapshot: { source: SNAPSHOT.source, fetchedAt: SNAPSHOT.fetchedAt, built: SNAPSHOT.built },
      summary: stats, summaryCovered: { minPointsWithInput: COVERED_MIN, ...covered },
      results: rows.map((r) => ({
        ticker: r.ticker, name: r.name, externalRating: r.externalRating, expectedScore: r.expected,
        modelScore: r.total, impliedRating: r.implied, delta: r.delta, pointsWithInput: r.coverage, lists: r.lists,
        detectedIndustry: r.industry, categoryTotals: r.categoryTotals,
        accession: r.entry.statements?.period?.accession ?? null, periodEnd: r.entry.statements?.period?.end ?? null,
        noStatements: r.entry.error ?? null
      }))
    }, 'calibration_results');
  }

  const modalRow = modal && rows.find((r) => r.ticker === modal);
  // The ratio breakdown: the same engine on the same snapshot statements as the server's score.
  const modalScored = useMemo(() => (modalRow?.entry.statements ? scoreStatements(modalRow.entry.statements) : null), [modalRow]);
  const fmtStats = (s) => (s.mae === null ? '—' : s.mae.toFixed(2));
  const share = (k) => (stats.n ? `${stats[k]} (${(stats[k] / stats.n * 100).toFixed(0)}%)` : '—');

  return (
    <>
      <div className="page-head">
        <div>
          <div><span className="pill pill-low">Internal</span></div>
          <h1>Test results</h1>
          <div className="meta">Calibration against external ratings, from the committed snapshot of SEC 10-K statements (recorded {SNAPSHOT.fetchedAt.slice(0, 10)}). This page makes no network calls.</div>
        </div>
        <div role="group" aria-label="Section" className="segmented">
          {[['calibration', 'Calibration'], ['benchmarks', 'Industry benchmarks'], ['access', 'Access requests']].map(([id, label]) => (
            <button key={id} type="button" aria-pressed={section === id} onClick={() => setSection(id)}>{label}</button>
          ))}
        </div>
      </div>

      <div className="notice notice-warn" role="note">
        <h2>Internal tool</h2>
        <p style={{ margin: 0 }}>Shown to {PRODUCT_NAME}'s admins only (and in development). The ratings come from {PRODUCT_NAME}'s server, never from the public app.</p>
      </div>

      {section === 'calibration' && (
        <>
          <section className="card" aria-labelledby="cal-h">
            <div className="card-head">
              <h2 id="cal-h">Calibration summary</h2>
              <button type="button" className="btn btn-quiet btn-small" onClick={onExport}>Export results (JSON)</button>
            </div>
            <div className="stats">
              <Stat label="MAE" value={fmtStats(stats)} unit="points" mid sub={`over ${stats.n} rated and scored of ${ratedTotal}`} />
              <Stat label="Within ±5" value={share('withinFive')} mid />
              <Stat label="Within ±10" value={share('withinTen')} mid />
              <Stat label={`MAE, ≥${COVERED_MIN} points covered`} value={fmtStats(covered)} unit="points" mid sub={`n ${covered.n}`} />
              <Stat label="With statements" value={`${servedCount}/${rows.length}`} mid />
            </div>
            <p className="small muted" style={{ margin: 0 }}>
              MAE and ±5/±10 are computed over rated companies with statements; unrated (exploratory) companies are scored but excluded.
              The second MAE keeps only rated companies with at least {COVERED_MIN} of 100 points backed by an input, so missing data does not hide the picture.
              Targets: MAE &lt; 5, &gt;70% within ±5, &gt;90% within ±10.
            </p>
          </section>

          <section className="card" aria-labelledby="cal-table-h">
            <h2 id="cal-table-h">Companies</h2>
            <div className="table-wrap">
              <table className="table admin-table">
                <thead>
                  <tr>
                    <th scope="col">Ticker</th><th scope="col">Company</th><th scope="col">External rating</th>
                    <th scope="col" className="num">Our score</th><th scope="col">Implied rating</th><th scope="col" className="num">Δ vs external (pts)</th>
                    <th scope="col" className="num">Points covered</th><th scope="col">10-K</th><th scope="col"><span className="sr-only">Actions</span></th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => {
                    const pd = r.entry.statements?.period;
                    // Ratings last checked more than 12 months ago are marked as old.
                    const old = r.ratedAsOf && Date.now() - Date.parse(r.ratedAsOf) > 365 * 24 * 3600 * 1000;
                    return (
                      <tr key={r.ticker}>
                        <th scope="row">{r.ticker}{r.formerTicker && <span className="cell-sub">formerly {r.formerTicker}</span>}</th>
                        <td>{displayName(r.name) || '—'}</td>
                        <td>{r.externalRating ? (
                          <span className={old ? 'muted' : undefined}>
                            {r.externalRating}
                            <span className="cell-sub">{r.ratingSource ? `${r.ratingSource} · ` : ''}{r.ratedAsOf || 'date unknown'}{old ? ' (over 12 months)' : ''}</span>
                          </span>
                        ) : <span className="muted">unrated</span>}</td>
                        <td className="num big-num">{r.total ?? '—'}</td>
                        <td>{r.implied ?? '—'}</td>
                        <td className="num">{r.delta === null ? <span className="muted">—</span>
                          : <span className={`pill pill-${deltaLevel(r.delta)}`}>{`${r.delta >= 0 ? '+' : ''}${r.delta}`}</span>}</td>
                        <td className="num">{r.coverage === null ? '—' : Math.round(r.coverage)}</td>
                        <td className="small">
                          {pd ? <>{pd.form} FY{pd.fiscalYear} to {pd.end}<span className="cell-sub mono">{pd.accession}</span></>
                            : <span className="pill pill-high" title={r.entry.error?.message}>no statements, no score ({r.entry.error?.code})</span>}
                          {r.entry.statements?.sources?.identity && <span className="cell-sub">{r.entry.statements.sources.identity.note}</span>}
                          {r.scoreError && <span className="cell-sub">Scoring error: {r.scoreError}</span>}
                        </td>
                        <td className="actions">
                          {r.entry.statements ? (
                            <button type="button" className="btn btn-quiet btn-small" onClick={() => setModal(r.ticker)}>
                              View ratios<span className="sr-only"> for {r.ticker}</span>
                            </button>
                          ) : <span className="small muted">No statements: no score</span>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      {section === 'benchmarks' && <BenchmarksReference />}
      {section === 'access' && <AccessRequests />}

      {modalRow && modalScored && (
        <Modal title={`${displayName(modalRow.name) || modalRow.ticker} (${modalRow.ticker}): ratio breakdown`} onClose={() => setModal(null)}>
          <p className="small muted" style={{ margin: 0 }}>
            SEC {modalRow.entry.statements.period.form} FY{modalRow.entry.statements.period.fiscalYear}, accession {modalRow.entry.statements.period.accession} (snapshot recorded {SNAPSHOT.fetchedAt.slice(0, 10)})
          </p>
          <ScoreBreakdown result={{
            ticker: modalRow.ticker, company: displayName(modalRow.name) || modalRow.ticker, score: modalScored.score,
            industry: modalScored.industry, expectedRating: modalRow.externalRating || '', expectedScore: modalRow.expected,
            impliedRating: modalRow.implied, data: modalScored.data
          }} />
          <div>
            <button type="button" className="btn" onClick={() => { onOpenInScore(modalRow.ticker, modalRow.entry.statements); setModal(null); }}>
              Open in Score page (try adjustments)
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}

// Beta access requests from the sign-in page (owner, 2026-10-19, item 5): admins only (GET /api/admin?view=access-requests)
function AccessRequests() {
  const [rows, setRows] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => { accessRequests().then(setRows, setError); }, []);
  if (error) return <div className="notice notice-error" role="alert"><p style={{ margin: 0 }}>{error.message}</p></div>;
  if (!rows) return <p className="muted">Loading the access requests…</p>;
  return (
    <section className="card" aria-labelledby="access-h">
      <div className="card-head"><h2 id="access-h">Access requests</h2><span className="small muted">From the sign-in page, newest first. Reply by email; invite with scripts/file-admin.mjs.</span></div>
      {rows.length === 0 ? <p className="muted" style={{ margin: 0 }}>No requests yet.</p> : (
        <div className="table-wrap" tabIndex={0} role="region" aria-label="Access requests, scrollable">
          <table className="table table-stack">
            <thead><tr><th scope="col">Received</th><th scope="col">Email</th><th scope="col">Company</th><th scope="col">Note</th></tr></thead>
            <tbody>{rows.map((r) => (
              <tr key={r.id}><td data-label="Received">{new Date(r.created_at).toLocaleString()}</td><td data-label="Email">{r.email}</td><td data-label="Company">{r.company}</td><td data-label="Note">{r.note || '—'}</td></tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </section>
  );
}
