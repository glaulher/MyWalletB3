import {
  DEFAULT_VALUATION_ASSUMPTIONS,
  StockFundamentals,
  TickerValuationOverride,
  ValuationAssumptions,
} from '../../core/entities/FundamentalTypes.ts';
import { IFundamentalRepository } from '../../core/repositories/IFundamentalRepository.ts';
import { AppDatabase, IDatabaseAdapter } from '../database/DatabaseAdapter.ts';

const GLOBAL_ASSUMPTIONS_KEY = 'global_valuation_assumptions';
const TICKER_OVERRIDES_KEY = 'ticker_valuation_overrides';

export class PersistentFundamentalRepository implements IFundamentalRepository {
  private db: IDatabaseAdapter;
  private initialized = false;
  private cachedStocks: StockFundamentals[] | null = null;

  constructor(db?: IDatabaseAdapter) {
    this.db = db || new AppDatabase();
  }

  private async ensureInit(): Promise<void> {
    if (!this.initialized) {
      await this.db.init();
      this.initialized = true;
    }
  }

  async getStocks(): Promise<StockFundamentals[]> {
    if (this.cachedStocks !== null) {
      return [...this.cachedStocks];
    }
    await this.ensureInit();
    const rows = await this.db.getStockFundamentals();
    const parsed: StockFundamentals[] = [];
    for (const row of rows) {
      try {
        const item = JSON.parse(row.payload) as StockFundamentals;
        if (item && typeof item.ticker === 'string') {
          parsed.push(item);
        }
      } catch {
        // Ignore corrupted row
      }
    }
    this.cachedStocks = parsed;
    return [...parsed];
  }

  async saveStocks(stocks: StockFundamentals[]): Promise<void> {
    await this.ensureInit();
    const serialized = stocks.map((stock) => ({
      ticker: stock.ticker.toUpperCase().trim(),
      payload: JSON.stringify(stock),
      updatedAt: stock.updatedAt,
    }));
    await this.db.saveStockFundamentals(serialized);
    this.cachedStocks = [...stocks];
  }

  async getLastUpdatedAt(): Promise<string | null> {
    const stocks = await this.getStocks();
    if (stocks.length === 0) return null;
    return stocks[0].updatedAt ?? null;
  }

  async getGlobalAssumptions(): Promise<ValuationAssumptions> {
    await this.ensureInit();
    const raw = await this.db.getValuationSetting(GLOBAL_ASSUMPTIONS_KEY);
    if (!raw) return { ...DEFAULT_VALUATION_ASSUMPTIONS };
    try {
      const parsed = JSON.parse(raw) as Partial<ValuationAssumptions>;
      return {
        ...DEFAULT_VALUATION_ASSUMPTIONS,
        ...parsed,
      };
    } catch {
      return { ...DEFAULT_VALUATION_ASSUMPTIONS };
    }
  }

  async saveGlobalAssumptions(assumptions: ValuationAssumptions): Promise<void> {
    await this.ensureInit();
    await this.db.saveValuationSetting(GLOBAL_ASSUMPTIONS_KEY, JSON.stringify(assumptions));
  }

  async getTickerOverrides(): Promise<TickerValuationOverride[]> {
    await this.ensureInit();
    const raw = await this.db.getValuationSetting(TICKER_OVERRIDES_KEY);
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw) as TickerValuationOverride[];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  async saveTickerOverride(override: TickerValuationOverride): Promise<void> {
    const current = await this.getTickerOverrides();
    const ticker = override.ticker.toUpperCase().trim();
    const filtered = current.filter((item) => item.ticker.toUpperCase().trim() !== ticker);
    filtered.push({ ...override, ticker });
    await this.db.saveValuationSetting(TICKER_OVERRIDES_KEY, JSON.stringify(filtered));
  }

  async removeTickerOverride(ticker: string): Promise<void> {
    const current = await this.getTickerOverrides();
    const normalized = ticker.toUpperCase().trim();
    const filtered = current.filter((item) => item.ticker.toUpperCase().trim() !== normalized);
    await this.db.saveValuationSetting(TICKER_OVERRIDES_KEY, JSON.stringify(filtered));
  }

  async clearAll(): Promise<void> {
    await this.ensureInit();
    this.cachedStocks = null;
    await this.db.saveStockFundamentals([]);
    await this.db.saveValuationSetting(
      GLOBAL_ASSUMPTIONS_KEY,
      JSON.stringify(DEFAULT_VALUATION_ASSUMPTIONS),
    );
    await this.db.saveValuationSetting(TICKER_OVERRIDES_KEY, JSON.stringify([]));
  }
}
