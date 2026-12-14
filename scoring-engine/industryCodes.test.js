// Keen's code -> sub-sector file (revision 47, owner 2026-10-22; the Keen Consolidated Master v1.0, work-order step 1):
// the generated file is current with the Master's 'Industry codes' sheet; every SEC SIC code and every NAICS 2022 code maps
// exactly once; the upload picker reads the same file; no scored company moves to another band group in this step; a SIC code
// and its NAICS equivalents in the Census crosswalk land in the same sub-sector, except the listed exceptions (owner, 2026-10-22).
// Run: node scoring-engine/industryCodes.test.js
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { SUBSECTORS, SIC_RANGES, SIC_BLANK, NAICS_PREFIXES, CODE_SOURCES } from './industryCodes.js';
import { sicEntry, naicsEntry, subsectorOf, industryOf } from './classification.js';
import { detectIndustry, detectUtilityType } from './industries.js';
import { SUBSECTOR_CODE_BANDS, codeScopeOf } from './subsectorBands.js';
import { classifyFromSic, classifyFromChoice, SUBSECTOR_CHOICES } from '../statements/sic.js';

const out = process.stdout.write.bind(process.stdout);
let passed = 0, failed = 0;
function test(name, fn) { try { fn(); passed++; out(`  ✓ ${name}\n`); } catch (e) { failed++; out(`  ✗ ${name}\n      ${String(e.message).split('\n').slice(0, 4).join('\n      ')}\n`); } }
const ROOT = new URL('../', import.meta.url).pathname;
const SIC = JSON.parse(fs.readFileSync(`${ROOT}scripts/refs/codes/sec-sic-codes.json`, 'utf8'));
const NAICS = JSON.parse(fs.readFileSync(`${ROOT}scripts/refs/codes/naics-2022-codes.json`, 'utf8'));
const CROSSWALK = JSON.parse(fs.readFileSync(`${ROOT}scripts/refs/codes/sic-naics-crosswalk.json`, 'utf8'));

// The Census crosswalk (1987 SIC -> 2022 NAICS, chained; scripts/refs/codes/sic-naics-crosswalk.json): a SIC code none of
// whose NAICS codes shares its sub-sector, and a NAICS code none of whose SIC codes shares its, each with the sub-sectors
// (owner, 2026-10-22: a SIC code and its NAICS equivalent land in the same sub-sector; the remaining exceptions are listed for
// the owner, docs/scoring-revision-47-2026-10.md). A change that adds or removes one fails here until the list is updated.
const CROSSWALK_EXCEPTIONS = [
    'SIC 1321 E3: 211130 E1',
    'SIC 1481 N2: 213115 N1, 238910 C3, 541360 B2',
    'SIC 1781 C3: 237110 C2',
    'SIC 2045 A3: 311824 P1',
    'SIC 2083 P1: 311213 A3',
    'SIC 2434 N3: 337110 P4',
    'SIC 2517 P4: 321999 N3',
    'SIC 2732 I2: 323117 M1',
    'SIC 3081 M4: 326113 M1',
    'SIC 3087 M1: 325991 M3',
    'SIC 3398 M2: 332811 M1',
    'SIC 3465 M1: 336370 V2',
    'SIC 3579 T3: 333310 M1, 334519 M1, 339940 M1',
    'SIC 3592 M1: 336310 V2',
    'SIC 3647 M1: 336320 V2',
    'SIC 3652 P4: 334610 T3, 512250 I2',
    'SIC 3695 M1: 334610 T3',
    'SIC 3873 P4: 334519 M1',
    'SIC 3931 P4: 339992 M1',
    'SIC 4173 L4: 488490 L5',
    'SIC 4493 L5: 713930 G2',
    'SIC 4725 unlisted: 561520 B2',
    'SIC 4729 unlisted: 488999 L5, 561599 B2',
    'SIC 4741 unlisted: 488210 L5, 532411 B4',
    'SIC 5271 R3: 459930 R2',
    'SIC 5736 R3: 459140 R2',
    'SIC 5921 R2: 445320 R1',
    'SIC 5946 R2: 449210 R3',
    'SIC 5962 R2: 445132 R1',
    'SIC 6091 X1: 523991 X3',
    'SIC 6541 X4: 541191 B2',
    'SIC 6553 X4: 812220 S1',
    'SIC 6712 X3: 551111 X1',
    'SIC 6732 X3: 813211 S3',
    'SIC 7217 S1: 561740 B2',
    'SIC 7221 S1: 541921 B2',
    'SIC 7291 S1: 541213 B2',
    'SIC 7375 T2: 517111 I1, 517810 I1',
    'SIC 7377 T2: 532420 B4',
    'SIC 7378 T2: 449210 R3, 811210 S1',
    'SIC 7383 B2: 516210 I2, 711510 G2',
    'SIC 7384 B2: 812921 S1, 812922 S1',
    'SIC 8072 H3: 339116 H2',
    'SIC 8231 S2: 519210 I2',
    'SIC 8361 S2: 623210 H3, 623220 H3, 623312 H3, 623990 H3',
    'SIC 8399 S2: 813212 S3, 813219 S3, 813311 S3, 813312 S3, 813319 S3',
    'SIC 0741 A2: 541940 B2',
    'SIC 0742 A2: 541940 B2',
    'SIC 0781 A2: 541320 B2, 541690 B2',
    'SIC 0782 A2: 561730 B2',
    'SIC 0783 A2: 561730 B2',
    'SIC 0851 N3: 115310 A2',
    'NAICS 115310 A2: 0851 N3',
    'NAICS 213115 N1: 1481 N2',
    'NAICS 221111 U2: 4911 U1, 4931 U1, 4939 U1',
    'NAICS 221112 U2: 4911 U1, 4931 U1, 4939 U1',
    'NAICS 221113 U2: 4911 U1, 4931 U1, 4939 U1',
    'NAICS 221114 U2: 4911 U1, 4931 U1, 4939 U1',
    'NAICS 221115 U2: 4911 U1, 4931 U1, 4939 U1',
    'NAICS 221116 U2: 4911 U1, 4931 U1, 4939 U1',
    'NAICS 221117 U2: 4911 U1, 4931 U1, 4939 U1',
    'NAICS 221118 U2: 4911 U1, 4931 U1, 4939 U1',
    'NAICS 311213 A3: 2083 P1',
    'NAICS 311811 P1: 5461 R1',
    'NAICS 323117 M1: 2732 I2',
    'NAICS 325991 M3: 3087 M1',
    'NAICS 325992 M3: 3861 M1',
    'NAICS 326113 M1: 3081 M4',
    'NAICS 326212 V2: 7534 S1',
    'NAICS 332811 M1: 3398 M2',
    'NAICS 335921 M1: 3357 M2',
    'NAICS 335929 M1: 3357 M2',
    'NAICS 336370 V2: 3465 M1',
    'NAICS 339116 H2: 8072 H3',
    'NAICS 339992 M1: 3931 P4',
    'NAICS 445132 R1: 5962 R2',
    'NAICS 459930 R2: 5271 R3',
    'NAICS 487210 L4: 4489 L3, 7999 G2',
    'NAICS 487990 L4: 4522 L1, 7999 G2',
    'NAICS 488410 L5: 7549 S1',
    'NAICS 512240 I2: 7389 B2',
    'NAICS 512250 I2: 3652 P4, 8999 B2',
    'NAICS 512290 I2: 7389 B2, 7922 G2',
    'NAICS 519290 T2: 2711 I2, 2721 I2, 2731 I2, 2741 I2, 2771 M1, 7389 B2, 8999 B2',
    'NAICS 525110 X3: 6371 X2',
    'NAICS 525120 X3: 6371 X2',
    'NAICS 531390 X4: 6531 B2',
    'NAICS 532281 B4: 7299 S1, 7819 I2',
    'NAICS 532284 B4: 7999 G2',
    'NAICS 541191 B2: 6541 X4',
    'NAICS 541213 B2: 7291 S1',
    'NAICS 541921 B2: 7221 S1',
    'NAICS 551111 X1: 6712 X3',
    'NAICS 561520 B2: 4725 unlisted',
    'NAICS 561622 B2: 7699 S1',
    'NAICS 561730 B2: 0782 A2, 0783 A2',
    'NAICS 561740 B2: 7217 S1',
    'NAICS 562111 B3: 4212 W2',
    'NAICS 562112 B3: 4212 W2',
    'NAICS 562119 B3: 4212 W2',
    'NAICS 562991 B3: 7359 B4, 7699 S1',
    'NAICS 611511 S2: 7231 S1, 7241 S1',
    'NAICS 621910 H3: 4119 L4, 4522 L1',
    'NAICS 623220 H3: 8361 S2',
    'NAICS 623312 H3: 8361 S2',
    'NAICS 623990 H3: 8361 S2',
    'NAICS 713930 G2: 4493 L5',
    'NAICS 722330 F1: 5963 R2',
    'NAICS 812910 S1: 0752 A2',
    'NAICS 812921 S1: 7384 B2',
    'NAICS 812922 S1: 7384 B2',
    'NAICS 813211 S3: 6732 X3',
    'NAICS 813212 S3: 8399 S2',
    'NAICS 813219 S3: 8399 S2',
    'NAICS 813311 S3: 8399 S2',
    'NAICS 921150 X6: 8641 S3',
    'NAICS 922150 X6: 8322 S2',
];

out('\nrevision 47: the code file\n');
// the Master workbook is Keen's private research file: the open-source copy has no workbook, so the check runs only here
if (fs.existsSync(`${ROOT}docs/bands/Keen Consolidated Master.xlsx`)) test('the generated file is current with the Master\'s \'Industry codes\' sheet (scripts/industry-codes-build.mjs --check)', () => {
    execFileSync(process.execPath, [`${ROOT}scripts/industry-codes-build.mjs`, '--check'], { stdio: 'pipe' });
});
test('the official code lists are recorded with their URL, retrieval date and SHA-256, as the file names them', () => {
    for (const [k, ref] of [['sic', SIC], ['naics', NAICS]]) {
        assert.match(ref.url, /^https:\/\/www\.(sec|census)\.gov\//); assert.match(ref.retrieved, /^\d{4}-\d{2}-\d{2}$/); assert.match(ref.sha256, /^[0-9a-f]{64}$/);
        assert.deepEqual(CODE_SOURCES[k], { url: ref.url, retrieved: ref.retrieved, sha256: ref.sha256 });
    }
    assert.equal(SIC.codes.length, 444); assert.equal(NAICS.codes.filter(([c]) => /^\d{6}$/.test(c)).length, 1012);
});
test('every SEC SIC code maps exactly once: the ranges are sorted and never overlap; no SEC code is left out', () => {
    for (let i = 1; i < SIC_RANGES.length; i++) assert.ok(SIC_RANGES[i][0] > SIC_RANGES[i - 1][1], `ranges ${i - 1} and ${i} overlap`);
    for (const r of SIC_RANGES) { assert.ok(r[0] <= r[1]); assert.ok(SUBSECTORS[r[2]], r[2]); }
    for (const [code] of SIC.codes) {
        const hits = SIC_RANGES.filter((r) => code >= r[0] && code <= r[1]);
        assert.equal(hits.length, 1, `SIC ${code}: ${hits.length} ranges`);
        assert.equal(sicEntry(code).id, hits[0][2]);
    }
    assert.equal(sicEntry('').id, SIC_BLANK); assert.equal(sicEntry(0).id, SIC_BLANK); assert.equal(SIC_BLANK, 'X8');
});
test('every NAICS 2022 six-digit code maps exactly once (the longest listed prefix); every listed prefix holds Census codes', () => {
    const six = NAICS.codes.filter(([c]) => /^\d{6}$/.test(c)).map(([c]) => c);
    for (const c of six) { const e = naicsEntry(c); assert.ok(e && SUBSECTORS[e.id], `NAICS ${c} not mapped`); }
    for (const p of Object.keys(NAICS_PREFIXES)) assert.ok(six.some((c) => c.startsWith(p)), `prefix ${p} holds no NAICS 2022 code`);
});
test('the refused sub-sectors are the Master\'s exclusions with the owner\'s reasons; every other sub-sector has a band group', () => {
    const refused = Object.values(SUBSECTORS).filter((s) => s.status === 'refused').map((s) => [s.id, s.reason]);
    assert.deepEqual(Object.fromEntries(refused), { H4: 'not scored for now', S3: 'not-for-profit', X1: 'financial institution', X2: 'insurer', X3: 'securities, fund or royalty vehicle', X4: 'real estate',
        X5: 'holding company or blank check', X6: 'public administration', X7: 'private household', X8: 'classification needed' });
    for (const s of Object.values(SUBSECTORS)) if (s.status === 'scored') assert.ok(s.group, s.id);
    assert.equal(Object.keys(SUBSECTORS).length, 66);
});
test('revisions 100 and 102: each SIC code\'s group is its sub-sector\'s (the Master\'s), grocers (R1) included since revision 102', () => {
    for (const [lo, hi, id, group] of SIC_RANGES) for (let code = lo; code <= hi; code++) {
        if (SUBSECTORS[id].status !== 'scored') continue;
        if (group !== SUBSECTORS[id].group) assert.fail(`SIC ${code} (${id}): ${group}, the sub-sector's ${SUBSECTORS[id].group}`);
    }
});
test('a SIC code and its NAICS equivalents land in the same sub-sector (the Census crosswalk), except the listed exceptions', () => {
    for (const f of CROSSWALK.files) { assert.match(f.url, /^https:\/\/www\.census\.gov\/naics\/concordances\//); assert.match(f.sha256, /^[0-9a-f]{64}$/); }
    assert.equal(Object.keys(CROSSWALK.sic).length, 1004);
    const sub = (o) => subsectorOf(o)?.id ?? 'unlisted';
    const found = [], from = {};
    for (const [s, ns] of Object.entries(CROSSWALK.sic)) {
        const a = sub({ sic: s });
        for (const n of ns) (from[n] ??= []).push(s);
        if (!ns.some((n) => sub({ naics: n }) === a)) found.push(`SIC ${s} ${a}: ${ns.map((n) => `${n} ${sub({ naics: n })}`).join(', ')}`);
    }
    for (const [n, ss] of Object.entries(from)) {
        const b = sub({ naics: n });
        if (!ss.some((s) => sub({ sic: s }) === b)) found.push(`NAICS ${n} ${b}: ${ss.map((s) => `${s} ${sub({ sic: s })}`).join(', ')}`);
    }
    const listed = new Set(CROSSWALK_EXCEPTIONS), seen = new Set(found);
    assert.deepEqual(found.filter((x) => !listed.has(x)), [], 'new exceptions');
    assert.deepEqual(CROSSWALK_EXCEPTIONS.filter((x) => !seen.has(x)), [], 'listed exceptions that no longer hold');
    // the owner's decisions of 2026-10-22: each pair in one sub-sector
    for (const [sic, naics, id] of [['2452', '321992', 'C4'], ['2670', '322220', 'M4'], ['2673', '322220', 'M4'], ['3960', '339910', 'P4'], ['7841', '532282', 'I2'], ['7370', '519290', 'T2'], ['5171', '424710', 'W1']]) {
        assert.equal(sub({ sic }), id, `SIC ${sic}`); assert.equal(sub({ naics }), id, `NAICS ${naics}`);
    }
});
test('industryOf reads the code file for a company classified by code, the reviewed strings for a reviewed one, the strings for statements read before revision 47', () => {
    assert.equal(industryOf({ sic: '3561', subsector: subsectorOf({ sic: '3561' }), sector: 'Industrials', industry: 'Industrial - Machinery', classification: { source: 'SIC 3561' } }), 'Manufacturing', 'revision 100: M1 on its own group (Industrials until then)');
    assert.equal(industryOf({ sic: '4900', subsector: subsectorOf({ sic: '4900' }), classification: { source: 'SIC 4900' } }), 'Utilities_Regulated', 'revision 100: U1 under SIC 4900 (Manufacturing until then)');
    assert.equal(industryOf({ subsector: subsectorOf({ sic: '4991' }), classification: { source: 'SIC 4991' } }), 'Utilities_Merchant');
    assert.equal(industryOf({ subsector: subsectorOf({ sic: '6798' }), classification: { source: 'SIC 6798' } }), null, 'refused: no band group');
    assert.equal(industryOf({ sector: 'Utilities', industry: 'Independent Power Producers', subsector: subsectorOf({ sic: '4911' }), classification: { source: 'override' } }), 'Utilities', 'a reviewed row wins (VST)');
    assert.equal(industryOf({ sector: 'Consumer Cyclical', industry: 'Restaurants' }), 'Restaurants', 'no sub-sector: the strings');
    assert.equal(industryOf({ subsector: subsectorOf({ naics: '722511' }), classification: { source: 'user' } }), 'Restaurants', 'NAICS: the sub-sector\'s group');
});
test('the upload picker reads the same file: one choice per sub-sector, refused ones marked; a NAICS or SIC code entered is classified by it', () => {
    assert.deepEqual(SUBSECTOR_CHOICES.map((c) => c.id), Object.keys(SUBSECTORS));
    for (const c of SUBSECTOR_CHOICES) assert.equal(!!c.refused, SUBSECTORS[c.id].status === 'refused', c.id);
    assert.equal(classifyFromChoice({ naics: '484121' }).subsector.id, 'W2');
    assert.equal(classifyFromChoice({ sic: '4213' }).subsector.id, 'W2');
    assert.equal(classifyFromChoice({ choice: 'T1' }).subsector.id, 'T1');
    assert.equal(classifyFromChoice({ naics: '524114' }).subsector.status, 'refused');
});

out(`\n${passed} passed, ${failed} failed\n`);
if (failed) process.exit(1);
test('revision 52: a code scope\'s NAICS codes are its SIC codes\' crosswalk equivalents within the sub-sector, and SIC and NAICS land in the same scope', () => {
  const cw = JSON.parse(fs.readFileSync(new URL('../scripts/refs/codes/sic-naics-crosswalk.json', import.meta.url), 'utf8')).sic;
  const sec = JSON.parse(fs.readFileSync(new URL('../scripts/refs/codes/sec-sic-codes.json', import.meta.url), 'utf8')).codes.map(([c]) => c);
  for (const [sub, scopes] of Object.entries(SUBSECTOR_CODE_BANDS)) for (const s of scopes) {
    const sics = Object.keys(cw).map(Number).filter((c) => s.sic.some(([lo, hi]) => c >= lo && c <= hi));
    const expected = [...new Set(sics.flatMap((c) => cw[String(c)]))].filter((n) => naicsEntry(n)?.id === sub).sort();
    assert.deepEqual([...s.naics].sort(), expected, `${sub} ${s.scope}`);
    for (const c of sec.filter((c) => s.sic.some(([lo, hi]) => c >= lo && c <= hi))) {
      assert.equal(sicEntry(c)?.id, sub, `SIC ${c} is in ${sub}`);
      assert.equal(codeScopeOf(sub, { sic: String(c) })?.scope, s.scope);
    }
    for (const n of s.naics) assert.equal(codeScopeOf(sub, { classification: { naics: n } })?.scope, s.scope, `NAICS ${n}`);
  }
  assert.equal(codeScopeOf('M2', { sic: '3350' }), null, 'rolling and extruding: no scope');
});

