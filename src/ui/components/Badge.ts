import { AssetType } from '../../core/entities/Asset.ts';

export type BadgeVariant =
  | 'stock'
  | 'fii'
  | 'fi-infra'
  | 'bdr'
  | 'unit'
  | 'option'
  | 'etf'
  | 'fixed-income'
  | 'buy'
  | 'sell'
  | 'info'
  | 'success'
  | 'danger'
  | 'warning'
  | 'secondary';

const ASSET_TYPE_DISPLAY: Record<AssetType, { label: string; variant: BadgeVariant }> = {
  stock: { label: 'Ação', variant: 'stock' },
  fii: { label: 'FII', variant: 'fii' },
  'fi-infra': { label: 'FI-Infra', variant: 'fi-infra' },
  bdr: { label: 'BDR', variant: 'bdr' },
  unit: { label: 'Unit', variant: 'unit' },
  option: { label: 'Opção', variant: 'option' },
  etf: { label: 'ETF', variant: 'etf' },
  'fixed-income': { label: 'Renda Fixa', variant: 'fixed-income' },
};

export function getAssetTypeDisplay(type?: AssetType): { label: string; variant: BadgeVariant } {
  if (!type) return ASSET_TYPE_DISPLAY.stock;
  return ASSET_TYPE_DISPLAY[type] ?? { label: String(type).toUpperCase(), variant: 'secondary' };
}

export interface BadgeProps {
  label: string;
  variant: BadgeVariant;
  className?: string;
}

export class Badge {
  static generateHtml(props: BadgeProps): string {
    const variantClass = this.getVariantClass(props.variant);
    const customClass = props.className || '';
    return `<span class="badge ${variantClass} ${customClass}">${props.label}</span>`;
  }

  static render(props: BadgeProps): HTMLSpanElement {
    const span = document.createElement('span');
    span.className = `badge ${this.getVariantClass(props.variant)} ${props.className || ''}`.trim();
    span.textContent = props.label;
    return span;
  }

  private static getVariantClass(variant: BadgeVariant): string {
    switch (variant) {
      case 'stock':
        return 'badge-type-stock';
      case 'fii':
        return 'badge-type-fii';
      case 'fi-infra':
        return 'badge-type-fi-infra';
      case 'bdr':
        return 'badge-type-bdr';
      case 'unit':
        return 'badge-type-unit';
      case 'option':
        return 'badge-type-option';
      case 'etf':
        return 'badge-type-etf';
      case 'fixed-income':
        return 'badge-type-fixed-income';
      case 'buy':
        return 'badge-buy';
      case 'sell':
        return 'badge-sell';
      case 'info':
        return 'badge-info';
      case 'success':
        return 'badge-buy';
      case 'danger':
        return 'badge-sell';
      case 'warning':
        return 'badge-warning';
      case 'secondary':
      default:
        return 'badge-secondary';
    }
  }
}
