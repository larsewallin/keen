// ALL user-facing wording for the About page (and the short notices it shares with the sidebar, footer and
// Connectors / Settings pages), in one file for review. No numbers are written here: every {placeholder} is filled
// from the engine's own exports by aboutValues.js, so the text cannot drift from the scoring model.
// Review copy: docs/documentation.md (rendered by scripts/about-copy.mjs). Tests: about.test.js.

import { PRODUCT_NAME } from './product.js';

// the disclaimer (owner, 2026-11-09)
export const DISCLAIMER = "Not a credit rating. For corporates' internal analysis use only. Not for banks or financial institutions.";

// ---------- the notice that appears on every page ----------
// PROVISIONAL: needs legal/FCRA review before launch
export const NOTICE = {
  // owner, 2026-10-27: one disclaimer (the red-outlined box, BETA.banner); the sidebar keeps one short line, the footer a link
  short: '{product} scores companies from their financial statements, not individuals. Not a credit rating.',
  // the Overview's "Not" line on Documentation (reference text)
  full: '{product} scores companies from their own financial statements. It does not score individuals. It is not a credit rating, and {product} is not a credit rating agency. Do not use it as the sole basis for a credit decision.',
  footerLink: 'How {product} scores'
};

// ---------- the About page: reference documentation ----------
// Style: neutral, present tense, definitions, formulas and tables. Every number is a {placeholder} filled from the
// engine's exports or the generated data files (aboutValues.js); the document's structure (tables, entries) is built by
// aboutDocument.js, which the page and docs/documentation.md both render. The product name is {product}.
// Documentation restructure (owner, 2026-10-28): the order is aboutDocument.js's; Input states is a subsection of Data
// sources, the benchmarks are in Industries and benchmarks
export const SECTION_TITLES = {
  overview: 'Overview',
  sources: 'Data sources and process methodology',
  model: 'One model for every source',
  categories: 'Categories and points',
  rules: 'Rules outside the categories',
  ratios: 'Ratios',
  industries: 'Industries and benchmarks',
  validation: 'Validation',
  signals: 'Signals and flags',
  review: 'Review notes',
  adjustments: 'Adjustments and additional data',
  limits: 'Known limitations',
  definitions: 'Definitions',
  questions: 'Questions',
  changes: 'Changes to the rules'
};
// subsection headings and the Coming soon tag (owner, 2026-10-28)
export const SUBSECTION_TITLES = { states: 'Input states', uploads: 'Uploaded statements', placement: 'How a company is placed', industryBlocks: 'Benchmarks by industry', excluded: 'Not scored', monitoring: 'Monitoring', industryRisk: 'Industry risk', positions: 'Benchmark positions' };
export const COMING_SOON = 'Coming soon';

// Score tab (revision 36): each ceiling that holds the score down, as a rule line, and the evidence that could lift it
// revision 38: the Score tab's rule line for debt against cash at a loss ({debt} and {cash} filled per file)
// Revision 113 (owner, 2026-10-27): the rule "At a loss: cash covers debt" (scoring-engine CASH_COVERS_DEBT). `rule` is the
// Score tab sentence, the owner's shorter wording (2026-10-27); the full rule is on About (aboutDocument.js, the Rules table).
export const CASH_COVERS_DEBT_TEXT = {
  line: 'At a loss: cash covers debt (in Liquidity): cash and short-term investments {cash} against debt {debt}',
  lineNoDebt: 'At a loss: cash covers debt (in Liquidity): no debt',
  moved: 'in Liquidity (cash covers debt)',
  rule: 'Debt to EBITDA and free cash flow to debt measure debt against cash flow, so at a loss they aren\'t meaningful and score 0; the cash that covers the debt is scored under Liquidity instead. Near breakeven (up to a {fadeToPlain} margin) the two blend smoothly.'
};
// revision 38's line, for scores from revisions 38-112
export const DEBT_VS_CASH_TEXT = 'Debt against cash at a loss: debt to EBITDA and free cash flow to debt earn {debtVsCashPct}% of their points with no debt, falling in a straight line to none when debt ({debt}) reaches cash ({cash})';
export const CEILING_TEXT = {
  profit85: 'Ceiling: {ceilProfitYears} years of operating profit and operating cash flow needed for {ceil85Plus}+ (at most {ceil85} when the weakest year\'s margin is {rampFrom} or less, rising in a straight line to none at {rampTo})',
  profit70: 'Ceiling: operating profit in the latest year and {ceilProfitOf} of the last {ceilProfitYears} needed for {ceil70Plus}+ (at most {ceil70} at a margin of {rampFrom} or less, rising in a straight line to none at {rampTo})',
  stale: 'Ceiling: fiscal year ended more than {ceilStaleMonths} months before the statements were read, at most {ceilStale}',
  leverage: 'Ceiling: debt to EBITDA past the industry\'s fair point (at most {ceilLeverageFrom} at fair, falling to {ceilLeverage} at poor and beyond)',
  bankruptcy: 'Ceiling: bankruptcy filed (8-K item 1.03), at most {ceilBankruptcy}',
  lowest: 'When several ceilings apply, the lowest counts.',
  notChecked: 'Earlier fiscal years were not read for this score, so the profit-record ceilings hold: add earlier years, or score again, to lift this.',
  // revision 45 (owner, 2026-10-22): an approximate operating income never triggers a ceiling or cap; the line where one would have
  approximate: 'Not applied: {rule} would hold the score at {cap} ({detail}), but only through an approximate operating income (pre-tax income + interest expense), which never triggers a ceiling or cap',
  approximateRules: { profit85: 'the profit record for {ceil85Plus}+', profit70: 'the profit record for {ceil70Plus}+', leverage: 'the leverage ceiling', distress: 'the distress cap' }
};
// revision 45 (brief 2.12, owner 2026-10-22): debt read as 0 with interest expense; the one-click confirmation
// The Financial summary's debt sentence (owner, 2026-10-22, must-fix: it said "operating leases are excluded" for every
// company after revision 44 counted them as debt for the lease-heavy groups). It follows the score's lease rule
// (ruleEffects.leasesInDebt, scoring-engine/leases.js).
export const FINANCIAL_SUMMARY_DEBT_TEXT = {
  counted: 'Total debt includes finance leases, not operating leases. The operating lease liability ({lease}) is added to debt in debt to EBITDA and free cash flow to debt.',
  notRead: 'Total debt includes finance leases, not operating leases. The operating lease liability counts as debt in debt to EBITDA and free cash flow to debt; none is counted on this 10-K.',
  excluded: 'Debt includes finance leases; operating leases are counted as debt where the 10-K files them.'
};
// on debt to EBITDA and free cash flow to debt where the lease rule applies and no lease liability is filed (owner,
// 2026-10-25); "Adjustments tab" is the link
export const LEASE_NOT_FILED_TEXT = { before: 'No operating lease liability in the filing, so none is counted as debt. If the company has leases, add them on the ', link: 'Adjustments tab', after: '.', unless: ', unless the debt you entered includes them.',
  // the Adjustments form, opened from the note's link (an entry of the lease type, no amount: the 10-K's lease note gives it)
  prefill: 'No operating lease liability in the filing: enter the operating lease liability from the 10-K\'s lease note (current and non-current), entered as another liability line moved into debt, so total liabilities stay as filed. Enter the part due within 12 months too.' };

export const DEFINED_ZERO_DEBT_TEXT = {
  limited: 'Debt read as 0 with interest expense of {interestPct}% of revenue: debt to EBITDA and free cash flow to debt keep at most {dzSharePct}% of their points until no borrowings are confirmed on the Adjustments tab',
  confirmed: 'No borrowings: confirmed by {user}, {date}, not documented',
  action: 'Confirm no borrowings',
  actionHelp: 'Debt is read as 0, but the company pays interest. If it has no borrowings, confirm it: one click, recorded under your name and shown on the score as not documented. If it borrows, enter the debt as additional debt instead.'
};
// owner, 2026-10-21 (the capex principle): where D&A stands in for capital expenditure, the user is told it understates it
export const CAPEX_NOTE = 'D&A used in place of capex: actual capex is usually higher.';
// Score tab (revision 42): the older-revision notice names what the current revision changed
// The rules by date, not revision number, in user-facing text (owner, 2026-10-27)
export const RULES_TEXT = {
  scoredUnder: 'Scored under the rules of {date}.',
  scoredUnderEarlier: 'Scored under earlier rules.',
  changed: '{product}\'s rules have changed since this score. Re-score to update it.',
  changedDetail: 'Re-scoring opens the company again from its latest 10-K under the current rules; this score stays as it was.',
  changesLink: 'What changed',
  olderTag: 'older rules',
  olderStat: 'Scored under older rules',
  olderUndated: '{n} from before the rules were dated',
  frequenciesCurrentOnly: 'Event frequencies are measured for the current rules only; re-score to see them.',
  // a score computed by a newer version of the app than the page that shows it (owner, 2026-10-28): reload, not re-score
  updated: '{product} has been updated. Reload the page to see this score with the latest version.',
  updatedApp: '{product} has been updated. Reload the page to use the latest version.',
  reload: 'Reload',
  scoredUnderNewer: 'Scored under newer rules than this page.',
  frequenciesAfterReload: 'Event frequencies are shown after a reload.',
  changesTitle: 'Changes to the rules',
  changesIntro: 'Every change to the scoring rules, newest first, with its date and its revision number (each score records the revision it was computed under). Every change was measured on the look-back before it was adopted (section Validation).'
};
// What each revision changed, for Documentation's "Changes to the rules" (the text after "What changed in revision N: ")
export const REVISION_CHANGES = {
  42: 'What changed in revision 42: the {horizonMonths}-month coverage counts {coverageOcfPct}% of operating cash flow and earns its full points only when cash, short-term investments and committed credit lines alone cover the uses; for companies under {smallBandsBelow} of revenue the cash-to-assets benchmark is lower, and for manufacturers the liabilities-to-assets benchmark looser; a D&A or capital expenditure tag larger than total assets is not read; a score without earlier fiscal years holds the profit-record ceilings. Details on the About page.',
  43: 'What changed in revision 43: the {horizonMonths}-month coverage counts actual capital expenditure, not the lower of capital expenditure and D&A; interest cover of 0 or less scores 0 also when its inputs are derived or approximate. Details on the About page.',
  47: 'What changed in revision 47: each company is placed in a sub-sector by its industry code, and the score names it; scores are unchanged, except where a reviewed classification places a company in another industry. Financial institutions, securities firms, funds and royalty vehicles, insurers (and insurance brokers), real estate owners and real estate investment trusts, holding companies, public administration and not-for-profit organisations are not scored, nor is managed care for now; a company whose code is not listed needs a classification before it is scored. Details on the About page.',
  48: 'What changed in revision 48: the industry-risk multiplier follows the company\'s sub-sector for 26 sub-sectors, each from its own line of the industry data; cruise lines, online travel companies and a parcel carrier are placed in the sub-sector of their business; the benchmarks are unchanged. Details on the About page.',
  49: 'What changed in revision 49: homebuilders and land developers are compared with their own sub-sector\'s benchmarks for debt to EBITDA, EBITDA to interest, liabilities to assets, gross margin and net margin, in place of their industry\'s; the points are unchanged. Details on the About page.',
  50: 'What changed in revision 50: logistics brokers and warehousing are compared on operating margin, waste and environmental services on interest cover, and equipment and vehicle rental on debt to EBITDA with industry data for their own business, in place of the benchmarks they shared with related industries; the points are unchanged. Details on the About page.',
  51: 'What changed in revision 51: chemicals companies are compared on debt to EBITDA with industry data for chemicals, in place of the manufacturing benchmark; the points are unchanged. Details on the About page.',
  52: 'What changed in revision 52: packaging companies are compared on debt to EBITDA and operating margin with industry data for container and paper packaging, steel producers with industry data for steel and primary aluminium and other metal smelters with industry data for mining, in place of the manufacturing benchmark; other metals companies keep their benchmarks, and the points are unchanged. Details on the About page.',
  54: 'What changed in revision 54: manufacturing companies are scored with their industry\'s own weights: the current ratio carries fewer points and the quick ratio more, within the same liquidity total; the benchmarks are unchanged. Details on the About page.',
  55: 'What changed in revision 55: distributors, trucking companies and logistics brokers are scored with their own industry weights within the same category totals; trucking\'s gross margin carries no points; the benchmarks are unchanged. Details on the About page.',
  56: 'What changed in revision 56: some companies whose industry code put them among metals or packaging makers are placed in the sub-sector of their business by a reviewed classification shown on the score (for example aerospace parts, electronic components, household products, building products and wire makers); the benchmarks and points are unchanged.',
  57: 'What changed in revision 57: retailers are scored with their industry\'s own weights within the same category totals; the points of ratios {product} does not score yet are spread over the scored ratios for now; the benchmarks are unchanged. Details on the About page.',
  60: 'What changed in revision 60: business services companies are scored with their industry\'s own weights within the same category totals; the points of ratios {product} does not score yet are spread over the scored ratios for now; the benchmarks are unchanged. Details on the About page.',
  61: 'What changed in revision 61: restaurants are scored with their industry\'s own weights within the same category totals; the points of ratios {product} does not score yet are spread over the scored ratios for now; the benchmarks are unchanged. Details on the About page.',
  62: 'What changed in revision 62: homebuilders are scored with their industry\'s own weights within the same category totals; the points of ratios {product} does not score yet are spread over the scored ratios for now; the benchmarks are unchanged. Details on the About page.',
  63: 'What changed in revision 63: technology companies are scored with their industry\'s own weights within the same category totals; the points of ratios {product} does not score yet are spread over the scored ratios for now; the benchmarks are unchanged. Details on the About page.',
  64: 'What changed in revision 64: software companies with EBITDA of 0 or below are also scored on debt to revenue, an industry ratio, in place of part of debt to EBITDA; for the others those points stay with debt to EBITDA. Details on the About page.',
  65: 'What changed in revision 65: homebuilders are also scored on debt to capital, from industry data for homebuilding, an industry ratio; its points come back from the other financial-strength ratios that carried them for now. Details on the About page.',
  66: 'What changed in revision 66: software companies are compared on gross margin with profitable software companies, by revenue size where there are enough of them, in place of all technology companies; the points are unchanged. Details on the About page.',
  67: 'What changed in revision 67: four companies whose industry code put them in another sub-sector are placed in the sub-sector of their business by a reviewed classification shown on the score: a homebuilder, an industrial distributor, an oil and gas producer and a media company; the benchmarks and points are unchanged.',
  68: 'What changed in revision 68: the statements reader finds more lines a 10-K prints: partnerships\' and LLCs\' equity, short-term investments under further current tags (and marketable securities printed among current assets), homebuilders\' and component-tagged inventory, receivables on an unclassified balance sheet, cost-of-sales lines under other tags, capital expenditure or depreciation printed as zero, and a few debt and interest tags. Details on the About page.',
  69: 'What changed in revision 69: 61 companies are placed in the sub-sector of their business by a reviewed row, each with its 10-K (payments companies with IT services, semiconductor equipment makers with semiconductors, General Electric with aerospace, the power producers with merchant power and others); benchmarks and points are unchanged. Details on the About page.',
  70: 'What changed in revision 70: energy companies are scored with their industry\'s own weights and, where industry data supports it, their own benchmarks; the points of ratios {product} does not score yet are spread over the scored ratios for now. Details on the About page.',
  71: 'What changed in revision 71: utilities are scored with their industry\'s own weights and, where industry data supports it, their own benchmarks; the points of ratios {product} does not score yet are spread over the scored ratios for now. Details on the About page.',
  72: 'What changed in revision 72: healthcare companies are scored with their industry\'s own weights and, where industry data supports it, their own benchmarks; the points of ratios {product} does not score yet are spread over the scored ratios for now. Details on the About page.',
  73: 'What changed in revision 73: 24 companies filed as gas or electric utilities but with no rate regulator are placed by their business, each with its 10-K: LNG and gas companies with midstream, power producers and renewables with unregulated power, and three equipment makers with manufacturing or hardware; benchmarks and points are unchanged. Details on the About page.',
  74: 'What changed in revision 74: consumer products companies are scored with their industry\'s own weights and, where industry data supports it, their own benchmarks; the points of ratios {product} does not score yet are spread over the scored ratios for now. Details on the About page.',
  75: 'What changed in revision 75: vehicle, parts, aerospace and transport-equipment makers are scored with their industry\'s own weights and, where industry data supports it, their own benchmarks; the points of ratios {product} does not score yet are spread over the scored ratios for now. Details on the About page.',
  76: 'What changed in revision 76: railroads, shipping, passenger transport and transport-infrastructure companies are scored with their industry\'s own weights and, where industry data supports it, their own benchmarks; the points of ratios {product} does not score yet are spread over the scored ratios for now. Details on the About page.',
  77: 'What changed in revision 77: airlines are scored with their industry\'s own weights and, where industry data supports it, their own benchmarks; the points of ratios {product} does not score yet are spread over the scored ratios for now. Details on the About page.',
  78: 'What changed in revision 78: lodging, gaming and leisure companies are scored with their industry\'s own weights and, where industry data supports it, their own benchmarks; the points of ratios {product} does not score yet are spread over the scored ratios for now. Details on the About page.',
  79: 'What changed in revision 79: telecom and media companies are scored with their industry\'s own weights and, where industry data supports it, their own benchmarks; the points of ratios {product} does not score yet are spread over the scored ratios for now. Details on the About page.',
  80: 'What changed in revision 80: agriculture companies are scored with their industry\'s own weights and, where industry data supports it, their own benchmarks; the points of ratios {product} does not score yet are spread over the scored ratios for now. Details on the About page.',
  81: 'What changed in revision 81: mining, building-materials and forest-products companies are scored with their industry\'s own weights and, where industry data supports it, their own benchmarks; the points of ratios {product} does not score yet are spread over the scored ratios for now. Details on the About page.',
  82: 'What changed in revision 82: consumer, repair and education services companies are scored with their industry\'s own weights and, where industry data supports it, their own benchmarks; the points of ratios {product} does not score yet are spread over the scored ratios for now. Details on the About page.',
  83: 'What changed in revision 83: contractors are scored with their industry\'s own weights and, where industry data supports it, their own benchmarks; the points of ratios {product} does not score yet are spread over the scored ratios for now. Details on the About page.',
  84: 'What changed in revision 84: nonferrous foundries are scored with general industrial manufacturing, and six companies filed under transportation brokers are placed by their business (railcar leasing, mobility technology, spaceflight, health services, tankers); benchmarks and points are unchanged. Details on the About page.',
  85: 'What changed in revision 85: freight brokers are scored against a gross-margin benchmark from their own industry data; warehouses keep their benchmark. Details on the About page.',
  86: 'What changed in revision 86: drug developers\' and care providers\' profit ratios take their industry\'s weights in full. Details on the About page.',
  87: 'What changed in revision 87: railroads\' free cash flow to debt is measured on industry data for medium-volatility industries and their gross margin is scored; transport-infrastructure companies\' free cash flow to debt follows the same industry data. Details on the About page.',
  88: 'What changed in revision 88: airlines\' gross margin is scored, with net margin and return on assets scaled to make room. Details on the About page.',
  89: 'What changed in revision 89: gaming and leisure operators\' free cash flow to debt is measured on industry data for their industry\'s volatility. Details on the About page.',
  90: 'What changed in revision 90: telecom and media companies\' free cash flow to debt is measured on industry data for their industry\'s volatility, telecom\'s gross margin and media\'s return on equity are scored. Details on the About page.',
  91: 'What changed in revision 91: farms are scored against industry data for farms for leverage, margins and return on assets, and farms\' and agribusiness companies\' free cash flow to debt against industry data for their industry\'s volatility. Details on the About page.',
  92: 'What changed in revision 92: miners\' debt to EBITDA and free cash flow to debt take their industry\'s weights in full; heavy building-materials makers\' free cash flow to debt is measured on industry data for their industry\'s volatility. Details on the About page.',
  93: 'What changed in revision 93: consumer, repair and education services companies\' free cash flow to debt is measured on industry data for their industry\'s volatility; education companies\' gross margin is scored. Details on the About page.',
  94: 'What changed in revision 94: toy and sporting goods makers\' interest cover is measured on industry data for their industry\'s volatility. Details on the About page.',
  95: 'What changed in revision 95: homebuilders\' return on equity and on assets are scored against builders\' own benchmarks. Details on the About page.',
  96: 'What changed in revision 96: waste-management and equipment-rental companies\' leverage, interest cover and (for waste) operating margin are measured against industry data for their own industries. Details on the About page.',
  97: 'What changed in revision 97: in nine sub-sectors (trucking, warehousing and logistics, equipment rental, refining, building materials, vehicle manufacturers, personal and repair services, education and social services, commodity food processing) some ratio benchmarks move half way toward the levels in industry data for private companies. Details on the About page.',
  120: 'What changed in revision 120: four corrections to how the statements are read: a loan tagged twice is counted once, a loan shown only in a note is counted when it is the only borrowing, an income statement titled comprehensive income is read, and an operating income line under an unusual tag is read as printed rather than estimated. Details on About.',
  119: 'What changed in revision 119: regulated utilities are compared on debt to EBITDA with their industry data as given, on the same scale as their interest cover and free cash flow to debt, one step less strict than before; unregulated power companies keep their own weights within each category. Details on About.',
  118: 'What changed in revision 118: regulated utilities keep their own weights within each category, in place of the utilities industry\'s set shared with unregulated power; the category totals are unchanged. Details on About.',
  117: 'What changed in revision 117: the {horizonMonths}-month coverage counts {coverageDividendPct}% of last year\'s dividends among the uses, as it counts {coverageOcfPct}% of operating cash flow among the sources: under stress both are assumed to halve. No score is lowered by it. Details on About.',
  116: 'What changed in revision 116: the weights within each category are set by industry, one set for each of the 18 industries (the mean of its sub-sectors\' weights), in place of a set per sub-sector; debt to revenue (software) and debt to capital (homebuilders, regulated utilities) leave the score, their points with the other financial-strength ratios.',
  115: 'What changed in revision 115: a simpler score. Return on equity, the operating margin and working capital to assets are shown as information, their points spread over the other ratios of their category; debt to tangible net worth, the leverage tail, liabilities to assets at 0 at negative equity and the code-specific benchmarks for steel, smelters, heavy building materials and leisure goods are removed.',
  114: 'What changed in revision 114: Liquidity also scores payable days: their change on the year and their level against peers, where the 10-Ks give payables and cost of revenue, with points from the current ratio, quick ratio and cash to assets.',
  113: 'What changed in revision 113: Debt to EBITDA and free cash flow to debt are not meaningful at a loss: with debt they score 0 at EBITDA (or free cash flow) at or below 0, on a margin ramp near breakeven. Where cash and short-term investments covering debt score more, those points are scored in Liquidity as "At a loss: cash covers debt", in full up to a 2% margin and fading out by 6%.',
  112: 'What changed in revision 112: Retailers, restaurants, wholesalers and contractors are also scored on debt to tangible net worth (total liabilities over equity less goodwill and intangibles), with 40% of the points of liabilities to assets; every other score shows it as information.',
  111: 'What changed in revision 111: Utilities are scored on their own cash to assets and liabilities to assets benchmarks, from utilities\' industry data, instead of the benchmarks shared across every industry.',
  110: 'What changed in revision 110: The two earlier years read from the earlier 10-Ks now carry their cost of revenue, receivables, inventory and payables. No score changes.',
  109: 'What changed in revision 109: Contractors are scored on their own industry\'s operating cash flow ratio, current ratio, retained earnings / assets, working capital / assets benchmarks, from contractors, instead of benchmarks shared with other industrial companies.',
  108: 'What changed in revision 108: Trucking and logistics companies are scored on their own industry\'s operating cash flow ratio, current ratio, quick ratio, retained earnings / assets, working capital / assets benchmarks, from trucking and logistics companies, instead of benchmarks shared with other industrial companies.',
  107: 'What changed in revision 107: Consumer and other services companies are scored on their own industry\'s operating cash flow ratio, current ratio, quick ratio, retained earnings / assets, working capital / assets benchmarks, from consumer and other services companies, instead of the manufacturing benchmarks.',
  106: 'What changed in revision 106: Mining and materials companies are scored on their own industry\'s operating cash flow ratio, current ratio, quick ratio, retained earnings / assets, working capital / assets benchmarks, from mining and materials companies, instead of the manufacturing benchmarks.',
  105: 'What changed in revision 105: Aerospace and defense companies are scored on their own industry\'s operating cash flow ratio, current ratio, quick ratio, retained earnings / assets, working capital / assets benchmarks, from aerospace and defense companies, instead of benchmarks shared with other industrial companies.',
  104: 'What changed in revision 104: hotels and lodging are scored on their own current ratio, quick ratio and working capital to assets benchmarks, from lodging companies, instead of benchmarks they shared with unrelated companies.',
  103: 'What changed in revision 103: substantial doubt about the company\'s ability to continue as a going concern, stated in the 10-K, caps the score at 24; a 10-K that says the doubt was resolved, or speaks of an earlier year\'s doubt, is not read as stating it. Details on the About page.',
  102: 'What changed in revision 102: grocers are scored on the retail benchmarks, with operating leases in debt and the lease cost added back to EBITDA. Details on the About page.',
  101: 'What changed in revision 101: operating lease liabilities count as debt in every industry, and debt to EBITDA adds the operating lease cost back to EBITDA, as is standard in credit analysis; where a 10-K does not give the lease cost, EBITDA stays as filed and the ratio says so. Details on the About page.',
  100: 'What changed in revision 100: every industry code is scored on its own sub-sector\'s benchmarks (regulated utilities, general manufacturing, apparel and tobacco among others); grocers keep their benchmarks for now. Details on the About page.',
  99: 'What changed in revision 99: an accumulated deficit (retained earnings at or below 0) scores 0 on retained earnings to assets; equity at or below 0 scores 0 on return on equity, whatever the earnings; debt to EBITDA earns all its points only at the strictest level of each industry\'s benchmarks; return on equity and the operating margin count in Profitability. Details on the About page.',
  98: 'What changed in revision 98: farms\' current ratio is measured against industry data for farms. Details on the About page.',
  46: 'What changed in revision 46: debt is read where a balance sheet prints it without a current-liabilities section (homebuilders and equipment makers, for example) or only by related party; a clearing house\'s margin deposits are not counted as debt; banks that name their loans line differently are recognised and refused; insurers, securities brokers and dealers, and real estate investment trusts are not scored yet. Details on the About page.',
  45: 'What changed in revision 45: the small-revenue ceiling is removed; the profit-record ceilings and the distress and negative-equity caps read margins on a straight line from {rampFrom} (the rule in full) to {rampTo} (none) instead of a sign, each year on its own; an approximate operating income never triggers a ceiling or cap; debt read as 0 while interest expense is above {dzInterestPct}% of revenue keeps at most {dzSharePct}% of the leverage ratios\' points until no borrowings are confirmed; debt to EBITDA\'s industry benchmarks are one step stricter; a manufacturer\'s finance arm (such as a car maker\'s lending business) is left out of its debt; an operating lease liability not tagged is read from the lease maturity table; a revenue figure of 0 or below is skipped for the next revenue line. Details on the About page.',
  44: 'What changed in revision 44: past their industry\'s poor point, debt to EBITDA and free cash flow to debt keep at most {tailShare}% of their points on the high-yield scale (it was the fair point); for retail, restaurants, airlines and transport, operating lease liabilities count as debt. Details on the About page.',
};
// revision 42: the leverage tail's rule line on the Score tab; the second part when Financial strength is reweighted
export const LEVERAGE_TAIL_TEXT = {
  line: 'Of which leverage tail, inside Financial strength (leverage ratios past "poor" fade on the high-yield scale)',
  scaled: 'scaled ×{reweight} with the category\'s other points'
};
// owner, 2026-10-21 (brief 2.2): the partial-data note, one line per missing input, with its measured label-change rate
// (src/content/partialDataRates.js, generated) or "not yet measured"
export const PARTIAL_DATA_TEXT = {
  earlierYears: 'earlier fiscal years',
  cashFlowStatement: 'the cash-flow statement',
  line: (label, notProvided, pct) => `Partial data: ${label} ${notProvided ? 'not provided' : 'missing'}. ${pct === null ? 'Its effect on the label is not yet measured' : `On listed companies, leaving it out changed the score's label in ${pct}% of cases`}`
};
export const POSITIVE_IMPACT = {
  title: 'The following could have a positive impact on the score:',
  profit85: 'A record of operating profit and operating cash inflow in each of the last {ceilProfitYears} years: earlier statements (private statements accepted) or a restatement of a one-time item',
  profit70: 'Operating profit in the latest year and {ceilProfitOf} of the last {ceilProfitYears}: earlier statements (private statements accepted) or a restatement of a one-time item',
  stale: 'Newer statements: the next 10-K or interim statements',
  leverage: 'Debt repaid after year-end',
  creditLines: 'Undrawn committed credit lines',
  missingLine: 'Filling in',
  upTo: 'up to',
  note: 'Each effect is a dry run on a copy: the score once the evidence is entered on the Adjustments tab and signed. Nothing is applied until then.',
  lineNames: { 'income.interestExpense': 'interest expense', 'income.operatingIncome': 'operating income', 'cashFlow.depreciationAndAmortization': 'D&A', 'cashFlow.capitalExpenditure': 'capital expenditure',
    'balance.totalDebt': 'debt', 'balance.shortTermDebt': 'short-term debt', 'balance.netReceivables': 'receivables', 'cashFlow.operatingCashFlow': 'operating cash flow', 'income.revenue': 'revenue', 'balance.totalCurrentLiabilities': 'current liabilities' }
};
// About page (revision 36): the ceilings measured in step 0 and not adopted, with the reason (numbers in ceilingsData.js)
export const REJECTED_CEILINGS = {
  fewYears: ['Fewer than three fiscal years filed', 'Lowered mostly companies that went on to survive; a significant decline over all years at the shorter horizon and in the out-of-sample years at the longer one.'],
  runway: ['Operating cash outflow: tiers by cash runway', 'A significant decline at both horizons: the distress cap already bounds companies burning cash, by their 12-month coverage.'],
  tinyRevenue: ['Revenue under the smallest Scale step', 'Lowered only companies that went on to survive; a significant decline at both horizons.'],
  incomplete: ['Too few points with an input', 'Bound a handful of companies, all of which went on to survive; a decline too small to matter but significant at both horizons, and the incomplete-data flag already says it.'],
  revenueDrop: ['Revenue falling sharply year on year', 'Lowered only companies that went on to survive; a significant decline at both horizons.'],
  goingConcern: ['Going-concern doubt', 'An earlier variant failed the guard in the out-of-sample years; the going-concern cap adopted since (section Rules) passes it, on the corrected reading (a doubt the 10-K says was resolved, or one about an earlier year, no longer counts).'],
  signals: ['8-K triggering event, delisting notice, non-reliance, material weakness, late 10-K', 'Each fails the guard at one horizon or both; item codes alone also catch events that are not about credit (a warrant delisting). They stay signals.']
};

export const TEXT = {
  review: [
    'Review notes help you review a score: what to look at, not a restatement of the score. They are display only: they never change a score, and an adjustment they mention is never applied.',
    '{product}\'s fixed rules produce the findings, each with its trigger and the rows it rests on; no AI decides them. An AI language model then writes the findings as short notes in order of importance, grouped by section, and adds nothing of its own.',
    'Before the notes are shown, {product} checks every note against its finding: each number must appear in the rows or facts it cites, comparisons must name their basis (points lost or share of the maximum), a ratio must be named with its own category, and no forecast or outside name may appear. Notes that fail are not shown. The effect of an adjustment ("up to") comes from {product}\'s own dry run on a copy of the statements, never from the AI.'
  ],
  overview: [
    '{product} scores short-term trade-credit risk: a score from 0 to {maxTotal} for a company, computed from its financial statements. The score is a fixed, published function of those statements and the date they are read: the same filings, read on the same date, give the same score (a few rules look at the two earlier annual reports and at how old the statements are when read).',
    'This beta scores US companies from their annual 10-K filings with the SEC, to demonstrate and test the scoring model. Planned for the next update: quarterly statements and uploading private companies\' financial statements. More data sources will be added as connectors (see Connectors).',
    'A higher score corresponds to a lower measured frequency of hard credit events in the {horizonMonths} and {horizonLongMonths} months after the 10-K is filed (section Validation). The score describes the filed statements; it is not a forecast of a specific event.'
  ],
  overviewFacts: [
    ['Range', '0 to {maxTotal}, a whole number.'],
    ['Input in this beta', 'The annual statements of the latest 10-K or 10-K/A, read from SEC EDGAR.'],
    ['Outcome measured', 'A hard event: {hardEventDef}, within {horizonMonths} and within {horizonLongMonths} months after the 10-K filing date.'],
    ['Horizon', 'Short-term trade credit: the exposure runs past a year from the filing (statements up to a year old at the decision, a receivable term, then the time until non-payment becomes a filed event). Event frequencies are measured at {horizonMonths} and {horizonLongMonths} months.'],
    ['Rules', 'Those of {rulesDate}. Every score records the rules it was computed under (section Changes to the rules).']
  ],
  sources: [
    'Statements come from the SEC\'s structured data for the company (XBRL company facts) and its filing index. The period is the fiscal year of the latest 10-K or 10-K/A: the year-end is the latest balance-sheet date in that filing, and each income and cash-flow figure is the one-year value ending on that date. Only US filers reporting in US dollars are read; other filers are refused with a stated reason.',
    'Each line is read from standard US GAAP tags in a fixed order of preference. When the printed statement in the filing uses a different tag for the same line, the printed one is read. Key lines still blank after the tags (depreciation and amortization, capital expenditure, borrowings, receivables, retained earnings, operating income, interest expense, cost of revenue) are read from the printed statement by their position and label, with plausibility checks; a balance sheet that prints no receivables line reads 0. A statement the filing\'s rendering does not hold is not read this way. Every line records the tag or rule it came from, shown on the Data sources tab.',
    'Debt includes finance leases. In every industry, the operating lease liability counts as debt in debt to EBITDA and free cash flow to debt where the filing gives it (read from the lease maturity table when the filing does not tag the liability), and debt to EBITDA then adds the operating lease cost back to EBITDA; where the filing gives no lease cost, EBITDA stays as filed and the ratio is marked as possibly understated. A lease liability above total assets is not read and fails a data check. Free cash flow, short-term debt and the {horizonMonths}-month coverage stay as filed. A manufacturer that prints its debt by business beside a finance arm (a car maker\'s lending business, for example) is scored on the manufacturer\'s debt and interest expense only: the finance arm\'s borrowings fund its loans and leases. The companies this applies to are a reviewed list. Borrowings due within one year are short-term debt even when the filer classifies them as long-term because a credit line backs them.',
    'When capital expenditure is not filed but depreciation and amortization is, D&A stands in for maintenance capital expenditure in the {horizonMonths}-month coverage, and free cash flow is operating cash flow minus D&A; both are labelled approximate. D&A used in place of capex: actual capex is usually higher.',
    'A score with a missing input carries a partial-data note: each missing line, with how often leaving that line out changed the score\'s label on listed companies (measured on the look-back), or "not yet measured". On uploaded statements a line marked "not provided" scores 0 on every ratio that reads it, and is listed with the line to add.',
    'A depreciation and amortization or capital expenditure figure larger than total assets is a tag filed at the wrong scale: it is not read, and the largest of the other candidates is; with none left, the line is blank. This rule is skipped when the balance sheet itself is at another scale from the income statement (total assets below revenue divided by {scaleMismatchTimes}), which fails a data check instead.',
    'When a filing has no operating-income line, operating income is revenue minus total costs and expenses where that differs from pre-tax income; else gross profit minus the operating-expense lines printed between gross profit and pre-tax income, when those lines and the non-operating ones add up exactly to the printed pre-tax income; else pre-tax income plus interest expense (labelled approximate). On {approxN} companies that report all three, the approximation differs from reported operating income by {approxMedian}% at the median and by up to {approxP90}% for nine in ten.'
  ],
  sourcesChecksIntro: 'The statements are checked at four levels:',
  // One model for every source (owner, 2026-10-19): the principles, then the plan (no dates)
  model: '{product} scores a company the same way whatever its statements come from: an SEC filing, an uploaded statement or a data provider.',
  modelPrinciples: [
    'One standard statement. Every source is translated into the same standard statement: {canonicalLines} scored lines, {canonicalInfoLines} non-scoring lines (net PP&E, depreciation, the current part of operating lease liabilities, and the lines of the industry ratios under review: operating lease cost, contract assets and liabilities, goodwill, other intangibles, capitalised software, exploration expense, oil and gas impairments, the change in operating working capital, current maturities of long-term debt, cash taxes paid), and the prior year-end values of the balance-sheet lines, each with {product}\'s own definition: for example, EBITDA is operating income plus depreciation and amortization; debt includes borrowings and finance leases, and operating lease liabilities only for retail, restaurants, airlines and transport; interest is the gross interest expense (a net figure, labelled approximate, only when a filing gives no gross one). A provider\'s own ratios or EBITDA are never used.',
    'One set of rules. The score is computed only from that standard statement, with the same ratios, industry benchmarks, ceilings and adjustments for every source.',
    'Every line is traceable. Each line records where it came from and whether it was reported, derived from other lines or estimated. For a 10-K that is the tag or the printed line that held it; the audited annual statements are the basis. For uploads and providers (planned), the document and page or the provider\'s field, and the basis of the statements (audited, reviewed, compiled or management accounts).',
    'Missing is shown, never guessed. A line a source does not provide is marked missing, its points are not counted, and the score shows how many of {maxTotal} points had an input. You can fill it in on the Adjustments tab, and the change is recorded.',
    'A new source must match. Before a source is used, the same companies are scored through it and through their SEC filings; the scores must agree within a stated tolerance, and every difference is traced to a line.',
    'Different accounting rules are converted, not mixed. Statements under other standards are mapped to {product}\'s definitions (for example, IFRS lease liabilities are taken out of debt and lease payments out of EBITDA); figures stay in the reported currency. No conversion is built yet: in this beta, statements under IFRS or in a currency other than US dollars are refused.'
  ],
  uploadDifferencesTitle: 'Uploads and SEC filings: known differences',
  uploadDifferences: 'An uploaded document is read with {product}\'s definition of each line. On a few points the SEC path still reads a filing\'s tags differently; those points will move to the SEC path together in one change to the rules, tested on past outcomes first. Until then an upload of a company\'s 10-K can score differently from the same company read from SEC, where the filing has one of these items:',
  modelNextTitle: 'Planned',
  definitionsIntro: 'Plain definitions of the terms this page uses. On the page, the first use of each term links here.',
  modelNext: [
    'Quarterly statements: trailing twelve months from the latest 10-K and the 10-Q filings since, measured on the look-back before they count (the staleness of the figures and the {horizonMonths}-month liquidity coverage both change).',
    'Private companies: statements uploaded by the user, checked at upload (the balance sheet balances, totals, signs, units), with a list of missing figures to fill in; figures derived where two years of statements allow it, labelled; no score below a minimum share of points with an input; the statements\' quality shown (audited, reviewed, compiled, management-prepared).',
    'Foreign filers (20-F and 40-F, IFRS): converted into the standard statement, as above.',
    'Accounting connectors: statements read from a company\'s accounting system, through the same reader rules.',
    'Event frequencies for new kinds of companies (private companies, foreign filers): measured as outcome data accumulates, from payment experience entered by users and from filed events.'
  ],
  sourcesFailed: 'A failed runtime check is shown above the score as "Data check failed" and as a high flag. The score is computed and shown unchanged; the flag names the figure that contradicts the filing.',
  states: [
    'Every scored ratio has an input state. The state sets how the ratio is scored and whether its points count as having an input.',
    'Reweighting: a not-applicable ratio is left out of its category, and the category\'s maximum is spread over its other ratios in proportion to their points. A category\'s points = the sum of its applicable ratios\' points × category maximum ÷ the sum of their maximum points. The total maximum stays {maxTotal}.',
    'Coverage: the score reports the points that had an input, out of {maxTotal}. A missing ratio\'s points (after reweighting) do not count; not-applicable points, reweighted onto ratios with inputs, do.'
  ],
  ratios: [
    'One entry per ratio, grouped by category. Balance-sheet figures are at the fiscal year-end; income and cash-flow figures cover the fiscal year. Ranking accuracy: how well the ratio\'s points rank the companies that had a hard event within {horizonMonths} months on the look-back (section Validation), all years and the filings of {outOfSampleFrom} to {lastYear}. An AUC of 0.5 means no separation between companies that had an event and companies that did not.',
    'Benchmark scoring: at or beyond the excellent point a ratio earns all its points; at good {goodShare}%, at fair {fairShare}%, at poor {poorShare}%; in a straight line between them. Past poor the points fall at the same pace and reach 0 at {pastPoorWidths} times the gap between fair and poor beyond it (section Rules).'
  ],
  informationIntro: 'Shown with the ratios, no points:',
  categories: [
    'The score is the sum of five category scores, each capped at its maximum. The maximums are fixed weights: liquidity and financial strength carry most of the points because the score is about short-term trade credit, where the capacity to meet near-term obligations matters more than long-term profitability.',
    // revision 113 (owner, 2026-10-27)
    'One exception: at or near a loss, up to the points of debt to EBITDA and free cash flow to debt move from financial strength to liquidity with the rule "At a loss: cash covers debt" (section Rules); each score\'s maximums still add up to {maxTotal} and are shown on its score.',
    'The weights were reviewed on the look-back population: a ratio whose points did not separate companies with and without a hard event was moved to information and its points were given to the other ratios of its category in proportion to their points; a ratio that duplicated another was moved the same way. Each such change was accepted only if it passed the look-back guard (section Validation). The measured AUC of each category\'s points is shown below.'
  ],
  // owner, 2026-10-28: each sub-sector's points are with its benchmarks (one place)
  categoriesIndustryPoints: 'The points above are the general ones. Each industry weighs the ratios within a category by its own set of points, and regulated utilities and unregulated power each by their own; a set can move points between Financial strength and Profitability, whose sum stays the same. The points and the category maximums are {pointsSource}. Each sub-sector\'s points are listed with its benchmarks (section Industries and benchmarks). Where payable days are read, their two items take {dpoTotalPts} points from the current ratio, the quick ratio and cash to assets, inside Liquidity.',
  // owner, 2026-10-23: why some ratios are shown without points, and why they are still shown
  categoriesNoPoints: 'Some ratios are shown without points, for one of four reasons: they were tested on the look-back and did not separate companies that went on to have a hard event from those that did not (receivable days, the turnovers, the cash conversion cycle); they duplicate a scored ratio, so scoring both would count the same thing twice (net debt to EBITDA beside debt to EBITDA); the look-back holds too few failures to test them (cash net of air traffic liability, for airlines); or they are under review for a sub-sector (industry ratios under review, section Ratios), waiting for a reliable reading of their lines or for benchmarks. They are still shown because they give a credit analyst context the score leaves out: how fast customers pay, how long stock sits, and how a sub-sector\'s own measures read for this company.',
  // Industries and benchmarks (owner, 2026-10-28): users see the industries and their sub-sectors only, every benchmark,
  // point and industry risk of a sub-sector from the engine (aboutDocument.js industries())
  industries: [
    'Each company is scored on the benchmarks, points and industry risk of its sub-sector. There are {industryCount} industries and {subsectorCount} scored sub-sectors; each one\'s benchmarks, points and industry risk are below. They come from {industryData}, except the values marked {assessment}: values set by {product} where no industry data exists, reviewed when data becomes available.',
    '{product} reserves the right to update the benchmarks as industry data is updated.'
  ],
  placement: [
    ['Industry code', 'The SEC\'s code for a filer (its SIC code), or the code given with uploaded statements.'],
    ['Industry and sub-sector', 'Each code belongs to one sub-sector, and each sub-sector to one industry. The score names the sub-sector.'],
    ['Reviewed placements', 'Where a company\'s code does not describe its business, a reviewed placement, checked against its 10-K, puts it in the sub-sector of its business; the score shows it.'],
    ['Not scored', 'Some sub-sectors are refused by their code (below), with the reason shown in place of a score.']
  ],
  industryBlocks: 'Open an industry to see its sub-sectors. For each sub-sector: its industry risk and multiplier, its points by category, and for every scored ratio its points and its benchmarks (excellent, good, fair, poor). Where a ratio\'s benchmarks depend on the company\'s revenue, each revenue size band has its own row. A benchmark that is {assessment} is marked on its row, with the points it applies to; the points and the industry-risk multipliers are marked in their headings. Revenue (Scale) is scored the same way in every industry (section Categories and points).',
  industriesExcluded: 'These sub-sectors are refused by their industry code, with the reason shown in place of a score.',
  newRatiosIntro: 'Industry ratios under review: ratios that matter for a sub-sector, shown on the Score tab as information, with no points. Each lists the sub-sectors it is shown for, why it matters there, and why it has no points yet. Once a ratio passes the reliability check of its lines and has benchmarks, it can be scored for that sub-sector, through the look-back guard.',
  rulesIntro: 'These rules act on single ratios or on the total. Each one that applies to a company is shown on its Score tab with its effect.',
  // revision 36 (owner's policy decision, 2026-10-19)
  ceilings: [
    'After the categories, the industry adjustment and the caps above, a few ceilings limit the total; when several apply, the lowest counts. They are a policy choice, not a measured improvement: a score of {ceil70Plus} or more, and of {ceil85Plus} or more, has to be earned by a record of operating profit and operating cash flow, so that one strong category (no debt, a lot of cash) cannot carry a company that is losing money to a high score.',
    'A score without earlier fiscal years (read before these ceilings existed, or uploaded with one year) holds both profit ceilings: missing history never raises a score. Adding earlier years, or scoring the company again, lifts them.',
    'The profit-record ceilings and the distress and negative-equity caps read the size of a loss, not only its sign: each test is a margin (operating income, operating cash flow, EBITDA or free cash flow over revenue, or equity over total assets), and the limit holds in full at {rampFrom} or less, rising in a straight line to none at {rampTo}. Each year is read on its own, so one exceptional year does not outweigh two loss years; a year whose revenue was not read keeps the sign test. An approximate operating income (pre-tax income + interest expense) never triggers a ceiling or cap: the Score tab shows a line where one would have.',
    'They were adopted as policy: on the look-back they do not change how well the score ranks the companies that went on to fail, at {horizonMonths} or at {horizonLongMonths} months.',
    'Only evidence entered on the Adjustments tab and signed lifts a ceiling (earlier statements, a restatement of a one-time item, newer statements, debt repaid after year-end); the filed score never changes. Forms for earlier years\' statements are not built yet; the Score tab lists what can be entered today (undrawn committed credit lines, a missing line), each with its effect from a dry run.',
    'Other ceilings were measured and not adopted (table below): they made the ranking of failures worse, or they lowered only companies that went on to survive. Signals (8-K items, late filings, material weakness) stay information and flags; they set no ceiling, except a filed bankruptcy and a going-concern doubt stated in the 10-K (the going-concern cap).'
  ],
  industryRisk: [
    'One industry adjustment acts on the whole score: the total is multiplied by the industry-risk multiplier of the company\'s sub-sector, set by its industry risk level ({irLow}, lowest risk, to {irHigh}, highest): {irMultipliers}. Industry risk describes how exposed a whole industry is to cycles, competition and disruption, separate from any company\'s own figures. Each sub-sector\'s level is in section Industries and benchmarks, from {industryData} or, where marked, {assessment}; the multipliers are {multiplierSource}.',
    'It is one adjustment, not a second count of the same thing: the benchmarks compare a company with its own industry, and industry risk is applied on top of them, as is standard in credit analysis. Without an industry adjustment, the look-back ranks the failures within {horizonLongMonths} months worse.'
  ],
  monitoring: [
    'Benchmarks are reviewed regularly, and during the beta may be updated more often as industry data is updated. New benchmarks replace the old ones only after the look-back guard (section Validation) and a review of the companies whose scores move.'
  ],
  // owner, 2026-10-28: the AUC explained first, in plain words, with the measured figure
  validationLead: 'How well does the score rank companies? The AUC answers it: {aucAll} means that, taking one company that later had a hard event and one that did not, {aucAllPct} times in 100 the one that failed scored lower. 0.5 is a coin toss, 1.0 perfect. That is the look-back\'s figure for all years, at {horizonMonths} months.',
  validationIntervalNote: 'In brackets: the {guardInterval}% interval of each figure.',
  validationRateColumns: [
    ['Score range', 'The scores the row covers.'],
    ['Label', 'The label shown next to a score in that range.'],
    ['Company-years', 'How many scored 10-Ks of the look-back fall in the range.'],
    ['Hard events', 'How many of them were followed by a hard event within {horizonMonths} months.'],
    ['Share', 'Hard events divided by company-years, with its {guardInterval}% interval in brackets.'],
    ['Share, longer horizon', 'The same within {horizonLongMonths} months.'],
    ['Bankruptcy', 'The share followed by a bankruptcy, within {horizonMonths} and {horizonLongMonths} months.']
  ],
  validation: [
    'Look-back population: {populationText}. Point in time: each 10-K is scored only on the facts and filings available on its filing date. {scoredTenKs} 10-Ks are scored; the measured population is the {tenKs} 10-Ks of {companies} companies with a known outcome. Left out: {unknownTenKs} with neither an event nor evidence of survival (a later filing or an acquisition; tested as failures in a sensitivity run) and {priorBankruptTenKs} filed within a year after a bankruptcy.',
    'Outcome: a hard event ({hardEventDef}) within {windowText}; {hardEvents} 10-Ks were followed by one, {bankruptcies} by a bankruptcy. At {horizonLongMonths} months the outcome is measured on the 10-Ks with a complete window: {windowLongText}.',
    'Ranking accuracy is measured by the AUC (DeLong\'s method gives its {guardInterval}% interval).',
    'The late period, {outOfSampleFrom} to {lastYear}, is reported apart from the earlier years, but it was also seen while rules were chosen, so it is not a true hold-out: at least {variantsTried} variants were measured on the look-back, and {revisionsAdopted} changes to the rules were adopted. A true hold-out starts with the beta: {frozenText}; every 10-K filed after the freeze is scored with it, point in time, and the outcomes are measured at {horizonMonths} months and reported each quarter.'
  ],
  validationGuard: 'Rule for changes ("not worse"): a scoring change is measured on the same 10-Ks scored before and after. It may not rank the companies that had a hard event within {horizonMonths} months significantly worse by {guardMateriality} or more in the AUC (all years: the primary test; a significant decline smaller than that is noted with the result, not counted as a fail), nor clearly worse at {horizonLongMonths} months (a decline in the AUC of at least {guardLarge} with a significant interval). Every interval comes from a bootstrap that resamples companies, keeping each company\'s years together and companies that file one annual report together ({guardReplicates} replicates, fixed seed). The other samples (the earlier and the late period, bankruptcy alone, with data-check failures, with unknown outcomes counted as failures, and small companies with revenue under {guardSmall}) are informational: a clear decline there goes to a recorded review, not an automatic rejection. In each score range, the share of companies with a hard event may not rise significantly above the frequency published for the baseline rules, frozen when this rule was adopted, and every change is also measured against that baseline itself, so that small declines cannot add up unnoticed. Every run records the data and the code it used; two runs on the same data give identical results.',
  validationOverrides: 'A change that does not pass is adopted only by the owner\'s recorded decision, with its reason and a monitoring trigger: a fixed measurement, repeated on each refresh of the look-back, that puts the decision back to the owner when it is crossed. So far {guardOverrides} changes have been adopted this way, counting rules adopted as policy with no measured gain.',
  validationRates: 'Measured {horizonMonths}- and {horizonLongMonths}-month event frequencies by score range (company-years of the look-back, {guardInterval}% interval). Each range has a label, shown next to the score with a beta tag and the event frequency of its range; a label describes the filed position, not a prediction for one company. When a high flag is present (a going-concern doubt, an 8-K reporting debt acceleration, negative equity with large losses, a failed data check, or the distress cap lowering the score), the score range\'s frequency does not describe the company: the label shows the frequency measured for 10-Ks with that flag, with its interval, instead (the highest when several apply), and no frequency for a high flag that is not measured.',
  signals: [
    'Signals are dated facts from the company\'s SEC filings, each linked to the filing. They never change the score. A level is given only to a signal measured on the look-back, and only to filings in the {signalMonths} months before the score\'s date, the window it was measured on; older filings are listed as history with no level.',
    'Share with / without: the share of 10-Ks followed by a hard event within {horizonMonths} months, among 10-Ks with the signal in the window and without it.'
  ],
  flagsIntro: 'Flags are readings of the score and its inputs. Each names its rule; none changes the score beyond the rule it names.',
  adjustments: [
    'The Filed score uses the statements as filed and never changes. Entries by the user give the Adjusted score; when the user signs it, it becomes the Signed score, with the signer and the date. The three are shown side by side.',
    'Each entry is recorded under the user\'s account with when, the fields, the effect (score and lines before and after), a reason (required, a short text) and an optional note, and is listed on the score with who entered it, the date and the reason, marked "not documented" when no document is attached. The user who enters it is responsible for it. Rejected, withdrawn and later decisions stay in the score\'s history. A decision after a signature leaves the Signed score unchanged and marks it "changed since signed".',
    'Signed scores record the rules they were computed under, the additional-data rules version ({paymentRules}) and the additional-debt rules version ({debtRules}). A signed score under earlier rules, or one that carries a payment penalty from payment rules before version {paymentRules}, is marked for recompute and recomputed only on request.'
  ],
  evidence: [
    'No document is required anywhere. An entry can cite one: a filing cited by its accession number and page, or an uploaded document with the page where the figure is; it is then shown as "documented". A note alone is a reason, not evidence. Documents are checked by the people who sign, not by {product}. Attaching documents is being switched on during the beta.',
    'In the beta every entry counts in full, documented or not: the Adjusted and Signed scores show the full effect of the entries. Confirming what {product} read (answering its questions, such as "no borrowings" or a flagged line in a reading) is one click and counts in full too. A limit on undocumented entries is built and switched off: when switched on, entries without a document can raise the score by at most {undocumentedCap} points, and never into a higher score range, each judged by leaving it out.',
    'Second approval is built and switched off in the beta: a Signed score is shown as signed, with no "not approved" state. When switched on, a Signed score raised by {approvalPoints} points or more over the Filed score, or into a higher score range, needs another person at your company with approval rights; nobody approves their own signature or entries.',
    'Signed scores record the governance rules version ({governanceRules}). A score signed before these rules stays as signed, marked, with the limited figure beside it; the limit applies when it is signed again or recomputed.'
  ],
  floor: 'Floor on added debt: entries that add debt never raise the score. The Adjusted and Signed scores are the lower of the score with those entries and the score without them; {horizonMonths}-month obligations and a guarantee\'s maximum exposure count in both. When the floor applies, both figures are shown.',
  payment: [
    'Payment experience is the user\'s own record of how the company pays them, kept per company (by CIK) across its scores and periods, with append-only versions: an edit or a removal adds a version.',
    'Days beyond terms is shown as a fact with no points and no level. A payment default ({defDays} days or more past due, or a default notice), recorded as credit-related, caps the score at {defCap}; a commercial dispute does not. The cap counts in full for {defFadeFull} months and then rises linearly to no cap at {defFadeZero} months. A default paid in full later is recorded with its date; the fade is unchanged. The numbers are provisional, set without outcome data.'
  ]
};

// Payment experience (owner, 2026-10-27, outside review): the user's own record of how a customer pays, entered on the
// Adjustments tab today; a short entry on Documentation and a pointer on the tab
export const PAYMENT_EXPERIENCE = {
  title: 'Payment experience',
  entry: [
    ['What', 'Your own record of how the company pays you: the date observed, your payment terms and the days beyond them, any amount overdue and the oldest unpaid invoice\'s days past due, and any default (a default notice, or {defDays} or more days past due), credit-related or a commercial dispute, with the date it was paid in full if it was.'],
    ['Where', 'The Adjustments tab of any of the company\'s scores, "Add payment experience". It is kept for the company across its scores and 10-Ks.'],
    ['Effect', 'Days beyond terms is shown as a fact, with no points. A credit-related default limits the score, fading as it ages, also once it is paid in full (section Rules, Score limits). The Filed score never changes.'],
    ['Record', 'Each entry is listed with who entered it and when; an edit or a removal adds a version, and earlier versions stay visible.']
  ],
  pointer: 'You can also record how this company actually pays you:',
  pointerLink: 'Payment experience, below'
};

// Section 2: the verification levels (rows of a table).
export const CHECKS = [
  ['Runtime data checks', 'Every score', 'Accounting identities on the read lines (assets = liabilities + equity and the subtotals), within {identityTol}%; context: form, period, fiscal year, one-year duration, latest filed value, US dollars.'],
  ['Printed statements', 'The verification run on the {snapshotCompanies} snapshot companies', 'Each line against the filing\'s own rendered statements: the value as presented, face lines not read, identities, an independent recomputation of every ratio. Data-check failures on the snapshot: {snapshotFailures}.'],
  ['Gold set', 'Every test run', '{goldCompanies} companies across the industries; every read line is located in the printed 10-K (label, amount, page) and must match within half a printed unit.'],
  ['Reviewed records', 'Per company', 'Per-company exceptions (a partial cost line, a line printed under a company tag, a successor registrant) are kept in one reviewed list, each with its 10-K evidence and date, and stamped on the input it affects.']
];

// ---------- categories ----------
export const CATEGORY_TEXT = {
  liquidity: { name: 'Liquidity', summary: 'Cash, cash generation and near-term obligations.' },
  financialStrength: { name: 'Financial strength', summary: 'Debt and the capacity of earnings and cash flow to service it.' },
  profitability: { name: 'Profitability', summary: 'Margins and returns on assets and equity.' },
  scale: { name: 'Scale', summary: 'Revenue size.' },
  stability: { name: 'Stability', summary: 'Retained earnings and working capital relative to assets.' }
};

export const SCALE_TEXT = {
  formula: 'Revenue of the latest fiscal year, scored in steps: {scaleBands}. Blank or zero revenue: 0 points.',
  states: 'Missing when revenue is blank.'
};

// ---------- ratio entries (every scored ratio; direction must match the engine) ----------
// The scored ratios' entries on the About page (owner, 2026-10-22: generated from the engine with a drift test). Which
// is better, the lines each reads and the special rules the engine applies come from the engine
// (src/content/ratioFacts.js, scripts/about-ratio-facts.mjs); the words here are checked against them (about.test.js):
// the formula names every line the engine reads (FIELD_WORDS), and every special rule has its text (RATIO_RULE_TEXT).
// ratios scored for one sub-sector only (work-order step 7, part B), outside the general list: named for the About tables
export const SUBSECTOR_RATIO_NAMES = {};   // revision 116: no ratio is scored for one sub-sector only (debt to revenue, debt to capital left the score)
// Items scored only where their lines are read (owner, 2026-10-27): payable days in Liquidity (revision 114, from the
// current ratio, quick ratio and cash to assets); rendered after each category's scored ratios (revision 112's debt to
// tangible net worth was removed in revision 115)
export const PARTIAL_ITEMS = {
  dpoChange: {
    name: 'Change in payable days', sub: '{dpoChangePts} points where read',
    formula: 'Payable days this year less payable days in the previous fiscal year, each payables ÷ cost of revenue × 365, both years as filed (the previous year from its own 10-K).',
    bands: 'Same in every industry: excellent +{dpoChangeExcellent} days or less, good +{dpoChangeGood}, fair +{dpoChangeFair}, poor +{dpoChangePoor}.',
    special: 'Its points come from the current ratio, the quick ratio and cash to assets, in proportion to their points, only where it is scored; where it is not, those three keep their points, so a missing input never raises a score. More payable days never raise the score.',
    states: 'Not scored where payables or cost of revenue is blank in either year, cost of revenue is under {dpoMinCostPct}% of revenue in either year, or the previous fiscal year did not end {dpoPriorMin} to {dpoPriorMax} days earlier; not scored on an upload (the template has no earlier year\'s cost of revenue) or on a saved score read before the earlier years\' lines were read.'
  },
  dpoLevel: {
    name: 'Payable days against peers', sub: '{dpoLevelPts} point where read',
    formula: 'Payables ÷ cost of revenue × 365 for this year, against the sub-sector\'s benchmarks.',
    bands: 'From Industry data, per sub-sector (section Industries and benchmarks).',
    special: 'Its point comes from the current ratio, the quick ratio and cash to assets, in proportion to their points, only where it is scored; where it is not, those three keep their points. More payable days never raise the score.',
    states: 'Not scored where payables or cost of revenue is blank, cost of revenue is under {dpoMinCostPct}% of revenue, or the sub-sector has no benchmarks for it. On an upload, payables or cost of revenue marked not provided: missing (0 of its point), so leaving a line out never raises a score.'
  }

};
// the line added to a scored ratio's special cases where an item above takes part of its points
export const PARTIAL_ITEM_FUNDING = {
  dpo: 'Where payable days are scored (below), part of its points go to them, in proportion to its points.',
  scoredFor: 'Scored for'
};
export const RATIO_DEFINITIONS = {
  liquidityCoverage: {
    name: '12-month liquidity coverage',
    formula: 'What the company can pay in the next {horizonMonths} months against what it must pay. Sources: cash, short-term investments, {coverageOcfPct}% of last year\'s operating cash flow when it is positive (last year stands in for the next twelve months, a forecast, so only part of it counts) and undrawn committed credit lines entered by the user. Uses: short-term debt, last year\'s operating cash outflow when operating cash flow is negative, capital expenditure as filed (depreciation and amortization stands in when capital expenditure is not filed, approximate), {coverageDividendPct}% of last year\'s dividends paid (a company under stress usually cuts its dividend, so only part of it counts) and {horizonMonths}-month obligations entered by the user. Coverage = sources ÷ uses.',
    states: 'Uses of zero: defined zero (full points). Cash, operating cash flow, capital expenditure or total assets blank: missing. Short-term investments or dividends blank: counted as 0.'
  },
  operatingCFRatio: { name: 'Operating cash flow ratio', formula: 'Operating cash flow ÷ current liabilities.', states: 'No current assets or liabilities: not applicable. Current liabilities blank or 0, or operating cash flow blank: missing.' },
  cashToAssets: { name: 'Cash to assets', formula: '(Cash + short-term investments) ÷ total assets.', states: 'Cash or total assets blank: missing.' },
  currentRatio: { name: 'Current ratio', formula: 'Current assets ÷ current liabilities.', states: 'No current assets: not applicable. A line blank: missing.' },
  quickRatio: { name: 'Quick ratio', formula: '(Cash + short-term investments + receivables) ÷ current liabilities.', states: 'No current assets: not applicable. A line blank: missing.' },
  debtToEBITDA: {
    name: 'Debt to EBITDA', formula: 'Total debt ÷ EBITDA, where EBITDA = operating income + depreciation and amortization. Total debt includes operating lease liabilities, and EBITDA then adds the operating lease cost (as filed where the 10-K does not give it).',
    states: 'Debt or EBITDA blank: missing.'
  },
  ebitdaToInterest: {
    name: 'EBITDA to interest', formula: 'EBITDA ÷ gross interest expense, where EBITDA = operating income + depreciation and amortization.',
    states: 'No interest expense and long-term debt at most {noBorrowingsPct}% of revenue: defined zero (full points) when EBITDA is positive; scored on EBITDA itself when EBITDA is at or below 0. No interest expense with long-term borrowings: missing. Net interest used when gross interest is not filed, or, when no interest expense is filed at all, interest incurred (capitalised and expensed) or else cash interest paid (cash flow statement): approximate.'
  },
  fcfToDebt: {
    name: 'Free cash flow to debt', formula: 'Free cash flow ÷ total debt, where free cash flow = operating cash flow − capital expenditure. Total debt includes operating lease liabilities. Free cash flow stays as filed, after the lease payments: the operating lease cost is not added back as it is for debt to EBITDA, because on the look-back adding it back only raised scores, did not rank companies better, and the companies it raised went on to fail more often than their new labels show.',
    states: 'Debt or free cash flow blank: missing.'
  },
  liabilitiesToAssets: { name: 'Liabilities to assets', formula: 'Total liabilities ÷ total assets (total liabilities = assets − equity when blank).', states: 'Total assets blank: missing.' },
  grossMargin: { name: 'Gross margin', formula: '(Revenue − cost of revenue) ÷ revenue.', states: 'No cost of revenue: not applicable.' },
  netMargin: { name: 'Net margin', formula: 'Net income attributable to the parent ÷ revenue.', states: 'A line blank: missing.' },
  roa: { name: 'Return on assets', formula: 'Net income attributable to the parent ÷ total assets.', states: 'A line blank: missing.' },
  retainedEarningsToAssets: { name: 'Retained earnings to assets', formula: 'Retained earnings ÷ total assets.', states: 'A line blank: missing.' }
};

// The words a formula uses for each statement line the engine reads (the drift test: every line a ratio reads is named in
// its formula)
export const FIELD_WORDS = {
  'extraLines.operatingLeaseCost': 'operating lease cost',   // revision 101: debt to EBITDA's lease-adjusted EBITDA
  'balance.cashAndCashEquivalents': 'cash', 'balance.shortTermInvestments': 'short-term investments', 'balance.shortTermDebt': 'short-term debt',
  'balance.undrawnCommittedFacilities': 'undrawn committed credit lines', 'cashFlow.capitalExpenditure': 'capital expenditure',
  'cashFlow.netDividendsPaid': 'dividends paid', 'cashFlow.operatingCashFlow': 'operating cash flow', 'balance.totalCurrentLiabilities': 'current liabilities',
  'balance.totalCurrentAssets': 'current assets', 'balance.totalAssets': 'total assets', 'balance.netReceivables': 'receivables',
  'balance.operatingLeaseLiabilities': 'operating lease liabilities', 'balance.totalDebt': 'total debt', 'cashFlow.depreciationAndAmortization': 'depreciation and amortization',
  'income.operatingIncome': 'operating income', 'income.interestExpense': 'interest expense', 'cashFlow.freeCashFlow': 'free cash flow',
  'balance.totalLiabilities': 'total liabilities', 'balance.totalStockholdersEquity': 'equity', 'income.netIncome': 'net income', 'income.revenue': 'revenue',
  'income.costOfRevenue': 'cost of revenue', 'balance.retainedEarnings': 'retained earnings'
};

// The words for the lines the industry master's NEW ratios read beyond the scored ones (the drift test: each formula names them)
export const NEW_LINE_WORDS = {
  'balance.inventory': 'inventory', 'extraLines.operatingLeaseCost': 'operating lease cost', 'extraLines.contractLiabilitiesCurrent': 'current contract liabilities', 'extraLines.contractLiabilitiesNoncurrent': 'noncurrent contract liabilities',
  'extraLines.contractAssetsCurrent': 'current contract assets', 'extraLines.goodwill': 'goodwill', 'extraLines.intangibleAssets': 'intangible assets',
  'extraLines.propertyPlantEquipmentNet': 'net property, plant and equipment', 'extraLines.capitalizedSoftware': 'capitalised software', 'income.incomeBeforeTax': 'pre-tax income', equity: 'equity', debt: 'total debt',
  // Master v1.1 step 6
  'extraLines.explorationExpense': 'exploration expense', 'extraLines.oilAndGasImpairment': 'impairment of oil and gas properties', 'extraLines.operatingCapitalChange': 'increase in operating working capital',
  'extraLines.currentMaturities': 'current maturities of long-term debt', 'extraLines.incomeTaxesPaid': 'cash taxes paid'
};

// The special rules, in plain words, each listed under every ratio the engine applies it to (ratioFacts.js)
// (in reading order: where the points come from, then the debt definitions, then the rules from no debt to heavy debt)
export const RATIO_RULE_TEXT = {
  industryBenchmark: 'Benchmarks from Industry data for the company\'s industry and sub-sector.',
  sameEveryGroup: 'The same benchmarks in every industry.',
  pooled: 'The same benchmarks across industries, by revenue size band, except where a sub-sector has its own.',
  smallCompany: 'Revenue under {smallBandsBelow}: the benchmarks are adjusted for smaller companies (cash to assets × {smallCashFactor} in every industry; liabilities to assets + {smallLiabShiftPts} points for manufacturers).',
  coverageOcfShare: 'Only {coverageOcfPct}% of operating cash flow counts as a source: it is last year\'s, a forecast for the next twelve months.',
  coverageDividendShare: 'Only {coverageDividendPct}% of last year\'s dividends counts as a use: under stress operating cash flow and dividends are both assumed to halve, and most payers cut their dividend before a default.',
  coverageFromCash: 'Full points only from cash: the ratio earns more than {coverageGoodPct}% of its points (the good point) only as far as cash, short-term investments and undrawn committed credit lines alone cover the uses; otherwise it keeps the higher of the good point and what those alone earn.',
  leasesInDebt: 'Operating lease liabilities count as debt (free cash flow stays as filed).',
  leaseAdjustedEbitda: 'EBITDA adds the operating lease cost back where the lease liability is in debt; where the 10-K does not give the lease cost, EBITDA stays as filed and the ratio says so.',
  noDebt: 'No debt: full points (a defined zero).',
  definedZeroDebt: 'Debt read as 0 while interest expense is above {dzInterestPct}% of revenue: at most {dzSharePct}% of the points until no borrowings are confirmed on the Adjustments tab (not for a manufacturer on the reviewed finance-arm list, whose debt was read by business).',
  cashCoversDebt: 'Not meaningful at a loss: with debt, 0 at EBITDA (for free cash flow to debt, free cash flow) at or below 0, and on the margin ramp from a {rampFrom} margin (0) to {rampTo} (its own points); with no debt, its full points on the same ramp. Where cash covering debt scores more ({debtVsCashPct}% of the points × (1 − debt ÷ cash and short-term investments), {debtVsCashPct}% with no debt; in full up to a {rampTo} margin, fading in a straight line to none at {fadeTo}), the ratio\'s points and maximum move to Liquidity as the rule "At a loss: cash covers debt". Between a {rampTo} and a {fadeTo} margin the fade can lower the score by at most 1 point as the margin rises: the cost of not counting cash above breakeven, accepted by the owner.',
  fcfRamp: 'Free cash flow between 0 and the industry\'s lowest benchmark above 0: the points run in a straight line to 0 at 0, so a small positive free cash flow never scores more than a larger one.',
  leverageCeiling: 'Past the industry\'s fair point it also sets a ceiling on the whole score: none at the fair point, {ceilLeverage} at the poor point, in a straight line between; {ceilLeverage} past poor and for debt with EBITDA at or below 0.',
  interestCoverZero: 'Interest cover at or below 0 scores 0, also when its inputs are derived or approximate.',
  negativeRetainedEarnings: 'Retained earnings at or below 0 (an accumulated deficit): 0 points.'
};

// Information, no points: the formula and the measured reason it does not score.
export const INFORMATION_DEFINITIONS = {
  receivableDays: { name: 'Receivable days', formula: 'Receivables ÷ revenue × 365.', direction: 'lower', reason: 'No separation: AUC {aucReceivableDays} (all years), {aucReceivableDays2} ({outOfSampleFrom} to {lastYear}).' },
  cashConversionCycle: {
    name: 'Cash conversion cycle', formula: 'Days of sales outstanding + days of inventory − days of payables outstanding; each a year-end balance ÷ revenue (receivables) or cost of revenue (inventory, payables) × 365. No inventory: days of sales outstanding − days of payables. No cost of revenue: not applicable.', direction: 'lower',
    reason: 'AUC {aucCashConversionCycle} (all years), {aucCashConversionCycle2} ({outOfSampleFrom} to {lastYear}): below 0.5, a shorter cycle goes with more events. A company that stops paying its suppliers shortens its cycle.'
  },
  assetTurnover: { name: 'Asset turnover', formula: 'Revenue ÷ total assets.', direction: 'higher', reason: 'No separation: AUC {aucAssetTurnover} (all years), {aucAssetTurnover2} ({outOfSampleFrom} to {lastYear}).' },
  inventoryTurnover: { name: 'Inventory turnover', formula: 'Cost of revenue ÷ inventory. No inventory or no cost of revenue: not applicable.', direction: 'higher', reason: 'No separation: AUC {aucInventoryTurnover} (all years), {aucInventoryTurnover2} ({outOfSampleFrom} to {lastYear}).' },
  // revision 115 (owner, 2026-10-27): no points since the simplification review
  roe: { name: 'Return on equity', formula: 'Net income attributable to the parent ÷ equity attributable to the parent. Equity at or below 0: not meaningful.', direction: 'higher', reason: 'Left the score in the simplification review (the owner\'s decision): with it removed, the look-back separated companies with and without a hard event as well as before, within the guard\'s interval.' },
  operatingMargin: { name: 'Operating margin', formula: 'Operating income ÷ revenue.', direction: 'higher', reason: 'Left the score in the simplification review (the owner\'s decision): with it removed, the look-back separated companies with and without a hard event as well as before, within the guard\'s interval.' },
  workingCapitalToAssets: { name: 'Working capital to assets', formula: '(Current assets − current liabilities) ÷ total assets. No current assets: not applicable.', direction: 'higher', reason: 'Left the score in the simplification review (the owner\'s decision): with it removed, the look-back separated companies with and without a hard event as well as before, within the guard\'s interval.' },
  netDebtToEBITDA: {
    name: 'Net debt to EBITDA', formula: '(Total debt − cash and short-term investments) ÷ EBITDA. Not meaningful at EBITDA at or below 0.', direction: 'lower',
    reason: 'Duplicates debt to EBITDA: rank correlation {netDebtRho} of the two ratios\' points on {netDebtN} 10-Ks with positive EBITDA, so scoring both counts leverage twice.'
  },
  // the working-capital panel (owner, 2026-10-26; docs/outside-review-step0-2026-10.md, item A): no direction (none is better)
  workingCapital: {
    name: 'Working capital: receivable, inventory and payable days', formula: 'Days of sales outstanding, days of inventory and days of payables outstanding, as in the cash conversion cycle, for the latest fiscal year and up to two earlier ones (each earlier 10-K read as filed), against the sub-sector\'s companies: their median and where the latest year sits among them (one value per company, the median of its last three 10-Ks; the industry\'s companies where the sub-sector has too few). No inventory: inventory days not applicable. No cost of revenue: inventory and payable days not applicable. A sentence describes a ratio outside the middle half of its peers, with its change over the years shown.', direction: 'none',
    reason: 'The panel itself carries no points. Receivable and inventory days are not scored: on the look-back they did not separate companies that had a hard event from those that did not. Payable days are scored in Liquidity on their own rules, the change on the year and payable days against peers (above), on their own benchmarks. Shown because how fast customers pay and suppliers are paid, over several years, is context a credit analyst uses.'
  },
  cashNetOfAirTrafficLiability: {
    name: 'Cash net of air traffic liability (airlines)', formula: '(Cash + short-term investments) − air traffic liability from the printed balance sheet, and the 12-month liquidity coverage with that cash.', direction: 'higher',
    reason: 'Not measurable: the look-back holds too few airline failures to test it.'
  }
};

// The working-capital panel on the Score tab (owner, 2026-10-26; src/pages/file/WorkingCapitalCard.jsx)
export const WC_TEXT = {
  tag: 'Information only, no points',
  noPeers: 'too few companies for a peer row',
  readAgain: 'Read the 10-K again to include the earlier years: this score was saved before they were read.',
  upload: 'Earlier years are shown as far as the uploaded statements give them; inventory and payable days need the year\'s cost of revenue.',
  note: 'Days are year-end balances ÷ revenue (receivables) or cost of revenue (inventory, payables) × 365. Peers: one value per company, the median of its last three 10-Ks. This card carries no points. Receivable and inventory days are not scored: on the look-back they did not separate failures. Payable days are scored in Liquidity, as the change on the year and against peers.',
  link: 'How these are measured'
};

// The tagged undrawn credit lines on the Adjustments tab (owner, 2026-10-26; statements/creditLines.js): a prompt for the
// committed-lines entry, never counted without it
export const CREDIT_LINES_PROMPT = {
  text: 'The 10-K shows about {amount} of undrawn credit lines. If they are committed, add them here.',
  button: 'Add them',
  evidence: '10-K XBRL: undrawn credit lines at the fiscal year-end ({amount}{cp})',
  note: 'Read from the 10-K\'s tagged figures; the tag does not say whether the lines are committed. Nothing counts until you enter them.'
};

// The owner's questions, "Why does Keen score X?" (owner, 2026-10-27): each answer checked against the live rules (revision
// 114); every figure from the engine's exports or the generated label rates
export const QUESTIONS = [
  ['Why does a large, well-known company score lower than I expect?', [
    '{product} asks one question: how likely is this company to pay a trade invoice over the next {horizonMonths} months, judged from its latest annual statements. Large companies often invest heavily and pay generous dividends, funding the gap by borrowing when they need to, and buybacks run down cash and equity. {product} sees only what the statements show, above all whether cash and the cash the business generates cover the next year\'s commitments. It gives no credit for market position, brand or access to capital markets.',
    'A company in the "Strong" range is still a low-risk customer: on the look-back, {strongEvents} of {strongOf} company-years in that range had a hard event within {horizonMonths} months (section Validation).'
  ]],
  ['Why can a smaller company score higher than a household name?', [
    'A company with little or no debt, plenty of cash and steady profits is, for a {horizonMonths}-month invoice, about as safe as it gets, whatever its size. Size counts (Scale, {scaleMax} of the {maxTotal} points), but it does not outweigh a strong balance sheet.'
  ]],
  ['Why doesn\'t the score match a credit rating?', [
    'Ratings look three to five years ahead, through the business cycle, and include judgement about strategy, market position and support from owners or governments. {product} looks at short-term trade credit, from the statements alone, with every point traceable to a rule. The two often agree; where they differ, {product} explains its own score rather than following the rating. {product} is tested against what actually happened to companies, not against ratings, and ratings are never an input.'
  ]],
  ['Why does a company that is losing money, but has a lot of cash, score in the middle?', [
    'Over the next {horizonMonths} months, cash pays bills. On the look-back, loss-making companies whose cash comfortably covered their debts rarely had a hard event within a year, so cash covering debt earns points, under Liquidity (the rule "At a loss: cash covers debt", section Rules).',
    'The losses still cost points: in profitability, in the debt ratios, which are not meaningful at a loss, and through the earned-score ceilings, which keep a company without positive operating margins and operating cash flow out of the top ranges. With a deep loss and thin coverage, the distress cap holds the score lower still. If the 10-K states substantial doubt that the company can continue as a going concern (the company\'s or its auditor\'s), the score is at most {goingConcernCap}, whatever its cash.'
  ]],
  ['Why does a profitable company score 0 on retained earnings?', [
    'Some companies return so much cash to shareholders through buybacks and dividends that their retained earnings turn negative. {product} treats that conservatively: an accumulated deficit scores 0 on retained earnings to assets (in Stability), however profitable the company is today. Its profits still count in full in the other ratios.'
  ]],
  ['Why do debt ratios say "not meaningful at a loss"?', [
    'Debt to EBITDA and free cash flow to debt measure debt against the cash a business generates. When it generates none, the ratio has no meaning, so it scores 0. Whether cash on hand covers the debt is a liquidity question, and {product} scores it there, by name: "At a loss: cash covers debt". Where that scores more, the two ratios\' points and maximum move to Liquidity, so that score\'s category maximums differ from the usual ones while the total stays {maxTotal}.',
    'Near breakeven the two blend smoothly: up to a {fadeTo} margin part of the points come from cash covering debt. In that range a higher margin can lower the score by at most one point as the cash share fades out, an exception the rule states (section Rules).'
  ]],
  ['Why are receivable, inventory and payable days shown but not all scored?', [
    'They are shown on the Score tab with up to three years and the sub-sector\'s peers, because credit managers rely on them. Payable days are scored, under Liquidity, where the lines are read: the change on the year ({dpoChangePts} points) and payable days against peers ({dpoLevelPts} point), both lower is better. Receivable and inventory days are information only: on the look-back they did not separate companies that went on to have a hard event from those that did not. Section Ratios gives each one\'s rule or the reason it has no points.'
  ]],
  ['Why does a company score 0 on 12-month liquidity coverage?', [
    'Coverage compares what the company can pay over the next {horizonMonths} months with what it must pay: cash, short-term investments and {coverageOcfPct}% of last year\'s operating cash flow, against short-term debt, capital spending, {coverageDividendPct}% of dividends, and last year\'s operating cash outflow if there was one. Companies that fund heavy investment by borrowing, utilities and large energy companies for example, often fall well short even when they are sound, and well below the poor point the ratio earns no points.',
    'Undrawn committed credit lines count as a source, but annual statements rarely say clearly whether lines are committed. Where the 10-K tags undrawn lines, the Adjustments tab shows the figure and offers to add it; nothing counts until you confirm the lines are committed.'
  ]],
  ['What if I know more than the filing shows?', [
    'Use the Adjustments tab: committed credit lines, debt or obligations the statements miss, corrections to a figure, and your own payment experience with the customer. Each entry is listed on the score with who made it, when and why. The Filed score never changes, so the effect of what you add stays visible.'
  ]],
  ['Why did a company\'s score change when its statements didn\'t?', [
    '{product}\'s rules are versioned. Each change is tested on the look-back before it is made (section Validation) and recorded with its reason and measured effect. Every score shows the date of the rules it was computed under. A saved score under earlier rules is marked, links to what changed, and stays as it was until you re-score it, which opens a new score under the current rules; a signed score is recomputed only on request.'
  ]]
];

// The Score tab's headline and the score limits (owner, 2026-10-27; presentation only, no score change): the drivers are the
// ratios that lost the most points against their maximum, each with its value and the benchmark it missed, after any score
// limit that holds the score down (src/lib/scoreDrivers.js); the limits list is every cap and ceiling, on the Score tab
// (those that applied marked) and on About
export const SCORE_HEADLINE = {
  title: 'What drives the score',
  intro: 'The score limit that holds it down, if any, then the three ratios that lost the most points against their maximum.',
  none: 'No ratio lost a point.',
  lost: 'Lost {pts} on {ratio}',
  limit: 'Held to {after} by {name} (from {before})',
  arithmetic: 'How it adds up',
  pointsSource: 'Points and category maximums',
  limitsTitle: 'Score limits',
  limitsIntro: 'Every cap and ceiling. One that applied to this score is marked; the lowest that applies counts.',
  applied: 'applied',
  notApplied: 'none applied',
  coverageMonths: 'covers about {months} months of short-term debt, capital spending and half of dividends ({cover})',
  coverageMonthsOver: 'covers more than {months} months of short-term debt, capital spending and half of dividends ({cover})'
};
// Every rule in one sentence, with its reason (owner, 2026-10-27): the About page's Rules section opens with this list; the
// detail follows in the tables below it
export const RULES_IN_BRIEF = [
  ['Each ratio is scored on four benchmarks, excellent, good, fair and poor, from its sub-sector (the {horizonMonths}-month liquidity coverage the same in every industry), in straight lines between them, and fades to 0 past poor.', 'No cliffs: a small change in a ratio never makes a large change in the score.'],
  ['A ratio that does not apply to the business is left out, and its category\'s points are spread over the category\'s other ratios.', 'A company is not marked down for lines its business does not have.'],
  ['A ratio missing a line it needs scores 0 and is flagged.', 'Missing is shown, never guessed: on SEC filings a blank line often comes before a company stops filing.'],
  ['The {horizonMonths}-month liquidity coverage counts half of last year\'s operating cash flow among the sources and half of last year\'s dividends among the uses.', 'Under stress both are assumed to halve: last year\'s cash flow is only a forecast, and on the look-back most dividend payers had cut the dividend before a hard event.'],
  ['The {horizonMonths}-month liquidity coverage earns more than its good point only as far as cash, short-term investments and committed credit lines cover the year\'s uses.', 'Last year\'s cash flow is a forecast of next year\'s; only cash in hand earns the top marks.'],
  ['Payable days score in Liquidity, the change on the year and the level against peers, where both are read.', 'Paying suppliers later is an early sign of cash strain; on the look-back it separated failures a little beyond what the other ratios already do.'],
  ['No debt keeps the debt ratios\' full points; debt read as 0 while interest is paid keeps at most {dzSharePct}% of their points until you confirm there are no borrowings.', 'Owing nothing is the best leverage there is, but interest without debt usually means the debt line was not read.'],
  ['Operating lease liabilities count as debt, and debt to EBITDA adds the lease cost back to EBITDA.', 'Leases are fixed obligations like borrowings; standard credit analysis counts them the same way.'],
  ['At a loss, debt to EBITDA and free cash flow to debt score 0, and cash covering debt is scored in Liquidity instead.', 'Debt against cash flow has no meaning without cash flow; over a year, cash pays bills.'],
  ['An accumulated deficit scores 0 on retained earnings to assets.', 'A company that has paid out or lost more than it earned has no retained cushion, however profitable it is today.'],
  ['Revenue scores up to {scaleMax} points, in steps.', 'On the look-back, larger companies failed less often; size alone separates failures (section Validation).'],
  // owner, 2026-10-27 (outside review): the multiplier in one sentence: what it is, where the risk comes from, the range
  ['The industry-risk multiplier scales the total for how risky the company\'s industry is: each industry, or a sub-sector where one is set, has a risk level from {irLevelLow} (lowest) to {irLevelHigh} (highest), from {industryData} or, where none exists, {assessment}, and the total is multiplied by {irBest} at the lowest level down to {irWorst} at the highest ({irMultipliers}; the multipliers are {multiplierSource}).', 'Some industries fail more often at the same ratios; the risk level never comes from the company\'s own figures.'],
  ['The score limits (below) hold the score down when one applies; the lowest that applies counts.', 'Some facts outweigh any ratio: a going-concern doubt, a filed bankruptcy, losses with little cash, no record of profit.'],
  ['An approximate operating income (pre-tax income plus interest) never triggers a cap or ceiling.', 'A stand-in figure is not certain enough to hold a score down.']
];
// the reason each score limit exists, by id (the Score limits table on About)
export const SCORE_LIMIT_REASONS = {
  distress: 'Losing money with little cash to cover the year ahead is close to failing, whatever the other ratios say.',
  negativeEquity: 'Liabilities above assets with large losses leave nothing to absorb the next loss.',
  goingConcern: 'When the company or its auditor doubts it can continue, failure within a year is likely: on the look-back these companies failed at the rate of the lowest range.',
  profit85: 'The top range needs a record of operating profit and cash flow, not one good year.',
  profit70: 'A strong score needs operating profit now and in most recent years.',
  stale: 'Old statements say little about the year ahead.',
  leverage: 'Heavy debt limits how high a score can go, however strong the rest is.',
  bankruptcy: 'A filed bankruptcy is the event the score is about.',
  paymentDefault: 'Your own record of non-payment outweighs the statements; it fades as it ages.'
};
export const SCORE_LIMITS = [
  { id: 'distress', name: 'the distress cap', condition: 'Net margin at or below {distressMargin}%, and EBITDA, operating cash flow and free cash flow all below {rampTo} of revenue.', max: '{distressCap} at {horizonMonths}-month liquidity coverage of {distressCovFrom}x or less, rising in a straight line to no cap at {distressCovTo}x; in full when the highest of the three margins is {rampFrom} or less, none at {rampTo}.' },
  { id: 'negativeEquity', name: 'the negative-equity cap', condition: 'Equity at or below {rampTo} of total assets, with a net margin at or below {negEqMargin}%.', max: '{negEqCap} at equity of {rampFrom} of total assets or less, rising in a straight line to no cap at {rampTo}.' },
  { id: 'goingConcern', name: 'the going-concern cap', condition: 'Substantial doubt about the company\'s ability to continue as a going concern, stated in the 10-K and not resolved there.', max: '{goingConcernCap}.' },
  { id: 'profit85', name: 'the profit record for {ceil85Plus}+', condition: 'The weakest operating margin or operating cash flow margin of the last {ceilProfitYears} fiscal years below {rampTo} (fewer than {ceilProfitYears} years filed: the ceiling holds).', max: '{ceil85} at {rampFrom} or less, rising in a straight line to none at {rampTo}.' },
  { id: 'profit70', name: 'the profit record for {ceil70Plus}+', condition: 'The latest operating margin, the second-best of the last {ceilProfitYears} years\' operating margins, or the latest operating cash flow margin below {rampTo}.', max: '{ceil70} at {rampFrom} or less, rising in a straight line to none at {rampTo}.' },
  { id: 'stale', name: 'the age of the statements', condition: 'The fiscal year ended more than {ceilStaleMonths} months before the statements were read.', max: '{ceilStale}.' },
  { id: 'leverage', name: 'the leverage ceiling', condition: 'Debt to EBITDA past the industry\'s fair point, or debt with EBITDA at or below 0; on an upload, also debt to EBITDA not computed because a line it needs was not provided.', max: 'None at the fair point, falling in a straight line to {ceilLeverage} at the poor point; {ceilLeverage} past poor.' },
  { id: 'bankruptcy', name: 'a bankruptcy filing', condition: 'An 8-K reporting a bankruptcy filing (its bankruptcy item) in the {horizonMonths} months before the statements were read.', max: '{ceilBankruptcy}.' },
  { id: 'paymentDefault', name: 'a payment default you entered', condition: 'A credit-related default in your payment experience with the company (a default notice, or {pdDays} or more days past due). A default paid in full later still counts, fading on the same schedule.', max: '{pdCap}, in full for {pdFull} months, fading to none at {pdZero} months.' }
];

// Labels the About page itself uses (headings, table columns).
export const ABOUT_PAGE = {
  // owner, 2026-10-27: this reference page is Documentation (the About page was removed, owner 2026-11-10)
  title: 'Documentation',
  subtitle: 'Reference: how the score is computed, from which data, and how it is validated.',
  contents: 'Contents',
  entry: { formula: 'Formula', better: 'Better', points: 'Points', bands: 'Benchmarks', special: 'Special cases', states: 'Input states', measured: 'Ranking accuracy (AUC)', reason: 'Why no points', lines: 'Lines read', shownFor: 'Shown for', why: 'Why it matters', noPointsYet: 'Why no points yet' },
  underReview: 'under review, no points',
  rulesBriefTitle: 'Every rule in one sentence',
  ruleCount: 'The score is built from {ruleRatios} scored ratios, {ruleLimits} limits on the total (the industry-risk multiplier, the category maximums and the caps and ceilings under Score limits) and {ruleExceptions} exceptions and special treatments. The count is tracked with every change to the rules and should fall over time.',
  rulesDetailTitle: 'The rules in detail',
  limitsIntro: 'Every cap and ceiling on the score. When several apply, the lowest counts; the Score tab marks the ones that applied to that score.',
  higher: 'higher', lower: 'lower', noSpecial: 'None: the points follow the benchmark position.',
  points: (n) => { const r = Math.round(n * 100) / 100; return `${r} point${r === 1 ? '' : 's'}`; },   // two decimals (revision 99: 33.06 and 13.28)
  informationPoints: 'information, no points',
  // the industry blocks of Industries and benchmarks (owner, 2026-10-28)
  industry: { subsectors: (n) => `${n} sub-sector${n === 1 ? '' : 's'}`, risk: 'Industry risk', level: 'level', categories: 'Points by category', ratio: 'Ratio', points: 'Points', better: 'Better', size: 'Revenue', allSizes: 'All sizes',
    excellent: 'Excellent', good: 'Good', fair: 'Fair', poor: 'Poor', payable: 'Payable days against peers', payableNone: 'Not scored on this item: no benchmarks for this sub-sector.', whereRead: 'scored where read', days: 'days', sameEvery: 'same in every industry', noPoints: 'no points in this sub-sector',
    interim: 'Its points include, for now, the points of ratios not scored yet, spread over the scored ratios of the same category.' },
  contentsShow: 'Show contents', contentsHide: 'Hide contents',
  tableShow: (n) => `Show the table (${n} rows)`,
  reviewSoon: 'Review notes are not on scores in this beta yet; this section describes how they will work.'
};

// ---------- benchmark positions (owner, 2026-10-28: was "band words") ----------
export const BAND_WORDS_INTRO = 'The Score and Data sources tabs say where a ratio\'s value sits between its benchmarks, next to its points. Each zone covers a range of points, so the points give the exact position.';
export const BAND_WORDS = {
  'at or beyond excellent': 'All of the ratio\'s points.',
  'between good and excellent': 'From {goodShare}% of the points at the good point up to all of them at excellent.',
  'between fair and good': 'From {fairShare}% at the fair point to {goodShare}% at good.',
  'between poor and fair': 'From {poorShare}% at the poor point to {fairShare}% at fair.',
  'past poor': 'Past the poor point the points keep falling at the same rate as between fair and poor, reaching 0 at {pastPoorWidths} times the gap between fair and poor beyond it.',
  'at good, at fair, at poor': 'Exactly at that benchmark: {goodShare}%, {fairShare}% or {poorShare}% of the points.'
};
// a worked example under the benchmark positions, computed by the engine (aboutDocument.js)
export const BAND_EXAMPLE = {
  title: 'Worked example: the 12-month liquidity coverage',
  intro: 'The 12-month liquidity coverage has the same benchmarks in every industry. The table shows its share of the points, and its points out of the general {liquidityCoverageMax}, at each benchmark, halfway between good and fair, and where it reaches 0. A sub-sector with its own points for the ratio takes the same shares of those points.',
  head: ['Where', 'Coverage', 'Share of the points', 'Points'],
  rows: { excellent: 'Excellent point', good: 'Good point', halfway: 'Halfway between good and fair', fair: 'Fair point', poor: 'Poor point', zero: 'Where it reaches 0' }
};

// ---------- input states (keys are the engine's STATES values) ----------
export const STATE_DESCRIPTIONS = {
  ok: { label: 'Filed', meaning: 'Every figure the ratio needs is a line of the filed statements.', effect: 'Scored on its benchmarks.' },
  derivable: { label: 'Derived', meaning: 'A needed line is blank and follows from other filed lines (short-term debt = total debt − long-term debt; total liabilities = assets − equity; operating income = revenue − total costs and expenses, or gross profit − the operating expenses printed before pre-tax income).', effect: 'Scored on its benchmarks.' },
  'derivable (approximate)': { label: 'Approximate', meaning: 'A stand-in for a line that is not filed: pre-tax income + interest expense for operating income, net interest expense, interest incurred or cash interest paid for gross interest expense, or operating cash flow - D&A for free cash flow when capital expenditure is not filed.', effect: 'Scored on its benchmarks; labelled approximate.' },
  'defined zero': { label: 'Defined zero', meaning: 'A zero with a defined meaning: no debt; no interest expense with long-term debt at most {noBorrowingsPct}% of revenue (EBITDA to interest); no {horizonMonths}-month uses; and, for receivable days (information, no points), receivables under {tinyReceivablesPct}% of revenue.', effect: 'Full points; no debt at or near a loss: debt to EBITDA and free cash flow to debt on the margin ramp, or {debtVsCashPct}% of their points in Liquidity where that is more (rule: at a loss, cash covers debt).' },
  'not applicable': { label: 'Not applicable', meaning: 'The ratio does not apply: no cost of revenue, no inventory, no payables, no current assets.', effect: 'Left out; the category maximum is reweighted over its other ratios. Counts as covered.' },
  missing: { label: 'Missing', meaning: 'A needed line is not filed under a standard tag and cannot be derived, or interest expense is not filed although the company has long-term borrowings.', effect: '0 points; flagged; not covered. A correction can fill in the line.' }
};

// Section 11.
export const LIMITATIONS = [
  'In this beta, annual statements only: quarterly figures and trailing twelve months are not used yet, so a score can be up to about fifteen months old. The page shows the period end and its age.',
  'Lines a filer reports under its own tags are not read unless a reviewed per-company record covers them; the affected ratios are missing and can be filled in by a correction.',
  'Banks need other ratios (capital, reserves, deposits) and are refused: a balance sheet with bank deposits and loans is not scored. By its industry code, a company is also refused when it is a financial institution, a securities firm, fund or royalty vehicle (asset managers included), an insurer (including insurance brokers), a real estate owner or real-estate investment trust, a holding company or blank check, public administration, a private household or a not-for-profit organisation; managed care is not scored for now. Their scores would not describe their risk. A company whose code {product} does not list needs a classification before it is scored.',
  'In this beta, foreign filers (IFRS, 20-F / 40-F) and statements in other currencies are refused (section One model for every source).',
  'Undrawn committed credit lines are not in the statements; they count only as user entries.',
  'Captive finance: for a reviewed list of manufacturers the finance arm\'s debt is left out (section Data sources and process methodology); every other company with a finance arm counts that debt fully, on a consolidated basis. The general treatment is pending.',
  'Measured on {companies} US-listed companies, most of them small and mid-caps. Private companies\' statements are often unaudited and less complete; {product} shows which inputs are missing, and frequencies for private companies will be measured as payment experience accumulates.',
  'No statements, no score: when the statements cannot be read, the reason is shown instead of an estimate.',
  '{product} takes filed, audited statements at face value; it cannot detect misstated or fraudulent statements. SEC filing signals (auditor changes, late filings, restatements) are shown for that reason.',
  'Equipment and vehicle rental and leasing companies (aircraft lessors among them) have their own benchmarks for debt to EBITDA, interest cover and liabilities to assets; their other ratios share the benchmarks of business services. Telecom and cable companies have their own benchmarks for most ratios, leverage among them; their interest cover and gross margin share the benchmarks of technology (section Industries and benchmarks shows each sub-sector\'s).',
  'Measured on 10-Ks filed {residualPeriod}, energy and retail companies had hard events more often than their scores imply (about {residualLow}-{residualHigh} times at {horizonMonths} months, without the industry adjustment), and technology and industrial companies less often. These residuals change with the cycle: on 10-Ks filed {residualLaterPeriod}, energy companies had hard events less often than their scores imply. A factor estimated from them ranked the later years worse, so the industry adjustment stays the industry risk from Industry data.',
  'Health insurers (managed care) are not scored for now (above). Their benchmarks are kept for when they are; they are unvalidated, since the look-back leaves out financial filers.'
];

// ---------- Definitions (owner, 2026-10-19): one plain line per technical term the page uses ----------
// Each entry: id (the anchor), term (as shown), text, use (regular expressions, case-insensitive, that count as a use of
// the term on the page; the page links the first use to the definition). `onlyIfUsed`: shown only when the page uses
// it (a term of a rule not yet built). about.test.js fails when a listed term is used without a definition, and when
// an abbreviation on the page is neither defined nor in its plain-word list. Illustrative numbers in a definition (the
// AUC example) are examples, not engine values; engine values are {placeholders}.
// sorted by the term as shown ({product} filled)
const termKey = (d) => d.term.replace('{product}', PRODUCT_NAME);
export const DEFINITIONS = [
  { id: 'eightK', term: '8-K items', text: 'An 8-K is a current report of a significant event, usually filed within four business days; each event type has an item number (for example 1.03 bankruptcy, 2.04 an event that makes a debt due early, 3.01 a notice of delisting (a move of the listing to another exchange, or a successor listed under the same ticker, is listed as not counted), 4.01 a change of auditor, 4.02 earlier statements that can no longer be relied on, 5.02 a director or officer leaving).', use: ['\\b8-Ks?\\b'] },
  { id: 'tenK', term: '10-K', text: 'The annual report a company registered with the SEC files, with its audited financial statements.', use: ['\\b10-Ks?\\b(?!/A)'] },
  { id: 'tenKA', term: '10-K/A', text: 'An amendment to a 10-K; when it restates the year, it replaces the original.', use: ['\\b10-K/A\\b'] },
  { id: 'tenQ', term: '10-Q', text: 'The quarterly report a company registered with the SEC files; its statements are reviewed by the auditor, not audited.', use: ['\\b10-Qs?\\b'] },
  { id: 'coverage', term: '12-month liquidity coverage', text: 'Cash and short-term investments plus part of a year of operating cash flow (the last fiscal year\'s, as the estimate), divided by what the company must pay within 12 months: debt due, any cash burn, capital expenditure and part of the dividends. 1.0x means it just covers them.', use: ['liquidity coverage', '\\b\\d+-month coverage'] },
  { id: 'interval', term: '95% interval', text: 'A range around a measured figure, built so that if the measurement were repeated many times on new data of the same kind, 95 of 100 such ranges would contain the true value. The narrower the range, the less the figure would move on new data.', use: ['\\binterval'] },
  { id: 'ceilings', term: 'Ceiling, cap', text: 'An upper limit on the total set by a rule: the distress and negative-equity caps, and the earned-score ceilings (a score of {ceil70Plus} or more, or {ceil85Plus} or more, needs a record of operating profit; statements more than {ceilStaleMonths} months old, high leverage and a bankruptcy filing also set limits). The score is the lower of the limit and the score without it; when several apply, the lowest counts.', use: ['\\bceilings?\\b', '\\bcap\\b'] },
  { id: 'cik', term: 'CIK (Central Index Key)', text: 'The number the SEC gives each company that files with it.', use: ['\\bCIK\\b'] },
  { id: 'bootstrap', term: 'Company bootstrap', text: 'A check on an interval: the companies are drawn again at random many times, each with all its years, and the measurement repeated; the spread of the results gives the interval.', use: ['bootstrap'] },
  { id: 'companyYear', term: 'Company-year', text: 'One company in one year: one scored 10-K.', use: ['company-years?'] },
  { id: 'connector', term: 'Connector', text: 'A source of data {product} can read beyond the SEC filings; each is switched on only after it is measured.', use: ['\\bconnectors?\\b'] },
  { id: 'da', term: 'D&A (depreciation and amortization)', text: 'The non-cash cost of using up fixed and intangible assets, from the cash-flow statement.', use: ['\\bD&A\\b', 'depreciation and amortization'] },
  { id: 'delong', term: 'DeLong', text: 'A standard method (DeLong, DeLong and Clarke-Pearson, 1988) to compute the interval of an AUC, and of the difference between two AUCs measured on the same companies.', use: ['DeLong'] },
  { id: 'dio', term: 'DIO, DSO (days of inventory outstanding; days of sales outstanding)', text: 'How many days of cost of revenue the year-end inventory holds, and how many days of revenue the year-end receivables hold.', use: ['\\bDIO\\b', '\\bDSO\\b'] },
  { id: 'distressedExchange', term: 'Distressed exchange', text: 'Lenders accepting less than they were owed (new debt worth less, or shares) to avoid a default.', use: ['distressed exchange'] },
  { id: 'ebit', term: 'EBIT, EBITA (earnings before interest and taxes; earnings before interest, taxes and amortization)', text: 'EBIT is operating income; EBITA also adds back the amortization of intangible assets.', use: ['\\bEBITA?\\b'] },
  { id: 'ebitda', term: 'EBITDA (earnings before interest, taxes, depreciation and amortization)', text: 'Here always operating income plus D&A.', use: ['\\bEBITDA\\b'] },
  { id: 'ebitdax', term: 'EBITDAX (earnings before interest, taxes, depreciation, amortization and exploration expense)', text: 'EBITDA plus exploration expense and impairments of oil and gas properties, where the 10-K files them; the measure oil and gas producers are compared on.', use: ['\\bEBITDAX\\b'] },
  { id: 'flag', term: 'Flag', text: 'A note on the Score tab (high, medium or low) that points to a rule, a weak ratio or a reading issue; it does not change the score.', use: ['\\bflags?\\b'] },
  { id: 'frequency', term: 'Frequency, share', text: 'How often something happened in a group: the number of 10-Ks followed by the event, divided by the number of 10-Ks. A measured share, not a probability for one company.', use: ['\\bfrequenc(y|ies)\\b', '\\bshares?\\b'] },
  { id: 'goingConcern', term: 'Going-concern doubt', text: 'A statement in the 10-K, usually by the auditor, that there is substantial doubt the company can keep operating for a year after the statements are issued.', use: ['going[- ]concern'] },
  { id: 'goldSet', term: 'Gold set', text: '{goldCompanies} companies whose every line is checked by hand against the printed 10-K; a test that runs with every change.', use: ['gold set'] },
  { id: 'hardEvent', term: 'Hard event', text: 'A credit event counted as failure: {hardEventDef}.', use: ['hard (credit )?events?'] },
  { id: 'industryRisk', term: 'Industry risk multiplier', text: 'The one industry adjustment: the total is multiplied by a factor set by the sub-sector\'s industry risk level ({irMultipliers}).', use: ['industry[- ]risk'] },
  { id: 'approximate', term: 'Input state: approximate', text: 'As derived, but the rule gives an estimate (for example operating income from pre-tax income plus interest). Scored, and labelled approximate.', use: ['\\bapproximate\\b'] },
  { id: 'definedZero', term: 'Input state: defined zero', text: 'The line is truly zero (no debt, no interest) and the ratio earns its full points; with no debt at or near a loss, debt to EBITDA or free cash flow to debt is on the margin ramp, or earns {debtVsCashPct}% of its points in Liquidity where that is more (rule At a loss: cash covers debt).', use: ['defined zero'] },
  { id: 'derivable', term: 'Input state: derived', text: 'A needed line is blank but follows from other filed lines by a stated rule (for example total liabilities = assets minus equity). Scored like a filed line.', use: ['\\bderivable\\b', '\\bderived\\b'] },
  { id: 'missing', term: 'Input state: missing', text: 'A needed line is not in the filing as read. The ratio scores 0, is flagged, and its points count as having no input.', use: ['\\bmissing\\b'] },
  { id: 'notApplicable', term: 'Input state: not applicable', text: 'The ratio does not exist for this company (for example no cost of revenue, so no gross margin); its points are reweighted.', use: ['not applicable'] },
  { id: 'lng', term: 'LNG (liquefied natural gas)', text: 'Natural gas cooled to a liquid for transport.', use: ['\\bLNG\\b'] },
  { id: 'lookback', term: 'Look-back', text: '{product}\'s historical test: every original 10-K of US non-financial companies filed {firstYear}-{lastYear}, scored as it would have been on its filing date, then compared with what happened to the company.', use: ['look-back'] },
  { id: 'maintenanceCapex', term: 'Maintenance capex (capital expenditure)', text: 'The spending on fixed assets needed to keep the business running as it is. The {horizonMonths}-month coverage counts actual capital expenditure; when capital expenditure is not filed, D&A stands in as this estimate.', use: ['maintenance capital expenditure', 'maintenance capex'] },
  { id: 'materialWeakness', term: 'Material weakness', text: 'A serious flaw in a company\'s internal control over financial reporting, reported in the 10-K, that could let a material error go uncaught.', use: ['material weakness'] },
  { id: 'ntTenK', term: 'NT 10-K (notification of late filing)', text: 'A notice that a 10-K will be filed late.', use: ['\\bNT 10-K\\b', '\\blate[- ]filing'] },
  { id: 'ocf', term: 'OCF (operating cash flow)', text: 'The cash a company\'s operations brought in during the year, from the cash-flow statement.', use: ['\\bOCF\\b'] },
  { id: 'paired', term: 'Paired comparison', text: 'The same 10-Ks scored two ways (before and after a change) and compared with each other, so the difference is the change alone.', use: ['\\bpaired\\b'] },
  { id: 'pastPoor', term: 'Past poor', text: 'Beyond the poor point a ratio\'s points keep falling at the fair-to-poor rate, reaching 0 at {pastPoorWidths} times the gap between fair and poor beyond it, instead of dropping at once.', use: ['past (the )?poor', 'below poor'] },
  { id: 'paymentDefault', term: 'Payment default or acceleration', text: 'A missed payment of interest or principal beyond its grace period, or lenders demanding early repayment of a loan because its terms were breached.', use: ['payment default', 'acceleration'] },
  { id: 'pointInTime', term: 'Point in time', text: 'Using only the facts and filings that existed on a given date, never later corrections.', use: ['point in time'] },
  { id: 'pointsWithInput', term: 'Points with an input', text: 'The share of the 100 points whose ratios had an input: a filed, derived or approximate line, or a defined zero (not-applicable points count, since they are reweighted). A missing input scores 0 and is not counted.', use: ['points (had|have|with) an input'] },
  { id: 'ppe', term: 'PP&E (property, plant and equipment)', text: 'A company\'s fixed assets; net PP&E is their value after accumulated depreciation. Read from the balance sheet, not scored.', use: ['\\bPP&E\\b'] },
  { id: 'printed', term: 'Printed statement', text: 'The balance sheet, income statement or cash-flow statement as shown in the filing, line by line with its labels.', use: ['printed (statement|line|balance sheet|10-K)'] },
  { id: 'reweighting', term: 'Reweighting', text: 'When a ratio is not applicable, its points are shared among the other ratios of its category in proportion to their points, so the category keeps its maximum.', use: ['reweight'] },
  { id: 'revision', term: 'Rules date', text: 'The date of the scoring rules a score was computed under; every score records it, with the rules\' revision number in the data (the current rules: {rulesDate}; section Changes to the rules).', use: ['rules date'] },
  { id: 'sec', term: 'SEC, EDGAR (Securities and Exchange Commission; Electronic Data Gathering, Analysis, and Retrieval)', text: 'The US securities regulator, and its public database of company filings.', use: ['\\bSEC\\b', '\\bEDGAR\\b'] },
  { id: 'sic', term: 'SIC (Standard Industrial Classification) code', text: 'The four-digit industry code the SEC assigns to each filer; used to place a company in its industry and sub-sector.', use: ['\\bSIC\\b'] },
  { id: 'signal', term: 'Signal', text: 'A dated fact from the company\'s filings (an 8-K item, a late filing, a material weakness) shown with its measured frequency; never scored.', use: ['\\bsignals?\\b'] },
  { id: 'statementBasis', term: 'Statement basis', text: 'Every input is a figure from the company\'s own financial statements (here the annual statements as filed), never a market price or a provider\'s estimate.', use: ['statement basis'] },
  { id: 'tag', term: 'Tag', text: 'The name of a figure in XBRL; standard tags come from the US GAAP taxonomy, company tags are a filer\'s own.', use: ['\\btags?\\b'] },
  { id: 'guard', term: 'The guard', text: 'The rule a scoring change must pass: on the paired comparison, the ranking of companies that later had a hard event may not get significantly worse at {horizonMonths} months (a significant decline in the AUC smaller than {guardMateriality} is noted, not a fail), nor clearly worse at {horizonLongMonths} months, and no score range may come to hold significantly more failures than its published frequency.', use: ['\\bguard\\b', '"not worse"'] },
  { id: 'ttm', term: 'Trailing twelve months', text: 'A year\'s figures that end at the latest quarter: the last annual figures plus the quarters since, minus the same quarters a year earlier.', use: ['trailing twelve months'] },
  { id: 'gaap', term: 'US GAAP, IFRS (generally accepted accounting principles; International Financial Reporting Standards)', text: 'The accounting rules US companies report under, and the international rules most foreign companies use.', use: ['\\bGAAP\\b', '\\bIFRS\\b'] },
  { id: 'xbrl', term: 'XBRL (eXtensible Business Reporting Language)', text: 'The structured-data format of SEC filings: each figure carries a tag naming what it is (for example us-gaap Revenues), its period and its unit.', use: ['\\bXBRL\\b'] },
  { id: 'auc', term: 'Ranking accuracy (AUC: area under the ROC curve; ROC = receiver operating characteristic)', text: 'How well a score ranks companies. Take one company that went on to fail and one that did not: the AUC is the share of such pairs in which the failing company had the lower score (an AUC of 0.9: in 9 of 10 pairs). 0.5 is a coin toss, 1 is perfect.', use: ['ranking accuracy', '\\bAUC\\b'] },
  { id: 'bandPoints', term: 'Benchmark points', text: 'A ratio\'s four benchmarks (excellent, good, fair, poor), at which it earns 100%, {goodShare}%, {fairShare}% and {poorShare}% of its points, with a straight line between them.', use: ['benchmark points?'] },
  { id: 'benchmark', term: 'Benchmark', text: 'A value of a ratio for the company\'s sub-sector that its own ratio is compared with: four of them (excellent, good, fair, poor) set how many of the ratio\'s points it earns. Each comes from {industryData} or, where none exists, is {assessment}.', use: ['\\bbenchmarks?\\b'] },
  { id: 'category', term: 'Category', text: 'One of the five groups of ratios the score adds up: Liquidity, Financial strength, Profitability, Scale and Stability, each with a maximum number of points.', use: ['\\bcategor(y|ies)\\b'] },
  { id: 'dataCheck', term: 'Data check', text: 'A test run on every score that the statements as read add up (for example assets = liabilities + equity); a failed check is shown above the score and as a high flag.', use: ['data[- ]checks?'] },
  { id: 'filedStatements', term: 'Filed statements', text: 'The company\'s annual financial statements as filed: the balance sheet, income statement and cash-flow statement of its latest 10-K, or the statements uploaded.', use: ['filed (annual )?statements', 'statements as filed'] },
  { id: 'holdout', term: 'Hold-out', text: 'A test on data the rules were not chosen on: every 10-K filed after the rules were frozen is scored with them, and its outcome is measured later.', use: ['hold-out'] },
  { id: 'industry', term: 'Industry, sub-sector', text: 'An industry is one of the {industryCount} industries {product} scores; each is divided into sub-sectors, {subsectorCount} in all, and each company is placed in one sub-sector by its industry code. A sub-sector\'s benchmarks, points and industry risk are those it is scored on.', use: ['\\bsub-sectors?\\b', '\\bindustr(y|ies)\\b'] },
  { id: 'industryData', term: 'Industry data', text: 'Where {product}\'s benchmarks and industry risk levels come from: credit-analysis standards and financial data for each industry, each value recorded with its source and date. A value set by {product} instead is marked {assessment}. {product} reserves the right to update the benchmarks as industry data is updated.', use: ['industry data'] },
  // owner, 2026-10-28: the label of every value the source register marks as judgment
  { id: 'assessment', term: '{product}\'s assessment', text: 'A value set by {product} where no industry data exists. Reviewed when data becomes available.', use: ['[A-Z][a-z]+\'s assessment'] },
  { id: 'informationRatio', term: 'Information ratio', text: 'A ratio shown next to the score with no points: it adds context the score leaves out, or did not separate failures on the look-back.', use: ['information, no points', 'information ratios?', 'no points'] },
  { id: 'label', term: 'Label', text: 'The word shown next to a score for its range (from {topLabel} to {bottomLabel}), marked beta, with how often companies in that range had a hard event.', use: ['\\blabels?\\b'] },
  { id: 'line', term: 'Line', text: 'One figure of the statements, such as revenue, cash or total debt, as {product} reads it.', use: ['\\blines?\\b'] },
  { id: 'marginRamp', term: 'Margin ramp', text: 'A straight line from a margin of {rampFrom} to {rampTo}: a rule that tests a margin applies in full at {rampFrom} or less and not at all from {rampTo}, so a small change in the margin never makes a large change in the score.', use: ['margin ramp'] },
  { id: 'okState', term: 'Input state: filed', text: 'The ratio is computed from the lines as filed.', use: ['\\binput states?\\b'] },
  { id: 'paymentExperience', term: 'Payment experience', text: 'Your own record of how a company pays you (days beyond terms, amounts overdue, any default), entered on the Adjustments tab and kept for the company across its scores.', use: ['payment experience'] },
  { id: 'reviewedPlacement', term: 'Reviewed placement', text: 'A placement of a company in the sub-sector of its business where its industry code describes another, checked against its 10-K and shown on its score.', use: ['reviewed (placements?|classification|rows?)'] },
  { id: 'scoreLimit', term: 'Score limit', text: 'A rule that caps the whole score when a fact outweighs the ratios (heavy losses with little cash, a going-concern doubt, a filed bankruptcy, no record of profit); when several apply, the lowest counts.', use: ['score limits?'] },
  { id: 'scoreRange', term: 'Score range', text: 'One of the six ranges of the score that carry a label (for example 70 to 84); each has its measured frequency of hard events.', use: ['score ranges?'] },
  { id: 'scores', term: 'Filed, Adjusted and Signed score', text: 'Filed: from the statements as filed, never changed. Adjusted: with every adjustment the user has accepted. Signed: the Adjusted score when the user signed it.', use: ['\\b(Filed|Adjusted|Signed) scores?'] },
  { id: 'sizeBand', term: 'Revenue size band', text: 'A revenue range ({peerSizes}); where a ratio\'s benchmarks depend on a company\'s size, each range has its own.', use: ['size bands?'] },
].sort((a, b) => termKey(a).localeCompare(termKey(b), 'en', { numeric: true, sensitivity: 'base' }));

// ---------- industry group names (keys are the engine's buckets) ----------
export const INDUSTRY_NAMES = {
  Technology: 'Technology (also communication services)',
  Retail: 'Retail',
  Manufacturing: 'Manufacturing (also basic materials, and some service industries scored on its bands)',
  Healthcare: 'Healthcare',
  Healthcare_ManagedCare: 'Healthcare: managed care',
  Energy: 'Energy: exploration, production and services',
  Energy_Integrated: 'Energy: integrated oil and gas',
  Utilities_Regulated: 'Utilities: regulated',
  Utilities_Merchant: 'Utilities: merchant power and independent producers',
  Consumer: 'Consumer staples',
  Industrials: 'Industrials (also automotive and residential construction)',
  Industrials_Wholesale: 'Wholesale and distribution',
  BusinessServices: 'Business services',
  Airlines: 'Airlines',
  Restaurants: 'Restaurants'
};

// ---------- V1 invite-only beta (2026-10-15) ----------
// The banner on every page, and the terms each user accepts once at first sign-in (version 3 since 2026-10-16: the name
// Keen and the review notes line; version 2 added the AI line; the server records the
// acceptance per user, server/fileService.js BETA_TERMS_VERSION). Changing the terms text means a new version.
// the hold-out freeze in the Validation section (owner, 2026-10-23; final since the re-freeze of 2026-10-24): the dated
// sentence, from scripts/holdout/freeze.json through holdoutFreeze.js
export const HOLDOUT_FREEZE_TEXT = 'the rules in force when it opened were frozen on {frozenDate}';   // owner, 2026-10-27: the rules by date ({frozenRevision} stays in freeze.json)

export const BETA = {
  // the disclaimer at the top and bottom of every page (owner, 2026-10-27: a red-outlined box; one source), and under each
  // score; owner, 2026-11-09: the owner's wording, and the beta line kept before it for signed-in users
  banner: DISCLAIMER,
  betaLine: '{product} is in an invite-only beta.',
  terms: {
    version: 4,   // 4 (owner, 2026-10-27): "within your account", review notes on a score, the rename note removed; the evidence and upload terms (legal review) become 5
    title: 'Before you start: beta terms',
    readTitle: 'Beta terms',   // the read-only page linked from Settings (owner, 2026-10-27)
    intro: '{product} is in an invite-only beta. Please read and accept these terms once.',
    points: [
      'Testing only. This beta is for trying {product} and giving feedback. Features, rules and scores can change without notice.',
      'Not a credit rating. Scores are a transparent reading of filed statements. They are not credit ratings, and they must not be the sole basis for a credit decision.',
      'Confidential. Keep {product}, its scores and its screens within your account. Do not share them outside it.',
      'Review notes. To write the review notes on a score, {product} sends the figures and findings shown on that score, including your payment entries for that company (dates and days beyond terms, not your notes), to Anthropic\'s Claude API. The notes are written by AI from {product}\'s own findings, are checked automatically against those figures, may still contain errors, and never change the score.',
    ],
    checkbox: 'I have read and accept these beta terms',
    button: 'Accept and continue',
    recorded: 'Your acceptance is recorded with your account and the date.'
  }
  // the signed-out sign-in page (owner, 2026-11-10, invite-only, minimal): the name and the sign-in box only; its intro text,
  // the "What is Keen?" link and the "Request beta access" form were removed (the server's access-request route is kept, not linked)
};

// ---------- Connectors and Settings pages ----------
export const CONNECTORS = {
  intro: 'Where {product} gets the statements it scores, and the additional data planned for later versions.',
  sec: {
    name: 'SEC EDGAR',
    status: 'Available',
    text: 'The filed statements of each company\'s latest annual report (10-K), read by {product}\'s server from SEC EDGAR. No key is needed.',
    detail: '10-K filers reporting in US dollars under US GAAP. A figure filed under a company\'s own tag is marked missing and can be filled in with an accepted correction.'
  },
  // The FMP connector is off and stays off for the beta (owner, 2026-10-23): not listed.
  // Coming soon (owner, 2026-10-28): the list as it stood before 2026-10-23 (be31221) with six more, in the owner's order; one
  // short line each, no vendor names (the bundle test)
  comingSoonTitle: 'Coming soon',
  comingSoonIntro: 'Additional data planned for later versions. Each source is shown for information first, and counts in the score only after it has been tested against outcomes.',
  comingSoon: [
    ['Trade payment data', 'How the company pays its suppliers, reported by a trade data provider.'],
    ['Company news', 'Recent headlines about the company, with links to the source.'],
    ['Liens and judgments', 'Secured-lending filings and court judgments against the company.'],
    ['Regulatory actions and litigation', 'Regulatory actions and lawsuits involving the company.'],
    ['Company registries', 'Late filings, ownership changes and other registry records, where public.'],
    ['Ownership and directors', 'Group structure, shared directors and their past insolvencies.'],
    ['Market signals', 'Share price drawdown, market value and short interest.'],
    ['Covenant data', 'Loan covenants and their headroom.'],
    ['Shipping and customs', 'Shipment volumes, delays and destinations.'],
    ['Job postings', 'Hiring activity, as a sign of growth or retrenchment.'],
    ['Web traffic', 'Visits to the company\'s websites over time.'],
    ['Online reviews and mentions', 'Customer review sites and social media mentions.'],
    ['Employee reviews', 'Employee ratings and review trends.'],
    ['Peers', 'How the company compares with others in its industry.'],
    ['Country risk', 'The risk of the countries the company works in.']
  ]
};

// Settings is the account page (owner, 2026-10-27): the account, the organisation and its members, the beta terms accepted
// Settings is the account page (owner, 2026-10-27: the beta hides organisations; one section, the account and its company)
// The shared demo (owner, 2026-10-28; docs/demo-access-step0-2026-10.md): the banner under the beta box on every page,
// and the account's name where an email would show (the demo user's own address is never shown)
export const DEMO = {
  banner: "Shared demo: other testers can see what you enter. Don't enter real payment data or anything confidential. Cleared regularly.",
  account: 'Shared demo account'
};

export const SETTINGS = {
  intro: 'Your account and the beta terms you accepted.',
  accountTitle: 'Your account',
  signedInAs: 'Signed in as',
  company: 'Company',
  signOut: 'Sign out',
  termsTitle: 'Beta terms',
  termsAccepted: 'You accepted version {version} on {date}.',
  termsLink: 'Read the terms',
  local: 'Local mode: no account. Scores are kept in this browser only.',
  // the files text (on Scored companies since 2026-10-27)
  filesTitle: 'Your scores',
  // with accounts (the beta): kept on the server for the organisation; a deleted file is hidden, its record and versions kept
  filesText: 'Scores, requests, decisions and signatures are kept on {product}\'s server for your account, and every change is recorded. Deleting a score hides it from the list; its record and history are kept.',
  // local mode (development without accounts): this browser only
  filesTextLocal: 'Scores, requests, decisions and signatures are kept in this browser only. Past {maxFiles} scores the oldest are removed first.'
};
