import { describe, expect, it } from 'bun:test';
import { Darf } from '../../core/entities/Darf.ts';
import { calculateDarfOverdue } from '../../core/services/DarfPenaltyCalculator.ts';

describe('DarfPenaltyCalculator', () => {
  const selicRates = new Map<string, number>([
    ['2026-03', 0.0121],
    ['2026-04', 0.0109],
    ['2026-05', 0.0107],
  ]);

  it('should return zero penalty when DARF is paid, zero-tax, or not yet past dueDate', () => {
    const darf = new Darf({
      monthYear: '02/2026',
      taxDue: 100,
      dueDate: new Date(2026, 2, 31), // 31/03/2026
    });

    // On exact due date -> not overdue
    const onDue = calculateDarfOverdue(darf, false, new Date(2026, 2, 31), selicRates);
    expect(onDue.isOverdue).toBe(false);
    expect(onDue.fineAmount).toBe(0);
    expect(onDue.interestAmount).toBe(0);
    expect(onDue.totalUpdated).toBe(100);

    // Already paid even after due date -> no overdue penalty owed
    const paid = calculateDarfOverdue(darf, true, new Date(2026, 4, 15), selicRates);
    expect(paid.isOverdue).toBe(false);
    expect(paid.totalUpdated).toBe(100);

    // Zero tax DARF -> never overdue
    const zero = new Darf({
      monthYear: '02/2026',
      taxDue: 0,
      dueDate: new Date(2026, 2, 31),
    });
    const zeroRes = calculateDarfOverdue(zero, false, new Date(2026, 4, 15), selicRates);
    expect(zeroRes.isOverdue).toBe(false);
    expect(zeroRes.totalUpdated).toBe(0);
  });

  it('should compute 0.33%/day fine and 1% interest when overdue in the month immediately following dueDate', () => {
    const darf = new Darf({
      monthYear: '02/2026',
      taxDue: 100,
      dueDate: new Date(2026, 2, 31), // 31/03/2026
    });

    // 10 days late: 10/04/2026 (payment month 2026-04, zero intermediate months)
    const res = calculateDarfOverdue(darf, false, new Date(2026, 3, 10), selicRates);
    expect(res.isOverdue).toBe(true);
    expect(res.daysOverdue).toBe(10);
    expect(res.fineRate).toBeCloseTo(0.033, 6);
    expect(res.fineAmount).toBe(3.3);
    expect(res.interestRate).toBeCloseTo(0.01, 6);
    expect(res.interestAmount).toBe(1);
    expect(res.totalUpdated).toBe(104.3);
    expect(res.missingSelicMonths).toEqual([]);
  });

  it('should cap fine at 20% and sum intermediate BCB Selic rates plus 1% for payment month', () => {
    const darf = new Darf({
      monthYear: '02/2026',
      taxDue: 1000,
      dueDate: new Date(2026, 2, 31), // 31/03/2026
    });

    // 76 days late: 15/06/2026 -> 76 * 0.33% = 25.08% -> capped at 20% (R$ 200,00)
    // Selic intermediate months between 2026-03 and 2026-06: 2026-04 (1.09%) + 2026-05 (1.07%) + 1.00% = 3.16% (R$ 31,60)
    const res = calculateDarfOverdue(darf, false, new Date(2026, 5, 15), selicRates);
    expect(res.isOverdue).toBe(true);
    expect(res.daysOverdue).toBe(76);
    expect(res.fineRate).toBe(0.2);
    expect(res.fineAmount).toBe(200);
    expect(res.interestRate).toBeCloseTo(0.0316, 6);
    expect(res.interestAmount).toBe(31.6);
    expect(res.totalUpdated).toBe(1231.6);
    expect(res.missingSelicMonths).toEqual([]);
  });

  it('should report missing intermediate Selic months when offline or incomplete', () => {
    const darf = new Darf({
      monthYear: '02/2026',
      taxDue: 500,
      dueDate: new Date(2026, 2, 31),
    });

    const partialRates = new Map<string, number>([['2026-04', 0.0109]]);
    const res = calculateDarfOverdue(darf, false, new Date(2026, 5, 15), partialRates);

    expect(res.missingSelicMonths).toEqual(['2026-05']);
    // Still computes capped 20% fine + known Selic (2026-04) + 1% payment month
    expect(res.fineAmount).toBe(100);
    expect(res.interestAmount).toBe(10.45);
    expect(res.totalUpdated).toBe(610.45);
  });
});
