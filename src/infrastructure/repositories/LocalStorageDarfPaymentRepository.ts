import { IDarfPaymentRepository } from '../../core/repositories/IDarfPaymentRepository.ts';

const STORAGE_KEY = 'mywalletb3.darf.payments';

/**
 * Keeps the paid competences in localStorage: the data is small, personal and
 * does not belong in the portfolio database (it never goes into a tax export).
 */
export class LocalStorageDarfPaymentRepository implements IDarfPaymentRepository {
  async getPaidMonths(): Promise<Set<string>> {
    if (typeof localStorage === 'undefined') return new Set();

    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      const parsed: unknown = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(parsed)) return new Set();
      return new Set(parsed.filter((value): value is string => typeof value === 'string'));
    } catch {
      return new Set();
    }
  }

  async setPaid(monthYear: string, paid: boolean): Promise<void> {
    if (typeof localStorage === 'undefined') return;

    const months = await this.getPaidMonths();
    if (paid) {
      months.add(monthYear);
    } else {
      months.delete(monthYear);
    }
    localStorage.setItem(STORAGE_KEY, JSON.stringify([...months].sort()));
  }
}
