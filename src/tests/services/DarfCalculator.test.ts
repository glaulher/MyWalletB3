import { describe, it, expect } from 'bun:test';
import { DarfCalculator } from '../../core/services/DarfCalculator.ts';
import { Operation } from '../../core/entities/Operation.ts';
import { AssetType } from '../../core/entities/Asset.ts';

describe('DarfCalculator', () => {
  const calculator = new DarfCalculator();

  it('should apply exemption for stock sales up to R$ 20.000 in a month', () => {
    // Buy 100 @ 30 = 3000 on day 5
    // Sell 100 @ 40 = 4000 on day 20 (Sales < 20000 -> Exempt)
    const op1 = new Operation('1', new Date(2026, 7, 5), 'PETR4', 'buy', 100, 30, 0);
    const op2 = new Operation('2', new Date(2026, 7, 20), 'PETR4', 'sell', 100, 40, 0);

    const darfs = calculator.calculate([op1, op2]);

    expect(darfs.length).toBe(1);
    expect(darfs[0].monthYear).toBe('08/2026');
    expect(darfs[0].stockSales).toBe(4000);
    expect(darfs[0].isStockExempt).toBe(true);
    expect(darfs[0].stockProfit).toBe(1000);
    expect(darfs[0].taxDue).toBe(0); // Exempt
  });

  it('should calculate 15% tax on stock profits when monthly sales exceed R$ 20.000', () => {
    // Buy 1000 @ 30 = 30.000 on day 1
    // Sell 1000 @ 35 = 35.000 on day 15 (Sales > 20.000 -> Taxable)
    // Profit = 5.000 -> 15% = 750
    const op1 = new Operation('1', new Date(2026, 7, 1), 'VALE3', 'buy', 1000, 30, 0);
    const op2 = new Operation('2', new Date(2026, 7, 15), 'VALE3', 'sell', 1000, 35, 0);

    const darfs = calculator.calculate([op1, op2]);

    expect(darfs.length).toBe(1);
    expect(darfs[0].stockSales).toBe(35000);
    expect(darfs[0].isStockExempt).toBe(false);
    expect(darfs[0].stockProfit).toBe(5000);
    expect(darfs[0].taxDue).toBe(750);
  });

  it('should apply the 15% rate and the 20k exemption to Units (like TAEE11), since units are shares', () => {
    // Buy 100 @ 30 = 3000 on day 1
    // Sell 100 @ 40 = 4000 on day 15 (sales 4000 <= 20000 -> exempt)
    const op1 = new Operation('1', new Date(2026, 7, 1), 'TAEE11', 'buy', 100, 30, 0);
    const op2 = new Operation('2', new Date(2026, 7, 15), 'TAEE11', 'sell', 100, 40, 0);

    const darfs = calculator.calculate([op1, op2]);

    expect(darfs.length).toBe(1);
    expect(darfs[0].unitSales).toBe(4000);
    expect(darfs[0].unitProfit).toBe(1000);
    expect(darfs[0].isStockExempt).toBe(true);
    expect(darfs[0].swingTax).toBe(0);
    expect(darfs[0].taxDue).toBe(0);
  });

  it('should tax Units at 15% when the combined stock and unit sales exceed R$ 20.000', () => {
    // Stocks: 100 @ 50 sold for 150 each (sales 15000, profit 10000)
    // Units: 100 @ 30 sold for 100 each (sales 10000, profit 7000)
    // Combined sales = 25000 > 20000 -> both taxable at 15%
    const stockBuy = new Operation('1', new Date(2026, 7, 1), 'PETR4', 'buy', 100, 50, 0);
    const stockSell = new Operation('2', new Date(2026, 7, 5), 'PETR4', 'sell', 100, 150, 0);
    const unitBuy = new Operation('3', new Date(2026, 7, 2), 'TAEE11', 'buy', 100, 30, 0);
    const unitSell = new Operation('4', new Date(2026, 7, 6), 'TAEE11', 'sell', 100, 100, 0);

    const darfs = calculator.calculate([stockBuy, stockSell, unitBuy, unitSell]);

    expect(darfs.length).toBe(1);
    expect(darfs[0].isStockExempt).toBe(false);
    // Units and stocks share the same pool: (10000 + 7000) * 15%
    expect(darfs[0].swingTax).toBe(2550);
    expect(darfs[0].taxDue).toBe(2550);
  });

  it('should calculate 15% fixed tax on BDRs without 20k exemption', () => {
    // Buy 10 @ 100 = 1000 on day 1
    // Sell 10 @ 150 = 1500 on day 15
    // Profit = 500 -> 15% = 75
    const op1 = new Operation('1', new Date(2026, 7, 1), 'BERK34', 'buy', 10, 100, 0);
    const op2 = new Operation('2', new Date(2026, 7, 15), 'BERK34', 'sell', 10, 150, 0);

    const darfs = calculator.calculate([op1, op2]);

    expect(darfs.length).toBe(1);
    expect(darfs[0].bdrSales).toBe(1500);
    expect(darfs[0].bdrProfit).toBe(500);
    expect(darfs[0].swingTax).toBe(75);
    expect(darfs[0].taxDue).toBe(75);
  });

  it('should tax ETFs at 15% even when sales are below R$ 20.000', () => {
    // Index funds are explicitly excluded from the 20k exemption
    const op1 = new Operation('1', new Date(2026, 7, 1), 'BOVA11', 'buy', 10, 100, 0);
    const op2 = new Operation('2', new Date(2026, 7, 15), 'BOVA11', 'sell', 10, 110, 0);

    const darfs = calculator.calculate([op1, op2], new Map<string, AssetType>([['BOVA11', 'etf']]));

    expect(darfs.length).toBe(1);
    expect(darfs[0].etfSales).toBe(1100);
    expect(darfs[0].etfProfit).toBe(100);
    expect(darfs[0].swingTax).toBe(15);
    expect(darfs[0].taxDue).toBe(15);
    expect(darfs[0].stockSales).toBe(0);
  });

  it('should not tax FI-Infra gains, which are exempt for individuals', () => {
    const op1 = new Operation('1', new Date(2026, 7, 1), 'CPTI11', 'buy', 10, 100, 0);
    const op2 = new Operation('2', new Date(2026, 7, 15), 'CPTI11', 'sell', 10, 130, 0);

    const darfs = calculator.calculate([op1, op2]);

    expect(darfs.length).toBe(1);
    expect(darfs[0].fiInfraSales).toBe(1300);
    expect(darfs[0].fiInfraProfit).toBe(300);
    expect(darfs[0].taxDue).toBe(0);
  });

  it('should accumulate DARF below R$ 10,00 into the following month', () => {
    // July: BDR profit 40 -> tax 6 (below the DARF minimum)
    const julBuy = new Operation('1', new Date(2026, 6, 1), 'BERK34', 'buy', 10, 100, 0);
    const julSell = new Operation('2', new Date(2026, 6, 15), 'BERK34', 'sell', 10, 104, 0);
    // August: BDR profit 100 -> tax 15, plus the 6 accumulated = 21
    const augBuy = new Operation('3', new Date(2026, 7, 1), 'BERK34', 'buy', 10, 100, 0);
    const augSell = new Operation('4', new Date(2026, 7, 15), 'BERK34', 'sell', 10, 110, 0);

    const darfs = calculator.calculate([julBuy, julSell, augBuy, augSell]);

    const july = darfs.find((d) => d.monthYear === '07/2026');
    const august = darfs.find((d) => d.monthYear === '08/2026');

    expect(july?.taxDue).toBe(0);
    expect(july?.taxAccumulated).toBe(6);
    expect(august?.taxDue).toBe(21);
    expect(august?.taxAccumulated).toBe(0);
  });

  it('should not treat technical reconciliation adjustments as taxable sales', () => {
    // A ticker conversion is a technical sell at the average price: no tax, and
    // it must not count towards the monthly sales total.
    const buy = new Operation('1', new Date(2026, 7, 1), 'IRDM11', 'buy', 10, 100, 0);
    const conversionSell = new Operation(
      '2',
      new Date(2026, 7, 15),
      'IRDM11',
      'sell',
      10,
      100,
      0,
      'Incorporação / Conversão (IRIM11)',
      'corr_conv_IRDM11_IRIM11_1',
    );

    const darfs = calculator.calculate([buy, conversionSell]);

    expect(darfs.length).toBe(0);
  });

  it('should flag a sale larger than the recorded custody instead of silently zeroing it', () => {
    const buy = new Operation('1', new Date(2026, 7, 1), 'PETR4', 'buy', 1, 30, 0);
    const sell = new Operation('2', new Date(2026, 7, 15), 'PETR4', 'sell', 5, 40, 0);

    const darfs = calculator.calculate([buy, sell]);

    expect(darfs.length).toBe(1);
    expect(darfs[0].warnings.length).toBe(1);
    expect(darfs[0].warnings[0]).toContain('PETR4');
  });

  it('should calculate 20% tax on Day Trade (bought and sold on the same day)', () => {
    // On the same day 2026-08-10:
    // Buy 50 PETR4 @ 30 = 1500
    // Sell 50 PETR4 @ 34 = 1700
    // Day trade profit = 200 -> 20% = 40 (regardless of 20k limit)
    const op1 = new Operation('1', new Date(2026, 7, 10, 10, 0), 'PETR4', 'buy', 50, 30, 0);
    const op2 = new Operation('2', new Date(2026, 7, 10, 14, 0), 'PETR4', 'sell', 50, 34, 0);

    const darfs = calculator.calculate([op1, op2]);

    expect(darfs.length).toBe(1);
    expect(darfs[0].dayTradeProfit).toBe(200);
    expect(darfs[0].dayTradeTax).toBe(40);
    expect(darfs[0].taxDue).toBe(40);
  });

  it('should calculate 20% tax on FII profits regardless of monthly volume', () => {
    // Buy 10 @ 100 = 1000
    // Sell 10 @ 120 = 1200
    // Profit = 200 -> 20% = 40
    const op1 = new Operation('1', new Date(2026, 7, 1), 'HGLG11', 'buy', 10, 100, 0);
    const op2 = new Operation('2', new Date(2026, 7, 10), 'HGLG11', 'sell', 10, 120, 0);

    const darfs = calculator.calculate([op1, op2]);

    expect(darfs.length).toBe(1);
    expect(darfs[0].fiiSales).toBe(1200);
    expect(darfs[0].fiiProfit).toBe(200);
    expect(darfs[0].taxDue).toBe(40);
  });

  it('should compensate losses from prior months before calculating taxes', () => {
    // Month 1 (July 2026): FII Buy 10 @ 100, Sell 10 @ 80 -> Loss 200
    const op1 = new Operation('1', new Date(2026, 6, 1), 'HGLG11', 'buy', 10, 100, 0);
    const op2 = new Operation('2', new Date(2026, 6, 15), 'HGLG11', 'sell', 10, 80, 0);

    // Month 2 (August 2026): FII Buy 10 @ 80, Sell 10 @ 110 -> Profit 300
    // After loss compensation (300 - 200 = 100 taxable) -> 20% of 100 = 20
    const op3 = new Operation('3', new Date(2026, 7, 1), 'HGLG11', 'buy', 10, 80, 0);
    const op4 = new Operation('4', new Date(2026, 7, 15), 'HGLG11', 'sell', 10, 110, 0);

    const darfs = calculator.calculate([op1, op2, op3, op4]);

    expect(darfs.length).toBe(2);

    const julyDarf = darfs.find((d) => d.monthYear === '07/2026');
    const augDarf = darfs.find((d) => d.monthYear === '08/2026');

    expect(julyDarf?.fiiProfit).toBe(-200);
    expect(julyDarf?.taxDue).toBe(0);

    expect(augDarf?.fiiProfit).toBe(300);
    expect(augDarf?.fiiTax).toBe(20);
    expect(augDarf?.taxDue).toBe(20);
    expect(augDarf?.lossesCarriedOver.fii).toBe(0);
  });

  it('should calculate 15% tax on Options swing trade without 20k exemption', () => {
    // Buy 1000 PETRL300 @ 1.00 = 1000 on day 1
    // Sell 1000 PETRL300 @ 2.50 = 2500 on day 15 (Sales = 2500 < 20.000, but options have no exemption)
    // Profit = 1500 -> 15% = 225
    const op1 = new Operation('1', new Date(2026, 7, 1), 'PETRL300', 'buy', 1000, 1.0, 0);
    const op2 = new Operation('2', new Date(2026, 7, 15), 'PETRL300', 'sell', 1000, 2.5, 0);

    const darfs = calculator.calculate([op1, op2]);

    expect(darfs.length).toBe(1);
    expect(darfs[0].optionSales).toBe(2500);
    expect(darfs[0].optionProfit).toBe(1500);
    expect(darfs[0].swingTax).toBe(225);
    expect(darfs[0].taxDue).toBe(225);
  });

  it('should calculate 20% tax on Options Day Trade (bought and sold on the same day)', () => {
    // On the same day 2026-08-10:
    // Buy 1000 VALEL650 @ 1.20 = 1200
    // Sell 1000 VALEL650 @ 1.80 = 1800
    // Day trade profit = 600 -> 20% = 120
    const op1 = new Operation('1', new Date(2026, 7, 10, 10, 0), 'VALEL650', 'buy', 1000, 1.2, 0);
    const op2 = new Operation('2', new Date(2026, 7, 10, 15, 0), 'VALEL650', 'sell', 1000, 1.8, 0);

    const darfs = calculator.calculate([op1, op2]);

    expect(darfs.length).toBe(1);
    expect(darfs[0].dayTradeProfit).toBe(600);
    expect(darfs[0].dayTradeTax).toBe(120);
    expect(darfs[0].taxDue).toBe(120);
  });

  it('should compensate Options losses from prior months', () => {
    // Month 1 (July 2026): Buy 1000 @ 2.00, Sell 1000 @ 1.00 -> Loss 1000
    const op1 = new Operation('1', new Date(2026, 6, 1), 'PETRL300', 'buy', 1000, 2.0, 0);
    const op2 = new Operation('2', new Date(2026, 6, 15), 'PETRL300', 'sell', 1000, 1.0, 0);

    // Month 2 (August 2026): Buy 1000 @ 1.00, Sell 1000 @ 3.00 -> Profit 2000
    // After loss compensation (2000 - 1000 = 1000 taxable) -> 15% of 1000 = 150
    const op3 = new Operation('3', new Date(2026, 7, 1), 'PETRL300', 'buy', 1000, 1.0, 0);
    const op4 = new Operation('4', new Date(2026, 7, 15), 'PETRL300', 'sell', 1000, 3.0, 0);

    const darfs = calculator.calculate([op1, op2, op3, op4]);

    expect(darfs.length).toBe(2);

    const julyDarf = darfs.find((d) => d.monthYear === '07/2026');
    const augDarf = darfs.find((d) => d.monthYear === '08/2026');

    expect(julyDarf?.optionProfit).toBe(-1000);
    expect(julyDarf?.taxDue).toBe(0);

    expect(augDarf?.optionProfit).toBe(2000);
    expect(augDarf?.swingTax).toBe(150);
    expect(augDarf?.taxDue).toBe(150);
    expect(augDarf?.lossesCarriedOver.swing).toBe(0);
  });

  it('should offset a BDR loss against an ETF gain, since swing shares one pool', () => {
    // July: BDR loss of 200
    const bdrBuy = new Operation('1', new Date(2026, 6, 1), 'BERK34', 'buy', 10, 100, 0);
    const bdrSell = new Operation('2', new Date(2026, 6, 15), 'BERK34', 'sell', 10, 80, 0);
    // August: ETF gain of 2000 -> 2000 - 200 = 1800 taxable at 15%
    const etfBuy = new Operation('3', new Date(2026, 7, 1), 'BOVA11', 'buy', 100, 10, 0);
    const etfSell = new Operation('4', new Date(2026, 7, 15), 'BOVA11', 'sell', 100, 30, 0);

    const darfs = calculator.calculate(
      [bdrBuy, bdrSell, etfBuy, etfSell],
      new Map<string, AssetType>([['BOVA11', 'etf']]),
    );

    const july = darfs.find((d) => d.monthYear === '07/2026');
    const august = darfs.find((d) => d.monthYear === '08/2026');

    expect(july?.bdrProfit).toBe(-200);
    expect(july?.lossesCarriedOver.swing).toBe(200);
    expect(august?.etfProfit).toBe(2000);
    expect(august?.swingTaxableProfit).toBe(1800);
    expect(august?.swingTax).toBe(270);
    expect(august?.lossesCarriedOver.swing).toBe(0);
  });

  it('should not offset an FII loss against a stock gain, since FII has its own pool', () => {
    // July: FII loss of 100
    const fiiBuy = new Operation('1', new Date(2026, 6, 1), 'HGLG11', 'buy', 10, 100, 0);
    const fiiSell = new Operation('2', new Date(2026, 6, 15), 'HGLG11', 'sell', 10, 90, 0);
    // August: stock sales of 21000 (> 20k), profit 11000 -> full 15%, no FII offset
    const stockBuy = new Operation('3', new Date(2026, 7, 1), 'PETR4', 'buy', 100, 100, 0);
    const stockSell = new Operation('4', new Date(2026, 7, 15), 'PETR4', 'sell', 100, 210, 0);

    const darfs = calculator.calculate([fiiBuy, fiiSell, stockBuy, stockSell]);

    const august = darfs.find((d) => d.monthYear === '08/2026');

    expect(august?.swingTaxableProfit).toBe(11000);
    expect(august?.swingTax).toBe(1650);
    expect(august?.lossesCarriedOver.fii).toBe(100);
    expect(august?.lossesCarriedOver.swing).toBe(0);
  });

  it('should not offset a day trade loss against a swing gain', () => {
    // July: day trade loss of 200
    const dtBuy = new Operation('1', new Date(2026, 6, 10, 10, 0), 'PETR4', 'buy', 100, 10, 0);
    const dtSell = new Operation('2', new Date(2026, 6, 10, 15, 0), 'PETR4', 'sell', 100, 8, 0);
    // August: stock sales of 21000, profit 11000 -> full 15%
    const stockBuy = new Operation('3', new Date(2026, 7, 1), 'VALE3', 'buy', 100, 100, 0);
    const stockSell = new Operation('4', new Date(2026, 7, 15), 'VALE3', 'sell', 100, 210, 0);

    const darfs = calculator.calculate([dtBuy, dtSell, stockBuy, stockSell]);

    const august = darfs.find((d) => d.monthYear === '08/2026');

    expect(august?.dayTradeProfit).toBe(0);
    expect(august?.swingTax).toBe(1650);
    expect(august?.lossesCarriedOver.dayTrade).toBe(200);
  });

  it('should not consume the swing pool with a gain that is exempt by the 20k limit', () => {
    // July: ETF loss of 200 feeds the pool
    const etfBuy = new Operation('1', new Date(2026, 6, 1), 'BOVA11', 'buy', 10, 100, 0);
    const etfSell = new Operation('2', new Date(2026, 6, 15), 'BOVA11', 'sell', 10, 80, 0);
    // August: exempt stock gain of 1000 (sales 2000) -> no tax and no offset
    const stockBuy = new Operation('3', new Date(2026, 7, 1), 'PETR4', 'buy', 100, 10, 0);
    const stockSell = new Operation('4', new Date(2026, 7, 15), 'PETR4', 'sell', 100, 20, 0);

    const darfs = calculator.calculate(
      [etfBuy, etfSell, stockBuy, stockSell],
      new Map<string, AssetType>([['BOVA11', 'etf']]),
    );

    const august = darfs.find((d) => d.monthYear === '08/2026');

    expect(august?.isStockExempt).toBe(true);
    expect(august?.stockProfit).toBe(1000);
    expect(august?.swingTax).toBe(0);
    expect(august?.lossesCarriedOver.swing).toBe(200);
  });

  it('should feed the swing pool with a loss from an exempt month', () => {
    // August: exempt stock loss of 1000 (sales 1000)
    const stockBuy = new Operation('1', new Date(2026, 7, 1), 'PETR4', 'buy', 100, 20, 0);
    const stockSell = new Operation('2', new Date(2026, 7, 15), 'PETR4', 'sell', 100, 10, 0);
    // September: ETF gain of 500 -> fully absorbed by the 1000 loss
    const etfBuy = new Operation('3', new Date(2026, 8, 1), 'BOVA11', 'buy', 10, 100, 0);
    const etfSell = new Operation('4', new Date(2026, 8, 15), 'BOVA11', 'sell', 10, 150, 0);

    const darfs = calculator.calculate(
      [stockBuy, stockSell, etfBuy, etfSell],
      new Map<string, AssetType>([['BOVA11', 'etf']]),
    );

    const august = darfs.find((d) => d.monthYear === '08/2026');
    const september = darfs.find((d) => d.monthYear === '09/2026');

    expect(august?.isStockExempt).toBe(true);
    expect(august?.lossesCarriedOver.swing).toBe(1000);
    expect(september?.etfProfit).toBe(500);
    expect(september?.swingTax).toBe(0);
    expect(september?.lossesCarriedOver.swing).toBe(500);
  });

  it('should exclude fixed-income (CDB/LCI/LCA/Tesouro) operations from variable-income DARF calculation', () => {
    const cdbBuy = new Operation('1', new Date(2026, 7, 1), 'CDB5260VHD3', 'buy', 1, 25000, 0);
    const cdbSell = new Operation('2', new Date(2026, 7, 20), 'CDB5260VHD3', 'sell', 1, 26000, 0);

    const darfs = calculator.calculate([cdbBuy, cdbSell]);
    expect(darfs).toEqual([]);
  });
});
