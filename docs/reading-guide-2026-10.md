# The reading guide (any-format reader, build PR 1)

2026-10-22. The owner's answer to question 1 on #184: "the reading guide is Keen's definition per line; where the SEC
path's tag choice differs, list each difference with its effect for my decision; no SEC reader change without the guard
and a revision."

**The guide:** `statements/reading-guide.js`.
- **`GENERAL`:** the general rules.
- **`LINES`:** one definition per upload line. Each has what it includes and excludes, where it is usually printed, and the
  words a citation must carry.
- **`SEC_DIFFERENCES` and `AS_SEC`:** the step-0 cases, below.

**Who uses it:**
- the reader's instructions (build PR 3);
- the review screen's help text (PR 5);
- the out-of-sample measurement (PR 2), which scores the reader against the guide.

`statements/reading-guide.test.js` (in `npm test`) checks three things:
- every template line has exactly one definition;
- every scored line names its citation words;
- the effects below are current.

## The definitions in brief

The full wording is in the module. The points that settle step 0's cases:

- **Revenue:** every operating revenue. "Other income", gains and equity-method income are not revenue, even inside a
  "revenues and other income" total.
- **Net income and equity:** the company's own share. The noncontrolling interest is excluded from both, so ROE pairs
  the parent's income with the parent's equity.
- **Interest expense:** charged to income, including finance-lease interest, after capitalised interest (a utility's
  borrowed-funds allowance), before interest income. The face line wins over a note.
- **Cash:**
  - Restricted cash is not cash.
  - Short-term investments include current marketable securities printed on their own line.
- **Receivables:** every current receivable, net. A consolidated VIE's receivables count; income taxes receivable does
  not.
- **Trade payables:** suppliers only. Payables to equity companies or affiliates count only when labelled as trade.
- **Debt:**
  - Short-term debt is borrowings (receivables financing presented as a borrowing included), current maturities, and the
    current part of finance leases.
  - Long-term debt adds the non-current part of finance leases, also when only the leases note prints it.
  - A part a full set of statements would show but these do not is None, with a flag (question 2).
- **Capital expenditure:** every fixed-asset purchase. That includes equipment bought to lease to others, and an oil and
  gas producer's drilling and its proved and unproved property additions. Business acquisitions and investments are out.
- **D&A:** the cash-flow add-back. Where that add-back carries other items (accretion, "and other"), use the
  depreciation and amortisation the statements print instead.

## Where the SEC path differs: each difference with its effect

### How the effect was measured

The SEC read of the gold company is kept, and only the difference's lines are changed to the printed figures the guide
names. Keen's computed lines (cash and short-term investments, total debt, free cash flow) are then recomputed with the
shared rules, and both versions are scored.

The script is `scripts/reading-guide/sec-differences.mjs`, and its output is `scripts/reading-guide/sec-differences.json`.
It checks that the recorded SEC values are still what the SEC path reads.

This is one company each. If you adopt a difference for the SEC path, it becomes a source-layer rule change: a scoring
revision, through the fixed guard on the whole look-back, with its movers. Until then nothing on the SEC path changes,
and an upload of the same document can differ from the SEC score by the amounts below.

### The differences

Re-measured on scoring revision 45 (2026-10-22, at the merge onto main). Revision 45 moved IDA's `finance-lease-noncurrent`
from −1 to 0, and several SEC scores; the other differences are unchanged.

`proposal` marks the three cases step 0 found ambiguous, where the guide's choice is my proposal. The others follow a
definition already written in CLAUDE.md, the template or the SEC tag chain's own intent. In those cases the SEC path
falls back to a broader tag for one company.

| Difference | Company | Score (SEC → guide) | Change | Points that move |
|---|---|---|---|---|
| `finance-lease-current` | MSFT | 89 → 89 | 0 | 12-month coverage 8.20 → 7.70 |
| `finance-lease-noncurrent` | IDA | 73 → 69 | −4 | debt/EBITDA 6.01 → 4.80 |
| `finance-lease-noncurrent` | XOM | 72 → 72 | 0 | none (109M) |
| `parent-equity` | UNH | 80 → 80 | 0 | none (ROE is information since revision 115) |
| `parent-net-income` | AR | 70 → 70 | 0 | net margin 4.43 → 4.32, ROA 5.51 → 5.36 |
| `parent-net-income` | CAT | 67 → 67 | 0 | none (2M) |
| `restricted-cash` | AR | 70 → 65 | −5 | 12-month coverage 5.41 → 2.11, cash/assets 2.64 → 1.26, quick ratio 3.09 → 1.67 |
| `vie-receivables` | DUK | 67 → 67 | 0 | quick ratio 2.49 → 2.50 |
| `marketable-securities` | KO | 89 → 90 | +1 | 12-month coverage 10.06 → 10.50, quick ratio 5.30 → 5.39 |
| `revenue-other-income` | XOM | 72 → 72 | 0 | net margin 3.93 → 3.95 (the operating margin is information since revision 115) |
| `face-lease-interest` | WMT | 73 → 73 | 0 | none |
| `capex-leased-equipment` (proposal) | CAT | 67 → 66 | −1 | 12-month coverage 3.28 → 2.17, FCF/debt 5.06 → 4.73 |
| `capex-unproved-property` (proposal) | AR | 70 → 69 | −1 | 12-month coverage 5.41 → 3.48 |
| `receivables-financing` (proposal) | VST | 43 → 42 | −1 | debt/EBITDA 4.40 → 3.67, FCF/debt 2.32 → 2.21 |

**Together, per company:** AR 70 → 63 (−7), IDA 73 → 69 (−4), CAT −1, VST −1, KO +1, and no change for MSFT, XOM, UNH, DUK and WMT (revision 120).

### What each difference is

- **`finance-lease-current` (MSFT):** MSFT prints its finance-lease total without the split, and the SEC path counts all
  of it long-term (revision 15's rule). The guide puts the current 4,290M in short-term debt. Total debt is unchanged; the
  12-month coverage's uses rise. Since revision 63 (Technology's own points, owner 2026-10-23) the effect is -1 (it was 0): MSFT, in T1, now scores its 12-month coverage out of 15 points (11.85 before; T1's 12 plus 3 reallocated for now from the cash runway the Master adds), so the same coverage change (current finance-lease principal counted in short-term debt) costs 0.57 points in place of 0.45, and the total rounds one point lower (SEC path 87, the guide's reading 86; since revision 66, T1's gross margin on its own peers, 86 and 85, the effect still -1).
- **`finance-lease-noncurrent` (IDA, XOM):** the finance leases are printed in a note or under another line and not
  tagged. The guide adds them to long-term debt.
- **`parent-equity` (UNH):** the parent's equity tag is not used, so the SEC chain falls back to total equity. The guide
  takes the parent's equity, 94,110M without the 5,980M noncontrolling interest.
- **`parent-net-income` (AR, CAT):** the chain falls back to ProfitLoss, which includes the noncontrolling interest. The
  guide takes net income attributable to the company.
- **`restricted-cash` (AR):** AR prints no unrestricted cash, only 210M restricted. The SEC chain falls back to cash
  including restricted cash. The guide reads cash as 0, which is the largest effect.
- **`vie-receivables` (DUK):** 16M of receivables of VIEs are left out of the SEC read.
- **`marketable-securities` (KO):** KO prints "Marketable securities" (1,934M) beside "Short-term investments" (3,602M),
  and its printed combined cash line includes only the latter. The SEC chain stops at its first tag. The guide counts
  both, so cash and short-term investments go from 13,872M to 15,806M.
- **`revenue-other-income` (XOM):** the SEC path's Revenues tag is "Total revenues and other income". The guide takes
  sales and other operating revenue, 323,905M against 332,238M. Scale is unchanged (both are over $25B).
- **`face-lease-interest` (WMT):** the face prints finance-lease interest of 481M; the SEC path adds a note's tag of 383M.
  The guide follows its "face line wins" rule.
- **`capex-leased-equipment` (CAT, proposal):** CAT prints capital expenditures excluding equipment leased to others
  (2,821M) and that equipment separately (1,465M). The guide counts both, because the cash leaves either way. This bears
  on the Cat Financial gap CLAUDE.md lists.
- **`capex-unproved-property` (AR, proposal):** the SEC path counts proved property acquisitions but not additions to
  unproved properties (129M). The guide counts both.
- **`receivables-financing` (VST, proposal):** VST presents 1,225M of accounts receivable financing as a borrowing in
  current liabilities. The guide counts it as short-term debt.

### Decided as the SEC path already reads them (no score effect)

The reader's instructions change; the SEC path does not.

| Line | Company | The guide's reading |
|---|---|---|
| D&A | MSFT | The add-back "Depreciation, amortization, and other" carries other items, so use the notes' depreciation plus amortisation (39.0 billion) |
| D&A | AR | Accretion is not D&A: use the income statement's depletion, depreciation and amortisation |
| Interest expense | IDA | Interest after the allowance for borrowed funds used during construction (168.2 million) |
| Receivables | IDA | Income taxes receivable is not a receivable for Keen |
| Trade payables | XOM | Payables to equity companies are not trade payables |
| Long-term debt | AAPL | Finance leases printed only in a note are debt (the note page must be read) |
| Inventory | UNH | Inventory inside another current-asset line: the amount the note states |

## Questions for the owner

**Decided (owner, 2026-10-22):** yes to all three. The nine definition differences go into one SEC revision later, through the guard. The three new definitions are accepted. Until that revision, all twelve are known upload-versus-SEC differences, listed on the About page ("Uploads and SEC filings: known differences", built from `SEC_DIFFERENCES`).

For each difference: adopt it for the SEC path (a scoring revision through the fixed guard), or keep the SEC path as it
is and list it as a known upload-versus-SEC difference. The guide stays Keen's definition either way, and the reader
follows it.

1. **The definition cases (9 differences):** finance-lease-current, finance-lease-noncurrent, parent-equity,
   parent-net-income, restricted-cash, vie-receivables, marketable-securities, revenue-other-income and
   face-lease-interest.
   - *Recommendation:* adopt all nine together in one SEC revision, measured through the guard. They are the SEC chain's
     fallbacks and gaps against definitions Keen already states.
   - Only restricted cash moves its company by more than a point.
2. **The three proposals** (capex-leased-equipment, capex-unproved-property, receivables-financing): is the guide's
   choice right?
   - *Recommendation:* yes for all three: the cash leaves, or the borrowing is owed, either way.
   - Measure them in the same revision's step 0, separately from question 1, since they are new definitions rather than
     fallbacks.
3. **Until a revision:** an upload's score may differ from the SEC score by these amounts on the same company. Should
   the upload-equivalence test record these as known differences rather than failures?
   - *Recommendation:* yes, with a pointer to this list.
