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
      case 'dividends': {
        const barsiHits =
          analysis.barsi.status === 'computed' && analysis.barsi.data.isAttractive ? 1 : 0;
        const gordonHits =
          analysis.gordon.status === 'computed' && analysis.gordon.data.isAttractive ? 1 : 0;
        const besstBonus = analysis.isBesst ? 0.5 : 0;
        const barsiUpside =
          analysis.barsi.status === 'computed'
            ? clampUpside(analysis.barsi.data.upsidePercent)
            : -50;
        const gordonUpside =
          analysis.gordon.status === 'computed'
            ? clampUpside(analysis.gordon.data.upsidePercent)
            : -50;
        return (barsiHits + gordonHits + besstBonus) * 1000 + (barsiUpside + gordonUpside) / 2;
      }

      case 'value': {
        const grahamHits =
          analysis.graham.status === 'computed' && analysis.graham.data.isAttractive ? 1 : 0;
        const multHits =
          analysis.relativeMultiples.status === 'computed' &&
          analysis.relativeMultiples.data.isAttractive
            ? 1
            : 0;
        const grahamUpside =
          analysis.graham.status === 'computed'
            ? clampUpside(analysis.graham.data.upsidePercent)
            : -50;
        const multDiscount =
          analysis.relativeMultiples.status === 'computed'
            ? clampUpside(analysis.relativeMultiples.data.averageDiscountPercent)
            : -50;
        return (grahamHits + multHits) * 1000 + (grahamUpside + multDiscount) / 2;
      }

      case 'growth': {
        const pegHits =
          analysis.peterLynch.status === 'computed' && analysis.peterLynch.data.isAttractive
            ? 1
            : 0;
        const dcfHits =
          analysis.dcf.status === 'computed' && analysis.dcf.data.isAttractive ? 1 : 0;
        const pegScore =
          analysis.peterLynch.status === 'computed'
            ? clampUpside((1 - analysis.peterLynch.data.pegRatio) * 100)
            : -100;
        const dcfUpside =
          analysis.dcf.status === 'computed' ? clampUpside(analysis.dcf.data.upsidePercent) : -100;
        return (pegHits + dcfHits) * 1000 + (pegScore + dcfUpside) / 2;
      }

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
