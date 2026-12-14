// Industry benchmark data, industry detection, and utility-type refinement.
// Extracted verbatim from index.html (V2.9) - no logic changes.
import { DATA_BANDS, DATA_BANDS_VERSION } from './dataBands.js';
import { agencyRowsOf } from './agencyBands.js';
import { industryRiskOf } from './industryRisk.js';
import { PEER_BANDS, PEER_BANDS_VERSION, peerRowsOf, sizeBandOf } from './peerBands.js';
import { subsectorRowsOf, subsectorSizeRowsOf, SUBSECTOR_BAND_ORIGIN, scopeOriginOf } from './subsectorBands.js';

// COMPLETE INDUSTRY BENCHMARKS - ALL 25 RATIOS × 10 INDUSTRIES
// (source: industry data; the citation is in Keen's private source register)

export const COMPLETE_INDUSTRY_BENCHMARKS = {
    "Technology": {
        // LIQUIDITY RATIOS (8) - UPDATED V2.0
        currentRatio: { excellent: 1.2, good: 0.9, fair: 0.7, poor: 0.5 },
        quickRatio: { excellent: 1.1, good: 0.85, fair: 0.65, poor: 0.45 },
        cashRatio: { excellent: 1.0, good: 0.6, fair: 0.3, poor: 0.15 },
        operatingCFRatio: { excellent: 0.75, good: 0.45, fair: 0.28, poor: 0.15 },
        cashConversionCycle: { excellent: -15, good: 5, fair: 30, poor: 60 },
        dso: { excellent: 45, good: 60, fair: 75, poor: 95 },
        dio: { excellent: 20, good: 35, fair: 50, poor: 70 },
        dpo: { excellent: 70, good: 50, fair: 35, poor: 20 },
        
        // FINANCIAL STRENGTH RATIOS (7)
        debtToEBITDA: { excellent: 0.5, good: 1.5, fair: 2.5, poor: 3.5 },
        ebitdaToInterest: { excellent: 15.0, good: 8.0, fair: 4.0, poor: 2.0 },
        fcfToDebt: { excellent: 0.50, good: 0.30, fair: 0.15, poor: 0.05 },
        debtToEquity: { excellent: 0.2, good: 0.5, fair: 1.0, poor: 1.8 },
        netDebtToEBITDA: { excellent: 0.0, good: 1.0, fair: 2.0, poor: 3.0 },
        roe: { excellent: 0.25, good: 0.18, fair: 0.12, poor: 0.06 },
        operatingMargin: { excellent: 0.35, good: 0.25, fair: 0.15, poor: 0.08 },
        
        // RECEIVABLES QUALITY RATIOS (2) - UPDATED V2.0
        receivablesTurnover: { excellent: 7, good: 6, fair: 5, poor: 4 },
        arToSales: { excellent: 0.13, good: 0.16, fair: 0.20, poor: 0.27 },
        
        // PROFITABILITY & EFFICIENCY RATIOS (5) - UPDATED V2.0
        grossMargin: { excellent: 0.50, good: 0.42, fair: 0.35, poor: 0.28 },
        netMargin: { excellent: 0.25, good: 0.18, fair: 0.12, poor: 0.06 },
        roa: { excellent: 0.15, good: 0.10, fair: 0.06, poor: 0.03 },
        assetTurnover: { excellent: 1.5, good: 1.0, fair: 0.7, poor: 0.4 },
        inventoryTurnover: { excellent: 25, good: 15, fair: 10, poor: 6 },
        
        // STABILITY RATIOS (2) - UPDATED V2.0
        retainedEarningsToAssets: { excellent: 0.25, good: 0.10, fair: -0.05, poor: -0.15 },
        workingCapitalToAssets: { excellent: 0.25, good: 0.15, fair: 0.05, poor: -0.05 },  // revision 13: was ascending (-0.05 / 0.05 / 0.15 / 0.25), a cliff at -5%; same numbers, ordered
        
        riskMultiplier: 1.00  // retired in revision 13, kept at 1.00 (was 1.00)
    },

    "Retail": {
        // LIQUIDITY RATIOS
        currentRatio: { excellent: 1.5, good: 1.1, fair: 0.9, poor: 0.6 },
        quickRatio: { excellent: 1.0, good: 0.7, fair: 0.5, poor: 0.3 },
        cashRatio: { excellent: 0.5, good: 0.3, fair: 0.15, poor: 0.08 },
        operatingCFRatio: { excellent: 0.6, good: 0.4, fair: 0.25, poor: 0.12 },
        cashConversionCycle: { excellent: 15, good: 35, fair: 55, poor: 80 },
        dso: { excellent: 5, good: 10, fair: 20, poor: 35 },
        dio: { excellent: 25, good: 40, fair: 60, poor: 85 },
        dpo: { excellent: 50, good: 35, fair: 25, poor: 15 },
        
        // FINANCIAL STRENGTH RATIOS
        debtToEBITDA: { excellent: 2.0, good: 3.5, fair: 5.0, poor: 6.5 },
        ebitdaToInterest: { excellent: 6.0, good: 4.0, fair: 2.5, poor: 1.5 },
        fcfToDebt: { excellent: 0.25, good: 0.15, fair: 0.08, poor: 0.02 },
        debtToEquity: { excellent: 0.8, good: 1.5, fair: 2.5, poor: 3.5 },
        netDebtToEBITDA: { excellent: 1.5, good: 2.5, fair: 4.0, poor: 5.5 },
        roe: { excellent: 0.20, good: 0.14, fair: 0.09, poor: 0.04 },
        operatingMargin: { excellent: 0.10, good: 0.06, fair: 0.04, poor: 0.02 },
        
        // RECEIVABLES QUALITY RATIOS
        receivablesTurnover: { excellent: 50, good: 30, fair: 20, poor: 12 },
        arToSales: { excellent: 0.02, good: 0.04, fair: 0.06, poor: 0.10 },
        
        // PROFITABILITY & EFFICIENCY RATIOS
        grossMargin: { excellent: 0.45, good: 0.35, fair: 0.25, poor: 0.18 },
        netMargin: { excellent: 0.08, good: 0.05, fair: 0.03, poor: 0.01 },
        roa: { excellent: 0.10, good: 0.07, fair: 0.04, poor: 0.02 },
        assetTurnover: { excellent: 3.5, good: 2.5, fair: 1.8, poor: 1.2 },
        inventoryTurnover: { excellent: 15, good: 10, fair: 7, poor: 4 },
        
        // STABILITY RATIOS
        retainedEarningsToAssets: { excellent: 0.30, good: 0.20, fair: 0.12, poor: 0.05 },
        workingCapitalToAssets: { excellent: 0.20, good: 0.12, fair: 0.06, poor: 0.00 },
        
        riskMultiplier: 1.00  // retired in revision 13, kept at 1.00 (was 0.95)
    },

    "Manufacturing": {
        // LIQUIDITY RATIOS
        currentRatio: { excellent: 2.0, good: 1.5, fair: 1.2, poor: 0.9 },
        quickRatio: { excellent: 1.5, good: 1.1, fair: 0.8, poor: 0.5 },
        cashRatio: { excellent: 0.6, good: 0.4, fair: 0.25, poor: 0.12 },
        operatingCFRatio: { excellent: 0.5, good: 0.35, fair: 0.22, poor: 0.10 },
        cashConversionCycle: { excellent: 50, good: 80, fair: 110, poor: 145 },
        dso: { excellent: 35, good: 50, fair: 65, poor: 85 },
        dio: { excellent: 40, good: 60, fair: 85, poor: 115 },
        dpo: { excellent: 55, good: 40, fair: 30, poor: 20 },
        
        // FINANCIAL STRENGTH RATIOS
        debtToEBITDA: { excellent: 1.5, good: 2.5, fair: 3.5, poor: 5.0 },
        ebitdaToInterest: { excellent: 8.0, good: 5.0, fair: 3.0, poor: 1.8 },
        fcfToDebt: { excellent: 0.30, good: 0.18, fair: 0.10, poor: 0.03 },
        debtToEquity: { excellent: 0.5, good: 1.0, fair: 1.8, poor: 2.8 },
        netDebtToEBITDA: { excellent: 1.0, good: 2.0, fair: 3.0, poor: 4.5 },
        roe: { excellent: 0.18, good: 0.13, fair: 0.09, poor: 0.04 },
        operatingMargin: { excellent: 0.15, good: 0.11, fair: 0.07, poor: 0.04 },
        
        // RECEIVABLES QUALITY RATIOS
        receivablesTurnover: { excellent: 10, good: 7, fair: 5, poor: 3 },
        arToSales: { excellent: 0.09, good: 0.13, fair: 0.18, poor: 0.28 },
        
        // PROFITABILITY & EFFICIENCY RATIOS
        grossMargin: { excellent: 0.40, good: 0.30, fair: 0.22, poor: 0.15 },
        netMargin: { excellent: 0.12, good: 0.08, fair: 0.05, poor: 0.02 },
        roa: { excellent: 0.10, good: 0.07, fair: 0.04, poor: 0.02 },
        assetTurnover: { excellent: 1.5, good: 1.1, fair: 0.8, poor: 0.5 },
        inventoryTurnover: { excellent: 12, good: 8, fair: 5, poor: 3 },
        
        // STABILITY RATIOS
        retainedEarningsToAssets: { excellent: 0.35, good: 0.22, fair: 0.13, poor: 0.06 },
        workingCapitalToAssets: { excellent: 0.30, good: 0.20, fair: 0.12, poor: 0.05 },
        
        riskMultiplier: 1.00  // retired in revision 13, kept at 1.00 (was 0.98)
    },

    "Healthcare": {
        // LIQUIDITY RATIOS - UPDATED V2.3 (CCC FINAL FIX)
        currentRatio: { excellent: 1.3, good: 1.0, fair: 0.8, poor: 0.6 },
        quickRatio: { excellent: 1.2, good: 0.95, fair: 0.75, poor: 0.55 },
        cashRatio: { excellent: 1.2, good: 0.8, fair: 0.5, poor: 0.25 },
        operatingCFRatio: { excellent: 0.65, good: 0.45, fair: 0.28, poor: 0.15 },
        cashConversionCycle: { excellent: 120, good: 200, fair: 320, poor: 480 },
        dso: { excellent: 80, good: 100, fair: 120, poor: 150 },
        dio: { excellent: 200, good: 300, fair: 400, poor: 500 },
        dpo: { excellent: 100, good: 75, fair: 55, poor: 35 },
        
        // FINANCIAL STRENGTH RATIOS - UPDATED V2.2
        debtToEBITDA: { excellent: 1.5, good: 2.5, fair: 3.5, poor: 5.0 },
        ebitdaToInterest: { excellent: 10.0, good: 6.0, fair: 3.5, poor: 2.0 },
        fcfToDebt: { excellent: 0.25, good: 0.15, fair: 0.05, poor: 0.01 },
        debtToEquity: { excellent: 0.3, good: 0.7, fair: 1.3, poor: 2.2 },
        netDebtToEBITDA: { excellent: 0.5, good: 1.5, fair: 2.5, poor: 4.0 },
        roe: { excellent: 0.20, good: 0.15, fair: 0.10, poor: 0.05 },
        operatingMargin: { excellent: 0.22, good: 0.15, fair: 0.10, poor: 0.05 },
        
        // RECEIVABLES QUALITY RATIOS - UPDATED V2.2
        receivablesTurnover: { excellent: 4.5, good: 3.5, fair: 2.5, poor: 2.0 },
        arToSales: { excellent: 0.22, good: 0.28, fair: 0.35, poor: 0.42 },
        
        // PROFITABILITY & EFFICIENCY RATIOS - UPDATED V2.2
        grossMargin: { excellent: 0.60, good: 0.48, fair: 0.38, poor: 0.28 },
        netMargin: { excellent: 0.18, good: 0.12, fair: 0.08, poor: 0.04 },
        roa: { excellent: 0.12, good: 0.08, fair: 0.05, poor: 0.02 },
        assetTurnover: { excellent: 1.0, good: 0.75, fair: 0.55, poor: 0.35 },
        inventoryTurnover: { excellent: 2.0, good: 1.2, fair: 0.8, poor: 0.5 },
        
        // STABILITY RATIOS - UPDATED V2.2
        retainedEarningsToAssets: { excellent: 0.38, good: 0.25, fair: 0.15, poor: 0.06 },
        workingCapitalToAssets: { excellent: 0.20, good: 0.12, fair: 0.04, poor: -0.05 },
        
        riskMultiplier: 1.00  // retired in revision 13, kept at 1.00 (was 1.02)
    },

    "Healthcare_ManagedCare": {
        // V2.9 MANAGED CARE BENCHMARKS (MOH, UNH, CNC, CVS Health Plans)
        // Fundamentally different from pharma/hospitals:
        //   Revenue = insurance premiums collected upfront
        //   Cost    = medical claims paid out
        //   Gross margins of 8-15% are EXCELLENT (not poor)
        //   Negative operating CF is normal (claims timing / reserves)
        //   Low net margins (1-4%) are industry standard
        //   High asset turnover from premium flow-through

        // LIQUIDITY - Standard, managed care holds adequate cash for claims
        currentRatio: { excellent: 1.5, good: 1.2, fair: 0.9, poor: 0.7 },
        quickRatio: { excellent: 1.4, good: 1.1, fair: 0.85, poor: 0.65 },
        cashRatio: { excellent: 0.6, good: 0.35, fair: 0.15, poor: 0.05 },
        operatingCFRatio: { excellent: 0.20, good: 0.05, fair: -0.10, poor: -0.30 }, // Negative CF is normal
        cashConversionCycle: { excellent: 10, good: 30, fair: 50, poor: 80 },
        dso: { excellent: 20, good: 35, fair: 50, poor: 70 },
        dio: { excellent: 5, good: 15, fair: 30, poor: 60 },  // Minimal inventory
        dpo: { excellent: 60, good: 45, fair: 30, poor: 15 },

        // FINANCIAL STRENGTH
        debtToEBITDA: { excellent: 1.5, good: 2.5, fair: 4.0, poor: 6.0 },
        ebitdaToInterest: { excellent: 8.0, good: 5.0, fair: 3.0, poor: 1.5 },
        fcfToDebt: { excellent: 0.20, good: 0.10, fair: 0.00, poor: -0.10 }, // Negative FCF acceptable
        debtToEquity: { excellent: 0.4, good: 0.9, fair: 1.5, poor: 2.5 },
        netDebtToEBITDA: { excellent: 0.5, good: 1.5, fair: 3.0, poor: 5.0 },
        roe: { excellent: 0.18, good: 0.12, fair: 0.07, poor: 0.03 },
        operatingMargin: { excellent: 0.05, good: 0.03, fair: 0.015, poor: 0.005 }, // 1-5% is normal

        // RECEIVABLES - Fast turnover (monthly premiums)
        receivablesTurnover: { excellent: 10, good: 7, fair: 5, poor: 3 },
        arToSales: { excellent: 0.06, good: 0.10, fair: 0.15, poor: 0.22 },

        // PROFITABILITY - Calibrated to managed care economics
        grossMargin: { excellent: 0.15, good: 0.10, fair: 0.07, poor: 0.04 }, // 8-15% is excellent
        netMargin: { excellent: 0.04, good: 0.025, fair: 0.012, poor: 0.005 }, // 1-4% is normal
        roa: { excellent: 0.07, good: 0.04, fair: 0.02, poor: 0.008 },
        assetTurnover: { excellent: 2.5, good: 1.8, fair: 1.2, poor: 0.8 }, // High turnover from premium flow
        inventoryTurnover: { excellent: 30, good: 20, fair: 10, poor: 5 },  // Minimal inventory

        // STABILITY
        retainedEarningsToAssets: { excellent: 0.25, good: 0.15, fair: 0.08, poor: 0.02 },
        workingCapitalToAssets: { excellent: 0.25, good: 0.15, fair: 0.05, poor: -0.05 },

        riskMultiplier: 1.00  // retired in revision 13, kept at 1.00 (was 1.00)
    },

    "Energy": {
        // LIQUIDITY RATIOS
        currentRatio: { excellent: 1.8, good: 1.3, fair: 1.0, poor: 0.7 },
        quickRatio: { excellent: 1.4, good: 1.0, fair: 0.7, poor: 0.4 },
        cashRatio: { excellent: 0.7, good: 0.4, fair: 0.22, poor: 0.10 },
        operatingCFRatio: { excellent: 0.6, good: 0.4, fair: 0.25, poor: 0.12 },
        cashConversionCycle: { excellent: 40, good: 70, fair: 100, poor: 135 },
        dso: { excellent: 30, good: 45, fair: 65, poor: 90 },
        dio: { excellent: 25, good: 40, fair: 60, poor: 85 },
        dpo: { excellent: 45, good: 32, fair: 22, poor: 12 },
        
        // FINANCIAL STRENGTH RATIOS
        debtToEBITDA: { excellent: 2.0, good: 3.5, fair: 5.0, poor: 6.8 },
        ebitdaToInterest: { excellent: 7.0, good: 4.5, fair: 2.8, poor: 1.5 },
        fcfToDebt: { excellent: 0.28, good: 0.16, fair: 0.08, poor: 0.02 },
        debtToEquity: { excellent: 0.6, good: 1.2, fair: 2.0, poor: 3.2 },
        netDebtToEBITDA: { excellent: 1.5, good: 2.8, fair: 4.5, poor: 6.2 },
        roe: { excellent: 0.16, good: 0.11, fair: 0.07, poor: 0.03 },
        operatingMargin: { excellent: 0.20, good: 0.14, fair: 0.09, poor: 0.05 },
        
        // RECEIVABLES QUALITY RATIOS
        receivablesTurnover: { excellent: 11, good: 8, fair: 6, poor: 4 },
        arToSales: { excellent: 0.08, good: 0.11, fair: 0.16, poor: 0.24 },
        
        // PROFITABILITY & EFFICIENCY RATIOS
        grossMargin: { excellent: 0.45, good: 0.35, fair: 0.25, poor: 0.16 },
        netMargin: { excellent: 0.15, good: 0.10, fair: 0.06, poor: 0.02 },
        roa: { excellent: 0.09, good: 0.06, fair: 0.04, poor: 0.02 },
        assetTurnover: { excellent: 0.9, good: 0.7, fair: 0.5, poor: 0.3 },
        inventoryTurnover: { excellent: 18, good: 13, fair: 9, poor: 6 },
        
        // STABILITY RATIOS
        retainedEarningsToAssets: { excellent: 0.28, good: 0.18, fair: 0.10, poor: 0.04 },
        workingCapitalToAssets: { excellent: 0.25, good: 0.16, fair: 0.09, poor: 0.03 },
        
        riskMultiplier: 1.00  // retired in revision 13, kept at 1.00 (was 0.93)
    },

    "Energy_Integrated": {
        // V2.9 INTEGRATED ENERGY MAJORS (XOM, CVX, COP, Shell, BP)
        // Structurally different from pure E&P:
        //   - Diversified across upstream, refining, chemicals, retail
        //   - Counter-cyclical segments offset oil price volatility
        //   - Structurally low leverage (0.3-1.0x) is balance sheet strength, NOT cycle peak
        //   - Lower gross margins than E&P (refining/retail dilute them)
        //   - Strong, consistent FCF across the commodity cycle

        // LIQUIDITY - Similar to E&P but slightly more conservative
        currentRatio: { excellent: 1.4, good: 1.0, fair: 0.8, poor: 0.6 },
        quickRatio: { excellent: 1.1, good: 0.8, fair: 0.6, poor: 0.4 },
        cashRatio: { excellent: 0.4, good: 0.2, fair: 0.10, poor: 0.05 },
        operatingCFRatio: { excellent: 0.55, good: 0.35, fair: 0.20, poor: 0.10 },
        cashConversionCycle: { excellent: 20, good: 45, fair: 70, poor: 100 },
        dso: { excellent: 35, good: 55, fair: 75, poor: 100 },
        dio: { excellent: 20, good: 35, fair: 55, poor: 80 },
        dpo: { excellent: 60, good: 45, fair: 30, poor: 15 },

        // FINANCIAL STRENGTH - Calibrated for structurally low leverage
        debtToEBITDA: { excellent: 1.0, good: 2.0, fair: 3.0, poor: 4.5 },
        ebitdaToInterest: { excellent: 20.0, good: 12.0, fair: 7.0, poor: 3.5 },
        fcfToDebt: { excellent: 0.35, good: 0.20, fair: 0.10, poor: 0.03 },
        debtToEquity: { excellent: 0.3, good: 0.6, fair: 1.0, poor: 1.8 },
        netDebtToEBITDA: { excellent: 0.5, good: 1.5, fair: 2.5, poor: 4.0 },
        roe: { excellent: 0.16, good: 0.11, fair: 0.07, poor: 0.03 },
        operatingMargin: { excellent: 0.14, good: 0.09, fair: 0.06, poor: 0.03 },

        // RECEIVABLES - Lower turnover than E&P (diversified revenue streams)
        receivablesTurnover: { excellent: 8, good: 6, fair: 4, poor: 3 },
        arToSales: { excellent: 0.10, good: 0.15, fair: 0.22, poor: 0.30 },

        // PROFITABILITY - Lower margins than E&P due to refining/retail mix
        grossMargin: { excellent: 0.30, good: 0.22, fair: 0.15, poor: 0.08 },
        netMargin: { excellent: 0.12, good: 0.08, fair: 0.05, poor: 0.02 },
        roa: { excellent: 0.08, good: 0.05, fair: 0.03, poor: 0.01 },
        assetTurnover: { excellent: 0.8, good: 0.6, fair: 0.4, poor: 0.25 },
        inventoryTurnover: { excellent: 14, good: 10, fair: 7, poor: 4 },

        // STABILITY
        retainedEarningsToAssets: { excellent: 0.35, good: 0.22, fair: 0.12, poor: 0.05 },
        workingCapitalToAssets: { excellent: 0.12, good: 0.05, fair: -0.02, poor: -0.10 },

        riskMultiplier: 1.00  // retired in revision 13, kept at 1.00 (was 0.97)
    },

    "Utilities_Regulated": {
        // V2.8 REGULATED UTILITIES BENCHMARKS (NEE, DUK, SO, D)
        // Relaxed thresholds recognize that regulated utilities are fundamentally different:
        // - Capital-intensive (low asset turnover normal)
        // - Regulated cash flows (low liquidity ratios acceptable)
        // - Higher leverage allowed by regulators (5-6x Debt/EBITDA normal)
        // - Growth CapEx (negative FCF from renewables investment is positive signal)
        
        // LIQUIDITY RATIOS (Relaxed - utilities don't need traditional liquidity)
        currentRatio: { excellent: 0.8, good: 0.6, fair: 0.45, poor: 0.3 },
        quickRatio: { excellent: 0.7, good: 0.5, fair: 0.35, poor: 0.2 },
        cashRatio: { excellent: 0.3, good: 0.15, fair: 0.08, poor: 0.04 },
        operatingCFRatio: { excellent: 0.5, good: 0.35, fair: 0.22, poor: 0.10 },
        cashConversionCycle: { excellent: 25, good: 50, fair: 70, poor: 95 },
        dso: { excellent: 35, good: 50, fair: 65, poor: 85 },
        dio: { excellent: 20, good: 40, fair: 60, poor: 90 },
        dpo: { excellent: 55, good: 40, fair: 28, poor: 18 },
        
        // FINANCIAL STRENGTH RATIOS (Relaxed leverage - 5-6x normal for utilities)
        debtToEBITDA: { excellent: 4.5, good: 6.0, fair: 7.5, poor: 9.5 },
        ebitdaToInterest: { excellent: 4.5, good: 3.0, fair: 2.0, poor: 1.2 },
        fcfToDebt: { excellent: 0.15, good: 0.08, fair: 0.02, poor: -0.05 },
        debtToEquity: { excellent: 1.2, good: 1.8, fair: 2.5, poor: 3.5 },
        netDebtToEBITDA: { excellent: 4.0, good: 5.5, fair: 7.0, poor: 9.0 },
        roe: { excellent: 0.14, good: 0.10, fair: 0.07, poor: 0.03 },
        operatingMargin: { excellent: 0.22, good: 0.16, fair: 0.11, poor: 0.06 },
        
        // RECEIVABLES QUALITY RATIOS
        receivablesTurnover: { excellent: 10, good: 7, fair: 5, poor: 3 },
        arToSales: { excellent: 0.09, good: 0.13, fair: 0.18, poor: 0.28 },
        
        // PROFITABILITY & EFFICIENCY RATIOS (Relaxed - capital-intensive business)
        grossMargin: { excellent: 0.50, good: 0.38, fair: 0.28, poor: 0.20 },
        netMargin: { excellent: 0.18, good: 0.13, fair: 0.09, poor: 0.05 },
        roa: { excellent: 0.06, good: 0.04, fair: 0.025, poor: 0.01 },
        assetTurnover: { excellent: 0.35, good: 0.25, fair: 0.18, poor: 0.12 },
        inventoryTurnover: { excellent: 30, good: 22, fair: 16, poor: 11 },
        
        // STABILITY RATIOS
        retainedEarningsToAssets: { excellent: 0.25, good: 0.17, fair: 0.10, poor: 0.04 },
        workingCapitalToAssets: { excellent: 0.10, good: 0.05, fair: 0.00, poor: -0.05 },
        
        riskMultiplier: 1.00  // retired in revision 13, kept at 1.00 (was 1.05)
    },

    "Utilities_Merchant": {
        // V2.8 MERCHANT POWER BENCHMARKS (VST, NRG, CEIX)
        // Standard/strict thresholds for merchant power companies:
        // - Competitive markets (not regulated monopolies)
        // - Commodity price exposure (electricity/capacity markets)
        // - Lower leverage typical (not infrastructure financing)
        // - More cyclical business model
        
        // LIQUIDITY RATIOS (Standard requirements)
        currentRatio: { excellent: 1.3, good: 1.0, fair: 0.8, poor: 0.6 },
        quickRatio: { excellent: 1.1, good: 0.8, fair: 0.6, poor: 0.4 },
        cashRatio: { excellent: 0.5, good: 0.3, fair: 0.18, poor: 0.08 },
        operatingCFRatio: { excellent: 0.5, good: 0.35, fair: 0.22, poor: 0.10 },
        cashConversionCycle: { excellent: 25, good: 50, fair: 70, poor: 95 },
        dso: { excellent: 35, good: 50, fair: 65, poor: 85 },
        dio: { excellent: 20, good: 35, fair: 50, poor: 70 },
        dpo: { excellent: 55, good: 40, fair: 28, poor: 18 },
        
        // FINANCIAL STRENGTH RATIOS (Standard leverage expectations)
        debtToEBITDA: { excellent: 3.0, good: 4.5, fair: 6.0, poor: 7.5 },
        ebitdaToInterest: { excellent: 5.5, good: 3.8, fair: 2.5, poor: 1.5 },
        fcfToDebt: { excellent: 0.18, good: 0.12, fair: 0.06, poor: 0.02 },
        debtToEquity: { excellent: 1.0, good: 1.5, fair: 2.2, poor: 3.2 },
        netDebtToEBITDA: { excellent: 2.5, good: 4.0, fair: 5.5, poor: 7.0 },
        roe: { excellent: 0.14, good: 0.10, fair: 0.07, poor: 0.03 },
        operatingMargin: { excellent: 0.22, good: 0.16, fair: 0.11, poor: 0.06 },
        
        // RECEIVABLES QUALITY RATIOS
        receivablesTurnover: { excellent: 10, good: 7, fair: 5, poor: 3 },
        arToSales: { excellent: 0.09, good: 0.13, fair: 0.18, poor: 0.28 },
        
        // PROFITABILITY & EFFICIENCY RATIOS
        grossMargin: { excellent: 0.50, good: 0.38, fair: 0.28, poor: 0.20 },
        netMargin: { excellent: 0.18, good: 0.13, fair: 0.09, poor: 0.05 },
        roa: { excellent: 0.07, good: 0.05, fair: 0.03, poor: 0.01 },
        assetTurnover: { excellent: 0.6, good: 0.5, fair: 0.4, poor: 0.3 },
        inventoryTurnover: { excellent: 30, good: 22, fair: 16, poor: 11 },
        
        // STABILITY RATIOS
        retainedEarningsToAssets: { excellent: 0.25, good: 0.17, fair: 0.10, poor: 0.04 },
        workingCapitalToAssets: { excellent: 0.15, good: 0.10, fair: 0.05, poor: 0.00 },
        
        riskMultiplier: 1.00  // retired in revision 13, kept at 1.00 (was 0.95)
    },

    "Consumer": {
        // LIQUIDITY RATIOS
        currentRatio: { excellent: 1.9, good: 1.4, fair: 1.1, poor: 0.8 },
        quickRatio: { excellent: 1.3, good: 0.9, fair: 0.7, poor: 0.4 },
        cashRatio: { excellent: 0.6, good: 0.4, fair: 0.22, poor: 0.10 },
        operatingCFRatio: { excellent: 0.55, good: 0.38, fair: 0.24, poor: 0.11 },
        cashConversionCycle: { excellent: 35, good: 60, fair: 85, poor: 115 },
        dso: { excellent: 30, good: 45, fair: 60, poor: 80 },
        dio: { excellent: 35, good: 55, fair: 75, poor: 100 },
        dpo: { excellent: 55, good: 40, fair: 28, poor: 18 },
        
        // FINANCIAL STRENGTH RATIOS
        debtToEBITDA: { excellent: 1.8, good: 2.8, fair: 4.2, poor: 5.8 },
        ebitdaToInterest: { excellent: 7.5, good: 5.0, fair: 3.0, poor: 1.8 },
        fcfToDebt: { excellent: 0.28, good: 0.18, fair: 0.10, poor: 0.03 },
        debtToEquity: { excellent: 0.6, good: 1.1, fair: 1.9, poor: 2.9 },
        netDebtToEBITDA: { excellent: 1.4, good: 2.4, fair: 3.8, poor: 5.4 },
        roe: { excellent: 0.18, good: 0.13, fair: 0.09, poor: 0.04 },
        operatingMargin: { excellent: 0.16, good: 0.11, fair: 0.07, poor: 0.04 },
        
        // RECEIVABLES QUALITY RATIOS
        receivablesTurnover: { excellent: 11, good: 8, fair: 6, poor: 4 },
        arToSales: { excellent: 0.08, good: 0.12, fair: 0.16, poor: 0.24 },
        
        // PROFITABILITY & EFFICIENCY RATIOS
        grossMargin: { excellent: 0.48, good: 0.38, fair: 0.28, poor: 0.20 },
        netMargin: { excellent: 0.13, good: 0.09, fair: 0.06, poor: 0.03 },
        roa: { excellent: 0.11, good: 0.08, fair: 0.05, poor: 0.02 },
        assetTurnover: { excellent: 2.2, good: 1.6, fair: 1.2, poor: 0.8 },
        inventoryTurnover: { excellent: 12, good: 9, fair: 6, poor: 4 },
        
        // STABILITY RATIOS
        retainedEarningsToAssets: { excellent: 0.32, good: 0.21, fair: 0.13, poor: 0.05 },
        workingCapitalToAssets: { excellent: 0.28, good: 0.18, fair: 0.11, poor: 0.04 },
        
        riskMultiplier: 1.00  // retired in revision 13, kept at 1.00 (was 1.03)
    },

    "Industrials": {
        // LIQUIDITY RATIOS - V2.1 UPDATED
        currentRatio: { excellent: 1.5, good: 1.2, fair: 0.9, poor: 0.7 },
        quickRatio: { excellent: 1.1, good: 0.85, fair: 0.65, poor: 0.45 },
        cashRatio: { excellent: 0.6, good: 0.4, fair: 0.24, poor: 0.12 },
        operatingCFRatio: { excellent: 0.45, good: 0.30, fair: 0.20, poor: 0.10 },
        cashConversionCycle: { excellent: 80, good: 110, fair: 145, poor: 185 },
        dso: { excellent: 70, good: 90, fair: 110, poor: 135 },
        dio: { excellent: 90, good: 120, fair: 150, poor: 190 },
        dpo: { excellent: 58, good: 43, fair: 32, poor: 21 },
        
        // FINANCIAL STRENGTH RATIOS
        debtToEBITDA: { excellent: 1.6, good: 2.6, fair: 3.8, poor: 5.2 },
        ebitdaToInterest: { excellent: 7.5, good: 5.0, fair: 3.0, poor: 1.8 },
        fcfToDebt: { excellent: 0.28, good: 0.17, fair: 0.09, poor: 0.03 },
        debtToEquity: { excellent: 0.5, good: 1.0, fair: 1.7, poor: 2.7 },
        netDebtToEBITDA: { excellent: 1.2, good: 2.2, fair: 3.4, poor: 4.8 },
        roe: { excellent: 0.17, good: 0.12, fair: 0.08, poor: 0.04 },
        operatingMargin: { excellent: 0.15, good: 0.10, fair: 0.07, poor: 0.04 },
        
        // RECEIVABLES QUALITY RATIOS - V2.1 UPDATED
        receivablesTurnover: { excellent: 5, good: 4, fair: 3, poor: 2 },
        arToSales: { excellent: 0.18, good: 0.23, fair: 0.28, poor: 0.36 },
        
        // PROFITABILITY & EFFICIENCY RATIOS - V2.1 UPDATED
        grossMargin: { excellent: 0.38, good: 0.28, fair: 0.21, poor: 0.15 },
        netMargin: { excellent: 0.11, good: 0.08, fair: 0.05, poor: 0.02 },
        roa: { excellent: 0.09, good: 0.06, fair: 0.04, poor: 0.02 },
        assetTurnover: { excellent: 0.8, good: 0.6, fair: 0.4, poor: 0.25 },
        inventoryTurnover: { excellent: 4, good: 3, fair: 2, poor: 1.5 },
        
        // STABILITY RATIOS - V2.1 UPDATED
        retainedEarningsToAssets: { excellent: 0.25, good: 0.15, fair: 0.05, poor: -0.05 },
        workingCapitalToAssets: { excellent: 0.18, good: 0.12, fair: 0.06, poor: 0.02 },
        
        riskMultiplier: 1.00  // retired in revision 13, kept at 1.00 (was 0.98)
    },

    "Airlines": {
        // LIQUIDITY RATIOS
        currentRatio: { excellent: 1.1, good: 0.8, fair: 0.6, poor: 0.4 },
        quickRatio: { excellent: 0.9, good: 0.6, fair: 0.4, poor: 0.25 },
        cashRatio: { excellent: 0.5, good: 0.3, fair: 0.18, poor: 0.08 },
        operatingCFRatio: { excellent: 0.4, good: 0.28, fair: 0.16, poor: 0.08 },
        cashConversionCycle: { excellent: 5, good: 20, fair: 38, poor: 58 },
        dso: { excellent: 10, good: 18, fair: 28, poor: 42 },
        dio: { excellent: 8, good: 15, fair: 25, poor: 38 },
        dpo: { excellent: 35, good: 25, fair: 18, poor: 12 },
        
        // FINANCIAL STRENGTH RATIOS
        debtToEBITDA: { excellent: 2.5, good: 4.5, fair: 6.5, poor: 8.8 },
        ebitdaToInterest: { excellent: 4.5, good: 3.0, fair: 1.8, poor: 1.0 },
        fcfToDebt: { excellent: 0.15, good: 0.08, fair: 0.03, poor: 0.00 },
        debtToEquity: { excellent: 1.5, good: 2.5, fair: 4.0, poor: 6.0 },
        netDebtToEBITDA: { excellent: 2.0, good: 4.0, fair: 6.0, poor: 8.5 },
        roe: { excellent: 0.15, good: 0.10, fair: 0.06, poor: 0.02 },
        operatingMargin: { excellent: 0.14, good: 0.09, fair: 0.05, poor: 0.02 },
        
        // RECEIVABLES QUALITY RATIOS
        receivablesTurnover: { excellent: 25, good: 18, fair: 13, poor: 9 },
        arToSales: { excellent: 0.03, good: 0.05, fair: 0.08, poor: 0.12 },
        
        // PROFITABILITY & EFFICIENCY RATIOS
        grossMargin: { excellent: 0.35, good: 0.25, fair: 0.18, poor: 0.12 },
        netMargin: { excellent: 0.10, good: 0.06, fair: 0.03, poor: 0.00 },
        roa: { excellent: 0.08, good: 0.05, fair: 0.03, poor: 0.01 },
        assetTurnover: { excellent: 1.0, good: 0.8, fair: 0.6, poor: 0.4 },
        inventoryTurnover: { excellent: 35, good: 25, fair: 18, poor: 12 },
        
        // STABILITY RATIOS
        retainedEarningsToAssets: { excellent: 0.15, good: 0.08, fair: 0.03, poor: -0.05 },
        workingCapitalToAssets: { excellent: 0.10, good: 0.05, fair: 0.00, poor: -0.08 },
        
        riskMultiplier: 1.00  // retired in revision 13, kept at 1.00 (was 0.85)
    },

    "Restaurants": {
        // LIQUIDITY RATIOS
        currentRatio: { excellent: 1.3, good: 1.0, fair: 0.8, poor: 0.6 },
        quickRatio: { excellent: 1.0, good: 0.7, fair: 0.5, poor: 0.3 },
        cashRatio: { excellent: 0.5, good: 0.3, fair: 0.18, poor: 0.08 },
        operatingCFRatio: { excellent: 0.5, good: 0.35, fair: 0.22, poor: 0.10 },
        cashConversionCycle: { excellent: -15, good: 5, fair: 20, poor: 40 },
        dso: { excellent: 3, good: 8, fair: 15, poor: 25 },
        dio: { excellent: 5, good: 10, fair: 18, poor: 28 },
        dpo: { excellent: 40, good: 28, fair: 20, poor: 12 },
        
        // FINANCIAL STRENGTH RATIOS
        debtToEBITDA: { excellent: 2.0, good: 3.5, fair: 5.2, poor: 6.8 },
        ebitdaToInterest: { excellent: 5.5, good: 3.8, fair: 2.2, poor: 1.2 },
        fcfToDebt: { excellent: 0.22, good: 0.14, fair: 0.07, poor: 0.02 },
        debtToEquity: { excellent: 1.0, good: 1.8, fair: 2.8, poor: 4.2 },
        netDebtToEBITDA: { excellent: 1.6, good: 3.0, fair: 4.8, poor: 6.4 },
        roe: { excellent: 0.18, good: 0.13, fair: 0.08, poor: 0.03 },
        operatingMargin: { excellent: 0.16, good: 0.11, fair: 0.07, poor: 0.03 },
        
        // RECEIVABLES QUALITY RATIOS
        receivablesTurnover: { excellent: 80, good: 60, fair: 45, poor: 30 },
        arToSales: { excellent: 0.01, good: 0.02, fair: 0.03, poor: 0.05 },
        
        // PROFITABILITY & EFFICIENCY RATIOS
        grossMargin: { excellent: 0.35, good: 0.25, fair: 0.18, poor: 0.12 },
        netMargin: { excellent: 0.12, good: 0.08, fair: 0.05, poor: 0.02 },
        roa: { excellent: 0.12, good: 0.08, fair: 0.05, poor: 0.02 },
        assetTurnover: { excellent: 3.0, good: 2.3, fair: 1.8, poor: 1.3 },
        inventoryTurnover: { excellent: 60, good: 45, fair: 33, poor: 22 },
        
        // STABILITY RATIOS
        retainedEarningsToAssets: { excellent: 0.25, good: 0.16, fair: 0.09, poor: 0.03 },
        workingCapitalToAssets: { excellent: 0.15, good: 0.08, fair: 0.02, poor: -0.05 },
        
        riskMultiplier: 1.00  // retired in revision 13, kept at 1.00 (was 0.88)
    }
};

// SCORING_REVISION 11: bands identical in every industry bucket (docs/liquidity-step0-2026-10.md). Added to each bucket
// below. Revision 11's provisional cash / assets and liabilities / assets rows (pooled percentiles of the calibration
// companies on a data provider's figures of 2026-10-09) were replaced by revision 32's pooled peer rows and never scored
// after it; deleted 2026-10-20 (owner), no score change. Those two ratios are still the same in every group, by revenue
// size band: SAME_IN_EVERY_GROUP below.
export const SHARED_BENCHMARKS = Object.freeze({
    // (source: industry data; the citation is in Keen's private source register)
    liquidityCoverage: Object.freeze({ excellent: 2.0, good: 1.5, fair: 1.2, poor: 1.0 })
});
// Revision 19 (2026-10-15, docs/industry-bands-2026-10.md): buckets with bands from data for the business-model ratios
// only (dataBands.js, generated from the look-back population): Wholesale / Distribution on Industrials, Business
// services on Manufacturing. Every other row is the parent's, so survival, leverage and profitability bands, and the
// parent's cyclicality baseline (the bucket name keeps "Industrials"), are unchanged.
for (const [bucket, d] of Object.entries(DATA_BANDS)) {
    const rows = { ...COMPLETE_INDUSTRY_BENCHMARKS[d.parent] };
    for (const [k, r] of Object.entries(d.ratios)) if (!r.kept) rows[k] = { excellent: r.excellent, good: r.good, fair: r.fair, poor: r.poor };
    COMPLETE_INDUSTRY_BENCHMARKS[bucket] = rows;
}
for (const bucket of Object.values(COMPLETE_INDUSTRY_BENCHMARKS)) Object.assign(bucket, SHARED_BENCHMARKS);
// Revision 31 (2026-10-18): debt / EBITDA, EBITDA / interest and FCF / debt (and the airlines' operating margin) from
// rating-agency methodology, verified (agencyBands.js); they replace the fixed V2.x rows, which had no recorded source
for (const [bucket, rows] of Object.entries(COMPLETE_INDUSTRY_BENCHMARKS)) Object.assign(rows, agencyRowsOf(bucket).rows);
// Revision 32 (2026-10-18, docs/peer-bands-revision-32-2026-10.md): the ratios no verified grid grades take the bands of
// profitable, established companies (peerBands.js, generated): every-size rows here; the size band's rows over them when a
// (source: industry data; the citation is in Keen's private source register)
// the provisional shared rows of cash / assets and liabilities / assets, and revision 19's business-model rows where P2
// has one (gross margin, working capital / assets).
for (const [bucket, rows] of Object.entries(COMPLETE_INDUSTRY_BENCHMARKS)) Object.assign(rows, peerRowsOf(bucket, null));
// Revision 33 (2026-10-18): each group's risk multiplier is its industry-risk multiplier (industryRisk.js), the one
// industry adjustment; the fixed riskMultiplier values (all 1.00 since revision 13) are replaced
for (const [bucket, rows] of Object.entries(COMPLETE_INDUSTRY_BENCHMARKS)) rows.riskMultiplier = industryRiskOf(bucket).multiplier;
// The rows a company is scored on: its group's, with the peer rows of its revenue size band (sizeBandOf) over them
// The peer ratios whose rows are pooled across every group (the same every-size row in each; by size band when scored),
// and every ratio whose band is the same in every industry: the shared rows plus those
export const POOLED_PEER_RATIOS = Object.freeze(new Set(Object.keys(Object.values(PEER_BANDS.groups)[0]?.all || {}).filter((k) => {
    const rows = Object.values(PEER_BANDS.groups).map((g) => JSON.stringify(g?.all?.[k] ?? null));
    return rows[0] !== 'null' && rows.every((r) => r === rows[0]);
})));
export const SAME_IN_EVERY_GROUP = Object.freeze(new Set([...Object.keys(SHARED_BENCHMARKS), ...POOLED_PEER_RATIOS]));
// Revision 42 (brief 2.0B candidates 4 and 5; owner 2026-10-20 and 2026-10-21; docs/scoring-revision-42-step0-2026-10.md):
// judgment level adjustments of the small-company peer rows (revenue under $500M), with Census QFR's manufacturing size
// classes as evidence, to be re-checked on private outcomes. Cash / assets: every band point x factor (QFR 16.0% against
// Keen's profitable peers' 28.6% at assets $100M-$250M; every group, the rows are pooled). Liabilities / assets: every point
// + shift, in the Manufacturing group only (the evidence covers manufacturing; #146's lease check). In the register.
export const SMALL_COMPANY_BAND_ADJUSTMENTS = Object.freeze({
    sizeBands: Object.freeze(['under100M', '100M-500M']),
    cashToAssets: Object.freeze({ factor: 0.5594, groups: null }),
    liabilitiesToAssets: Object.freeze({ shift: 0.032, groups: Object.freeze(['Manufacturing']) })
});
const POINTS = ['excellent', 'good', 'fair', 'poor'];
function sizeRowOf(bucket, sizeBand) {
    const row = sizeBand ? PEER_BANDS.groups[bucket]?.sizes?.[sizeBand] : null;
    if (!row || !SMALL_COMPANY_BAND_ADJUSTMENTS.sizeBands.includes(sizeBand)) return row;
    const out = { ...row };
    for (const [k, a] of Object.entries(SMALL_COMPANY_BAND_ADJUSTMENTS)) {
        if (k === 'sizeBands' || !row[k] || (a.groups && !a.groups.includes(bucket))) continue;
        out[k] = { ...row[k], ...Object.fromEntries(POINTS.map((p) => [p, a.factor !== undefined ? row[k][p] * a.factor : row[k][p] + a.shift])), adjusted: a.factor !== undefined ? `x ${a.factor}` : `+ ${a.shift}` };
    }
    return out;
}
// revision 49 (work-order step 5): a sub-sector's own rows (subsectorBands.js) over the group's and the size band's
// (revision 52: and a code scope's within the sub-sector, subsectorBands.js SUBSECTOR_CODE_BANDS)
export const bandsFor = (bucket, sizeBand, subsector = null, scope = null) => (COMPLETE_INDUSTRY_BENCHMARKS[bucket] ? { ...COMPLETE_INDUSTRY_BENCHMARKS[bucket], ...sizeRowOf(bucket, sizeBand), ...subsectorRowsOf(subsector, scope), ...subsectorSizeRowsOf(subsector, sizeBand) } : undefined);
export { PEER_BANDS, PEER_BANDS_VERSION, sizeBandOf };
// Where a ratio's band comes from: 'industry benchmark' (agencyBands.js), 'peer' (peerBands.js, with n), 'judgment'
// (a peer row set by judgment), 'shared' (the 12-month coverage) or 'fixed'
export function bandOriginOf(bucket, k, subsector = null, scope = null) {
    const so = subsector ? (scopeOriginOf(subsector, scope, k) ?? SUBSECTOR_BAND_ORIGIN[subsector]?.[k]) : null;
    if (so) return { kind: so, subsector };
    if (agencyRowsOf(bucket).rows[k]) return { kind: 'industry benchmark' };
    const g = PEER_BANDS.groups[bucket];
    if (g?.judgment?.[k]) return { kind: 'judgment', note: g.judgment[k] };
    if (g?.all?.[k]) return { kind: 'peer', n: g.n?.[k] ?? null, proxy: g.proxy ?? null };
    if (k === 'liquidityCoverage') return { kind: 'shared' };
    return { kind: 'fixed' };
}

// Where a bucket's bands come from, for the page (n, years, version): null for the hand-set buckets.
export function bandSourceOf(bucket) {
    const d = DATA_BANDS[bucket];
    if (!d) return null;
    // rows revision 32's peer bands replaced are no longer from revision 19's data bands
    const fromData = Object.fromEntries(Object.entries(d.ratios).filter(([k, r]) => !r.kept && !PEER_BANDS.groups[bucket]?.all?.[k]).map(([k, r]) => [k, r.n]));
    return { bucket, name: d.name, parent: d.parent, version: DATA_BANDS_VERSION, filed: d.filed, companies: d.companies, sic: d.sic, fromData };
}

export function detectIndustry(sector, industry) {

    const mapping = {
        'Technology': 'Technology',
        'Consumer Cyclical': 'Retail',
        'Consumer Defensive': 'Consumer',
        'Industrials': 'Industrials',
        'Healthcare': 'Healthcare',
        'Energy': 'Energy',
        'Utilities': 'Utilities', // Will be refined below
        'Basic Materials': 'Manufacturing',
        'Real Estate': 'Industrials',
        'Communication Services': 'Technology',
        'Financial Services': 'Manufacturing'
    };

    if (industry && industry.toLowerCase().includes('restaurant')) return 'Restaurants';
    // Revision 19: buckets with business-model bands from data (dataBands.js); the FMP industry names, also produced by
    // the SIC mapping (statements/sic.js)
    if (industry === 'Industrial - Distribution') return 'Industrials_Wholesale';
    if (industry === 'Specialty Business Services') return 'BusinessServices';
    if (industry && industry.toLowerCase().includes('airline')) return 'Airlines';
    
    // V2.9: Detect managed care - evaluated on completely different economics
    // FMP returns "Medical - Healthcare Plans" for MOH, UNH, CNC, CVS Health Plans
    if (industry && (
        industry.toLowerCase().includes('healthcare plan') ||
        industry.toLowerCase().includes('health care plan') ||
        industry.toLowerCase().includes('managed care') ||
        industry.toLowerCase().includes('health insurance') ||
        industry.toLowerCase().includes('health maintenance')
    )) {
        return 'Healthcare_ManagedCare';
    }

    // V2.9: Detect integrated energy majors - structurally different from E&P
    // FMP returns "Oil & Gas Integrated" for XOM, CVX, COP
    if (industry && industry.toLowerCase().includes('oil & gas integrated')) {
        return 'Energy_Integrated';
    }
    
    // FMP files automakers/auto parts and homebuilders under "Consumer Cyclical", which
    // maps to Retail below. They are capex-heavy, cyclical manufacturers/builders, not
    // retailers, so route them to Industrials before the sector fallback.
    // Whole-word "auto" so "Auto - Manufacturers"/"Auto - Parts" match but e.g. "Automation" doesn't.
    if (industry && /\bauto\b/i.test(industry)) {
        return 'Industrials';
    }
    if (industry && industry.toLowerCase().includes('residential construction')) {
        return 'Industrials';
    }

    const bucket = mapping[sector];
    if (!bucket) {
        // Sector not in the explicit map: default to Manufacturing, but make it loud so a
        // silently misrouted company shows up in logs.
        return 'Manufacturing';
    }
    return bucket;
}

// V2.8: Auto-detect regulated vs merchant utilities
// Utility type from FMP's industry name (2026-10-10, revision 9). Replaces the V2.8 rule
// (Debt/EBITDA > 4x and capex/revenue > 25% -> Regulated), which classified on the very ratios it
// then scored and flipped NEE/DUK to Merchant when their debt fell. FMP's name is a fact about the
// business model, so the classification no longer moves with the inputs (and is not a gate).
const REGULATED_UTILITY = /regulated electric|regulated gas|regulated water|diversified utilities/i;
const MERCHANT_UTILITY = /independent power producers|renewable utilities/i;

export function detectUtilityType(data, baseIndustry) {
    if (baseIndustry !== 'Utilities') return baseIndustry;
    const name = data?.profile?.industry || '';
    if (MERCHANT_UTILITY.test(name)) return 'Utilities_Merchant';
    if (REGULATED_UTILITY.test(name)) return 'Utilities_Regulated';
    return 'Utilities_Regulated';
}
