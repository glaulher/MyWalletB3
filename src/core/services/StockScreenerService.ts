import { ConsolidatedPosition } from '../entities/ConsolidatedPosition.ts';
import {
  InvestmentProfile,
  PortfolioMatch,
  RankedStockAnalysis,
  ScreenerFilterOptions,
  StockFundamentals,
  TickerValuationOverride,
  ValuationAssumptions,
  ValuationOutcome,
} from '../entities/FundamentalTypes.ts';
import { SectorClassifier } from './SectorClassifier.ts';
import {
  calculateBarsiValuation,
  calculateDcfValuation,
  calculateGordonValuation,
  calculateGrahamValuation,
  calculatePeterLynchPeg,
  calculateRelativeMultiples,
  calculateSectorBenchmarks,
} from './ValuationModels.ts';

function clampUpside(value: number): number {
  return Math.max(-100, Math.min(300, value));
}

function getUpsideFromOutcome<T extends { upsidePercent: number }>(
  outcome: ValuationOutcome<T>,
): number | null {
  return outcome.status === 'computed' ? outcome.data.upsidePercent : null;
}

export class StockScreenerService {
  /**
   * Evaluates all stocks with the 6 fundamental models, cross-references user portfolio,
   * filters by criteria, and ranks according to the chosen investment profile.
   */
  analyzeAndRank(
    stocks: StockFundamentals[],
    portfolioPositions: ConsolidatedPosition[],
    globalAssumptions: ValuationAssumptions,
    overrides: TickerValuationOverride[],
    filters: ScreenerFilterOptions,
  ): RankedStockAnalysis[] {
    const portfolioMap = this.buildPortfolioMap(portfolioPositions);
    const overrideMap = new Map(overrides.map((o) => [o.ticker.toUpperCase().trim(), o]));

    // Apply per-ticker stock overrides before computing sector medians so benchmarks stay consistent.
    const adjustedStocks = stocks.map((stock) => {
      const override = overrideMap.get(stock.ticker.toUpperCase().trim());
      return this.applyStockOverride(stock, override);
    });

    const sectorBenchmarks = calculateSectorBenchmarks(adjustedStocks);

    const analyses: RankedStockAnalysis[] = adjustedStocks.map((stock) => {
      const ticker = stock.ticker.toUpperCase().trim();
      const override = overrideMap.get(ticker);
      const effectiveAssumptions = this.mergeAssumptions(globalAssumptions, override);
      const sectorLabel = SectorClassifier.normalizeSectorLabel(stock.sector, stock.subsector);
      const besstPillar = SectorClassifier.classifyBesst(stock.sector, stock.subsector);

      const graham = calculateGrahamValuation(stock);
      const barsi = calculateBarsiValuation(stock, effectiveAssumptions.barsiTargetYield);
      const dcf = calculateDcfValuation(stock, effectiveAssumptions);
      const gordon = calculateGordonValuation(stock, effectiveAssumptions);
      const relativeMultiples = calculateRelativeMultiples(
        stock,
        sectorBenchmarks.get(sectorLabel),
      );
      const peterLynch = calculatePeterLynchPeg(stock);

      const outcomes: ValuationOutcome<{ isAttractive: boolean }>[] = [
        graham,
        barsi,
        dcf,
        gordon,
        relativeMultiples,
        peterLynch,
      ];

      const applicableModelsCount = outcomes.filter((o) => o.status === 'computed').length;
      const attractiveModelsCount = outcomes.filter(
        (o) => o.status === 'computed' && o.data.isAttractive,
      ).length;

      const upsides = [
        getUpsideFromOutcome(graham),
        getUpsideFromOutcome(barsi),
        getUpsideFromOutcome(dcf),
        getUpsideFromOutcome(gordon),
        relativeMultiples.status === 'computed'
          ? relativeMultiples.data.averageDiscountPercent
          : null,
        peterLynch.status === 'computed' ? (1 - peterLynch.data.pegRatio) * 100 : null,
      ].filter((v): v is number => v !== null && Number.isFinite(v));

      const averageUpsidePercent =
        upsides.length > 0 ? upsides.reduce((a, b) => a + b, 0) / upsides.length : null;

      const portfolio = portfolioMap.get(ticker) ?? {
        inPortfolio: false,
        quantity: 0,
        averagePrice: 0,
        totalCost: 0,
      };

      const analysis: RankedStockAnalysis = {
        stock,
        effectiveAssumptions,
        effectiveOverrides: override,
        besstPillar,
        isBesst: besstPillar !== null,
        portfolio,
        graham,
        barsi,
        dcf,
        gordon,
        relativeMultiples,
        peterLynch,
        applicableModelsCount,
        attractiveModelsCount,
        averageUpsidePercent,
        profileScore: 0,
      };

      analysis.profileScore = this.computeProfileScore(filters.profile, analysis);
      return analysis;
    });

    return analyses
      .filter((item) => this.matchesFilters(item, filters))
      .sort((a, b) => this.compareAnalyses(a, b, filters.pinPortfolioTop));
  }

  private buildPortfolioMap(positions: ConsolidatedPosition[]): Map<string, PortfolioMatch> {
    const map = new Map<string, PortfolioMatch>();
    for (const pos of positions) {
      if (pos.quantity <= 0) continue;
      map.set(pos.ticker.toUpperCase().trim(), {
        inPortfolio: true,
        quantity: pos.quantity,
        averagePrice: pos.averagePrice,
        totalCost: pos.totalCost,
      });
    }
    return map;
  }

  private applyStockOverride(
    stock: StockFundamentals,
    override?: TickerValuationOverride,
  ): StockFundamentals {
    if (!override) return stock;
    return {
      ...stock,
      dividendPerShare:
        override.projectedDpa !== undefined ? override.projectedDpa : stock.dividendPerShare,
      freeCashFlowPerShare:
        override.freeCashFlowPerShare !== undefined
          ? override.freeCashFlowPerShare
          : stock.freeCashFlowPerShare,
      earningsGrowth5y:
        override.earningsGrowth5y !== undefined
          ? override.earningsGrowth5y
          : stock.earningsGrowth5y,
    };
  }

  private mergeAssumptions(
    base: ValuationAssumptions,
    override?: TickerValuationOverride,
  ): ValuationAssumptions {
    if (!override) return base;
    return {
      barsiTargetYield: override.barsiTargetYield ?? base.barsiTargetYield,
      dcfProjectionYears: override.dcfProjectionYears ?? base.dcfProjectionYears,
      dcfWacc: override.dcfWacc ?? base.dcfWacc,
      dcfPerpetualGrowth: override.dcfPerpetualGrowth ?? base.dcfPerpetualGrowth,
      dcfUseLpaFallback: base.dcfUseLpaFallback,
      gordonRequiredReturn: override.gordonRequiredReturn ?? base.gordonRequiredReturn,
      gordonDividendGrowth: override.gordonDividendGrowth ?? base.gordonDividendGrowth,
    };
  }

  private computeProfileScore(profile: InvestmentProfile, analysis: RankedStockAnalysis): number {
    switch (profile) {
      case 'dividends':
        return this.scoreDividendsProfile(analysis);
      case 'value':
        return this.scoreValueProfile(analysis);
      case 'growth':
        return this.scoreGrowthProfile(analysis);
      case 'all':
      default: {
        const avg =
          analysis.averageUpsidePercent !== null
            ? clampUpside(analysis.averageUpsidePercent)
            : -100;
        return analysis.attractiveModelsCount * 1000 + analysis.applicableModelsCount * 10 + avg;
      }
    }
  }

  private scoreDividendsProfile(analysis: RankedStockAnalysis): number {
    const barsi = this.extractOutcomeMetric(
      analysis.barsi,
      (d) => d.isAttractive,
      (d) => clampUpside(d.upsidePercent),
      -50,
    );
    const gordon = this.extractOutcomeMetric(
      analysis.gordon,
      (d) => d.isAttractive,
      (d) => clampUpside(d.upsidePercent),
      -50,
    );
    const besstBonus = analysis.isBesst ? 0.5 : 0;
    return (barsi.hit + gordon.hit + besstBonus) * 1000 + (barsi.metric + gordon.metric) / 2;
  }

  private scoreValueProfile(analysis: RankedStockAnalysis): number {
    const graham = this.extractOutcomeMetric(
      analysis.graham,
      (d) => d.isAttractive,
      (d) => clampUpside(d.upsidePercent),
      -50,
    );
    const mult = this.extractOutcomeMetric(
      analysis.relativeMultiples,
      (d) => d.isAttractive,
      (d) => clampUpside(d.averageDiscountPercent),
      -50,
    );
    return (graham.hit + mult.hit) * 1000 + (graham.metric + mult.metric) / 2;
  }

  private scoreGrowthProfile(analysis: RankedStockAnalysis): number {
    const peg = this.extractOutcomeMetric(
      analysis.peterLynch,
      (d) => d.isAttractive,
      (d) => clampUpside((1 - d.pegRatio) * 100),
      -100,
    );
    const dcf = this.extractOutcomeMetric(
      analysis.dcf,
      (d) => d.isAttractive,
      (d) => clampUpside(d.upsidePercent),
      -100,
    );
    return (peg.hit + dcf.hit) * 1000 + (peg.metric + dcf.metric) / 2;
  }

  private extractOutcomeMetric<T>(
    outcome: RankedStockAnalysis['graham'] extends infer _
      ? { status: 'computed'; data: T } | { status: 'not_applicable' }
      : never,
    isHit: (data: T) => boolean,
    getMetric: (data: T) => number,
    fallback: number,
  ): { hit: number; metric: number } {
    if (outcome.status !== 'computed') {
      return { hit: 0, metric: fallback };
    }
    return {
      hit: isHit(outcome.data) ? 1 : 0,
      metric: getMetric(outcome.data),
    };
  }

  private matchesFilters(item: RankedStockAnalysis, filters: ScreenerFilterOptions): boolean {
    if (filters.onlyPortfolio && !item.portfolio.inPortfolio) {
      return false;
    }
    if (filters.onlyBesst && !item.isBesst) {
      return false;
    }
    if (filters.sector && filters.sector !== 'all') {
      const itemSector = SectorClassifier.normalizeSectorLabel(
        item.stock.sector,
        item.stock.subsector,
      );
      if (itemSector !== filters.sector) {
        return false;
      }
    }
    if (filters.minDailyLiquidity > 0) {
      const liq = item.stock.dailyLiquidity ?? 0;
      if (liq < filters.minDailyLiquidity) {
        return false;
      }
    }
    if (
      filters.minAttractiveModels > 0 &&
      item.attractiveModelsCount < filters.minAttractiveModels
    ) {
      return false;
    }
    const q = filters.searchQuery.trim().toLowerCase();
    if (q) {
      const haystack =
        `${item.stock.ticker} ${item.stock.companyName} ${item.stock.sector} ${item.stock.subsector}`.toLowerCase();
      if (!haystack.includes(q)) {
        return false;
      }
    }
    return true;
  }

  private compareAnalyses(
    a: RankedStockAnalysis,
    b: RankedStockAnalysis,
    pinPortfolioTop: boolean,
  ): number {
    if (pinPortfolioTop && a.portfolio.inPortfolio !== b.portfolio.inPortfolio) {
      return a.portfolio.inPortfolio ? -1 : 1;
    }
    if (b.profileScore !== a.profileScore) {
      return b.profileScore - a.profileScore;
    }
    return a.stock.ticker.localeCompare(b.stock.ticker);
  }
}
