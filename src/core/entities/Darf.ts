export interface LossCarryOver {
  stock: number;
  dayTrade: number;
  fii: number;
  bdr: number;
  unit: number;
  option: number;
  etf: number;
}

export const EMPTY_LOSS_CARRY_OVER: LossCarryOver = {
  stock: 0,
  dayTrade: 0,
  fii: 0,
  bdr: 0,
  unit: 0,
  option: 0,
  etf: 0,
};

export interface DarfProps {
  monthYear: string;
  taxDue: number;
  paid?: boolean;
  stockSales?: number;
  isStockExempt?: boolean;
  stockProfit?: number;
  stockTaxableProfit?: number;
  stockTax?: number;
  dayTradeProfit?: number;
  dayTradeTax?: number;
  fiiSales?: number;
  fiiProfit?: number;
  fiiTax?: number;
  bdrSales?: number;
  bdrProfit?: number;
  bdrTax?: number;
  unitSales?: number;
  unitProfit?: number;
  unitTax?: number;
  optionSales?: number;
  optionProfit?: number;
  optionTax?: number;
  etfSales?: number;
  etfProfit?: number;
  etfTax?: number;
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
  readonly stockTaxableProfit: number;
  readonly stockTax: number;
  readonly dayTradeProfit: number;
  readonly dayTradeTax: number;
  readonly fiiSales: number;
  readonly fiiProfit: number;
  readonly fiiTax: number;
  readonly bdrSales: number;
  readonly bdrProfit: number;
  readonly bdrTax: number;
  readonly unitSales: number;
  readonly unitProfit: number;
  readonly unitTax: number;
  readonly optionSales: number;
  readonly optionProfit: number;
  readonly optionTax: number;
  readonly etfSales: number;
  readonly etfProfit: number;
  readonly etfTax: number;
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
    this.stockTaxableProfit = props.stockTaxableProfit ?? 0;
    this.stockTax = props.stockTax ?? 0;
    this.dayTradeProfit = props.dayTradeProfit ?? 0;
    this.dayTradeTax = props.dayTradeTax ?? 0;
    this.fiiSales = props.fiiSales ?? 0;
    this.fiiProfit = props.fiiProfit ?? 0;
    this.fiiTax = props.fiiTax ?? 0;
    this.bdrSales = props.bdrSales ?? 0;
    this.bdrProfit = props.bdrProfit ?? 0;
    this.bdrTax = props.bdrTax ?? 0;
    this.unitSales = props.unitSales ?? 0;
    this.unitProfit = props.unitProfit ?? 0;
    this.unitTax = props.unitTax ?? 0;
    this.optionSales = props.optionSales ?? 0;
    this.optionProfit = props.optionProfit ?? 0;
    this.optionTax = props.optionTax ?? 0;
    this.etfSales = props.etfSales ?? 0;
    this.etfProfit = props.etfProfit ?? 0;
    this.etfTax = props.etfTax ?? 0;
    this.fiInfraSales = props.fiInfraSales ?? 0;
    this.fiInfraProfit = props.fiInfraProfit ?? 0;
    this.lossesCarriedOver = props.lossesCarriedOver ?? { ...EMPTY_LOSS_CARRY_OVER };
    this.dueDate = props.dueDate;
    this.taxAccumulated = props.taxAccumulated ?? 0;
    this.warnings = props.warnings ?? [];
  }

  get totalLossesCarriedOver(): number {
    return (
      this.lossesCarriedOver.stock +
      this.lossesCarriedOver.dayTrade +
      this.lossesCarriedOver.fii +
      this.lossesCarriedOver.bdr +
      this.lossesCarriedOver.unit +
      this.lossesCarriedOver.option +
      this.lossesCarriedOver.etf
    );
  }
}
