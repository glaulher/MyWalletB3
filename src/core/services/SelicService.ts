export interface ISelicRateStore {
  getCache(): Promise<string | null>;
  saveCache(payload: string): Promise<void>;
}

export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export interface SelicRatesResult {
  rates: Map<string, number>;
  source: 'bcb' | 'cache' | 'none';
}

interface CachedSelicPayload {
  updatedDate: string;
  rates: Record<string, number>;
}

const BCB_SGS_SELIC_PATH = '/dados/serie/bcdata.sgs.4390/dados';

function dateParts(date: Date): { day: string; month: string; year: number } {
  return {
    day: String(date.getDate()).padStart(2, '0'),
    month: String(date.getMonth() + 1).padStart(2, '0'),
    year: date.getFullYear(),
  };
}

function formatBrDate(date: Date): string {
  const { day, month, year } = dateParts(date);
  return `${day}/${month}/${year}`;
}

function formatIsoDate(date: Date): string {
  const { day, month, year } = dateParts(date);
  return `${year}-${month}-${day}`;
}

function parseBcbDateToMonthKey(rawDate: string): string | null {
  const match = rawDate.trim().match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (!match) return null;
  return `${match[3]}-${match[2]}`;
}

function deserializeCache(raw: string | null): CachedSelicPayload | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<CachedSelicPayload>;
    if (!parsed || typeof parsed.updatedDate !== 'string' || !parsed.rates) return null;
    return { updatedDate: parsed.updatedDate, rates: parsed.rates };
  } catch {
    return null;
  }
}

export class SelicService {
  constructor(
    private store?: ISelicRateStore,
    private fetchFn: FetchLike = typeof window !== 'undefined' ? window.fetch.bind(window) : fetch,
  ) {}

  /**
   * Parses BCB SGS 4390 response entries (`DD/MM/YYYY`, `% a.m.`) into a map
   * keyed by `YYYY-MM` with decimal rates (e.g. `1.21` -> `0.0121`).
   */
  static parseBcbSeries(data: unknown): Map<string, number> {
    const rates = new Map<string, number>();
    if (!Array.isArray(data)) return rates;

    for (const item of data) {
      if (!item || typeof item !== 'object') continue;
      const row = item as { data?: unknown; valor?: unknown };
      if (typeof row.data !== 'string') continue;

      const monthKey = parseBcbDateToMonthKey(row.data);
      const val = Number(String(row.valor ?? '').replace(',', '.'));
      if (monthKey && Number.isFinite(val)) {
        rates.set(monthKey, val / 100);
      }
    }

    return rates;
  }

  async getMonthlyRates(
    startDate: Date,
    endDate: Date,
    forceDirectUrl?: boolean,
  ): Promise<SelicRatesResult> {
    const todayIso = formatIsoDate(endDate);
    const cached = await this.readCacheSafe();

    if (cached && cached.updatedDate === todayIso) {
      return {
        rates: new Map(Object.entries(cached.rates)),
        source: 'cache',
      };
    }

    const baseUrl = this.resolveBaseUrl(forceDirectUrl);
    const url = `${baseUrl}${BCB_SGS_SELIC_PATH}?formato=json&dataInicial=${formatBrDate(startDate)}&dataFinal=${formatBrDate(endDate)}`;

    try {
      const response = await this.fetchFn(url, {
        method: 'GET',
        headers: { Accept: 'application/json' },
      });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      const json: unknown = await response.json();
      const fetched = SelicService.parseBcbSeries(json);
      if (fetched.size === 0) {
        throw new Error('Empty Selic series');
      }

      const merged = new Map(Object.entries(cached?.rates ?? {}));
      for (const [k, v] of fetched.entries()) {
        merged.set(k, v);
      }

      await this.writeCacheSafe(todayIso, merged);
      return { rates: merged, source: 'bcb' };
    } catch {
      if (cached && Object.keys(cached.rates).length > 0) {
        return {
          rates: new Map(Object.entries(cached.rates)),
          source: 'cache',
        };
      }
      return { rates: new Map(), source: 'none' };
    }
  }

  private resolveBaseUrl(forceDirectUrl?: boolean): string {
    const useDirect =
      forceDirectUrl ??
      (typeof window === 'undefined' ||
        window.location.protocol === 'tauri:' ||
        window.location.hostname === 'tauri.localhost' ||
        '__TAURI_INTERNALS__' in window);
    return useDirect ? 'https://api.bcb.gov.br' : '/api/bcb';
  }

  private async readCacheSafe(): Promise<CachedSelicPayload | null> {
    if (!this.store) return null;
    try {
      return deserializeCache(await this.store.getCache());
    } catch {
      return null;
    }
  }

  private async writeCacheSafe(updatedDate: string, rates: Map<string, number>): Promise<void> {
    if (!this.store) return;
    try {
      const payload: CachedSelicPayload = {
        updatedDate,
        rates: Object.fromEntries(rates.entries()),
      };
      await this.store.saveCache(JSON.stringify(payload));
    } catch {
      // Ignore cache write errors so network values still display
    }
  }
}
