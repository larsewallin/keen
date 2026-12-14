// Company names for display. Run: node src/lib/companyName.test.js
import assert from 'node:assert/strict';
import { displayName, tidyName } from './companyName.js';

let passed = 0, failed = 0;
function test(name, fn) { try { fn(); passed++; console.log(`  ✓ ${name}`); } catch (e) { failed++; console.log(`  ✗ ${name}\n      ${e.message.split('\n')[0]}`); } }
console.log('company names');
test('all-capital SEC names are title-cased', () => {
  assert.equal(displayName("McDONALD'S CORPORATION"), "McDonald's Corporation");
  assert.equal(displayName('WALMART INC.'), 'Walmart Inc.');
  assert.equal(displayName('UNITED AIRLINES HOLDINGS, INC.'), 'United Airlines Holdings, Inc.');
  assert.equal(displayName('EXXON MOBIL CORP'), 'Exxon Mobil Corp');
  assert.equal(displayName('BANK OF THE OZARKS'), 'Bank of the Ozarks');
  assert.equal(displayName('COCA-COLA CO'), 'Coca-Cola Co');
});
test('acronyms, "&" and digits stay as filed', () => {
  assert.equal(displayName('NRG ENERGY, INC.'), 'NRG Energy, Inc.');
  assert.equal(displayName('AT&T INC.'), 'AT&T Inc.');
  assert.equal(displayName('3M CO'), '3M Co');
  assert.equal(displayName('SPECTRUM BRANDS HOLDINGS, LLC'), 'Spectrum Brands Holdings, LLC');
});
test('mixed-case names are shown as filed; empty values pass through', () => {
  assert.equal(displayName('Apple Inc.'), 'Apple Inc.');
  assert.equal(displayName('NextEra Energy, Inc.'), 'NextEra Energy, Inc.');
  assert.equal(displayName(''), ''); assert.equal(displayName(null), null);
});
test('names are trimmed and runs of spaces collapsed, in every case (owner, 2026-10-24)', () => {
  assert.equal(tidyName('  WELLS        FARGO & COMPANY/MN '), 'WELLS FARGO & COMPANY/MN');
  assert.equal(displayName('WELLS        FARGO & COMPANY/MN'), 'Wells Fargo & Company/MN');
  assert.equal(displayName(' Apple\u00a0 Inc. '), 'Apple Inc.');
  assert.equal(displayName('Acme\t\tHoldings'), 'Acme Holdings');
  assert.equal(tidyName(null), null); assert.equal(displayName('   '), '   ');
});
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
