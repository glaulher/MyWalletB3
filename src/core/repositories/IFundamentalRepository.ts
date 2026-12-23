import {
  DEFAULT_VALUATION_ASSUMPTIONS,
  StockFundamentals,
  TickerValuationOverride,
  ValuationAssumptions,
} from '../entities/FundamentalTypes.ts';

export interface FundamentalSnapshot {
  stocks: StockFundamentals[];
  updatedAt: string | null;
}

export interface IFundamentalRepository {
  getStocks(): Promise<StockFundamentals[]>;
  saveStocks(stocks: StockFundamentals[]): Promise<void>;
  getLastUpdatedAt(): Promise<string | null>;
  getGlobalAssumptions(): Promise<ValuationAssumptions>;
  saveGlobalAssumptions(assumptions: ValuationAssumptions): Promise<void>;
  getTickerOverrides(): Promise<TickerValuationOverride[]>;
  saveTickerOverride(override: TickerValuationOverride): Promise<void>;
  removeTickerOverride(ticker: string): Promise<void>;
  clearAll(): Promise<void>;
}

export { DEFAULT_VALUATION_ASSUMPTIONS };
