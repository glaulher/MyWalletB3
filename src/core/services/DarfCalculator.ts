import { Operation } from '../entities/Operation.ts';
import { Darf, LossCarryOver, EMPTY_LOSS_CARRY_OVER } from '../entities/Darf.ts';
import { AssetType } from '../entities/Asset.ts';
import { B3Parser } from './B3Parser.ts';

/** DARF below this amount must be accumulated into the following months. */
const DARF_MINIMUM = 10;

/** Monthly stock/unit sales up to this amount are exempt from tax. */
const STOCK_EXEMPTION_LIMIT = 20000;

/** Rates per operation class: swing trade 15%, day trade and FIIs 20%. */
const SWING_RATE = 0.15;
const DAY_TRADE_RATE = 0.2;
const FII_RATE = 0.2;

const round2 = (value: number): number => Math.round(value * 100) / 100;

type SwingKey = 'stock' | 'unit' | 'bdr' | 'etf' | 'fiInfra' | 'fii' | 'option';

/** Which monthly counter an asset type feeds. FI-Infra is tracked but exempt. */
const SWING_KEY: Record<Exclude<AssetType, 'fixed-income'>, SwingKey> = {
  stock: 'stock',
  unit: 'unit',
  bdr: 'bdr',
  etf: 'etf',
  'fi-infra': 'fiInfra',
  fii: 'fii',
  option: 'option',
};

interface MonthlyTaxBucket {
  monthKey: string; // YYYY-MM
  monthYear: string; // MM/YYYY
  date: Date;
  // Day Trade (20% fixo)
  dayTradeProfit: number;
  // Stock Swing Trade (15%, isenção <= 20.000)
  stockSales: number;
  stockProfit: number;
  // Units tipo TAEE11 (ações: 15%, com isenção de 20.000)
  unitSales: number;
  unitProfit: number;
  // BDRs (15%, sem isenção de 20k)
  bdrSales: number;
  bdrProfit: number;
  // ETFs de índice (15%, sem isenção de 20k)
  etfSales: number;
  etfProfit: number;
  // FI-Infra (isento para pessoa física, Lei 12.431)
  fiInfraSales: number;
  fiInfraProfit: number;
  // FIIs (20% fixo, sem isenção)
  fiiSales: number;
  fiiProfit: number;
  // Opções Swing Trade (15% alíquota, sem isenção de 20k)
  optionSales: number;
  optionProfit: number;
  warnings: string[];
}

interface Position {
  quantity: number;
  averagePrice: number;
  totalCost: number;
}

interface LossPool {
  value: number;
}

type TaxPools = Record<keyof LossCarryOver, LossPool>;

/** Day trade quantities already matched against a sell operation. */
interface DayTradeResult {
  consumedSellQty: Map<string, number>;
  monthlyProfit: Map<string, number>;
}

/** Taxes computed for a single competence, before the DARF minimum is applied. */
interface BucketTaxes {
  isStockExempt: boolean;
  swingTaxable: number;
  swingTax: number;
  dayTradeTaxable: number;
  dayTradeTax: number;
  fiiTaxable: number;
  fiiTax: number;
}

interface DarfMinimumResult {
  taxDue: number;
  taxAccumulated: number;
  pendingTax: number;
}

/**
 * Consumes the accumulated loss of a pool against the month's profit.
 * Returns the taxable amount after compensation.
 */
function taxableAfterLosses(profit: number, pool: LossPool): number {
  if (profit < 0) {
    pool.value += Math.abs(profit);
    return 0;
  }
  if (profit === 0) {
    return 0;
  }
  const offset = Math.min(pool.value, profit);
  pool.value -= offset;
  return profit - offset;
}

function createPools(): TaxPools {
  return {
    swing: { value: 0 },
    dayTrade: { value: 0 },
    fii: { value: 0 },
  };
}

function snapshotPools(pools: TaxPools): LossCarryOver {
  const losses = { ...EMPTY_LOSS_CARRY_OVER };
  for (const key of Object.keys(pools) as Array<keyof LossCarryOver>) {
    losses[key] = round2(pools[key].value);
  }
  return losses;
}

/** A DARF below the minimum is not issued: the amount rolls into the next month. */
function applyDarfMinimum(monthTax: number, pendingTax: number): DarfMinimumResult {
  const accumulated = round2(pendingTax + monthTax);
  if (accumulated >= DARF_MINIMUM) {
    return { taxDue: accumulated, taxAccumulated: 0, pendingTax: 0 };
  }
  return { taxDue: 0, taxAccumulated: accumulated, pendingTax: accumulated };
}

function createBucket(monthKey: string, date: Date, dayTradeProfit: number): MonthlyTaxBucket {
  const [year, month] = monthKey.split('-').map(Number);
  return {
    monthKey,
    monthYear: `${String(month).padStart(2, '0')}/${year}`,
    date,
    dayTradeProfit,
    stockSales: 0,
    stockProfit: 0,
    unitSales: 0,
    unitProfit: 0,
    bdrSales: 0,
    bdrProfit: 0,
    etfSales: 0,
    etfProfit: 0,
    fiInfraSales: 0,
    fiInfraProfit: 0,
    fiiSales: 0,
    fiiProfit: 0,
    optionSales: 0,
    optionProfit: 0,
    warnings: [],
  };
}

/** Newest competence first. */
function byMostRecentMonth(a: Darf, b: Darf): number {
  const [monthA, yearA] = a.monthYear.split('/').map(Number);
  const [monthB, yearB] = b.monthYear.split('/').map(Number);
  return yearB !== yearA ? yearB - yearA : monthB - monthA;
}

function monthKeyOf(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

function dayKeyOf(op: Operation): string {
  const day = String(op.date.getDate()).padStart(2, '0');
  return `${monthKeyOf(op.date)}-${day}_${op.asset.toUpperCase()}`;
}

export class DarfCalculator {
  private parser = new B3Parser();

  /**
   * @param operations every operation of the portfolio
   * @param assetTypes authoritative asset types (e.g. from the B3 position file).
   *   Falls back to the ticker heuristic when a ticker is not present.
   */
  calculate(operations: Operation[], assetTypes?: ReadonlyMap<string, AssetType>): Darf[] {
    if (!operations || operations.length === 0) {
      return [];
    }

    const resolveType = (ticker: string): AssetType =>
      assetTypes?.get(ticker) ?? this.parser.detectAssetType(ticker);

    const variableOps = operations.filter(
      (op) => resolveType(op.asset.toUpperCase().trim()) !== 'fixed-income',
    );
    if (variableOps.length === 0) {
      return [];
    }

    const dayTrades = this.collectDayTrades(variableOps);
    const buckets = this.accumulateBuckets(variableOps, resolveType, dayTrades);

    const pools = createPools();
    const darfs: Darf[] = [];
    let pendingTax = 0;

    for (const bucket of buckets) {
      const taxes = this.computeTaxes(bucket, pools);
      const monthTax = round2(taxes.swingTax + taxes.dayTradeTax + taxes.fiiTax);
      const minimum = applyDarfMinimum(monthTax, pendingTax);
      pendingTax = minimum.pendingTax;

      darfs.push(this.createDarf(bucket, taxes, minimum.taxDue, minimum.taxAccumulated, pools));
    }

    return darfs.sort(byMostRecentMonth);
  }

  /**
   * Groups operations by day and ticker to find day trades (buy and sell of the
   * same asset on the same day). Technical custody adjustments are not trades
   * and never form a day trade.
   */
  private collectDayTrades(operations: Operation[]): DayTradeResult {
    const dailyOps = new Map<string, { buys: Operation[]; sells: Operation[] }>();

    for (const op of operations) {
      if (!op.isTaxableEvent) continue;

      const key = dayKeyOf(op);
      const group = dailyOps.get(key) ?? { buys: [], sells: [] };
      (op.type === 'buy' ? group.buys : group.sells).push(op);
      dailyOps.set(key, group);
    }

    const result: DayTradeResult = {
      consumedSellQty: new Map(),
      monthlyProfit: new Map(),
    };

    for (const [dayKey, group] of dailyOps.entries()) {
      const totalBuyQty = group.buys.reduce((sum, b) => sum + b.quantity, 0);
      const totalSellQty = group.sells.reduce((sum, s) => sum + s.quantity, 0);
      const matchedQty = Math.min(totalBuyQty, totalSellQty);
      if (matchedQty <= 0) continue;

      const avgBuyPrice =
        group.buys.reduce((sum, b) => sum + b.quantity * b.unitPrice + b.fees, 0) / totalBuyQty;
      const avgSellPrice =
        group.sells.reduce((sum, s) => sum + s.quantity * s.unitPrice - s.fees, 0) / totalSellQty;
      const profit = matchedQty * (avgSellPrice - avgBuyPrice);

      const monthKey = dayKey.substring(0, 7);
      result.monthlyProfit.set(monthKey, (result.monthlyProfit.get(monthKey) || 0) + profit);

      // Consume the matched quantity from the sell operations, in order.
      let remaining = matchedQty;
      for (const sell of group.sells) {
        const consume = Math.min(sell.quantity, remaining);
        result.consumedSellQty.set(sell.id, (result.consumedSellQty.get(sell.id) || 0) + consume);
        remaining -= consume;
        if (remaining <= 0) break;
      }
    }

    return result;
  }

  /**
   * Walks the operations chronologically, keeping the average price per ticker
   * and accumulating sales and profit of the swing trade into monthly buckets.
   * Returns the buckets in chronological order.
   */
  private accumulateBuckets(
    operations: Operation[],
    resolveType: (ticker: string) => AssetType,
    dayTrades: DayTradeResult,
  ): MonthlyTaxBucket[] {
    const sorted = [...operations].sort((a, b) => {
      const diff = a.date.getTime() - b.date.getTime();
      if (diff !== 0) return diff;
      return a.type === 'buy' ? -1 : 1;
    });

    const positions = new Map<string, Position>();
    const buckets = new Map<string, MonthlyTaxBucket>();

    const getBucket = (date: Date): MonthlyTaxBucket => {
      const monthKey = monthKeyOf(date);
      let bucket = buckets.get(monthKey);
      if (!bucket) {
        bucket = createBucket(
          monthKey,
          new Date(date.getFullYear(), date.getMonth(), 1),
          dayTrades.monthlyProfit.get(monthKey) || 0,
        );
        buckets.set(monthKey, bucket);
      }
      return bucket;
    };

    // Months that only have day trades still need a competence in the report.
    for (const [monthKey, profit] of dayTrades.monthlyProfit.entries()) {
      if (buckets.has(monthKey)) continue;
      const [year, month] = monthKey.split('-').map(Number);
      buckets.set(monthKey, createBucket(monthKey, new Date(year, month - 1, 1), profit));
    }

    for (const op of sorted) {
      const ticker = op.asset.toUpperCase().trim();
      const position = positions.get(ticker) ?? { quantity: 0, averagePrice: 0, totalCost: 0 };

      if (op.type === 'buy') {
        positions.set(ticker, this.applyBuy(position, op));
        continue;
      }

      this.applySell(getBucket, positions, op, position, resolveType(ticker), dayTrades);
    }

    return Array.from(buckets.values()).sort((a, b) => a.date.getTime() - b.date.getTime());
  }

  private applyBuy(position: Position, op: Operation): Position {
    const quantity = position.quantity + op.quantity;
    const totalCost = position.totalCost + op.quantity * op.unitPrice + op.fees;
    return {
      quantity,
      totalCost,
      averagePrice: quantity > 0 ? totalCost / quantity : 0,
    };
  }

  private applySell(
    getBucket: (date: Date) => MonthlyTaxBucket,
    positions: Map<string, Position>,
    op: Operation,
    position: Position,
    assetType: AssetType,
    dayTrades: DayTradeResult,
  ): void {
    const ticker = op.asset.toUpperCase().trim();
    const oversold = op.quantity > position.quantity;
    // Technical adjustments with no warning leave no trace in the tax report.
    const bucket = op.isTaxableEvent || oversold ? getBucket(op.date) : null;

    if (bucket && oversold) {
      bucket.warnings.push(
        `Venda de ${op.quantity} ${ticker} em ${op.date.toLocaleDateString('pt-BR')} com custódia registrada de ${position.quantity}. O imposto do mês está incompleto: importe o histórico de compras anterior.`,
      );
    }

    // Technical adjustments still consume custody, but are not taxable events.
    if (bucket && op.isTaxableEvent) {
      const dayTradeQty = dayTrades.consumedSellQty.get(op.id) || 0;
      const swingQty = Math.max(0, op.quantity - dayTradeQty);

      if (swingQty > 0) {
        const sales = swingQty * op.unitPrice;
        const netSaleTotal = sales - (op.fees * swingQty) / op.quantity;
        const profit = netSaleTotal - swingQty * position.averagePrice;
        if (assetType !== 'fixed-income') {
          const key = SWING_KEY[assetType];
          bucket[`${key}Sales`] += sales;
          bucket[`${key}Profit`] += profit;
        }
      }
    }

    const quantity = Math.max(0, position.quantity - op.quantity);
    positions.set(ticker, {
      quantity,
      averagePrice: quantity > 0 ? position.averagePrice : 0,
      totalCost: quantity > 0 ? quantity * position.averagePrice : 0,
    });
  }

  private computeTaxes(bucket: MonthlyTaxBucket, pools: TaxPools): BucketTaxes {
    // A isenção dos R$ 20 mil considera apenas ações e units no mercado à vista.
    const isStockExempt = bucket.stockSales + bucket.unitSales <= STOCK_EXEMPTION_LIMIT;

    const dayTradeTaxable = taxableAfterLosses(bucket.dayTradeProfit, pools.dayTrade);
    const fiiTaxable = taxableAfterLosses(bucket.fiiProfit, pools.fii);
    const swingTaxable = taxableAfterLosses(this.swingNet(bucket, isStockExempt), pools.swing);

    return {
      isStockExempt,
      swingTaxable,
      swingTax: swingTaxable * SWING_RATE,
      dayTradeTaxable,
      dayTradeTax: dayTradeTaxable * DAY_TRADE_RATE,
      fiiTaxable,
      fiiTax: fiiTaxable * FII_RATE,
    };
  }

  /**
   * Net result of the swing pool: stocks, units, BDRs, ETFs and options offset
   * each other (IN RFB 1585, art. 64).
   *
   * In an exempt month the stock/unit gain is not taxed, so it stays out of the
   * net — but its loss still feeds the pool, since the Receita accepts
   * compensating losses from exempt months as long as that month is reported in
   * the Demonstrativo. FI-Infra is exempt income, so its loss is not deductible.
   */
  private swingNet(bucket: MonthlyTaxBucket, isStockExempt: boolean): number {
    const stockPart = isStockExempt ? Math.min(bucket.stockProfit, 0) : bucket.stockProfit;
    const unitPart = isStockExempt ? Math.min(bucket.unitProfit, 0) : bucket.unitProfit;
    return stockPart + unitPart + bucket.bdrProfit + bucket.etfProfit + bucket.optionProfit;
  }

  private createDarf(
    bucket: MonthlyTaxBucket,
    taxes: BucketTaxes,
    taxDue: number,
    taxAccumulated: number,
    pools: TaxPools,
  ): Darf {
    return new Darf({
      monthYear: bucket.monthYear,
      taxDue,
      isStockExempt: taxes.isStockExempt,
      stockSales: round2(bucket.stockSales),
      stockProfit: round2(bucket.stockProfit),
      swingTaxableProfit: round2(taxes.swingTaxable),
      swingTax: round2(taxes.swingTax),
      dayTradeProfit: round2(bucket.dayTradeProfit),
      dayTradeTax: round2(taxes.dayTradeTax),
      fiiSales: round2(bucket.fiiSales),
      fiiProfit: round2(bucket.fiiProfit),
      fiiTax: round2(taxes.fiiTax),
      bdrSales: round2(bucket.bdrSales),
      bdrProfit: round2(bucket.bdrProfit),
      unitSales: round2(bucket.unitSales),
      unitProfit: round2(bucket.unitProfit),
      optionSales: round2(bucket.optionSales),
      optionProfit: round2(bucket.optionProfit),
      etfSales: round2(bucket.etfSales),
      etfProfit: round2(bucket.etfProfit),
      fiInfraSales: round2(bucket.fiInfraSales),
      fiInfraProfit: round2(bucket.fiInfraProfit),
      lossesCarriedOver: snapshotPools(pools),
      dueDate: this.calculateDueDate(bucket.date),
      taxAccumulated,
      warnings: bucket.warnings,
    });
  }

  private calculateDueDate(baseDate: Date): Date {
    const year = baseDate.getFullYear();
    const month = baseDate.getMonth() + 1;
    const lastDay = new Date(year, month + 1, 0);

    if (lastDay.getDay() === 6) {
      lastDay.setDate(lastDay.getDate() - 1);
    } else if (lastDay.getDay() === 0) {
      lastDay.setDate(lastDay.getDate() - 2);
    }
    return lastDay;
  }
}
