// The internal ratio breakdown shown in the Test results popup (scored on the calibration snapshot).
import RatioItem from './RatioItem.jsx';
import { Stat } from './ui.jsx';
import { ratioValueText } from '../lib/ratioFormat.js';
import { fmtPts } from '../lib/scoreView.js';

// Missing / not-applicable ratios have no value (input states): show a dash instead of throwing.
const fx = (n, d = 2) => (n == null ? '—' : n.toFixed(d));
const fxx = (n, d = 2) => (n == null ? '—' : `${n.toFixed(d)}x`);
const pct = (n) => (n == null ? '—' : (n * 100).toFixed(1) + '%');
const days = (n) => (n == null ? '—' : Math.round(n) + ' days');

export default function ScoreBreakdown({ result }) {
  // expectedScore and impliedRating come from File's server (/api/admin): no rating scale in the browser.
  const { score, industry, expectedRating, expectedScore = null, impliedRating = null } = result;
  const s = score.scores;

  const diff = expectedScore != null ? score.total - expectedScore : null;

  const item = (name, key, value) => (
    <RatioItem name={name} value={value} score={s[key].score} maxPoints={s[key].maxPoints} state={s[key].state} />
  );
  // The CCC: information since revision 20 (a scored row before); DSO / DIO / DPO are its components, not scored rows
  const ccc = score.information?.cashConversionCycle || s.cashConversionCycle;
  const c = ccc?.components;
  const cccText = ccc ? days(ccc.value) + (c ? ` (DSO ${days(c.dso.value)} + DIO ${days(c.dio.value)} - DPO ${days(c.dpo.value)})` : '') : null;

  const group = (title, children) => (
    <section className="breakdown-group">
      <h3>{title}</h3>
      <div className="ratio-breakdown">{children}</div>
    </section>
  );

  return (
    <div className="breakdown">
      {score.dataQualityWarning && (
        <div className="notice notice-warn"><h2>Data quality warning</h2><p style={{ margin: 0 }}>{score.dataQualityWarning}</p></div>
      )}

      <div className="stats">
        <Stat label="Final score" value={score.total} sub={impliedRating} />
        <Stat label="Industry" value={industry} mid />
        <Stat label="Raw score" value={score.rawScore} sub="Before adjustment" />
        {expectedRating && expectedScore != null && <Stat label={`Expected (${expectedRating})`} value={expectedScore} />}
        {diff != null && <Stat label="Difference" value={`${diff >= 0 ? '+' : ''}${diff}`} />}
      </div>

      <h3>Category totals</h3>
      <div className="stats stats-compact">
        {[['Liquidity', 'liquidity'], ['Financial', 'financialStrength'], ['Profitability', 'profitability'], ['Scale', 'scale'], ['Stability', 'stability']]
          .filter(([, k]) => score.categories[k]).map(([label, k]) => (
          <Stat key={k} label={label} value={score.categoryTotals[k]} unit={`/ ${fmtPts(score.categories[k].maxPoints)}`} mid />
        ))}
      </div>

      {group(`Liquidity (${fmtPts(score.categories.liquidity.maxPoints)} points)`, <>
        {item('12-month liquidity coverage', 'liquidityCoverage', ratioValueText('liquidityCoverage', s.liquidityCoverage))}
        {item('Operating cash flow ratio', 'operatingCFRatio', ratioValueText('operatingCFRatio', s.operatingCFRatio))}
        {item('Cash/Assets', 'cashToAssets', ratioValueText('cashToAssets', s.cashToAssets))}
        {item('Current Ratio', 'currentRatio', ratioValueText('currentRatio', s.currentRatio))}
        {item('Quick Ratio', 'quickRatio', ratioValueText('quickRatio', s.quickRatio))}
        {s.cashConversionCycle && item('Cash conversion cycle', 'cashConversionCycle', cccText)}
      </>)}

      {group(`Financial strength (${fmtPts(score.categories.financialStrength.maxPoints)} points)`, <>
        {item('Debt to EBITDA', 'debtToEBITDA', ratioValueText('debtToEBITDA', s.debtToEBITDA))}
        {item('EBITDA to interest', 'ebitdaToInterest', ratioValueText('ebitdaToInterest', s.ebitdaToInterest))}
        {item('FCF/Debt', 'fcfToDebt', ratioValueText('fcfToDebt', s.fcfToDebt))}
        {item('Liabilities to assets', 'liabilitiesToAssets', ratioValueText('liabilitiesToAssets', s.liabilitiesToAssets))}
        {s.netDebtToEBITDA && item('Net debt to EBITDA', 'netDebtToEBITDA', ratioValueText('netDebtToEBITDA', s.netDebtToEBITDA))}
        {s.roe && item('ROE', 'roe', ratioValueText('roe', s.roe))}   {/* revision 115: information on newer scores */}
        {s.operatingMargin && item('Operating Margin', 'operatingMargin', ratioValueText('operatingMargin', s.operatingMargin))}   {/* revision 115: information on newer scores */}
      </>)}


      {group(`Profitability and efficiency (${fmtPts(score.categories.profitability.maxPoints)} points)`, <>
        {item('Gross Margin', 'grossMargin', ratioValueText('grossMargin', s.grossMargin))}
        {item('Net Margin', 'netMargin', ratioValueText('netMargin', s.netMargin))}
        {item('ROA', 'roa', ratioValueText('roa', s.roa))}
        {s.assetTurnover && item('Asset turnover', 'assetTurnover', ratioValueText('assetTurnover', s.assetTurnover))}
        {s.inventoryTurnover && item('Inventory turnover', 'inventoryTurnover', ratioValueText('inventoryTurnover', s.inventoryTurnover))}
      </>)}

      {group(`Stability (${fmtPts(score.categories.stability.maxPoints)} points)`, <>
        {item('Retained earnings to assets', 'retainedEarningsToAssets', ratioValueText('retainedEarningsToAssets', s.retainedEarningsToAssets))}
        {s.workingCapitalToAssets && item('Working capital to assets', 'workingCapitalToAssets', ratioValueText('workingCapitalToAssets', s.workingCapitalToAssets))}   {/* revision 115: information on newer scores */}
      </>)}

      {score.information?.cashConversionCycle && <p className="small muted">Cash conversion cycle {cccText}: information, no points (revision 20).</p>}
      {score.information?.receivableDays && <p className="small muted">Receivable days {days(score.information.receivableDays.value)}: information, no points (revision 18).</p>}
      {score.information?.assetTurnover && <p className="small muted">Net debt to EBITDA {fxx(score.information.netDebtToEBITDA.value)}, Asset turnover {fxx(score.information.assetTurnover.value)}, Inventory turnover {fxx(score.information.inventoryTurnover.value, 1)}: information, no points (revision 21).</p>}
    </div>
  );
}
