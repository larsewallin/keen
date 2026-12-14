// The score label next to a score (beta, owner's decision 2026-10-16): label, "beta" tag and the measured 12-month
// hard-event rate of its score range (src/content/scoreLabels.js); the definition and method are on the About page.
// The event frequencies are measured for the current scoring revision only: a score from another revision (or an unrecorded one)
// shows its label without them (review of 2026-10-18).
import { RULES_TEXT } from '../content/about.js';
import { labelView, UNVALIDATED_GROUPS, PRIVATE_FREQUENCY_NOTE } from '../content/scoreLabels.js';
import { LABEL_RATES } from '../content/labelRates.js';
import { href } from '../lib/router.js';

// `industry`: the engine's group (result.detectedIndustry); a group the look-back cannot validate shows no frequency.
// `flagView` (src/lib/flagFrequency.js): a high flag's own frequency replaces the range's (external review round 2, A1)
// `uploaded`: a score on uploaded statements; its frequency carries the note that it is measured on listed companies (2.13)
export default function ScoreLabel({ score, revision = LABEL_RATES.scoringRevision, industry = null, flagView = null, uploaded = false }) {
    const v = labelView(score);
    if (!v) return null;
    const current = revision === LABEL_RATES.scoringRevision;
    const unvalidated = UNVALIDATED_GROUPS[industry];
    const privateNote = uploaded ? <> <span className="muted">{PRIVATE_FREQUENCY_NOTE}.</span></> : null;
    return (
        <div className="score-label">
            <div className="score-label-head"><strong>{v.label}</strong> <span className="pill pill-low">{v.tag}</span></div>
            {unvalidated
                ? <p className="score-label-rate"><span className="muted">{unvalidated[0].toUpperCase() + unvalidated.slice(1)}: no event frequency is shown for this industry.</span>{' '}
                    <a href={href('/docs/validation')}>How it is measured</a></p>
                : current && flagView?.text
                ? <p className="score-label-rate"><span>{flagView.text}</span> <span className="muted">The score range's frequency does not apply with this flag{flagView.others ? `; ${flagView.others} more high flag${flagView.others > 1 ? 's' : ''} on this score` : ''}. Look-back, current rules; not a prediction for this company.</span>{privateNote}{' '}
                    <a href={href('/docs/validation')}>How it is measured</a></p>
                : current && flagView?.none
                ? <p className="score-label-rate muted">A high flag on this score is not measured on the look-back, so no event frequency is shown.</p>
                : current
                ? <p className="score-label-rate"><span title={`Hard event: ${v.hardEvent}`}>{v.rateText}</span> <span className="muted">{v.basis}</span>{privateNote}{' '}
                    <a href={href('/docs/validation')}>How it is measured</a></p>
                : <p className="score-label-rate muted">{revision > LABEL_RATES.scoringRevision ? RULES_TEXT.frequenciesAfterReload : RULES_TEXT.frequenciesCurrentOnly}</p>}
        </div>
    );
}
