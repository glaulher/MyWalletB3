import {
  BarsiResult,
  DcfResult,
  GordonResult,
  GrahamResult,
  MultipleComparison,
  PeterLynchResult,
  RelativeMultiplesResult,
  SectorBenchmark,
  StockFundamentals,
  ValuationAssumptions,
  ValuationOutcome,
} from '../entities/FundamentalTypes.ts';
import { SectorClassifier } from './SectorClassifier.ts';

function computeUpsideAndMargin(
  fairPrice: number,
  currentPrice: number,
): { upsidePercent: number; marginOfSafetyPercent: number } {
  const upsidePercent = ((fairPrice - currentPrice) / currentPrice) * 100;
  const marginOfSafetyPercent = fairPrice > 0 ? ((fairPrice - currentPrice) / fairPrice) * 100 : 0;
  return { upsidePercent, marginOfSafetyPercent };
}

function resolveEffectiveDpa(stock: StockFundamentals): number | null {
  if (
    stock.dividendPerShare !== null &&
    Number.isFinite(stock.dividendPerShare) &&
    stock.dividendPerShare > 0
  ) {
    return stock.dividendPerShare;
  }
  if (
    stock.dividendYield !== null &&
    Number.isFinite(stock.dividendYield) &&
    stock.dividendYield > 0 &&
    stock.price > 0
  ) {
    return stock.price * (stock.dividendYield / 100);
  }
  return null;
}

function computePositiveMedian(values: Array<number | null>): number | null {
  const valid = values
    .filter((v): v is number => v !== null && Number.isFinite(v) && v > 0)
    .sort((a, b) => a - b);

  if (valid.length === 0) return null;
  const mid = Math.floor(valid.length / 2);
  if (valid.length % 2 === 1) {
    return valid[mid];
  }
  return (valid[mid - 1] + valid[mid]) / 2;
}

/**
 * 1. Benjamin Graham Intrinsic Value: sqrt(22.5 * LPA * VPA).
 */
export function calculateGrahamValuation(stock: StockFundamentals): ValuationOutcome<GrahamResult> {
  if (!Number.isFinite(stock.price) || stock.price <= 0) {
    return { status: 'not_applicable', reason: 'invalid_price' };
  }
  if (stock.lpa === null || !Number.isFinite(stock.lpa) || stock.lpa <= 0) {
    return { status: 'not_applicable', reason: 'negative_or_zero_lpa' };
  }
  if (stock.vpa === null || !Number.isFinite(stock.vpa) || stock.vpa <= 0) {
    return { status: 'not_applicable', reason: 'negative_or_zero_vpa' };
  }

  const intrinsicValue = Math.sqrt(22.5 * stock.lpa * stock.vpa);
  const { upsidePercent, marginOfSafetyPercent } = computeUpsideAndMargin(
    intrinsicValue,
    stock.price,
  );

  return {
    status: 'computed',
    data: {
      intrinsicValue,
      upsidePercent,
      marginOfSafetyPercent,
      isAttractive: intrinsicValue > stock.price,
      lpa: stock.lpa,
      vpa: stock.vpa,
    },
  };
}

/**
 * 2. Barsi / Bazin Method: Ceiling Price = DPA / targetYield + BESST qualitative pillar.
 */
export function calculateBarsiValuation(
  stock: StockFundamentals,
  targetYield: number,
): ValuationOutcome<BarsiResult> {
  if (!Number.isFinite(stock.price) || stock.price <= 0) {
    return { status: 'not_applicable', reason: 'invalid_price' };
  }
  if (!Number.isFinite(targetYield) || targetYield <= 0) {
    return { status: 'not_applicable', reason: 'invalid_target_yield' };
  }

  const dpa = resolveEffectiveDpa(stock);
  if (dpa === null) {
    return { status: 'not_applicable', reason: 'no_positive_dividends' };
  }

  const ceilingPrice = dpa / targetYield;
  const { upsidePercent, marginOfSafetyPercent } = computeUpsideAndMargin(
    ceilingPrice,
    stock.price,
  );
  const besstPillar = SectorClassifier.classifyBesst(stock.sector, stock.subsector);

  return {
    status: 'computed',
    data: {
      ceilingPrice,
      dividendPerShare: dpa,
      targetYield,
      upsidePercent,
      marginOfSafetyPercent,
      besstPillar,
      isBesst: besstPillar !== null,
      isAttractive: ceilingPrice > stock.price,
    },
  };
}

/**
 * 3. Two-Stage Discounted Cash Flow (DCF / FCD) with explicit projection + Gordon terminal value.
 */
export function calculateDcfValuation(
  stock: StockFundamentals,
  assumptions: ValuationAssumptions,
): ValuationOutcome<DcfResult> {
  if (!Number.isFinite(stock.price) || stock.price <= 0) {
    return { status: 'not_applicable', reason: 'invalid_price' };
  }

  const { dcfWacc, dcfPerpetualGrowth, dcfProjectionYears, dcfUseLpaFallback } = assumptions;
  if (
    !Number.isFinite(dcfWacc) ||
    !Number.isFinite(dcfPerpetualGrowth) ||
    dcfWacc <= dcfPerpetualGrowth
  ) {
    return { status: 'not_applicable', reason: 'discount_rate_not_above_growth' };
  }

  let baseFcf: number | null = null;
  let usedLpaProxy = false;

  if (
    stock.freeCashFlowPerShare !== null &&
    Number.isFinite(stock.freeCashFlowPerShare) &&
    stock.freeCashFlowPerShare > 0
  ) {
    baseFcf = stock.freeCashFlowPerShare;
  } else if (
    dcfUseLpaFallback &&
    stock.lpa !== null &&
    Number.isFinite(stock.lpa) &&
    stock.lpa > 0
  ) {
    baseFcf = stock.lpa;
    usedLpaProxy = true;
  }

  if (baseFcf === null) {
    return { status: 'not_applicable', reason: 'missing_or_negative_fcf' };
  }

  // Cap explicit growth between 0% and 25% when using historical CAGR to prevent unrealistic compounding.
  const rawGrowth =
    stock.earningsGrowth5y !== null && Number.isFinite(stock.earningsGrowth5y)
      ? stock.earningsGrowth5y / 100
      : dcfPerpetualGrowth;
  const usedGrowthRate = Math.min(Math.max(rawGrowth, 0), 0.25);

  let presentValueExplicit = 0;
  let projectedFcf = baseFcf;

  for (let year = 1; year <= dcfProjectionYears; year++) {
    projectedFcf *= 1 + usedGrowthRate;
    presentValueExplicit += projectedFcf / Math.pow(1 + dcfWacc, year);
  }

  const terminalValue = (projectedFcf * (1 + dcfPerpetualGrowth)) / (dcfWacc - dcfPerpetualGrowth);
  const presentValueTerminal = terminalValue / Math.pow(1 + dcfWacc, dcfProjectionYears);
  const fairPrice = presentValueExplicit + presentValueTerminal;
  const { upsidePercent, marginOfSafetyPercent } = computeUpsideAndMargin(fairPrice, stock.price);

  return {
    status: 'computed',
    data: {
      fairPrice,
      upsidePercent,
      marginOfSafetyPercent,
      presentValueExplicit,
      presentValueTerminal,
      usedGrowthRate,
      usedWacc: dcfWacc,
      usedPerpetualGrowth: dcfPerpetualGrowth,
      projectionYears: dcfProjectionYears,
      usedLpaProxy,
      isAttractive: fairPrice > stock.price,
    },
  };
}

/**
 * 4. Gordon Growth Model: Fair Price = D1 / (k - g).
 */
export function calculateGordonValuation(
  stock: StockFundamentals,
  assumptions: ValuationAssumptions,
): ValuationOutcome<GordonResult> {
  if (!Number.isFinite(stock.price) || stock.price <= 0) {
    return { status: 'not_applicable', reason: 'invalid_price' };
  }

  const { gordonRequiredReturn, gordonDividendGrowth } = assumptions;
  if (
    !Number.isFinite(gordonRequiredReturn) ||
    !Number.isFinite(gordonDividendGrowth) ||
    gordonRequiredReturn <= gordonDividendGrowth
  ) {
    return { status: 'not_applicable', reason: 'discount_rate_not_above_growth' };
  }

  const d0 = resolveEffectiveDpa(stock);
  if (d0 === null) {
    return { status: 'not_applicable', reason: 'no_positive_dividends' };
  }

  const nextDividend = d0 * (1 + gordonDividendGrowth);
  const fairPrice = nextDividend / (gordonRequiredReturn - gordonDividendGrowth);
  const { upsidePercent, marginOfSafetyPercent } = computeUpsideAndMargin(fairPrice, stock.price);

  return {
    status: 'computed',
    data: {
      fairPrice,
      nextDividend,
      upsidePercent,
      marginOfSafetyPercent,
      requiredReturn: gordonRequiredReturn,
      dividendGrowth: gordonDividendGrowth,
      isAttractive: fairPrice > stock.price,
    },
  };
}

/**
 * Aggregates robust sector medians for relative multiples valuation.
 */
export function calculateSectorBenchmarks(
  stocks: StockFundamentals[],
): Map<string, SectorBenchmark> {
  const grouped = new Map<string, StockFundamentals[]>();

  for (const stock of stocks) {
    const label = SectorClassifier.normalizeSectorLabel(stock.sector, stock.subsector);
    const list = grouped.get(label) ?? [];
    list.push(stock);
    grouped.set(label, list);
  }

  const benchmarks = new Map<string, SectorBenchmark>();
  for (const [sector, group] of grouped.entries()) {
    benchmarks.set(sector, {
      sector,
      peerCount: group.length,
      medianPe: computePositiveMedian(group.map((s) => s.pe)),
      medianPb: computePositiveMedian(group.map((s) => s.pb)),
      medianEvEbitda: computePositiveMedian(group.map((s) => s.evEbitda)),
      medianDividendYield: computePositiveMedian(group.map((s) => s.dividendYield)),
    });
  }

  return benchmarks;
}

function compareLowerIsBetter(
  metric: 'pe' | 'pb' | 'evEbitda',
  stockValue: number | null,
  sectorMedian: number | null,
): MultipleComparison {
  if (
    stockValue === null ||
    sectorMedian === null ||
    !Number.isFinite(stockValue) ||
    !Number.isFinite(sectorMedian) ||
    stockValue <= 0 ||
    sectorMedian <= 0
  ) {
    return { metric, stockValue, sectorMedian, isBetterThanSector: null, discountPercent: null };
  }
  const discountPercent = ((sectorMedian - stockValue) / sectorMedian) * 100;
  return {
    metric,
    stockValue,
    sectorMedian,
    isBetterThanSector: stockValue < sectorMedian,
    discountPercent,
  };
}

function compareHigherIsBetter(
  metric: 'dividendYield',
  stockValue: number | null,
  sectorMedian: number | null,
): MultipleComparison {
  if (
    stockValue === null ||
    sectorMedian === null ||
    !Number.isFinite(stockValue) ||
    !Number.isFinite(sectorMedian) ||
    stockValue < 0 ||
    sectorMedian <= 0
  ) {
    return { metric, stockValue, sectorMedian, isBetterThanSector: null, discountPercent: null };
  }
  const discountPercent = ((stockValue - sectorMedian) / sectorMedian) * 100;
  return {
    metric,
    stockValue,
    sectorMedian,
    isBetterThanSector: stockValue > sectorMedian,
    discountPercent,
  };
}

/**
 * 5. Relative Multiples Valuation against sector median peers.
 */
export function calculateRelativeMultiples(
  stock: StockFundamentals,
  benchmark: SectorBenchmark | undefined,
): ValuationOutcome<RelativeMultiplesResult> {
  if (!benchmark || benchmark.peerCount < 2) {
    return { status: 'not_applicable', reason: 'insufficient_sector_peers' };
  }

  const comparisons: MultipleComparison[] = [
    compareLowerIsBetter('pe', stock.pe, benchmark.medianPe),
    compareLowerIsBetter('pb', stock.pb, benchmark.medianPb),
    compareLowerIsBetter('evEbitda', stock.evEbitda, benchmark.medianEvEbitda),
    compareHigherIsBetter('dividendYield', stock.dividendYield, benchmark.medianDividendYield),
  ];

  const valid = comparisons.filter((c) => c.isBetterThanSector !== null);
  if (valid.length === 0) {
    return { status: 'not_applicable', reason: 'insufficient_sector_peers' };
  }

  const favorableCount = valid.filter((c) => c.isBetterThanSector === true).length;
  const averageDiscountPercent =
    valid.reduce((acc, c) => acc + (c.discountPercent ?? 0), 0) / valid.length;

  return {
    status: 'computed',
    data: {
      sector: benchmark.sector,
      peerCount: benchmark.peerCount,
      comparisons,
      favorableCount,
      comparableCount: valid.length,
      averageDiscountPercent,
      isAttractive: favorableCount >= Math.ceil(valid.length / 2) && averageDiscountPercent > 0,
    },
  };
}

/**
 * 6. Peter Lynch PEG Ratio: PE / Annual Growth Rate (%).
 */
export function calculatePeterLynchPeg(
  stock: StockFundamentals,
): ValuationOutcome<PeterLynchResult> {
  if (stock.pe === null || !Number.isFinite(stock.pe) || stock.pe <= 0) {
    return { status: 'not_applicable', reason: 'missing_or_zero_pe' };
  }
  if (
    stock.earningsGrowth5y === null ||
    !Number.isFinite(stock.earningsGrowth5y) ||
    stock.earningsGrowth5y <= 0
  ) {
    return { status: 'not_applicable', reason: 'non_positive_growth' };
  }

  const pegRatio = stock.pe / stock.earningsGrowth5y;
  const classification = pegRatio < 1 ? 'undervalued' : pegRatio <= 1.5 ? 'fair' : 'overvalued';

  return {
    status: 'computed',
    data: {
      pegRatio,
      pe: stock.pe,
      growthRate: stock.earningsGrowth5y,
      classification,
      isAttractive: pegRatio < 1,
    },
  };
}
