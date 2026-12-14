// Runs calculateFullScore over the offline fixtures and prints each score.
// Usage: node scoring-engine/verify.js [--json]
// With --json, prints a machine-readable snapshot (used to diff against the
// pre-extraction inline implementation).
import { calculateFullScore, industryOf } from './index.js';
import { BATCH_FIXTURES } from './fixtures/batch-fixtures.js';

const asJson = process.argv.includes('--json');
const realLog = console.log, realWarn = console.warn;
console.log = console.warn = () => {}; // engine emits verbose debug logging

const out = {};
for (const [ticker, data] of Object.entries(BATCH_FIXTURES)) {
    const industry = industryOf(data.profile);
    out[ticker] = { industry, score: calculateFullScore(data, industry) };
}
console.log = realLog; console.warn = realWarn;

if (asJson) {
    console.log(JSON.stringify(out, null, 1));
} else {
    console.log('ticker'.padEnd(20) + 'industry'.padEnd(24) + 'total  raw  liq fin prof scale stab');
    for (const [t, { industry, score: s }] of Object.entries(out)) {
        const c = s.categoryTotals;
        console.log(t.padEnd(20) + industry.padEnd(24) + String(s.total).padEnd(7) + String(s.rawScore).padEnd(5) +
            [c.liquidity, c.financialStrength, c.profitability, c.scale, c.stability].map(x => String(x).padEnd(4)).join('') +
            (s.dataQualityWarning ? ' [DQ warning]' : '') + (s.scale.missing ? ' [revenue missing]' : ''));
    }
}
