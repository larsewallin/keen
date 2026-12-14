import { useState } from 'react';
import { COMPLETE_INDUSTRY_BENCHMARKS } from '../../scoring-engine/index.js';
import { fmtMultiplier } from '../lib/scoreView.js';

// Options come from the engine's actual benchmark keys. (The legacy page hardcoded a
// "Utilities" option that no longer exists since the Regulated/Merchant split, which
// threw when selected.)
const INDUSTRIES = Object.keys(COMPLETE_INDUSTRY_BENCHMARKS).map(
  (key) => [key, key === 'Consumer' ? 'Consumer Goods' : key]
);

// The scored benchmarked ratios (revision 11): [label, key, suffix]. Scale is a revenue band, not here.
const ALL_RATIOS = [
  ['12-month liquidity coverage (same in every industry)', 'liquidityCoverage', 'x'],
  ['Operating cash flow ratio', 'operatingCFRatio', ''],
  ['Cash/Assets (same in every industry)', 'cashToAssets', '%'],
  ['Current Ratio', 'currentRatio', ''],
  ['Quick Ratio', 'quickRatio', ''],
  ['Cash Conversion Cycle (information, no points since revision 20)', 'cashConversionCycle', ' days'],
  ['Debt to EBITDA', 'debtToEBITDA', 'x'],
  ['EBITDA to interest', 'ebitdaToInterest', 'x'],
  ['FCF/Debt', 'fcfToDebt', ''],
  ['Liabilities to assets (same in every industry)', 'liabilitiesToAssets', '%'],
  ['Net debt to EBITDA (information, no points)', 'netDebtToEBITDA', 'x'],
  ['ROE', 'roe', '%'],
  ['Operating Margin', 'operatingMargin', '%'],
  ['Gross Margin', 'grossMargin', '%'],
  ['Net Margin', 'netMargin', '%'],
  ['ROA', 'roa', '%'],
  ['Asset Turnover (information, no points since revision 21)', 'assetTurnover', 'x'],
  ['Inventory Turnover (information, no points since revision 21)', 'inventoryTurnover', 'x'],
  ['Retained Earnings/Assets', 'retainedEarningsToAssets', '%'],
  ['Working Capital/Assets', 'workingCapitalToAssets', '%']
];

export default function BenchmarksReference() {
  const [industry, setIndustry] = useState('Technology');
  const benchmarks = COMPLETE_INDUSTRY_BENCHMARKS[industry];
  const fmt = (v, suffix) => (suffix === '%' ? (v * 100).toFixed(0) : v) + suffix;

  return (
    <section className="card" aria-labelledby="bench-h">
      <div className="card-head"><h2 id="bench-h">Industry benchmark matrix</h2><span className="small">{ALL_RATIOS.length} scored ratios</span></div>
      <p className="muted" style={{ margin: 0 }}>
        Each industry has its own thresholds, except liquidity coverage, cash/assets and liabilities/assets, which use one set of bands everywhere (revision 11).
      </p>
      <label className="field" style={{ maxWidth: 360 }}>
        <span className="field-label">Industry</span>
        <select className="select" value={industry} onChange={(e) => setIndustry(e.target.value)}>
          {INDUSTRIES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
      <h3>{industry} <span className="muted small">risk multiplier ×{fmtMultiplier(benchmarks.riskMultiplier)}</span></h3>
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr><th scope="col">Ratio</th><th scope="col" className="num">Excellent</th><th scope="col" className="num">Good</th><th scope="col" className="num">Fair</th><th scope="col" className="num">Poor</th></tr>
          </thead>
          <tbody>
            {ALL_RATIOS.map(([name, key, suffix]) => {
              const b = benchmarks[key];
              return (
                <tr key={key}>
                  <th scope="row">{name}</th>
                  <td className="num">{fmt(b.excellent, suffix)}</td>
                  <td className="num">{fmt(b.good, suffix)}</td>
                  <td className="num">{fmt(b.fair, suffix)}</td>
                  <td className="num">{fmt(b.poor, suffix)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
