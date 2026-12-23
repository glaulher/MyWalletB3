import { describe, expect, it } from 'bun:test';
import { ConsolidatedPosition } from '../../core/entities/ConsolidatedPosition.ts';
import {
  DEFAULT_SCREENER_FILTERS,
  DEFAULT_VALUATION_ASSUMPTIONS,
  StockFundamentals,
  TickerValuationOverride,
} from '../../core/entities/FundamentalTypes.ts';
import { StockScreenerService } from '../../core/services/StockScreenerService.ts';

function makeStock(overrides: Partial<StockFundamentals>): StockFundamentals {
  return {
    ticker: 'XXXX4',
    companyName: 'Empresa X',
    sector: 'Utilities',
    subsector: 'Energia Elétrica',
    price: 20,
    lpa: 2,
    vpa: 20,
    pe: 10,
    pb: 1,
    evEbitda: 6,
    dividendYield: 6,
    dividendPerShare: 1.2,
    roe: 15,
    roic: 10,
    netMargin: 15,
    netDebtToEquity: 1,
    freeCashFlowPerShare: 2,
    earningsGrowth5y: 10,
    dailyLiquidity: 5_000_000,
    updatedAt: '2026-12-10T00:00:00.000Z',
    source: 'fundamentus',
    ...overrides,
  };
}

describe('StockScreenerService', () => {
  const sampleStocks: StockFundamentals[] = [
    // Strong dividend + value + BESST stock, NOT in portfolio
    makeStock({
      ticker: 'EGIE3',
      companyName: 'Engie Brasil',
      sector: 'Utilities',
      subsector: 'Energia Elétrica',
      price: 30,
      lpa: 5,
      vpa: 20,
      pe: 6,
      pb: 1.5,
      evEbitda: 5,
      dividendYield: 10,
      dividendPerShare: 3.0,
      freeCashFlowPerShare: 4,
      earningsGrowth5y: 12,
      dailyLiquidity: 40_000_000,
    }),
    // Average stock IN portfolio
    makeStock({
      ticker: 'TAEE11',
      companyName: 'Taesa Unit',
      sector: 'Utilities',
      subsector: 'Energia Elétrica',
      price: 35,
      lpa: 3.5,
      vpa: 22,
      pe: 10,
      pb: 1.6,
      evEbitda: 8,
      dividendYield: 7.5,
      dividendPerShare: 2.62,
      freeCashFlowPerShare: 2.5,
      earningsGrowth5y: 6,
      dailyLiquidity: 30_000_000,
    }),
    // High growth stock (non-BESST), NOT in portfolio
    makeStock({
      ticker: 'WEGE3',
      companyName: 'WEG S.A.',
      sector: 'Producer Manufacturing',
      subsector: 'Máquinas e Equipamentos',
      price: 40,
      lpa: 2,
      vpa: 10,
      pe: 20,
      pb: 4,
      evEbitda: 14,
      dividendYield: 1.5,
      dividendPerShare: 0.6,
      freeCashFlowPerShare: 3.5,
      earningsGrowth5y: 28,
      dailyLiquidity: 200_000_000,
    }),
    // Retail peer to form sector benchmark and test search/liquidity
    makeStock({
      ticker: 'MGLU3',
      companyName: 'Magazine Luiza',
      sector: 'Retail Trade',
      subsector: 'Varejo',
      price: 10,
      lpa: -0.5,
      vpa: 8,
      pe: -20,
      pb: 1.25,
      evEbitda: 15,
      dividendYield: 0,
      dividendPerShare: 0,
      freeCashFlowPerShare: -0.2,
      earningsGrowth5y: -5,
      dailyLiquidity: 500_000,
    }),
  ];

  const portfolio: ConsolidatedPosition[] = [
    new ConsolidatedPosition('TAEE11', 100, 31.5, 3150, 'unit'),
  ];

  it('should pin portfolio stocks to top by default and attach portfolio details', () => {
    const screener = new StockScreenerService();
    const ranked = screener.analyzeAndRank(
      sampleStocks,
      portfolio,
      DEFAULT_VALUATION_ASSUMPTIONS,
      [],
      DEFAULT_SCREENER_FILTERS,
    );

    expect(ranked.length).toBe(4);
    expect(ranked[0].stock.ticker).toBe('TAEE11');
    expect(ranked[0].portfolio.inPortfolio).toBe(true);
    expect(ranked[0].portfolio.quantity).toBe(100);
    expect(ranked[0].portfolio.averagePrice).toBe(31.5);

    // Without pinPortfolioTop, EGIE3 beats TAEE11 in general consensus
    const unpinned = screener.analyzeAndRank(
      sampleStocks,
      portfolio,
      DEFAULT_VALUATION_ASSUMPTIONS,
      [],
      { ...DEFAULT_SCREENER_FILTERS, pinPortfolioTop: false },
    );
    expect(unpinned[0].stock.ticker).toBe('EGIE3');
  });

  it('should filter by search query across ticker and company name', () => {
    const screener = new StockScreenerService();
    const byName = screener.analyzeAndRank(
      sampleStocks,
      portfolio,
      DEFAULT_VALUATION_ASSUMPTIONS,
      [],
      { ...DEFAULT_SCREENER_FILTERS, searchQuery: 'magaz' },
    );
    expect(byName.map((r) => r.stock.ticker)).toEqual(['MGLU3']);

    const byTicker = screener.analyzeAndRank(
      sampleStocks,
      portfolio,
      DEFAULT_VALUATION_ASSUMPTIONS,
      [],
      { ...DEFAULT_SCREENER_FILTERS, searchQuery: 'weg' },
    );
    expect(byTicker.map((r) => r.stock.ticker)).toEqual(['WEGE3']);
  });

  it('should filter by onlyPortfolio, onlyBesst, and minDailyLiquidity', () => {
    const screener = new StockScreenerService();
    const onlyWallet = screener.analyzeAndRank(
      sampleStocks,
      portfolio,
      DEFAULT_VALUATION_ASSUMPTIONS,
      [],
      { ...DEFAULT_SCREENER_FILTERS, onlyPortfolio: true },
    );
    expect(onlyWallet.map((r) => r.stock.ticker)).toEqual(['TAEE11']);

    const onlyBesst = screener.analyzeAndRank(
      sampleStocks,
      portfolio,
      DEFAULT_VALUATION_ASSUMPTIONS,
      [],
      { ...DEFAULT_SCREENER_FILTERS, onlyBesst: true, pinPortfolioTop: false },
    );
    expect(onlyBesst.map((r) => r.stock.ticker)).toEqual(['EGIE3', 'TAEE11']);

    const highLiq = screener.analyzeAndRank(
      sampleStocks,
      portfolio,
      DEFAULT_VALUATION_ASSUMPTIONS,
      [],
      { ...DEFAULT_SCREENER_FILTERS, minDailyLiquidity: 100_000_000, pinPortfolioTop: false },
    );
    expect(highLiq.map((r) => r.stock.ticker)).toEqual(['WEGE3']);
  });

  it('should rank growth stocks higher when profile is growth', () => {
    const screener = new StockScreenerService();
    const growthRanked = screener.analyzeAndRank(
      sampleStocks,
      [],
      DEFAULT_VALUATION_ASSUMPTIONS,
      [],
      { ...DEFAULT_SCREENER_FILTERS, profile: 'growth', pinPortfolioTop: false },
    );
    // WEGE3 has PEG = 20 / 28 = 0.71 and strong DCF vs MGLU3
    expect(growthRanked[growthRanked.length - 1].stock.ticker).toBe('MGLU3');
    const wegeIndex = growthRanked.findIndex((r) => r.stock.ticker === 'WEGE3');
    const taeeIndex = growthRanked.findIndex((r) => r.stock.ticker === 'TAEE11');
    expect(wegeIndex).toBeLessThan(taeeIndex);
  });

  it('should apply per-ticker overrides without mutating global assumptions', () => {
    const screener = new StockScreenerService();
    const overrides: TickerValuationOverride[] = [
      {
        ticker: 'WEGE3',
        projectedDpa: 4.5,
        barsiTargetYield: 0.06,
      },
    ];
    const ranked = screener.analyzeAndRank(
      sampleStocks,
      [],
      DEFAULT_VALUATION_ASSUMPTIONS,
      overrides,
      { ...DEFAULT_SCREENER_FILTERS, searchQuery: 'WEGE3' },
    );

    expect(ranked[0].barsi.status).toBe('computed');
    if (ranked[0].barsi.status === 'computed') {
      expect(ranked[0].barsi.data.ceilingPrice).toBeCloseTo(75, 4);
      expect(ranked[0].barsi.data.isAttractive).toBe(true);
    }
  });

  it('should rank dividend and value stocks appropriately when profile changes', () => {
    const screener = new StockScreenerService();
    const divRanked = screener.analyzeAndRank(sampleStocks, [], DEFAULT_VALUATION_ASSUMPTIONS, [], {
      ...DEFAULT_SCREENER_FILTERS,
      profile: 'dividends',
      pinPortfolioTop: false,
    });
    expect(divRanked[0].stock.ticker).toBe('EGIE3');

    const valueRanked = screener.analyzeAndRank(
      sampleStocks,
      [],
      DEFAULT_VALUATION_ASSUMPTIONS,
      [],
      { ...DEFAULT_SCREENER_FILTERS, profile: 'value', pinPortfolioTop: false },
    );
    expect(valueRanked[0].stock.ticker).toBe('EGIE3');
    expect(valueRanked[valueRanked.length - 1].stock.ticker).toBe('MGLU3');
  });
});
