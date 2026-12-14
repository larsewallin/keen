// The cap on undocumented uplift, shown (Workstream 4 step 4; src/lib/governance.js): never applied silently. The
// Adjusted score's note when the cap applies, the note on a Signed score from before the evidence rules, and the
// line under an entry's preview (what the shown score would be with and without a document).
import { GOVERNANCE_RULES } from '../../../lib/fileContract.js';
import { evidenceOn } from './Evidence.jsx';

const P = GOVERNANCE_RULES.undocumentedCap.points;
const RULE = `Entries without a document can add at most ${P} points and cannot move the score into a higher range.`;
const howTo = () => (evidenceOn() ? 'Attach a document to an entry to count it in full.' : 'Documents cannot be attached yet, so every entry counts as undocumented.');

// The Adjusted score's note: { record } from adjustedScore().
export function CapNotice({ adjusted }) {
  const cap = adjusted?.record?.governance?.undocumentedCap;
  if (!cap?.applied) return null;
  return (
    <p className="small" style={{ margin: 0 }}>
      <strong>Limited to {cap.adjusted}.</strong> {RULE} Without that limit the Adjusted score would be {cap.withEntries}. {howTo()}
    </p>
  );
}

// A Signed score from before the evidence rules (decision 3): kept as signed, with the capped figure beside it.
export function SignedBeforeRules({ view }) {
  if (!view) return null;
  return (
    <p className="small muted" style={{ margin: 0 }}>
      Signed before the evidence rules: kept as signed. Under the rules it would be {view.capped}. {RULE} The limit applies when it is signed again or recomputed.
    </p>
  );
}

// Under an entry's preview: { before, undocumented, documented } from the contract's previews.
export function CapPreviewNote({ cap }) {
  if (!cap || cap.undocumented >= cap.documented) return null;
  return (
    <p className="small" style={{ margin: 0 }}>
      Without a document this entry takes the shown score to {cap.undocumented}{evidenceOn() ? `; with one, to ${cap.documented}` : ''}. {RULE}
    </p>
  );
}

// On a request card: the shown score if accepted as it stands, when the cap limits it.
export function CapIfAccepted({ cap }) {
  if (!cap?.applied) return null;
  return <p className="small" style={{ margin: 0 }}>{cap.documented ? '' : 'This request has no document: '}the Adjusted score shown would be {cap.after}. {RULE}</p>;
}
