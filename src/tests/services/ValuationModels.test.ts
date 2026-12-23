import { describe, expect, it } from 'bun:test';
import {
  DEFAULT_VALUATION_ASSUMPTIONS,
  StockFundamentals,
  ValuationAssumptions,
} from '../../core/entities/FundamentalTypes.ts';
import {
  calculateBarsiValuation,
  calculateDcfValuation,
  calculateGordonValuation,
  calculateGrahamValuation,
  calculatePeterLynchPeg,
  calculateRelativeMultiples,
  calculateSectorBenchmarks,
} from '../../core/services/ValuationModels.ts';

function makeStock(overrides: Partial<StockFundamentals> = {}): StockFundamentals {
  return {
    ticker: 'TEST4',
    companyName: 'Test S.A.',
    sector: 'Utilities',
    subsector: 'Energia Elétrica',
    price: 20,
    lpa: 4,
    vpa: 25,
    pe: 5,
    pb: 0.8,
    evEbitda: 4.5,
    dividendYield: 8,
    dividendPerShare: 1.6,
    roe: 16,
    roic: 12,
    netMargin: 18,
    netDebtToEquity: 0.8,
    freeCashFlowPerShare: 2.5,
    earningsGrowth5y: 12,
    dailyLiquidity: 10_000_000,
    updatedAt: '2026-12-10T00:00:00.000Z',
    source: 'fundamentus',
    ...overrides,
  };
}

describe('ValuationModels', () => {
  describe('Benjamin Graham (Intrinsic Value)', () => {
    it('should compute intrinsic value sqrt(22.5 * LPA * VPA) and mark discounted stock attractive', () => {
      const stock = makeStock({ price: 20, lpa: 4, vpa: 25 });
      const result = calculateGrahamValuation(stock);

      expect(result.status).toBe('computed');
      if (result.status === 'computed') {
        expect(result.data.intrinsicValue).toBeCloseTo(Math.sqrt(22.5 * 4 * 25), 4);
        expect(result.data.isAttractive).toBe(true);
        expect(result.data.upsidePercent).toBeGreaterThan(100);
      }
    });

    it('should mark overvalued stock as not attractive', () => {
      const stock = makeStock({ price: 50, lpa: 2, vpa: 10 });
      const result = calculateGrahamValuation(stock);

      expect(result.status).toBe('computed');
      if (result.status === 'computed') {
        expect(result.data.intrinsicValue).toBeCloseTo(Math.sqrt(450), 4);
        expect(result.data.isAttractive).toBe(false);
        expect(result.data.upsidePercent).toBeLessThan(0);
      }
    });

    it('should return not_applicable when LPA or VPA is zero or negative', () => {
      expect(calculateGrahamValuation(makeStock({ lpa: -1 }))).toEqual({
        status: 'not_applicable',
        reason: 'negative_or_zero_lpa',
      });
      expect(calculateGrahamValuation(makeStock({ vpa: 0 }))).toEqual({
        status: 'not_applicable',
        reason: 'negative_or_zero_vpa',
      });
    });
  });

  describe('Barsi (BESST & Preço Teto)', () => {
    it('should compute ceiling price DPA / 0.06 and detect BESST pillar', () => {
      const stock = makeStock({
        price: 28,
        dividendPerShare: 2.4,
        sector: 'Utilities',
        subsector: 'Energia Elétrica',
      });
      const result = calculateBarsiValuation(stock, 0.06);

      expect(result.status).toBe('computed');
      if (result.status === 'computed') {
        expect(result.data.ceilingPrice).toBeCloseTo(40, 4);
        expect(result.data.isBesst).toBe(true);
        expect(result.data.besstPillar).toBe('energy');
        expect(result.data.isAttractive).toBe(true);
      }
    });

    it('should derive DPA from dividendYield when dividendPerShare is null', () => {
      const stock = makeStock({
        price: 25,
        dividendPerShare: null,
        dividendYield: 10,
      });
      const result = calculateBarsiValuation(stock, 0.06);

      expect(result.status).toBe('computed');
      if (result.status === 'computed') {
        expect(result.data.dividendPerShare).toBeCloseTo(2.5, 4);
        expect(result.data.ceilingPrice).toBeCloseTo(2.5 / 0.06, 4);
      }
    });

    it('should reject zero dividends or invalid target yield', () => {
      expect(
        calculateBarsiValuation(makeStock({ dividendPerShare: 0, dividendYield: 0 }), 0.06),
      ).toEqual({
        status: 'not_applicable',
        reason: 'no_positive_dividends',
      });
      expect(calculateBarsiValuation(makeStock(), 0)).toEqual({
        status: 'not_applicable',
        reason: 'invalid_target_yield',
      });
    });
  });

  describe('Discounted Cash Flow (DCF / FCD)', () => {
    it('should discount 5-year explicit FCF plus terminal value at WACC', () => {
      const stock = makeStock({
        price: 20,
        freeCashFlowPerShare: 2.0,
        earningsGrowth5y: 10,
      });
      const assumptions: ValuationAssumptions = {
        ...DEFAULT_VALUATION_ASSUMPTIONS,
        dcfProjectionYears: 5,
        dcfWacc: 0.12,
        dcfPerpetualGrowth: 0.03,
      };
      const result = calculateDcfValuation(stock, assumptions);

      // Manual verification:
      // g=0.10, wacc=0.12, terminal_g=0.03
      let pvExplicit = 0;
      let fcf = 2.0;
      for (let t = 1; t <= 5; t++) {
        fcf *= 1.1;
        pvExplicit += fcf / Math.pow(1.12, t);
      }
      const pvTerminal = (fcf * 1.03) / (0.12 - 0.03) / Math.pow(1.12, 5);

      expect(result.status).toBe('computed');
      if (result.status === 'computed') {
        expect(result.data.presentValueExplicit).toBeCloseTo(pvExplicit, 4);
        expect(result.data.presentValueTerminal).toBeCloseTo(pvTerminal, 4);
        expect(result.data.fairPrice).toBeCloseTo(pvExplicit + pvTerminal, 4);
        expect(result.data.usedLpaProxy).toBe(false);
        expect(result.data.isAttractive).toBe(true);
      }
    });

    it('should support LPA fallback only when enabled in assumptions', () => {
      const stock = makeStock({ freeCashFlowPerShare: null, lpa: 3 });
      const disabled = calculateDcfValuation(stock, {
        ...DEFAULT_VALUATION_ASSUMPTIONS,
        dcfUseLpaFallback: false,
      });
      expect(disabled).toEqual({
        status: 'not_applicable',
        reason: 'missing_or_negative_fcf',
      });

      const enabled = calculateDcfValuation(stock, {
        ...DEFAULT_VALUATION_ASSUMPTIONS,
        dcfUseLpaFallback: true,
      });
      expect(enabled.status).toBe('computed');
      if (enabled.status === 'computed') {
        expect(enabled.data.usedLpaProxy).toBe(true);
      }
    });

    it('should return not_applicable when WACC <= perpetual growth', () => {
      const result = calculateDcfValuation(makeStock(), {
        ...DEFAULT_VALUATION_ASSUMPTIONS,
        dcfWacc: 0.04,
        dcfPerpetualGrowth: 0.04,
      });
      expect(result).toEqual({
        status: 'not_applicable',
        reason: 'discount_rate_not_above_growth',
      });
    });
  });

  describe('Gordon Growth Model', () => {
    it('should compute fair price D1 / (k - g)', () => {
      const stock = makeStock({ price: 20, dividendPerShare: 2.0 });
      const result = calculateGordonValuation(stock, {
        ...DEFAULT_VALUATION_ASSUMPTIONS,
        gordonRequiredReturn: 0.12,
        gordonDividendGrowth: 0.04,
      });

      expect(result.status).toBe('computed');
      if (result.status === 'computed') {
        expect(result.data.nextDividend).toBeCloseTo(2.08, 4);
        expect(result.data.fairPrice).toBeCloseTo(26.0, 4);
        expect(result.data.isAttractive).toBe(true);
      }
    });

    it('should reject when required return k <= growth g', () => {
      const result = calculateGordonValuation(makeStock(), {
        ...DEFAULT_VALUATION_ASSUMPTIONS,
        gordonRequiredReturn: 0.05,
        gordonDividendGrowth: 0.05,
      });
      expect(result).toEqual({
        status: 'not_applicable',
        reason: 'discount_rate_not_above_growth',
      });
    });
  });

  describe('Relative Multiples (Sector Medians)', () => {
    it('should compute robust sector medians ignoring outliers and evaluate peer comparison', () => {
      const peers = [
        makeStock({
          ticker: 'A1',
          sector: 'Banks',
          subsector: 'Bancos',
          pe: 5,
          pb: 0.9,
          evEbitda: 4,
          dividendYield: 9,
        }),
        makeStock({
          ticker: 'A2',
          sector: 'Banks',
          subsector: 'Bancos',
          pe: 8,
          pb: 1.3,
          evEbitda: 6,
          dividendYield: 6,
        }),
        makeStock({
          ticker: 'A3',
          sector: 'Banks',
          subsector: 'Bancos',
          pe: 9,
          pb: 1.5,
          evEbitda: 7,
          dividendYield: 5,
        }),
        makeStock({
          ticker: 'A4',
          sector: 'Banks',
          subsector: 'Bancos',
          pe: 10,
          pb: 1.6,
          evEbitda: 8,
          dividendYield: 4,
        }),
        makeStock({
          ticker: 'A5',
          sector: 'Banks',
          subsector: 'Bancos',
          pe: 500,
          pb: 20,
          evEbitda: 100,
          dividendYield: 1,
        }),
      ];

      const benchmarks = calculateSectorBenchmarks(peers);
      const bankBenchmark = benchmarks.get('Bancos');
      expect(bankBenchmark).toBeDefined();
      expect(bankBenchmark?.medianPe).toBe(9);
      expect(bankBenchmark?.medianPb).toBe(1.5);

      const rel = calculateRelativeMultiples(peers[0], bankBenchmark);
      expect(rel.status).toBe('computed');
      if (rel.status === 'computed') {
        expect(rel.data.favorableCount).toBe(4);
        expect(rel.data.isAttractive).toBe(true);
      }
    });

    it('should require at least 2 peers in sector', () => {
      const solo = makeStock({ ticker: 'SOLO3', sector: 'Unique', subsector: 'Unique' });
      const benchmarks = calculateSectorBenchmarks([solo]);
      const rel = calculateRelativeMultiples(solo, benchmarks.get('Unique'));
      expect(rel).toEqual({
        status: 'not_applicable',
        reason: 'insufficient_sector_peers',
      });
    });
  });

  describe('Peter Lynch (PEG Ratio)', () => {
    it('should compute PEG = PE / G and classify < 1 as undervalued', () => {
      const result = calculatePeterLynchPeg(makeStock({ pe: 12, earningsGrowth5y: 20 }));
      expect(result.status).toBe('computed');
      if (result.status === 'computed') {
        expect(result.data.pegRatio).toBeCloseTo(0.6, 4);
        expect(result.data.classification).toBe('undervalued');
        expect(result.data.isAttractive).toBe(true);
      }
    });

    it('should classify fair and overvalued PEG ranges accurately', () => {
      const fair = calculatePeterLynchPeg(makeStock({ pe: 15, earningsGrowth5y: 12 }));
      expect(fair.status).toBe('computed');
      if (fair.status === 'computed') {
        expect(fair.data.classification).toBe('fair');
        expect(fair.data.isAttractive).toBe(false);
      }

      const over = calculatePeterLynchPeg(makeStock({ pe: 25, earningsGrowth5y: 10 }));
      expect(over.status).toBe('computed');
      if (over.status === 'computed') {
        expect(over.data.classification).toBe('overvalued');
        expect(over.data.isAttractive).toBe(false);
      }
    });

    it('should return not_applicable for non-positive PE or non-positive growth', () => {
      expect(calculatePeterLynchPeg(makeStock({ pe: -5, earningsGrowth5y: 10 }))).toEqual({
        status: 'not_applicable',
        reason: 'missing_or_zero_pe',
      });
      expect(calculatePeterLynchPeg(makeStock({ pe: 10, earningsGrowth5y: 0 }))).toEqual({
        status: 'not_applicable',
        reason: 'non_positive_growth',
      });
    });
  });
});
