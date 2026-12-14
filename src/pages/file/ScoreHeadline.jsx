// The Score tab's headline and the score limits (owner, 2026-10-27; presentation only, no score change;
// src/lib/scoreDrivers.js): the binding limit first, then the three ratios that lost the most points against their maximum;
// how the shown category points add up to the score; every cap and ceiling, the ones that applied marked.
import { scoreArithmetic, scoreDrivers, scoreLimits } from '../../lib/scoreDrivers.js';
import { fmtPts, fmtMultiplier } from '../../lib/scoreView.js';
import { SCORE_HEADLINE } from '../../content/about.js';
import { href } from '../../lib/router.js';
import { pointsLabel } from '../../lib/assessment.js';

const CATEGORY_NAMES = { liquidity: 'Liquidity', financialStrength: 'Financial strength', profitability: 'Profitability', scale: 'Scale', stability: 'Stability' };

export function ScoreHeadline({ score, fin }) {
  const drivers = scoreDrivers(score, fin);
  const a = scoreArithmetic(score), names = Object.fromEntries(scoreLimits(score).map((l) => [l.id, l.name]));
  return (
    <section className="card" aria-labelledby="drivers-h">
      <div className="card-head"><h2 id="drivers-h">{SCORE_HEADLINE.title}</h2><span className="small">{score.total} of {score.maxTotal}</span></div>
      <p className="small muted" style={{ margin: 0 }}>{SCORE_HEADLINE.intro}</p>
      {drivers.length ? (
        <ol className="drivers">
          {drivers.map((d) => <li key={`${d.kind}-${d.key ?? d.id}`} className={d.kind === 'limit' ? 'driver-limit' : undefined}>{d.text}</li>)}
        </ol>
      ) : <p style={{ margin: 0 }}>{SCORE_HEADLINE.none}</p>}
      <p className="small" style={{ margin: 0 }}>
        <span className="muted">{SCORE_HEADLINE.arithmetic}: </span>
        <span className="mono" style={{ whiteSpace: 'normal' }}>
          {a.categories.map((c, i) => <span key={c.key}>{i ? ' + ' : ''}<span style={{ whiteSpace: 'nowrap' }}>{CATEGORY_NAMES[c.key]} {fmtPts(c.points)}</span></span>)}
          {' '}= {fmtPts(a.sum)}
          {a.multiplier !== 1 && <> <span style={{ whiteSpace: 'nowrap' }}>×{fmtMultiplier(a.multiplier)} industry risk</span> = {fmtPts(a.product)}</>}
          {' '}<span style={{ whiteSpace: 'nowrap' }}>→ {a.beforeLimits}</span>
          {a.limits.map((l) => <span key={l.id}> <span style={{ whiteSpace: 'nowrap' }}>→ {l.after}</span> ({names[l.id] ?? l.id})</span>)}
        </span>
      </p>
      {/* owner, 2026-10-28: the points (the weights and the category maximums) by their source */}
      <p className="small muted" style={{ margin: 0 }}>{SCORE_HEADLINE.pointsSource}: {pointsLabel(score.bandSubsector)}.</p>
    </section>
  );
}

export function ScoreLimitsCard({ score }) {
  const list = scoreLimits(score), n = list.filter((l) => l.applied).length;
  return (
    <section className="card" aria-labelledby="limits-h">
      <div className="card-head"><h2 id="limits-h">{SCORE_HEADLINE.limitsTitle}</h2><span className="small">{n ? `${n} ${SCORE_HEADLINE.applied}` : SCORE_HEADLINE.notApplied}</span></div>
      <p className="small muted" style={{ margin: 0 }}>{SCORE_HEADLINE.limitsIntro} <a href={href('/docs/rules')}>Rules</a></p>
      <ul className="limits small">
        {list.map((l) => (
          <li key={l.id} className={l.applied ? 'limit-applied' : undefined}>
            {l.applied && <><span className="pill pill-high">{SCORE_HEADLINE.applied}</span>{' '}</>}
            <strong>{l.name.charAt(0).toUpperCase() + l.name.slice(1)}</strong>: {l.condition} <span className="muted">Maximum:</span> {l.max}
          </li>
        ))}
      </ul>
    </section>
  );
}
