import { StockFundamentals } from '../entities/FundamentalTypes.ts';

export interface RawFundamentusRow {
  ticker: string;
  price: string;
  pe: string;
  pb: string;
  evEbitda: string;
  dividendYield: string;
  netMargin: string;
  roic: string;
  roe: string;
  dailyLiquidity: string;
  netDebtToEquity: string;
  revenueGrowth5y: string;
}

interface BrapiListStockItem {
  stock?: string;
  name?: string;
  sector?: string;
  subsector?: string;
  close?: number;
  volume?: number;
}

interface BrapiListPayload {
  stocks?: BrapiListStockItem[];
}

export class FundamentalDataParser {
  /**
   * Parses Brazilian formatted numbers ("1.234,56", "-12,34%") or standard numbers into number | null.
   */
  static parseBrazilianNumber(raw: unknown): number | null {
    if (typeof raw === 'number') {
      return Number.isFinite(raw) ? raw : null;
    }
    if (typeof raw !== 'string') {
      return null;
    }

    const cleaned = raw.replace(/%/g, '').trim();
    if (!cleaned || cleaned === '-' || cleaned.toUpperCase() === 'N/A') {
      return null;
    }

    // Brazilian format uses '.' as thousand separator and ',' as decimal separator.
    const normalized = cleaned.includes(',')
      ? cleaned.replace(/\./g, '').replace(',', '.')
      : cleaned;

    const parsed = Number(normalized);
    return Number.isFinite(parsed) ? parsed : null;
  }

  /**
   * Parses HTML from Fundamentus resultado.php into raw row payloads (used in Vite dev fallback).
   */
  static parseFundamentusHtml(html: string): RawFundamentusRow[] {
    const tbodyMatch = html.match(/<tbody[^>]*>([\s\S]*?)<\/tbody>/i);
    if (!tbodyMatch) return [];

    const rows: RawFundamentusRow[] = [];
    const trRegex = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;
    let trMatch: RegExpExecArray | null;

    while ((trMatch = trRegex.exec(tbodyMatch[1])) !== null) {
      const cells: string[] = [];
      const tdRegex = /<td[^>]*>([\s\S]*?)<\/td>/gi;
      let tdMatch: RegExpExecArray | null;

      while ((tdMatch = tdRegex.exec(trMatch[1])) !== null) {
        const text = tdMatch[1].replace(/<[^>]+>/g, '').trim();
        cells.push(text);
      }

      if (cells.length >= 22) {
        rows.push({
          ticker: cells[0],
          price: cells[1],
          pe: cells[2],
          pb: cells[3],
          dividendYield: cells[5],
          evEbitda: cells[11],
          netMargin: cells[14],
          roic: cells[16],
          roe: cells[17],
          dailyLiquidity: cells[18],
          netDebtToEquity: cells[20],
          revenueGrowth5y: cells[21],
        });
      }
    }

    return rows;
  }

  /**
   * Validates raw Fundamentus rows at the boundary and merges optional Brapi sector metadata.
   */
  static parseFundamentusAndBrapi(
    rawRows: RawFundamentusRow[],
    brapiPayload?: unknown,
    nowIso: string = new Date().toISOString(),
  ): StockFundamentals[] {
    const brapiMap = new Map<string, BrapiListStockItem>();
    const parsedBrapi = brapiPayload as BrapiListPayload | undefined;

    if (parsedBrapi && Array.isArray(parsedBrapi.stocks)) {
      for (const item of parsedBrapi.stocks) {
        if (typeof item.stock === 'string' && item.stock.trim()) {
          brapiMap.set(item.stock.toUpperCase().trim(), item);
        }
      }
    }

    const result: StockFundamentals[] = [];
    const seen = new Set<string>();

    for (const row of rawRows) {
      const ticker = typeof row.ticker === 'string' ? row.ticker.toUpperCase().trim() : '';
      if (!ticker || seen.has(ticker)) continue;

      const price = this.parseBrazilianNumber(row.price);
      if (price === null || price <= 0) continue;

      seen.add(ticker);
      const pe = this.parseBrazilianNumber(row.pe);
      const pb = this.parseBrazilianNumber(row.pb);
      const evEbitda = this.parseBrazilianNumber(row.evEbitda);
      const dividendYield = this.parseBrazilianNumber(row.dividendYield);
      const netMargin = this.parseBrazilianNumber(row.netMargin);
      const roic = this.parseBrazilianNumber(row.roic);
      const roe = this.parseBrazilianNumber(row.roe);
      const dailyLiquidity = this.parseBrazilianNumber(row.dailyLiquidity);
      const netDebtToEquity = this.parseBrazilianNumber(row.netDebtToEquity);
      const revenueGrowth5y = this.parseBrazilianNumber(row.revenueGrowth5y);

      const lpa = pe !== null && pe !== 0 ? price / pe : null;
      const vpa = pb !== null && pb !== 0 ? price / pb : null;
      const dividendPerShare =
        dividendYield !== null && dividendYield > 0 ? price * (dividendYield / 100) : 0;

      const meta = brapiMap.get(ticker);

      result.push({
        ticker,
        companyName: meta?.name?.trim() || ticker,
        sector: meta?.sector?.trim() || '',
        subsector: meta?.subsector?.trim() || '',
        price,
        lpa,
        vpa,
        pe,
        pb,
        evEbitda: evEbitda !== null && evEbitda > 0 ? evEbitda : null,
        dividendYield,
        dividendPerShare,
        roe,
        roic,
        netMargin,
        netDebtToEquity,
        freeCashFlowPerShare: null,
        earningsGrowth5y: revenueGrowth5y,
        dailyLiquidity,
        updatedAt: nowIso,
        source: 'fundamentus',
      });
    }

    return result;
  }

  /**
   * Parses manually imported CSV (semicolon or comma delimited) or JSON array of fundamentals.
   */
  static parseImportedText(
    rawText: string,
    nowIso: string = new Date().toISOString(),
  ): StockFundamentals[] {
    const trimmed = rawText.trim();
    if (!trimmed) return [];

    if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
      return this.parseJsonImport(trimmed, nowIso);
    }
    return this.parseCsvImport(trimmed, nowIso);
  }

  private static parseJsonImport(rawJson: string, nowIso: string): StockFundamentals[] {
    try {
      const parsed = JSON.parse(rawJson);
      const items = Array.isArray(parsed) ? parsed : [parsed];
      const output: StockFundamentals[] = [];

      for (const item of items) {
        if (!item || typeof item !== 'object') continue;
        const rec = item as Record<string, unknown>;
        const ticker = typeof rec.ticker === 'string' ? rec.ticker.toUpperCase().trim() : '';
        const price = this.parseBrazilianNumber(rec.price);
        if (!ticker || price === null || price <= 0) continue;

        const pe = this.parseBrazilianNumber(rec.pe);
        const pb = this.parseBrazilianNumber(rec.pb);
        const lpa = this.parseBrazilianNumber(rec.lpa) ?? (pe && pe !== 0 ? price / pe : null);
        const vpa = this.parseBrazilianNumber(rec.vpa) ?? (pb && pb !== 0 ? price / pb : null);
        const dividendYield = this.parseBrazilianNumber(rec.dividendYield);
        const dividendPerShare =
          this.parseBrazilianNumber(rec.dividendPerShare) ??
          (dividendYield !== null && dividendYield > 0 ? price * (dividendYield / 100) : null);

        output.push({
          ticker,
          companyName:
            typeof rec.companyName === 'string' && rec.companyName.trim()
              ? rec.companyName.trim()
              : ticker,
          sector: typeof rec.sector === 'string' ? rec.sector.trim() : '',
          subsector: typeof rec.subsector === 'string' ? rec.subsector.trim() : '',
          price,
          lpa,
          vpa,
          pe,
          pb,
          evEbitda: this.parseBrazilianNumber(rec.evEbitda),
          dividendYield,
          dividendPerShare,
          roe: this.parseBrazilianNumber(rec.roe),
          roic: this.parseBrazilianNumber(rec.roic),
          netMargin: this.parseBrazilianNumber(rec.netMargin),
          netDebtToEquity: this.parseBrazilianNumber(rec.netDebtToEquity),
          freeCashFlowPerShare: this.parseBrazilianNumber(rec.freeCashFlowPerShare),
          earningsGrowth5y: this.parseBrazilianNumber(rec.earningsGrowth5y),
          dailyLiquidity: this.parseBrazilianNumber(rec.dailyLiquidity),
          updatedAt: nowIso,
          source: 'csv',
        });
      }
      return output;
    } catch {
      return [];
    }
  }

  private static parseCsvImport(rawCsv: string, nowIso: string): StockFundamentals[] {
    const lines = rawCsv
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length > 0);
    if (lines.length < 2) return [];

    const delimiter = lines[0].includes(';') ? ';' : ',';
    const headers = lines[0].split(delimiter).map((h) => h.trim().toLowerCase());
    const output: StockFundamentals[] = [];

    for (let i = 1; i < lines.length; i++) {
      const cols = lines[i].split(delimiter).map((c) => c.trim());
      const rowMap = new Map<string, string>();
      headers.forEach((h, idx) => rowMap.set(h, cols[idx] ?? ''));

      const ticker = (rowMap.get('ticker') || rowMap.get('papel') || '').toUpperCase().trim();
      const price = this.parseBrazilianNumber(rowMap.get('price') ?? rowMap.get('cotacao'));
      if (!ticker || price === null || price <= 0) continue;

      const pe = this.parseBrazilianNumber(rowMap.get('pe') ?? rowMap.get('p/l'));
      const pb = this.parseBrazilianNumber(rowMap.get('pb') ?? rowMap.get('p/vp'));
      const lpa =
        this.parseBrazilianNumber(rowMap.get('lpa')) ?? (pe && pe !== 0 ? price / pe : null);
      const vpa =
        this.parseBrazilianNumber(rowMap.get('vpa')) ?? (pb && pb !== 0 ? price / pb : null);
      const dividendYield = this.parseBrazilianNumber(
        rowMap.get('dividendyield') ?? rowMap.get('dy') ?? rowMap.get('div.yield'),
      );
      const dividendPerShare =
        this.parseBrazilianNumber(rowMap.get('dividendpershare') ?? rowMap.get('dpa')) ??
        (dividendYield !== null && dividendYield > 0 ? price * (dividendYield / 100) : null);

      output.push({
        ticker,
        companyName: rowMap.get('companyname') || rowMap.get('empresa') || ticker,
        sector: rowMap.get('sector') || rowMap.get('setor') || '',
        subsector: rowMap.get('subsector') || rowMap.get('subsetor') || '',
        price,
        lpa,
        vpa,
        pe,
        pb,
        evEbitda: this.parseBrazilianNumber(rowMap.get('evebitda') ?? rowMap.get('ev/ebitda')),
        dividendYield,
        dividendPerShare,
        roe: this.parseBrazilianNumber(rowMap.get('roe')),
        roic: this.parseBrazilianNumber(rowMap.get('roic')),
        netMargin: this.parseBrazilianNumber(rowMap.get('netmargin') ?? rowMap.get('margem')),
        netDebtToEquity: this.parseBrazilianNumber(rowMap.get('netdebttoequity')),
        freeCashFlowPerShare: this.parseBrazilianNumber(
          rowMap.get('freecashflowpershare') ?? rowMap.get('fcl'),
        ),
        earningsGrowth5y: this.parseBrazilianNumber(
          rowMap.get('earningsgrowth5y') ?? rowMap.get('crescimento') ?? rowMap.get('g'),
        ),
        dailyLiquidity: this.parseBrazilianNumber(
          rowMap.get('dailyliquidity') ?? rowMap.get('liquidez'),
        ),
        updatedAt: nowIso,
        source: 'csv',
      });
    }

    return output;
  }
}
