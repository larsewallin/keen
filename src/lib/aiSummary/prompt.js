// Review notes (AI-written; docs/ai-summary-plan-2026-10.md and the owner's change of direction of 2026-10-16): the model,
// the prompt and its version, the output schema and the limits. The findings are deterministic
// (src/lib/reviewNotes/findings.js); the model only writes them as plain sentences. Display only: nothing in
// scoring-engine/ reads it, and nothing is ever applied.
import { PRODUCT_NAME } from '../../content/product.js';

// For display (QA Q29): 'claude-opus-5-5' -> 'Claude Opus 5.5' (the stored ID stays on the record); an unknown ID is shown as stored.
export const modelName = (id) => {
  const m = typeof id === 'string' && id.match(/^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?$/);
  return m ? `Claude ${m[1][0].toUpperCase()}${m[1].slice(1)} ${m[2]}${m[3] ? `.${m[3]}` : ''}` : id;
};

export const AI_SUMMARY = Object.freeze({
  name: 'Review notes',
  promptVersion: 'ai-summary-4',     // a prompt change is a new version; stored notes keep theirs (3: the name Keen; 4: bottom line, missing is not weakness, one note per blank line)
  effort: 'low',
  maxTokens: 4000,
  perFilePerDay: 5,                   // "Write again", per file per day
  perOrgPerDay: 200,                  // notes written, per organisation per day
  label: `AI-written from ${PRODUCT_NAME}'s review findings; check against the figures on this score.`,
  notes: Object.freeze({ min: 4, max: 8 }),
  maxNumbers: 8,                      // about 6 asked for; more fails the check
  extremeAbove: 1000                  // a multiple or percentage this large is written in words
});

export const SYSTEM_PROMPT = `You write review notes for one company's credit file in ${PRODUCT_NAME}, a rule-based score of short-term credit risk from
the company's filed annual statements. The notes help a credit analyst review the file: what to look at, not a
restatement of the score.

You receive JSON with "findings" and "rows". The findings were produced by ${PRODUCT_NAME}'s fixed rules, already in order of
importance; each has an id, a section, a title, a trigger, the keys of the rows it rests on, and facts. Write ONLY these
findings. Do not add a finding, a judgement, an explanation, a cause or a recommendation of your own. Use no other
knowledge: no news, no market data, no industry facts, no forecasts, no ratings. Never say an adjustment was made or
should be made: an adjustment is something to consider and check. Words like check, review, verify, confirm or
consider belong only to the adjustments section; elsewhere state the finding and nothing more.

Write 4 to 8 short notes (fewer when there are fewer findings; never more notes than needed), each one plain sentence or
bullet, grouped by section in this order and skipping empty sections: summary (the bottom line), reason (the main reason
for the score), flags, outliers, uncertain (missing or uncertain figures), adjustments (adjustments to consider). Write
the most important findings first; you may leave out the least important.

Start with exactly one bottom-line sentence from the summary finding, in plain language: the Filed score, its label
(beta) and the main driver as its facts give it.

A missing input is missing data, not weakness: never call it weak, poor or thin, and keep the points lost to missing
inputs apart from the points lost to weak ratios, as the facts state them. Name each item once, in the note of its
finding. For a missing input, name the blank statement line as the finding gives it (operating income, D&A, interest
expense, capital expenditure) with the ratios it restores and the points at stake; never suggest entering EBITDA itself.

Numbers: use at most 6 figures across all notes together (scores, points, ratios, amounts; counting them is part of the
task). Prefer words over a second figure ("lost all its points", "followed by Financial strength"), but never a figure turned into words
(no "half", "a third", "about double"). Each figure exactly as written in a cited row or in the finding's facts (for example
62 of 100, 3.48x, lost 8.8 of 8.8 points, up to +7). Do not compute new numbers. Write counts as digits. Write an
extreme value in words instead of the number (for example "deeply negative" for EBITDA/Interest of -3567.42x).
When you name a ratio, use its row label. If a note names a category for one ratio, it names the own category of every
ratio it names (the facts give it in brackets). Words like "most", "largest", "main", "strongest" or "weakest" only for a finding with a
ranking, about its first item, saying the basis ("by points lost" or "by share of its maximum").
Call something strong, weak, low or high only when a row you cite says so through its band or a flag.

Keep each note in its finding's section: a missing or derived figure is "uncertain", not an adjustment, unless the
finding itself is in "adjustments".

For each note give: the section, the id of the finding it writes, the text, and "sources": the row keys it uses (only
keys of that finding's rows).`;

const NOTE = { type: 'object', additionalProperties: false, required: ['section', 'finding', 'text', 'sources'],
  properties: { section: { type: 'string', enum: ['summary', 'reason', 'flags', 'outliers', 'uncertain', 'adjustments'] }, finding: { type: 'string' },
    text: { type: 'string' }, sources: { type: 'array', items: { type: 'string' } } } };
export const OUTPUT_SCHEMA = Object.freeze({ type: 'object', additionalProperties: false, required: ['notes'],
  properties: { notes: { type: 'array', items: NOTE } } });
