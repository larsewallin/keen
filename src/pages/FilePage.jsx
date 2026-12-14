// A company file: header (name, filing, Filed / Adjusted / Signed), tabs Score / Statements / Adjustments / Data sources.
// Everything is read through the file contract; the page never calls the engine directly.
// publicTicker (owner, 2026-11-08): the public score, a signed-out visitor's read-only view of a file opened in this
// browser's in-memory store (src/lib/publicScore.js): Score, Statements and Data sources only, no feedback, every
// feature that writes replaced by the sign-up line (src/lib/publicView.js).
import { useEffect, useMemo, useRef, useState } from 'react';
import { getFile, getFinancials, signedScoreStatus, periodStatus, requestState, adjustedScore, changedSinceSigned, newRequestsSinceSigned, approvalStatus } from '../lib/fileContract.js';
import { FILE_TABS, href, navigate } from '../lib/router.js';
import { Footer, Notice } from '../components/ui.jsx';
import { loadFile, remote } from '../lib/backend.js';
import { periodAgeLabel } from '../lib/files.js';
import ScoreTab from './file/ScoreTab.jsx';
import StatementsTab from './file/StatementsTab.jsx';
import DataSourcesTab from './file/DataSourcesTab.jsx';
import AdjustmentsTab from './file/adjustments/AdjustmentsTab.jsx';
import './file/file.css';
import { displayName } from '../lib/companyName.js';
import { PublicView, PUBLIC_TABS, tabPath } from '../lib/publicView.js';
import { PUBLIC } from '../content/public.js';
import { FeedbackButton, FeedbackPanel } from './file/Feedback.jsx';

const TAB_LABELS = { score: 'Score', statements: 'Statements', adjustments: 'Adjustments', sources: 'Data sources' };

function load(id) {
  try { return { file: getFile(id) }; } catch (e) { return { error: e }; }
}

export function fileMeta(file, fin) {
  const d = file.display || {};
  const name = displayName(fin?.profile?.companyName || d.companyName) || file.ticker;
  // Keen's sub-sector by name (owner, 2026-10-23), else the stored industry label for statements without one
  const industry = fin?.profile?.subsector?.name || d.subsector || fin?.profile?.industry || d.industry || file.baseScore?.detectedIndustry || '';
  const pd = fin?.period;
  const upload = file.statementSource === 'upload';
  const filing = file.statementSource === 'SEC'
    ? [pd?.form || d.form || '10-K', (pd?.fiscalYear || d.fiscalYear) && `for FY${pd?.fiscalYear || d.fiscalYear}`, pd?.filed && `filed ${pd.filed}`].filter(Boolean).join(' ')
    : upload ? [`Uploaded statements, fiscal year ended ${pd?.end || d.periodEnd}`, fin?.upload?.basis && `(${fin.upload.basis})`].filter(Boolean).join(' ')
      : 'FMP statements';
  // an upload: Excel template, by whom and when (docs/ws3-upload-step0-2026-10.md section 6); beta on private companies
  const source = file.statementSource === 'SEC' ? 'Source: SEC EDGAR'
    : upload ? `Source: Excel template${file.upload?.templateVersion ? ` (${file.upload.templateVersion})` : ''}, uploaded by ${file.upload?.by ?? 'the user'}${file.upload?.uploadedAt ? ` on ${String(file.upload.uploadedAt).slice(0, 10)}` : ''}; beta, not yet validated on private-company outcomes`
      : 'Source: FMP connector';
  const periodEnd = file.statementSource === 'SEC' || upload ? (pd?.end || d.periodEnd) : (fin?.sources?.statements?.date || d.periodEnd);
  return { name, industry, filing, source, age: periodAgeLabel(periodEnd) };
}

// a date (2025-12-31) never breaks at its hyphens on a narrow screen (owner's phone check, 2026-10-24)
const keepDatesWhole = (text) => text.split(/(\d{4}-\d{2}-\d{2})/).map((part, i) => (i % 2 ? <span key={i} style={{ whiteSpace: 'nowrap' }}>{part}</span> : part));

export default function FilePage({ id, tab, publicTicker = null }) {
  const pub = useMemo(() => (publicTicker ? { ticker: publicTicker } : null), [publicTicker]);
  const tabs = pub ? PUBLIC_TABS : FILE_TABS;
  const [{ file, error }, setLoaded] = useState(() => (remote && !pub ? {} : load(id)));
  const [fin, setFin] = useState(null);
  const [finError, setFinError] = useState(null);
  const [type, setType] = useState('filed');
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const tabRefs = useRef({});
  // Phone: the tab row scrolls sideways; fade its right edge while tabs are hidden there, and keep the open tab in view
  // (ui-final-touches item 8). Horizontal only, so the page never jumps.
  const tabList = useRef(null);
  const [moreRight, setMoreRight] = useState(false);
  useEffect(() => {
    const el = tabList.current;
    if (!el) return undefined;
    const sel = tabRefs.current[tab];
    if (sel && (sel.offsetLeft + sel.offsetWidth > el.scrollLeft + el.clientWidth || sel.offsetLeft < el.scrollLeft)) el.scrollLeft = sel.offsetLeft - 16;
    const update = () => setMoreRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 1);
    update();
    el.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
    return () => { el.removeEventListener('scroll', update); window.removeEventListener('resize', update); };
  }, [file, tab]);

  useEffect(() => {   // re-read on tab change: Adjustments can change the record
    if (!remote || pub) { setLoaded(load(id)); return undefined; }
    let live = true;   // with accounts: the full record (with its statements) from the server, into the mirror
    loadFile(id).then((f) => { if (live) setLoaded({ file: f }); }, (e) => { if (live) setLoaded({ error: e }); });
    return () => { live = false; };
  }, [id, tab, pub]);
  useEffect(() => {
    if (!file) return;
    try { setFin(getFinancials(id)); setFinError(null); } catch (e) { setFin(null); setFinError(e); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, !!file]);

  if (!file && !error) return <p className="muted" role="status">Loading the score…</p>;
  if (error && pub) {
    return (
      <>
        <div className="page-head"><div><div className="crumbs"><a href={href('/')}>{PUBLIC.backHome}</a></div><h1>{pub.ticker}</h1></div></div>
        <Notice kind="info"><p style={{ margin: 0 }}>{PUBLIC.notOpen}</p><p style={{ margin: 0 }}><a href={href('/')}>{PUBLIC.backHome}</a></p></Notice>
      </>
    );
  }
  if (error) {
    return (
      <>
        <div className="page-head"><div><div className="crumbs"><a href={href('/files')}>Scored companies</a></div><h1>Score not found</h1></div></div>
        <Notice kind="info">
          <p style={{ margin: 0 }}>{remote ? `This score is not in your account, or it was deleted. ${error?.message ?? ''}` : 'This score is not in this browser. Scores are stored in the browser that opened them; this one may have been deleted, dropped as one of the oldest past 100 scores, or opened in another browser.'}</p>
          <p style={{ margin: 0 }}><a href={href('/files')}>Scored companies</a> · <a href={href('/score')}>Score a company</a></p>
        </Notice>
      </>
    );
  }

  const status = signedScoreStatus(file);
  const signedAvailable = !!file.signedScore && !status?.stale;
  const adjusted = (() => { try { return fin ? adjustedScore(id) : null; } catch { return null; } })();
  const changed = changedSinceSigned(file);
  // Adjusted is offered when accepted adjustments are not (all) signed: no signature yet, or decisions since it.
  const adjustedAvailable = !!adjusted && (!file.signedScore || changed || !!status?.stale);
  const options = ['filed', ...(adjustedAvailable ? ['adjusted'] : []), ...(signedAvailable ? ['signed'] : [])];
  const shown = options.includes(type) ? type : 'filed';
  // a Signed score awaiting a second approval is shown at its headline, the highest score that needs none (step 5)
  const approval = approvalStatus(file);
  const pending = approval && approval.state !== 'approved';
  const scores = { filed: file.baseScore, adjusted: adjusted?.score, signed: pending ? { ...file.signedScore.score, total: approval.headline } : file.signedScore?.score };
  const LABEL = { filed: 'Filed', adjusted: 'Adjusted', signed: pending ? 'Signed, not approved' : 'Signed' };
  const meta = fileMeta(file, fin);
  const period = (() => { try { return periodStatus(id); } catch { return null; } })();
  const newer = period?.supersededBy;
  const openCount = (file.proposals || []).filter((p) => requestState(p) === 'requested').length;

  function onTabKey(e) {
    const i = tabs.indexOf(tab);
    const next = { ArrowRight: (i + 1) % tabs.length, ArrowLeft: (i + tabs.length - 1) % tabs.length, Home: 0, End: tabs.length - 1 }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    navigate(tabPath(file, tabs[next], pub));
    requestAnimationFrame(() => tabRefs.current[tabs[next]]?.focus());
  }

  return (
    <PublicView.Provider value={pub}>
      <div className="page-head file-head">
        <div>
          {pub ? <a className="back-link" href={href('/')}><span aria-hidden="true">← </span>{PUBLIC.backHome}</a>
            : <a className="back-link" href={href('/files')}><span aria-hidden="true">← </span>Scored companies</a>}
          <h1>{meta.name}</h1>
          <div className="meta">{keepDatesWhole([meta.industry, file.ticker, meta.filing, meta.age, meta.source].filter(Boolean).join(' · '))}</div>
        </div>
        <div className="score-type-label">
          {options.length > 1 ? (
            <div role="group" aria-label="Score shown" className="segmented">
              {options.map((o) => <button key={o} type="button" aria-pressed={shown === o} onClick={() => setType(o)}>{LABEL[o]}</button>)}
            </div>
          ) : <span className="pill pill-filed">Filed score</span>}
          {openCount > 0 && <span className="small muted">{openCount} request{openCount === 1 ? '' : 's'} to decide</span>}
          {changed && <span className="small">Changed since signed</span>}
          {!changed && file.signedScore && newRequestsSinceSigned(file) > 0 && <span className="small">{newRequestsSinceSigned(file)} new request{newRequestsSinceSigned(file) === 1 ? '' : 's'} since signed</span>}
          {!pub && <FeedbackButton open={feedbackOpen} onToggle={() => setFeedbackOpen((x) => !x)} />}
        </div>
      </div>
      {pub && <p className="small muted public-note" style={{ margin: 0 }}>{PUBLIC.publicNote}</p>}
      {!pub && feedbackOpen && <FeedbackPanel file={file} onClose={() => setFeedbackOpen(false)} />}

      {newer && (
        <Notice kind="warn" title="An older filed period">
          <p style={{ margin: 0 }}>
            This file is about {file.display?.fiscalYear ? `FY${file.display.fiscalYear}` : 'an earlier period'} ({periodAgeLabel(period.periodEnd)}).
            {' '}A newer 10-K is open in this browser: {newer.fiscalYear ? `FY${newer.fiscalYear}` : 'a later period'} ({periodAgeLabel(newer.periodEnd)}), Filed score {newer.filedTotal}.
            {signedAvailable && <> Its Signed score is about that older period and is not the company's current score.</>}
          </p>
          <p style={{ margin: 0 }}><a className="standalone-link" href={href(`/file/${newer.file_id}`)}>Open the {newer.fiscalYear ? `FY${newer.fiscalYear}` : 'newer'} file</a></p>
        </Notice>
      )}

      <div role="tablist" aria-label="Company score" className={`tabs${moreRight ? ' more-right' : ''}`} ref={tabList} onKeyDown={onTabKey}>
        {tabs.map((t) => (
          <button key={t} ref={(el) => { tabRefs.current[t] = el; }} type="button" role="tab" id={`tab-${t}`} className="tab"
                  aria-selected={tab === t} aria-controls={`panel-${t}`} tabIndex={tab === t ? 0 : -1}
                  onClick={() => navigate(tabPath(file, t, pub))}>{TAB_LABELS[t]}</button>
        ))}
      </div>

      <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`} className="tabpanel" tabIndex={0}>
        {finError && tab !== 'adjustments' && (
          <Notice kind="warn" title="The statements behind this score are not available">
            <p style={{ margin: 0 }}>{finError.message}</p>
          </Notice>
        )}
        {tab === 'score' && <ScoreTab file={file} fin={fin} shown={shown} score={scores[shown]} adjusted={adjusted} status={status} onRecomputed={() => setLoaded(load(id))} />}
        {tab === 'statements' && <StatementsTab file={file} fin={fin} score={file.baseScore} />}
        {tab === 'adjustments' && !pub && fin && <AdjustmentsTab file={file} fin={fin} onChange={(f) => setLoaded({ file: f })} />}
        {tab === 'adjustments' && finError && <Notice kind="warn" title="Adjustments need the statements"><p style={{ margin: 0 }}>{finError.message}</p></Notice>}
        {tab === 'sources' && <DataSourcesTab file={file} fin={fin} shown={shown} score={scores[shown]} />}
      </div>
      <Footer />
    </PublicView.Provider>
  );
}
