import {
  DEFAULT_VALUATION_ASSUMPTIONS,
  StockFundamentals,
  TickerValuationOverride,
  ValuationAssumptions,
} from '../../core/entities/FundamentalTypes.ts';
import { IFundamentalRepository } from '../../core/repositories/IFundamentalRepository.ts';

export class InMemoryFundamentalRepository implements IFundamentalRepository {
  private stocks: StockFundamentals[] = [];
  private globalAssumptions: ValuationAssumptions = { ...DEFAULT_VALUATION_ASSUMPTIONS };
  private overrides = new Map<string, TickerValuationOverride>();

  async getStocks(): Promise<StockFundamentals[]> {
    return [...this.stocks];
  }

  async saveStocks(stocks: StockFundamentals[]): Promise<void> {
    this.stocks = [...stocks];
  }

  async getLastUpdatedAt(): Promise<string | null> {
    if (this.stocks.length === 0) return null;
    return this.stocks[0].updatedAt ?? null;
  }

  async getGlobalAssumptions(): Promise<ValuationAssumptions> {
    return { ...this.globalAssumptions };
  }

  async saveGlobalAssumptions(assumptions: ValuationAssumptions): Promise<void> {
    this.globalAssumptions = { ...assumptions };
  }

  async getTickerOverrides(): Promise<TickerValuationOverride[]> {
    return Array.from(this.overrides.values());
  }

  async saveTickerOverride(override: TickerValuationOverride): Promise<void> {
    const key = override.ticker.toUpperCase().trim();
    this.overrides.set(key, { ...override, ticker: key });
  }

  async removeTickerOverride(ticker: string): Promise<void> {
    this.overrides.delete(ticker.toUpperCase().trim());
  }

  async clearAll(): Promise<void> {
    this.stocks = [];
    this.globalAssumptions = { ...DEFAULT_VALUATION_ASSUMPTIONS };
    this.overrides.clear();
  }
}
