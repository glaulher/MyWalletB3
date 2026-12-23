/**
 * Tracks which DARF competences the user already paid. It is a personal
 * annotation, not a tax calculation: the calculator keeps recomputing the tax
 * and this only records that the payment was made.
 */
export interface IDarfPaymentRepository {
  /** Competences (MM/YYYY) marked as paid. */
  getPaidMonths(): Promise<Set<string>>;
  setPaid(monthYear: string, paid: boolean): Promise<void>;
}
