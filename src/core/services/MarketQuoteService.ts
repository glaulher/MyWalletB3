import { ConsolidatedPosition } from '../entities/ConsolidatedPosition.ts';

export interface MarketQuote {
  ticker: string;
  price: number;
  changePercent: number;
  changeAmount: number;
  previousClose: number;
  updatedAt: string;
  source: 'yahoo' | 'brapi' | 'manual' | 'cache';
}

export interface PositionMarketResult {
  ticker: string;
  quantity: number;
  averagePrice: number;
  totalCost: number;
  marketPrice: number;
  marketValue: number;
  profitLoss: number;
  profitLossPercent: number;
  hasQuote: boolean;
  quote?: MarketQuote;
}

export type TauriYahooInvoker = (symbol: string) => Promise<unknown>;

export interface QuoteStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface QuoteBatchResult {
  quotes: Record<string, MarketQuote>;
  freshCount: number;
  failedTickers: string[];
}

async function defaultTauriYahooInvoker(symbol: string): Promise<unknown> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<unknown>('fetch_yahoo_chart_raw', { symbol });
}

export class MarketQuoteService {
  private static CACHE_KEY = 'mywalletb3_market_quotes';
  private static BRAPI_TOKEN_KEY = 'mywalletb3_brapi_token';

  constructor(
    private tauriInvoker: TauriYahooInvoker = defaultTauriYahooInvoker,
    private forceTauriDesktop?: boolean,
    private storage?: QuoteStorage,
  ) {}

  private resolveStorage(): QuoteStorage | null {
    if (this.storage) return this.storage;
    if (typeof localStorage !== 'undefined') return localStorage;
    return null;
  }

  /**
   * Parses Yahoo Finance chart API response (format from /v8/finance/chart/{ticker}.SA)
   */
  static parseYahooResponse(data: unknown, ticker: string): MarketQuote | null {
    try {
      const json = data as {
        chart?: {
          result?: Array<{
            meta?: {
              symbol?: string;
              regularMarketPrice?: number;
              regularMarketChangePercent?: number;
              fulldayPrice?: number;
              fulldayChangePercent?: number;
              chartPreviousClose?: number;
              previousClose?: number;
            };
          }>;
        };
      };

      const meta = json?.chart?.result?.[0]?.meta;
      if (!meta) return null;

      const price = meta.regularMarketPrice ?? meta.fulldayPrice;
      if (typeof price !== 'number' || isNaN(price) || price <= 0) {
        return null;
      }

      const previousClose =
        typeof meta.previousClose === 'number' && meta.previousClose > 0
          ? meta.previousClose
          : typeof meta.chartPreviousClose === 'number' && meta.chartPreviousClose > 0
            ? meta.chartPreviousClose
            : price;

      const changePercent =
        typeof meta.regularMarketChangePercent === 'number'
          ? meta.regularMarketChangePercent
          : typeof meta.fulldayChangePercent === 'number'
            ? meta.fulldayChangePercent
            : previousClose > 0
              ? ((price - previousClose) / previousClose) * 100
              : 0;

      const changeAmount = price - previousClose;

      return {
        ticker: ticker.toUpperCase().replace(/\.SA$/, ''),
        price,
        changePercent,
        changeAmount,
        previousClose,
        updatedAt: new Date().toISOString(),
        source: 'yahoo',
      };
    } catch {
      return null;
    }
  }

  /**
   * Parses Brapi API response (format from /api/quote/{ticker})
   */
  static parseBrapiResponse(data: unknown, ticker: string): MarketQuote | null {
    try {
      const json = data as {
        results?: Array<{
          symbol?: string;
          regularMarketPrice?: number;
          regularMarketChangePercent?: number;
          regularMarketPreviousClose?: number;
        }>;
      };

      const result = json?.results?.[0];
      if (!result) return null;

      const price = result.regularMarketPrice;
      if (typeof price !== 'number' || isNaN(price) || price <= 0) {
        return null;
      }

      const previousClose =
        typeof result.regularMarketPreviousClose === 'number' &&
        result.regularMarketPreviousClose > 0
          ? result.regularMarketPreviousClose
          : price;

      const changePercent =
        typeof result.regularMarketChangePercent === 'number'
          ? result.regularMarketChangePercent
          : previousClose > 0
            ? ((price - previousClose) / previousClose) * 100
            : 0;

      const changeAmount = price - previousClose;

      return {
        ticker: ticker.toUpperCase().replace(/\.SA$/, ''),
        price,
        changePercent,
        changeAmount,
        previousClose,
        updatedAt: new Date().toISOString(),
        source: 'brapi',
      };
    } catch {
      return null;
    }
  }

  private isDesktopRuntime(): boolean {
    return (
      this.forceTauriDesktop ??
      (typeof window !== 'undefined' &&
        (window.location.protocol === 'tauri:' ||
          window.location.hostname === 'tauri.localhost' ||
          '__TAURI_INTERNALS__' in window))
    );
  }

  private async fetchFromEndpoint(
    url: string,
    cleanTicker: string,
    fetchFn: typeof fetch,
  ): Promise<MarketQuote | null> {
    try {
      const response = await fetchFn(url, {
        method: 'GET',
        headers: { Accept: 'application/json' },
      });
      if (!response.ok) return null;

      const data = await response.json();
      return url.includes('brapi.dev')
        ? MarketQuoteService.parseBrapiResponse(data, cleanTicker)
        : MarketQuoteService.parseYahooResponse(data, cleanTicker);
    } catch {
      return null;
    }
  }

  private async fetchSingleLiveQuote(
    cleanTicker: string,
    fetchFn: typeof fetch,
  ): Promise<MarketQuote | null> {
    const b3Symbol = `${cleanTicker}.SA`;
    const endpoints: string[] = [];

    if (this.isDesktopRuntime()) {
      try {
        const data = await this.tauriInvoker(b3Symbol);
        const parsed = MarketQuoteService.parseYahooResponse(data, cleanTicker);
        if (parsed) return parsed;
      } catch {
        // Fall through to optional Brapi mirror if configured
      }
    } else {
      endpoints.push(
        `/api/yahoo1/v8/finance/chart/${b3Symbol}?interval=1d&range=1d`,
        `/api/yahoo2/v8/finance/chart/${b3Symbol}?interval=1d&range=1d`,
        `https://query1.finance.yahoo.com/v8/finance/chart/${b3Symbol}?interval=1d&range=1d`,
        `https://query2.finance.yahoo.com/v8/finance/chart/${b3Symbol}?interval=1d&range=1d`,
      );
    }

    const brapiToken = this.getBrapiToken();
    if (brapiToken) {
      endpoints.push(`https://brapi.dev/api/quote/${cleanTicker}?token=${brapiToken}`);
    }

    for (const url of endpoints) {
      const parsed = await this.fetchFromEndpoint(url, cleanTicker, fetchFn);
      if (parsed) return parsed;
    }

    return null;
  }

  /**
   * Fetches updated quote for a single asset, with multi-mirror failover
   */
  async fetchQuote(
    ticker: string,
    fetchFn: typeof fetch = typeof window !== 'undefined' ? window.fetch.bind(window) : fetch,
  ): Promise<MarketQuote | null> {
    const cleanTicker = ticker.toUpperCase().trim().replace(/\.SA$/, '');
    const live = await this.fetchSingleLiveQuote(cleanTicker, fetchFn);
    if (live) return live;

    // If network failed, fall back to cached quote without mutating storage
    const cached = this.getCachedQuote(cleanTicker);
    return cached ? { ...cached, source: 'cache' } : null;
  }

  /**
   * Fetches quotes for an array of tickers with batch reporting and safe cache updates
   */
  async fetchQuotesDetailed(
    tickers: string[],
    concurrency = 5,
    fetchFn: typeof fetch = typeof window !== 'undefined' ? window.fetch.bind(window) : fetch,
  ): Promise<QuoteBatchResult> {
    const quotes: Record<string, MarketQuote> = {};
    const freshQuotes: Record<string, MarketQuote> = {};
    const failedTickers: string[] = [];
    const uniqueTickers = Array.from(
      new Set(tickers.map((t) => t.toUpperCase().trim().replace(/\.SA$/, ''))),
    ).filter(Boolean);

    for (let i = 0; i < uniqueTickers.length; i += concurrency) {
      const slice = uniqueTickers.slice(i, i + concurrency);
      await Promise.allSettled(
        slice.map(async (ticker) => {
          const live = await this.fetchSingleLiveQuote(ticker, fetchFn);
          if (live) {
            freshQuotes[ticker] = live;
            quotes[ticker] = live;
            return;
          }

          failedTickers.push(ticker);
          const cached = this.getCachedQuote(ticker);
          if (cached) {
            quotes[ticker] = { ...cached, source: 'cache' };
          }
        }),
      );
    }

    if (Object.keys(freshQuotes).length > 0) {
      this.saveQuotesToCache(freshQuotes);
    }

    return {
      quotes,
      freshCount: Object.keys(freshQuotes).length,
      failedTickers,
    };
  }

  /**
   * Fetches quotes for an array of tickers with concurrency control
   */
  async fetchQuotes(
    tickers: string[],
    concurrency = 5,
    fetchFn: typeof fetch = typeof window !== 'undefined' ? window.fetch.bind(window) : fetch,
  ): Promise<Record<string, MarketQuote>> {
    const result = await this.fetchQuotesDetailed(tickers, concurrency, fetchFn);
    return result.quotes;
  }

  /**
   * Calculates market value, gain/loss, and percentages for a consolidated position
   */
  static calculatePositionResult(
    pos: ConsolidatedPosition,
    quote?: MarketQuote,
  ): PositionMarketResult {
    if (!quote || quote.price <= 0) {
      return {
        ticker: pos.ticker,
        quantity: pos.quantity,
        averagePrice: pos.averagePrice,
        totalCost: pos.totalCost,
        marketPrice: pos.averagePrice,
        marketValue: pos.totalCost,
        profitLoss: 0,
        profitLossPercent: 0,
        hasQuote: false,
      };
    }

    const marketPrice = quote.price;
    const marketValue = pos.quantity * marketPrice;
    const profitLoss = marketValue - pos.totalCost;
    const profitLossPercent = pos.totalCost > 0 ? (profitLoss / pos.totalCost) * 100 : 0;

    return {
      ticker: pos.ticker,
      quantity: pos.quantity,
      averagePrice: pos.averagePrice,
      totalCost: pos.totalCost,
      marketPrice,
      marketValue,
      profitLoss,
      profitLossPercent,
      hasQuote: true,
      quote,
    };
  }

  /**
   * Local storage cache management
   */
  saveQuotesToCache(newQuotes: Record<string, MarketQuote>): void {
    const store = this.resolveStorage();
    if (!store) return;
    try {
      const existing = this.getCachedQuotes();
      const merged = { ...existing, ...newQuotes };
      store.setItem(MarketQuoteService.CACHE_KEY, JSON.stringify(merged));
    } catch {
      // Ignored if storage full or restricted
    }
  }

  getCachedQuotes(): Record<string, MarketQuote> {
    const store = this.resolveStorage();
    if (!store) return {};
    try {
      const raw = store.getItem(MarketQuoteService.CACHE_KEY);
      if (!raw) return {};
      return JSON.parse(raw) as Record<string, MarketQuote>;
    } catch {
      return {};
    }
  }

  getCachedQuote(ticker: string): MarketQuote | null {
    const quotes = this.getCachedQuotes();
    return quotes[ticker.toUpperCase()] || null;
  }

  saveManualQuote(ticker: string, price: number): MarketQuote {
    const cleanTicker = ticker.toUpperCase().trim();
    const existing = this.getCachedQuote(cleanTicker);
    const previousClose = existing?.price ?? price;
    const quote: MarketQuote = {
      ticker: cleanTicker,
      price,
      changePercent: previousClose > 0 ? ((price - previousClose) / previousClose) * 100 : 0,
      changeAmount: price - previousClose,
      previousClose,
      updatedAt: new Date().toISOString(),
      source: 'manual',
    };

    this.saveQuotesToCache({ [cleanTicker]: quote });
    return quote;
  }

  saveBrapiToken(token: string): void {
    const store = this.resolveStorage();
    if (!store) return;
    store.setItem(MarketQuoteService.BRAPI_TOKEN_KEY, token.trim());
  }

  getBrapiToken(): string | null {
    const store = this.resolveStorage();
    if (store) {
      const stored = store.getItem(MarketQuoteService.BRAPI_TOKEN_KEY);
      if (stored) return stored;
    }
    try {
      // Fallback to optional env var during local development if configured
      return (import.meta as any).env?.VITE_BRAPI_TOKEN || null;
    } catch {
      return null;
    }
  }
}
