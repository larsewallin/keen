// Filed-period age, shared by the file contract and the pages (display only, never scored).
// Whole months from a period end (YYYY-MM-DD) to now; display only, never scored.
export function monthsSince(end, now = new Date()) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(end || '');
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const months = (now.getUTCFullYear() - y) * 12 + (now.getUTCMonth() + 1 - mo) - (now.getUTCDate() < d ? 1 : 0);
  return Math.max(0, months);
}
export const periodAgeLabel = (end, now) => {
  const n = monthsSince(end, now);
  return n == null ? null : `period ended ${end.slice(0, 10)}, ${n} month${n === 1 ? '' : 's'} ago`;
};
