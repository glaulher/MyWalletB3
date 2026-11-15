/**
 * Losses can only be offset inside the same pool. Swing covers stocks, units,
 * BDRs, ETFs and options (IN RFB 1585, art. 64); FII losses only offset FII
 * gains (art. 37, § 2º); day trade only offsets day trade.
 */
export interface LossCarryOver {
  swing: number;
  dayTrade: number;
  fii: number;
}

export const EMPTY_LOSS_CARRY_OVER: LossCarryOver = {
  swing: 0,
  dayTrade: 0,
  fii: 0,
};

export interface DarfProps {
  monthYear: string;
  taxDue: number;
  paid?: boolean;
  stockSales?: number;
  isStockExempt?: boolean;
  stockProfit?: number;
  /** Swing profit actually taxed, after the exemption and the loss carry-over. */
  swingTaxableProfit?: number;
  /** 15% over the whole swing pool: stocks, units, BDRs, ETFs and options. */
  swingTax?: number;
  dayTradeProfit?: number;
  dayTradeTax?: number;
  fiiSales?: number;
  fiiProfit?: number;
  fiiTax?: number;
  bdrSales?: number;
  bdrProfit?: number;
  unitSales?: number;
  unitProfit?: number;
  optionSales?: number;
  optionProfit?: number;
  etfSales?: number;
  etfProfit?: number;
  fiInfraSales?: number;
  fiInfraProfit?: number;
  lossesCarriedOver?: LossCarryOver;
  dueDate?: Date;
  /** Tax withheld from payment because it is below the R$ 10,00 DARF minimum. */
  taxAccumulated?: number;
  /** Data problems that make this month's tax unreliable (e.g. selling more than the recorded custody). */
  warnings?: string[];
}

export class Darf {
  readonly monthYear: string;
  readonly taxDue: number;
  readonly paid: boolean;
  readonly stockSales: number;
  readonly isStockExempt: boolean;
  readonly stockProfit: number;
  readonly swingTaxableProfit: number;
  readonly swingTax: number;
  readonly dayTradeProfit: number;
  readonly dayTradeTax: number;
  readonly fiiSales: number;
  readonly fiiProfit: number;
  readonly fiiTax: number;
  readonly bdrSales: number;
  readonly bdrProfit: number;
  readonly unitSales: number;
  readonly unitProfit: number;
  readonly optionSales: number;
  readonly optionProfit: number;
  readonly etfSales: number;
  readonly etfProfit: number;
  readonly fiInfraSales: number;
  readonly fiInfraProfit: number;
  readonly lossesCarriedOver: LossCarryOver;
  readonly dueDate?: Date;
  readonly taxAccumulated: number;
  readonly warnings: string[];

  constructor(props: DarfProps) {
    this.monthYear = props.monthYear;
    this.taxDue = props.taxDue;
    this.paid = props.paid ?? false;
    this.stockSales = props.stockSales ?? 0;
    this.isStockExempt = props.isStockExempt ?? true;
    this.stockProfit = props.stockProfit ?? 0;
    this.swingTaxableProfit = props.swingTaxableProfit ?? 0;
    this.swingTax = props.swingTax ?? 0;
    this.dayTradeProfit = props.dayTradeProfit ?? 0;
    this.dayTradeTax = props.dayTradeTax ?? 0;
    this.fiiSales = props.fiiSales ?? 0;
    this.fiiProfit = props.fiiProfit ?? 0;
    this.fiiTax = props.fiiTax ?? 0;
    this.bdrSales = props.bdrSales ?? 0;
    this.bdrProfit = props.bdrProfit ?? 0;
    this.unitSales = props.unitSales ?? 0;
    this.unitProfit = props.unitProfit ?? 0;
    this.optionSales = props.optionSales ?? 0;
    this.optionProfit = props.optionProfit ?? 0;
    this.etfSales = props.etfSales ?? 0;
    this.etfProfit = props.etfProfit ?? 0;
    this.fiInfraSales = props.fiInfraSales ?? 0;
    this.fiInfraProfit = props.fiInfraProfit ?? 0;
    this.lossesCarriedOver = props.lossesCarriedOver ?? { ...EMPTY_LOSS_CARRY_OVER };
    this.dueDate = props.dueDate;
    this.taxAccumulated = props.taxAccumulated ?? 0;
    this.warnings = props.warnings ?? [];
  }

  get totalLossesCarriedOver(): number {
    return (
      this.lossesCarriedOver.swing + this.lossesCarriedOver.dayTrade + this.lossesCarriedOver.fii
    );
  }
}
