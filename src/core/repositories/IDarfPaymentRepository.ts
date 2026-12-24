/**
 * Tracks which DARF competences the user already paid and whether overdue
 * late-payment calculations are enabled. It is a personal annotation, not a
 * tax calculation: the calculator keeps recomputing the tax and this records
 * payment status and preferences.
 */
export interface IDarfPaymentRepository {
  /** Competences (MM/YYYY) marked as paid. */
  getPaidMonths(): Promise<Set<string>>;
  setPaid(monthYear: string, paid: boolean): Promise<void>;
  isOverduePenaltyEnabled?(): Promise<boolean>;
  setOverduePenaltyEnabled?(enabled: boolean): Promise<void>;
}
