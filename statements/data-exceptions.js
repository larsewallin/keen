// REVIEWED DATA EXCEPTIONS (decision 2026-10-12, step 1 B2b / B3): the one file for every reviewed,
// per-company record that changes how a filing is read. Never a statement value: each entry says how to
// read the filing (which registrant, which bucket, which line is not comparable), with the 10-K evidence
// (tag and value against what FMP shows) and the review date, and is stamped on the inputs it affects.
// Listed in docs/data-exceptions-2026-10.md. A row changes only with sign-off.
//
// Kinds:
//   CLASSIFICATION       ticker -> the sector / industry pair the engine classifies on (the 51 calibration
//                        tickers keep today's buckets; every other ticker is classified by SIC, sic.js)
//   SUCCESSORS           successor CIK -> predecessor registrant, used until the successor files a 10-K
//   COST_NOT_COMPARABLE  ticker -> the filing's cost line is partial: read as ABSENT cost of revenue
//   INVENTORY_COMPANY_TAG ticker -> inventory is reported under a company-specific tag (not in
//                        companyfacts): read as MISSING inventory, never as "no inventory"
//   ADDED_LINES          ticker -> field -> separate face-statement lines the general tag rules do not add (they
//                        are usually part of another line for other filers): added by tag to the field when it was
//                        built from the expected base tag (revision 15, reviewed 2026-10-14)
//   FACE_LINES           ticker -> field -> a line the filer prints on several face lines under company-specific tags,
//                        none a total File's rules can read: the named printed lines summed by tag, only when the
//                        field is blank (2026-10-15, NEE capex; docs/nee-data-gap-2026-10.md)
//   FILING_READINGS      accession -> how one filing is read where its tags disagree with its printed statements, or
//                        where a runtime check flags figures that are as printed (2026-10-21, the scale-mismatch
//                        filings; docs/scale-mismatch-records-2026-10.md)
// Known gap: an unreviewed ticker can still carry a partial cost line in an accepted tag; its tag is
// stamped on the input so a reader can see it and fix it with a correction.

export const EXCEPTIONS_REVIEWED = '2026-10-12';

// ---- classification (the calibration list; bucket in the comment) ----
export const CLASSIFICATION_REASON = 'reviewed override: the calibration bucket is kept (a data provider\'s sector / industry of 2026-10-09)';
// Owner's decision of 2026-10-20 (docs/classification-sic-step0-2026-10.md; calibration policy reason 3, by the business):
// the three discount retailers are on Retail, as their SIC code 5331 puts them; the row keeps them reviewed.
const RETAIL_2026_10_20 = 'reviewed: a discount retailer, on Retail (reviewed 2026-10-20)';
// owner, 2026-10-23 (engine item 1): the calibration tickers are classified by code like every other company; a reviewed
// row (INDUSTRY_REVIEWED) only where the 10-K shows the code is wrong (Spectrum Brands). The 2026-10-09 rows were:
// AAPL, MSFT, WMT, TGT, CAT, BA, JNJ, PFE, XOM, NEE, PG, KO, DAL, UAL, MCD, GOOGL, INTC, UNH, CVX, DUK, VISN, VIAV, LITE, FIVE, OLLI, BURL, UFPI, EHC, MOH, CNC, AR, RRC, SM, IDA, HE, POR, HELE, SPB, ATKR, RBC, RRX, ALK, JBLU, SAVE, WING, SHAK, SG.
export const CLASSIFICATION = Object.freeze({});
// revision 69 (owner, 2026-10-23): four calibration tickers placed by a reviewed row with its 10-K instead (INDUSTRY_REVIEWED);
// still calibration companies
// (owner, 2026-10-23, engine item 1) every other calibration ticker by its code, Spectrum Brands by a reviewed row;
export const CLASSIFICATION_REPLACED = Object.freeze(['IBP', 'NRG', 'VST', 'CENT', 'AAPL', 'MSFT', 'WMT', 'TGT', 'CAT', 'BA', 'JNJ', 'PFE', 'XOM', 'NEE', 'PG', 'KO', 'DAL', 'UAL', 'MCD', 'GOOGL', 'INTC', 'UNH', 'CVX', 'DUK', 'VISN', 'VIAV', 'LITE', 'FIVE', 'OLLI', 'BURL', 'UFPI', 'EHC', 'MOH', 'CNC', 'AR', 'RRC', 'SM', 'IDA', 'HE', 'POR', 'HELE', 'SPB', 'ATKR', 'RBC', 'RRX', 'ALK', 'JBLU', 'SAVE', 'WING', 'SHAK', 'SG']);

// ---- successor registrants (keyed by the successor's CIK, as SEC's ticker list gives it) ----
export const SUCCESSORS = Object.freeze({
    '0002115436': {
        ticker: 'XOM', successorName: 'ExxonMobil Holdings Corp',
        predecessorCik: '0000034088', predecessorName: 'Exxon Mobil Corporation',
        reason: 'holding-company reorganisation (Form 8-K12B filed 2026-07-01); the new registrant has not filed a 10-K yet',
        reviewed: '2026-10-12'
    }
});

// ---- cost line not comparable: read as absent cost of revenue ----
const M = 1e6;
export const COST_NOT_COMPARABLE = Object.freeze({
    UNH: { tag: 'CostOfGoodsAndServicesSold', value: 50655 * M, fmp: 364650 * M, accession: '0000731766-26-000062', filing: '10-K FY2025',
        evidence: 'cost of products sold only; medical costs (313,995) are tagged PolicyholderBenefitsAndClaimsIncurredNet', reviewed: '2026-10-12' },
    CNC: { tag: 'CostOfGoodsAndServicesSold', value: 2670 * M, fmp: 170944 * M, accession: '0001071739-26-000049', filing: '10-K FY2025',
        evidence: 'cost of products sold only; medical costs (157,702) are tagged PolicyholderBenefitsAndClaimsIncurredNet', reviewed: '2026-10-12' },
    RRC: { tag: 'CostOfGoodsAndServicesSold', value: 185.554 * M, fmp: 1973.448 * M, accession: '0001193125-26-067292', filing: '10-K FY2025',
        evidence: 'one cost line, 9% of a data provider\'s cost of revenue; total costs and expenses are 2,283.8', reviewed: '2026-10-12' },
    CVX: { tag: 'CostOfGoodsAndServicesSold', value: 108214 * M, fmp: 128346 * M, accession: '0000093410-26-000078', filing: '10-K FY2025',
        evidence: 'purchased crude oil and products only; operating, selling and production costs (28,005) are tagged OperatingCostsAndExpenses', reviewed: '2026-10-12' }
});

// ---- inventory under a company-specific tag: read as missing ----
// VST's row (2026-10-12) was removed on 2026-10-14 with sign-off: its evidence was wrong. VST tags InventoryNet, filed
// only per member, which companyfacts leaves out; the face-line rule reads the printed lines (1,016, FMP's figure).
export const INVENTORY_COMPANY_TAG = Object.freeze({});

// ---- separate face lines added to a field (revision 15, data verification D3 / D4) ----
// Each row names the face lines (label and amount in $M) as evidence. The general rules leave them out because for
// most filers the same tags are part of another line (unbilled receivables inside trade receivables; amortization
// inside a D&A total), which would double count.
export const ADDED_LINES = Object.freeze({
    IDA: { 'balance.netReceivables': { base: 'tag AccountsReceivableNetCurrent', add: ['UnbilledReceivablesCurrent', 'OtherReceivables'], kind: 'I',
        accession: '0001057877-26-000028', filing: '10-K FY2025',
        evidence: 'balance sheet, Receivables: "Customer" 97.7, "Other" 37.8, "Accrued unbilled revenues" 79.9 as separate current lines', reviewed: '2026-10-14' } },
    // D&A: the tag read as the total holds depreciation only; the amortization lines are separate on the cash-flow face
    IBP: { 'cashFlow.depreciationAndAmortization': { base: 'tag DepreciationAndAmortization', add: ['AmortizationOfIntangibleAssets'], kind: 'D',
        accession: '0001580905-26-000004', filing: '10-K FY2025',
        evidence: 'cash flows: "Depreciation and amortization of property and equipment" 66.2 and "Amortization of intangibles" 41.1 as separate lines (107.3)', reviewed: '2026-10-14' } },
    VIAV: { 'cashFlow.depreciationAndAmortization': { base: 'sum of Depreciation + AmortizationOfIntangibleAssets', add: ['CostDepreciationAmortizationAndDepletion'], kind: 'D',
        accession: '0001628280-26-056765', filing: '10-K FY2026',
        evidence: 'cash flows: "Depreciation expense" 40.4 and "Amortization of acquired technologies and other intangibles" 67.9 = intangibles 22.5 + acquired technology in cost of revenues 45.4 (108.3)', reviewed: '2026-10-14' } }
});

// NEE prints its capital spending on four cash-flow lines, three of them under company-specific tags, and tags no
// PP&E-purchase total; the face rule reads capex only from one printed line, so capex was blank (12-month coverage and
// FCF / debt missing). The sum equals the total its MD&A reports.
export const FACE_LINES = Object.freeze({
    NEE: { 'cashFlow.capitalExpenditure': { statement: 'cash', sign: -1,
        lines: ['nee:CapitalExpendituresOfFPL', 'nee:IndependentPowerInvestments', 'us-gaap:PaymentsForProceedsFromNuclearFuel', 'nee:OtherCapitalExpenditures'],
        accession: '0000753308-26-000015', filing: '10-K FY2025',
        evidence: 'cash flows, investing activities: "Capital expenditures of FPL" 8,719 + "Independent power and other investments of NEER" 15,332 + "Nuclear fuel purchases" 553 + "Other capital expenditures" 2 = 24,606, the MD&A\'s "Total capital expenditures, independent power and other investments and nuclear fuel purchases"',
        reviewed: '2026-10-15' } }
});

// ---- reviewed industry for companies outside the calibration list (decision 2026-10-14, revision 16) ----
// SIC put these in the wrong group (small/mid-cap review A6, A7, A10). Each is scored on the bucket its peers use.
// Revision 19 (2026-10-15, with the industry bands from data; changed rows, sign-off on PR): their groups now have
// business-model bands from data, so AVO is scored on Wholesale / Distribution (Industrials_Wholesale) and CRVL, IBEX,
// HCSG on Business services (BusinessServices; until then the Manufacturing fallback with the interim-bands notice).
// `group` names the group; `interim` is set only while a group has no bands of its own.
export const INDUSTRY_REVIEWED = Object.freeze({
    AVO: { sector: 'Industrials', industry: 'Industrial - Distribution', group: 'Wholesale / Distribution (food)', sic: 700,
        evidence: 'Mission Produce sources, packs and distributes avocados and mangoes; SIC 0700 (agricultural services) put it on the Manufacturing fallback', reviewed: '2026-10-14' },
    CRVL: { sector: 'Industrials', industry: 'Specialty Business Services', group: 'Business services', sic: 6411,
        evidence: 'CorVel provides claims-management and cost-containment services; SIC 6411 (insurance agents) mapped it to Financial Services', reviewed: '2026-10-14' },
    IBEX: { sector: 'Industrials', industry: 'Specialty Business Services', group: 'Business services (outsourcing)', sic: 7374,
        evidence: 'IBEX runs outsourced customer engagement (BPO); SIC 7374 (data processing) mapped it to Technology', reviewed: '2026-10-14' },
    HCSG: { sector: 'Industrials', industry: 'Specialty Business Services', group: 'Business services (outsourcing)', sic: 8050,
        evidence: 'Healthcare Services Group provides housekeeping and dining services to nursing homes; SIC 8050 (nursing care) mapped it to Healthcare', reviewed: '2026-10-14' },
    CTAS: { sector: 'Industrials', industry: 'Specialty Business Services', group: 'Business services (uniform rental)', sic: 2320,
        evidence: 'Cintas rents, cleans and services uniforms and supplies for businesses (route-based services); SIC 2320 (men\'s and boys\' furnishings) would move it to Consumer with the apparel rule of revision 35', reviewed: '2026-10-19' },
    IREN: { sector: 'Technology', industry: 'Information Technology Services', group: 'Technology (data centres)', sic: 6199,
        evidence: 'IREN Limited owns and operates data centres that it uses for bitcoin mining and GPU cloud (AI) services; SIC 6199 (finance services) mapped it to Financial Services, scored on the Manufacturing fallback with the interim note', reviewed: '2026-10-19' },
    // revision 47 (owner, 2026-10-22, on #205): placed by a reviewed code (`asSic`): the profile takes that code's sub-sector and
    // the band group that code has in work-order step 1 (scoring-engine/classification.js), not the refused code it files under
    CBRE: { sector: 'Real Estate', industry: 'Real Estate - Services', group: 'Professional & other business services (as SIC 6531, real estate agents and managers)', sic: 6500, asSic: 6531,
        evidence: 'CBRE "is the world\'s largest commercial real estate services and investments firm" (10-K FY2025, 0001138118-26-000005, Item 1, page 1); SIC 6500 (real estate) is refused as a real estate owner, the Master\'s 6500 row unchanged', reviewed: '2026-10-22' },
    TPL: { sector: 'Energy', industry: 'Oil & Gas Exploration & Production', group: 'Oil & gas exploration & production (as SIC 1311)', sic: 6792, asSic: 1311,
        evidence: 'Texas Pacific Land owns about 882,000 surface acres and oil and gas royalty interests in the Permian Basin (10-K FY2025, 0001811074-26-000018, Item 1, page 1); two segments, Land and Resource Management (62% of 2025 revenue; oil and gas royalties 52%, page 4) and Water Services and Operations (38%, page 5); SIC 6792 (oil royalty traders) is refused as a royalty vehicle', reviewed: '2026-10-22' },
    // revision 48 (owner, 2026-10-23, on #206): placed by a reviewed code, as CBRE and TPL; a row for a company the look-back
    // or SEC serves without a ticker is keyed by its CIK, and every row carries `cik` (INDUSTRY_REVIEWED_BY_CIK)
    CCL: { cik: '0000815097', sector: 'Consumer Cyclical', industry: 'Travel Services', group: 'Gaming, amusement, recreation & arts (as SIC 7990, cruise lines)', sic: 4400, asSic: 7990,
        evidence: 'Carnival Corporation & plc "are the largest global cruise company, and among the largest leisure travel companies" (10-K FY2025, 0000815097-26-000007, Item 1, page 4); SIC 4400 (water transportation) put the cruise lines on shipping (L3)', reviewed: '2026-10-23' },
    CUK: { cik: '0001125259', sector: 'Consumer Cyclical', industry: 'Travel Services', group: 'Gaming, amusement, recreation & arts (as SIC 7990, cruise lines)', sic: 4400, asSic: 7990,
        evidence: 'Carnival plc, co-registrant of Carnival Corporation\'s 10-K (10-K FY2025, 0000815097-26-000007, Item 1, page 4: "the largest global cruise company"); SIC 4400 put it on shipping (L3)', reviewed: '2026-10-23' },
    RCL: { cik: '0000884887', sector: 'Consumer Cyclical', industry: 'Travel Services', group: 'Gaming, amusement, recreation & arts (as SIC 7990, cruise lines)', sic: 4400, asSic: 7990,
        evidence: 'Royal Caribbean Group is "a vacation industry leader, owning and operating three global cruise vacation brands" (10-K FY2025, 0000884887-26-000007, Item 1, page 2); SIC 4400 put it on shipping (L3)', reviewed: '2026-10-23' },
    NCLH: { cik: '0001513761', sector: 'Consumer Cyclical', industry: 'Travel Services', group: 'Gaming, amusement, recreation & arts (as SIC 7990, cruise lines)', sic: 4400, asSic: 7990,
        evidence: 'Norwegian Cruise Line Holdings is "a leading global cruise company" operating three cruise brands (10-K FY2025, 0001104659-26-022067, Item 1, page 8); SIC 4400 put it on shipping (L3)', reviewed: '2026-10-23' },
    '0001318742': { cik: '0001318742', sector: 'Consumer Cyclical', industry: 'Travel Services', group: 'Gaming, amusement, recreation & arts (as SIC 7990, cruise lines)', sic: 4400, asSic: 7990,
        evidence: 'NCL Corporation, the cruise-operating subsidiary of Norwegian Cruise Line Holdings, files its own 10-K: "a leading global cruise company" (10-K FY2025, 0001104659-26-022070, Item 1, page 8); no ticker; SIC 4400 put it on shipping (L3)', reviewed: '2026-10-23' },
    LIND: { cik: '0001512499', sector: 'Consumer Cyclical', industry: 'Travel Services', group: 'Gaming, amusement, recreation & arts (as SIC 7990, cruise lines)', sic: 4700, asSic: 7990,
        evidence: 'Lindblad "has been providing marine expedition adventures and active travel experiences globally" since 1979 (10-K FY2025, 0001437749-26-005873, Item 1, page 2); SIC 4700 put it on brokers and logistics (W3)', reviewed: '2026-10-23' },
    BKNG: { cik: '0001075531', sector: 'Consumer Cyclical', industry: 'Travel Services', group: 'Professional & other business services (as SIC 4724, travel agencies)', sic: 4700, asSic: 4724,
        evidence: 'Booking Holdings derives "substantially all of our revenues from providing online travel reservation services" (10-K FY2025, 0001075531-26-000009, Item 1, pages 1-2); SIC 4700 put it on brokers and logistics (W3)', reviewed: '2026-10-23' },
    EXPE: { cik: '0001324424', sector: 'Consumer Cyclical', industry: 'Travel Services', group: 'Professional & other business services (as SIC 4724, travel agencies)', sic: 4700, asSic: 4724,
        evidence: 'Expedia Group "is the global travel marketplace" (10-K FY2025, 0001324424-26-000008, Item 1, page 1); SIC 4700 put it on brokers and logistics (W3)', reviewed: '2026-10-23' },
    '0001394159': { cik: '0001394159', sector: 'Consumer Cyclical', industry: 'Travel Services', group: 'Professional & other business services (as SIC 4724, travel agencies)', sic: 4700, asSic: 4724,
        evidence: 'Orbitz Worldwide "is a global online travel company" (10-K FY2014, 0001394159-15-000045, Item 1, page 4; acquired by Expedia in 2015, no ticker); SIC 4700 put it on brokers and logistics (W3)', reviewed: '2026-10-23' },
    GBTG: { cik: '0001820872', sector: 'Consumer Cyclical', industry: 'Travel Services', group: 'Professional & other business services (as SIC 4724, travel agencies)', sic: 4700, asSic: 4724,
        evidence: 'Global Business Travel Group (Amex GBT) is "a leading technology and services company for travel, expense, and meetings & events" (10-K FY2025, 0001628280-26-015817, Item 1, page 3); SIC 4700 put it on brokers and logistics (W3)', reviewed: '2026-10-23' },
    '0001828852': { cik: '0001828852', sector: 'Consumer Cyclical', industry: 'Travel Services', group: 'Professional & other business services (as SIC 4724, travel agencies)', sic: 4700, asSic: 4724,
        evidence: 'Mondee Holdings, "a leading travel technology company" with a marketplace for leisure travel bookings (10-K FY2023, 0001828852-24-000034, Item 1, page 12; no longer listed); SIC 4700 put it on brokers and logistics (W3)', reviewed: '2026-10-23' },
    NTRP: { cik: '0000788611', sector: 'Consumer Cyclical', industry: 'Travel Services', group: 'Professional & other business services (as SIC 4724, travel agencies)', sic: 4700, asSic: 4724,
        evidence: 'NextTrip is "a technology-forward travel and media company" with travel booking technology (10-K FY2026, 0001493152-26-026334, Item 1, page 4); SIC 4700 put it on brokers and logistics (W3)', reviewed: '2026-10-23' },
    '0001424755': { cik: '0001424755', sector: 'Consumer Cyclical', industry: 'Travel Services', group: 'Professional & other business services (as SIC 4724, travel agencies)', sic: 4700, asSic: 4724,
        evidence: 'Travelport operates "a travel commerce platform providing distribution, technology, payment, mobile and other solutions for the global travel and tourism industry" (10-K FY2018, 0001558370-19-000911, Item 1, page 3; taken private in 2019, no ticker); SIC 4700 put it on brokers and logistics (W3)', reviewed: '2026-10-23' },
    '0001498232': { cik: '0001498232', sector: 'Consumer Cyclical', industry: 'Travel Services', group: 'Professional & other business services (as SIC 4724, travel agencies)', sic: 4700, asSic: 4724,
        evidence: 'TripBorn "is an eCommerce aggregator" of travel and hospitality vendors (10-K FY2020, 0001214659-21-009631, Item 1, page 4; no ticker); SIC 4700 put it on brokers and logistics (W3)', reviewed: '2026-10-23' },
    '0001687505': { cik: '0001687505', sector: 'Consumer Cyclical', industry: 'Travel Services', group: 'Professional & other business services (as SIC 4724, travel agencies)', sic: 4700, asSic: 4724,
        evidence: 'Sinorama "is a travel operator company" selling tour packages (10-K FY2017, 0001144204-18-020946, Item 1, page 3; no ticker); SIC 4700 put it on brokers and logistics (W3)', reviewed: '2026-10-23' },
    UPS: { cik: '0001090727', sector: 'Industrials', industry: 'Integrated Freight & Logistics', group: 'Passenger ground transport, couriers & postal (as SIC 4215, courier services)', sic: 4210, asSic: 4215,
        evidence: 'UPS "is a global package delivery and logistics provider"; its two reporting segments are U.S. Domestic Package and International Package (10-K FY2025, 0001628280-26-008432, Item 1, pages 1 and 3); SIC 4210 put it on asset-based trucking (W2)', reviewed: '2026-10-23' },
    LSTR: { cik: '0000853816', sector: 'Industrials', industry: 'Integrated Freight & Logistics', group: 'Brokers, 3PL & warehousing (as SIC 4731, freight transportation arrangement)', sic: 4213, asSic: 4731,
        evidence: 'Landstar is "a technology-enabled, asset-light provider of integrated transportation management solutions ... utilizing a network of agents, third party capacity providers and employees" (10-K FY2025, 0001193125-26-064756, Item 1, page 3); net property and equipment 16.0% of total assets ($261.3M / $1,635.9M, balance sheet page 44), within the asset-light test\'s "about 15%" (judgment, owner 2026-10-23); SIC 4213 put it on asset-based trucking (W2)', reviewed: '2026-10-23' },
    // revision 56 (owner, 2026-10-23; built as 53, renumbered on rebase): placements out of M2 and M4 (docs/bands-m2-m4-sic-step0-2026-10.md), each by its 10-K
    GLW: { cik: '0000024741', sector: 'Technology', industry: 'Hardware, Equipment & Parts', group: 'Hardware, electronics & semiconductors (as SIC 3679, electronic components)', sic: 3357, asSic: 3679,
        evidence: 'Today, Corning\u2019s markets include optical communications, display, mobile consumer electronics, automotive, life sciences, semiconductors and solar (10-K FY2025, 0000024741-26-000124, Item 1, page 2); SIC 3357 put it in wire and cable (M2)', reviewed: '2026-10-23' },
    BDC: { cik: '0000913142', sector: 'Technology', industry: 'Hardware, Equipment & Parts', group: 'Hardware, electronics & semiconductors (as SIC 3679, electronic components)', sic: 3357, asSic: 3679,
        evidence: 'Belden is "a leading global supplier of complete connection solutions" (networking, cable and connectivity) (10-K FY2025, 0000913142-26-000009, Item 1, page 2); SIC 3357 put it in wire and cable (M2)', reviewed: '2026-10-23' },
    '0000886035': { cik: '0000886035', sector: 'Industrials', industry: 'Electrical Equipment & Parts', group: 'General industrial manufacturing (as SIC 3640, electric wiring equipment)', sic: 3357, asSic: 3640,
        evidence: '"a global leader in the development, design, manufacture, marketing and distribution of copper, aluminum and fiber optic wire and cable products" (10-K FY2017, 0000886035-18-000020, Item 1, page 3); SIC 3357 put it in wire and cable (M2)', reviewed: '2026-10-23' },
    '0000079958': { cik: '0000079958', sector: 'Industrials', industry: 'Aerospace & Defense', group: 'Aerospace & defense (as SIC 3728, aircraft parts)', sic: 3320, asSic: 3728,
        evidence: '"provides high-quality investment castings, forgings, fasteners/fastener systems and aerostructures for critical aerospace and power applications" (10-K FY2015, 0000079958-15-000035, Item 1, page 1); SIC 3320 put it in iron and steel foundries (M2)', reviewed: '2026-10-23' },
    HWM: { cik: '0000004281', sector: 'Industrials', industry: 'Aerospace & Defense', group: 'Aerospace & defense (as SIC 3728, aircraft parts)', sic: 3350, asSic: 3728,
        evidence: '"Howmet is a leading global provider of advanced engineered solutions for the aerospace and transportation industries" (10-K FY2025, 0000004281-26-000012, Item 1, page 1); SIC 3350 put it in rolling, drawing and extruding of nonferrous metals (M2)', reviewed: '2026-10-23' },
    '0001068717': { cik: '0001068717', sector: 'Industrials', industry: 'Aerospace & Defense', group: 'Aerospace & defense (as SIC 3728, aircraft parts)', sic: 3350, asSic: 3728,
        evidence: '"a leading producer and global supplier of titanium mill products, and a manufacturer of fabricated titanium and specialty metal components for the international aerospace, defense, energy, medical device" and other markets (10-K FY2014, 0001068717-15-000004, Item 1, page 1); SIC 3350 put it in rolling, drawing and extruding of nonferrous metals (M2)', reviewed: '2026-10-23' },
    NX: { cik: '0001423221', sector: 'Basic Materials', industry: 'Construction Materials', group: 'Building materials & aggregates (as SIC 3290, nonmetallic mineral products)', sic: 3350, asSic: 3290,
        evidence: '"We currently manufacture and distribute components for original equipment manufacturers (OEM) in the building products industry" (10-K FY2025, 0001423221-25-000100, Item 1, page 5); SIC 3350 put it in rolling, drawing and extruding of nonferrous metals (M2)', reviewed: '2026-10-23' },
    '0001048685': { cik: '0001048685', sector: 'Industrials', industry: 'Industrial - Distribution', group: 'Distributors (as SIC 5090, wholesale durable goods)', sic: 3341, asSic: 5090,
        evidence: 'the company "operate[s] twenty-eight scrap metal recycling facilities" (10-K FY2014, 0001193125-15-131468, Item 1); SIC 3341 put it in secondary smelting of nonferrous metals (M2)', reviewed: '2026-10-23' },
    AQMS: { cik: '0001621832', sector: 'Industrials', industry: 'Industrial - Distribution', group: 'Distributors (as SIC 5090, wholesale durable goods)', sic: 3341, asSic: 5090,
        evidence: 'incorporated "to develop and commercialize metals recycling technologies based on its proprietary AquaRefining process" (10-K FY2025, 0001437749-26-010705, Item 1, page 2); SIC 3341 put it in secondary smelting of nonferrous metals (M2)', reviewed: '2026-10-23' },
    '0000850460': { cik: '0000850460', sector: 'Industrials', industry: 'Electrical Equipment & Parts', group: 'General industrial manufacturing (as SIC 3640, electric wiring equipment)', sic: 3350, asSic: 3640,
        evidence: '"The Company manufactures a broad range of electrical wire and cables, used to distribute power from the transmission grid to the wall outlet or switch" (10-K FY2023, 0000850460-24-000017, Item 1, page 1); SIC 3350 put it in rolling, drawing and extruding of nonferrous metals (M2)', reviewed: '2026-10-23' },
    BWEN: { cik: '0001120370', sector: 'Industrials', industry: 'Industrial - Machinery', group: 'General industrial manufacturing (as SIC 3990, miscellaneous manufacturing)', sic: 3360, asSic: 3990,
        evidence: '"Broadwind is a precision manufacturer of structures, equipment and components for power generation, critical infrastructure" and other markets (10-K FY2025, 0001437749-26-007742, Item 1, page 4); SIC 3360 put it in nonferrous foundries (M2)', reviewed: '2026-10-23' },
    MATW: { cik: '0000063296', sector: 'Industrials', industry: 'Industrial - Machinery', group: 'General industrial manufacturing (as SIC 3990, miscellaneous manufacturing)', sic: 3360, asSic: 3990,
        evidence: '"a global provider of memorialization products, industrial technologies and brand solutions" (10-K FY2025, 0000063296-25-000070, Item 1, page 2); SIC 3360 put it in nonferrous foundries (M2)', reviewed: '2026-10-23' },
    BOOM: { cik: '0000034067', sector: 'Industrials', industry: 'Industrial - Machinery', group: 'General industrial manufacturing (as SIC 3990, miscellaneous manufacturing)', sic: 3390, asSic: 3990,
        evidence: 'DMC Global "operates three manufacturing businesses: Arcadia Products, DynaEnergetics and NobelClad" (10-K FY2025, 0000034067-26-000009, Item 1, page 1); SIC 3390 put it in miscellaneous primary metal products (M2)', reviewed: '2026-10-23' },
    SPLP: { cik: '0001452857', sector: 'Industrials', industry: 'Industrial - Machinery', group: 'General industrial manufacturing (as SIC 3990, miscellaneous manufacturing)', sic: 3390, asSic: 3990,
        evidence: '"a diversified global holding company that owns and operates businesses and has significant interests in various companies, including diversified industrial products, energy, banking, defense, supply chain management and logistics and youth sports" (10-K FY2024, 0001452857-25-000010, Item 1, page 4); SIC 3390 put it in miscellaneous primary metal products (M2)', reviewed: '2026-10-23' },
    KMB: { cik: '0000055785', sector: 'Consumer Defensive', industry: 'Household & Personal Products', group: 'Household & personal products (as SIC 2840, cleaning and household products)', sic: 2670, asSic: 2840,
        evidence: '"We are principally engaged in the manufacturing and marketing of a wide range of products made from natural or synthetic fibers and materials using advanced technologies in fibers, nonwovens and absorbency" (personal care and consumer tissue) (10-K FY2025, 0001628280-26-007567, Item 1); SIC 2670 put it in converted paper (M4)', reviewed: '2026-10-23' },
    REYN: { cik: '0001786431', sector: 'Consumer Defensive', industry: 'Household & Personal Products', group: 'Household & personal products (as SIC 2840, cleaning and household products)', sic: 2673, asSic: 2840,
        evidence: 'household products "sold under the Reynolds Wrap, Reynolds Kitchens and EZ Foil brands" (10-K FY2025, 0001628280-26-005284, Item 1, page 6); SIC 2673 put it in plastic, foil and coated paper bags (M4)', reviewed: '2026-10-23' },
    AVY: { cik: '0000008818', sector: 'Industrials', industry: 'Industrial - Machinery', group: 'General industrial manufacturing (as SIC 3990, miscellaneous manufacturing)', sic: 2670, asSic: 3990,
        evidence: '"We are a global leader in materials science and digital identification solutions" (10-K FY2025, 0000008818-26-000015, Item 1, page 2); SIC 2670 put it in converted paper (M4)', reviewed: '2026-10-23' },
    '0000082166': { cik: '0000082166', sector: 'Industrials', industry: 'Industrial - Machinery', group: 'General industrial manufacturing (as SIC 3990, miscellaneous manufacturing)', sic: 3081, asSic: 3990,
        evidence: '"a diversified technology company providing a variety of products to customers within the industrial, agricultural, geomembrane, construction, commercial lighter-than-air, and aerospace and defense markets" (10-K FY2021, 0000082166-21-000042, Item 1, page 3); SIC 3081 put it in plastic film and sheet (M4)', reviewed: '2026-10-23' },
    DSS: { cik: '0000771999', sector: 'Industrials', industry: 'Specialty Business Services', group: 'Professional & other business services (as SIC 7389, business services)', sic: 2650, asSic: 7389,
        evidence: 'DSS "currently operates four distinct business lines": product packaging, biotechnology, commercial lending, securities and investment management (10-K FY2025, 0001493152-26-014231, Item 1); SIC 2650 put it in paperboard containers (M4)', reviewed: '2026-10-23' },
    '0000920321': { cik: '0000920321', sector: 'Industrials', industry: 'Specialty Business Services', group: 'Professional & other business services (as SIC 7389, business services)', sic: 2670, asSic: 7389,
        evidence: '"a diversified manufacturing company focused on print-related products": envelope converting, commercial printing and label manufacturing (10-K FY2016, 0000920321-17-000019, Item 1, page 2); SIC 2670 put it in converted paper (M4)', reviewed: '2026-10-23' },
    '0000011199': { cik: '0000011199', sector: 'Consumer Cyclical', industry: 'Packaging & Containers', group: 'Packaging, container codes (as SIC 3081, plastic film and sheet)', sic: 2670, asSic: 3081,
        evidence: '(Bemis Company before its 2019 acquisition by Amcor) "We are a global manufacturer of packaging products" (flexible plastic packaging) (10-K FY2018, 0000011199-19-000006, Item 1, page 5); SIC 2670 put it in converted paper (M4)', reviewed: '2026-10-23' },
    '0001473597': { cik: '0001473597', sector: 'Technology', industry: 'Hardware, Equipment & Parts', group: 'Hardware, electronics & semiconductors (as SIC 3679, electronic components)', sic: 3081, asSic: 3679,
        evidence: '"we evolved into a global provider of encapsulants to the solar industry" (10-K FY2018, 0001171843-19-002008, Item 1); SIC 3081 put it in plastic film and sheet (M4)', reviewed: '2026-10-23' },
    TWI: { cik: '0000899751', sector: 'Consumer Cyclical', industry: 'Auto - Parts', group: 'Auto parts & suppliers (as SIC 3714, motor vehicle parts)', sic: 3312, asSic: 3714,
        evidence: '"Titan, is a global wheel, tire, and undercarriage industrial manufacturer and supplier" (10-K FY2025, 0000899751-26-000007, Item 1, page 4); SIC 3312 put it in steel works (M2)', reviewed: '2026-10-23' },
    ROCK: { cik: '0000912562', sector: 'Basic Materials', industry: 'Construction Materials', group: 'Building materials & aggregates (as SIC 3290, nonmetallic mineral products)', sic: 3310, asSic: 3290,
        evidence: '"a leading manufacturer and provider of products and services for the residential, agtech and infrastructure markets" (10-K FY2025, 0000912562-26-000025, Item 1, page 4); SIC 3310 put it in steel works (M2)', reviewed: '2026-10-23' },
    // revision 67 (owner, 2026-10-23): the walkthrough's placements, each by its 10-K
    LEN: { cik: '0000920760', sector: 'Consumer Cyclical', industry: 'Residential Construction', group: 'Homebuilders & land developers (as SIC 1531, operative builders)', sic: 1520, asSic: 1531,
        evidence: 'Lennar: "We are one of the largest homebuilders in the United States by deliveries, revenues and net earnings" (10-K FY2025, 0001628280-26-003870, Item 1, page 1); SIC 1520 put it among general contractors (C1)', reviewed: '2026-10-23' },
    FAST: { cik: '0000815556', sector: 'Industrials', industry: 'Industrial - Distribution', group: 'Distributors (as SIC 5085, industrial supplies)', sic: 5200, asSic: 5085,
        evidence: '"Fastenal is a global leader in the wholesale distribution of industrial and construction supplies" (10-K FY2025, 0000815556-26-000009, page 30; Note 1, page 51); SIC 5200 put it in building-materials retail (R3)', reviewed: '2026-10-23' },
    COP: { cik: '0001163165', sector: 'Energy', industry: 'Oil & Gas Exploration & Production', group: 'Oil & gas exploration & production (as SIC 1311)', sic: 2911, asSic: 1311,
        evidence: '"ConocoPhillips is an independent E&P company" (10-K FY2025, 0001163165-26-000009, Item 1 and 2, page 2); "In April 2012, ConocoPhillips completed the separation of the downstream business into an independent, publicly traded energy company, Phillips 66" (page 2); SIC 2911 put it in refining and integrated oil (E4)', reviewed: '2026-10-23' },
    DIS: { cik: '0001744489', sector: 'Communication Services', industry: 'Entertainment', group: 'Media, publishing & content (as SIC 7812, motion picture and video production)', sic: 7990, asSic: 7812,
        evidence: 'Disney "is a diversified worldwide entertainment company with operations in three segments: Entertainment, Sports and Experiences" (10-K FY2025, 0001744489-25-000155, Item 1, page 2); third-party revenue FY2025: Entertainment $42,018M and Sports $16,251M (media, 62%), Experiences $36,156M (Note 1, page 79); the media placement is judgment (the company is rated under a media methodology); SIC 7990 put it in amusement and recreation (G2)', reviewed: '2026-10-23' },
    // revision 69 (owner, 2026-10-23): the S&P 500 placement scan's rows, the judgment picks and the five signed off earlier,
    // each by its 10-K
    GIS: { cik: '0000040704', sector: 'Consumer Defensive', industry: 'Packaged Foods', group: 'Packaged food, beverages & tobacco (as SIC 2099)', sic: 2040, asSic: 2099,
        evidence: 'General Mills is "a leading global manufacturer and marketer of branded consumer foods" (10-K FY2026, 0001628280-26-046466, Item 1); SIC 2040 put it in agribusiness and commodity processing (A3)', reviewed: '2026-10-23' },
    HSY: { cik: '0000047111', sector: 'Consumer Defensive', industry: 'Confectioners', group: 'Packaged food, beverages & tobacco (as SIC 2064)', sic: 2060, asSic: 2064,
        evidence: '"Hershey is a global confectionery leader ... chocolate, sweets, mints, and other great tasting snacks" (10-K FY2025, 0001628280-26-008586, Item 1); SIC 2060 put it in agribusiness and commodity processing (A3)', reviewed: '2026-10-23' },
    HRL: { cik: '0000048465', sector: 'Consumer Defensive', industry: 'Packaged Foods', group: 'Packaged food, beverages & tobacco (as SIC 2099)', sic: 2011, asSic: 2099,
        evidence: 'Hormel is "a global branded food company with more than $12 billion in annual revenue" (10-K FY2025, 0000048465-25-000059, Item 1, page 3); SIC 2011 put it in agribusiness and commodity processing (A3)', reviewed: '2026-10-23' },
    INCY: { cik: '0000879169', sector: 'Healthcare', industry: 'Biotechnology', group: 'Pharma & biotech (as SIC 2834, pharmaceutical preparations)', sic: 8731, asSic: 2834,
        evidence: 'Incyte "is a global biopharmaceutical company engaged in the discovery, development and commercialization of proprietary therapeutics" (10-K FY2025, 0000879169-26-000010, Item 1, page 7); SIC 8731 put it in professional services (B2)', reviewed: '2026-10-23' },
    ABT: { cik: '0000001800', sector: 'Healthcare', industry: 'Medical - Devices', group: 'Medical devices & supplies (as SIC 3841, surgical and medical instruments and apparatus)', sic: 2834, asSic: 3841,
        evidence: 'Abbott\'s Medical Devices ($21,387M) and Diagnostics ($8,937M) segments are 68% of its $44,311M FY2025 net sales (10-K FY2025, 0001628280-26-010185, segment note); SIC 2834 put it in pharma (H1)', reviewed: '2026-10-23' },
    FICO: { cik: '0000814547', sector: 'Technology', industry: 'Software - Application', group: 'Software & SaaS (as SIC 7372, services-prepackaged software)', sic: 7389, asSic: 7372,
        evidence: 'Fair Isaac "is a global analytics software leader" (10-K FY2025, 0000814547-25-000030, Item 1, page 3); SIC 7389 put it in business services (B2)', reviewed: '2026-10-23' },
    ROP: { cik: '0000882835', sector: 'Technology', industry: 'Software - Application', group: 'Software & SaaS (as SIC 7372, services-prepackaged software)', sic: 3823, asSic: 7372,
        evidence: 'Roper: "We operate market leading businesses that design and develop vertical software and technology enabled products" (10-K FY2025, 0000882835-26-000009, Item 1, page 4); SIC 3823 put it in general industrial manufacturing (M1)', reviewed: '2026-10-23' },
    ACN: { cik: '0001467373', sector: 'Technology', industry: 'Information Technology Services', group: 'IT services, data processing & hosting (as SIC 7371, services-computer programming services)', sic: 7389, asSic: 7371,
        evidence: '"Accenture is a business reinvention and technology company" (IT services and consulting; 10-K FY2026, 0001467373-26-000049, Item 1); SIC 7389 put it in business services (B2)', reviewed: '2026-10-23' },
    AKAM: { cik: '0001086222', sector: 'Technology', industry: 'Software - Infrastructure', group: 'IT services, data processing & hosting (as SIC 7374, services-computer processing and data preparation)', sic: 7389, asSic: 7374,
        evidence: '"Akamai\'s mission is to power and protect life online" (cloud computing, security and content delivery; 10-K FY2025, 0001086222-26-000022, Item 1, page 3); SIC 7389 put it in business services (B2)', reviewed: '2026-10-23' },
    BR: { cik: '0001383312', sector: 'Technology', industry: 'Information Technology Services', group: 'IT services, data processing & hosting (as SIC 7374, services-computer processing and data preparation)', sic: 7389, asSic: 7374,
        evidence: 'Broadridge "is a global financial technology leader" (10-K FY2026, 0001628280-26-052243, Item 1, page 4); SIC 7389 put it in business services (B2)', reviewed: '2026-10-23' },
    V: { cik: '0001403161', sector: 'Financial Services', industry: 'Credit Services', group: 'IT services, data processing & hosting (as SIC 7374, services-computer processing and data preparation)', sic: 7389, asSic: 7374,
        evidence: '"Visa is one of the world\'s leaders in digital payments" (payment network and processing; 10-K FY2025, 0001403161-25-000089, Item 1, page 4); SIC 7389 put it in business services (B2)', reviewed: '2026-10-23' },
    MA: { cik: '0001141391', sector: 'Financial Services', industry: 'Credit Services', group: 'IT services, data processing & hosting (as SIC 7374, services-computer processing and data preparation)', sic: 7389, asSic: 7374,
        evidence: '"Mastercard is a technology company in the global payments industry" (10-K FY2025, 0001141391-26-000013, Item 1); SIC 7389 put it in business services (B2)', reviewed: '2026-10-23' },
    PYPL: { cik: '0001633917', sector: 'Financial Services', industry: 'Credit Services', group: 'IT services, data processing & hosting (as SIC 7374, services-computer processing and data preparation)', sic: 7389, asSic: 7374,
        evidence: 'PayPal\'s "products are designed to enable digital payments" (10-K FY2025, 0001633917-26-000024, Item 1, page 4); SIC 7389 put it in business services (B2)', reviewed: '2026-10-23' },
    FIS: { cik: '0001136893', sector: 'Technology', industry: 'Information Technology Services', group: 'IT services, data processing & hosting (as SIC 7374, services-computer processing and data preparation)', sic: 7389, asSic: 7374,
        evidence: '"FIS is a financial technology company providing solutions to financial institutions, businesses and developers" (10-K FY2025, 0001136893-26-000013, Item 1, page 2); SIC 7389 put it in business services (B2)', reviewed: '2026-10-23' },
    FISV: { cik: '0000798354', sector: 'Technology', industry: 'Information Technology Services', group: 'IT services, data processing & hosting (as SIC 7374, services-computer processing and data preparation)', sic: 7389, asSic: 7374,
        evidence: 'Fiserv "is a leading global provider of payments and financial services technology solutions" (10-K FY2025, 0000798354-26-000009, Item 1, page 2); SIC 7389 put it in business services (B2)', reviewed: '2026-10-23' },
    GPN: { cik: '0001123360', sector: 'Technology', industry: 'Information Technology Services', group: 'IT services, data processing & hosting (as SIC 7374, services-computer processing and data preparation)', sic: 7389, asSic: 7374,
        evidence: '"We are a leading payments technology company" (Global Payments, 10-K FY2025, 0001123360-26-000008, Item 1, page 5); SIC 7389 put it in business services (B2)', reviewed: '2026-10-23' },
    CPAY: { cik: '0001175454', sector: 'Technology', industry: 'Software - Infrastructure', group: 'IT services, data processing & hosting (as SIC 7374, services-computer processing and data preparation)', sic: 7389, asSic: 7374,
        evidence: 'Corpay "is a global corporate payments company" (10-K FY2025, 0001175454-26-000018, Item 1); SIC 7389 put it in business services (B2)', reviewed: '2026-10-23' },
    KLAC: { cik: '0000319201', sector: 'Technology', industry: 'Semiconductor Equipment & Materials', group: 'Hardware, electronics & semiconductors (as SIC 3674, semiconductors and related devices)', sic: 3827, asSic: 3674,
        evidence: 'KLA: "suppliers of industry-leading equipment and services that enable innovation" in semiconductor manufacturing (process control; 10-K FY2026, 0000319201-26-000027, Item 1, page 1); SIC 3827 put it in general industrial manufacturing (M1)', reviewed: '2026-10-23' },
    LRCX: { cik: '0000707549', sector: 'Technology', industry: 'Semiconductor Equipment & Materials', group: 'Hardware, electronics & semiconductors (as SIC 3674, semiconductors and related devices)', sic: 3559, asSic: 3674,
        evidence: 'Lam Research supplies wafer fabrication equipment (10-K FY2026, 0000707549-26-000037, Item 1, page 3); SIC 3559 put it in general industrial manufacturing (M1)', reviewed: '2026-10-23' },
    TER: { cik: '0000097210', sector: 'Technology', industry: 'Semiconductor Equipment & Materials', group: 'Hardware, electronics & semiconductors (as SIC 3674, semiconductors and related devices)', sic: 3825, asSic: 3674,
        evidence: 'Teradyne: "semiconductor test ("Semiconductor Test") systems; robotics ... and product test" (10-K FY2025, 0001193125-26-059002, Item 1, page 2); SIC 3825 put it in general industrial manufacturing (M1)', reviewed: '2026-10-23' },
    ZBRA: { cik: '0000877212', sector: 'Technology', industry: 'Communication Equipment', group: 'Hardware, electronics & semiconductors (as SIC 3577, computer peripheral equipment, nec)', sic: 3560, asSic: 3577,
        evidence: 'Zebra is "a global leader in the Automatic Identification and Data Capture ("AIDC") industry" (10-K FY2025, 0001628280-26-007668, Item 1, page 4); SIC 3560 put it in general industrial manufacturing (M1)', reviewed: '2026-10-23' },
    COHR: { cik: '0000820318', sector: 'Technology', industry: 'Scientific & Technical Instruments', group: 'Hardware, electronics & semiconductors (as SIC 3669, communications equipment, nec)', sic: 3827, asSic: 3669,
        evidence: 'Coherent "develops, manufactures, and markets lasers, transceivers, and other optical and optoelectronic devices" (10-K FY2026, 0000820318-26-000020, Item 1, page 6); SIC 3827 put it in general industrial manufacturing (M1)', reviewed: '2026-10-23' },
    GRMN: { cik: '0001121788', sector: 'Technology', industry: 'Scientific & Technical Instruments', group: 'Hardware, electronics & semiconductors (as SIC 3669, communications equipment, nec)', sic: 3812, asSic: 3669,
        evidence: 'Garmin\'s largest segment is Fitness ($2,357M), with Outdoor, Aviation, Marine and Auto OEM: consumer and navigation devices (10-K FY2025, 0001193125-26-056028, page 37); SIC 3812 put it in aerospace and defense (V3)', reviewed: '2026-10-23' },
    TEL: { cik: '0001385157', sector: 'Technology', industry: 'Hardware, Equipment & Parts', group: 'Hardware, electronics & semiconductors (as SIC 3678, electronic connectors)', sic: 5065, asSic: 3678,
        evidence: 'TE Connectivity makes "connectivity and sensor solutions" (10-K FY2025, 0001104659-25-109150, Item 1); SIC 5065 put it among distributors (W1)', reviewed: '2026-10-23' },
    MMM: { cik: '0000066740', sector: 'Industrials', industry: 'Conglomerates', group: 'General industrial manufacturing (as SIC 3990, miscellaneous manufacturing industries)', sic: 3841, asSic: 3990,
        evidence: '"3M is a diversified technology company with a global presence in the following businesses: Safety and Industrial; Transportation and Electronics; and Consumer" (10-K FY2025, 0000066740-26-000014, Item 1, page 4; health care separated as Solventum in 2024); SIC 3841 put it in medical devices (H2)', reviewed: '2026-10-23' },
    ALLE: { cik: '0001579241', sector: 'Industrials', industry: 'Security & Protection Services', group: 'General industrial manufacturing (as SIC 3429)', sic: 7381, asSic: 3429,
        evidence: 'Allegion "is a leading global provider of security products and solutions" (locks and door hardware; 10-K FY2025, 0001579241-26-000007, Item 1, page 4); SIC 7381 put it in business services (B2)', reviewed: '2026-10-23' },
    HUBB: { cik: '0000048898', sector: 'Industrials', industry: 'Electrical Equipment & Parts', group: 'General industrial manufacturing (as SIC 3640, electric lighting and wiring equipment)', sic: 3670, asSic: 3640,
        evidence: '"Hubbell is a world-class manufacturer of electrical and utility solutions" (10-K FY2025, 0001628280-26-007500, Item 1, page 3); SIC 3670 put it in hardware and electronics (T3)', reviewed: '2026-10-23' },
    AMCR: { cik: '0001748790', sector: 'Consumer Cyclical', industry: 'Packaging & Containers', group: 'Packaging (as SIC 3081, unsupported plastics film and sheet)', sic: 3990, asSic: 3081,
        evidence: 'Amcor: "the primary packaging solutions we produce to preserve food, beverages, and healthcare products" (10-K FY2026, 0001748790-26-000022, Item 1, page 6); SIC 3990 put it in general industrial manufacturing (M1)', reviewed: '2026-10-23' },
    ECL: { cik: '0000031462', sector: 'Basic Materials', industry: 'Specialty Chemicals', group: 'Chemicals (as SIC 2890, miscellaneous chemical products)', sic: 2840, asSic: 2890,
        evidence: 'Ecolab is "a global leader in water, hygiene and infection prevention solutions and services" to businesses (10-K FY2025, 0001104659-26-018357, Item 1); SIC 2840 put it in household products (P2)', reviewed: '2026-10-23' },
    GE: { cik: '0000040545', sector: 'Industrials', industry: 'Aerospace & Defense', group: 'Aerospace & defense (as SIC 3724, aircraft engines and engine parts)', sic: 3600, asSic: 3724,
        evidence: '"GE Aerospace is a global aerospace leader with the industry\'s largest and growing commercial propulsion fleet" (10-K FY2025, 0000040545-26-000008, Item 1); SIC 3600 put it in general industrial manufacturing (M1)', reviewed: '2026-10-23' },
    GD: { cik: '0000040533', sector: 'Industrials', industry: 'Aerospace & Defense', group: 'Aerospace & defense (as SIC 3721, aircraft)', sic: 3730, asSic: 3721,
        evidence: '"General Dynamics is a global aerospace and defense company" (10-K FY2025, 0000040533-26-000006, Item 1, page 3); Marine Systems is $16,723M, about a third of revenue (page 9); SIC 3730 put it in ships and other transport equipment (V4)', reviewed: '2026-10-23' },
    J: { cik: '0000052988', sector: 'Industrials', industry: 'Engineering & Construction', group: 'Professional & other business services (as SIC 8711, services-engineering services)', sic: 1600, asSic: 8711,
        evidence: 'Jacobs: "Our services span advisory and consulting, feasibility and planning, through to design, program delivery and lifecycle management" (10-K FY2025, 0001628280-25-053316, Item 1, page 4); SIC 1600 put it in heavy and civil construction (C2)', reviewed: '2026-10-23' },
    CPRT: { cik: '0000900075', sector: 'Industrials', industry: 'Specialty Business Services', group: 'Professional & other business services (as SIC 7389, services-business services, nec)', sic: 5500, asSic: 7389,
        evidence: 'Copart "is a leading global provider of online auctions and vehicle remarketing services"; service revenues $3,970M (10-K FY2026, 0001193125-26-405731, Item 1, page 2; page 37); SIC 5500 put it in auto retail (R3)', reviewed: '2026-10-23' },
    IBP: { cik: '0001580905', sector: 'Consumer Cyclical', industry: 'Residential Construction', group: 'Specialty trades (as SIC 1742)', sic: 1520, asSic: 1742,
        evidence: 'Installed Building Products "primarily install insulation for residential and commercial builders" (10-K FY2025, 0001580905-26-000004, Item 1, page 1); SIC 1520 put it among general contractors (C1); its calibration row (residential construction) is replaced by this placement', reviewed: '2026-10-23' },
    FDXF: { cik: '0002082247', sector: 'Industrials', industry: 'Trucking', group: 'Asset-based trucking (as SIC 4213, trucking (no local))', sic: 4513, asSic: 4213,
        evidence: 'FedEx Freight "is the largest North American less-than-truckload ("LTL") freight carrier" (10-K FY2026, 0001628280-26-053359, Item 1); SIC 4513 put it among couriers (L4)', reviewed: '2026-10-23' },
    CDW: { cik: '0001402057', sector: 'Technology', industry: 'Information Technology Services', group: 'Distributors (as SIC 5045, wholesale-computers and peripheral equipment and software)', sic: 5961, asSic: 5045,
        evidence: 'CDW "is a leading multi-brand provider of information technology ("IT") solutions to business, government, education and healthcare customers" (10-K FY2025, 0001402057-26-000011, Item 1, page 5); SIC 5961 put it in general merchandise retail (R2)', reviewed: '2026-10-23' },
    CEG: { cik: '0001868275', sector: 'Utilities', industry: 'Utilities - Independent Power Producers', group: 'Unregulated power & renewables (as SIC 4991, cogeneration services and small power producers)', sic: 4911, asSic: 4991,
        evidence: 'Constellation: Exelon\'s "competitive generation and customer-facing energy businesses", separated in 2022 (10-K FY2025, 0001868275-26-000032, Item 1, page 7); SIC 4911 put it in regulated utilities (U1)', reviewed: '2026-10-23' },
    NRG: { cik: '0001013871', sector: 'Utilities', industry: 'Utilities - Independent Power Producers', group: 'Unregulated power & renewables (as SIC 4991, cogeneration services and small power producers)', sic: 4911, asSic: 4991,
        evidence: 'NRG "serves electricity, natural gas, and smart-home technology solutions to approximately 8 million residential customers (comprised of 6 million retail energy and 2 million smart home)" (10-K FY2025, 0001013871-26-000004, Item 1, page 7); SIC 4911 put it in regulated utilities (U1); its calibration row is replaced by this placement', reviewed: '2026-10-23' },
    VST: { cik: '0001692819', sector: 'Utilities', industry: 'Utilities - Independent Power Producers', group: 'Unregulated power & renewables (as SIC 4991, cogeneration services and small power producers)', sic: 4911, asSic: 4991,
        evidence: '"Vistra is an integrated retail electricity and power generation company" (10-K FY2025, 0001692819-26-000006, Item 1, page 1); SIC 4911 put it in regulated utilities (U1); its calibration row is replaced by this placement', reviewed: '2026-10-23' },
    OKE: { cik: '0001039684', sector: 'Energy', industry: 'Oil & Gas Midstream', group: 'Midstream & pipelines (as SIC 4922, natural gas transmission)', sic: 4923, asSic: 4922,
        evidence: 'ONEOK: "We are a leading midstream service provider of gathering, processing, fractionation, transportation, storage and marine export services" (10-K FY2025, 0001039684-26-000006, Item 1); SIC 4923 put it in regulated utilities (U1)', reviewed: '2026-10-23' },
    DPZ: { cik: '0001286681', sector: 'Consumer Cyclical', industry: 'Restaurants', group: 'Restaurants & bars (as SIC 5812, retail-eating places)', sic: 5140, asSic: 5812,
        evidence: '"Domino\'s is the largest pizza company in the world with more than 22,100 locations" (10-K FY2025, 0001193125-26-062321, Item 1, page 4); its supply chain revenue ($2,990M, page 40) is sales to its own franchisees; SIC 5140 put it among distributors (W1)', reviewed: '2026-10-23' },
    LVS: { cik: '0001300514', sector: 'Consumer Cyclical', industry: 'Resorts & Casinos', group: 'Gaming, amusement, recreation & arts (incl. cinemas) (as SIC 7990, services-miscellaneous amusement and recreation)', sic: 7011, asSic: 7990,
        evidence: 'Las Vegas Sands: casino revenue $9,789M of $13,017M net revenues (75%; 10-K FY2025, 0001300514-26-000013, page 39); SIC 7011 put it in lodging (G1)', reviewed: '2026-10-23' },
    WYNN: { cik: '0001174922', sector: 'Consumer Cyclical', industry: 'Resorts & Casinos', group: 'Gaming, amusement, recreation & arts (incl. cinemas) (as SIC 7990, services-miscellaneous amusement and recreation)', sic: 7011, asSic: 7990,
        evidence: 'Wynn Resorts: casino revenue $4,410M of $7,138M operating revenues (62%; 10-K FY2025, 0001174922-26-000013, page 62); SIC 7011 put it in lodging (G1)', reviewed: '2026-10-23' },
    MGM: { cik: '0000789570', sector: 'Consumer Cyclical', industry: 'Resorts & Casinos', group: 'Gaming, amusement, recreation & arts (incl. cinemas) (as SIC 7990, services-miscellaneous amusement and recreation)', sic: 7011, asSic: 7990,
        evidence: 'MGM Resorts: casino revenue $9,451M of $17,538M net revenues (54%; 10-K FY2025, 0000789570-26-000018, pages 36-37); SIC 7011 put it in lodging (G1)', reviewed: '2026-10-23' },
    CVS: { cik: '0000064803', sector: 'Healthcare', industry: 'Healthcare Services', group: 'Healthcare providers & services (as SIC 8099)', sic: 5912, asSic: 8099,
        evidence: 'CVS Health: Health Services (the pharmacy benefit manager) $190,425M, Health Care Benefits (Aetna; premiums $134,749M) $143,354M, Pharmacy & Consumer Wellness $139,367M before eliminations; consolidated $402,067M (10-K FY2025, 0000064803-26-000010, segment results); retail pharmacy is a third; NOTE: its insurance arm (Health Care Benefits) is managed care, which Keen does not score on its own; SIC 5912 put it in general merchandise retail (R2); judgment (owner, 2026-10-23)', reviewed: '2026-10-23' },
    CRL: { cik: '0001100682', sector: 'Healthcare', industry: 'Diagnostics & Research', group: 'Healthcare providers & services (as SIC 8099)', sic: 8731, asSic: 8099,
        evidence: 'Charles River "is a leading, full service, non-clinical global drug development partner" (contract research; 10-K FY2025, 0001100682-26-000022, Item 1, page 2); SIC 8731 put it in professional services (B2); judgment (owner, 2026-10-23)', reviewed: '2026-10-23' },
    IQV: { cik: '0001478242', sector: 'Healthcare', industry: 'Diagnostics & Research', group: 'Healthcare providers & services (as SIC 8099)', sic: 8731, asSic: 8099,
        evidence: 'IQVIA "is a leading global provider of clinical research services, commercial insights and healthcare intelligence to the life sciences and healthcare industries" (10-K FY2025, 0001628280-26-008322, Item 1, page 5); SIC 8731 put it in professional services (B2); judgment (owner, 2026-10-23)', reviewed: '2026-10-23' },
    UBER: { cik: '0001543151', sector: 'Technology', industry: 'Software - Application', group: 'IT services, data processing & hosting (as SIC 7374, services-computer processing and data preparation)', sic: 7389, asSic: 7374,
        evidence: 'Uber: a technology platform; Mobility $29,670M, Delivery $17,248M, Freight $5,099M of $52,017M FY2025 revenue (10-K FY2025, 0001543151-26-000015, page 57); SIC 7389 put it in business services (B2); judgment (owner, 2026-10-23)', reviewed: '2026-10-23' },
    SHW: { cik: '0000089800', sector: 'Basic Materials', industry: 'Specialty Chemicals', group: 'Chemicals (as SIC 2851, paints, varnishes, lacquers, enamels and allied prods)', sic: 5200, asSic: 2851,
        evidence: 'Sherwin-Williams "is engaged in the development, manufacture, distribution and sale of paint, coatings and related products", mostly through its own stores (Paint Stores Group $13,605M; 10-K FY2025, 0000089800-26-000008, Item 1; page 25); SIC 5200 put it in building-materials retail (R3); judgment (owner, 2026-10-23)', reviewed: '2026-10-23' },
    VRT: { cik: '0001674101', sector: 'Industrials', industry: 'Electrical Equipment & Parts', group: 'General industrial manufacturing (as SIC 3585, air-cond and warm air heatg equip and comm and indl refrig equip)', sic: 3679, asSic: 3585,
        evidence: '"Vertiv is a global leader in critical digital infrastructure": power and thermal management equipment for data centres (10-K FY2025, 0001674101-26-000008, Item 1, page 6); SIC 3679 put it in hardware and electronics (T3); judgment (owner, 2026-10-23)', reviewed: '2026-10-23' },
    TDY: { cik: '0001094285', sector: 'Technology', industry: 'Scientific & Technical Instruments', group: 'Hardware, electronics & semiconductors (as SIC 3679, electronic components, nec)', sic: 3812, asSic: 3679,
        evidence: 'Teledyne: Digital Imaging $3,163M, about half of FY2025 sales, with Instrumentation and Aerospace and Defense Electronics (10-K FY2025, 0001094285-26-000017, page 25); SIC 3812 put it in aerospace and defense (V3); judgment (owner, 2026-10-23)', reviewed: '2026-10-23' },
    KEYS: { cik: '0001601046', sector: 'Technology', industry: 'Scientific & Technical Instruments', group: 'Hardware, electronics & semiconductors (as SIC 3679, electronic components, nec)', sic: 3823, asSic: 3679,
        evidence: 'Keysight: "As our customers\' trusted test and measurement partner, we innovate at the leading edge of the technologies they deploy in their electronic systems" (10-K FY2025, 0001601046-25-000127, Item 1, page 4); SIC 3823 put it in general industrial manufacturing (M1); judgment (owner, 2026-10-23)', reviewed: '2026-10-23' },
    TRMB: { cik: '0000864749', sector: 'Technology', industry: 'Scientific & Technical Instruments', group: 'Hardware, electronics & semiconductors (as SIC 3679, electronic components, nec)', sic: 3829, asSic: 3679,
        evidence: 'Trimble: positioning hardware with a "Focus on platforms, software, services, and data" (10-K FY2025, 0000864749-26-000015, Item 1, page 2); SIC 3829 put it in general industrial manufacturing (M1); judgment (owner, 2026-10-23)', reviewed: '2026-10-23' },
    CSGP: { cik: '0001057352', sector: 'Real Estate', industry: 'Real Estate - Services', group: 'Software & SaaS (as SIC 7372, services-prepackaged software)', sic: 7389, asSic: 7372,
        evidence: '"CoStar Group is a leading provider of online real estate marketplaces, information, analytics, and 3D digital twin technology in the property markets" (10-K FY2025, 0001057352-26-000020, Item 1, page 8); SIC 7389 put it in business services (B2); judgment (owner, 2026-10-23)', reviewed: '2026-10-23' },
    IDXX: { cik: '0000874716', sector: 'Healthcare', industry: 'Diagnostics & Research', group: 'Medical devices & supplies (as SIC 3841, surgical and medical instruments and apparatus)', sic: 2835, asSic: 3841,
        evidence: 'IDEXX develops, manufactures and distributes diagnostic products and services for companion animals, livestock and water testing (10-K FY2025, 0000874716-26-000038, Item 1); SIC 2835 put it in pharma (H1); judgment (owner, 2026-10-23)', reviewed: '2026-10-23' },
    CENT: { cik: '0000887733', sector: 'Consumer Defensive', industry: 'Household & Personal Products', group: 'Household & personal products (as SIC 2840, soap, detergents, cleang preparations, perfumes, cosmetics)', sic: 5190, asSic: 2840,
        evidence: '"Central Garden & Pet Company ("Central") is a market leader in the U.S. pet and garden industries", with its own brands (10-K FY2025, 0000887733-25-000041, Item 1, page 1); SIC 5190 put it among distributors (W1); its calibration row is replaced by this placement; judgment (owner, 2026-10-23)', reviewed: '2026-10-23' },
    SPB: { cik: '0000109177', sector: 'Consumer Defensive', industry: 'Household & Personal Products', group: 'Household & personal products (as SIC 2840, soap, detergents, cleang preparations, perfumes, cosmetics)', sic: 3690, asSic: 2840,
        evidence: 'Spectrum Brands is "a diversified global branded consumer products company" (pet care, home and garden, home and personal care; 10-K FY2025, 0000109177-25-000043, Item 1, page 6); SIC 3690 put it in general industrial manufacturing (M1); its calibration row is replaced by this placement (owner, 2026-10-23, engine item 1)', reviewed: '2026-10-24' },
    GEO: { cik: '0000923796', sector: 'Industrials', industry: 'Security & Protection Services', group: 'Professional & other business services (as SIC 8744, services-facilities support management services)', sic: 1520, asSic: 8744,
        evidence: 'GEO Group: "We specialize in the ownership, leasing and management of secure facilities, processing centers and reentry facilities and the provision of community-based services" (10-K FY2025, 0001193125-26-071747, Item 1, page 3); SIC 1520 put it among general contractors (C1)', reviewed: '2026-10-23' },
    RUN: { cik: '0001469367', sector: 'Utilities', industry: 'Solar', group: 'Unregulated power & renewables (as SIC 4991, cogeneration services and small power producers)', sic: 1700, asSic: 4991,
        evidence: 'Sunrun is "the nation\'s leading provider of clean energy as a subscription service, offering residential solar and storage with no upfront cost" (10-K FY2025, 0001628280-26-012289, Item 1, page 6); SIC 1700 put it in specialty trades (C3)', reviewed: '2026-10-23' },
    '0001408356': { cik: '0001408356', sector: 'Utilities', industry: 'Solar', group: 'Unregulated power & renewables (as SIC 4991, cogeneration services and small power producers)', sic: 1700, asSic: 4991,
        evidence: 'SolarCity sold solar leases and "the SolarPPA, a power purchase agreement charging customers a fee per kilowatt hour" (10-K FY2016, 0001564590-17-003084, Item 1, page 2; no ticker); SIC 1700 put it in specialty trades (C3)', reviewed: '2026-10-23' },
    RHNO: { cik: '0001785493', sector: 'Industrials', industry: 'Specialty Business Services', group: 'Professional & other business services (as SIC 8742, services-management consulting services)', sic: 1700, asSic: 8742,
        evidence: 'Rhino Bitcoin (formerly Phoenix Plus): "Prior to the Reverse Acquisition, the Company ... was engaged in providing technical consultancy on solar power systems and consultancy on green energy solutions"; bitcoin mining since August 2025 (10-K FY2025, 0001493152-25-022052, Item 1); SIC 1700 put it in specialty trades (C3)', reviewed: '2026-10-23' },
    PLPC: { cik: '0000080035', sector: 'Industrials', industry: 'Electrical Equipment & Parts', group: 'General industrial manufacturing (as SIC 3640, electric lighting and wiring equipment)', sic: 1623, asSic: 3640,
        evidence: 'Preformed Line Products is "an international designer and manufacturer of products and systems employed in the construction and maintenance of overhead, ground-mounted and underground networks for energy, telecommunication" (10-K FY2025, 0000080035-26-000007, Item 1, page 5); SIC 1623 put it in heavy and civil construction (C2)', reviewed: '2026-10-23' },
    // revision 71 (owner, 2026-10-23): New Fortress Energy is not a regulated utility (its SIC 4924 put it in U1)
    NFE: { cik: '0001749723', sector: 'Energy', industry: 'Oil & Gas Midstream', group: 'Midstream & pipelines (as SIC 4922, natural gas transmission)', sic: 4924, asSic: 4922,
        evidence: '"As an integrated gas-to-power energy infrastructure company, our business model spans the entire production and delivery chain from natural gas procurement and liquefaction to shipping, logistics, facilities and conversion or development of natural gas-fired power generation" (10-K FY2025, 0001749723-26-000032, Item 1, page 9); FY2025 segment revenue: Terminals and Infrastructure $1,384,693K, Ships $119,344K (segment note, page F-83); no regulator and no rate base in Item 1; the 10-K does not split power from LNG and gas sales ("Operating revenue" $1,179,508K), so midstream (LNG terminals and shipping), not unregulated power; SIC 4924 put it among regulated gas distributors (U1)', reviewed: '2026-10-23' },
    // revision 73 (owner, 2026-10-23): U1 companies with no rate regulator named: LNG and gas pipelines to E3, generators and
    // renewables to U2, equipment and technology makers to M1 or T3, each by its 10-K
    LNG: { cik: '0000003570', sector: 'Energy', industry: 'Oil & Gas Midstream', group: 'Midstream & pipelines (as SIC 4922, natural gas transmission)', sic: 4924, asSic: 4922,
        evidence: 'Cheniere "is a Houston-based energy infrastructure company primarily engaged in LNG-related businesses" (10-K FY2025, 0000003570-26-000005, Item 1, page 5); SIC 4924 put it among regulated gas distributors (U1)', reviewed: '2026-10-23' },
    CQP: { cik: '0001383650', sector: 'Energy', industry: 'Oil & Gas Midstream', group: 'Midstream & pipelines (as SIC 4922, natural gas transmission)', sic: 4924, asSic: 4922,
        evidence: '"We are a publicly traded Delaware limited partnership formed by Cheniere" (page 4) that owns and operates the Sabine Pass LNG Terminal ("to operate the Sabine Pass LNG Terminal, we received and are required to maintain authorizations from the FERC under Section 3 of the NGA", page 8) (10-K FY2025, 0001383650-26-000005); no state rate regulator; SIC 4924 put it in U1', reviewed: '2026-10-23' },
    '0001693317': { cik: '0001693317', sector: 'Energy', industry: 'Oil & Gas Midstream', group: 'Midstream & pipelines (as SIC 4922, natural gas transmission)', sic: 4924, asSic: 4922,
        evidence: 'Cheniere Corpus Christi Holdings, "a Delaware limited liability company formed by Cheniere" (page 4), owns the Corpus Christi LNG Terminal and its liquefaction trains (Item 1, page 6) (10-K FY2025, 0001693317-26-000003); SIC 4924 put it in U1', reviewed: '2026-10-23' },
    '0001499200': { cik: '0001499200', sector: 'Energy', industry: 'Oil & Gas Midstream', group: 'Midstream & pipelines (as SIC 4922, natural gas transmission)', sic: 4924, asSic: 4922,
        evidence: 'Sabine Pass Liquefaction "own[s] the natural gas liquefaction and export facility located in Cameron Parish, Louisiana at Sabine Pass" (10-K FY2025, 0001499200-26-000002, page 24); SIC 4924 put it in U1', reviewed: '2026-10-23' },
    '0001379714': { cik: '0001379714', sector: 'Energy', industry: 'Oil & Gas Midstream', group: 'Midstream & pipelines (as SIC 4922, natural gas transmission)', sic: 4924, asSic: 4922,
        evidence: '"We own and operate an LNG receiving and regasification terminal in western Cameron Parish, Louisiana" (10-K FY2015, 0001379714-16-000033, Item 1, page 17); SIC 4924 put it in U1', reviewed: '2026-10-23' },
    EE: { cik: '0001888447', sector: 'Energy', industry: 'Oil & Gas Midstream', group: 'Midstream & pipelines (as SIC 4922, natural gas transmission)', sic: 4924, asSic: 4922,
        evidence: 'Excelerate: "Our assets are the receiving point across the globe for LNG, which we convert back into natural gas through the process of regasification" (10-K FY2025, 0001193125-26-078407, Item 1, page 5); SIC 4924 put it in U1', reviewed: '2026-10-23' },
    '0001136352': { cik: '0001136352', sector: 'Energy', industry: 'Oil & Gas Midstream', group: 'Midstream & pipelines (as SIC 4922, natural gas transmission)', sic: 4923, asSic: 4922,
        evidence: 'Crestwood "is a master limited partnership (MLP) that develops, acquires, owns or controls, and operates primarily fee-based assets and operations within the energy midstream sector" (10-K FY2022, 0001136352-23-000003, Item 1, page 10); SIC 4923 put it in U1', reviewed: '2026-10-23' },
    CLNE: { cik: '0001368265', sector: 'Energy', industry: 'Oil & Gas Midstream', group: 'Midstream & pipelines (as SIC 4922, natural gas transmission)', sic: 4932, asSic: 4922,
        evidence: 'Clean Energy Fuels "is a leading renewable energy company focused on the procurement and distribution of renewable natural gas ("RNG") and conventional natural gas, in the form of compressed natural gas ("CNG") and liquefied natural gas ("LNG"), for the United States ("U.S.") and Canadian transportation markets" (10-K FY2025, 0001104659-26-019215, Item 1, first page): gas supply and fueling stations; SIC 4932 put it in U1', reviewed: '2026-10-23' },
    '0001135361': { cik: '0001135361', sector: 'Utilities', industry: 'Independent Power Producers', group: 'Unregulated power & renewables (as SIC 4991, cogeneration services and small power producers)', sic: 4911, asSic: 4991,
        evidence: '"We own and operate a merchant generation business in Illinois" (10-K FY2015, 0001135361-16-000019, Item 1, page 2); no regulator or rate base; SIC 4911 put it in U1', reviewed: '2026-10-23' },
    HNRG: { cik: '0000788965', sector: 'Utilities', industry: 'Independent Power Producers', group: 'Unregulated power & renewables (as SIC 4991, cogeneration services and small power producers)', sic: 4911, asSic: 4991,
        evidence: 'Hallador "is a vertically integrated, independent power producer ("IPP") and fuel company" (10-K FY2025, 0001104659-26-027174, Item 1, first page); FY2025 segment revenue: Electric Operations $314,271K, Coal Operations $226,381K ($72,353K of it sold to its own plant), consolidated $469,466K (segment note): power is most of revenue; SIC 4911 put it in U1', reviewed: '2026-10-23' },
    XIFR: { cik: '0001603145', sector: 'Utilities', industry: 'Independent Power Producers', group: 'Unregulated power & renewables (as SIC 4991, cogeneration services and small power producers)', sic: 4911, asSic: 4991,
        evidence: 'XPLR "has a partial ownership interest in a clean energy infrastructure portfolio in the U.S. with approximately 10 gigawatts of net generating capacity in 28 states" (10-K FY2025, 0001603145-26-000007, Item 1, page 4); no rate regulator; SIC 4911 put it in U1', reviewed: '2026-10-23' },
    '0001419242': { cik: '0001419242', sector: 'Utilities', industry: 'Independent Power Producers', group: 'Unregulated power & renewables (as SIC 4991, cogeneration services and small power producers)', sic: 4900, asSic: 4991,
        evidence: 'Atlantic Power "is an independent power producer that owns power generation assets in eleven states in the United States and two provinces in Canada" (10-K FY2020, 0001558370-21-002388, Item 1, first page); SIC 4900 put it in U1', reviewed: '2026-10-23' },
    '0001620702': { cik: '0001620702', sector: 'Utilities', industry: 'Independent Power Producers', group: 'Unregulated power & renewables (as SIC 4991, cogeneration services and small power producers)', sic: 4911, asSic: 4991,
        evidence: 'TerraForm Global "is a globally diversified renewable energy company that owns long-term contracted solar and wind power plants" (10-K FY2016, 0001620702-17-000058, Item 1, page 6); SIC 4911 put it in U1', reviewed: '2026-10-23' },
    '0001563922': { cik: '0001563922', sector: 'Utilities', industry: 'Independent Power Producers', group: 'Unregulated power & renewables (as SIC 4991, cogeneration services and small power producers)', sic: 4911, asSic: 4991,
        evidence: 'Greenbacker: "The Independent Power Producer segment represents the active management and operations of the Company\'s fleet of renewable energy projects" (10-K FY2025, 0001563922-26-000006, Item 1); no rate regulator; SIC 4911 put it in U1', reviewed: '2026-10-23' },
    MNTK: { cik: '0001826600', sector: 'Utilities', industry: 'Independent Power Producers', group: 'Unregulated power & renewables (as SIC 4991, cogeneration services and small power producers)', sic: 4932, asSic: 4991,
        evidence: '"We are a renewable energy company specializing in the recovery and processing of biogas from landfills and other non-fossil fuel sources to beneficial use as a replacement to fossil fuels" (10-K FY2025, 0001193125-26-102364, Item 1, first page); SIC 4932 put it in U1', reviewed: '2026-10-23' },
    '0001417892': { cik: '0001417892', sector: 'Utilities', industry: 'Independent Power Producers', group: 'Unregulated power & renewables (as SIC 4991, cogeneration services and small power producers)', sic: 4931, asSic: 4991,
        evidence: 'Emeren "is a global solar and energy storage project developer, owner and operator with a pipeline of projects and IPP assets of more than 7 GW" (10-K FY2024, 0001410578-25-000439, Item 1, first page); SIC 4931 put it in U1', reviewed: '2026-10-23' },
    SPRU: { cik: '0001772720', sector: 'Utilities', industry: 'Independent Power Producers', group: 'Unregulated power & renewables (as SIC 4991, cogeneration services and small power producers)', sic: 4911, asSic: 4991,
        evidence: 'Spruce Power "is a leading owner and operator of distributed solar energy assets across the United States" (10-K FY2025, 0001628280-26-022506, Item 1, page 5); SIC 4911 put it in U1', reviewed: '2026-10-23' },
    '0001823766': { cik: '0001823766', sector: 'Utilities', industry: 'Independent Power Producers', group: 'Unregulated power & renewables (as SIC 4991, cogeneration services and small power producers)', sic: 4932, asSic: 4991,
        evidence: 'Archaea "is one of the largest RNG producers in the U.S., with an industry-leading RNG platform primarily focused on capturing and converting waste emissions from landfills and anaerobic digesters into low-carbon RNG and electricity" (10-K FY2021, 0001823766-22-000003, Item 1, page 6); SIC 4932 put it in U1', reviewed: '2026-10-23' },
    '0001621499': { cik: '0001621499', sector: 'Utilities', industry: 'Independent Power Producers', group: 'Unregulated power & renewables (as SIC 4991, cogeneration services and small power producers)', sic: 4911, asSic: 4991,
        evidence: '"We are an IPP" operating across the solar PV value chain (10-K FY2019, 0001477932-20-005725, Item 1); SIC 4911 put it in U1', reviewed: '2026-10-23' },
    '0001378706': { cik: '0001378706', sector: 'Utilities', industry: 'Independent Power Producers', group: 'Unregulated power & renewables (as SIC 4991, cogeneration services and small power producers)', sic: 4931, asSic: 4991,
        evidence: 'American DG Energy installs, owns and operates on-site energy systems "and sell[s] electricity, hot water, heat and cooling energy under long-term contracts" (10-K FY2016, 0001378706-17-000008, Item 1, page 2); SIC 4931 put it in U1', reviewed: '2026-10-23' },
    '0001528103': { cik: '0001528103', sector: 'Utilities', industry: 'Independent Power Producers', group: 'Unregulated power & renewables (as SIC 4991, cogeneration services and small power producers)', sic: 4931, asSic: 4991,
        evidence: 'EuroSite Power "distributes, owns and operates clean, on-site energy systems that produce electricity, hot water and heat and cooling in the United Kingdom" (10-K FY2015, 0001528103-16-000087, Item 1, page 2); SIC 4931 put it in U1', reviewed: '2026-10-23' },
    '0001840292': { cik: '0001840292', sector: 'Industrials', industry: 'Specialty Industrial Machinery', group: 'General industrial manufacturing (as SIC 3569, general industrial machinery and equipment, nec)', sic: 4911, asSic: 3569,
        evidence: 'Heliogen "is a renewable energy technology company focused on delivering round-the-clock, low-carbon U.S. energy production, using concentrated sunlight and thermal energy storage" (10-K FY2024, 0001840292-25-000012, Item 1, page 7): an equipment and technology maker; SIC 4911 put it in U1', reviewed: '2026-10-23' },
    '0001140310': { cik: '0001140310', sector: 'Industrials', industry: 'Electrical Equipment & Parts', group: 'General industrial manufacturing (as SIC 3629, )', sic: 4911, asSic: 3629,
        evidence: 'EnSync "is a renewable energy systems and services company whose innovative and differentiated technologies and capabilities are designed to deliver the least expensive, highest value and most reliable electricity" (10-K FY2018, 0001144204-18-050724): energy storage and power-electronics systems; SIC 4911 put it in U1', reviewed: '2026-10-23' },
    OPTT: { cik: '0001378140', sector: 'Technology', industry: 'Communication Equipment', group: 'Hardware, electronics & semiconductors (as SIC 3669, communications equipment, nec)', sic: 4911, asSic: 3669,
        evidence: 'Ocean Power Technologies "is a Maritime Domain Awareness (MDA) company specializing in innovative intelligent maritime solutions", its platforms the PowerBuoy sensor and power system and the WAM-V autonomous vessel (10-K FY2026, 0001493152-26-039261, Item 1, first page); SIC 4911 put it in U1', reviewed: '2026-10-23' },
    // revision 84 (owner, 2026-10-23; Master v1.1, Mapping fixes 21): SIC 4700 filers that are not brokers, each by its 10-K
    GATX: { cik: '0000040211', sector: 'Industrials', industry: 'Rental & Leasing Services', group: 'Equipment & vehicle rental & leasing (as SIC 7359, services-equipment rental and leasing, nec)', sic: 4700, asSic: 7359,
        evidence: 'GATX: "Rail North America primarily provides railcars pursuant to full-service leases under which it maintains the railcars, pays ad valorem taxes, and provides other ancillary services" (10-K FY2025, 0000040211-26-000018, Item 1, page 4): railcar leasing; SIC 4700 put it among brokers, 3PL and warehousing (W3)', reviewed: '2026-10-23' },
    VRRM: { cik: '0001682745', sector: 'Technology', industry: 'Information Technology Services', group: 'IT services, data processing & hosting (as SIC 7374, services-computer processing and data preparation)', sic: 4700, asSic: 7374,
        evidence: '"We are a leading provider of smart mobility technology solutions, principally operating throughout the United States, Australia, Europe, and Canada" (10-K FY2025, 0001193125-26-067293, Item 1, page 5); SIC 4700 put it in W3', reviewed: '2026-10-23' },
    SPCE: { cik: '0001706946', sector: 'Industrials', industry: 'Aerospace & Defense', group: 'Aerospace & defense (as SIC 3761, )', sic: 4700, asSic: 3761,
        evidence: 'Virgin Galactic "is an aerospace and space travel company, pioneering human-first spaceflight for private individuals, researchers, and government agencies with its advanced and highly re-useable spaceships and high-altitude carrier aircraft" (10-K FY2025, 0001706946-26-000019, Item 1, page 4); SIC 4700 put it in W3', reviewed: '2026-10-23' },
    '0001814329': { cik: '0001814329', sector: 'Industrials', industry: 'Aerospace & Defense', group: 'Aerospace & defense (as SIC 3761, )', sic: 4700, asSic: 3761,
        evidence: '"Astra\'s mission is to Improve Life On Earth From Space by launching a new generation of space products and services" (10-K FY2023, 0000950170-24-045209, Item 1, page 2): launch vehicles and spacecraft engines; SIC 4700 put it in W3', reviewed: '2026-10-23' },
    '0001220754': { cik: '0001220754', sector: 'Healthcare', industry: 'Medical - Care Facilities', group: 'Healthcare providers & services (as SIC 8099, )', sic: 4700, asSic: 8099,
        evidence: '"ModivCare is a provider of non-emergency medical transportation (\\"NEMT\\"), personal care services (\\"PCS\\"), and in-home monitoring solutions (\\"Monitoring\\"), which serve similar, highly vulnerable patient populations" (10-K FY2024, 0001220754-25-000008, Item 1, page 7); SIC 4700 put it in W3', reviewed: '2026-10-23' },
    '0001761940': { cik: '0001761940', sector: 'Industrials', industry: 'Marine Shipping', group: 'Water transport & shipping (as SIC 4412, deep sea foreign transportation of freight)', sic: 4700, asSic: 4412,
        evidence: 'Diamond S Shipping\'s "operations are composed of two segments: crude tankers, which consists of 13 Suezmax vessels and one Aframax vessel, and product tankers, which consists of 50 medium range (\\"MR\\") vessels" (10-K FY2020, 0001104659-21-037188, Item 1, page 1); SIC 4700 put it in W3', reviewed: '2026-10-23' }
});
// the reviewed rows by CIK (revision 48): read when the ticker has no row (co-registrants and delisted filers)
export const INDUSTRY_REVIEWED_BY_CIK = Object.freeze(Object.fromEntries(Object.values(INDUSTRY_REVIEWED).filter((r) => r.cik).map((r) => [r.cik, r])));

// ---- reviewed refusals (revision 100, owner 2026-10-25; docs/u1-placement-step0-2026-10.md) ----
// A filer whose code places it in a scored sub-sector but whose 10-K shows a refused business: read as the refused code
// `asSic`, so it is refused with that sub-sector's reason. Keyed by CIK (a filer with a ticker too; the CIK row wins over
// a ticker's reviewed industry). REITs filed under another code (owner, 2026-10-27; docs/reit-scan-2026-10.md): read as
// SIC 6798, refused as real estate (X4).
export const REVIEWED_REFUSALS_BY_CIK = Object.freeze({
    '0001971381': { cik: '0001971381', name: 'Apollo Infrastructure Co LLC', sic: 4900, asSic: 6719,
        evidence: '"We are a holding company whose mission is to be a leading owner and operator of and capital provider to Infrastructure Assets across global private markets" (power and renewables, transportation, digital and social infrastructure; loans, warrants and minority investments) (10-K FY2025, 0001193125-26-132670, Item 1); SIC 4900 put it in regulated utilities (U1)', reviewed: '2026-10-25' },
    '0001617406': { cik: '0001617406', name: 'Park Hotels & Resorts Inc.', ticker: 'PK', sic: 7011, asSic: 6798,
        evidence: '"We are one of the largest publicly-traded lodging real estate investment trusts (\u201cREIT\u201d)" and "We have been taxed as a REIT" (10-K FY2025, 0001617406-26-000006, Item 1); SIC 7011 put it in lodging (G1)', reviewed: '2026-10-27' },
    '0001616000': { cik: '0001616000', name: 'Xenia Hotels & Resorts, Inc.', ticker: 'XHR', sic: 7011, asSic: 6798,
        evidence: '"Xenia operates as a real estate investment trust (\"REIT\")" and "We elected to be taxed as a REIT" (10-K FY2025, 0001628280-26-011060, Item 1); SIC 7011 put it in lodging (G1)', reviewed: '2026-10-27' },
    '0001295810': { cik: '0001295810', name: 'Sunstone Hotel Investors, Inc.', ticker: 'SHO', sic: 7011, asSic: 6798,
        evidence: '"We are a real estate investment trust (\"REIT\")" and "We have elected to be taxed as a REIT ... commencing with our taxable year ended December 31, 2004" (10-K FY2025, 0001104659-26-021440, Item 1); SIC 7011 put it in lodging (G1)', reviewed: '2026-10-27' },
    '0001313536': { cik: '0001313536', name: 'Sotherly Hotels LP', sic: 7011, asSic: 6798,
        evidence: 'the operating partnership of Sotherly Hotels Inc.: "The Company is a real estate investment trust, or a \"REIT\"", "a lodging real estate investment trust" (combined 10-K FY2025, 0001193125-26-157013, Item 1); SIC 7011 put it in lodging (G1)', reviewed: '2026-10-27' },
    '0001061937': { cik: '0001061937', name: 'Host Hotels & Resorts L.P.', sic: 7011, asSic: 6798,
        evidence: 'the operating partnership of Host Hotels & Resorts, Inc., which "is a real estate investment trust, or REIT, and its only material asset is its ownership of partnership interests of Host L.P." (combined 10-K FY2025, 0001070750-26-000054, Item 1); SIC 7011 put it in lodging (G1)', reviewed: '2026-10-27' }
});

// ---- captive finance: industrial debt only (owner, 2026-10-22; #196, docs/data-reading-step0-2026-10.md rule A4) ----
// The companies whose balance sheet prints debt by member, a manufacturer and its finance arm: debt is every member's but
// the finance arm's (statements/captiveFinance.js). Keyed by CIK. `axes`: the axis the filing prints its members on (the
// live R pages' axis element and the Financial Statement Data Sets' axis name); `financeArm`: the finance arm's member,
// as the filing labels it and as the data sets name it. Reviewed against each company's latest 10-K (balance sheet) and
// the look-back's members (scripts/refs/captive-finance-debt.json). `interest` (owner, 2026-10-22, decision 2: interest on the
// same footing as debt): 'printed', the manufacturer's interest as the income statement prints it, the finance arm's
// lines left out; null, not separable on the face, the read stands (`interestEvidence`). A row changes only with the
// owner's sign-off.
export const CAPTIVE_FINANCE = Object.freeze({
    '0001467858': { ticker: 'GM', axes: ['BusinessGroup'], financeArm: ['GM Financial', 'GmFinancial'], interest: 'printed',
        interestEvidence: 'consolidated income statements: "Automotive interest expense" ($727M FY2025, under Automotive; until FY2020 above the member sections); GM Financial\'s interest is inside "GM Financial interest, operating, and other expenses"',
        evidence: '10-K FY2025 (0001467858-26-000013), consolidated balance sheets: "Automotive" short-term debt $656M and long-term debt $15,591M; "GM Financial" $35,012M and $79,018M',
        reviewed: '2026-10-22' },
    '0000037996': { ticker: 'F', axes: ['StatementBusinessSegments', 'BusinessSegments', 'BusinessSectors'], interest: 'printed',
        interestEvidence: 'consolidated income statements: "Interest expense on Company debt excluding Ford Credit" ($1,254M FY2025; FY2021 tagged InterestExpenseOther); Ford Credit\'s interest is inside "Ford Credit interest, operating, and other expenses"', financeArm: ['Ford Credit', 'FordCredit', 'Financial Services', 'FinancialServices', 'FinancialServicesSegment'],
        evidence: '10-K FY2025 (0000037996-26-000015), consolidated balance sheets: "Company excluding Ford Credit" debt payable within one year $5,550M and long-term debt $16,369M; "Ford Credit" $51,752M and $89,665M. FY2018 (0000037996-19-000012), the reviewed record of #196: the data sets also hold the debt by variable-interest entity, and the reviewed axis (business segments) gives Automotive $2,314M + $11,233M and All Other $600M, Ford Credit $51,179M + $88,887M left out',
        reviewed: '2026-10-22' },
    '0000075362': { ticker: 'PCAR', axes: ['StatementBusinessSegments', 'BusinessSegments', 'ProductOrService'], interest: 'printed',
        interestEvidence: 'consolidated statements of income (members on the product-or-service axis): Financial Services "Interest and other borrowing expenses" ($711M FY2024); Truck, Parts and Other prints only "Interest and other (income) expenses, net", not interest: industrial interest 0, as its industrial debt', financeArm: ['Financial Services', 'FinancialServices'],
        evidence: '10-K FY2025 (0001193125-26-057025), consolidated balance sheets: "Truck, Parts and Other" prints no borrowings; "Financial Services" commercial paper and bank loans $4,990M, term notes $10,647M',
        reviewed: '2026-10-22' },
    '0000920760': { ticker: 'LEN', axes: ['StatementBusinessSegments', 'BusinessSegments'], interest: null,
        interestEvidence: 'no interest expense line on the income statement (homebuilding interest is capitalised into inventories); the read stands (cash interest paid, about $50M)', financeArm: ['Financial Services', 'FinancialServices', 'LennarFinancialServices', 'Rialto', 'Rialto Investments', 'RialtoInvestments'],
        evidence: '10-K FY2025 (0001628280-26-003870), consolidated balance sheets: "Homebuilding" senior notes and other debts payable, "Financial Services" (mortgage warehouse facilities), "Multifamily" and "Lennar Other"; until FY2018 also "Rialto Investments" (its notes, non-recourse to Lennar)',
        reviewed: '2026-10-22' },
    '0000217346': { ticker: 'TXT', axes: ['ConsolidatedEntities', 'LegalEntity'], interest: null,
        interestEvidence: 'one consolidated "Interest expense, net" ($97M FY2024), which includes the Finance group\'s (about $19M by the segment note): not separable on the face; the read stands (interest cover far past excellent either way)', financeArm: ['Finance group', 'FinanceGroup', 'SegmentFinanceGroup'],
        evidence: '10-K FY2025 (0000217346-26-000006), consolidated balance sheets: "Manufacturing group" current portion of long-term debt $5M, long-term debt $3,534M, "Debt" $3,539M; "Finance group" debt $339M; FY2014-2017 the data sets hold the members on the legal-entity axis (SegmentManufacturingGroup, SegmentFinanceGroup)',
        reviewed: '2026-10-22' }
});

// ---- filing readings (owner, 2026-10-21; docs/scale-mismatch-records-2026-10.md) ----
// One filing each, keyed by its accession number: the look-back 10-Ks revision 42's check "the balance sheet and income
// statement are tagged at different scales" flags, each checked against the printed 10-K (page cited). Kinds:
//   balanceScale  every balance-sheet line the tags give, and the comparative column, x factor: the balance sheet is tagged
//                 in other units than it is printed in
//   tagNotRead    the field's tag does not hold the line; the line is read as printed (printed: the printed amount)
//   printedSum    the filing prints the line wrong; it is read as the named printed lines (tags)
//   asPrinted     the figures are as printed (no scale error): the check passes, naming this record
//   otherTag      the line is printed under another concept's tag (tag; period 'D' duration or 'I' instant): read from that
//                 tag, before the lines derived from it (revision 46, owner 2026-10-22)
// Each row's label is shown on the score: as the stamp of every line it changes (the Input column), or as the note of
// the check it passes. Signed off by the owner, 2026-10-21. A row changes only with the owner's sign-off.
export const FILING_READINGS = Object.freeze({
    '0000047518-21-000084': { ticker: 'HRC', filing: '10-K FY2021', kind: 'balanceScale', factor: 1e6,
        evidence: 'consolidated balance sheets, page 48, "(In millions, except share amounts)": total assets $4,999.1 million; tagged 4,999.1 (as dollars), the income statement tagged in dollars (total net revenue $3,018.7 million, page 46; tagged 3,018,700,000)',
        label: 'reviewed: balance sheet printed in millions, 10-K p. 48',
        reviewed: '2026-10-21' },
    '0001493152-20-004977': { ticker: 'BBLG', filing: '10-K FY2019', kind: 'tagNotRead', field: 'income.revenue', tag: 'Revenues', printed: 0,
        evidence: 'consolidated statements of operations, page F-4: "Revenues $ -"; the Revenues fact 1,070,000,000 is the JOBS Act emerging-growth threshold the 10-K quotes ("annual gross revenues are $1.07 billion or more", page 4)',
        label: 'reviewed: revenue as printed, nil (the tagged figure is the JOBS Act threshold), 10-K p. F-4',
        reviewed: '2026-10-21' },
    '0001493152-21-008887': { ticker: 'BBLG', filing: '10-K FY2020', kind: 'tagNotRead', field: 'income.revenue', tag: 'Revenues', printed: 0,
        evidence: 'consolidated statements of operations, page F-4 (the 10-K\'s index; the document prints no page breaks): "Revenues $ -"; the Revenues fact 1,070,000,000 is the JOBS Act emerging-growth threshold the 10-K quotes',
        label: 'reviewed: revenue as printed, nil (the tagged figure is the JOBS Act threshold), 10-K p. F-4',
        reviewed: '2026-10-21' },
    '0001477932-21-000201': { ticker: 'QMSI', filing: '10-K FY2020', kind: 'printedSum', field: 'balance.totalAssets', tags: ['AssetsCurrent'],
        evidence: 'consolidated balance sheets, page F-3: "Total Current Assets 478,874", no non-current asset line printed, and "TOTAL LIABILITIES AND STOCKHOLDERS\' EQUITY $ 478,874"; the balance sheet\'s own arithmetic gives total assets of $478,874, and the printed "TOTAL ASSETS $ -" is a typesetting error; the Assets fact is 0, as printed',
        label: 'reviewed: total assets from the printed balance (liabilities and equity $478,874; no non-current assets printed), 10-K p. F-3',
        reviewed: '2026-10-21' },
    '0000726958-26-000046': { ticker: 'CASY', filing: '10-K FY2026', kind: 'otherTag', field: 'income.incomeBeforeTax', tag: 'IncomeLossAttributableToParent', period: 'D',
        evidence: 'consolidated statements of income, page 33: "Income before income taxes" $937,023 thousand, tagged IncomeLossAttributableToParent; the printed lines reconcile (total revenue $17,561,101 - cost of goods sold $13,240,060 - operating expenses $2,837,426 - depreciation and amortization $449,958 - interest, net $96,634 = $937,023 thousand)',
        label: 'reviewed: pre-tax income as printed ("Income before income taxes", tagged as income attributable to parent), 10-K p. 33',
        reviewed: '2026-10-22' },
    '0000726958-25-000065': { ticker: 'CASY', filing: '10-K FY2025', kind: 'otherTag', field: 'income.incomeBeforeTax', tag: 'IncomeLossAttributableToParent', period: 'D',
        evidence: 'consolidated statements of income, page 33: "Income before income taxes" $712,449 thousand, tagged IncomeLossAttributableToParent; the printed lines reconcile (total revenue $15,940,899 - cost of goods sold $12,188,496 - operating expenses $2,552,356 - depreciation and amortization $403,647 - interest, net $83,951 = $712,449 thousand)',
        label: 'reviewed: pre-tax income as printed ("Income before income taxes", tagged as income attributable to parent), 10-K p. 33',
        reviewed: '2026-10-22' },
    '0000726958-24-000046': { ticker: 'CASY', filing: '10-K FY2024', kind: 'otherTag', field: 'income.incomeBeforeTax', tag: 'IncomeLossAttributableToParent', period: 'D',
        evidence: 'consolidated statements of income, page 34: "Income before income taxes" $656,160 thousand, tagged IncomeLossAttributableToParent; the printed lines reconcile (total revenue $14,862,913 - cost of goods sold $11,515,002 - operating expenses $2,288,513 - depreciation and amortization $349,797 - interest, net $53,441 = $656,160 thousand)',
        label: 'reviewed: pre-tax income as printed ("Income before income taxes", tagged as income attributable to parent), 10-K p. 34',
        reviewed: '2026-10-22' },
    '0001091818-19-000074': { ticker: 'BRVO', filing: '10-K FY2017', kind: 'asPrinted', check: 'the balance sheet and income statement are tagged at different scales',
        evidence: 'consolidated balance sheets, page F-3: "Total Assets $ 474" at December 31, 2017; total revenue $1,815,978 (page F-4): the figures are as printed, not a scale error',
        label: 'reviewed: total assets as printed, $474, 10-K p. F-3',
        reviewed: '2026-10-21' },
    '0001144204-18-010015': { ticker: 'MELF', filing: '10-K FY2017', kind: 'asPrinted', check: 'the balance sheet and income statement are tagged at different scales',
        evidence: 'balance sheets, page 20: "Total Assets $ -" at December 31, 2017 ($62,200,779 a year earlier): the fund completed its liquidation in 2017 (MD&A, "Total Assets"); total revenue $7,968,177 (page 21): as printed, not a scale error',
        label: 'reviewed: total assets as printed, nil after the fund\'s liquidation, 10-K p. 20',
        reviewed: '2026-10-21' }
});
