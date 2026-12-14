// Score tab: the score by category, flags, filed -> signed, and the financial summary (latest fiscal year).
import { bandsFor, DISTRESS_CAP, ebitdaOf, extraRatiosOf, SUBSECTORS } from '../../../scoring-engine/index.js';
import { debtSentence } from '../../lib/debtSentence.js';
import { approvalStatus, requestState, correctionDetail, periodStatus, changedSinceSigned, signatureOf, SCORING_REVISION, isUpload, entriesOnScore, governanceSettings } from '../../lib/fileContract.js';
import { recomputeSignedScore, openFile, remote } from '../../lib/backend.js';
import { namesNote } from '../../lib/namesNote.js';
import { periodAgeLabel, signedForLabel, signedLabel } from '../../lib/files.js';
import { flagsFor, flagCounts } from '../../lib/flags.js';
import { dataChecks } from '../../../statements/verify/runtime.js';
import { bandFor, bandPlace, fmtPts, fmtMultiplier, fmtMoney, APPROX_OI_WARNING, approxOperatingIncomePoints, approxPointsText, STATE_LABEL, benchmarksNote, subsectorNote, industryRiskName, COVERAGE_OCF_NOTE, INDUSTRY_DATA } from '../../lib/scoreView.js';
import { formatRatio, ratioLabel, ratioValueText } from '../../lib/ratioFormat.js';
import { href, navigate } from '../../lib/router.js';
import { setDebtPrefill } from '../../lib/prefill.js';
import { DISCLAIMER, CEILING_TEXT, POSITIVE_IMPACT, DEBT_VS_CASH_TEXT, CASH_COVERS_DEBT_TEXT, RULES_TEXT, LEVERAGE_TAIL_TEXT, DEFINED_ZERO_DEBT_TEXT } from '../../content/about.js';
import { fill, ABOUT_VALUES } from '../../content/aboutValues.js';
import { enterableImpactsOf } from '../../lib/positiveImpact.js';
import { Notice, Stat, ContactLine } from '../../components/ui.jsx';
import { usePublicView, tabPath } from '../../lib/publicView.js';
import { useState } from 'react';
import SignalsPanel from './SignalsPanel.jsx';
import WorkingCapitalCard from './WorkingCapitalCard.jsx';
import { highFlagsOf, flagFrequencyView } from '../../lib/flagFrequency.js';
import { PaymentFacts } from './PaymentExperience.jsx';
import { staleReason } from '../../lib/scoreView.js';
import { ASSESSMENT, anyAssessed, riskLabels } from '../../lib/assessment.js';
import { revisionStatus } from '../../lib/appVersion.js';
import { NewerScoreNotice } from '../../components/UpdateNotice.jsx';
import { scoredUnderText } from '../../lib/rulesDate.js';
import ScoreLabel from '../../components/ScoreLabel.jsx';
import SummaryCard from './SummaryCard.jsx';
import { ScoreHeadline, ScoreLimitsCard } from './ScoreHeadline.jsx';
import { coverageMonths } from '../../lib/scoreDrivers.js';
import { GOVERNANCE_RULES } from '../../lib/governance.js';

// Receivables was a category up to revision 17; a file scored then still shows it.
const CATEGORY_ROWS = [
  ['liquidity', 'Liquidity'], ['financialStrength', 'Financial strength'], ['receivables', 'Receivables'],
  ['profitability', 'Profitability'], ['scale', 'Scale'], ['stability', 'Stability']
];
const rowsOf = (score) => CATEGORY_ROWS.filter(([k]) => score.categories[k]);
const x = (v) => `${(Math.round(v * 10) / 10).toFixed(1)}x`;
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

// "good (1.5x–2.0x)" from the bucket's coverage bands; band words are ours: excellent, good, fair, poor.
function coverageBand(score) {
  const r = score.scores.liquidityCoverage;
  const b = bandsFor(score.detectedIndustry, score.sizeBand, score.bandSubsector, score.bandScope)?.liquidityCoverage;
  const band = bandFor('liquidityCoverage', r);
  if (!b || ['missing', 'n/a'].includes(band)) return band === 'missing' ? `Missing: ${r.note || 'an input is not in the filing'}` : 'Not applicable';
  const range = { excellent: `${x(b.excellent)} or more`, good: `${x(b.good)}–${x(b.excellent)}`, fair: `${x(b.fair)}–${x(b.good)}`, poor: `${x(b.poor)}–${x(b.fair)}` }[band] || `under ${x(b.poor)}`;
  // where the value sits, next to the points (owner, 2026-10-25): "good" alone named a zone that runs to all the points
  const place = bandPlace('liquidityCoverage', r);
  return <>{place[0].toUpperCase()}{place.slice(1)} ({range}, <a href={href(score.bandSubsector ? `/docs/industries/${score.bandSubsector}` : '/docs/industries')}>benchmarks</a>): <span style={{ whiteSpace: 'nowrap' }}>{fmtPts(r.score)} of {fmtPts(r.maxPoints)} points</span></>;
}

// a NEW ratio's value in its unit (work-order step 7, part A)
const newRatioText = (r) => (typeof r.value !== 'number' ? '–' : r.unit === '%' ? `${(r.value * 100).toFixed(1)}%` : r.unit === 'days' ? `${Math.round(r.value)} days` : r.unit === 'months' ? `${r.value.toFixed(1)} months` : `${r.value.toFixed(2)}x`);
function CategoryBars({ score, label, fin = null }) {
  const fx = score.ruleEffects || {};
  const catSum = rowsOf(score).reduce((s, [k]) => s + score.categories[k].cappedPoints, 0);
  const rd = score.information?.receivableDays;
  const ccc = score.information?.cashConversionCycle;   // revision 20: information, no points
  const atl = score.information?.cashNetOfAirTrafficLiability;   // airlines, information only
  const gx = score.information?.guaranteeExposure;   // a user entry: a fact with no level
  // work-order step 7, part A: the industry master's NEW ratios, information only; a NEW ratio the sub-sector scores (part B,
  // SUBSECTOR_EXTRA_RATIOS) is in the score, not under review
  const nr = Object.entries(score.newRatios || {}).filter(([k]) => !extraRatiosOf(score.pointsSubsector)[k]);
  const r21 = ['assetTurnover', 'inventoryTurnover', 'netDebtToEBITDA', 'roe', 'operatingMargin', 'workingCapitalToAssets'].filter((k) => score.information?.[k] && !score.information[k].scored).map((k) => [k, score.information[k]]);   // revision 21; revision 112: debt to tangible net worth where it is not scored
  return (
    <section className="card" aria-labelledby="cat-h">
      <div className="card-head"><h2 id="cat-h">Score by category</h2><span className="small">{label} score, points of max</span></div>
      <ul className="bars">
        {rowsOf(score).map(([k, name]) => {
          const c = score.categories[k];
          const share = c.maxPoints ? c.cappedPoints / c.maxPoints : 0;
          return (
            <li key={k} className="bar-row">
              <span>{name}</span>
              <span className="bar-track" role="img" aria-label={`${name}: ${fmtPts(c.cappedPoints)} of ${fmtPts(c.maxPoints)} points`}>
                <span className={`bar-fill${share < 0.65 ? ' low' : ''}`} style={{ width: `${Math.max(0, Math.min(1, share)) * 100}%` }} />
              </span>
              <span className="mono num">{fmtPts(c.cappedPoints)} / {fmtPts(c.maxPoints)}</span>
            </li>
          );
        })}
      </ul>
      {(fx.leverageTail || fx.debtVsCash || fx.cashCoversDebt || fx.definedZeroDebt?.limited || fx.approximateNotApplied?.some((c) => c.wouldLower) || fx.industryRisk || fx.cyclicality || fx.distressCap || fx.negativeEquityCap || fx.goingConcernCap || fx.ceilings?.lowered || fx.ceilings?.notChecked?.includes('history')) && (
        <ul className="rule-lines small">
          <li><span>Category points</span><span className="mono">{fmtPts(catSum)}</span></li>
          {/* revision 38: debt against cash at a loss; the ratios' points sit inside Financial strength */}
          {/* revision 113: at or near a loss, cash covering debt scores the two ratios' points in Liquidity (inside its maximum) */}
          {fx.cashCoversDebt && <li><span>{fill(fx.cashCoversDebt.debt > 0 ? CASH_COVERS_DEBT_TEXT.line : CASH_COVERS_DEBT_TEXT.lineNoDebt, { debt: fmtMoney(fx.cashCoversDebt.debt), cash: fmtMoney(fx.cashCoversDebt.cash) })}</span><span className="mono">{fmtPts(fx.cashCoversDebt.points)} of {fmtPts(fx.cashCoversDebt.maxPoints)} pts</span></li>}
          {fx.debtVsCash && <li><span>{fill(DEBT_VS_CASH_TEXT, { ...ABOUT_VALUES, debt: fmtMoney(fx.debtVsCash.debt), cash: fmtMoney(fx.debtVsCash.cash) })}</span><span className="mono">{Object.values(fx.debtVsCash.ratios).map((r) => fmtPts(r.after)).join(' + ')} pts</span></li>}
          {/* revision 45 (brief 2.12): defined-zero debt with interest, limited until confirmed; the confirmation itself */}
          {/* the confirmation itself is listed with the entries on the score (entriesOnScore), once */}
          {fx.definedZeroDebt?.limited && <li><span>{fill(DEFINED_ZERO_DEBT_TEXT.limited, { ...ABOUT_VALUES, interestPct: (fx.definedZeroDebt.interestShare * 100).toFixed(1) })}</span>
            <span className="mono">{Object.values(fx.definedZeroDebt.ratios).map((r) => fmtPts(r.after)).join(' + ')} pts</span></li>}
          {fx.leverageTail && <li><span>{LEVERAGE_TAIL_TEXT.line}{fx.leverageTail.reweight ? `, ${fill(LEVERAGE_TAIL_TEXT.scaled, { reweight: fx.leverageTail.reweight.toFixed(3) })}` : ''}</span><span className="mono">{fmtPts(fx.leverageTail.points)}</span></li>}
          {/* revision 33: the one industry adjustment; the methodology is named "industry risk benchmark", never by agency (#79) */}
          {fx.industryRisk && <li><span>Industry risk, {industryRiskName(fx.industryRisk, 'its industry', fin)}: ×{fmtMultiplier(fx.industryRisk.multiplier)} (industry risk level {fx.industryRisk.risk}, {riskLabels({ subsector: fx.industryRisk.subsector ?? fin?.profile?.subsector?.id, group: fx.industryRisk.group }).level}; the multiplier {riskLabels({ subsector: fx.industryRisk.subsector ?? fin?.profile?.subsector?.id, group: fx.industryRisk.group }).multiplier})</span><span className="mono">{fx.industryRisk.before} → {fx.industryRisk.after}</span></li>}
          {/* scores from revision 32 or earlier carry the retired cyclicality rule */}
          {fx.cyclicality && <li><span>Cyclicality (a retired rule): ×{fmtMultiplier(fx.cyclicality.multiplier)}</span><span className="mono">{fx.cyclicality.before} → {fx.cyclicality.after}</span></li>}
          {fx.distressCap && ((fx.distressCap.lowered ?? fx.distressCap.after < fx.distressCap.before)
            ? <li><span>Distress cap{fx.distressCap.ceiling != null && 'coverage' in fx.distressCap ? ` (ceiling ${fx.distressCap.ceiling} at 12-month coverage ${typeof fx.distressCap.coverage === 'number' ? `${fx.distressCap.coverage.toFixed(2)}x` : 'missing'})` : ''}</span><span className="mono">{fx.distressCap.before} → {fx.distressCap.after}</span></li>
            : fx.distressCap.ceiling != null && fx.distressCap.ceiling <= DISTRESS_CAP.cap
            ? <li><span>Distress signals; ceiling {fx.distressCap.ceiling} at 12-month coverage {typeof fx.distressCap.coverage === 'number' && Number.isFinite(fx.distressCap.coverage) ? `${fx.distressCap.coverage.toFixed(2)}x` : 'missing'}, score already below it</span><span className="mono">no change</span></li>
            : <li><span>Distress signals; the cap is lifted by 12-month coverage {typeof fx.distressCap.coverage === 'number' && Number.isFinite(fx.distressCap.coverage) ? `${fx.distressCap.coverage.toFixed(2)}x` : ''}</span><span className="mono">no change</span></li>)}
          {fx.negativeEquityCap && (fx.negativeEquityCap.lowered
            ? <li><span>Negative equity with large losses (ceiling {fx.negativeEquityCap.ceiling})</span><span className="mono">{fx.negativeEquityCap.before} → {fx.negativeEquityCap.after}</span></li>
            : <li><span>Negative equity with large losses; ceiling {fx.negativeEquityCap.ceiling}, score already below it</span><span className="mono">no change</span></li>)}
          {fx.goingConcernCap && (fx.goingConcernCap.lowered
            ? <li><span>Going-concern doubt stated in the 10-K (ceiling {fx.goingConcernCap.ceiling})</span><span className="mono">{fx.goingConcernCap.before} → {fx.goingConcernCap.after}</span></li>
            : <li><span>Going-concern doubt stated in the 10-K; ceiling {fx.goingConcernCap.ceiling}, score already below it</span><span className="mono">no change</span></li>)}
          {/* revision 36: each earned-score ceiling that holds the score down, the lowest last */}
          {(fx.ceilings?.applied || []).filter((c) => c.binding && !c.lifted).sort((a, b) => b.cap - a.cap).map((c) => (
            <li key={c.id}><span>{fill(CEILING_TEXT[c.id] ?? c.id)}{c.detail ? ` (${c.detail})` : ''}</span><span className="mono">{fx.ceilings.before} → {c.cap}</span></li>
          ))}
          {(fx.ceilings?.applied || []).filter((c) => c.binding).length > 1 && <li><span className="muted">{CEILING_TEXT.lowest}</span><span /></li>}
          {fx.ceilings?.notChecked?.includes('history') && <li><span className="muted">{CEILING_TEXT.notChecked}</span><span /></li>}
          {/* revision 45: a ceiling or cap an approximate operating income would have set, not applied */}
          {(fx.approximateNotApplied || []).filter((c) => c.wouldLower).map((c) => (
            <li key={`approx-${c.id}`}><span className="muted">{fill(CEILING_TEXT.approximate, { rule: fill(CEILING_TEXT.approximateRules[c.id] ?? c.id), cap: c.cap, detail: c.detail })}</span><span className="mono">not applied</span></li>
          ))}
        </ul>
      )}
      {/* revision 113: the rule in one sentence, where debt to EBITDA or free cash flow to debt is at or near a loss */}
      {(fx.cashCoversDebt || ['debtToEBITDA', 'fcfToDebt'].some((k) => /^(not meaningful at a loss|near breakeven)/.test(score.scores[k]?.note || ''))) && (
        <p className="small muted">{fill(CASH_COVERS_DEBT_TEXT.rule, ABOUT_VALUES)}</p>
      )}
      {rd && (
        <p className="small muted" style={{ margin: 0 }}>
          Receivable days: <span className="mono">{formatRatio('receivableDays', rd.value)}</span>{rd.state !== 'ok' ? ` (${STATE_LABEL[rd.state] || rd.state})` : ''}.
          Information only, no points: receivables carry no points (they did not separate failures on the look-back).
        </p>
      )}
      {ccc && (
        <p className="small muted" style={{ margin: 0 }}>
          Cash conversion cycle: <span className="mono">{formatRatio('cashConversionCycle', ccc.value)}</span>{ccc.state !== 'ok' ? ` (${STATE_LABEL[ccc.state] || ccc.state})` : ''}
          {ccc.components && <> (DSO {formatRatio('dso', ccc.components.dso?.value)} + DIO {formatRatio('dio', ccc.components.dio?.value)} − DPO {formatRatio('dpo', ccc.components.dpo?.value)})</>}
          {typeof ccc.share === 'number' && <>, {bandPlace('cashConversionCycle', { score: ccc.share, maxPoints: 1, state: 'ok' })} on the industry's bands from data</>}.
          Information only, no points: it carries no points (it did not separate failures on the look-back; stretched payments to suppliers shorten it).
        </p>
      )}
      {r21.length > 0 && (
        <p className="small muted" style={{ margin: 0 }}>
          {r21.map(([k, r], i) => <span key={k}>{i ? '; ' : ''}{ratioLabel(k)}: <span className="mono">{ratioValueText(k, r)}</span>{r.state !== 'ok' ? ` (${STATE_LABEL[r.state] || r.state})` : r.note ? ` (${r.note})` : ''}{typeof r.share === 'number' ? `, ${bandPlace(k, { score: r.share, maxPoints: 1, state: 'ok' })} on the industry's bands from data` : ''}</span>)}.
          Information only, no points: the turnovers did not separate failures out of sample, and net debt to EBITDA duplicates debt to EBITDA.
        </p>
      )}
      {nr.length > 0 && (
        <p className="small muted" style={{ margin: 0 }}>
          Industry ratios under review (information only, no points):{' '}
          {nr.map(([k, r], i) => <span key={k}>{i ? '; ' : ''}{r.name}: <span className="mono">{newRatioText(r)}</span>{r.state !== 'ok' ? ` (${r.note || STATE_LABEL[r.state] || r.state})` : ''}</span>)}. <a href={href('/docs/ratios')}>What they measure, and why they have no points yet</a>
        </p>
      )}
      {gx && (
        <p className="small muted" style={{ margin: 0 }}>
          Guarantees given, maximum exposure (your entry): <span className="mono">{fmtMoney(gx.value)}</span>
          {typeof gx.timesCash === 'number' && <>, {gx.timesCash.toFixed(1)}× cash and short-term investments ({fmtMoney(gx.cashAndShortTermInvestments)})</>}
          {typeof gx.shareOfEquity === 'number' && <>, {(gx.shareOfEquity * 100).toFixed(0)}% of equity ({fmtMoney(gx.equity)})</>}.
          A fact, not scored: only a drawn or called guarantee counts as debt.
        </p>
      )}
      {atl && (
        <p className="small muted" style={{ margin: 0 }}>
          Cash net of air traffic liability: <span className="mono">{fmtMoney(atl.value)}</span> (cash and short-term investments {fmtMoney(atl.cashAndShortTermInvestments)} less {fmtMoney(atl.airTrafficLiability)}, from "{atl.source}")
          {typeof atl.coverage === 'number' && <>; the 12-month coverage would be <span className="mono">{atl.coverage.toFixed(2)}x</span> instead of {atl.coverageAsScored.toFixed(2)}x</>}.
          Information only, no points: passengers' prepaid tickets are cash the airline owes in service.
        </p>
      )}
      <div className="total-line"><span>{label} score</span><span className="mono">{score.total} / {score.maxTotal}</span></div>
    </section>
  );
}

// revision 36: the evidence that could lift the score, each with the engine's dry run on a copy (only items that would)
function PositiveImpact({ score, fin, industry, fileId }) {
  const items = enterableImpactsOf(score, fin, industry);   // only what can be entered today
  if (!items.length) return null;
  return (
    <section className="card" aria-labelledby="impact-h">
      <div className="card-head"><h2 id="impact-h">{POSITIVE_IMPACT.title}</h2></div>
      <ul className="rule-lines small">
        {items.map((it) => (
          <li key={it.id}><span>{fill(it.text)}</span>
            <span className="mono">{it.after != null ? `${score.total} → ${it.after} (+${it.effect})` : `${POSITIVE_IMPACT.upTo} +${fmtPts(it.atStake)} points`}</span></li>
        ))}
      </ul>
      {fileId ? <p className="small muted" style={{ margin: 0 }}>{POSITIVE_IMPACT.note} <a href={href(`/file/${fileId}/adjustments`)}>Adjustments</a></p> : <ContactLine />}
    </section>
  );
}

function FlagList({ flags, fileId }) {
  if (!flags.length) return null;
  return (
    <ul className="flag-list">
      {flags.map((f, i) => (
        <li key={i} className="flag">
          <div className="flag-text">
            <span className="flag-title">{f.title}</span>
            {f.items ? (
              <details className="flag-items"><summary className="small">{f.detail}</summary>
                <ul>{f.items.map((it, j) => <li key={j} className="small"><strong>{it.title}</strong> <span className="muted">{it.detail}</span></li>)}</ul>
              </details>
            ) : <span className="small muted">{f.detail}</span>}
            <span className="small muted">Rule: {f.rule}</span>
            {f.action?.debt && fileId && (
              <span><button type="button" className="btn btn-quiet" onClick={() => { setDebtPrefill(fileId, f.action.debt); navigate(`/file/${fileId}/adjustments`); }}>{f.action.label}</button></span>
            )}
          </div>
          <span className={`pill pill-${f.level}`}>{f.level[0].toUpperCase() + f.level.slice(1)}</span>
        </li>
      ))}
    </ul>
  );
}

// Low flags are folded under "N low flags" when there is a high or medium flag (ui-final-touches item 10).
function Flags({ flags, fileId }) {
  const low = flags.filter((f) => f.level === 'low');
  const high = flags.filter((f) => f.level === 'high').length, medium = flags.filter((f) => f.level === 'medium').length;
  return (
    <section className="card" aria-labelledby="flag-h">
      <div className="card-head"><h2 id="flag-h">Flags</h2><span className="small">Each traces to one rule</span></div>
      {flags.length === 0 ? <p className="muted" style={{ margin: 0 }}>No flags: every input is from the filing and no ratio is past its poor point.</p> : (
        <>
          <FlagList flags={flags.filter((f) => f.level !== 'low')} fileId={fileId} />
          {low.length > 0 && (high + medium === 0 ? <FlagList flags={low} fileId={fileId} /> : (
            <details className="flag-fold">
              <summary>{low.length} low flag{low.length === 1 ? '' : 's'}</summary>
              <FlagList flags={low} fileId={fileId} />
            </details>
          ))}
        </>
      )}
    </section>
  );
}

// Filed -> the accepted changes -> Signed (or Adjusted, when not signed yet), on a common scale.
function FiledToSigned({ file, adjusted, status, onRecomputed }) {
  const [err, setErr] = useState(null);
  if (usePublicView()) {   // the public score (owner, 2026-11-08): adjusting and signing need an account
    return (
      <section className="card card-fit" aria-labelledby="wf-h">
        <div className="card-head"><h2 id="wf-h">From filed to signed</h2></div>
        <p style={{ margin: 0 }}><strong>The Filed score.</strong> <span className="muted">A restatement, a data correction or additional data you accept shows here step by step, and counts once you sign it.</span></p>
        <ContactLine />
      </section>
    );
  }
  const signed = file.signedScore;
  const changed = changedSinceSigned(file);
  const requested = (file.proposals || []).filter((p) => requestState(p) === 'requested');
  const requestsLine = requested.length > 0 && (
    <p className="small" style={{ margin: 0 }}>
      {requested.length} request{requested.length === 1 ? '' : 's'} to decide. <a href={href(`/file/${file.file_id}/adjustments`)}>Review on Adjustments</a>
    </p>
  );
  if (!signed && !adjusted) {   // empty: as tall as its text, not stretched to the summary beside it (item 12)
    return (
      <section className="card card-fit" aria-labelledby="wf-h">
        <div className="card-head"><h2 id="wf-h">From filed to signed</h2></div>
        <p style={{ margin: 0 }}><strong>Not signed.</strong> <span className="muted">Nothing is accepted yet. A restatement, a data correction or additional data you accept shows here step by step, and counts once you sign it. Requests are recorded on the <a href={href(`/file/${file.file_id}/adjustments`)}>Adjustments</a> tab.</span></p>
        {requestsLine}
      </section>
    );
  }
  if (status?.stale) {
    return (
      <section className="card" aria-labelledby="wf-h">
        <div className="card-head"><h2 id="wf-h">From filed to signed</h2></div>
        <Notice kind="warn" title="The Signed score needs a recompute">
          <p style={{ margin: 0 }}>{staleReason(status)}</p>
          <p style={{ margin: 0 }}><button type="button" className="btn btn-small" onClick={async () => { try { await recomputeSignedScore(file.file_id); setErr(null); onRecomputed(); } catch (e) { setErr(e.message); } }}>Recompute</button></p>
          {err && <p style={{ margin: 0 }}>{err}</p>}
        </Notice>
      </section>
    );
  }
  // The steps describe the Signed score; with no signature yet, the Adjusted score (not signed).
  const rec = signed ?? adjusted.record;
  const isSigned = !!signed;
  const filed = file.baseScore.total, end = rec.score.total;
  const adjustedTotal = adjusted?.total;
  const uncapped = rec.score.ruleEffects?.undocumentedCap?.before ?? end;
  const lo = Math.max(0, Math.min(filed, end, adjustedTotal ?? end) - 10), hi = Math.min(100, Math.max(filed, end, uncapped, adjustedTotal ?? end) + 10);
  const pos = (v) => ((v - lo) / (hi - lo)) * 100;
  // Layered: the accepted figure changes first, then the restatement on top (its step starts at the corrected total).
  let mid = null;
  if (((rec.corrections || []).length || (rec.additionalDebt?.entries || []).length) && rec.restatement) { try { mid = correctionDetail(file.file_id, { signed: isSigned })?.after.total ?? null; } catch { mid = null; } }
  const sign = (d) => `${d >= 0 ? '+' : '−'}${Math.abs(d)}`;
  const step = (label, note, from, to) => ({ label, note: to === from ? `${note}; no change at this step (the earlier steps already account for it)` : note, value: sign(to - from), from, to, kind: to >= from ? 'up' : 'down' });
  const debtEntries = rec.additionalDebt?.entries || [];
  const dataNote = [...(rec.corrections || []).map((c) => c.label), ...(debtEntries.some((e) => e.field !== 'obligations.next12Months') ? ['additional debt'] : []),
    ...(debtEntries.some((e) => e.field === 'obligations.next12Months') ? ['12-month obligations'] : [])].join(', ');
  const hasFigures = (rec.corrections || []).length > 0 || debtEntries.length > 0;
  const restNote = rec.restatement ? `one-time item ${rec.amount >= 0 ? '+' : '−'}${fmtMoney(Math.abs(rec.amount ?? 0))} (${rec.cash ? 'cash' : 'non-cash'})${rec.carriedOver ? ', carried over onto the corrected figures' : ''}` : '';
  // Payment data (step 4) acts last: the earlier steps end where it starts.
  const ad = rec.score.ruleEffects?.additionalData;
  // the cap on undocumented uplift (Workstream 4 step 4) acts after everything: the steps before it end at the uncapped score
  const uc = rec.score.ruleEffects?.undocumentedCap;
  const top = uc ? uc.before : end;
  const pre = ad ? ad.before : top;
  const layerSteps = rec.kind === 'none' || (!hasFigures && !rec.restatement) ? []
    : hasFigures && rec.restatement && mid != null
      ? [step('Accepted figure changes', dataNote, filed, mid), step('Accepted EBITDA restatement', restNote, mid, pre)]
      : hasFigures && rec.restatement
        ? [step('Accepted changes', `${dataNote}; ${restNote}`, filed, pre)]
        : hasFigures ? [step('Accepted figure changes', dataNote, filed, pre)]
          : [step('Accepted EBITDA restatement', restNote || `one-time item removed (${rec.cash ? 'cash' : 'non-cash'})`, filed, pre)];
  const withPayments = ad ? [...layerSteps, step('Payment experience', `as of ${ad.asOf}; provisional rules, can only lower a score${ad.defaultCap ? '; payment-default cap' : ''}`, layerSteps.length ? pre : filed, top)] : layerSteps;
  const changes = uc ? [...withPayments, step('Limit on undocumented entries', `entries without a document add at most ${GOVERNANCE_RULES.undocumentedCap.points} points and never a higher range`, withPayments.length ? top : filed, end)] : withPayments;
  const sig = signatureOf(file);
  const steps = [
    { label: 'Filed score', note: file.statementSource === 'SEC' ? 'from the 10-K' : file.statementSource === 'upload' ? 'from the uploaded statements' : 'from FMP statements', value: String(filed), from: lo, to: filed, kind: 'total' },
    ...changes,
    isSigned
      ? { label: 'Signed score', note: signedLabel(sig), value: String(end), from: lo, to: end, kind: 'total' }
      : { label: 'Adjusted score', note: 'Adjusted, not signed', value: String(end), from: lo, to: end, kind: 'total' }
  ];
  const period = (() => { try { return periodStatus(file.file_id); } catch { return null; } })();
  return (
    <section className="card" aria-labelledby="wf-h">
      <div className="card-head"><h2 id="wf-h">From filed to signed</h2></div>
      <p className="small" style={{ margin: 0 }}>
        {isSigned ? signedForLabel(file) : 'Adjusted, not signed'}{period?.periodEnd ? ` (${periodAgeLabel(period.periodEnd)})` : ''}{period?.supersededBy ? '. An older period: not the company\'s current score.' : '.'}
        <span className="muted"> {namesNote(file, remote)}</span>
      </p>
      <ul className="steps">
        {steps.map((s) => (
          <li key={s.label} className="step">
            <div className="step-label"><span>{s.label}</span><span className="small muted">{s.note}</span></div>
            <span className="step-track" aria-hidden="true"><span className={`step-fill ${s.kind}`} style={{ left: `${pos(Math.min(s.from, s.to))}%`, width: `${Math.max(0.6, Math.abs(pos(s.to) - pos(s.from)))}%` }} /></span>
            <span className="mono num">{s.value}</span>
          </li>
        ))}
      </ul>
      {isSigned && changed && adjustedTotal != null && (
        <p className="small" style={{ margin: 0 }}><strong>Changed since signed:</strong> the Adjusted score is now {adjustedTotal} (not signed). The Signed score stays {end} until you sign again on the Adjustments tab.</p>
      )}
      {(() => { let list = []; try { list = entriesOnScore(file.file_id); } catch { list = []; } return list.length > 0 && (
        <div><p className="small" style={{ margin: 0 }}><strong>Entries</strong> <span className="muted">{governanceSettings().undocumentedLimit ? '(the user who entered each is responsible for it)' : '(each counts in full; the user who entered it is responsible for it)'}</span></p>
          <ul className="small" style={{ margin: 0 }}>{list.map((e, i) => <li key={i}>{e.text}</li>)}</ul></div>); })()}
      {isSigned && (() => { const a = approvalStatus(file); return a && a.state !== 'approved'
        ? <p className="small" style={{ margin: 0 }}><strong>{a.state === 'rejected' ? 'Not approved' : 'Awaiting a second approval'}:</strong> the score shown is {a.headline} until another person at your company approves the Signed score of {end} (Adjustments tab).</p>
        : null; })()}
      {requestsLine}
    </section>
  );
}

const m = (v) => (isNum(v) ? (v / 1e6).toLocaleString('en-US', { maximumFractionDigits: 0 }) : '—');

function FinancialSummary({ file, fin, score }) {
  const pub = usePublicView();
  if (!fin) return null;
  const i = fin.income || {}, b = fin.balance || {}, c = fin.cashFlow || {};
  const oiStamp = fin.sources?.fields?.['income.operatingIncome'] || '';
  const debt = b.totalDebt || ((isNum(b.shortTermDebt) || isNum(b.longTermDebt)) ? (b.shortTermDebt || 0) + (b.longTermDebt || 0) : null);
  const cashSti = b.cashAndShortTermInvestments ?? (isNum(b.cashAndCashEquivalents) ? b.cashAndCashEquivalents + (b.shortTermInvestments || 0) : null);
  const rows = [
    ['Revenue', i.revenue],
    ['Operating income', i.operatingIncome, /^approximate:/.test(oiStamp) ? 'approximate' : /^derived:/.test(oiStamp) ? 'derived' : null],
    ['D&A', c.depreciationAndAmortization],
    ['EBITDA', ebitdaOf(fin)],
    ['Operating cash flow', c.operatingCashFlow],
    ['Free cash flow', c.freeCashFlow],
    ['Cash and short-term investments', cashSti],
    ['Total debt', debt],
    ['Equity', b.totalStockholdersEquity ?? b.totalEquity]
  ];
  const fy = fin.period?.fiscalYear || file.display?.fiscalYear || fin.income?.fiscalYear;
  return (
    <section className="card" aria-labelledby="fin-h">
      <div className="card-head"><h2 id="fin-h">Financial summary</h2><span className="small">USD millions · latest fiscal year</span></div>
      <div className="table-wrap" tabIndex={0} role="region" aria-label="Financial summary table, scrollable">
        <table className="table">
          <thead><tr><th scope="col">Line item</th><th scope="col" className="num">{fy ? `FY${fy}` : 'Latest year'}</th></tr></thead>
          <tbody>
            {rows.map(([label, v, tag]) => (
              <tr key={label}>
                <th scope="row">{label}{tag && <span className="small muted"> · {tag}</span>}{v == null && <span className="small muted"> · not read from the filing{pub ? '' : <>; <a href={href(`/file/${file.file_id}/adjustments`)}>fill it in</a></>}</span>}</th>
                <td className="num">{m(v)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="small muted" style={{ margin: 0 }}>
        EBITDA = operating income + D&amp;A. {file.statementSource === 'SEC' || file.statementSource === 'upload'
          ? debtSentence(score, fin, file.industry)
          : 'Debt as reported by FMP (its total can include operating leases).'}
        {/^approximate:/.test(oiStamp) && <> Operating income is pre-tax income + interest expense: {APPROX_OI_WARNING}{approxPointsText(approxOperatingIncomePoints(score, fin))}.</>}
      </p>
    </section>
  );
}

// An older-revision file (review of 2026-10-18): the Filed score was computed under an earlier scoring revision. Re-score
// opens the company again from its latest 10-K under the current rules (a new file; this one stays as it was).
function OlderRevision({ file, revision }) {
  const [state, setState] = useState({ kind: 'idle' });
  const sec = file.statementSource === 'SEC';
  async function rescore() {
    setState({ kind: 'loading' });
    try { const opened = await openFile(file.ticker, { source: 'sec' }); navigate(`/file/${opened.file_id}`); }
    catch (e) { setState({ kind: 'error', message: e.message }); }
  }
  return (
    <Notice kind="warn" title={fill(RULES_TEXT.changed)}>
      <p style={{ margin: 0 }}>{scoredUnderText(revision)} {RULES_TEXT.changedDetail} <a href={href('/docs/changes')}>{RULES_TEXT.changesLink}</a></p>
      <p style={{ margin: 0 }}>{sec
        ? <button type="button" className="btn btn-small" disabled={state.kind === 'loading'} onClick={rescore}>{state.kind === 'loading' ? 'Re-scoring…' : 'Re-score'}</button>
        : file.statementSource === 'upload' ? <>Upload the statements again from <a href={href('/upload')}>Upload statements</a> to score them under the current rules.</>
          : <>Score it again from <a href={href('/score')}>Score a company</a> (FMP connector).</>}</p>
      {state.kind === 'error' && <p style={{ margin: 0 }}>{state.message}</p>}
    </Notice>
  );
}

export default function ScoreTab({ file, fin, shown, score, adjusted, status, onRecomputed }) {
  const pub = usePublicView();   // the public score: no entries, no review notes, no payment experience (owner, 2026-11-08)
  const fileId = pub ? null : file.file_id;
  const label = { filed: 'Filed', adjusted: 'Adjusted', signed: 'Signed' }[shown];
  // the record's checks; a file opened before them gets the identity checks on its financials here
  const checks = file.dataChecks ?? (fin ? dataChecks(fin) : null);
  const flags = flagsFor(score, { dataChecks: checks, goingConcern: file.goingConcern ?? fin?.goingConcern ?? null, statements: fin });
  const failedChecks = checks?.failed || [];
  const counts = flagCounts(flags);
  const cov = score.coverage || {};
  const lc = score.scores.liquidityCoverage;
  const filedTotal = file.baseScore.total;
  // the shown score's revision: Adjusted is computed now; Signed carries its own; Filed is the file's
  // a score from a newer version of the app than this page (owner, 2026-10-28): reload, never re-score; the Adjusted score is
  // computed here by this page's engine, so it takes the file's newer revision too
  const newerRevision = Math.max(...[file.scoringRevision, file.signedScore?.scoringRevision].filter((r) => revisionStatus(r) === 'newer'));
  const newer = Number.isFinite(newerRevision);
  const shownRevision = newer ? newerRevision : shown === 'adjusted' ? SCORING_REVISION : shown === 'signed' ? (file.signedScore?.scoringRevision ?? null) : (file.scoringRevision ?? null);
  return (
    <div className="score-tab">
      {(failedChecks.length > 0 || checks?.error) && (
        <div className="notice notice-error" role="alert">
          <h2>Data check failed</h2>
          {failedChecks.map((c, i) => <p key={i} style={{ margin: 0 }}>Data check failed: {c.name}{c.field ? ` (${c.field.split('.')[1]})` : ''}. {c.detail}.</p>)}
          {checks?.error && <p style={{ margin: 0 }}>{checks.error}; the figures are unchecked.</p>}
          <p className="small muted" style={{ margin: 0 }}>The score below is computed from these figures as filed. Check them against the 10-K before relying on it.</p>
        </div>
      )}
      {newer ? <NewerScoreNotice /> : shownRevision !== SCORING_REVISION && <OlderRevision file={file} revision={shownRevision} />}
      {subsectorNote(fin) && <p className="small muted" style={{ margin: 0 }}>{subsectorNote(fin)}.</p>}
      {/* owner, 2026-10-28: the benchmarks by their sub-sector and source, never a band group's name */}
      {(score.bandSource || SUBSECTORS[score.bandSubsector]) && <p className="notice notice-info small" style={{ margin: 0 }}><span>Benchmarks: {INDUSTRY_DATA}{SUBSECTORS[score.bandSubsector] ? ` for ${SUBSECTORS[score.bandSubsector].name}` : ''}{anyAssessed({ subsector: score.bandSubsector, group: score.detectedIndustry, size: score.sizeBand }) ? `, some ${ASSESSMENT}` : ''} (<a href={href(tabPath(file, 'sources', pub))}>details on Data sources</a>; <a href={href(score.bandSubsector ? `/docs/industries/${score.bandSubsector}` : '/docs/industries')}>all its benchmarks</a>).</span></p>}
      {benchmarksNote(fin, file.industry, score) && (
        <p className="notice notice-info small" style={{ margin: 0 }}>{benchmarksNote(fin, file.industry, score)}.</p>
      )}
      <div className="stats">
        <Stat label={`${label} score`} value={score.total} unit={`of ${score.maxTotal}`}
              sub={shown !== 'filed' ? `${shown === 'signed' ? signedLabel(signatureOf(file)) : 'Adjusted, not signed'} · Filed ${filedTotal}, change ${score.total - filedTotal >= 0 ? '+' : '−'}${Math.abs(score.total - filedTotal)}` : file.statementSource === 'SEC' ? `From the ${fin?.period?.form || file.display?.form || '10-K'}${fin?.period?.filed ? ` filed ${fin.period.filed}` : ''}. ${scoredUnderText(shownRevision)}` : `From FMP statements. ${scoredUnderText(shownRevision)}`}>
          <ScoreLabel score={score.total} revision={shownRevision} industry={score.detectedIndustry} flagView={flagFrequencyView(highFlagsOf(flags, file.signals ?? fin?.signals ?? null))} uploaded={isUpload(file)} />
        </Stat>
        <Stat label="Points with an input" value={Math.round(cov.pointsWithInput ?? 0)} unit={`of ${cov.outOf ?? 100}`}
              sub={`${cov.missing ?? 0} missing · ${cov.notApplicable ?? 0} not applicable${cov.approximate ? ` · ${cov.approximate} approximate` : ''}`} />
        <Stat label="12-month liquidity coverage" value={isNum(lc?.value) ? `${lc.value.toFixed(2)}x` : lc?.value === Infinity ? 'none due' : '—'}
              sub={<>{coverageMonths(score) && <>{coverageMonths(score).text[0].toUpperCase()}{coverageMonths(score).text.slice(1)}.<br /></>}{coverageBand(score)}{['ok', 'derivable'].includes(lc?.state) && <><br /><span className="stat-note">{COVERAGE_OCF_NOTE}</span></>}{isNum(fin?.debtMaturities?.yearTwo) && <><br />Debt due in year 2: {fmtMoney(fin.debtMaturities.yearTwo)}</>}</>} />
        <Stat label="Flags" value={flags.length} sub={`${counts.high} high · ${counts.medium} medium · ${counts.low} low`} />
      </div>
      {/* the disclaimer under each score (owner, 2026-11-09) */}
      <p className="small muted score-disclaimer" style={{ margin: 0 }}>{DISCLAIMER}</p>
      {/* the headline (owner, 2026-10-27): the binding limit, then the three ratios that lost the most points; how it adds up */}
      <ScoreHeadline score={score} fin={fin} />
      {!pub && <SummaryCard file={file} onChanged={onRecomputed} />}
      <div className="two-col">
        <CategoryBars score={score} label={label} fin={fin} />
        <Flags flags={flags} fileId={fileId} />
      </div>
      <ScoreLimitsCard score={score} />
      {/* the dry runs start from the filed statements, so the block shows with the Filed score */}
      {shown === 'filed' && file.scoringRevision === SCORING_REVISION && <PositiveImpact score={score} fin={fin} industry={file.industry} fileId={fileId} />}
      <SignalsPanel signals={file.signals ?? fin?.signals ?? null} goingConcern={file.goingConcern ?? fin?.goingConcern ?? null}
                    materialWeakness={file.materialWeakness ?? fin?.materialWeakness ?? null} flags={flags} />
      {/* the working-capital panel (owner, 2026-10-26): information only, no points */}
      {fin && <WorkingCapitalCard fin={fin} score={score} />}
      {!pub && <PaymentFacts file={file} adjusted={adjusted} />}
      <div className="two-col">
        <FiledToSigned file={file} adjusted={adjusted} status={status} onRecomputed={onRecomputed} />
        <FinancialSummary file={file} fin={fin} score={score} />
      </div>
    </div>
  );
}
