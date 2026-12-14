// File's one Supabase project. The browser app, every server function and every script refuse any other project:
// File and CreditPilot never share a project, a key or a variable name (File's are FILE_SUPABASE_*).
export const FILE_PROJECT_REF = 'yourprojectref000000';
export const FILE_PROJECT_NAME = 'file-credit';

// The project ref of a Supabase API URL (https://<ref>.supabase.co), or null when it is not one.
export function projectRefOf(url) {
  let u;
  try { u = new URL(url); } catch { return null; }
  const m = /^([a-z0-9]{20})\.supabase\.co$/.exec(u.hostname);
  return u.protocol === 'https:' && m ? m[1] : null;
}

// null when url is File's project API URL; otherwise the reason, naming the wrong ref.
export function fileProjectProblem(url) {
  if (!url) return 'FILE_SUPABASE_URL is not set';
  let u;
  try { u = new URL(url); } catch { return 'FILE_SUPABASE_URL is not a URL'; }
  const ref = projectRefOf(url);
  if (!ref) {
    return u.hostname.endsWith('supabase.com')
      ? 'FILE_SUPABASE_URL must be the project API URL (https://<project-ref>.supabase.co), not the dashboard address'
      : `FILE_SUPABASE_URL is not a Supabase project API URL (${u.hostname})`;
  }
  if (ref !== FILE_PROJECT_REF) return `FILE_SUPABASE_URL points to project ${ref}, not Keen's project ${FILE_PROJECT_NAME} (${FILE_PROJECT_REF}); refusing to run`;
  return null;
}
