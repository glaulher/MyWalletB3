import { StockFundamentals } from '../entities/FundamentalTypes.ts';
import { IFundamentalRepository } from '../repositories/IFundamentalRepository.ts';
import { FundamentalDataParser, RawFundamentusRow } from './FundamentalDataParser.ts';

export type TauriFundamentalInvoker = () => Promise<RawFundamentusRow[]>;

export interface FundamentalSyncResult {
  stocks: StockFundamentals[];
  syncedFromNetwork: boolean;
  error?: string;
}

async function defaultTauriInvoker(): Promise<RawFundamentusRow[]> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<RawFundamentusRow[]>('fetch_b3_fundamentals_raw');
}

export class FundamentalDataService {
  constructor(
    private repository: IFundamentalRepository,
    private fetchFn: typeof fetch = typeof window !== 'undefined'
      ? window.fetch.bind(window)
      : fetch,
    private tauriInvoker: TauriFundamentalInvoker = defaultTauriInvoker,
  ) {}

  async syncMarketFundamentals(forceTauriDesktop?: boolean): Promise<FundamentalSyncResult> {
    const isTauriDesktop =
      forceTauriDesktop ??
      (typeof window !== 'undefined' &&
        (window.location.protocol === 'tauri:' ||
          window.location.hostname === 'tauri.localhost' ||
          '__TAURI_INTERNALS__' in window));

    try {
      const [rawRows, brapiMeta] = await Promise.all([
        isTauriDesktop ? this.tauriInvoker() : this.fetchFundamentusViaDevProxy(),
        this.fetchBrapiStockListSafe(),
      ]);

      const parsed = FundamentalDataParser.parseFundamentusAndBrapi(rawRows, brapiMeta);
      if (parsed.length === 0) {
        throw new Error('Nenhuma ação válida retornada pela fonte.');
      }

      let existing: StockFundamentals[] = [];
      try {
        existing = await this.repository.getStocks();
      } catch {
        existing = [];
      }

      const existingFcfMap = new Map(
        existing
          .filter((s) => s.freeCashFlowPerShare !== null)
          .map((s) => [s.ticker.toUpperCase(), s.freeCashFlowPerShare]),
      );

      const merged = parsed.map((stock) => {
        const prevFcf = existingFcfMap.get(stock.ticker);
        return prevFcf !== undefined ? { ...stock, freeCashFlowPerShare: prevFcf } : stock;
      });

      try {
        await this.repository.saveStocks(merged);
        return { stocks: merged, syncedFromNetwork: true };
      } catch (persistErr) {
        return {
          stocks: merged,
          syncedFromNetwork: true,
          error: `Dados carregados online, mas houve aviso ao salvar cache local: ${persistErr instanceof Error ? persistErr.message : String(persistErr)}`,
        };
      }
    } catch (err) {
      let cached: StockFundamentals[] = [];
      try {
        cached = await this.repository.getStocks();
      } catch {
        cached = [];
      }
      return {
        stocks: cached,
        syncedFromNetwork: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async importFundamentalsText(rawText: string): Promise<StockFundamentals[]> {
    const imported = FundamentalDataParser.parseImportedText(rawText);
    if (imported.length === 0) {
      return [];
    }

    const existing = await this.repository.getStocks();
    const byTicker = new Map(existing.map((s) => [s.ticker.toUpperCase(), s]));
    for (const item of imported) {
      byTicker.set(item.ticker.toUpperCase(), item);
    }

    const merged = Array.from(byTicker.values());
    await this.repository.saveStocks(merged);
    return imported;
  }

  private async fetchFundamentusViaDevProxy(): Promise<RawFundamentusRow[]> {
    const response = await this.fetchFn('/api/fundamentus/resultado.php', {
      method: 'GET',
      headers: { Accept: 'text/html' },
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status} ao consultar Fundamentus.`);
    }
    const buffer = await response.arrayBuffer();
    const html = new TextDecoder('iso-8859-1').decode(buffer);
    return FundamentalDataParser.parseFundamentusHtml(html);
  }

  private async fetchBrapiStockListSafe(): Promise<unknown> {
    try {
      const response = await this.fetchFn('https://brapi.dev/api/quote/list?type=stock', {
        method: 'GET',
        headers: { Accept: 'application/json' },
      });
      if (!response.ok) return null;
      return await response.json();
    } catch {
      return null;
    }
  }
}
