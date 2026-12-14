// Page selection (any-format step 0, scripts/anyformat/pages.py, measured: 98.6% of the gold figures on a selected page):
// the primary statements' pages (balance sheet, income statement, cash flows, with continuation pages), the auditor's
// report on the financial statements (going-concern doubt), and up to NOTE_CAP note pages on debt, leases, interest,
// payables and inventory. Pure: from the text of every page (server/documentRead/pdf.js).
export const SELECTION = Object.freeze({ noteCap: 10, maxPages: 40 });
const NUMS = /\(?\$?\s?\d{1,3}(?:,\d{3})+(?:\.\d+)?\)?|\(?\$?\s?\d+\.\d+\)?/g;
const count = (s, sub) => s.split(sub).length - 1;
export function pageScores(text) {
    const l = text.toLowerCase(), n = (text.match(NUMS) || []).length;
    return {
        balance: (3 * l.includes('total assets') + 2 * l.includes('total liabilities') + 2 * l.includes('total current assets') + (l.includes('stockholders') || l.includes('shareholders') || l.includes('equity'))) * (n >= 20),
        income: (2 * (l.includes('net income') || l.includes('net earnings') || l.includes('net loss')) + (l.includes('revenue') || l.includes('net sales') || l.includes('sales')) + 2 * l.includes('per share')
            + (l.includes('income taxes') || l.includes('income tax')) + (l.includes('operating income') || l.includes('operating expenses') || l.includes('costs and expenses'))) * (n >= 15),
        cashflow: (2 * l.includes('operating activities') + 2 * l.includes('investing activities') + 2 * l.includes('financing activities') + l.includes('depreciation')) * (n >= 20),
        notes: (count(l, 'finance lease') + count(l, 'operating lease liabilit') + count(l, 'interest expense') + count(l, 'long-term debt') + count(l, 'current portion')
            + count(l, 'commercial paper') + count(l, 'accounts payable') + count(l, 'trade payables') + count(l, 'inventories')) * (n >= 6)
    };
}
const TITLES = {
    balance: /(BALANCE SHEETS?|STATEMENTS? OF FINANCIAL POSITION|FINANCIAL POSITION|STATEMENTS? OF FINANCIAL CONDITION)/i,
    income: /STATEMENTS? OF (CONSOLIDATED )?(OPERATIONS|INCOME|EARNINGS)(?! AND COMPREHENSIVE)|INCOME STATEMENTS?/i,
    cashflow: /STATEMENTS? OF (CONSOLIDATED )?CASH FLOWS?/i
};
// pdf: server/documentRead/pdf.js pdfPages() of every page. -> { selected, statements, notes, auditor } (page numbers from 1)
export function selectPages(pdf) {
    const N = pdf.pages, texts = [], lines = [], scores = [];
    for (let i = 0; i < N; i++) { texts.push(pdf.text[i + 1] ?? ''); lines.push(pdf.lines?.[i + 1] ?? texts[i].split('\n')); scores.push(pageScores(texts[i])); }
    const nums = (i) => (texts[i].match(NUMS) || []).length;
    const pick = new Set();
    for (const k of ['balance', 'income', 'cashflow']) {
        let best = 0;
        for (let i = 1; i < N; i++) if (scores[i][k] > scores[best][k]) best = i;
        const top = scores[best][k];
        if (top === 0) continue;
        for (let i = Math.max(0, best - 1); i < Math.min(N, best + 2); i++) if (scores[i][k] >= Math.max(3, top / 2) || i === best) pick.add(i);
    }
    // statement titles in the page head (the first 12 lines) with figures on the page: the first two pages per statement,
    // and the page after a balance-sheet title (liabilities and equity often continue there)
    for (const [k, re] of Object.entries(TITLES)) {
        const heads = [];
        for (let i = 0; i < N && heads.length < 2; i++) if (re.test(lines[i].slice(0, 12).join('\n')) && nums(i) >= 15) heads.push(i);
        for (const i of heads) { pick.add(i); if (k === 'balance' && i + 1 < N) pick.add(i + 1); }
    }
    // the report's opinion on the financial statements (not the internal-control report); a private company's auditor's
    // report ("Independent Auditor's Report", "In our opinion") only where no registered firm's report is found
    const auditor = [];
    for (let i = 0; i < N && !auditor.length; i++) if (/REPORT OF INDEPENDENT REGISTERED PUBLIC ACCOUNTING FIRM/i.test(texts[i]) && /opinion on the (consolidated )?financial statements/i.test(texts[i])) auditor.push(i);
    for (let i = 0; i < N && !auditor.length; i++) if (/INDEPENDENT AUDITOR'?S'? REPORT/i.test(texts[i]) && /in our opinion/i.test(texts[i])) auditor.push(i);
    for (const i of auditor) { pick.add(i); if (i + 1 < N) pick.add(i + 1); }
    const statements = [...pick].sort((a, b) => a - b);
    const first = statements.length ? statements[0] : 0;
    const notes = [...Array(N).keys()].filter((i) => !pick.has(i) && i > first && scores[i].notes >= 3)
        .sort((a, b) => scores[b].notes - scores[a].notes || a - b).slice(0, SELECTION.noteCap);
    const selected = [...new Set([...statements, ...notes])].sort((a, b) => a - b).slice(0, SELECTION.maxPages);
    const p1 = (xs) => xs.map((i) => i + 1);
    return { selected: p1(selected), statements: p1(statements), notes: p1(notes.sort((a, b) => a - b)), auditor: p1(auditor) };
}
// The note pages a reading asks for (a note title it names) that were not sent: pages after the first statement page
// (`after`; notes follow the statements) with a line that is the note's heading, and the page after each
export function notePagesFor(pdf, titles, sent, { cap = 6, after = 0 } = {}) {
    const bare = (x) => String(x).toLowerCase().replace(/^note\s+\d+[.:]?\s*(?:[-–—]\s*)?/, '').trim();
    const want = titles.map(bare).filter((t) => t.length >= 4);
    const out = [];
    // a heading: a line that is the title, or starts with it (a numbered note, "Leases (continued)")
    const heading = (line, t) => { const l = bare(line); return l === t || (l.startsWith(t) && l.length <= t.length + 14); };
    for (let n = 1; n <= pdf.pages && out.length < cap; n++) {
        if (sent.includes(n) || n <= after) continue;
        const lines = pdf.lines?.[n] ?? String(pdf.text[n] ?? '').split('\n');
        if (want.some((t) => lines.some((l) => heading(l, t)))) { out.push(n); if (n + 1 <= pdf.pages && !sent.includes(n + 1) && out.length < cap) out.push(n + 1); }
    }
    return [...new Set(out)].sort((a, b) => a - b);
}
