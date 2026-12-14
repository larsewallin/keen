// Builds the committed Excel upload template (templates/keen-upload-template-2.xlsx) from statements/upload-layout.js and
// statements/upload-template.js (owner, 2026-10-21: ExcelJS as a devDependency, in this script only). Re-run after any
// change to the template's lines or layout; scripts/upload-template.test.mjs fails when the committed file is stale.
// Also writes the filled fixture (statements/fixtures/upload-xlsx/filled-keen.xlsx, scripts/lib/upload-fixture.mjs), the file
// re-saved by Excel, Google Sheets and Numbers for the reader's fixtures.
// Run: node scripts/upload-template-build.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { workbookBuffer } from './lib/upload-template-xlsx.mjs';
import { TEMPLATE_FILE } from '../statements/upload-layout.js';
import { FIXTURE_TEMPLATE } from './lib/upload-fixture.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(ROOT, TEMPLATE_FILE);
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, await workbookBuffer());
const FIXTURE = 'statements/fixtures/upload-xlsx/filled-keen.xlsx';
fs.mkdirSync(path.join(ROOT, path.dirname(FIXTURE)), { recursive: true });
fs.writeFileSync(path.join(ROOT, FIXTURE), await workbookBuffer({ fill: FIXTURE_TEMPLATE }));
process.stdout.write(`wrote ${TEMPLATE_FILE} and ${FIXTURE}\n`);
