// Captive finance: industrial debt only (owner, 2026-10-22, #196, docs/data-reading-step0-2026-10.md rule A4). A company
// on the reviewed list (data-exceptions.js CAPTIVE_FINANCE) prints its balance sheet's debt by member of one axis: the
// manufacturer (GM's Automotive, Ford's Company excluding Ford Credit, Textron's Manufacturing group) and its finance arm
// (GM Financial, Ford Credit, PACCAR Financial Services, Lennar Financial Services, Textron's Finance group). The finance
// arm's borrowings fund its receivables and leases, so its debt is not the manufacturer's: debt is the members' debt with
// the finance arm left out. Counting the arm (A3) failed the fixed guard; A4 passed. The finance arm is named by the
// reviewed list (the segment the filing itself prints), never by a name pattern.
// Member values come from the printed balance sheet (the R pages: an axis row labelled with the member, then that
// member's lines) or, in the look-back, from SEC's Financial Statement Data Sets (scripts/lookback/captive-finance-build.mjs).

// a balance-sheet borrowing line, by its element (us-gaap or company-specific)
const DEBT = /^(DebtCurrent|LongTermDebt(Current|Noncurrent)?|LongTermDebtAndCapitalLeaseObligations(Current)?|DebtAndCapitalLeaseObligations|DebtLongtermAndShorttermCombinedAmount|ShortTermBorrowings|CommercialPaper\w*|NotesPayable\w*|LoansPayable\w*|LinesOfCredit\w*|LineOfCredit|SeniorNotes\w*|SeniorLongTermNotes|SecuredDebt\w*|UnsecuredDebt\w*|ConvertibleNotesPayable\w*|OtherLongTermDebt\w*|OtherBorrowings|\w*Borrowings)$/;
const NOT_DEBT = /Receivable|Securities|Interest|Issuance|Proceeds|Repayments|FairValue/;
export const isDebtElement = (element) => DEBT.test(String(element || '')) && !NOT_DEBT.test(String(element || ''));
// an interest-expense line, by its element (Ford, GM: InterestExpenseNonoperating; PACCAR's finance arm: its own tag)
const INTEREST = /^(InterestExpense\w*|InterestAndDebtExpense|InterestExpenseDebt|InterestAndOtherBorrowingExpense\w*|\w*InterestExpense)$/;
export const isInterestElement = (element) => INTEREST.test(String(element || '')) && !/Income|Capitalized/.test(String(element || ''));
// the parts due within a year
const CURRENT = /Current$|ShortTermBorrowings|CommercialPaper|LinesOfCreditCurrent/;
const isCurrent = (t) => CURRENT.test(t) && !/Noncurrent/.test(t);
// a member's total line, when printed, is the member's debt
const TOTAL = ['DebtAndCapitalLeaseObligations', 'DebtLongtermAndShorttermCombinedAmount'];
const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z]/g, '').replace(/member$/, '');
const isN = (x) => typeof x === 'number' && Number.isFinite(x);

// One member's debt from its lines ([[element, value]]): its total line where printed; else LongTermDebt when the other
// lines add up to it (Textron prints "Debt" beside its current portion and long-term debt: counted once); else the sum.
export function memberDebt(entries) {
    const m = new Map();
    for (const [t, v] of entries) if (isN(v)) m.set(t, (m.get(t) || 0) + v);
    const tot = TOTAL.find((t) => m.has(t));
    const parts = [...m].filter(([t]) => !TOTAL.includes(t));
    const current = parts.filter(([t]) => isCurrent(t)).reduce((a, [, v]) => a + v, 0);
    if (tot) return { total: m.get(tot), current: Math.min(m.get(tot), current) };
    const ltd = m.get('LongTermDebt');
    const others = parts.filter(([t]) => t !== 'LongTermDebt').reduce((a, [, v]) => a + v, 0);
    const total = isN(ltd) ? (others > 0 && Math.abs(ltd - others) <= 0.01 * Math.abs(ltd) ? ltd : ltd + others) : others;
    return { total, current: Math.min(total, current) };
}

// The member lines of the printed balance sheet on the reviewed axis: [{ member, element, value }]. Live: each axis row
// (element ...Axis, value blank, labelled with the member) heads that member's lines.
export function memberLinesFromFace(balanceRows, record, isLine = isDebtElement) {
    const out = [];
    let ctx = null;
    for (const r of balanceRows || []) {
        if (/Axis$/.test(r.element || '')) {
            // the member is the heading's last part: a nested heading reads "Operating Segments | Ford Credit" (Ford
            // FY2024, the consolidation-items axis inside the segment axis)
            const parts = String(r.label || '').split('|').map((x) => x.trim()), member = parts[parts.length - 1];
            const axisName = (x) => norm(x).replace(/^statement/, '').replace(/axis$/, '');
            const reviewed = record.axes.some((a) => axisName(r.element) === axisName(a));
            ctx = reviewed || (/ConsolidationItemsAxis$/.test(r.element) && parts.length > 1) ? member : null;
            continue;
        }
        if (ctx && isLine(r.element) && isN(r.value)) out.push({ member: ctx, element: r.element, value: Math.abs(r.value) });
    }
    return out;
}
// Look-back: { 'tag|Member': value } (scripts/refs/captive-finance-debt.json)
export const memberLinesFromData = (members) => Object.entries(members || {}).map(([k, value]) => { const [element, member] = k.split('|'); return { member, element, value }; });

// Industrial debt: every member's debt but the finance arm's. null when no member line is printed on the reviewed axis.
// { total, current, members: [{ member, total, finance }], how }
export function industrialDebt(memberLines, record) {
    if (!memberLines?.length) return null;
    const finance = new Set(record.financeArm.map(norm));
    const byMember = new Map();
    for (const l of memberLines) { if (!byMember.has(l.member)) byMember.set(l.member, []); byMember.get(l.member).push([l.element, l.value]); }
    const members = [...byMember].map(([member, entries]) => ({ member, finance: finance.has(norm(member)), ...memberDebt(entries) }));
    const kept = members.filter((m) => !m.finance), left = members.filter((m) => m.finance);
    if (!left.length && !kept.length) return null;
    const total = kept.reduce((a, m) => a + m.total, 0), current = kept.reduce((a, m) => a + m.current, 0);
    const $b = (v) => `$${(v / 1e9).toFixed(1)}B`;
    const how = `industrial debt only (captive finance, reviewed: ${record.ticker}): ${kept.map((m) => `${m.member} ${$b(m.total)}`).join(' + ') || 'no debt printed outside the finance arm'}; finance arm left out: ${left.map((m) => `${m.member} ${$b(m.total)}`).join(', ') || 'none printed'}`;
    return { total, current: Math.min(total, current), members, how };
}

// The income statement's interest lines with the member heading each sits under (null: above every member heading, a
// line of the consolidated statement): [{ member, element, label, value }]
export function interestLinesFromFace(incomeRows, record) {
    const out = [];
    let ctx = null;
    for (const r of incomeRows || []) {
        if (/Axis$/.test(r.element || '')) {
            const parts = String(r.label || '').split('|').map((x) => x.trim()), member = parts[parts.length - 1];
            const axisName = (x) => norm(x).replace(/^statement/, '').replace(/axis$/, '');
            const reviewed = record.axes.some((a) => axisName(r.element) === axisName(a));
            ctx = reviewed || (/ConsolidationItemsAxis$/.test(r.element) && parts.length > 1) ? member : '(other axis)';
            continue;
        }
        if (isInterestElement(r.element) && isN(r.value) && ctx !== '(other axis)') out.push({ member: ctx, element: r.element, label: r.label, value: Math.abs(r.value) });
    }
    return out;
}

// Industrial interest expense (owner, 2026-10-22, decision 2: where debt leaves the finance arm out, interest expense
// must too). The interest lines printed under the manufacturer's members (Ford FY2025: "Interest expense on Company debt
// excluding Ford Credit" under its heading); else the consolidated statement's interest lines (GM FY2018 prints
// "Automotive interest expense" above the member sections, Ford FY2021 "Interest Expense, Other"), less any that repeat a
// finance-arm line (PACCAR prints Financial Services' "Interest and other borrowing expenses" in both places). Only the
// finance arm prints interest: 0. Only for a record whose interest is 'printed' (data-exceptions.js); Textron (one
// consolidated net interest with the Finance group's inside) and Lennar (no interest line): null, the read stands. { total, how }
export function industrialInterest(lines, record) {
    if (record.interest !== 'printed' || !lines?.length) return null;
    const finance = new Set(record.financeArm.map(norm));
    const isFin = (l) => l.member !== null && finance.has(norm(l.member));
    const fin = lines.filter(isFin), members = lines.filter((l) => l.member !== null && !isFin(l));
    const top = lines.filter((l) => l.member === null && !fin.some((f) => f.element === l.element && Math.abs(f.value - l.value) < 0.5));
    const kept = members.length ? members : top;
    if (!kept.length && !fin.length) return null;
    const total = kept.reduce((a, l) => a + l.value, 0);
    const $m = (v) => `$${Math.round(v / 1e6).toLocaleString('en-US')}M`;
    const how = `industrial interest only (captive finance, reviewed: ${record.ticker}): ${kept.map((l) => `${l.member ?? `"${l.label ?? l.element}"`} ${$m(l.value)}`).join(' + ') || 'no interest printed outside the finance arm'}; finance arm left out: ${fin.map((l) => `${l.member} ${$m(l.value)}`).join(', ') || 'none printed'}`;
    return { total, how };
}
// a debt read by the captive-finance rule (the engine's 2.12 limit does not apply to it: owner, 2026-10-22, decision 2)
export const CAPTIVE_STAMP = 'derived: industrial debt only';
