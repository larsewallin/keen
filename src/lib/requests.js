// Requests and signing: wording for requesters, evidence levels and decisions (presentation only).
import { requestState, requestedBy } from './fileContract.js';

export const ROLE_LABEL = { customer: 'Customer', 'customer-agent': "Customer's agent", user: 'You (the user)' };
export const roleLabel = (role) => ROLE_LABEL[role] ?? 'role not recorded';

export const EVIDENCE_LABEL = {
  'sec-filing': 'SEC filing',
  'signed-document': 'Signed or audited document',
  'third-party': 'Third-party source',
  'customer-word': "Customer's own word (no document)"
};
export const evidenceLabel = (level) => EVIDENCE_LABEL[level] ?? 'evidence level not recorded';

// An accepted adjustment resting on the customer's own word, with no document.
export const CUSTOMER_WORD_FLAG = "Accepted on the customer's word, no document";
export const onCustomerWord = (p) => requestState(p) === 'accepted' && p.evidence?.level === 'customer-word';

// "Acme Ltd (Customer)".
export const requesterLine = (p) => {
  const r = requestedBy(p);
  return `${r.name ?? 'name not recorded'} (${roleLabel(r.role)})`;
};

export const STATE_LABEL = { requested: 'Requested', accepted: 'Accepted', rejected: 'Rejected', withdrawn: 'Withdrawn by the requester', lapsed: 'Lapsed' };
