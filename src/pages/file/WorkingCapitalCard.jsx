// The working-capital panel (owner, 2026-10-26; src/lib/workingCapital.js): receivable, inventory and payable days for up
// to three fiscal years against the sub-sector's peers. Information only, no points, no flag.
import { workingCapitalPanel, percentileText } from '../../lib/workingCapital.js';
import { STATE_LABEL } from '../../lib/scoreView.js';
import { WC_TEXT } from '../../content/about.js';
import { href } from '../../lib/router.js';

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const days = (x) => (isNum(x?.value) ? `${Math.round(x.value)}` : x?.state === 'not read' ? 'not read' : x?.state ? (x.note || STATE_LABEL[x.state] || x.state) : '–');
// the column heads: the latest year in full, the earlier years by date; on a phone each cell names its year by date
// (the stacked layout's label slot is narrow)
const yearDate = (end) => (end ? String(end).slice(0, 10) : 'Latest year');
const yearHead = (end, i) => (i === 0 && end ? `FY ending ${yearDate(end)}` : yearDate(end));

export default function WorkingCapitalCard({ fin, score }) {
  const p = workingCapitalPanel(fin, score);
  if (!p) return null;
  return (
    <section className="card" aria-labelledby="wc-h">
      <div className="card-head"><h2 id="wc-h">Working capital</h2><span className="small">{WC_TEXT.tag}</span></div>
      <div className="table-wrap" tabIndex={0} role="region" aria-label="Working capital table, scrollable">
        <table className="table table-stack">
          <thead>
            <tr>
              <th scope="col">Days</th>
              {p.years.map((y, i) => <th key={y || i} scope="col" className="num">{yearHead(y, i)}</th>)}
              <th scope="col" className="num">Peer median</th>
              <th scope="col">Latest year against peers</th>
            </tr>
          </thead>
          <tbody>
            {p.rows.map((r) => (
              <tr key={r.key}>
                <th scope="row">{r.name}</th>
                {r.values.map((v, i) => <td key={i} className="num" data-label={yearDate(p.years[i])}>{days(v)}</td>)}
                <td className="num" data-label="Peer median">{r.peer && isNum(r.values[0]?.value) ? Math.round(r.peer.median) : '–'}</td>
                <td data-label="Latest year against peers">{!isNum(r.values[0]?.value) ? '–' : r.peer ? `${percentileText(r.percentile)} of ${r.peer.n} companies (${r.peer.scope === 'sub-sector' ? 'sub-sector' : 'industry group'})` : WC_TEXT.noPeers}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {p.sentences.length > 0 && <ul className="small" style={{ margin: 0 }}>{p.sentences.map((s) => <li key={s}>{s}</li>)}</ul>}
      {p.readAgain && <p className="small" style={{ margin: 0 }}>{WC_TEXT.readAgain}</p>}
      {p.upload && p.years.length < 3 && <p className="small muted" style={{ margin: 0 }}>{WC_TEXT.upload}</p>}
      <p className="small muted" style={{ margin: 0 }}>{WC_TEXT.note} <a href={href('/docs/ratios')}>{WC_TEXT.link}</a></p>
    </section>
  );
}
