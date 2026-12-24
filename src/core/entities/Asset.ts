export const VALID_ASSET_TYPES = [
  'stock',
  'fii',
  'fi-infra',
  'bdr',
  'unit',
  'option',
  'etf',
  'fixed-income',
] as const;

export type AssetType = (typeof VALID_ASSET_TYPES)[number];

export function isAssetType(value: unknown): value is AssetType {
  return typeof value === 'string' && (VALID_ASSET_TYPES as readonly string[]).includes(value);
}

export class Asset {
  constructor(
    public readonly ticker: string,
    public readonly type: AssetType,
    public readonly sector: string,
  ) {}
}
