import { Darf } from '../entities/Darf.ts';

/** Daily late-payment fine rate under Lei nº 9.430/1996, art. 61 (0.33%/day). */
const DAILY_FINE_RATE = 0.0033;

/** Maximum late-payment fine cap (20%). */
const MAX_FINE_RATE = 0.2;

/** Fixed 1% interest applied in the month of payment (RFB Selic rule). */
const PAYMENT_MONTH_INTEREST = 0.01;

const MS_PER_DAY = 86_400_000;

export interface DarfOverdueBreakdown {
  principal: number;
  daysOverdue: number;
  isOverdue: boolean;
  fineRate: number;
  fineAmount: number;
  interestRate: number;
  interestAmount: number;
  totalUpdated: number;
  missingSelicMonths: string[];
}

const round2 = (value: number): number => Math.round(value * 100) / 100;

function toUtcDayMs(date: Date): number {
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
}

function toMonthIndex(date: Date): number {
  return date.getFullYear() * 12 + date.getMonth();
}

function formatMonthIndex(monthIndex: number): string {
  const year = Math.floor(monthIndex / 12);
  const month = (monthIndex % 12) + 1;
  return `${year}-${String(month).padStart(2, '0')}`;
}

function computeSelicInterest(
  dueDate: Date,
  asOfDate: Date,
  monthlySelicRates: ReadonlyMap<string, number>,
): { interestRate: number; missingSelicMonths: string[] } {
  const dueIdx = toMonthIndex(dueDate);
  const paymentIdx = toMonthIndex(asOfDate);

  if (paymentIdx <= dueIdx) {
    return { interestRate: 0, missingSelicMonths: [] };
  }

  let rate = PAYMENT_MONTH_INTEREST;
  const missingSelicMonths: string[] = [];

  for (let idx = dueIdx + 1; idx < paymentIdx; idx++) {
    const key = formatMonthIndex(idx);
    const monthRate = monthlySelicRates.get(key);
    if (monthRate === undefined) {
      missingSelicMonths.push(key);
    } else {
      rate += monthRate;
    }
  }

  return { interestRate: rate, missingSelicMonths };
}

/**
 * Computes Receita Federal late-payment fine (0.33%/day capped at 20%) and Selic
 * interest (sum of monthly Selic strictly between due month and payment month + 1%)
 * for an unpaid DARF past its due date.
 */
export function calculateDarfOverdue(
  darf: Darf,
  isPaid: boolean,
  asOfDate: Date,
  monthlySelicRates: ReadonlyMap<string, number>,
): DarfOverdueBreakdown {
  const principal = darf.taxDue;
  const notApplicable: DarfOverdueBreakdown = {
    principal,
    daysOverdue: 0,
    isOverdue: false,
    fineRate: 0,
    fineAmount: 0,
    interestRate: 0,
    interestAmount: 0,
    totalUpdated: principal,
    missingSelicMonths: [],
  };

  if (isPaid || principal <= 0 || !darf.dueDate) {
    return notApplicable;
  }

  const daysOverdue = Math.floor((toUtcDayMs(asOfDate) - toUtcDayMs(darf.dueDate)) / MS_PER_DAY);
  if (daysOverdue <= 0) {
    return notApplicable;
  }

  const fineRate = Math.min(MAX_FINE_RATE, daysOverdue * DAILY_FINE_RATE);
  const fineAmount = round2(principal * fineRate);
  const { interestRate, missingSelicMonths } = computeSelicInterest(
    darf.dueDate,
    asOfDate,
    monthlySelicRates,
  );
  const interestAmount = round2(principal * interestRate);

  return {
    principal,
    daysOverdue,
    isOverdue: true,
    fineRate,
    fineAmount,
    interestRate,
    interestAmount,
    totalUpdated: round2(principal + fineAmount + interestAmount),
    missingSelicMonths,
  };
}
