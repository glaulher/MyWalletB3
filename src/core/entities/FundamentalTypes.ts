export type BesstPillar = 'banks' | 'energy' | 'sanitation' | 'insurance' | 'telecom';

export type InvestmentProfile = 'all' | 'dividends' | 'value' | 'growth';

export type FundamentalDataSource = 'fundamentus' | 'brapi' | 'csv' | 'manual';

export type ValuationExclusionReason =
  | 'invalid_price'
  | 'negative_or_zero_lpa'
  | 'negative_or_zero_vpa'
  | 'no_positive_dividends'
  | 'invalid_target_yield'
  | 'discount_rate_not_above_growth'
  | 'missing_or_negative_fcf'
  | 'missing_or_zero_pe'
  | 'non_positive_growth'
  | 'insufficient_sector_peers';

export type ValuationOutcome<T> =
  { status: 'computed'; data: T } | { status: 'not_applicable'; reason: ValuationExclusionReason };

export interface StockFundamentals {
  ticker: string;
  companyName: string;
  sector: string;
  subsector: string;
  price: number;
  lpa: number | null;
  vpa: number | null;
  pe: number | null;
  pb: number | null;
  evEbitda: number | null;
  dividendYield: number | null;
  dividendPerShare: number | null;
  roe: number | null;
  roic: number | null;
  netMargin: number | null;
  netDebtToEquity: number | null;
  freeCashFlowPerShare: number | null;
  earningsGrowth5y: number | null;
  dailyLiquidity: number | null;
  updatedAt: string;
  source: FundamentalDataSource;
}

export interface ValuationAssumptions {
  barsiTargetYield: number;
  dcfProjectionYears: 5 | 10;
  dcfWacc: number;
  dcfPerpetualGrowth: number;
  dcfUseLpaFallback: boolean;
  gordonRequiredReturn: number;
  gordonDividendGrowth: number;
}

export const DEFAULT_VALUATION_ASSUMPTIONS: ValuationAssumptions = {
  barsiTargetYield: 0.06,
  dcfProjectionYears: 5,
  dcfWacc: 0.12,
  dcfPerpetualGrowth: 0.03,
  dcfUseLpaFallback: false,
  gordonRequiredReturn: 0.12,
  gordonDividendGrowth: 0.04,
};

export interface TickerValuationOverride {
  ticker: string;
  projectedDpa?: number | null;
  freeCashFlowPerShare?: number | null;
  earningsGrowth5y?: number | null;
  barsiTargetYield?: number | null;
  dcfProjectionYears?: 5 | 10;
  dcfWacc?: number | null;
  dcfPerpetualGrowth?: number | null;
  gordonRequiredReturn?: number | null;
  gordonDividendGrowth?: number | null;
}

export interface GrahamResult {
  intrinsicValue: number;
  upsidePercent: number;
  marginOfSafetyPercent: number;
  isAttractive: boolean;
  lpa: number;
  vpa: number;
}

export interface BarsiResult {
  ceilingPrice: number;
  dividendPerShare: number;
  targetYield: number;
  upsidePercent: number;
  marginOfSafetyPercent: number;
  besstPillar: BesstPillar | null;
  isBesst: boolean;
  isAttractive: boolean;
}

export interface DcfResult {
  fairPrice: number;
  upsidePercent: number;
  marginOfSafetyPercent: number;
  presentValueExplicit: number;
  presentValueTerminal: number;
  usedGrowthRate: number;
  usedWacc: number;
  usedPerpetualGrowth: number;
  projectionYears: 5 | 10;
  usedLpaProxy: boolean;
  isAttractive: boolean;
}

export interface GordonResult {
  fairPrice: number;
  nextDividend: number;
  upsidePercent: number;
  marginOfSafetyPercent: number;
  requiredReturn: number;
  dividendGrowth: number;
  isAttractive: boolean;
}

export interface SectorBenchmark {
  sector: string;
  peerCount: number;
  medianPe: number | null;
  medianPb: number | null;
  medianEvEbitda: number | null;
  medianDividendYield: number | null;
}

export interface MultipleComparison {
  metric: 'pe' | 'pb' | 'evEbitda' | 'dividendYield';
  stockValue: number | null;
  sectorMedian: number | null;
  isBetterThanSector: boolean | null;
  discountPercent: number | null;
}

export interface RelativeMultiplesResult {
  sector: string;
  peerCount: number;
  comparisons: MultipleComparison[];
  favorableCount: number;
  comparableCount: number;
  averageDiscountPercent: number;
  isAttractive: boolean;
}

export interface PeterLynchResult {
  pegRatio: number;
  pe: number;
  growthRate: number;
  classification: 'undervalued' | 'fair' | 'overvalued';
  isAttractive: boolean;
}

export interface PortfolioMatch {
  inPortfolio: boolean;
  quantity: number;
  averagePrice: number;
  totalCost: number;
}

export interface RankedStockAnalysis {
  stock: StockFundamentals;
  effectiveAssumptions: ValuationAssumptions;
  effectiveOverrides?: TickerValuationOverride;
  besstPillar: BesstPillar | null;
  isBesst: boolean;
  portfolio: PortfolioMatch;
  graham: ValuationOutcome<GrahamResult>;
  barsi: ValuationOutcome<BarsiResult>;
  dcf: ValuationOutcome<DcfResult>;
  gordon: ValuationOutcome<GordonResult>;
  relativeMultiples: ValuationOutcome<RelativeMultiplesResult>;
  peterLynch: ValuationOutcome<PeterLynchResult>;
  applicableModelsCount: number;
  attractiveModelsCount: number;
  averageUpsidePercent: number | null;
  profileScore: number;
}

export interface ScreenerFilterOptions {
  profile: InvestmentProfile;
  searchQuery: string;
  pinPortfolioTop: boolean;
  onlyPortfolio: boolean;
  onlyBesst: boolean;
  sector: string;
  minDailyLiquidity: number;
  minAttractiveModels: number;
}

export const DEFAULT_SCREENER_FILTERS: ScreenerFilterOptions = {
  profile: 'all',
  searchQuery: '',
  pinPortfolioTop: true,
  onlyPortfolio: false,
  onlyBesst: false,
  sector: 'all',
  minDailyLiquidity: 0,
  minAttractiveModels: 0,
};
