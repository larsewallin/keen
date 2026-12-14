// The Financial summary's debt sentence (owner, 2026-10-22, must-fix): it follows the score's lease rule (revision 44,
// scoring-engine/leases.js): the operating lease liability counted as debt (ruleEffects.leasesInDebt), the rule applying
// with no lease line read, or operating leases excluded. Presentation only.
import { leasesInDebtApplies, DEBT_TYPES } from '../../scoring-engine/index.js';
import { FINANCIAL_SUMMARY_DEBT_TEXT } from '../content/about.js';
import { linesNotRead } from '../../statements/canonical.js';

const millions = (v) => `$${(v / 1e6).toLocaleString('en-US', { maximumFractionDigits: 0 })}M`;

// Debt to EBITDA and free cash flow to debt where the lease rule applies, no lease liability is filed and none is counted
// (owner, 2026-10-25): the two ratios say so, with the way to add them (an additional-debt entry on the Adjustments tab).
// A missing ratio says why itself. `debtEntries`: the additional-debt entries behind the score shown (none for the Filed
// score). An entry of the lease type (from: 'lease', the operating-lease entry; additionalDebt.js) hides the note; any
// other debt entry keeps it, with "unless the debt you entered includes them". Returns false, 'not filed' or 'unless'.
export const LEASE_NOT_FILED_RATIOS = Object.freeze(['debtToEBITDA', 'fcfToDebt']);
export const isLeaseDebtEntry = (e) => e?.field === 'balance.additionalDebt' && e.from === 'lease';
export function leaseNotFiled(score, fin, k, debtEntries = []) {
  if (!LEASE_NOT_FILED_RATIOS.includes(k) || score?.ruleEffects?.leasesInDebt) return false;
  const debt = debtEntries.filter((e) => e?.field === 'balance.additionalDebt' && !DEBT_TYPES[e.type]?.flagOnly);   // a guarantee's exposure is not in the ratios
  if (debt.some(isLeaseDebtEntry)) return false;
  const r = score?.scores?.[k], L = fin?.balance?.operatingLeaseLiabilities;
  if (!r || r.state === 'missing' || (typeof L === 'number' && Number.isFinite(L))) return false;
  // statements read before the lease line existed: not "not in the filing" (the "Read the 10-K again" flag says so)
  if (linesNotRead(fin).includes('balance.operatingLeaseLiabilities')) return false;
  return leasesInDebtApplies(fin, score.detectedIndustry) ? (debt.length ? 'unless' : 'not filed') : false;
}

export function debtSentence(score, fin, industry) {
  const inDebt = score?.ruleEffects?.leasesInDebt;
  if (inDebt && Number.isFinite(inDebt.lease)) return FINANCIAL_SUMMARY_DEBT_TEXT.counted.replace('{lease}', millions(inDebt.lease));
  return leasesInDebtApplies(fin, industry) ? FINANCIAL_SUMMARY_DEBT_TEXT.notRead : FINANCIAL_SUMMARY_DEBT_TEXT.excluded;
}
