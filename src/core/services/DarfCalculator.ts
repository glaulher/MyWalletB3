import { Operation } from '../entities/Operation.ts';
import { Darf, LossCarryOver } from '../entities/Darf.ts';
import { AssetType } from '../entities/Asset.ts';
import { B3Parser } from './B3Parser.ts';

/** DARF below this amount must be accumulated into the following months. */
const DARF_MINIMUM = 10;

/** Monthly stock/unit sales up to this amount are exempt from tax. */
const STOCK_EXEMPTION_LIMIT = 20000;

const round2 = (value: number): number => Math.round(value * 100) / 100;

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

interface LossPool {
  value: number;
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

    // 1. Group taxable operations by Day and Ticker to identify Day Trades.
    // Technical custody adjustments are not trades and never form a day trade.
    const dailyOps = new Map<string, { buys: Operation[]; sells: Operation[] }>();

    for (const op of operations) {
      if (!op.isTaxableEvent) continue;

      const year = op.date.getFullYear();
      const month = String(op.date.getMonth() + 1).padStart(2, '0');
      const day = String(op.date.getDate()).padStart(2, '0');
      const dayKey = `${year}-${month}-${day}_${op.asset.toUpperCase()}`;

      let dayGroup = dailyOps.get(dayKey);
      if (!dayGroup) {
        dayGroup = { buys: [], sells: [] };
        dailyOps.set(dayKey, dayGroup);
      }
      if (op.type === 'buy') {
        dayGroup.buys.push(op);
      } else {
        dayGroup.sells.push(op);
      }
    }

    // Map to keep track of day trade quantities already consumed per sell op ID
    const dayTradeConsumedSellQty = new Map<string, number>();
    const monthlyDayTradeProfit = new Map<string, number>();

    for (const [dayKey, group] of dailyOps.entries()) {
      const totalBuyQty = group.buys.reduce((sum, b) => sum + b.quantity, 0);
      const totalSellQty = group.sells.reduce((sum, s) => sum + s.quantity, 0);
      const matchedQty = Math.min(totalBuyQty, totalSellQty);

      if (matchedQty > 0) {
        // We have Day Trade on this day!
        const avgBuyPrice =
          group.buys.reduce((sum, b) => sum + b.quantity * b.unitPrice + b.fees, 0) / totalBuyQty;
        const avgSellPrice =
          group.sells.reduce((sum, s) => sum + s.quantity * s.unitPrice - s.fees, 0) / totalSellQty;
        const dtProfit = matchedQty * (avgSellPrice - avgBuyPrice);

        const monthKey = dayKey.substring(0, 7); // YYYY-MM
        monthlyDayTradeProfit.set(monthKey, (monthlyDayTradeProfit.get(monthKey) || 0) + dtProfit);

        // Consume quantities from sells proportionally
        let remainingToConsume = matchedQty;
        for (const sell of group.sells) {
          const consume = Math.min(sell.quantity, remainingToConsume);
          dayTradeConsumedSellQty.set(
            sell.id,
            (dayTradeConsumedSellQty.get(sell.id) || 0) + consume,
          );
          remainingToConsume -= consume;
          if (remainingToConsume <= 0) break;
        }
      }
    }

    // 2. Sort all operations chronologically for Swing Trade Average Price calculation
    const sorted = [...operations].sort((a, b) => {
      const diff = a.date.getTime() - b.date.getTime();
      if (diff !== 0) return diff;
      return a.type === 'buy' ? -1 : 1;
    });

    const positions = new Map<
      string,
      { quantity: number; averagePrice: number; totalCost: number }
    >();
    const monthlyBuckets = new Map<string, MonthlyTaxBucket>();

    const getBucket = (date: Date): MonthlyTaxBucket => {
      const year = date.getFullYear();
      const month = String(date.getMonth() + 1).padStart(2, '0');
      const monthKey = `${year}-${month}`;
      let bucket = monthlyBuckets.get(monthKey);
      if (!bucket) {
        bucket = createBucket(
          monthKey,
          new Date(year, date.getMonth(), 1),
          monthlyDayTradeProfit.get(monthKey) || 0,
        );
        monthlyBuckets.set(monthKey, bucket);
      }
      return bucket;
    };

    // Ensure months with only day trades are registered in monthlyBuckets
    for (const [monthKey, dtProfit] of monthlyDayTradeProfit.entries()) {
      if (!monthlyBuckets.has(monthKey)) {
        const [year, month] = monthKey.split('-').map(Number);
        monthlyBuckets.set(
          monthKey,
          createBucket(monthKey, new Date(year, month - 1, 1), dtProfit),
        );
      }
    }

    for (const op of sorted) {
      const ticker = op.asset.toUpperCase().trim();
      const assetType = resolveType(ticker);
      const current = positions.get(ticker) ?? { quantity: 0, averagePrice: 0, totalCost: 0 };

      if (op.type === 'buy') {
        const opCost = op.quantity * op.unitPrice + op.fees;
        const newQty = current.quantity + op.quantity;
        const newCost = current.totalCost + opCost;
        const newAvg = newQty > 0 ? newCost / newQty : 0;

        positions.set(ticker, {
          quantity: newQty,
          averagePrice: newAvg,
          totalCost: newCost,
        });
        continue;
      }

      const oversold = op.quantity > current.quantity;
      // Technical adjustments with no warning leave no trace in the tax report.
      const bucket = op.isTaxableEvent || oversold ? getBucket(op.date) : null;

      if (bucket && oversold) {
        bucket.warnings.push(
          `Venda de ${op.quantity} ${ticker} em ${op.date.toLocaleDateString('pt-BR')} com custódia registrada de ${current.quantity}. O imposto do mês está incompleto: importe o histórico de compras anterior.`,
        );
      }

      // Technical adjustments still consume custody, but are not taxable events.
      if (bucket && op.isTaxableEvent) {
        const dayTradeQty = dayTradeConsumedSellQty.get(op.id) || 0;
        const swingQty = Math.max(0, op.quantity - dayTradeQty);

        if (swingQty > 0) {
          const swingSaleTotal = swingQty * op.unitPrice - (op.fees * swingQty) / op.quantity;
          const costBasis = swingQty * current.averagePrice;
          const swingProfit = swingSaleTotal - costBasis;
          const swingSales = swingQty * op.unitPrice;

          switch (assetType) {
            case 'unit':
              bucket.unitSales += swingSales;
              bucket.unitProfit += swingProfit;
              break;
            case 'bdr':
              bucket.bdrSales += swingSales;
              bucket.bdrProfit += swingProfit;
              break;
            case 'etf':
              bucket.etfSales += swingSales;
              bucket.etfProfit += swingProfit;
              break;
            case 'fi-infra':
              bucket.fiInfraSales += swingSales;
              bucket.fiInfraProfit += swingProfit;
              break;
            case 'fii':
              bucket.fiiSales += swingSales;
              bucket.fiiProfit += swingProfit;
              break;
            case 'option':
              bucket.optionSales += swingSales;
              bucket.optionProfit += swingProfit;
              break;
            case 'stock':
              bucket.stockSales += swingSales;
              bucket.stockProfit += swingProfit;
              break;
          }
        }
      }

      // Deduct full quantity from holding
      const remainingQty = Math.max(0, current.quantity - op.quantity);
      const remainingCost = remainingQty > 0 ? remainingQty * current.averagePrice : 0;
      const avgPrice = remainingQty > 0 ? current.averagePrice : 0;

      positions.set(ticker, {
        quantity: remainingQty,
        averagePrice: avgPrice,
        totalCost: remainingCost,
      });
    }

    // 3. Process months chronologically to calculate taxes and accumulate loss carryovers
    const sortedBuckets = Array.from(monthlyBuckets.values()).sort(
      (a, b) => a.date.getTime() - b.date.getTime(),
    );

    const losses: LossCarryOver = {
      stock: 0,
      dayTrade: 0,
      fii: 0,
      bdr: 0,
      unit: 0,
      option: 0,
      etf: 0,
    };
    const pools = {
      stock: { value: 0 },
      dayTrade: { value: 0 },
      fii: { value: 0 },
      bdr: { value: 0 },
      unit: { value: 0 },
      option: { value: 0 },
      etf: { value: 0 },
    } satisfies Record<keyof LossCarryOver, LossPool>;

    const darfs: Darf[] = [];
    let pendingTax = 0;

    for (const bucket of sortedBuckets) {
      // --- Day Trade (20% alíquota fixa) ---
      const dayTradeTaxable = taxableAfterLosses(bucket.dayTradeProfit, pools.dayTrade);
      const dayTradeTax = dayTradeTaxable * 0.2;

      // --- Ações e Units Swing Trade (15%, isenção quando a soma das vendas <= R$ 20.000) ---
      // A isenção dos R$ 20 mil considera apenas ações e units no mercado à vista.
      const isStockExempt = bucket.stockSales + bucket.unitSales <= STOCK_EXEMPTION_LIMIT;

      const stockTaxable = isStockExempt
        ? this.absorbLossOnly(bucket.stockProfit, pools.stock)
        : taxableAfterLosses(bucket.stockProfit, pools.stock);
      const stockTax = stockTaxable * 0.15;

      const unitTaxable = isStockExempt
        ? this.absorbLossOnly(bucket.unitProfit, pools.unit)
        : taxableAfterLosses(bucket.unitProfit, pools.unit);
      const unitTax = unitTaxable * 0.15;

      // --- BDRs (15% alíquota fixa, sem isenção de 20k) ---
      const bdrTaxable = taxableAfterLosses(bucket.bdrProfit, pools.bdr);
      const bdrTax = bdrTaxable * 0.15;

      // --- ETFs (15% alíquota fixa, sem isenção de 20k) ---
      const etfTaxable = taxableAfterLosses(bucket.etfProfit, pools.etf);
      const etfTax = etfTaxable * 0.15;

      // --- FIIs (20% alíquota fixa, sem isenção) ---
      const fiiTaxable = taxableAfterLosses(bucket.fiiProfit, pools.fii);
      const fiiTax = fiiTaxable * 0.2;

      // --- Opções Swing Trade (15% alíquota fixa, sem isenção de 20k) ---
      const optionTaxable = taxableAfterLosses(bucket.optionProfit, pools.option);
      const optionTax = optionTaxable * 0.15;

      // --- DARF mínimo: abaixo de R$ 10,00 acumula para as competências seguintes ---
      const monthTax = round2(
        dayTradeTax + stockTax + unitTax + bdrTax + etfTax + fiiTax + optionTax,
      );
      pendingTax = round2(pendingTax + monthTax);
      const taxDue = pendingTax >= DARF_MINIMUM ? pendingTax : 0;
      const taxAccumulated = taxDue > 0 ? 0 : pendingTax;
      if (taxDue > 0) {
        pendingTax = 0;
      }

      losses.stock = round2(pools.stock.value);
      losses.dayTrade = round2(pools.dayTrade.value);
      losses.fii = round2(pools.fii.value);
      losses.bdr = round2(pools.bdr.value);
      losses.unit = round2(pools.unit.value);
      losses.option = round2(pools.option.value);
      losses.etf = round2(pools.etf.value);

      darfs.push(
        new Darf(
          bucket.monthYear,
          taxDue,
          false,
          round2(bucket.stockSales),
          isStockExempt,
          round2(bucket.stockProfit),
          round2(stockTaxable),
          round2(stockTax),
          round2(bucket.dayTradeProfit),
          round2(dayTradeTax),
          round2(bucket.fiiSales),
          round2(bucket.fiiProfit),
          round2(fiiTax),
          round2(bucket.bdrSales),
          round2(bucket.bdrProfit),
          round2(bdrTax),
          round2(bucket.unitSales),
          round2(bucket.unitProfit),
          round2(unitTax),
          round2(bucket.optionSales),
          round2(bucket.optionProfit),
          round2(optionTax),
          round2(bucket.etfSales),
          round2(bucket.etfProfit),
          round2(etfTax),
          round2(bucket.fiInfraSales),
          round2(bucket.fiInfraProfit),
          { ...losses },
          this.calculateDueDate(bucket.date),
          round2(taxAccumulated),
          bucket.warnings,
        ),
      );
    }

    return darfs.sort((a, b) => {
      const [mA, yA] = a.monthYear.split('/').map(Number);
      const [mB, yB] = b.monthYear.split('/').map(Number);
      return yB !== yA ? yB - yA : mB - mA;
    });
  }

  /**
   * In an exempt month the gain is not taxed, but a loss still enters the
   * carry-over pool: the Receita accepts compensating losses from exempt
   * months as long as that month is reported in the Demonstrativo.
   */
  private absorbLossOnly(profit: number, pool: LossPool): number {
    if (profit < 0) {
      pool.value += Math.abs(profit);
    }
    return 0;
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
