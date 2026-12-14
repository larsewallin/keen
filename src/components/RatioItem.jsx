// One ratio in the internal breakdown. `state` (input states): a not-applicable or missing ratio says so instead
// of "0/2 pts"; a derived or defined-zero one shows its points plus the state. Below 35% of its points a ratio is
// past "poor": "below poor (fading)" while it still earns points (revision 12), "below poor" at 0.
import { pastPoorLabel, fmtPts, STATE_LABEL, stateHelp } from '../lib/scoreView.js';

export default function RatioItem({ name, value, score, maxPoints, state }) {
  const share = score / maxPoints;
  let pts;
  if (state === 'missing') pts = <span className="pill pill-high" title={stateHelp(state)}>missing: 0 points</span>;
  else if (state === 'not applicable') pts = <span className="muted" title={stateHelp(state)}>not applicable: points moved to the category's other ratios</span>;
  else {
    const level = share >= 0.75 ? 'agreed' : share >= 0.5 ? 'low' : share >= 0.25 ? 'medium' : 'high';
    const stateWord = state && state !== 'ok' && STATE_LABEL[state] ? ` · ${STATE_LABEL[state]}` : '';
    pts = (
      <>
        <span className={`pill pill-${level}`}>{fmtPts(score)}/{fmtPts(maxPoints)} pts ({Math.round(share * 100)}%)</span>
        <span className="small muted" title={stateWord ? stateHelp(state) : undefined}>{share < 0.35 - 1e-9 ? ` ${pastPoorLabel(score, maxPoints)}` : ''}{stateWord}</span>
      </>
    );
  }
  return (
    <div className="ratio-item">
      <div className="ratio-name">{name}</div>
      <div className="ratio-value mono">{value}</div>
      <div className="ratio-score">{pts}</div>
    </div>
  );
}
