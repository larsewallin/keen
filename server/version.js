// The server's version (owner, 2026-10-28): the scoring revision and the deploy's commit, sent on every /api/contract
// answer and on GET /api/contract?version, so a page left open from an earlier deploy can ask for a reload
// (src/lib/appVersion.js). The commit is Vercel's VERCEL_GIT_COMMIT_SHA, shortened; absent locally.
import { SCORING_REVISION } from '../src/lib/fileContract.js';
import { formatVersion, VERSION_HEADER } from '../src/lib/appVersion.js';

export const buildOf = (env = process.env) => String(env.VERCEL_GIT_COMMIT_SHA || '').slice(0, 12);
export const serverVersion = (env = process.env) => ({ revision: SCORING_REVISION, build: buildOf(env) });
export const versionHeaders = (env = process.env) => ({ [VERSION_HEADER]: formatVersion(serverVersion(env)) });
