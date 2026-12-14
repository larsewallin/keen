// The Signals panel (build step 2 of the V1 plan; docs/signals-panel-plan-2026-10.md): SEC filings as dated facts, each
// with a link to the filing. A level (high / medium / low) only for signals measured on the look-back
// (docs/signals-step0-2026-10.md), and only within the 12 months before the scoring date; older filings are history.
// No signal changes the score. Flags already on the Flags list (going concern, negative equity, the distress cap) are
// referenced here, not repeated.
import { SIGNAL_ROWS, filingUrl, MATERIAL_WEAKNESS } from '../../../statements/signals.js';
import { PRODUCT_NAME } from '../../content/product.js';

const pct = (x) => `${(x * 100).toFixed(1)}%`;
const cap = (s) => s[0].toUpperCase() + s.slice(1);
const rateText = (row) => `In ${PRODUCT_NAME}'s look-back over the 10-Ks of 2015 to 2025, companies with one in the 12 months up to the 10-K had a bankruptcy, default or distressed exchange within the next 12 months in ${pct(row.rate.with)} of cases, against ${pct(row.rate.without)} without. Not part of the score.`;

function FilingLinks({ filings }) {
  return filings.map((f, i) => (
    <span key={f.accession}>{i ? ', ' : ''}<a href={f.url} target="_blank" rel="noreferrer" style={{ whiteSpace: 'nowrap' }}>{f.form} filed {f.filed}</a>{f.text ? ` (${f.text})` : ''}</span>
  ));
}

function SignalRow({ row, window }) {
  const found = row.inWindow.length > 0;
  const level = found ? row.level : null;
  return (
    <li className="flag">
      <div className="flag-text">
        <span className="flag-title">{row.label}</span>
        <span className="small muted">
          {found ? <FilingLinks filings={row.inWindow} /> : `None in the 12 months to ${window.to}`} · {row.source}
        </span>
        {row.notCounted?.length > 0 && (
          <span className="small muted">Not counted: <FilingLinks filings={row.notCounted} /></span>
        )}
        {row.history.length > 0 && (
          <span className="small muted">Earlier (history, no level): <FilingLinks filings={row.history} />{row.olderNotShown ? ` and ${row.olderNotShown} more` : ''}</span>
        )}
        {level && row.rate && (
          <details className="small muted"><summary className="sig-sum">Why {level}</summary>{rateText(row)}</details>
        )}
      </div>
      {level ? <span className={`pill pill-${level}`} title={row.rate ? rateText(row) : undefined}>{cap(level)}</span>
        : found ? <span className="pill" title="Shown as a fact: not measured, or no level on the look-back">Fact</span> : null}
    </li>
  );
}

export default function SignalsPanel({ signals, goingConcern, materialWeakness, flags = [] }) {
  if (!signals?.rows) {
    return (
      <section className="card" aria-labelledby="sig-h">
        <div className="card-head"><h2 id="sig-h">Signals from SEC filings</h2></div>
        <p className="muted" style={{ margin: 0 }}>Not available for this score: signals are read when the statements are fetched from SEC. Score the company again to see them.</p>
      </section>
    );
  }
  const byKey = Object.fromEntries(signals.rows.map((r) => [r.key, r]));
  const order = SIGNAL_ROWS.map((r) => r.key).filter((k) => byKey[k]);
  const referenced = flags.filter((f) => ['Negative equity', 'Distress cap'].includes(f.rule));
  const mw = materialWeakness;
  // Owner's review of 2026-10-17: signals found are shown; the rows with nothing found (history may exist) fold into one
  // line, "No signals in the last 12 months (N checked)", that expands. The order of the rows is kept in both lists.
  const gcRow = (
    <li className="flag" key="gc">
      <div className="flag-text">
        <span className="flag-title">Going-concern doubt</span>
        <span className="small muted">{goingConcern?.stated ? 'Stated in the 10-K: shown on the Flags list (high).' : goingConcern?.checked ? 'None stated in the 10-K.' : 'The 10-K document was not read.'}</span>
      </div>
    </li>
  );
  const items = [];
  order.forEach((k, i) => {
    items.push({ found: byKey[k].inWindow.length > 0, el: <SignalRow key={k} row={byKey[k]} window={signals.window} /> });
    if (i === 0) items.push({ found: !!goingConcern?.stated, el: gcRow });
    if (k === 'nonReliance' && mw) items.push({ found: !!mw.reported, el: <MaterialWeaknessRow key="mw" mw={mw} window={signals.window} cik={signals.cik} /> });
  });
  const found = items.filter((x) => x.found).map((x) => x.el);
  const quiet = items.filter((x) => !x.found).map((x) => x.el);
  return (
    <section className="card" aria-labelledby="sig-h">
      <div className="card-head"><h2 id="sig-h">Signals from SEC filings</h2><span className="small">Dated facts; none changes the score</span></div>
      <p className="small muted" style={{ margin: 0 }}>
        Levels apply to filings in the 12 months to {signals.window.to}, the window {PRODUCT_NAME} measured them on; earlier filings are listed as history with no level.
        {!signals.coversWindow && ` SEC's recent-filings list for this company reaches back only to ${signals.coverageFrom}.`}
      </p>
      {found.length > 0 && <ul className="flag-list">{found}</ul>}
      {quiet.length > 0 && (
        <details className="signals-quiet">
          <summary className="small sig-sum">{found.length ? 'No other signals' : 'No signals'} in the last 12 months ({quiet.length} checked)</summary>
          <ul className="flag-list">{quiet}</ul>
        </details>
      )}
      {referenced.length > 0 && (
        <p className="small muted" style={{ margin: 0 }}>Also on the Flags list for this file: {referenced.map((f) => f.title).join('; ')}.</p>
      )}
      <p className="small muted" style={{ margin: 0 }}>Not connected yet: news (a connector, coming). Not available: market signals, liens and judgments, covenant data.</p>
    </section>
  );
}

// The 10-K's material weakness, after the non-reliance row.
function MaterialWeaknessRow({ window, mw, cik }) {
  // a level only when the 10-K reporting it was filed within the window (a record without the date: within, it is the
  // 10-K the score reads)
  const mwLevel = mw?.reported && (!mw.filed || mw.filed > window.from) ? MATERIAL_WEAKNESS.level : null;
  return (
    <li className="flag">
      <div className="flag-text">
        <span className="flag-title">Material weakness in internal control</span>
        <span className="small muted">{mw.reported ? <>Reported in the 10-K{mw.document && cik ? <> (<a href={filingUrl(cik, mw.accession, mw.document)} target="_blank" rel="noreferrer">10-K</a>)</> : ''}: "{mw.sentence}"</> : mw.checked ? 'None reported in the 10-K.' : 'The 10-K document was not read.'} · 10-K Item 9A</span>
        {mwLevel && <details className="small muted"><summary className="sig-sum">Why {mwLevel}</summary>{rateText(MATERIAL_WEAKNESS)}</details>}
      </div>
      {mwLevel ? <span className={`pill pill-${mwLevel}`} title={rateText(MATERIAL_WEAKNESS)}>{cap(mwLevel)}</span>
        : mw.reported ? <span className="pill" title="Reported in a 10-K filed before the 12-month window: history, no level">Fact</span> : null}
    </li>
  );
}
