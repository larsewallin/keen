// Runtime data checks on every scored file (data verification phase 2). The same identity and context checks as the
// harness (checks.js), on the statements a file is scored on: the SEC adapter attaches them (it holds the
// companyfacts and submissions), and the file contract computes the identity checks itself for statements that
// arrive without them (the FMP connector, a cache entry from before this change). A failed check never stops or
// changes the score: the Score page flags it ("Data check failed: ...") so a figure that contradicts the filing's own
// arithmetic is never scored silently. Pure; the engine never reads the result.
import { identities, context, extrasAt } from './checks.js';

export const DATA_CHECKS_VERSION = 2;   // 2: revision 42's scale-mismatch check
const brief = (x) => ({ check: x.check, name: x.name, ...(x.field ? { field: x.field } : {}), detail: x.detail });

// statements: canonical statements. gaap / submissions: companyfacts' us-gaap facts and the filer's submissions, when
// the caller has them (the SEC adapter); without them only the identities run, on the statements' own lines.
export function dataChecks(statements, opts = {}) {
    // a fault in a check is reported, never thrown: checking must not stop a lookup or a score
    try { return run(statements, opts); } catch (e) { return { version: DATA_CHECKS_VERSION, error: `data checks could not run: ${e.message}`, passed: 0, failed: [], flagged: [] }; }
}
function run(statements, { gaap = null, submissions = null, faceConfirmsCost = false }) {
    if (!statements?.balance || !statements?.income) return null;
    const end = statements.period?.end;
    const results = [...identities(statements, { ...(gaap && end ? extrasAt(gaap, end) : {}), faceConfirmsCost })];
    if (gaap && submissions && end) {
        // the cover page is not read at runtime (no filing documents are fetched); the facts and EDGAR's filing list are
        results.push(...context(statements, { gaap, submissions }).filter((x) => !/^cover/.test(x.name)));
    }
    return {
        version: DATA_CHECKS_VERSION,
        scope: gaap && submissions ? 'identities and context' : 'identities',
        passed: results.filter((x) => x.status === 'pass').length,
        failed: results.filter((x) => x.status === 'failed').map(brief),
        flagged: results.filter((x) => x.status === 'flagged').map(brief),
        // passes worth saying on the page ("negative gross margin, as filed")
        notes: results.filter((x) => x.status === 'pass' && x.note).map((x) => ({ name: x.name, note: x.note }))
    };
}
