export type AssetType = 'stock' | 'fii' | 'fi-infra' | 'bdr' | 'unit' | 'option' | 'etf';

export class Asset {
  constructor(
    public readonly ticker: string,
    public readonly type: AssetType,
    public readonly sector: string,
  ) {}
}
