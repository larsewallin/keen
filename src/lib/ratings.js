// Calibration stats for the Test results page. The ratings themselves (and the rating -> score scale) are served by
// /api/admin to admins only (server/calibration/), so no rating is in the public bundle.

// diffs: array of (modelScore - expectedScore). Same MAE / within-5 / within-10 definitions the
// old Batch Validation page used.
export function calibrationStats(diffs) {
  const n = diffs.length;
  if (n === 0) return { n: 0, mae: null, withinFive: 0, withinTen: 0 };
  return {
    n,
    mae: diffs.reduce((sum, d) => sum + Math.abs(d), 0) / n,
    withinFive: diffs.filter((d) => Math.abs(d) <= 5).length,
    withinTen: diffs.filter((d) => Math.abs(d) <= 10).length
  };
}
