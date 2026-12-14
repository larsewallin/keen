// The internal calibration data for the Test results page, served by GET /api/admin to admins only (app_admins), so
// (source: industry data; the citation is in Keen's private source register)
// committed snapshot of its SEC 10-K statements (src/data/statementsSnapshot.json, built by scripts/sec-snapshot.mjs);
// the page re-scores a company's statements only to show its ratio breakdown.
import fs from 'node:fs';
import { calculateFullScore, industryOf } from '../../scoring-engine/index.js';
import { refusalOf } from '../../statements/sec-adapter.js';
import { getImpliedRating } from './impliedRating.js';
import { CALIBRATION_COMPANIES } from './companies.js';
import { ratingToScore } from './ratingScale.js';

let snapshot = null;
const loadSnapshot = () => (snapshot ??= JSON.parse(fs.readFileSync(new URL('../../src/data/statementsSnapshot.json', import.meta.url), 'utf8')));

function scoreStatements(statements) {
  const { log, warn } = console;
  console.log = console.warn = () => {};   // the engine logs heavily
  try {
    const data = structuredClone(statements);
    // the app's refusal applies here too (owner, 2026-10-23: the calibration tickers are classified by code; managed
    // care by its code is not scored for now, as on the Score page)
    const refused = refusalOf(data.profile);
    if (refused) throw new Error(`not scored: ${refused.what} (${refused.reason})`);
    const industry = industryOf(data.profile);
    return { industry, score: calculateFullScore(data, industry) };
  } finally { console.log = log; console.warn = warn; }
}

export function calibrationData() {
  const snap = loadSnapshot();
  const companies = CALIBRATION_COMPANIES.map((c) => {
    const entry = snap.companies[c.ticker] || { error: { code: 'not-in-snapshot', message: 'not in the snapshot' } };
    let scored = null, scoreError = null;
    if (entry.statements) { try { scored = scoreStatements(entry.statements); } catch (e) { scoreError = e.message; } }
    const expected = c.externalRating ? ratingToScore[c.externalRating] ?? null : null;
    const total = scored ? scored.score.total : null;
    return {
      ...c, entry, scoreError, total,
      name: entry.statements?.profile?.companyName || c.name,
      industry: scored?.industry ?? null,
      categoryTotals: scored?.score.categoryTotals ?? null,
      coverage: scored ? scored.score.coverage.pointsWithInput : null,
      implied: total !== null ? getImpliedRating(total) : null,
      expected, delta: total !== null && expected !== null ? total - expected : null
    };
  });
  return { snapshot: { source: snap.source, fetchedAt: snap.fetchedAt, built: snap.built }, companies };
}
