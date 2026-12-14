// Tests for requests.js (wording only). Run: node src/lib/requests.test.js
import assert from 'node:assert/strict';
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: () => null, setItem() {}, removeItem() {}, key: () => null, length: 0 } });
const { roleLabel, evidenceLabel, onCustomerWord, requesterLine, CUSTOMER_WORD_FLAG } = await import('./requests.js');
const { EVIDENCE_LEVELS, REQUESTER_ROLES } = await import('./fileContract.js');

const out = process.stdout.write.bind(process.stdout);
let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; out(`  ✓ ${name}\n`); }
  catch (e) { failed++; out(`  ✗ ${name}\n      ${String(e.message).split('\n').slice(0, 4).join('\n      ')}\n`); }
}
out('\nRequests (wording)\n');
test('every role and evidence level the contract accepts has words; older records say "not recorded"', () => {
  for (const r of REQUESTER_ROLES) assert.doesNotMatch(roleLabel(r), /not recorded/);
  for (const l of EVIDENCE_LEVELS) assert.doesNotMatch(evidenceLabel(l), /not recorded/);
  assert.equal(roleLabel(null), 'role not recorded');
  assert.equal(evidenceLabel(undefined), 'evidence level not recorded');
});
test('only an accepted adjustment on the customer\'s own word is flagged', () => {
  const p = (state, level) => ({ status: { state }, evidence: { level, text: 'x' } });
  assert.equal(onCustomerWord(p('accepted', 'customer-word')), true);
  assert.equal(onCustomerWord(p('requested', 'customer-word')), false);
  assert.equal(onCustomerWord(p('accepted', 'signed-document')), false);
  assert.equal(CUSTOMER_WORD_FLAG, "Accepted on the customer's word, no document");
});
test('requester line: name and role; an older record falls back to the proposer name', () => {
  assert.equal(requesterLine({ requester: { name: 'Acme Ltd', role: 'customer-agent' } }), "Acme Ltd (Customer's agent)");
  assert.equal(requesterLine({ party: 'seller' }), 'seller (role not recorded)');
});
out(`\n${passed} passed, ${failed} failed\n`);
if (failed) process.exit(1);
