// Data sources tab: the connector in use, the filing, the exceptions and rules applied to it, and every ratio's
// inputs with where each came from (the engine's per-ratio sources, shown in full rather than on hover).
import { scoredUnderText } from '../../lib/rulesDate.js';
import { formatRatio, ratioLabel, ratioValueText } from '../../lib/ratioFormat.js';
import { ASSESSMENT, pointsAssessed } from '../../lib/assessment.js';
import { categoriesOf, bandSourceTag, bandSourceText, STATE_LABEL, INPUT_STATE_TEXT, stateHelp, APPROX_OI_WARNING, bandPlace, fmtMoney, fmtPts, scaleBandLabel, sourceText, COVERAGE_OCF_NOTE, coverageBreakdown } from '../../lib/scoreView.js';
import { LINE_LABELS, appliedToFiling, readableStamp } from '../../lib/statementLines.js';
import { FilingFacts } from './StatementsTab.jsx';
import { leaseNotFiled } from '../../lib/debtSentence.js';
import { LEASE_NOT_FILED_TEXT, CASH_COVERS_DEBT_TEXT } from '../../content/about.js';
import { requestState } from '../../lib/fileContract.js';
import { setDebtPrefill } from '../../lib/prefill.js';
import { href, navigate } from '../../lib/router.js';
import { usePublicView } from '../../lib/publicView.js';

// the note on debt to EBITDA and FCF to debt where operating leases count but none is filed (owner, 2026-10-25); its link
// opens the Adjustments tab with an operating-lease entry prefilled (from: 'lease', no amount)
function LeaseNote({ file, kind }) {
  // the public score (owner, 2026-11-08): the note without the link; adding leases needs an account
  if (usePublicView()) return <span className="small muted" style={{ display: 'block', fontWeight: 'normal' }}>{LEASE_NOT_FILED_TEXT.before}{LEASE_NOT_FILED_TEXT.link}{kind === 'unless' ? LEASE_NOT_FILED_TEXT.unless : LEASE_NOT_FILED_TEXT.after}</span>;
  const to = `/file/${file.file_id}/adjustments`;
  const open = (e) => { e.preventDefault(); setDebtPrefill(file.file_id, { type: 'supplierFinance', sitsIn: 'other', amount: null, due: null, from: 'lease' }); navigate(to); };
  return <span className="small muted" style={{ display: 'block', fontWeight: 'normal' }}>{LEASE_NOT_FILED_TEXT.before}<a href={href(to)} onClick={open}>{LEASE_NOT_FILED_TEXT.link}</a>{kind === 'unless' ? LEASE_NOT_FILED_TEXT.unless : LEASE_NOT_FILED_TEXT.after}</span>;
}

const fieldLabel = (path) => {
  // revision 114: the previous fiscal year's lines, from its own 10-K (history[0].payables)
  const h = /^history\[\d+\]\.(\w+)$/.exec(path);
  if (h) { const key = { payables: 'accountPayables', receivables: 'netReceivables' }[h[1]] ?? h[1]; const label = Object.values(LINE_LABELS).map((sec) => sec[key]).find(Boolean); if (label) return `${label}, previous fiscal year`; }
  const [s, k] = path.split('.');
  return LINE_LABELS[s]?.[k] || (path === 'balance.undrawnCommittedFacilities' ? 'Undrawn committed credit lines' : path === 'balance.airTrafficLiability' ? 'Air traffic liability' : path);
};
// Engine notes name statement lines by their field keys ("operatingIncome approximate: ..."); the page shows the line
// labels instead, and starts the note with a capital (ui-final-touches item 15).
const LABEL_BY_KEY = Object.fromEntries(Object.values(LINE_LABELS).flatMap((sec) => Object.entries(sec)));
export const readableNote = (note) => {
  const s = readableStamp(String(note)).replace(/\b[a-z]+[A-Z][A-Za-z]*\b/g, (k) => (LABEL_BY_KEY[k] ? LABEL_BY_KEY[k].toLowerCase() : k));
  return s.charAt(0).toUpperCase() + s.slice(1);
};
const CONNECTOR_ORIGIN = { sec: 'fetched from SEC EDGAR for this score', cache: 'from this browser\'s statements cache (under 24 hours old)', 'cache (stale)': 'from an older cached copy: SEC was busy or unreachable', provided: 'from the calibration snapshot', fmp: 'fetched from FMP for this score' };

// The 12-month coverage, sources and uses spelled out (coverageBreakdown: the engine's parts, adding up to its totals).
function CoverageParts({ fin }) {
  const k = coverageBreakdown(fin);
  if (!k) return null;
  return (
    <details className="coverage-parts">
      <summary>How the 12-month coverage is computed</summary>
      <ul className="small">
        <li>{k.sourcesText}</li>
        <li>{k.usesText}</li>
        <li>{k.coverageText}</li>
        <li>{COVERAGE_OCF_NOTE}</li>
      </ul>
    </details>
  );
}

function InputsCell({ r }) {
  return (
    <td className="small inputs-cell" data-label="Sources">
      {(r.inputs || []).map((i) => (
        <div key={i.field}><span className="muted">{fieldLabel(i.field)}:</span> {sourceText(i.field, i.source)}</div>
      ))}
    </td>
  );
}

function StateText({ r }) {
  return (
    <td className="small" data-label="Input state">
      <span className={`state state-${String(r.state).replace(/[^a-z]+/g, '-')}`} title={stateHelp(r.state) ?? undefined}>{STATE_LABEL[r.state] ?? r.state}</span>
      {/* approximate: the warning once here; the stamp is in the inputs cell (item 16) */}
      {r.state === 'derivable (approximate)' ? <div className="muted">{APPROX_OI_WARNING}</div> : r.note && <div className="muted">{readableNote(r.note)}</div>}
    </td>
  );
}

// Information rows, no points: the cash conversion cycle (revision 20, with its DSO / DIO / DPO) and receivable days
// (revision 18), net debt / EBITDA and the two turnovers (revision 21). A file scored before a ratio left the score has
// it as a scored row instead.
const infoRows = (score) => [['cashConversionCycle', 'cashConversionCycle'], ['receivableDays', 'dso'], ['netDebtToEBITDA', 'netDebtToEBITDA'], ['assetTurnover', 'assetTurnover'], ['inventoryTurnover', 'inventoryTurnover'], ['cashNetOfAirTrafficLiability', null], ['roe', null], ['operatingMargin', null], ['workingCapitalToAssets', null]]   // revision 115: ROE, operating margin and WC / assets as information
  .filter(([k]) => score.information?.[k]).map(([k, dataKey]) => [k, score.information[k], dataKey]);
function ComponentDays({ c }) {
  return <span className="small muted" style={{ display: 'block' }}>{['dso', 'dio', 'dpo'].map((k) => `${ratioLabel(k)} ${formatRatio(k, c[k]?.value)}${c[k]?.state && c[k].state !== 'ok' ? ` (${STATE_LABEL[c[k].state] || c[k].state})` : ''}`).join(' · ')}</span>;
}

export default function DataSourcesTab({ file, fin, score, shown }) {
  // the additional-debt entries behind the score shown (the Filed score has none)
  const debtEntries = shown === 'filed' ? [] : (file.proposals || []).filter((p) => p.input === 'additional' && requestState(p) === 'accepted').flatMap((p) => p.items || []);
  const sec = file.statementSource === 'SEC';
  const applied = fin ? appliedToFiling(fin) : [];
  return (
    <div className="sources-tab">
      <div className="two-col">
        <section className="card" aria-labelledby="conn-h">
          <div className="card-head"><h2 id="conn-h">Connector in use</h2></div>
          <p style={{ margin: 0 }}><strong>{sec ? 'SEC EDGAR' : 'FMP connector'}</strong>{sec ? ' (the default; no key)' : ' (optional; your FMP key)'}</p>
          <p className="small muted" style={{ margin: 0 }}>Statements {CONNECTOR_ORIGIN[file.dataSource] || file.dataSource || ''}.</p>
          {fin && <FilingFacts file={file} fin={fin} />}
          <p className="small muted" style={{ margin: 0 }}>{scoredUnderText(file.scoringRevision)}</p>
        </section>
        <section className="card" aria-labelledby="exc-h">
          <div className="card-head"><h2 id="exc-h">Exceptions and rules applied</h2><span className="small">Reviewed records and source rules for this filing</span></div>
          {applied.length === 0 ? <p className="muted" style={{ margin: 0 }}>None: every line is read from its standard tag.</p> : (
            <ul className="applied-list">
              {applied.map((a, i) => (<li key={i}><span className="small muted">{a.kind}</span><span>{a.text}</span><span className="small muted">{a.detail}</span></li>))}
            </ul>
          )}
        </section>
      </div>

      <section className="card" aria-labelledby="ratio-src-h">
        <div className="card-head"><h2 id="ratio-src-h">Inputs per ratio</h2><span className="small">{shown === 'signed' ? 'Signed score: inputs an accepted change moved say so' : shown === 'adjusted' ? 'Adjusted score (not signed): inputs an accepted change moved say so' : 'Filed score'}</span></div>
        <div className="table-wrap" tabIndex={0} role="region" aria-label="Inputs per ratio table, scrollable">
          <table className="table sources-table table-stack">
            <thead><tr><th scope="col">Ratio</th><th scope="col" className="num">Value</th><th scope="col">Benchmark</th><th scope="col" className="num">Points{pointsAssessed(score.bandSubsector) && <span className="small muted" style={{ display: 'block', fontWeight: 400 }}>{ASSESSMENT}</span>}</th><th scope="col">Input state</th><th scope="col">Inputs and their sources</th></tr></thead>
            {categoriesOf(score).map((cat) => (
              <tbody key={cat.key}>
                <tr className="group-row"><th scope="rowgroup" colSpan={6}>{cat.engineLabel} <span className="muted small">{fmtPts(score.categories[cat.key].cappedPoints)} of {fmtPts(score.categories[cat.key].maxPoints)}</span></th></tr>
                {cat.key === 'scale' && (
                  <tr>
                    <th scope="row">Revenue (latest fiscal year)</th>
                    <td className="num" data-label="Value">{score.scale.missing ? '—' : fmtMoney(score.scale.value)}</td>
                    <td data-label="Benchmark">{scaleBandLabel(score.scale)}</td>
                    <td className="num" data-label="Points">{fmtPts(score.scale.score)} of {score.scale.maxPoints}</td>
                    <StateText r={{ state: score.scale.missing ? 'missing' : 'ok' }} />
                    <InputsCell r={score.scale} />
                  </tr>
                )}
                {cat.ratios.map((k) => {
                  const r = score.scores[k];
                  if (!r) return null;
                  return (
                    <tr key={k}>
                      <th scope="row">{ratioLabel(k)}{k === 'liquidityCoverage' && fin && shown === 'filed' && <CoverageParts fin={fin} />}{leaseNotFiled(score, fin, k, debtEntries) && <LeaseNote file={file} kind={leaseNotFiled(score, fin, k, debtEntries)} />}</th>
                      <td className="num" data-label="Value">{ratioValueText(k, r)}</td>
                      {/* revision 113: the rule "At a loss: cash covers debt" has no bands (a share of the points); a ratio whose points it scores says where they went */}
                      <td data-label="Benchmark">{k === 'cashCoversDebt' ? r.note : r.movedTo ? r.note : k === 'debtToTangibleNetWorth' && r.value == null && r.note ? 'not meaningful: tangible net worth is 0 or below' : <>{bandPlace(k, r)}{bandSourceTag(score.bandSource, k, score.detectedIndustry, score.bandSubsector, score.bandScope, score.sizeBand) && <span className="small muted"> ({bandSourceTag(score.bandSource, k, score.detectedIndustry, score.bandSubsector, score.bandScope, score.sizeBand)})</span>}</>}</td>
                      <td className="num" data-label="Points">{r.state === 'not applicable' ? 'n/a, reweighted' : r.movedTo ? CASH_COVERS_DEBT_TEXT.moved : `${fmtPts(r.score)} of ${fmtPts(r.maxPoints)}`}</td>
                      <StateText r={r} />
                      <InputsCell r={r} />
                    </tr>
                  );
                })}
              </tbody>
            ))}
            {infoRows(score).length > 0 && (
              <tbody>
                <tr className="group-row"><th scope="rowgroup" colSpan={6}>Information only, no points</th></tr>
                {infoRows(score).map(([k, r, dataKey]) => (
                  <tr key={k}>
                    <th scope="row">{ratioLabel(k)}{r.components && <ComponentDays c={r.components} />}</th>
                    <td className="num" data-label="Value">{ratioValueText(k, r)}</td>
                    <td data-label="Benchmark">{typeof r.share === 'number' ? <>{bandPlace(k, { score: r.share, maxPoints: 1, state: 'ok' })} <span className="small muted">({bandSourceTag(score.bandSource, dataKey)})</span></> : 'not scored'}</td>
                    <td className="num" data-label="Points">no points</td>
                    <StateText r={r} />
                    <InputsCell r={r} />
                  </tr>
                ))}
              </tbody>
            )}
          </table>
        </div>
        {/* owner, 2026-10-23: what each input state means and how its points were treated */}
        <dl className="state-legend small" aria-label="Input states">
          {Object.entries(INPUT_STATE_TEXT).map(([k, [label, text]]) => <div key={k}><dt><span className={`state state-${k.replace(/[^a-z]+/g, '-')}`}>{label}</span></dt><dd className="muted">{text}</dd></div>)}
        </dl>
        {bandSourceText(score.bandSource) && <p className="small muted" style={{ margin: 0 }}>{bandSourceText(score.bandSource)}.</p>}
        <p className="small muted" style={{ margin: 0 }}>
          "filing (annual)" is a line of the latest annual statements; a stamp says when a line was derived, approximate, read under a
          reviewed exception, or changed by a signed correction or restatement.
        </p>
      </section>
    </div>
  );
}
