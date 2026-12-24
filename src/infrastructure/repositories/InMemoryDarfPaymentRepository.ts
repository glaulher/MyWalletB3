import { IDarfPaymentRepository } from '../../core/repositories/IDarfPaymentRepository.ts';

export class InMemoryDarfPaymentRepository implements IDarfPaymentRepository {
  private paidMonths = new Set<string>();
  private overduePenaltyEnabled = false;

  async getPaidMonths(): Promise<Set<string>> {
    return new Set(this.paidMonths);
  }

  async setPaid(monthYear: string, paid: boolean): Promise<void> {
    if (paid) {
      this.paidMonths.add(monthYear);
    } else {
      this.paidMonths.delete(monthYear);
    }
  }

  async isOverduePenaltyEnabled(): Promise<boolean> {
    return this.overduePenaltyEnabled;
  }

  async setOverduePenaltyEnabled(enabled: boolean): Promise<void> {
    this.overduePenaltyEnabled = enabled;
  }
}
