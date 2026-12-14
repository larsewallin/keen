// Statements tab: the canonical annual statements the score is computed from, each line with its source stamp.
import { APPROX_OI_WARNING, approxOperatingIncomePoints, approxPointsText } from '../../lib/scoreView.js';
import { KIND_LABEL, LINE_LABELS, sentence, STATEMENT_ORDER, STATEMENT_TITLES, edgarFilingUrl, lineInfo, linesOf, blankLineText } from '../../lib/statementLines.js';
import { Notice } from '../../components/ui.jsx';
import { PRODUCT_NAME } from '../../content/product.js';

const UPLOADER_TEXT = { company: 'The company itself', accountant: 'Its accountant', supplier: 'A supplier', insurer: 'An insurer or MGA', lender: 'A lender', other: 'Other' };
const SOURCE_TEXT = { company: 'The company', 'public-filing': 'A public filing', other: 'Other' };
// the source line (any-format step 0, section 3): who uploaded it, how they relate to the company, who confirmed it
const RELATION = { company: 'the company itself', accountant: "the company's accountant", supplier: 'a supplier of the company', insurer: 'an insurer or MGA of the company', lender: 'a lender to the company' };
export function documentSourceLine(upload) {
  if (upload?.kind !== 'document') return null;
  const u = upload.uploader || {};
  const rel = u.relationship === 'other' ? (u.other ? `${u.other} (as stated)` : null) : RELATION[u.relationship];
  const day = upload.uploadedAt ? String(upload.uploadedAt).slice(0, 10) : null;
  return `Uploaded by ${upload.by ?? 'a user'}${u.organisation ? ` (${u.organisation})` : ''}${rel ? `, ${rel}` : ''}${day ? `, on ${day}` : ''}; read by ${PRODUCT_NAME} from '${upload.name}'; confirmed by ${upload.confirmedBy ?? 'the uploader'}.`;
}

const m = (v) => (v == null ? '—' : (v / 1e6).toLocaleString('en-US', { maximumFractionDigits: 1 }));
const fmtTime = (iso) => (iso ? new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '—');

export function FilingFacts({ file, fin }) {
  const sec = file.statementSource === 'SEC';
  const pd = fin.period || {};
  const url = sec ? edgarFilingUrl(fin) : null;
  const facts = sec
    ? [['Source', 'SEC EDGAR (companyfacts)'], ['Form', pd.form], ['Fiscal year', pd.fiscalYear ? `FY${pd.fiscalYear}` : null], ['Period end', pd.end],
       ['Filed', pd.filed], ['Accession', pd.accession], ['Fetched', fmtTime(file.dataFetchedAt || fin.fetchedAt)]]
    : file.statementSource === 'upload' && file.upload?.kind === 'document'
      ? [['Source', `Document read by ${PRODUCT_NAME}`], ['Document', file.upload.removed ? `${file.upload.name} (removed on request, ${String(file.upload.removed.at).slice(0, 10)}; its hash and the figures confirmed from it are kept)` : file.upload.name], ['Period end', pd.end], ['Fiscal year', pd.fiscalYear ? `FY${pd.fiscalYear}` : null],
         ['Statement basis', fin.upload?.basis], ['Uploaded', `${fmtTime(file.upload.uploadedAt)}${file.upload.by ? ` by ${file.upload.by}` : ''}`],
         ['Uploader', UPLOADER_TEXT[file.upload.uploader?.relationship] ? `${UPLOADER_TEXT[file.upload.uploader.relationship]}${file.upload.uploader.other ? ` (${file.upload.uploader.other})` : ''}` : null],
         ['Document from', SOURCE_TEXT[file.upload.documentSource] ?? null], ['Confirmed', `${fmtTime(file.upload.confirmedAt)}${file.upload.confirmedBy ? ` by ${file.upload.confirmedBy}` : ''}`],
         ['Corrections', String(file.upload.corrections?.length ?? 0)], ['SHA-256', file.upload.sha256 ? `${file.upload.sha256.slice(0, 12)}…` : null]]
    : file.statementSource === 'upload'
      ? [['Source', `Excel template${file.upload?.templateVersion ? ` ${file.upload.templateVersion}` : ''}`], ['Workbook', file.upload?.name], ['Period end', pd.end],
         ['Fiscal year', pd.fiscalYear ? `FY${pd.fiscalYear}` : null], ['Statement basis', fin.upload?.basis], ['Uploaded', `${fmtTime(file.upload?.uploadedAt)}${file.upload?.by ? ` by ${file.upload.by}` : ''}`],
         ['SHA-256', file.upload?.sha256 ? `${file.upload.sha256.slice(0, 12)}…` : null]]
      : [['Source', 'FMP connector'], ['Statement date', fin.sources?.statements?.date], ['Fiscal year', fin.sources?.statements?.fiscalYear], ['Fetched', fmtTime(file.dataFetchedAt)]];
  return (
    <div className="facts">
      <dl className="facts-list">
        {facts.filter(([, v]) => v != null && v !== '').map(([k, v]) => (<div key={k} className={k === 'Accession' ? 'fact-id' : undefined}><dt>{k}</dt><dd className={k === 'Accession' ? 'mono' : undefined}>{v}</dd></div>))}
      </dl>
      {url && <a className="standalone-link" href={url} target="_blank" rel="noreferrer noopener">View the filing on SEC EDGAR<span className="sr-only"> (opens in a new tab)</span></a>}
      {fin.sources?.identity && <p className="small muted" style={{ margin: 0 }}>{sentence(fin.sources.identity.note)}.</p>}
      {file.upload?.kind === 'document' && <p className="small muted" style={{ margin: 0 }}>{documentSourceLine(file.upload)}</p>}
    </div>
  );
}

function Statement({ fin, section, sec, score }) {
  return (
    <section className="card" aria-labelledby={`st-${section}`}>
      <div className="card-head"><h2 id={`st-${section}`}>{STATEMENT_TITLES[section]}</h2><span className="small">USD millions</span></div>
      <div className="table-wrap" tabIndex={0} role="region" aria-label={`${STATEMENT_TITLES[section]}: lines, scrollable`}>
        <table className="table statement-table table-stack">
          <thead><tr><th scope="col">Line</th><th scope="col" className="num">Value</th><th scope="col">{sec ? 'Source in the 10-K' : 'Source'}</th></tr></thead>
          <tbody>
            {linesOf(section).map((key) => {
              const l = lineInfo(fin, section, key);
              return (
                <tr key={key} className={`line-${l.kind}`}>
                  <th scope="row">{LINE_LABELS[section][key]}{KIND_LABEL[l.kind] && <span className={`badge badge-${l.kind}`}>{KIND_LABEL[l.kind]}</span>}</th>
                  <td className="num" data-label="Value">{m(l.value)}</td>
                  <td className="small source-cell" data-label={sec ? 'Source in the 10-K' : 'Source'}>{l.kind === 'fmp' ? 'FMP statement field' : l.kind === 'absent' ? blankLineText(score, l.path, { sec }) : l.origin}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export default function StatementsTab({ file, fin, score }) {
  if (!fin) return null;
  const sec = file.statementSource === 'SEC';
  const approx = /^approximate:/.test(String(fin.sources?.fields?.['income.operatingIncome'] ?? ''));
  return (
    <div className="statements-tab">
      <section className="card" aria-labelledby="filing-h">
        <div className="card-head"><h2 id="filing-h">Filing</h2><span className="small">Annual statements only; the latest fiscal year</span></div>
        <FilingFacts file={file} fin={fin} />
      </section>
      {approx && <Notice kind="warn" title="Operating income is approximate"><p style={{ margin: 0 }}>The 10-K has no operating-income line: pre-tax income + interest expense is used, {APPROX_OI_WARNING}{approxPointsText(approxOperatingIncomePoints(score, fin))}.</p></Notice>}
      {STATEMENT_ORDER.map((s) => <Statement key={s} fin={fin} section={s} sec={sec} score={score} />)}
      <p className="small muted" style={{ margin: 0 }}>
        As filed. Lines a signed correction changed are shown on the Adjustments tab. A line marked "not read from the filing" was
        found neither under a standard tag nor on the printed statements; its source says what the Filed score did with the blank.
        It can be filled in with a signed correction.
      </p>
    </div>
  );
}
